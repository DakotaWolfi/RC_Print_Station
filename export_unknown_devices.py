"""Export aggregate unknown device descriptions for manual review; no network."""
import argparse
import json
from pathlib import Path
import sqlite3

def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("--db",type=Path,default=Path.home()/".local/share/rc-printstation/station.sqlite3")
    a=p.parse_args()
    from operator_store import device_catalogue, name_key
    known={name_key(name) for row in device_catalogue() for name in (row["de"],row["en"],*row["aliases"])}
    from contextlib import closing
    with closing(sqlite3.connect(a.db.resolve().as_uri()+"?mode=ro",uri=True)) as conn:
        rows=conn.execute("SELECT description, occurrences FROM unknown_devices ORDER BY occurrences DESC,name_key").fetchall()
    print(json.dumps({"version":1,"unknown_devices":[{"description":name,"occurrences":count} for name,count in rows if name_key(name) not in known]},ensure_ascii=False,indent=2))

if __name__=="__main__":
    main()
