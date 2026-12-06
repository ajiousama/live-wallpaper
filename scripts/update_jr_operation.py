import json,re,datetime, pathlib,requests
from bs4 import BeautifulSoup
P=pathlib.Path("data/jr_operation.json")
TZ=datetime.timezone(datetime.timedelta(hours=9))
now=datetime.datetime.now(TZ)
url="https://www.jr-shikoku.co.jp/info/index.html"
try:
    old=json.loads(P.read_text())
except Exception:
    old={"items":[]}
try:
    r=requests.get(url,timeout=20,headers={"User-Agent":"Mozilla/5.0","Cache-Control":"no-cache"},params={"t":int(now.timestamp())})
    r.raise_for_status()
    soup=BeautifulSoup(r.content,"html.parser")
    lines=[re.sub(r"\s+"," ",x).strip() for x in soup.stripped_strings]
    items=[]
    found=False
    for i,line in enumerate(lines):
        m=re.search(r"(\d{4})/(\d{1,2})/(\d{1,2})\s+(\d{1,2}:\d{2})更新",line)
        if not m: continue
        found=True
        title=next((x for x in reversed(lines[max(0,i-5):i]) if re.search(r"予讃線|土讃線|予土線|高徳線|徳島線|牟岐線",x)),"")
        if not title or "予讃線" not in title or "集中工事" in title: continue
        date=f"{int(m[1]):04d}-{int(m[2]):02d}-{int(m[3]):02d}"
        if date!=now.date().isoformat(): continue
        block=[]
        for x in lines[i+1:i+35]:
            if re.search(r"^\d{4}/\d{1,2}/\d{1,2}.*更新",x) or re.match(r"^(予讃線|土讃線|予土線|高徳線|徳島線|牟岐線)\s*[《（( ]",x):break
            block.append(x)
        body=" ".join(block)
        first=re.split(r"。",body)[0]
        if not first: first=title
        if not re.search(r"運休|運転見合わせ|運転を見合わせ|遅れ|運転再開|点検|倒木|大雨",title+" "+body):continue
        items.append({"date":date,"time":m[4],"message":title+"　"+first[:180]})
    if not found and not any("現在、遅れ等の情報はありません" in x for x in lines):raise ValueError("unrecognized official page")
    if found and not items and any(x.get("date")==now.date().isoformat() for x in old.get("items",[])) and not any("現在、遅れ等の情報はありません" in x for x in lines):raise ValueError("no recognized current Yosan notice")
    data={"status":"ok","checked_at":now.isoformat(),"source":url,"items":items}
    print("JR operation",len(items),flush=True)
except Exception as e:
    data={**old,"status":"error","error":str(e)[:180]}
    print("JR operation failed; previous information retained:",e,flush=True)
P.write_text(json.dumps(data,ensure_ascii=False,indent=2)+"\n",encoding="utf-8")
