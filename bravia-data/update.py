"""Copy only public race display fields; never change the source or other files."""
import datetime as dt
import json
import pathlib
import urllib.request
import sys
from nar_results import collect, merge

API = 'https://race-guide-api-production.up.railway.app/data.json'
JST = dt.timezone(dt.timedelta(hours=9))
OUTPUT = pathlib.Path(sys.argv[1] if len(sys.argv)>1 else 'bravia-data/latest.json')
def venues(x):
    if isinstance(x, dict): x = x.get('venues')
    return x if isinstance(x, list) else []
def compact_venue(v):
    fields = ('venue','name','display_name','grade','day_type','type','meeting_day','event_name','status','active','last_time')
    out = {k:v[k] for k in fields if k in v}
    meta=v.get('race_meta')
    if isinstance(meta,dict):
        out['race_meta']={str(k):{f:m[f] for f in ('name','time') if f in m} for k,m in meta.items() if str(k).isdigit() and isinstance(m,dict)}
    if isinstance(v.get('races'),list):
        out['races']=[{k:r[k] for k in ('race','no','scheduled_time','time','race_name','status','order','payout') if k in r} for r in v['races'] if isinstance(r,dict)]
    return out
def convert(d):
    result={k:d[k] for k in ('date','date_label','updated_at','updated_at_iso') if k in d}
    result['boats']=[compact_venue(v) for v in venues(d.get('boats')) if isinstance(v,dict)]
    for k in ('keirin','jra','local_all','auto'):
        result[k]={'venues':[compact_venue(v) for v in venues(d.get(k)) if isinstance(v,dict)]}
    if not any([result['boats'],*[result[k]['venues'] for k in ('keirin','jra','local_all','auto')]]):
        raise ValueError('empty snapshot; keep existing')
    return result
def stamp(d):
    return dt.datetime.fromisoformat(d['updated_at_iso'])
def main():
    req=urllib.request.Request(API,headers={'User-Agent':'BRAVIA public dashboard mirror'})
    with urllib.request.urlopen(req,timeout=25) as f:data=json.load(f)
    now=dt.datetime.now(JST); ts=stamp(data)
    if data['date']!=now.date().isoformat() or ts.date()!=now.date() or not (dt.timedelta(minutes=-2)<=now-ts<=dt.timedelta(minutes=30)):
        raise ValueError('upstream not current; keep existing')
    copy=convert(data)
    old=json.loads(OUTPUT.read_text()) if OUTPUT.exists() else {}
    if old and stamp(copy)<stamp(old):
        raise ValueError('source timestamp regressed; keep existing')
    previous=old.get('local_all',{}).get('venues',[]) if old.get('date')==copy['date'] else []
    try:
        supplement=collect(copy['date'])
        if supplement:copy['local_all']['venues']=merge(copy['local_all']['venues'],supplement,previous)
        elif previous and not copy['local_all']['venues']:copy['local_all']['venues']=previous
    except Exception as exc:
        print('NAR supplement temporarily unavailable:',exc)
        if previous and not copy['local_all']['venues']:copy['local_all']['venues']=previous
    if copy==old:
        print('No newer source snapshot or NAR results');return
    OUTPUT.parent.mkdir(parents=True,exist_ok=True)
    temp=OUTPUT.with_suffix('.tmp')
    temp.write_text(json.dumps(copy,ensure_ascii=False,separators=(',',':'))+'\n',encoding='utf-8')
    temp.replace(OUTPUT)
    print('Source timestamp:',copy['updated_at_iso'],'bytes:',OUTPUT.stat().st_size)
if __name__=='__main__':main()
