"""BRAVIA-only NAR result supplement from dated official payout lists."""
from concurrent.futures import ThreadPoolExecutor
from html import unescape
from html.parser import HTMLParser
import re
import unicodedata
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET

EPG='https://raw.githubusercontent.com/ajiousama/himitsu/main/public_sports_epg_local.xml'
NAR='https://www.keiba.go.jp/KeibaWeb/TodayRaceInfo/RefundMoneyList'
CODES={'帯広':3,'門別':36,'盛岡':10,'水沢':11,'浦和':18,'船橋':19,'大井':20,'川崎':21,'金沢':22,'笠松':23,'名古屋':24,'園田':27,'姫路':28,'高知':31,'佐賀':32}
def fetch(url):
    req=urllib.request.Request(url,headers={'User-Agent':'Mozilla/5.0 BRAVIA display mirror'})
    with urllib.request.urlopen(req,timeout=12) as r:return r.read()
def clean(x):
    return ' '.join(unescape(re.sub(r'<[^>]*>',' ',x)).split())
def epg_cards(body,date):
    root=ET.fromstring(body)
    names={c.get('id'):c.findtext('display-name','').replace('帯広ば','帯広') for c in root.findall('channel') if c.get('id','').startswith('chihou.')}
    out={}
    d=date.replace('-','')
    for p in root.findall('programme'):
        cid=p.get('channel');n=names.get(cid)
        if n not in CODES or not p.get('start','').startswith(d):continue
        title=unicodedata.normalize('NFKC',p.findtext('title',''));desc=unicodedata.normalize('NFKC',p.findtext('desc',''))
        m=re.search(r'【\s*(\d{1,2})R\s*】\s*(\d{1,2}:\d{2})発走',title)
        if not m or re.search('中止|取止め|取り止め|順延',title):continue
        mode=re.search(r'開催区分:\s*([^\n]+)', desc)
        lines=[x.strip() for x in desc.splitlines() if x.strip() and not re.match(r'^(地方競馬\s|開催区分:|発走予定:|取得元:|取得状態:)',x)]
        v=out.setdefault(n,{'name':n,'day_type':mode.group(1) if mode else '', 'race_meta':{},'races':[]})
        no=int(m.group(1));v['race_meta'][str(no)]={'time':m.group(2),'name':lines[0] if lines else ''}
    return {n:v for n,v in out.items() if len(v['race_meta'])>=6}
def parse_refunds(body,date,name):
    s=body.decode('utf-8',errors='replace')
    head=re.search(r'<h3 class="refund">(.*?)</h3>',s,re.S)
    expected=f'{int(date[:4])}年{int(date[5:7])}月{int(date[8:10])}日'
    if not head:return []
    label=clean(head.group(1))
    if expected not in label or name not in label:raise ValueError('wrong date or venue')
    results=[]
    for block in re.split(r'<div class="roundWrapper[^"]*">',s)[1:]:
        nr=re.search(r'<p class="roundNum">\s*(\d+)R\s*</p>',block)
        nt=re.search(r'<p class="roundName">(.*?)</p>',block,re.S)
        if not nr:continue
        # Only a published three-way sequential winning combination with yen payout
        # is a confirmed result; never infer a result from schedule or odds.
        found=re.findall(r'<th[^>]*>\s*三連単\s*</th>\s*<td[^>]*>\s*([0-9\s\-－]+?)\s*</td>\s*<td[^>]*>\s*([0-9,]+円)\s*</td>',block,re.S)
        if not found:continue
        no=int(nr.group(1));combo,payout=found[0]
        order=[int(x) for x in re.findall(r'\d+',combo)]
        if len(order)!=3 or len(set(order))!=3:continue
        # More than one published winning combination (dead heat) must not
        # be presented as a single unqualified result. Retain only the label.
        multiple=len(found)>1 or bool(re.search(r'<th[^>]*rowspan="[2-9]"[^>]*>\s*三連単',block,re.S))
        results.append({'race':no,'race_name':clean(nt.group(1)) if nt else '',
                        'status':'確定','order':[] if multiple else order,'payout':'複数組番' if multiple else payout})
    return results
def collect(date):
    cards=epg_cards(fetch(EPG+'?date='+date),date)
    def one(name):
        v=cards[name]
        u=NAR+'?'+urllib.parse.urlencode({'k_babaCode':CODES[name],'k_raceDate':date.replace('-','/')})
        try:
            v['races']=parse_refunds(fetch(u),date,name)
            for r in v['races']:
                m=v['race_meta'].get(str(r['race']),{})
                if m:r['scheduled_time']=m['time']
            print(f'NAR {name}: {len(v["races"])} confirmed / {len(v["race_meta"])} schedule')
        except Exception as exc:print(f'NAR {name}: result source unavailable: {exc}')
        return v
    with ThreadPoolExecutor(max_workers=4) as ex:return list(ex.map(one,cards))
def merge(base,supp,previous=None):
    """Preserve current/previous same-day official results and valid live times."""
    vs={v.get('name',v.get('venue')):v for v in base}
    prev={v.get('name',v.get('venue')):v for v in (previous or [])}
    for v in supp:
        name=v['name'];dst=vs.setdefault(name,{'name':name,'race_meta':{},'races':[],'day_type':v['day_type']})
        if not dst.get('day_type'):dst['day_type']=v['day_type']
        m=dst.setdefault('race_meta',{})
        for k,x in v.get('race_meta',{}).items():m.setdefault(k,x)
        current={int(r.get('race',r.get('no',0))):r for r in dst.get('races',[]) if isinstance(r,dict)}
        # Keep earlier confirmed results on temporary official source errors.
        for r in prev.get(name,{}).get('races',[]):
            no=int(r.get('race',0))
            if no and str(no) in m and r.get('status')=='確定' and current.get(no,{}).get('status') not in ('確定','中止','不成立'):
                current[no]=r
        for r in v['races']:
            no=r['race']
            if str(no) not in m:continue
            if current.get(no,{}).get('status') not in ('中止','不成立'):
                current[no]={**current.get(no,{}),**r}
        dst['races']=[current[k] for k in sorted(current) if k]
    return list(vs.values())
