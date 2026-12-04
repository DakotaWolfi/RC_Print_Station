"""Acknowledged Epson TCP printing; one owner of the connection at a time."""
import logging
import secrets
import socket
import struct
from escpos import feed_and_cut, safe_rasters

LOG=logging.getLogger(__name__)
CLEAR=bytes.fromhex("10 14 08 01 03 14 01 06 02 08")
CLEAR_ACK=b"\x37\x25\x00"
MARK=b"\x1d(H\x06\x00\x30\x30"

class PrintFailure(OSError):
    def __init__(self,message,recovered=False):
        super().__init__(message)
        self.recovered=recovered

def read_exact(sock,n):
    data=b""
    while len(data)<n:
        chunk=sock.recv(n-len(data))
        if not chunk:
            raise OSError("Printer disconnected")
        data+=chunk
    return data

def status(sock):
    values=[]
    for n in range(1,5):
        sock.sendall(bytes((16,4,n)))
        value=read_exact(sock,1)[0]
        if value&0x93!=0x12:
            raise OSError("Invalid printer status")
        values.append(value)
    return values

def ready(sock):
    a,b,c,d=status(sock)
    if a&0x28 or b&0x6c or c&0x6c or d&0x60:
        raise OSError("Printer not ready: "+bytes((a,b,c,d)).hex())

def checkpoint(sock):
    token=secrets.token_hex(2).encode("ascii")
    sock.sendall(MARK+token)
    if read_exact(sock,7)!=b'\x37\x22'+token+b'\x00':
        raise OSError("Missing or unexpected process acknowledgement")

def blocks(data,rows=32):
    # The generated receipt stream contains GS v 0 raster commands and
    # ordinary text/control bytes. Skip over raster payload, never scan it.
    pos=0
    while pos<len(data):
        start=data.find(b"\x1dv0",pos)
        if start<0:
            yield data[pos:]
            break
        if start>pos:
            yield data[pos:start]
        if start+8>len(data):
            raise ValueError("Truncated raster header")
        mode=data[start+3:start+4]
        width,height=struct.unpack_from("<HH",data,start+4)
        end=start+8+width*height
        if not width or not height or end>len(data):
            raise ValueError("Invalid raster dimensions")
        for y in range(0,height,rows):
            h=min(rows,height-y)
            offset=start+8+y*width
            yield b"\x1dv0"+mode+struct.pack("<HH",width,h)+data[offset:offset+h*width]
        pos=end

def recover(host,port):
    with socket.create_connection((host,port),timeout=5) as sock:
        # Do not feed/cut with a mechanical error. Clear first only if
        # the reported state does not indicate a cutter or fatal fault.
        a,b,c,d=status(sock)
        if b&0x24 or c&0x28 or d&0x60:
            raise OSError("Operator intervention required")
        sock.sendall(CLEAR)
        if read_exact(sock,3)!=CLEAR_ACK:
            raise OSError("Buffer clear not acknowledged")
        sock.sendall(b"\x1b@")
        ready(sock)
        sock.sendall(feed_and_cut(45))
        checkpoint(sock)
        ready(sock)

def send_monitored(host,port,data):
    chunks=list(blocks(safe_rasters(data)))
    started=False
    try:
        with socket.create_connection((host,port),timeout=8) as sock:
            ready(sock)
            for chunk in chunks:
                started=True
                sock.sendall(chunk)
                # Wait at complete raster boundaries, not inside binary data.
                if chunk.startswith(b"\x1dv0"):
                    checkpoint(sock)
                    ready(sock)
            checkpoint(sock)
            ready(sock)
    except OSError as exc:
        recovered=False
        if started:
            try:
                recover(host,port)
                recovered=True
            except OSError as recovery:
                LOG.warning("Printer recovery failed: %s",recovery)
        raise PrintFailure(str(exc),recovered) from exc
