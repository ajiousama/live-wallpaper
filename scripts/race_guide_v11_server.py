"""Independent v11 result API; never modifies the Pages repository."""
import json, os, re, subprocess, sys, threading, time, unicodedata
from datetime import datetime
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from zoneinfo import ZoneInfo
import requests
from bs4 import BeautifulSoup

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
        time.sleep(max(15, interval - (time.monotonic() - started)))
def run_script(name, path, datekey):
    subprocess.run([sys.executable, str(ROOT / "scripts" / name)], cwd=ROOT, check=True, timeout=420)
    data = json.loads((ROOT / path).read_text(encoding="utf-8"))
    if norm(data.get(datekey, "")).replace("-", "") != ymd():
        if datekey == "source_date":
            return {"date": ymd(), "source_date": data.get(datekey), "status": "today_unconfirmed", "venues": []}
        raise ValueError("source date mismatch")
    return data
def gamble():
    return run_script("update_gamble.py", "gamble/data.json", "date")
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
OTHER = {"BTS朝倉": "https://www.marugameboat.jp/", "BTSまるがめ": "https://www.marugameboat.jp/sp/m_jump/bts_marugame.htm", "BTS西予": "https://www1.marugameboat.jp/bts_seiyo.htm", "DASH・J-PLACE観音寺": "https://dash-satellite.com/kanonji/", "パルス高知": "https://www.keiba.or.jp/?page_id=192"}
def offsite():
    url = "https://keirin.jp/pc/votinglist?kday=" + ymd()
    facilities = [{"name": name, "group": "keirin", "status": "unverified", "sales": [], "source": url} for name in KEIRIN]
    facilities += [{"name": name, "group": "boat" if name.startswith("BTS") else "horse", "status": "unimplemented_parser", "sales": [], "source": source} for name, source in OTHER.items()]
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
    return {"date": ymd(), "checked_at": stamp(), "facilities": facilities, "source_error": failure}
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
                data = {"service": "race-guide-v11", "date": ymd(), "process_ok": True, "sources": STATUS, "available": {k: current(k) is not None for k in ("gamble","jra","offsite")}}
            elif path in ("/data.json", "/gamble/data.json"):
                data = current("gamble")
                if data:
                    data = {**data, "jra": current("jra"), "offsite": current("offsite"), "source_status": STATUS, "auto": {"status": "not_implemented", "venues": []}}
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
    for key, func, interval in (("gamble", gamble, 180), ("jra", jra, 180), ("offsite", offsite, 900)):
        threading.Thread(target=loop, args=(key,func,interval), daemon=True).start()
    ThreadingHTTPServer(("0.0.0.0", int(os.environ.get("PORT","8080"))), Handler).serve_forever()
