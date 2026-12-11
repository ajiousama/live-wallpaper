"""Refresh official Matsuyama outer-port cruise visits without touching other boards."""
import json
import re
import unicodedata
from datetime import date, datetime, timedelta
from pathlib import Path
from zoneinfo import ZoneInfo

import requests
from bs4 import BeautifulSoup

BASE = Path(__file__).resolve().parents[1] / "transport/r15-dev"
URL = "https://www.city.matsuyama.ehime.jp/shisei/keikaku/kanko/cruisezyoho.html"
SOURCE = "matsuyama_city_cruise"
PORT = "松山港外港第1ふ頭"


def normalize(value):
    return unicodedata.normalize("NFKC", value).strip()


def parse_date(value):
    m = re.fullmatch(r"(\d{4})年(\d{1,2})月(\d{1,2})日(?:\([月火水木金土日]\))?", re.sub(r"\s+", "", normalize(value)))
    if not m:
        raise ValueError("Unsupported cruise date: " + value)
    return date(*map(int, m.groups()))


def parse_time(value):
    m = re.fullmatch(r"(\d{1,2}):(\d{2})", re.sub(r"\s+", "", normalize(value)))
    if not m:
        raise ValueError("Unsupported cruise time: " + value)
    h, minute = map(int, m.groups())
    if not (0 <= h < 24 and 0 <= minute < 60):
        raise ValueError("Invalid cruise time: " + value)
    return f"{h:02}:{minute:02}"


def parse(html, today):
    soup = BeautifulSoup(html, "html.parser")
    records = []
    parsed = 0
    ids = set()
    for table in soup.find_all("table"):
        header = normalize(" ".join(t.get_text(" ", strip=True) for t in table.find_all("th")))
        if not all(word in header for word in ("入港", "出港", "船名")):
            # Some municipal tables use TDs for their header.
            first = table.find("tr")
            header = normalize(first.get_text(" ", strip=True)) if first else ""
            if not all(word in header for word in ("入港", "出港", "船名")):
                continue
        for tr in table.find_all("tr"):
            cells = tr.find_all(["td", "th"], recursive=False)
            if not cells:
                continue
            values = [c.get_text(" ", strip=True) for c in cells]
            if "入港" in values[0]:
                continue
            if "中止" in " ".join(values) or tr.find(["del", "s", "strike"]):
                continue
            if len(values) != 8:
                raise ValueError("Unexpected cruise table row: " + repr(values))
            ad, at, dd, dt, ship, company, previous, following = values
            ad, dd = parse_date(ad), parse_date(dd)
            at, dt = parse_time(at), parse_time(dt)
            if not ship or not company or (dd, dt) <= (ad, at):
                raise ValueError("Invalid cruise visit: " + repr(values))
            parsed += 1
            if dd < today - timedelta(days=1):
                continue
            key = f"matsuyama-cruise-{ad}-{at.replace(':', '')}-{ship}"
            if key in ids:
                continue
            ids.add(key)
            common = dict(board="port", kind="cruise", source=SOURCE,
                          service=company, shipName=ship, port=PORT, arrivalPort=PORT,
                          noSyntheticArrival=True, info=f"大型クルーズ船 {ship}｜市公式寄港予定（変更あり）",
                          reference=URL, cruiseCallId=key)
            records.extend([
                dict(common, id=key+"-in", direction="arrival", time=at,
                     origin=previous or "未公表", dest=PORT, dates=[ad.isoformat()]),
                dict(common, id=key+"-out", direction="departure", time=dt,
                     origin=PORT, dest=following or "未公表", dates=[dd.isoformat()]),
            ])
    if not parsed:
        raise ValueError("No recognizable official cruise visits; retaining previous schedule")
    return records


def update():
    today = datetime.now(ZoneInfo("Asia/Tokyo")).date()
    path = BASE / "schedule.json"
    data = json.loads(path.read_text(encoding="utf-8"))
    if data.get("cruiseDailyUpdate", {}).get("lastSuccess") == today.isoformat():
        return
    response = requests.get(URL, timeout=15, headers={"User-Agent": "MatsuyamaWallpaper/1.0"})
    response.raise_for_status()
    fresh = parse(response.content, today)
    # Successful official response replaces only current/future cruise visits.
    # Keep other transportation data and completed historical calls.
    past = [r for r in data["records"] if r.get("source") == SOURCE
            and all(d < (today - timedelta(days=1)).isoformat() for d in r.get("dates", []))]
    # Drop historical arrivals of ongoing calls when their paired departure is refreshed.
    fresh_ids = {r["id"] for r in fresh}
    past = [r for r in past if r["id"] not in fresh_ids]
    data["records"] = [r for r in data["records"] if r.get("source") != SOURCE] + past + fresh
    data["cruiseDailyUpdate"] = {"lastSuccess": today.isoformat(), "source": URL,
                                 "visits": len(fresh) // 2}
    output = json.dumps(data, ensure_ascii=False, indent=2) + "\n"
    path.write_text(output, encoding="utf-8")
    (BASE / "schedule.js").write_text("window.MATSUYAMA_DATA = " + output.rstrip() + ";\n", encoding="utf-8")
    print(f"Matsuyama official cruise visits refreshed: {len(fresh)//2}")


if __name__ == "__main__":
    update()
