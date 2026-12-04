"""Persistent examiner directory and appliance history for the station."""
from contextlib import closing
import json
import logging
from pathlib import Path
from unicodedata import normalize

CATALOGUE=Path(__file__).resolve().parent/"data/device_catalogue.json"
LOCAL_CATALOGUE=Path("/etc/rc-printstation/device_catalogue.local.json")
LOG=logging.getLogger(__name__)

def read_catalogue(path):
    doc=json.loads(Path(path).read_text(encoding="utf-8"))
    if not isinstance(doc,dict) or doc.get("version")!=1 or not isinstance(doc.get("devices"),list):
        raise ValueError("Invalid device catalogue schema")
    rows=[]
    for row in doc["devices"]:
        if not isinstance(row,dict):
            raise ValueError("Invalid device entry")
        for lang in ("de","en"):
            value=row.get(lang)
            if not isinstance(value,str) or not value.strip() or len(value)>64 or not value.isprintable():
                raise ValueError("Invalid device name")
        aliases=row.get("aliases",[])
        if not isinstance(aliases,list) or any(not isinstance(a,str) or not a.strip() or len(a)>128 or not a.isprintable() for a in aliases):
            raise ValueError("Invalid device aliases")
        if not isinstance(row.get("novelty",False),bool):
            raise ValueError("Invalid novelty flag")
        rows.append(dict(row,aliases=aliases))
    return rows

def device_catalogue():
    rows=read_catalogue(CATALOGUE)
    try:
        extra=read_catalogue(LOCAL_CATALOGUE)
    except FileNotFoundError:
        extra=[]
    except (OSError,ValueError):
        LOG.warning("Ignoring invalid local device catalogue",exc_info=True)
        extra=[]
    merged={row["de"].casefold():row for row in rows}
    for row in extra:
        merged[row["de"].casefold()]=row
    return list(merged.values())

# Compatibility for older consumers and tests. Runtime reads the JSON on demand.
APPLIANCES=tuple(row["de"] for row in read_catalogue(CATALOGUE) if not row.get("novelty"))
NOVELTY_APPLIANCES=tuple(row["de"] for row in read_catalogue(CATALOGUE) if row.get("novelty"))

SCHEMA="""
CREATE TABLE IF NOT EXISTS examiners(
    id INTEGER PRIMARY KEY, name TEXT NOT NULL, name_key TEXT NOT NULL UNIQUE,
    active INTEGER NOT NULL DEFAULT 1 CHECK(active IN (0,1)), last_used TEXT
);
CREATE TABLE IF NOT EXISTS unknown_devices(
    name_key TEXT PRIMARY KEY, description TEXT NOT NULL, occurrences INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS recent_appliances(
    name_key TEXT PRIMARY KEY, description TEXT NOT NULL, last_used TEXT NOT NULL
);
"""


def name_key(text):
    return normalize("NFC"," ".join(text.split())).casefold()


