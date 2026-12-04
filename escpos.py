"""Byte-level helpers shared with the verified Epson receipt path."""


def feed_and_cut(mm):
    dots=round(mm*8)
    commands=[]
    while dots:
        step=min(240,dots)
        commands.append(b"\x1bJ"+bytes([step]))
        dots-=step
    return b"".join(commands)+b"\x1dV\x00"


def safe_rasters(data):
    """Legacy raster fallback: neutralize DLE prefixes in binary pixels only.

    Preserve raster dimensions and all non-raster commands. A changed
    prefix costs one pixel; modern protected graphics are preferable.
    """
    import struct
    out=bytearray()
    pos=0
    while pos<len(data):
        start=data.find(b"\x1dv0",pos)
        if start<0:
            out.extend(data[pos:])
            break
        out.extend(data[pos:start])
        if start+8>len(data):
            raise ValueError("Truncated raster header")
        w,h=struct.unpack_from("<HH",data,start+4)
        end=start+8+w*h
        if not w or not h or end>len(data):
            raise ValueError("Invalid raster length")
        out.extend(data[start:start+8])
        raster=bytearray(data[start+8:end])
        for i in range(len(raster)-1):
            if raster[i]==0x10 and raster[i+1] in (4,5,20):
                raster[i]=0
        if raster[-1]==0x10:
            raster[-1]=0
        out.extend(raster)
        pos=end
    return bytes(out)
