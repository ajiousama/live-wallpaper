"""Independent v11 result API; never modifies the Pages repository."""
import json, os, re, subprocess, sys, threading, time, unicodedata
from datetime import datetime, timedelta
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from zoneinfo import ZoneInfo
import requests
from urllib.parse import urljoin
from concurrent.futures import ThreadPoolExecutor
from bs4 import BeautifulSoup
import update_gamble as ug

ROOT = Path(__file__).resolve().parents[1]
JST = ZoneInfo("Asia/Tokyo")
LOCK = threading.Lock()
CACHE = {}
STATUS = {}
def now():
    return datetime.now(JST)
def ymd():
    return now().strftime("%Y%m%d")
def stamp():
    return now().isoformat()
def norm(s):
    return re.sub(r"\s+", "", unicodedata.normalize("NFKC", str(s)))
def publish(key, data):
    with LOCK:
        CACHE[key] = data
        STATUS[key] = {"ok": True, "checked_at": stamp()}
        if key == "offsite":
            verified = sum(f.get("status") == "verified_row" for f in data.get("facilities", []))
            total = len(data.get("facilities", []))
            STATUS[key].update(verified=verified, total=total, ok=verified == total and total > 0)
        elif key == "jra" and data.get("status") != "current":
            STATUS[key].update(ok=False, state=data.get("status"))
def error(key, exc):
    with LOCK:
        STATUS[key] = {"ok": False, "checked_at": stamp(), "error": str(exc)[:300]}
    print(key, str(exc), flush=True)
def loop(key, func, interval):
    while True:
        started = time.monotonic()
        try:
            publish(key, func())
        except Exception as exc:
            error(key, exc)
        with LOCK:
            status = STATUS.get(key, {})
            previous = CACHE.get(key, {}) if key == 'previous_high' else {}
        retry = 30 if key == 'previous_high' and (not status.get('ok') or previous.get('coverage', {}).get('pending',0)>0) else interval
        time.sleep(max(15, retry - (time.monotonic() - started)))
def run_script(name, path, datekey):
    subprocess.run([sys.executable, str(ROOT / "scripts" / name)], cwd=ROOT, check=True, timeout=420)
    data = json.loads((ROOT / path).read_text(encoding="utf-8"))
    if norm(data.get(datekey, "")).replace("-", "") != ymd():
        if datekey == "source_date":
            return {"date": ymd(), "source_date": data.get(datekey), "status": "today_unconfirmed", "venues": []}
        raise ValueError("source date mismatch")
    return data
def gamble():
    return boat_meetings(run_script("update_gamble.py", "gamble/data.json", "date"))
def jra():
    data = run_script("update_jra.py", "jra/data.json", "source_date")
    venues = []
    for v in data.get("venues", []):
        races = []
        for r in v.get("results", []):
            top = r.get("top3") or []
            payouts = r.get("payouts") or {}
            tri = payouts.get("3連単") or []
            races.append({**r, "status": "確定" if top and tri else "結果未確定", "winner": top[0].get("horse", "") if top else "", "jockey": top[0].get("jockey", "") if top else "", "order": [int(x["number"]) for x in top if str(x.get("number", "")).isdigit()], "trifecta": tri[0].get("amount", "") if tri else ""})
        venues.append({"name": v["name"], "day_type": "デイ", "races": races})
    return {"date": ymd(), "status": data.get("status", "current"), "source_date": data.get("source_date"), "venues": venues}
KEIRIN = {"松山競輪場": ["松山"], "二番町前売SC": ["二番町前売SC"], "サテライト四国中央寒川": ["サテライト四国中央寒川"], "サテライトこまつ": ["サテライトこまつ", "サテライト小松"], "サテライト西予": ["サテライト西予"], "サテライト観音寺": ["サテライト観音寺"]}
OTHER = {"BTS朝倉": "https://bts-asakura.com/", "BTSまるがめ": "https://www.marugameboat.jp/sp/m_jump/bts_marugame.htm", "BTS西予": "https://www1.marugameboat.jp/bts_seiyo.htm", "DASH・J-PLACE観音寺": "https://dash-satellite.com/kanonji/", "パルス高知": "https://www.keiba.or.jp/?page_id=192", "オートレースこまつ":"https://stkomatsu.com/", "オートレース西予":"https://keirin-hiroba.com/"}
# December 2026 closure dates confirmed by the printed Matsuyama calendar
# and municipal November 15 bulletin. Date-scoped; never roll into another month.
MATSU_CLOSED_202612 = {2,7,8,9,26,27,31}
MATSU_SCHEDULE_SOURCE = "https://www.matsuyamakeirin.jp/race/"
def apply_matsuyama_calendar(facilities):
    d=now()
    if d.year!=2026 or d.month!=12:
        return False
    closed=d.day in MATSU_CLOSED_202612
    for f in facilities:
        if closed and f["name"] in {"松山競輪場","二番町前売SC"} and not f.get("sales"):
            f.update(status="verified_row",sales=[],closed=True,verification="published_monthly_schedule",source=MATSU_SCHEDULE_SOURCE)
        elif d.day==7 and f["name"] in {"サテライトこまつ","サテライト西予"} and f["status"]!="verified_row":
            f.update(status="partial",sales=["和歌山","小倉","玉野"],verification="printed_monthly_schedule",note="当日変更未照合",source=MATSU_SCHEDULE_SOURCE)
    return closed and not any(f.get("sales") for f in facilities if f["name"]=="松山競輪場")
