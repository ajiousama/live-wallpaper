"""Prepare original race logos for the wallpaper, without browser CORS."""
import concurrent.futures
import io
import json
import re
from pathlib import Path
import requests
from PIL import Image, ImageChops, ImageOps
root=Path("race-guide")
logos=json.loads(re.search(r"const historicLogos=(\{[^\n]+\});", (root/"index.html").read_text()).group(1))
out=root/"logos"
out.mkdir(exist_ok=True)
# Experimental derivative, separate from the original cropped assets.
TRIAL = {"唐津","宮島","びわこ","住之江","下関"}
def trial_logo(crop):
    w,h=crop.size
    # Retain the left mascot area; render venue name separately in HTML.
    # Avoid guessing the right edge of the common BOAT RACE lettering.
    left=crop.crop((0,0,max(1,round(w*.24)),h))
    diff=ImageChops.difference(left,Image.new("RGB",left.size,"white"))
    mask=ImageChops.lighter(ImageChops.lighter(*diff.split()[:2]),diff.split()[2]).point(lambda x:255 if x>15 else 0)
    box=mask.getbbox()
    return left.crop(box) if box else left

BOAT_IDS=["kiryu","toda","edogawa","heiwajima","tamagawa","hamanako","gamagori","tokoname","tsu","mikuni","biwako","suminoe","amagasaki","naruto","marugame","kojima","miyajima","tokuyama","shimonoseki","wakamatsu","ashiya","fukuoka","karatsu","omura"]
def process(item):
    group,name,url=item
    key=group+"-"+name+".png"
    try:
        if group == "boat":
            code=int(url.rsplit("/",1)[1].split("_")[0])
            url="https://raw.githubusercontent.com/ajiousama/himitsu/main/logos/public_sports/venues/boat_"+BOAT_IDS[code-1]+".png"
        response=requests.get(url,timeout=(4,8),headers={"User-Agent":"Mozilla/5.0"})
        response.raise_for_status()
        im=Image.open(io.BytesIO(response.content)).convert("RGBA")
        white=Image.new("RGBA",im.size,"white")
        white.alpha_composite(im)
        rgb=white.convert("RGB")
        diff=ImageChops.difference(rgb,Image.new("RGB",rgb.size,"white")).convert("RGB")
        mask=ImageChops.lighter(ImageChops.lighter(*diff.split()[:2]),diff.split()[2]).point(lambda x:255 if x>12 else 0)
        box=mask.getbbox()
        if not box: raise ValueError("blank image")
        x,y,r,b=box
        pad=max(2,round(min(r-x,b-y)*.035))
        crop=rgb.crop((max(0,x-pad),max(0,y-pad),min(rgb.width,r+pad),min(rgb.height,b+pad)))
        crop.save(out/key,optimize=True)
        if group == 'boat' and name in TRIAL:
            trial_logo(crop).save(out/('trial-'+key),optimize=True)
        print(group,name,rgb.size,"->",crop.size,flush=True)
        return key,True
    except Exception as exc:
        print(group,name,"FAILED",str(exc),flush=True)
        return key,False
items=[(g,n,u) for g,entries in logos.items() for n,u in entries.items() if g in ("boat","horse","keirin","auto")]
with concurrent.futures.ThreadPoolExecutor(max_workers=12) as pool:
    results=dict(pool.map(process,items))
(out/"manifest.json").write_text(json.dumps(results,ensure_ascii=False))
