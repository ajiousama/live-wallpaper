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
def process(item):
    group,name,url=item
    key=group+"-"+name+".png"
    try:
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
        print(group,name,rgb.size,"->",crop.size,flush=True)
        return key,True
    except Exception as exc:
        print(group,name,"FAILED",str(exc),flush=True)
        return key,False
items=[(g,n,u) for g,entries in logos.items() for n,u in entries.items() if g in ("boat","horse","keirin","auto")]
with concurrent.futures.ThreadPoolExecutor(max_workers=12) as pool:
    results=dict(pool.map(process,items))
(out/"manifest.json").write_text(json.dumps(results,ensure_ascii=False))
