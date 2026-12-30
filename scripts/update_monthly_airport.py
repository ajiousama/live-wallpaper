"""Fetch published domestic flight timetables; fail closed per route."""
import calendar
import json
import re
import unicodedata
from datetime import date, timedelta, datetime
from pathlib import Path
from zoneinfo import ZoneInfo
import requests
from bs4 import BeautifulSoup

ROOT=Path(__file__).resolve().parents[1]
BASE=ROOT/"transport/r15-dev"
ROUTES={"haneda":"東京（羽田）","narita":"東京（成田）","itami":"大阪（伊丹）","chubu":"名古屋（中部）","fukuoka":"福岡","kagoshima":"鹿児島","okinawa":"沖縄（那覇）"}
def norm(s):
    return unicodedata.normalize("NFKC",s).strip()
def parse_days(s,y,m):
    out=set()
    for part in re.split(r"[、,]",s):
        match=re.fullmatch(r"(?:(\d{1,2})/)?(\d{1,2})(?:[~〜～](?:(\d{1,2})/)?(\d{1,2}))?",part.strip())
        if not match: raise ValueError("unsupported dates "+part)
        a,b,c,d=match.groups()
        if (a and int(a)!=m) or (c and int(c)!=m): raise ValueError("cross-month note")
        for n in range(int(b),int(d or b)+1): out.add(date(y,m,n))
    return out
def variants(note,y,m,time,direction=None):
    days={date(y,m,d) for d in range(1,calendar.monthrange(y,m)[1]+1)}
    changes={}
    note=norm(note).replace(" ","").replace("。",";")
    for part in note.strip(";").split(";"):
        if part in ("","-","－"): continue
        if part.startswith("運休:"):
            days-=parse_days(part[3:],y,m)
            continue
        match=re.fullmatch(r"(.+):(\d+)分(早|遅)発着",part)
        separate=re.fullmatch(r"(.+):(\d+)分(早|遅)発[・,](\d+)分(早|遅)着",part)
        if match:
            spec,n,sign=match.groups()
        elif separate and direction in ("departure","arrival"):
            spec,dep_n,dep_sign,arr_n,arr_sign=separate.groups()
            n,sign=(dep_n,dep_sign) if direction=="departure" else (arr_n,arr_sign)
        else:
            raise ValueError("unsupported remark "+part)
        selected=set()
        if spec.startswith("毎週"):
            w=re.match(r"毎週([月火水木金土日、,・]+)",spec)
            if not w: raise ValueError(spec)
            selected|={d for d in days if "月火水木金土日"[d.weekday()] in w[1]}
            spec=spec[w.end():].lstrip("、,")
        if spec: selected|=parse_days(spec,y,m)
        h,mi=map(int,time.split(":"))
        minute=h*60+mi+int(n)*(1 if sign=="遅" else -1)
        if not 0<=minute<1440: raise ValueError("midnight change")
        changed=f"{minute//60:02}:{minute%60:02}"
        for d in selected: changes[d]=changed
    result={}
    for d in sorted(days): result.setdefault(changes.get(d,time),[]).append(d.isoformat())
    return result
def parse(html,route):
    soup=BeautifulSoup(html,"html.parser")
    period=re.search(r"(\d{4}/\d{2}/\d{2})\s*[~〜～]\s*(\d{4}/\d{2}/\d{2})",norm(soup.get_text(" ",strip=True)))
    if not period: raise ValueError("no explicit period")
    start,end=[date.fromisoformat(x.replace("/","-")) for x in period.groups()]
    if start.day!=1 or end!=date(start.year,start.month,calendar.monthrange(start.year,start.month)[1]): raise ValueError("not full month")
    tables=[]
    for table in soup.find_all("table"):
        rows=[]
        for tr in table.find_all("tr"):
            cells=[re.sub(r"^(出発時刻|到着時刻|航空会社|便名|備考)\s*", "", norm(td.get_text(" ",strip=True))) for td in tr.find_all("td",recursive=False)]
            if not cells: continue
            times=[re.search(r"\b\d{1,2}:\d{2}\b",c) for c in cells[:2]]
            if len(times)!=2 or not all(times): continue
            if len(cells)<5: raise ValueError("short row")
            flight=re.search(r"\b(ANA|JAL|JJP|IBX)\s*(\d+)\b",cells[3])
            if not flight: raise ValueError("unknown flight "+str(cells))
            rows.append((times[0][0].zfill(5),times[1][0].zfill(5),flight[1]+" "+flight[2],re.sub(r"^備考\s*","",cells[4])))
        if rows: tables.append(rows)
    if len(tables)!=2: raise ValueError("expected departure/arrival tables")
    records=[]
    for direction,rows in zip(("departure","arrival"),tables):
        for dep,arr,flight,note in rows:
            for t,dates in variants(note,start.year,start.month,dep if direction=="departure" else arr,direction).items():
                records.append(dict(board="air",kind="flight",direction=direction,time=t,service=flight,dest=ROUTES[route],info="国内線",source="air_"+route,start=start.isoformat(),end=end.isoformat(),dates=dates,id=f"auto-air-{route}-{direction}-{flight.replace(' ','')}-{start:%Y%m}-{t.replace(':','')}"))
    if not records or len({r["id"] for r in records})!=len(records): raise ValueError("empty or duplicate records")
    return start,end,records
def main():
    path=BASE/"schedule.json"
    data=json.loads(path.read_text())
    today=datetime.now(ZoneInfo("Asia/Tokyo")).date()
    nextmonth=(today.replace(day=28)+timedelta(days=4)).replace(day=1)
    allowed={today.strftime("%Y-%m"),nextmonth.strftime("%Y-%m")}
    records=data["records"]
    state=data.setdefault("airportDailyUpdate", {})
    if state.get("lastAttempt")==today.isoformat():
        print("Already attempted today")
        return
    state["lastAttempt"]=today.isoformat()
    successes=set()
    for route,dest in ROUTES.items():
        for suffix in ("","previous_month.html"):
            try:
                url=f"https://www.matsuyama-airport.co.jp/flight/{route}/{suffix}"
                response=requests.get(url,timeout=8)
                response.raise_for_status()
                start,end,new=parse(response.content,route)
                if start.strftime("%Y-%m") not in allowed: continue
                # Preserve historical and other-route records, trimming overlaps only.
                kept=[]
                for r in records:
                    if r.get("board")!="air" or r.get("info")!="国内線" or r.get("dest")!=dest or r.get("end","9999")<start.isoformat() or r.get("start","0000")>end.isoformat():
                        kept.append(r); continue
                    if r.get("start","0000")<start.isoformat():
                        old=dict(r,end=(start-timedelta(days=1)).isoformat())
                        if "dates" in old: old["dates"]=[d for d in old["dates"] if d<start.isoformat()]
                        kept.append(old)
                    if r.get("end","9999")>end.isoformat():
                        raise ValueError("unexpected overlapping future record")
                records=kept+new
                successes.add((route,start.strftime("%Y-%m")))
                print(route,start,len(new))
            except Exception as exc:
                print(f"::warning::{route}/{suffix}: {exc}")
    state["successfulRoutes"]=[list(x) for x in sorted(successes)]
    if all((r,today.strftime("%Y-%m")) in successes for r in ROUTES):
        state["lastSuccess"]=today.isoformat()
    data["records"]=records
    output=json.dumps(data,ensure_ascii=False,indent=2)+"\n"
    path.write_text(output)
    (BASE/"schedule.js").write_text("window.MATSUYAMA_DATA = "+output.rstrip()+";\n")
if __name__=="__main__":
    main()