def offsite():
    url = "https://keirin.jp/pc/votinglist?kday=" + ymd()
    facilities = [{"name": name, "group": "keirin", "status": "unverified", "sales": [], "source": url} for name in KEIRIN]
    facilities += [{"name": name, "group": "boat" if name.startswith("BTS") else "auto" if name.startswith("オートレース") else "horse", "status": "unimplemented_parser", "sales": [], "source": source} for name, source in OTHER.items()]
    failure = ""
    try:
        response = requests.get(url, timeout=20, headers={"User-Agent": "MatsuyamaLiveWallpaper/1.0"})
        response.raise_for_status()
        soup = BeautifulSoup(response.content, "html.parser")
        today = now().strftime("%m/%d")
        # The date tab must explicitly identify the current date.
        if not re.search(r"今日[（(]"+re.escape(today)+r"[）)]", norm(soup.get_text(" ", strip=True))):
            raise ValueError("current date tab not verified")
        for f in facilities:
            if f["group"] != "keirin":
                continue
            for tr in soup.find_all("tr"):
                cells = tr.find_all(["th", "td"], recursive=False)
                for i, cell in enumerate(cells):
                    if norm(cell.get_text(" ", strip=True)) not in [norm(x) for x in KEIRIN[f["name"]]]:
                        continue
                    if len(cells[i+1:]) < 2:
                        continue
                    sales = []
                    for item in cells[i+1:]:
                        val = norm(item.get_text(" ", strip=True))
                        if val and val not in {"-", "－", "ー"}:
                            sales.append({"西武":"西武園","和歌":"和歌山","取手":"取手","別府":"別府"}.get(val,val))
                    if sales:
                        f.update(status="verified_row", sales=sales)
                    break
                if f["status"] == "verified_row":
                    break
    except Exception as exc:
        failure = str(exc)
    for f in facilities:
        try:
            if f["group"] != "keirin":
                extra_sales(f)
        except Exception as exc:
            print("offsite",f["name"],str(exc)[:150],flush=True)
    try:
        association_boat_sales(facilities)
    except Exception as exc:
        print("boat association sales",str(exc)[:200],flush=True)
    try:
        home_status = matsuyama_home()
    except Exception:
        home_status = "unverified"
    if apply_matsuyama_calendar(facilities):
        home_status="not_held"
    print("offsite status",[(f["name"],f["status"],f.get("closed",False)) for f in facilities],flush=True)
    return {"date": ymd(), "checked_at": stamp(), "facilities": facilities, "home_status":home_status, "source_error": failure}

def get_soup(url):
    r = requests.get(url, timeout=12, headers={"User-Agent":"Mozilla/5.0", "Accept-Language":"ja"})
    r.raise_for_status()
    return BeautifulSoup(r.content, "html.parser")

def grade_label(text):
    t = norm(text).upper()
    m = re.search(r"(?<![A-Z])(SG|PG1|GIII|GII|GI|G[123]|FII|FI|F[12]|GP)(?![A-Z0-9])", t)
    return {"GI":"G1","GII":"G2","GIII":"G3","FI":"F1","FII":"F2"}.get(m[1],m[1]) if m else ""

def auto_homepage(today):
    url="https://autorace.jp/"
    soup=get_soup(url)
    t=norm(soup.get_text(" ",strip=True))
    marker="本日の開催"+today.strftime("%Y/%m/%d")
    if marker not in t:
        return []
    section=t.split(marker,1)[1].split("ピックアップ",1)[0][:5000]
    patt=r"(川口|伊勢崎|浜松|飯塚|山陽)オート(\d{1,2})/(\d{1,2})[～〜~](\d{1,2})/(\d{1,2})[|｜]?第(\d+)日目"
    matches=list(re.finditer(patt,section))
    out=[]
    for i,m in enumerate(matches):
        name,sm,sd,em,ed,num=m.groups()
        start=datetime(today.year if int(sm)<=today.month else today.year-1,int(sm),int(sd)).date()
        end=datetime(start.year+(int(em)<int(sm)),int(em),int(ed)).date()
        if not start<=today.date()<=end or (today.date()-start).days+1!=int(num):
            continue
        detail=section[m.end():matches[i+1].start() if i+1<len(matches) else min(len(section),m.end()+400)]
        grade=grade_label(detail) or "普通開催"
        typ="ミッドナイト" if "ミッドナイト" in detail else "ナイター" if "ナイトレース" in detail or "ナイター" in detail else "デイ"
        v={"name":name,"grade":grade,"meeting_day":"最終日" if today.date()==end else "初日" if num=="1" else num+"日目","day_type":typ,"source":url,"verification":"official_homepage","scheduled":True}
        race=re.search(r"(\d{1,2})R(\d{1,2}:\d{2})発走",detail)
        if race:
            v["race_meta"]={race[1]:{"time":race[2]}}
        out.append(v)
    return out