class Operators:
    def __init__(self,db):
        self.db=db

    def examiners(self, *, include_inactive=False):
        with closing(self.db()) as conn:
            rows=conn.execute("""SELECT id,name,active,last_used FROM examiners
                WHERE active=1 OR ? ORDER BY active DESC,last_used DESC,name_key,id""",
                (int(include_inactive),)).fetchall()
        return [dict(row) for row in rows]

    def rename(self, name, ident=None):
        if not name.strip() or len(name)>48 or any(not char.isprintable() for char in name):
            raise ValueError("Prüfperson mit gültigem Namen eingeben.")
        with closing(self.db()) as conn,conn:
            conn.execute("BEGIN IMMEDIATE")
            lookup=conn.execute("SELECT id,active FROM examiners WHERE name_key=?",(name_key(name),)).fetchone()
            if lookup and lookup["id"]!=ident:
                if ident is None and lookup["active"]:
                    return lookup["id"]
                raise ValueError("Name bereits vorhanden. Inaktive Namen können reaktiviert werden.")
            if ident is None:
                return conn.execute("INSERT INTO examiners(name,name_key) VALUES(?,?)",
                                    (name,name_key(name))).lastrowid
            if not conn.execute("UPDATE examiners SET name=?,name_key=? WHERE id=?",
                                (name,name_key(name),ident)).rowcount:
                raise ValueError("Prüfperson nicht gefunden.")
        return ident

    def set_active(self,ident,active):
        with closing(self.db()) as conn,conn:
            conn.execute("UPDATE examiners SET active=? WHERE id=?",(int(active),ident))

    def active_name(self,ident):
        if ident is None:
            return ""
        with closing(self.db()) as conn:
            row=conn.execute("SELECT name FROM examiners WHERE id=? AND active=1",(ident,)).fetchone()
        if row is None:
            raise ValueError("Prüfperson ist nicht mehr aktiv. Bitte neu wählen.")
        return row["name"]

    def unknown_devices(self):
        with closing(self.db()) as conn:
            return {"version":1,"unknown_devices":[dict(row) for row in conn.execute(
                "SELECT description, occurrences FROM unknown_devices ORDER BY occurrences DESC,name_key")]}

    def suggestions(self,language="de",professional=False):
        other="de" if language=="en" else "en"
        rows=[(label,[label]) for label,recent in self.appliances(language) if recent]
        language="en" if language=="en" else "de"
        catalogue=device_catalogue()
        if professional:
            novelty={name_key(row[lang]) for row in catalogue if row.get("novelty") for lang in ("de","en")}
            rows=[(label,aliases) for label,aliases in rows if name_key(label) not in novelty]
        for row in catalogue:
            if professional and row.get("novelty"):
                continue
            rows.append((row[language],list(dict.fromkeys([row[language],row[other],*row["aliases"]]))))
        return rows

    def appliances(self,language="de"):
        with closing(self.db()) as conn:
            recent=[row["description"] for row in conn.execute("""SELECT description
                FROM recent_appliances ORDER BY last_used DESC,name_key LIMIT 8""")]
            # Pre-v0.6.1 installations have versioned reports but no history table.
            # Seed the visible list from those reports without mutating them.
            if len(recent)<8:
                keys={name_key(value) for value in recent}
                for row in conn.execute("SELECT data FROM reports ORDER BY id DESC LIMIT 120"):
                    try:
                        record=json.loads(row["data"])
                    except (TypeError,json.JSONDecodeError):
                        continue
                    if not isinstance(record,dict):
                        continue
                    description=record.get("device")
                    if record.get("source")=="SIMULATOR" or not isinstance(description,str) or not description.strip():
                        continue
                    key=name_key(description)
                    if key not in keys:
                        recent.append(description)
                        keys.add(key)
                        if len(recent)==8:
                            break
        keys={name_key(value) for value in recent}
        language="en" if language=="en" else "de"
        templates=[row[language] for row in device_catalogue() if not row.get("novelty")]
        result=[(label,True) for label in recent]
        for label in templates:
            if name_key(label) not in keys:
                result.append((label,False))
                keys.add(name_key(label))
        return result


def record_use(conn,description,examiner_id,timestamp,*,discover=True):
    if discover:
        try:
            known={name_key(name) for row in device_catalogue() for name in (row["de"],row["en"],*row["aliases"])}
        except (OSError,ValueError):
            LOG.warning("Skipping device discovery: catalogue unavailable")
        else:
            key=name_key(description)
            if key and key not in known:
                conn.execute("""INSERT INTO unknown_devices(name_key,description,occurrences) VALUES(?,?,1)
                    ON CONFLICT(name_key) DO UPDATE SET occurrences=occurrences+1""",(key,description.strip()))
    conn.execute("""INSERT INTO recent_appliances(name_key,description,last_used) VALUES(?,?,?)
        ON CONFLICT(name_key) DO UPDATE SET description=excluded.description,last_used=excluded.last_used""",
        (name_key(description),description,timestamp))
    if examiner_id is not None:
        conn.execute("UPDATE examiners SET last_used=? WHERE id=?",(timestamp,examiner_id))
