#!/usr/bin/env python3
"""Build a transaction-only PostgreSQL intake from exact, previously preserved source hashes."""
import hashlib,json,pathlib,sys,xml.etree.ElementTree as ET,unicodedata,re,csv,io
from collections import Counter
if len(sys.argv)!=3:raise SystemExit("usage: prepare-language-import.py SOURCE_DIR MANIFEST")
base=pathlib.Path(sys.argv[1]).resolve()
m=json.loads(pathlib.Path(sys.argv[2]).read_text())
commit=m["source_commit"]
assert re.fullmatch(r"[a-f0-9]{40}",commit)
files=[f for f in m["files"] if f["path"].endswith(".xml")]
assert len(files)==5
sources=[];entries=[];counts=Counter();ids=set();audio_count=0
lang="{http://www.w3.org/XML/1998/namespace}lang"
def field(s,tag,attr,val,required=True):
 a=["".join(x.itertext()) for x in s.findall(tag) if x.get(attr)==val]
 assert len(a)<=1
 if not a:
  assert not required
  return None
 assert not required or a[0].strip()
 return a[0] or None
def valid_text(s):
 assert isinstance(s,str) and not any(ord(c)<32 or ord(c)==127 or 0x202a<=ord(c)<=0x202e or 0x2066<=ord(c)<=0x2069 for c in s)
 return s
for f in sorted(files,key=lambda x:x["path"]):
 path=f["path"];p=(base/path).resolve();assert p.is_relative_to(base)
 raw=p.read_bytes();assert len(raw)==f["bytes"] and hashlib.sha256(raw).hexdigest()==f["sha256"]
 assert b"<!DOCTYPE" not in raw and b"<!ENTITY" not in raw
 root=ET.fromstring(raw);assert root.tag=="TEXT"
 dialect=root.attrib["dialect"];assert [dialect]==f["dialects"]
 kind="ilrdf" if "/ILRDF_Dicts/" in path else "epark"
 license=root.attrib["copyright"];assert license==("CC BY-NC 4.0" if kind=="ilrdf" else "CC BY-NC-SA 4.0")
 citation=valid_text(root.attrib["citation"])
 sid=hashlib.sha256((commit+"\n"+path).encode()).hexdigest()
 rows=root.findall("S");assert len(rows)==f["s_records"]
 sources.append([sid,kind,dialect,path,commit,f["sha256"],license,citation,len(rows)])
 for s in rows:
  rid=valid_text(s.attrib["id"]);key=hashlib.sha256((sid+"\n"+rid).encode()).hexdigest()
  assert key not in ids;ids.add(key)
  original=field(s,"FORM","kindOf","original");standard=field(s,"FORM","kindOf","standard")
  op=field(s,"PHON","kindOf","original",False);sp=field(s,"PHON","kindOf","standard",False)
  zh=[valid_text("".join(x.itertext())) for x in s.findall("TRANSL") if x.get(lang)=="zho"]
  en=[valid_text("".join(x.itertext())) for x in s.findall("TRANSL") if x.get(lang)=="eng"]
  assert zh and all(v.strip() for v in zh) and all(v.strip() for v in en)
  for v in [original,standard,op,sp]:
   if v is not None:valid_text(v)
  audio=[dict(x.attrib) for x in s.findall("AUDIO")]
  search=unicodedata.normalize("NFC"," ".join(v for v in [original,standard,op,sp,*zh,*en] if v))
  j=lambda x:json.dumps(x,ensure_ascii=False,separators=(",",":"))
  entries.append([key,sid,rid,original,standard,op,sp,j(zh),j(en),j(audio),search])
  counts[(kind,dialect)]+=1;audio_count+=bool(audio)
assert len(entries)==sum(f["s_records"] for f in files)==13000
assert len(ids)==len(entries)
# CSV mode with a distinct NULL sentinel and quoted text preserves all source fields.
def copy(table,cols,rows):
 print("COPY "+table+" ("+",".join(cols)+") FROM STDIN WITH (FORMAT csv, NULL '__PINU_SQL_NULL__');")
 for row in rows:
  # Quoted non-null values distinguish literal strings from SQL NULL.
  print(",".join("__PINU_SQL_NULL__" if v is None else '"'+str(v).replace('"','""')+'"' for v in row))
 print(r"\.")
print("BEGIN;")
print("SET LOCAL lock_timeout='5s';")
copy("platform_language.sources",["id","kind","dialect","path","source_commit","sha256","declared_license","citation","source_record_count"],sources)
copy("platform_language.entries",["id","source_id","source_record_id","original","standard","original_phonetic","standard_phonetic","zh","en","audio_refs","search_text"],entries)
print("DO $$BEGIN IF (SELECT count(*) FROM platform_language.entries)<>13000 OR (SELECT count(*) FROM platform_language.public_entries)<>0 THEN RAISE EXCEPTION 'language import count mismatch'; END IF; END$$;")
print("COMMIT;")
print(json.dumps({"sourceCommit":commit,"sources":len(sources),"records":len(entries),"audioReferenceRecords":audio_count,"counts":[{"source":k,"dialect":d,"count":n} for (k,d),n in sorted(counts.items())],"publicRecords":0},ensure_ascii=False),file=sys.stderr)