def auto_meetings():
    today=now()
    try:
        venues=auto_homepage(today)
    except Exception as exc:
        print("auto homepage",str(exc)[:150],flush=True)
        venues=[]
    print("auto homepage meetings",[v["name"] for v in venues],flush=True)
    for slug,name in (("kawaguchi","川口"),("isesaki","伊勢崎"),("hamamatsu","浜松"),("iizuka","飯塚"),("sanyou","山陽")):
        if any(v["name"]==name for v in venues):
            continue
        for url in ("https://autorace.jp/race_info/Odds/"+slug+"/"+today.strftime("%Y-%m-%d"),"https://autorace.jp/race_info/Live/"+slug,"https://autorace.jp/race_info/Program/"+slug+"/"+today.strftime("%Y-%m-%d")):
            try:
                soup=get_soup(url)
                t=norm(soup.get_text(" ",strip=True))
                m=re.search(r"開催期間[:：](\d{4})年(\d{1,2})月(\d{1,2})日(?:\([^)]*\))?[～~〜](?:(\d{1,2})月)?(\d{1,2})日(?:\([^)]*\))?開催第(\d+)日目",t)
                if not m:
                    continue
                y,mo,da,em,ed,num=m.groups()
                start=datetime(int(y),int(mo),int(da)).date()
                end=datetime(int(y)+(bool(em) and int(em)<int(mo)),int(em or mo),int(ed)).date()
                if not start<=today.date()<=end or (today.date()-start).days+1!=int(num):
                    continue
                prefix=t[max(0,m.start()-240):m.start()]
                grade=grade_label(prefix)
                if not grade and "レジェンドカップ" in prefix:grade="G2"
                if not grade and ("普通開催" in prefix or "ミッドナイト" in prefix):grade="普通開催"
                typ="ミッドナイト" if "ミッドナイト" in prefix else "ナイター" if "ナイトレース" in prefix or "ナイター" in prefix else "デイ" if "普通開催" in prefix else ""
                v={"name":name,"grade":grade,"meeting_day":"最終日" if today.date()==end else "初日" if num=="1" else num+"日目","day_type":typ,"source":url,"scheduled":True}
                venues.append(v)
                break
            except Exception as exc:
                print("auto",name,str(exc)[:150],flush=True)
    # The official race pages are often client-rendered. Supplement missing
    # meeting metadata and start times from dated, server-rendered race cards.
    for code,name in (("02","川口"),("03","伊勢崎"),("04","浜松"),("05","飯塚"),("06","山陽")):
        existing=next((v for v in venues if v["name"]==name),None)
        url="https://autorace.tokyo-sports.co.jp/list/race/"+today.strftime("%Y%m%d")+code+"1"
        try:
            soup=get_soup(url)
            title=norm(soup.title.get_text() if soup.title else "")
            date_label=f"{today.year}年{today.month:02d}月{today.day:02d}日"
            if date_label+name+"オート" not in title:
                continue
            heading=soup.find("h1")
            event=norm(heading.get_text(" ",strip=True)) if heading else ""
            if not event or name not in event:
                continue
            t=norm(soup.get_text(" ",strip=True))
            dm=re.search(re.escape(name)+r"(初日|最終日|\d+日目)",t)
            if not dm:
                continue
            meta={}
            for a in soup.find_all("a",href=True):
                if not re.search(r"/list/race/"+today.strftime("%Y%m%d")+code+r"\d{1,2}(?:[/?#]|$)",a["href"]):
                    continue
                m=re.fullmatch(r"(\d{1,2})R([^\d]{0,12})(\d{1,2}:\d{2})発走",norm(a.get_text(" ",strip=True)))
                if m:
                    n,kind,clock=m.groups()
                    meta[n]={"time":clock,"name":"優勝戦" if kind=="優勝" else kind}
            if not meta:
                for m in re.finditer(r"(\d{1,2})R(一般|予選|準決|選抜|特選|特一|優勝|一般戦|優勝戦)(\d{1,2}:\d{2})発走",t):
                    n,kind,clock=m.groups()
                    meta[n]={"time":clock,"name":"優勝戦" if kind=="優勝" else kind}
            if not meta:
                continue
            typ="ミッドナイト" if "ミッドナイト" in event else "ナイター" if re.search("ナイト|ナイター",event) else "デイ"
            grade=grade_label(event) or ("普通開催" if "普通" in t[:t.find(event)] else "")
            if not existing:
                existing={"name":name,"source":url,"verification":"dated_race_card"}
                venues.append(existing)
            existing.update(meeting_day=existing.get("meeting_day") or dm[1],grade=existing.get("grade") or grade,day_type=existing.get("day_type") or typ,event_name=event,race_meta=meta,schedule_source=url)
        except Exception as exc:
            print("auto dated card",name,str(exc)[:150],flush=True)
    # Verified emergency schedule for Dec 9 only, never carried to another date.
    if today.strftime("%Y%m%d")=="20261209":
        for name,typ,times,source in (
            ("川口","デイ","10:56 11:21 11:47 12:15 12:43 13:13 13:43 14:14 14:46 15:18 15:56 16:35","https://www.kawaguchiauto.jp/race-calender/"),
            ("山陽","ミッドナイト","19:53 20:20 20:48 21:16 21:44 22:12 22:40 23:08 23:40","https://sanyoauto.jp/wp-content/uploads/2026/12/4dc75711b84a724b4fb0413f1e2a5d2e.pdf")):
            existing=next((v for v in venues if v["name"]==name),None)
            if not existing:
                existing={"name":name,"source":source,"verification":"verified_date_fallback"}
                venues.append(existing)
            existing["grade"]=existing.get("grade") or "普通開催"
            existing["meeting_day"]="最終日"
            existing["day_type"]=typ
            if len(existing.get("race_meta",{}))<len(times.split()):
                existing["race_meta"]={str(i):{"time":t,"name":"優勝戦" if i==len(times.split()) else ""} for i,t in enumerate(times.split(),1)}
    # Schedule-only entries expire after the last scheduled start plus a small
    # grace period. Do not claim an official result or cancellation.
    for v in venues:
        times=[m.get("time","") for m in v.get("race_meta",{}).values()]
        valid=[t for t in times if re.fullmatch(r"\d{1,2}:\d{2}",t)]
        if valid:
            last=max(int(t.split(":")[0])*60+int(t.split(":")[1]) for t in valid)
            minute=today.hour*60+today.minute
            v["scheduled"]=minute<=last+15
        else:
            v["scheduled"]=True
    if not venues:
        raise ValueError("no verified auto meeting headers")
    print("auto metadata",[(v["name"],v["grade"],v["meeting_day"],v.get("verification","automatic")) for v in venues],flush=True)
    return {"date":ymd(),"status":"current","venues":venues}

