"""Build a short-lived snapshot from the public Matsuyama Airport board."""
from datetime import datetime
from html import unescape
from pathlib import Path
from urllib.request import Request, urlopen
from zoneinfo import ZoneInfo
import json
import re
import sys

URL = "https://www.matsuyama-airport.co.jp/flight/timetable.html"
JST = ZoneInfo("Asia/Tokyo")
TIME = re.compile(r"(?<!\d)([01]?\d|2[0-3]):([0-5]\d)(?!\d)")

def values(s):
    return unescape(re.sub(r"<[^>]*>", "", s)).translate(dict.fromkeys([60, 62, 38, 34, 39, 96])).strip()

def pad(match):
    return f"{int(match[1]):02}:{match[2]}"

def minute(t):
    h, m = map(int, t.split(":"))
    return h * 60 + m

def parse_board(html, now):
    board = {"ok": True, "updatedAt": now.strftime("%Y年%m月%d日 %H:%M"), "source": URL}
    date = now.strftime("%Y%m%d")
    for name in ("departure", "arrival"):
        match = re.search(r'<table\b[^>]*class=["\']'+name+r'["\'][^>]*>(.*?)</table>', html, re.S | re.I)
        if not match:
            raise ValueError("Missing airport table: " + name)
        rows = []
        day_anchors = set()
        for tr in re.findall(r"<tr\b[^>]*>(.*?)</tr>", match[1], re.S | re.I):
            cells = re.findall(r"<td\b[^>]*>(.*?)</td>", tr, re.S | re.I)
            if len(cells) < 5 or not re.search(r"<span>便名</span>", cells[3]):
                continue
            for ds in re.findall(r"(?:boardingDate|std|sta)=(20\d{6})", tr):
                day_anchors.add(ds)
            clocks = TIME.finditer(cells[0])
            begin = next(clocks, None)
            revised = next(clocks, None)
            numbers = re.findall(r"\d{1,5}", values(cells[3]))
            if not begin or not numbers:
                raise ValueError("Malformed airport row")
            scheduled, changed = pad(begin), pad(revised or begin)
            status_cells = re.split(r'<span>(?:変更|備考)</span>', cells[4])
            if len(status_cells) != 3:
                raise ValueError("Missing official change/status column")
            change, status = [values(x).strip("-") for x in status_cells[1:]]
            delta = (minute(changed) - minute(scheduled) + 720) % 1440 - 720
            rows.append(dict(place=values(cells[1]).removeprefix("行き先").removeprefix("出発地"),
                             numbers=numbers, scheduled=scheduled, changed=changed,
                             changeText=change, status=status, deltaMinutes=delta))
        if len(rows) < 10 or day_anchors != {date}:
            raise ValueError("Airport board absent, partial, or from a different day")
        board[name + "s"] = rows
    return {"generatedAtJst": now.isoformat(timespec="seconds"), "airport": board}

def update(target, fixture=None):
    if fixture:
        html = Path(fixture).read_text()
    else:
        request = Request(URL, headers={"User-Agent": "Matsuyama transport display (public timetable)", "Cache-Control": "no-cache"})
        with urlopen(request, timeout=8) as response:
            if response.geturl() != URL:
                raise ValueError("Unexpected airport source")
            html = response.read(512 * 1024).decode("utf-8")
    snapshot = parse_board(html, datetime.now(JST))
    tmp = target.with_suffix(".tmp")
    tmp.write_text(json.dumps(snapshot, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")
    tmp.replace(target)

if __name__ == "__main__":
    update(Path(sys.argv[1]), sys.argv[2] if len(sys.argv) > 2 else None)
