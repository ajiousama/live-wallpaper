const SOURCE='https://www.matsuyama-airport.co.jp/flight/timetable.html';
function clean(s){
  const entities={amp:'&',lt:'<',gt:'>',quot:'"',apos:"'",nbsp:' '};
  return s.replace(/<[^>]*>/g,'').replace(/&(#x[\da-f]+|#\d+|[a-z]+);/gi,(m,e)=>{
    if(e[0]!=='#') return entities[e]??m;
    const n=e[1].toLowerCase()==='x'?parseInt(e.slice(2),16):Number(e.slice(1));
    return n<=0x10ffff?String.fromCodePoint(n):'';
  }).replace(/[<>&"'`]/g,'').trim();
}
function parseBoard(html, now=new Date()){
  const jst=new Date(+now+9*3600000).toISOString().slice(0,19), day=jst.slice(0,10).replace(/-/g,'');
  const airport={ok:true,updatedAt:jst.slice(0,16).replace(/^(\d{4})-(\d\d)-(\d\d)T/,'$1年$2月$3日 '),source:SOURCE};
  for(const dir of ['departure','arrival']){
    const table=html.match(new RegExp('<table\\b[^>]*class=["\\x27]'+dir+'["\\x27][^>]*>([\\s\\S]*?)</table>','i'));
    if(!table) throw Error('Missing table');
    const days=new Set(), rows=[];
    for(const [,tr] of table[1].matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)){
      const cells=[...tr.matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi)].map(m=>m[1]);
      if(cells.length<5||!/<span>便名<\/span>/.test(cells[3])) continue;
      for(const m of tr.matchAll(/(?:boardingDate|std|sta)=(20\d{6})/g)) days.add(m[1]);
      const times=[...clean(cells[0]).matchAll(/([01]?\d|2[0-3]):([0-5]\d)/g)].map(m=>m[1].padStart(2,'0')+':'+m[2]);
      const numbers=clean(cells[3]).match(/\d{1,5}/g);
      const status=cells[4].split(/<span>(?:変更|備考)<\/span>/);
      if(!times.length||!numbers||status.length!==3) throw Error('Malformed row');
      const [scheduled,changed=scheduled]=times;
      const min=t=>60*Number(t.slice(0,2))+Number(t.slice(-2));
      rows.push({place:clean(cells[1]).replace(/^(?:行き先|出発地)/,''),numbers,scheduled,changed,changeText:clean(status[1]).replace(/^-+|-+$/g,''),status:clean(status[2]).replace(/^-+|-+$/g,''),deltaMinutes:(min(changed)-min(scheduled)+2160)%1440-720});
    }
    if(rows.length<10||days.size!==1||!days.has(day)) throw Error('Partial or wrong-day airport board');
    airport[dir+'s']=rows;
  }
  return {generatedAtJst:jst+'+09:00',airport};
}

export {parseBoard};
export default {
 async fetch(req,env,ctx){
  const url=new URL(req.url);
  const headers={'Access-Control-Allow-Origin':'https://ajiousama.github.io','Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Robots-Tag':'noindex'};
  if(req.method!=='GET'||url.pathname!=='/board')return new Response(null,{status:404,headers});
  const key=new Request(url.origin+'/board');
  try{
    const hit=await caches.default.match(key);
    if(hit){const data=await hit.json();return Response.json(data,{headers});}
    const r=await fetch(SOURCE,{signal:AbortSignal.timeout(6500),redirect:'manual',cf:{cacheTtl:0,cacheEverything:false},headers:{'Cache-Control':'no-cache','User-Agent':'Matsuyama transport display (public timetable)'}});
    if(!r.ok)throw Error('Unavailable');
    const html=await r.text();
    if(html.length>512*1024) throw Error('Unexpected size');
    const data=parseBoard(html);
    ctx.waitUntil(caches.default.put(key,Response.json(data,{headers:{...headers,'Cache-Control':'public, max-age=55'}})).catch(()=>{}));
    return Response.json(data,{headers});
  }catch(e){return Response.json({ok:false,message:'Airport board unavailable'},{status:503,headers});}
 }
}