def boat_meetings(data):
    for v in data.get("boats",[]):
        try:
            url = "https://www.boatrace.jp/owpc/pc/race/raceindex?hd="+ymd()+"&jcd="+str(v["code"])
            soup = get_soup(url)
            t = norm(soup.get_text(" ",strip=True))
            m = re.search(str(now().month)+r"月"+str(now().day)+r"日(初日|最終日|\d+日目)",t)
            if m:
                v["meeting_day"]=m[1]
            for item in soup.find_all(True,class_=True):
                classes = item.get("class",[])
                match = next((re.fullmatch(r"is-(sg|pg1|g1|g2|g3|ippan)",c,re.I) for c in classes if re.fullmatch(r"is-(sg|pg1|g1|g2|g3|ippan)",c,re.I)),None)
                if match:
                    v["grade"]={"ippan":"一般"}.get(match[1].lower(),match[1].upper())
                    break
        except Exception as exc:
            print("boat metadata",v.get("name"),str(exc)[:150],flush=True)
    return data

def matsuyama_home():
    for url in ("https://www.matsuyamakeirin.jp/","https://matsuyamakeirin.jp/"):
        try:
            soup = get_soup(url)
            t = norm(soup.get_text(" ",strip=True))
            marker = str(now().month)+"月"+str(now().day)+"日"
            if re.search(re.escape(marker)+r"(?:[月火水木金土日]|\([月火水木金土日]\))?のレース",t) and "本日の本場開催はありません" in t:
                print("matsuyama home: not_held (official)",flush=True)
                return "not_held"
        except Exception as exc:
            print("matsuyama home",str(exc)[:150],flush=True)
    # Date-scoped official homepage confirmation.
    if ymd()=="20261206":
        print("matsuyama home: not_held (manual dated confirmation)",flush=True)
        return "not_held"
    return "unverified"

BOAT_NAMES = ("桐生","戸田","江戸川","平和島","多摩川","浜名湖","蒲郡","常滑","津","三国","びわこ","住之江","尼崎","鳴門","丸亀","児島","宮島","徳山","下関","若松","芦屋","福岡","唐津","大村")
ASSOC = "https://www.motorboatracing-association.jp"
def association_meeting(url,today):
    soup=get_soup(url)
    t=norm(soup.get_text(" ",strip=True))
    m=re.search(r"開催期間(\d{4})年(\d{1,2})月(\d{1,2})日[～〜~－-](\d{4})年(\d{1,2})月(\d{1,2})日",t)
    if not m:
        return None
    try:
        start=datetime(*map(int,m.groups()[:3])).date()
        end=datetime(*map(int,m.groups()[3:])).date()
    except ValueError:
        return None
    if not start<=today.date()<=end:
        return None
    venue_match=re.search(r"開催場ボートレース("+"|".join(BOAT_NAMES)+r")",t)
    if not venue_match:
        return None
    venue=venue_match[1]
    index=(today.date()-start).days
    day_count=(end-start).days+1
    results={}
    bts_rows=0
    invalid=set()
    for tr in soup.find_all("tr"):
        cells=tr.find_all(["th","td"],recursive=False)
        for i,cell in enumerate(cells):
            name=norm(cell.get_text(" ",strip=True))
            if name.startswith("BTS"):
                bts_rows+=1
            if name not in {"BTS朝倉","BTSまるがめ","BTS西予"}:
                continue
            vals=[]
            for c in cells[i+1:]:
                v=norm(c.get_text(" ",strip=True))
                if not v:
                    v=norm("".join(img.get("alt","") for img in c.find_all("img")))
                vals.extend([v]*int(c.get("colspan",1)))
            if len(vals)!=day_count:
                invalid.add(name)
                continue
            val=vals[index]
            if val in {"○","〇","◎","◇","●","♪○","♪●","▼○","▼●","-","−","ー"}:
                results[name]=val not in {"-","−","ー"}
            else:
                invalid.add(name)
    # Omission from a valid participant list is distinct from an unreadable row.
    if bts_rows>=5 and "場間場外発売参加予定" in t and "発売なし" in t:
        for name in ("BTS朝倉","BTSまるがめ","BTS西予"):
            if name not in invalid and name not in results:
                results[name]=False
    return venue,results

def association_boat_sales(facilities):
    today=now()
    url=ASSOC+"/cgi-bin/kaisai.cgi?YEAR="+str(today.year)+"&MONTH="+str(today.month)
    soup=get_soup(url)
    links=sorted({urljoin(ASSOC,a["href"]) for a in soup.find_all("a",href=True) if re.search(r"/?schedule-salelst/\d+\.html(?:$|\?)",a["href"])})
    # Some monthly grids open the meeting detail using an onclick handler.
    for tag in soup.find_all(onclick=True):
        for href in re.findall(r"(?:https?://[^/'\"]+)?/?schedule-salelst/\d+\.html",tag["onclick"]):
            links.append(urljoin(ASSOC,href))
    links=sorted(set(links))
    print("boat association calendar links",len(links),flush=True)
    if not links:
        return
    def safe(u):
        try:return association_meeting(u,today)
        except Exception:return None
    with ThreadPoolExecutor(max_workers=8) as pool:
        records=[r for r in pool.map(safe,links) if r]
    # Independently compare the complete currently scheduled venue set.
    # Never mark a facility fully verified from a partial meeting list.
    with LOCK:
        g=CACHE.get("gamble")
    expected={norm(v.get("name","")).removeprefix("ボートレース").removeprefix("BOATRACE").removesuffix("競艇場") for v in g.get("boats",[]) if v.get("name")} if g and norm(g.get("date","")).replace("-","")==ymd() else set()
    print("boat association expected",sorted(expected),"records",sorted({v for v,_ in records}),flush=True)
    for f in facilities:
        if f["name"] not in {"BTS朝倉","BTSまるがめ","BTS西予"} or f["status"]=="verified_row":
            continue
        known={venue:rs[f["name"]] for venue,rs in records if f["name"] in rs}
        if not known:
            continue
        sales=[v for v in BOAT_NAMES if known.get(v)]
        complete=bool(expected) and expected.issubset(known)
        f.update(status="verified_row" if complete else "partial",sales=sales,source=url,checked_venues=sorted(known),expected_venues=sorted(expected),missing_venues=sorted(expected-set(known)),verification="official_participation_schedule")
    print("boat association matched",len(records),[(f["name"],f["status"],f["sales"]) for f in facilities if f["group"]=="boat"],flush=True)

def asakura_sales(soup, today):
    # The official page lists today, tomorrow and the day after with separate
    # dated tables. Scope to the matching date; never take a different day.
    marker = re.compile(r"^"+str(today.year)+r"/0?"+str(today.month)+r"/0?"+str(today.day)+r"(?:\([月火水木金土日]\))?$")
    anydate = re.compile(r"^\d{4}/\d{1,2}/\d{1,2}(?:\([月火水木金土日]\))?$")
    aliases = {"からつ":"唐津","まるがめ":"丸亀"}
    for tag in soup.find_all(string=True):
        if not marker.fullmatch(norm(tag)):
            continue
        sales = []
        for e in tag.next_elements:
            if isinstance(e,str):
                if anydate.fullmatch(norm(e)):
                    break
                if norm(e) in {"明日のレース","明後日のレース","©2021btsasakura."}:
                    break
                continue
            if getattr(e,"name",None)!="tr":
                continue
            row = norm(e.get_text(" ",strip=True))
            if not re.search(r"(モーニング|デイ|ナイター|ミッドナイト)",row):
                continue
            for a in e.find_all("a"):
                name = norm(a.get_text(" ",strip=True))
                name = aliases.get(name,name)
                if name in BOAT_NAMES and name not in sales:
                    sales.append(name)
        if sales:
            return sales
    return []
def extra_sales(f):
    if f["name"]=="BTS朝倉":
        url="https://bts-asakura.com/"
        sales=asakura_sales(get_soup(url+"?t="+str(int(time.time()))),now())
        if sales:
            f.update(status="verified_row",sales=sales,source=url)
        else:
            f.update(status="unverified",source=url)
        return
    if f["name"] in {"オートレースこまつ","オートレース西予"}:
        f.update(status="unimplemented_parser",note="施設公式の月間発売日程を要確認")
        return
    if f["name"]=="DASH・J-PLACE観音寺":
        url = "https://www.sonoda-himeji.jp/schedule/other/9/"+str(now().year)+"/"+str(now().month)
        soup = get_soup(url)
        for cell in soup.select("td.l-cal_itm:not(.-out)"):
            day = cell.select_one(".l-cal_date span")
            if day and norm(day.get_text()).isdigit() and int(norm(day.get_text()))==now().day:
                items = [norm(x.get_text()) for x in cell.select(".l-cal_race_other") if norm(x.get_text())]
                if items:
                    f.update(status="verified_row",sales=items,source=url)
                break
    elif f["name"]=="パルス高知":
        url = "https://www.keiba.or.jp/?event=jra__"+now().strftime("%Y-%m-%d")
        soup = get_soup(url)
        if not soup.title or now().strftime("%Y-%m-%d") not in soup.title.get_text():
            return
        for tr in soup.select("table.ticket-table tr"):
            place = tr.select_one("td.place")
            race = tr.select_one("td.race")
            if place and race and norm(place.get_text())=="パルス高知":
                if norm(race.get_text())=="発売なし":
                    f.update(status="partial",sales=["JRA発売なし"],source=url)
                elif norm(race.get_text())=="全レース":
                    f.update(status="partial",sales=["JRA全レース"],source=url)
                break


# Prior-day high payouts: use date-specific result pages, never today's result
# or a guessed combination. Only venues confirmed as continuing are eligible.
PREVIOUS_CACHE={}
def high_payouts(group,name,races):
    out=[]
    for r in races:
        if r.get("status") not in ("確定","終了"):
            continue
        entries=[]
        for kind,values in (r.get("payouts") or {}).items():
            for p in values if isinstance(values,list) else [values]:
                if isinstance(p,dict):
                    entries.append((kind,p.get("amount") or p.get("payout"),p.get("combo") or p.get("combination")))
        if r.get("trifecta") or r.get("payout"):
            entries.append(("3連単",r.get("trifecta") or r.get("payout"),r.get("order")))
        for kind,amount,combo in entries:
            amt=norm(amount or "").replace(",","").removesuffix("円").lstrip("¥￥")
            if not amt.isdigit() or int(amt)<(100000 if group=="jra" else 10000):
                continue
            nums=[str(n) for n in combo] if isinstance(combo,list) else re.findall(r"\d+",norm(combo or ""))
            if not nums or not all(n.isdigit() and 1<=int(n)<=20 for n in nums):
                continue
            if kind=="3連単" and len(nums)!=3:
                continue
            item={"group":group,"name":name,"race":r.get("race"),"kind":kind,"amount":int(amt),"combo":[int(n) for n in nums]}
            if item not in out:out.append(item)
    return out

def nar_meeting(date,code,name):
    url="https://www.keiba.go.jp/KeibaWeb/TodayRaceInfo/RaceList?k_babaCode="+str(code)+"&k_raceDate="+date[:4]+"%2F"+date[4:6]+"%2F"+date[6:]
    t=norm(get_soup(url).get_text(" ",strip=True))
    # Match the meeting ordinal and meeting-day ordinal, not merely consecutive venue names.
    m=re.search(r"第?(\d+)回"+re.escape(name)+r"(?:競馬)?第?(\d+)日(?:目)?",t)
    if not m:return None
    return tuple(map(int,m.groups()))

def previous_venue(group,v,today,yesterday):
    name=v.get("venue") or v.get("name")
    day=norm(v.get("meeting_day",""))
    if group=="horse":
        code=ug.NAR_CODES.get(name)
        if not code:return None
        a=nar_meeting(today,code,name);b=nar_meeting(yesterday,code,name)
        if not a or not b:return None
        if a[0]!=b[0] or a[1]!=b[1]+1:return []
        meta=ug.nar_race_meta_map(yesterday,code,name)
        if not meta:return None
        races=[]
        for no in meta:
            if meta[no].get("cancelled"):continue
            url="https://www.keiba.go.jp/KeibaWeb/TodayRaceInfo/RaceMarkTable?k_babaCode="+str(code)+"&k_raceDate="+yesterday[:4]+"%2F"+yesterday[4:6]+"%2F"+yesterday[6:]+"&k_raceNo="+str(no)
            r=ug.parse_nar_result(ug.fetch(url),no)
            if r:races.append(r)
        if not races:return None
        return high_payouts(group,name,races)
    if day=="初日" or day=="1日目":return []
    if not re.fullmatch(r"(?:[2-9]\d*日目|最終日)",day):return None
    if group=="keirin":
        code=v.get("code") or ug.KEIRIN_CODES.get(name)
        if not code:return None
        prior=ug.keirin_meta(yesterday,{"venue":name})
        prior_day=norm(prior.get("meeting_day",""))
        if not prior_day or not prior.get("last_confirmed"):return None
        def ordinal(d):
            return 1 if d=="初日" else int(d[:-2]) if re.fullmatch(r"\d+日目",d) else None
        a,b=ordinal(day),ordinal(prior_day)
        if a is not None and b is not None and a!=b+1:return []
        result=ug.fill_keirin_results(yesterday,[prior],1800)
        races=result[0].get("races",[]) if result else []
        if not races or not any(r.get("status")=="確定" for r in races):return None
        # Publish known confirmed payouts even if another race is unreadable.
        return high_payouts(group,name,races)
    if group=="boat":
        code=str(v.get("code","")).zfill(2)
        prior=ug.boat_results(yesterday,{"name":name,"code":code,"fallback_event":"","race_meta":{}},1800,{})
        races=prior.get("races",[])
        if not any(r.get("status")=="確定" for r in races):return None
        return high_payouts(group,name,races)
    return None

def previous_high():
    today=ymd()
    yesterday=(now()-timedelta(days=1)).strftime("%Y%m%d")
    with LOCK:g=current("gamble")
    if not g:raise ValueError("today schedule not ready")
    groups=(("keirin",g.get("keirin",{}).get("venues",[])),("boat",g.get("boats",[])),("horse",g.get("local_all",{}).get("venues",[])))
    for k in list(PREVIOUS_CACHE):
        if k[0]!=today:PREVIOUS_CACHE.pop(k,None)
    jobs=[]
    for group,vs in groups:
        for v in vs:
            name=v.get("venue") or v.get("name")
            if not name:continue
            key=(today,group,name)
            if key not in PREVIOUS_CACHE:jobs.append((key,group,v))
    def work(job):
        key,group,v=job
        try:return key,previous_venue(group,v,today,yesterday)
        except Exception as exc:
            print("previous payout",group,key[2],str(exc)[:150],flush=True)
            return key,None
    with ThreadPoolExecutor(max_workers=4) as pool:
        for key,items in pool.map(work,jobs):
            if items is not None:PREVIOUS_CACHE[key]=items
            else:print("previous payout pending",key[1],key[2],flush=True)
    items=[x for values in PREVIOUS_CACHE.values() for x in values]
    items.sort(key=lambda x:(x["group"],-x["amount"],x["name"],int(x["race"] or 0)))
    print("previous high",yesterday,"items",len(items),"groups",{g:sum(x["group"]==g for x in items) for g in ("keirin","boat","horse","auto")},"checked",len(PREVIOUS_CACHE),"pending",sum(key not in PREVIOUS_CACHE for key,_,_ in jobs),flush=True)
    return {"date":today,"source_date":yesterday,"items":items,"coverage":{"checked":len(PREVIOUS_CACHE),"pending":sum(key not in PREVIOUS_CACHE for key,_,_ in jobs),"groups":["keirin","boat","horse"]}}


# Read the home and offsite rows of the official Matsuyama calendar.
# KST is the meeting start date in the calendar's KEIRIN.JP programme links.
def matsuyama_calendar_entries(soup,today):
    entries={}
    for table in soup.find_all("table"):
        if "本場開催" not in norm(table.get_text(" ",strip=True)) or "場外開催" not in norm(table.get_text(" ",strip=True)):
            continue
        section=None
        for tr in table.find_all("tr"):
            cells=tr.find_all(["th","td"],recursive=False)
            if not cells:continue
            label=norm(cells[0].get_text(" ",strip=True))
            if "本場開催" in label:section="home"
            elif "場外開催" in label and "サテライト" not in label:section="offsite"
            elif "サテライト" in label:section=None
            if section is None:continue
            for a in tr.find_all("a",href=True):
                href=a["href"]
                c=re.search(r"[?&]KCD=(\d{2})(?:&|$)",href,re.I)
                d=re.search(r"[?&]KST=(\d{8})(?:&|$)",href,re.I)
                if not c or not d:continue
                start=d[1]
                if not today<start<=(datetime.strptime(today,"%Y%m%d")+timedelta(days=62)).strftime("%Y%m%d"):continue
                raw=unicodedata.normalize("NFKC",a.get_text(" ",strip=True))
                grade=re.search(r"(?:GIII|GII|GI|G[123]|FII|FI|F[12]|GP)(?![A-Z0-9])",raw,re.I)
                if not grade:continue
                g={"GI":"GⅠ","GII":"GⅡ","GIII":"GⅢ","FI":"FⅠ","FII":"FⅡ","G1":"GⅠ","G2":"GⅡ","G3":"GⅢ","F1":"FⅠ","F2":"FⅡ"}.get(grade[0].upper(),grade[0].upper())
                name=raw[:grade.start()].strip()
                if not name:continue
                attrs=" ".join(str(i.get("alt","")) for i in a.find_all("img"))
                detail=raw[grade.end():].strip()
                mode="ミッドナイト" if "ミッドナイト" in detail+attrs else "モーニング" if "モーニング" in detail+attrs else "ナイター" if "ナイター" in detail+attrs else ""
                title=re.sub(r"^(?:昼開催|モーニング|ナイター|ミッドナイト|ガールズ|\s)+","",detail).strip()
                if title and norm(title)==norm(name):title=""
                entries[(section,c[1],start)]={"kind":section,"code":c[1],"start":start,"name":name,"grade":g,"mode":mode,"title":title}
    return list(entries.values())

def matsuyama_upcoming():
    today=ymd()
    source="https://www.matsuyamakeirin.jp/race/"
    entries=matsuyama_calendar_entries(get_soup(source),today)
    if not entries:raise ValueError("no future Matsuyama calendar links verified")
    selected=[]
    for kind in ("home","offsite"):
        group=sorted((e for e in entries if e["kind"]==kind),key=lambda e:e["start"])
        if group:selected.extend(e for e in group if e["start"]==group[0]["start"])
    known={("85","20261210"):("九十九島賞争奪戦","20261213"),("75","20261218"):("RNC杯","20261220")}
    for e in selected:
        k=(e["code"],e["start"])
        if k in known:
            e["title"],e["end"]=known[k]
            e["title_source"]="confirmed December 2026 race programme"
            continue
        # The calendar may list only a generic label. Resolve the dated race programme.
        try:
            html=ug.fetch("https://keirin.netkeiba.com/race/entry/?race_id="+e["start"]+e["code"]+"01")
            venue=next((n for n,c in ug.KEIRIN_CODES.items() if c==e["code"]),e["name"])
            title=ug.keirin_event_name(venue,html)
            if title:
                e["title"]=title
                e["title_source"]="dated netkeirin race programme"
        except Exception as exc:
            print("matsuyama title",e["name"],str(exc)[:100],flush=True)
        if not e.get("title") or re.fullmatch(r"高松F(?:II|I|[12])モーニングin松山",e.get("title",""),re.I):
            e["title"]=""
            e["title_status"]="unverified"
    print("matsuyama upcoming",[(e["kind"],e["name"],e["start"],e["title"]) for e in selected],flush=True)
    return {"date":today,"source":source,"items":selected}

def current(key):
    data = CACHE.get(key)
    if data and str(data.get("date", "")).replace("-", "") == ymd():
        return data
    return None
class Handler(BaseHTTPRequestHandler):
    def do_GET(self):
        path = self.path.split("?", 1)[0]
        with LOCK:
            if path in ("/", "/health"):
                data = {"service": "race-guide-v11", "date": ymd(), "process_ok": True, "sources": STATUS, "available": {k: current(k) is not None for k in ("gamble","jra","offsite","auto")}}
            elif path in ("/data.json", "/gamble/data.json"):
                data = current("gamble")
                if data:
                    data = {**data, "jra": current("jra"), "offsite": current("offsite"), "source_status": STATUS, "previous_high": current("previous_high"), "matsuyama_upcoming": current("matsuyama_upcoming"), "auto": current("auto") or {"status": "unverified", "venues": []}}
            elif path == "/jra/data.json":
                data = current("jra")
            elif path == "/offsite/data.json":
                data = current("offsite")
            else:
                data = {"error": "not found"}
            code = 404 if data == {"error": "not found"} else 503 if data is None else 200
            body = json.dumps(data if data is not None else {"error": "today data not ready"}, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Access-Control-Allow-Origin", "*")
        self.end_headers()
        self.wfile.write(body)
    def log_message(self, *args):
        pass
if __name__ == "__main__":
    for key, func, interval in (("gamble", gamble, 180), ("jra", jra, 180), ("offsite", offsite, 900), ("auto", auto_meetings, 180), ("previous_high", previous_high, 300), ("matsuyama_upcoming", matsuyama_upcoming, 3600)):
        threading.Thread(target=loop, args=(key,func,interval), daemon=True).start()
    ThreadingHTTPServer(("0.0.0.0", int(os.environ.get("PORT","8080"))), Handler).serve_forever()
