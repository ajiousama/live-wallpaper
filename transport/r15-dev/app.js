(() => {
  // Compatibility path for the original Matsuyama_Transport_R15 Lively
  // wallpaper. If a cached legacy R15 HTML loads this newer app.js, exit
  // that old 4-screen UI and open the maintained workplace display directly.
  if (/\/transport\/r15-dev\/(?:index\.html|departures\.html)?$/.test(location.pathname)
      && !document.body.classList.contains('freewifi-tv')) {
    const target=new URL('../freewifi/',location.href);
    target.searchParams.set('pc','1');
    target.searchParams.set('lively','1');
    target.searchParams.set('_legacy_refresh',String(Date.now()));
    location.replace(target.href);
    return;
  }
  const data = window.MATSUYAMA_DATA;
  const $ = (id) => document.getElementById(id);
  const FREEWIFI_TV = document.body.classList.contains('freewifi-tv');
  // Aero K's winter service begins Jan 2. The international month importer
  // can see the recurring weekdays but not the separate launch-date notice.
  function normalizeCheongjuWinter(records) {
    const first='2027-01-02', last='2027-03-27';
    const dates=[];
    for(let ms=Date.parse(first), end=Date.parse(last); ms<=end; ms+=86400000) {
      const day=new Date(ms);
      if([2,4,6].includes(day.getUTCDay())) dates.push(day.toISOString().slice(0,10));
    }
    const result=records.filter(r=>!(r.board==='air' && r.source==='air_int' &&
      /^RF36[34]$/.test(String(r.service||'').replace(/\s/g,'')) && (!r.start||r.start<=last)));
    const common={board:'air',kind:'flight',dest:'清州',info:'国際線',source:'air_int',start:first,end:last,dates};
    return result.concat(
      {...common,id:'air-int-RF363-winter-2027',direction:'departure',time:'17:25',service:'RF 363',destinationArrivalScheduled:'19:00'},
      {...common,id:'air-int-RF364-winter-2027',direction:'arrival',time:'16:25',service:'RF 364',originDepartureTime:'14:50'}
    );
  }
  if(Array.isArray(data?.records)) data.records=normalizeCheongjuWinter(data.records);

  // A per-view virtual clock. Only enabled by explicit workplace ?test=1.
  // No system clock, live feeds, browser storage, or normal-wallpaper state is altered.
  const workplaceTestEnabled = FREEWIFI_TV &&
    document.documentElement.classList.contains('company-pc') &&
    new URLSearchParams(location.search).get('test') === '1';
  const clockQuery = new URLSearchParams(location.search);
  const realClockNow = () => Date.now();
  const clockPad = value => String(value).padStart(2,'0');
  const clockInputFromMs = ms => {
    const date=new Date(ms+9*3600000);
    return date.getUTCFullYear()+'-'+clockPad(date.getUTCMonth()+1)+'-'+
      clockPad(date.getUTCDate())+'T'+clockPad(date.getUTCHours())+':'+
      clockPad(date.getUTCMinutes());
  };
  function parseTestClockInput(raw) {
    const str=String(raw||'').trim();
    if(!/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d$/.test(str))return null;
    const ms=Date.parse(str+':00+09:00');
    return Number.isFinite(ms) && clockInputFromMs(ms)===str ? ms : null;
  }
  const testClockSpeeds = new Set([0,1,60,3600]);
  let testClockAnchor = workplaceTestEnabled ? parseTestClockInput(clockQuery.get('testAt')) : null;
  let testClockRealAnchor = realClockNow();
  let testClockSpeed = testClockAnchor!==null && testClockSpeeds.has(Number(clockQuery.get('testSpeed')))
    ? Number(clockQuery.get('testSpeed')) : 0;
  function effectiveClockMs() {
    return workplaceTestEnabled && testClockAnchor!==null
      ? testClockAnchor+(realClockNow()-testClockRealAnchor)*testClockSpeed
      : realClockNow();
  }
  const testClockChanged=()=>window.dispatchEvent(new Event('matsuyama-test-clock-changed'));
  const workplaceTestClock = Object.freeze({
    enabled:workplaceTestEnabled,
    nowMs:effectiveClockMs,
    hasOverride:()=>workplaceTestEnabled && testClockAnchor!==null,
    input:()=>clockInputFromMs(effectiveClockMs()),
    speed:()=>testClockAnchor===null?1:testClockSpeed,
    set(raw,speed=0){
      if(!workplaceTestEnabled)return false;
      const ms=parseTestClockInput(raw),rate=Number(speed);
      if(ms===null||!testClockSpeeds.has(rate))return false;
      testClockAnchor=ms;testClockRealAnchor=realClockNow();testClockSpeed=rate;
      testClockChanged();return true;
    },
    step(minutes){
      if(!workplaceTestEnabled||!Number.isFinite(minutes)||Math.abs(minutes)>525600)return false;
      testClockAnchor=effectiveClockMs()+Math.round(minutes)*60000;
      testClockRealAnchor=realClockNow();
      testClockChanged();return true;
    },
    rate(speed){
      if(!workplaceTestEnabled||!testClockSpeeds.has(Number(speed)))return false;
      testClockAnchor=effectiveClockMs();
      testClockRealAnchor=realClockNow();testClockSpeed=Number(speed);
      testClockChanged();return true;
    },
    reset(){
      if(!workplaceTestEnabled)return false;
      testClockAnchor=null;testClockRealAnchor=realClockNow();testClockSpeed=0;
      testClockChanged();return true;
    }
  });
  window.MATSUYAMA_TEST_CLOCK=workplaceTestClock;
  const requestedTestDisasterKind=clockQuery.get('disasterKind')||'';
  let testDisasterKind = workplaceTestEnabled
    ? (['eew','tsunami','weather','summary','all'].includes(requestedTestDisasterKind)
        ? requestedTestDisasterKind
        : (clockQuery.get('disasterTest')==='1'?'eew':'')) : '';
  let testDisasterArrivalMs = effectiveClockMs()+18000;
  const CURRENT_BUILD = document.documentElement.dataset.build || '';
  const DEPLOY_CHECK_MS = document.documentElement.classList.contains('company-pc') ? 10000 : 60000;

  async function checkDeployment() {
    try {
      const r = await fetch('../../deploy-version.json?t=' + Date.now(), { cache:'no-store' });
      if (!r.ok) return;
      const x = await r.json();
      const next = String(x.build || '');
      if (next && CURRENT_BUILD && CURRENT_BUILD !== '__BUILD_ID__' &&
          next !== CURRENT_BUILD &&
          new URLSearchParams(location.search).get('v') !== next) {
        const u = new URL(location.href);
        u.searchParams.set('v', next);
        if(document.documentElement.classList.contains('company-pc')){
          u.searchParams.set('pc','1');
          u.searchParams.set('_reload',String(Date.now()));
        }
        location.replace(u.toString());
      }
    } catch(e) {}
  }

  const state = {
    modeIndex: 0, // 0 departure / south, 1 arrival / north
    noteIndex: { rail: 0, air: 0, bus: 0, port: 0 }
  };

  const MODE_SWITCH_MS = 15000;
  let nextModeSwitchAt = Date.now() + MODE_SWITCH_MS;

  function updateModeCountdown() {
    const el=$('mode-countdown');
    if(!el) return;
    const left=Math.max(0,Math.ceil((nextModeSwitchAt-Date.now())/1000));
    el.textContent=`表示切替まで あと${left}秒`;
  }

  // FINAL: workplace PC performs only lightweight JSON reads.
  // Heavy parsing (JR positions, Iyotetsu bus-location HTML, airport/ferry/highway status,
  // and disaster feeds) is done by the Supabase Edge Function.
  const APPROACH_API_URL = 'https://ihhiymkepuydykrhmzwo.supabase.co/functions/v1/approach';
  // Keep all non-JR scopes on the existing provider.
  const JR_POSITION_URL='https://matsuyama-jr-position-trial.separated-yew.workers.dev/approach';
  const useCloudflareJr=FREEWIFI_TV&&document.documentElement.classList.contains('company-pc');
  const approachLive={ok:false,ichitsubo:null,madonna:null,generatedAtJst:'',madonnaGeneratedAtJst:'',lastError:''};
  let cloudJrCache=Object.create(null);
  const slowLive = { ok:false, airport:null, ferry:null, highway:null, generatedAtJst:'', lastError:'' };
  const disasterLive = { ok:false, data:null, generatedAtJst:'', lastError:'' };

  // The fast response always carries live alerts; reuse unchanged timetable lists.
  const JR_REPEAT_FIELDS=["matsuyamaSchedule","matsuyamaPassengerArrivals","matsuyamaFreightSchedules","matsuyamaJoinedPortions","matsuyamaTerminatingArrivals"];
  let jrRepeatCache=Object.create(null);
  let liveQuotaUntil=0;
  async function fetchLiveScope(scope) {
    if(Date.now()<liveQuotaUntil) throw new Error('Supabase HTTP 402 (paused)');
    const url=new URL(APPROACH_API_URL);
    url.searchParams.set('scope',scope);
    url.searchParams.set('t',String(Date.now()));
    if(scope==='fast'){
      url.searchParams.set('jr_v','1');
      JR_REPEAT_FIELDS.forEach((k,i)=>{
        if(jrRepeatCache[k])url.searchParams.set('jr_'+i,jrRepeatCache[k].tag);
      });
    }
    const r=await fetch(url,{cache:'no-store',signal:AbortSignal.timeout(15000)});
    if(r.status===402)liveQuotaUntil=Math.max(liveQuotaUntil,Date.now()+30*60000);
    if(!r.ok)throw new Error(scope+' HTTP '+r.status);
    return r.json();
  }
  function rehydrateJrLists(jr,tags,cache){
    const next=Object.create(null);
    if(jr?.ok===true&&Array.isArray(tags)){
      jr={...jr};
      JR_REPEAT_FIELDS.forEach((k,i)=>{
        const tag=tags[i];
        if(!/^[a-f0-9]{16}$/.test(String(tag||'')))return;
        const cached=cache[k];
        if(!Array.isArray(jr[k])&&cached?.tag===tag)jr[k]=cached.rows;
        if(Array.isArray(jr[k]))next[k]={tag,rows:jr[k]};
      });
    }
    return {jr,next};
  }
  async function loadCloudflareJr(){
    const url=new URL(JR_POSITION_URL);
    url.searchParams.set('scope','fast');
    url.searchParams.set('jr_v','1');
    url.searchParams.set('t',String(Date.now()));
    JR_REPEAT_FIELDS.forEach((k,i)=>{
      if(cloudJrCache[k])url.searchParams.set('jr_'+i,cloudJrCache[k].tag);
    });
    const r=await fetch(url,{cache:'no-store',signal:AbortSignal.timeout(10000)});
    if(!r.ok)throw new Error('Cloudflare JR HTTP '+r.status);
    const json=await r.json();
    const liveAt=Date.parse(String(json?.ichitsubo?.fetchedAt||''));
    const generatedAt=Date.parse(String(json?.generatedAtJst||''));
    const age=Date.now()-liveAt;
    if(json?.ok!==true||json.ichitsubo?.ok!==true||json.ichitsubo?.positionFeedOk!==true||
       !Number.isFinite(liveAt)||!Number.isFinite(generatedAt)||age < -30000||age > 120000||
       Math.abs(Date.now()-generatedAt)>45000)throw new Error('Cloudflare JR position data is stale or unavailable');
    const hydrated=rehydrateJrLists(json.ichitsubo,json.jrRepeatTags,cloudJrCache);
    cloudJrCache=hydrated.next;
    const jr=hydrated.jr;
    if(!Array.isArray(jr.matsuyamaPassengerArrivals)||!Array.isArray(jr.matsuyamaInboundArrivalAlerts))
      throw new Error('Cloudflare JR arrival lists unavailable');
    return {...json,ichitsubo:{...jr,positionObservedAt:String(jr.fetchedAt||'')}};
  }
  function mergeCloudflareJr(cloud,legacy) {
    // On a successful legacy call, retain its full timetable, stops, train
    // illustrations and other arrival/departure features. Overlay positions
    // only on the exact same train, corridor and scheduled time.
    const old=legacy?.ok===true?legacy:null;
    const liveRows=cloud.matsuyamaPassengerArrivals;
    const key=x=>[x.trainNum,x.side,padTime(x.arrival||'')].join('|');
    const live=new Map(liveRows.map(row=>[key(row),row]));
    const scheduled=Array.isArray(old?.matsuyamaPassengerArrivals)?old.matsuyamaPassengerArrivals:[];
    const known=new Set(scheduled.map(key));
    const merged=scheduled.map(row=>{
      const fresh=live.get(key(row));
      return fresh?{...row,...fresh,stops:row.stops}:row;
    }).concat(liveRows.filter(row=>!known.has(key(row))));
    return {...old,...cloud,matsuyamaPassengerArrivals:merged,
      partialArrivalFeed:!['north','south'].every(side=>scheduled.some(row=>row.side===side))};
  }
  // A railway feed can advertise the same inbound train twice: a real
  // Yosan/Uwajima position followed by a blank depot/adjacent-line marker.
  // The fast Worker may retain the latter. Independently recover only
  // exact train-number + current-day arrival matches, never a guessed position.
  const JR_RAW_POSITION_URL='https://jr-shikoku-api-data-storage.haruk.in/tmp/currentPositions.json';
  const JR_RAW_DIAGRAM_URL='https://jr-shikoku-api-data-storage.haruk.in/tmp/diagram-today.json';
  let jrRawDiagramCache=null;
  function rawJrStampFresh(stamp,at=Date.now()){
    const age=at-Date.parse(String(stamp||''));
    return Number.isFinite(age)&&age>=-15000&&age<=75000;
  }
  function rawJrArrivalCandidates(now,rows,baseFresh){
    return matsuyamaInboundTimetable(now,baseFresh?rows:[]).filter(x=>{
      const mins=toMinutes(padTime(x.arrival||''))-now.minutes;
      return mins>=0&&mins<=100&&/^\d{1,5}[MD]$/i.test(String(x.trainNum||''))&&
        !jrDecCancelledTrain(x.trainNum,now.iso)&&
        !(baseFresh&&rows.some(y=>y.trainNum===x.trainNum&&y.side===x.side&&
          padTime(y.arrival||'')===padTime(x.arrival||'')&&jrPositionUsable(y.position)));
    });
  }
  function supplementRawJrRows(candidates,raw,diagram,at=Date.now()){
    if(!rawJrStampFresh(raw?.fetchedAt,at)||!Array.isArray(raw?.data)||!(diagram instanceof Map))return [];
    return candidates.flatMap(row=>{
      const num=String(row.trainNum),route=diagram.get(num);
      if(typeof route!=='string')return [];
      const points=route.split('#').map(x=>x.split(',')).filter(x=>x.length>=3);
      const arrivalIndex=points.findIndex(x=>cleanStation(x[0])==='松山'&&/^着/.test(x[1])&&
        padTime(x[2])===padTime(row.arrival));
      if(arrivalIndex<1)return [];
      const prev=cleanStation(points[arrivalIndex-1][0]);
      const north=row.side==='north';
      if(!(north?['三津浜','伊予和気','堀江'].includes(prev):
        ['市坪','北伊予','南伊予'].includes(prev)))return [];
      const stations=new Set(points.slice(0,arrivalIndex).map(x=>cleanStation(x[0])));
      const positions=raw.data.filter(x=>{
        if(String(x?.TrainNum||'')!==num||x.Line!==(north?'yosan':'uwajima')||
          Number(x.Direction)!==(north?1:0)||!/^(?:normal|express(?::|$))/.test(String(x.Type||'')))return false;
        if(x.delay===''||x.delay==null||!Number.isFinite(Number(x.delay))||Number(x.delay)<0||Number(x.delay)>60)return false;
        const pos=cleanStation(x.Pos);
        return jrPositionUsable(pos)&&pos!=='松山'&&pos!=='松山駅'&&
          pos.split(/[～〜]/).every(s=>stations.has(cleanStation(s)));
      });
      const unique=[...new Set(positions.map(x=>cleanStation(x.Pos)))];
      if(unique.length!==1)return [];
      const p=positions.find(x=>cleanStation(x.Pos)===unique[0]);
      // Keep timetable metadata and preserve an optional known service name.
      return [{...row,source:'today_diagram',position:unique[0],delayMinutes:Number(p.delay),
        scheduledPreDeparture:'',positionSource:'raw_position_and_today_diagram'}];
    });
  }
  async function fetchRawJrJson(url){
    const r=await fetch(url,{cache:'no-store',signal:AbortSignal.timeout(6000)});
    if(!r.ok)throw new Error('JR supplemental HTTP '+r.status);
    return r.json();
  }
  async function loadRawJrArrivalSupplement(jr,generatedAt){
    if(!useCloudflareJr||workplaceTestClock.hasOverride())return null;
    const now=japanNow(),at=Date.now();
    const rows=Array.isArray(jr?.matsuyamaPassengerArrivals)?jr.matsuyamaPassengerArrivals:[];
    const baseFresh=jr?.ok===true&&jr?.positionFeedOk!==false&&rawJrStampFresh(generatedAt,at)&&
      rawJrStampFresh(jr.positionObservedAt||jr.fetchedAt,at);
    const candidates=rawJrArrivalCandidates(now,rows,baseFresh);
    if(!candidates.length)return null;
    const [raw,diagram]=await Promise.all([
      fetchRawJrJson(JR_RAW_POSITION_URL),
      jrRawDiagramCache?.date===now.iso?Promise.resolve(jrRawDiagramCache.map):
        fetchRawJrJson(JR_RAW_DIAGRAM_URL).then(list=>{
          if(!Array.isArray(list))throw new Error('JR daily diagram missing');
          const map=new Map(list.flatMap(x=>Object.entries(x||{})));
          if(map.size<50)throw new Error('JR daily diagram incomplete');
          jrRawDiagramCache={date:now.iso,map};return map;
        })
    ]);
    const added=supplementRawJrRows(candidates,raw,diagram);
    if(!added.length)return null;
    const key=x=>[x.trainNum,x.side,padTime(x.arrival||'')].join('|');
    const updates=new Map(added.map(x=>[key(x),x]));
    const existing=baseFresh?rows:[];
    const known=new Set(existing.map(key));
    const merged=existing.map(x=>updates.get(key(x))||x).concat(added.filter(x=>!known.has(key(x))));
    // A standalone supplement contains arrivals only, and must never revive
    // stale approach notifications or departure positions.
    const observed=baseFresh&&Date.parse(jr.positionObservedAt||jr.fetchedAt)<Date.parse(raw.fetchedAt)
      ?jr.positionObservedAt||jr.fetchedAt:raw.fetchedAt;
    return {generatedAtJst:baseFresh?generatedAt:raw.fetchedAt,
      jr:{...(baseFresh?jr:{approaching:[],matsuyamaInboundArrivalAlerts:[]}),
        ok:true,positionFeedOk:true,fetchedAt:observed,positionObservedAt:observed,
        matsuyamaPassengerArrivals:merged,partialArrivalFeed:true}};
  }
  async function loadApproach() {
    const [cloud,legacy]=await Promise.allSettled([
      useCloudflareJr?loadCloudflareJr():Promise.resolve(null),
      fetchLiveScope('fast')
    ]);
    const cf=cloud.status==='fulfilled'?cloud.value:null;
    const old=legacy.status==='fulfilled'?legacy.value:null;
    const hydrated=old?rehydrateJrLists(old.ichitsubo||null,old.jrRepeatTags,jrRepeatCache):null;
    if(hydrated)jrRepeatCache=hydrated.next;
    approachLive.madonna=old?.madonna||null;
    approachLive.madonnaGeneratedAtJst=String(old?.generatedAtJst||'');
    approachLive.ichitsubo=cf?mergeCloudflareJr(cf.ichitsubo,hydrated?.jr):hydrated?.jr||null;
    approachLive.generatedAtJst=String(cf?.generatedAtJst||old?.generatedAtJst||'');
    approachLive.ok=!!(cf?.ok||old?.ok);
    approachLive.lastError=approachLive.ok?'':String(cloud.reason||legacy.reason||'');
    try{
      const supplemental=await loadRawJrArrivalSupplement(approachLive.ichitsubo,approachLive.generatedAtJst);
      if(supplemental){
        approachLive.ichitsubo=supplemental.jr;
        approachLive.generatedAtJst=supplemental.generatedAtJst;
        approachLive.ok=true;
      }
    }catch(err){console.warn('JR arrival supplement unavailable:',String(err));}
  }
  const AIRPORT_BOARD_URL=new URL('../../data/matsuyama-airport-board.json',document.currentScript?.src||location.href);
  const AIRPORT_DIRECT_URL='https://matsuyama-airport-board.malleable-bugle.workers.dev/board';
  const AIRPORT_DIRECT_TTL_MS=3*60000;
  const AIRPORT_BACKUP_TTL_MS=20*60000;
  let airportDirect=null;
  let airportBackup=null;
  function selectAirportBackup(json, clock=Date.now(), ttl=AIRPORT_BACKUP_TTL_MS) {
    const ap=json?.airport;
    const stamp=String(json?.generatedAtJst||'');
    const at=Date.parse(stamp);
    const jstIso=new Date(clock+9*3600000).toISOString().slice(0,10);
    if(ap?.ok!==true||!Number.isFinite(at)||clock-at< -15000||clock-at>ttl||
       stamp.slice(0,10)!==jstIso||!stamp.endsWith('+09:00')||
       !Array.isArray(ap.departures)||ap.departures.length<10||
       !Array.isArray(ap.arrivals)||ap.arrivals.length<10)return null;
    // Periodic snapshots can report a revised time, not a real-time imminent arrival.
    const sanitize=rows=>rows.map(row=>({...row,status:
      /^(まもなく|ただいま|搭乗|保安検査)/.test(String(row.status||''))
        ?(Number(row.deltaMinutes)>0?'遅れ':'') :row.status}));
    return { ...ap,departures:sanitize(ap.departures),arrivals:sanitize(ap.arrivals),
      fallback:true,fetchedAt:stamp,ttl };
  }
  function fetchAirportSource(url) {
    return useCloudflareJr?fetch(url,{cache:'no-store',signal:AbortSignal.timeout(8000)})
      .then(r=>{if(!r.ok)throw new Error('Airport source HTTP '+r.status);return r.json();})
      :Promise.resolve(null);
  }
  async function loadSlowLive() {
    const [legacy,direct,backup]=await Promise.allSettled([fetchLiveScope('slow'),
      fetchAirportSource(AIRPORT_DIRECT_URL),fetchAirportSource(AIRPORT_BOARD_URL)]);
    if(direct.status==='fulfilled'&&selectAirportBackup(direct.value,Date.now(),AIRPORT_DIRECT_TTL_MS))airportDirect=direct.value;
    const json=legacy.status==='fulfilled'?legacy.value:null;
    if(backup.status==='fulfilled'&&selectAirportBackup(backup.value))airportBackup=backup.value;
    const official=json?.ok&&json?.airport?.ok?json.airport:null;
    const primaryAt=Date.parse(String(json?.generatedAtJst||''));
    const clock=Date.now();
    const primaryFresh=Number.isFinite(primaryAt)&&clock-primaryAt>=-15000&&clock-primaryAt<=150000&&
      new Date(primaryAt+9*3600000).toISOString().slice(0,10)===new Date(clock+9*3600000).toISOString().slice(0,10);
    slowLive.airport=(useCloudflareJr&&!primaryFresh?null:official)||
      selectAirportBackup(airportDirect,clock,AIRPORT_DIRECT_TTL_MS)||selectAirportBackup(airportBackup,clock);
    slowLive.ok=!!json?.ok;
    // Do not populate ferry/highway from airport-only snapshots.
    if(json){slowLive.ferry=json.ferry||null;slowLive.highway=json.highway||null;}
    slowLive.generatedAtJst=String(json?.generatedAtJst||'');
    slowLive.lastError=json?'':String(legacy.reason||'');
    return json;
  }
  function airportDataFresh(){
    const ap=slowLive.airport;
    const age=Date.now()-Date.parse(String(ap?.fallback?ap.fetchedAt:slowLive.generatedAtJst||''));
    return !!ap?.ok&&(ap.fallback||slowLive.ok)&&Number.isFinite(age)&&age>=-15000&&
      age<=(ap.fallback?ap.ttl:150000);
  }
  function loadDisasterLive() {
    return fetchLiveScope('disaster').then(json => {
      disasterLive.ok=!!json?.ok; disasterLive.data=json?.disaster||null; disasterLive.generatedAtJst=String(json?.generatedAtJst||''); disasterLive.lastError=''; return json;
    }).catch(err => { disasterLive.ok=false; disasterLive.lastError=String(err); return null; });
  }

  function cleanStation(name) {
    const station=String(name||'').replace(/（.*?）/g,'').replace(/予告窓/g,'').trim();
    // 波方 is a station name, not the generic directional suffix 「方」.
    return station==='波方'?station:station.replace(/方$/g,'').trim();
  }

  function japanNow() {
    const now = new Date(effectiveClockMs());
    const jst = new Date(now.toLocaleString('en-US', { timeZone: 'Asia/Tokyo' }));
    const y = jst.getFullYear();
    const m = String(jst.getMonth() + 1).padStart(2, '0');
    const d = String(jst.getDate()).padStart(2, '0');
    const hh = String(jst.getHours()).padStart(2, '0');
    const mm = String(jst.getMinutes()).padStart(2, '0');
    const ss = String(jst.getSeconds()).padStart(2, '0');
    const wd = '日月火水木金土'[jst.getDay()];
    return { date: `${y}.${m}.${d} ${wd}`, time: `${hh}:${mm}`, sec: ss, iso: `${y}-${m}-${d}`, month: `${y}-${m}`, minutes: Number(hh) * 60 + Number(mm), dow: jst.getDay() };
  }

  function toMinutes(t) {
    const [h, m] = String(t).split(':').map(Number);
    return h * 60 + m;
  }
  function addMinutes(t, delta) {
    const total = (toMinutes(t) + delta + 1440 * 10) % 1440;
    return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
  }
  function minutesUntil(time, nowMinutes) { return toMinutes(time) - nowMinutes; }
  function isDepartSoon(record, now) {
    const d = minutesUntil(record.time, now.minutes);
    return d >= 0 && d <= 3;
  }
  function winterKirara(iso){return iso>='2026-12-25'&&iso<='2027-01-11';}
  function kobeExtraRuns(iso){return iso>='2026-12-26'&&iso<='2027-01-03'?iso!=='2027-01-01':ferryWeekend(iso);}
  function tokyoOrangeRuns(iso){const d=Number(iso.slice(-2));return (iso.startsWith('2026-12-')&&((d>=4&&d<=7)||d>=11))||(iso.startsWith('2027-01-')&&(d<=11||(d>=15&&d<=18)||(d>=22&&d<=25)||d>=28));}
  function validRecord(r, iso) {
    // Use explicit operator-specific business rules before generic weekday
    // filters. Weekend/holiday bus service must also run on national holidays.
    if(r.suspended===true&&!(r.source==='kirara_202609'&&winterKirara(iso)))return false;
    if(r.busCalendar==='weekendHoliday'&&!(r.source==='iyotetsu_kobe_202609'?kobeExtraRuns(iso):ferryWeekend(iso)))return false;
    if(r.busCalendar==='weekdayOnly' && ferryWeekend(iso))return false;
    // If the monthly aviation data has expired, keep the last verified recurring
    // timetable visible as a clearly dated fallback until the user updates it.
    const verifiedMonth = data.verifiedMonth || String(data.checked || '').slice(0,7);
    const staleAirFallback = r.board === 'air' && verifiedMonth && iso.slice(0,7) > verifiedMonth && !Array.isArray(r.dates) && !data.records.some(n => n.board==='air' && n.direction===r.direction && n.dest===r.dest && n.start && n.start<=iso && n.end && n.end>=iso);
    if (r.start && iso < r.start) return false;
    const recordEnd=r.source==='koto'&&r.end==='2026-11-30'?'2027-01-31':r.end;
    // January booking listings for these exact services. An unlisted day is
    // not a confirmed cancellation. Kyoto departures arrive on the next day.
    // JH7252: https://www.bushikaku.net/bus/1166767/202701/
    // JH7153: https://www.bushikaku.net/bus/2342327/202701/
    //         https://www.bushikaku.net/bus/2342328/202701/
    const willerExtra=(r.id==='bus-willer-jh7252' &&
      (iso==='2027-01-01'||(iso>='2027-01-07'&&iso<='2027-01-31'))) ||
      (r.id==='bus-willer-jh7153-arr' && iso>='2027-01-01'&&iso<='2027-02-01');
    if (recordEnd && iso > recordEnd && !staleAirFallback && !willerExtra) return false;
    if (Array.isArray(r.exclude) && r.exclude.includes(iso)) return false;
    if (Array.isArray(r.dates) && !r.dates.includes(iso) &&
      !(r.source==='iyotetsu_tokyo_202609'&&tokyoOrangeRuns(iso)) &&
      !(r.source==='koku94' && r.time==='13:30' && koku94NewYearExtra(iso))) return false;
    if (r.board==='port' && !ferryCalendarAllows(r,iso)) return false;
    if (Array.isArray(r.days) && !['weekday','holiday','geiyoHoliday','geiyoWeekday'].includes(r.ferryCalendar)) {
      const dow = r.board==='port' ? new Date(iso+'T12:00:00Z').getUTCDay()
        : new Date(`${iso}T12:00:00+09:00`).getDay();
      if (!r.days.includes(dow)) return false;
    }
    return true;
  }
  function effectiveTime(r, now) {
    if(now.iso>='2027-02-01'){
      if(r.source==='nagoya')return '19:40';
      if(r.source==='iyo_city_nagoya')return '19:48';
    }
    if (r.timeByDow && Object.prototype.hasOwnProperty.call(r.timeByDow, String(now.dow))) return r.timeByDow[String(now.dow)];
    return r.time;
  }
  function shiftIso(iso, deltaDays) {
    const [y,m,d]=String(iso).split('-').map(Number);
    const dt=new Date(Date.UTC(y,m-1,d+deltaDays));
    return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth()+1).padStart(2,'0')}-${String(dt.getUTCDate()).padStart(2,'0')}`;
  }
  function dayContext(iso) {
    return { iso, dow:new Date(`${iso}T12:00:00+09:00`).getDay() };
  }
  // Public-holiday and operator-specific calendars checked 2026-10-21.
  function ferryHoliday(iso) {
    return new Set(['2026-01-01','2026-01-12','2026-02-11','2026-02-23','2026-03-20',
      '2026-04-29','2026-05-03','2026-05-04','2026-05-05','2026-05-06','2026-07-20',
      '2026-08-11','2026-09-21','2026-09-22','2026-09-23','2026-10-12','2026-11-03','2026-11-23',
      '2027-01-01','2027-01-11','2027-02-11','2027-02-23','2027-03-21','2027-03-22']).has(iso);
  }
  function ferryWeekend(iso) {
    return [0,6].includes(new Date(iso+'T12:00:00Z').getUTCDay()) || ferryHoliday(iso);
  }
  function koku94NewYearExtra(iso) {
    return iso>='2026-12-29' && iso<='2027-01-04';
  }
  function koku94Dock(iso) {
    return (iso>='2027-01-13' && iso<='2027-01-21') || (iso>='2027-01-26' && iso<='2027-02-04');
  }
  function ferryCalendarAllows(r,iso) {
    // 今治市営フェリー「第二せきぜん」: 2026-04-01 onwards all
    // Monday/Thursday sailings suspended due to crew shortage, until
    // further notice. Passenger boat 「とびしま」 continues as normal.
    // https://www.city.imabari.ehime.jp/kotsus/tosen/sekizen/
    if(iso>='2026-04-01' &&
       ['imabari_sekizen','imabari_sekizen_official_in'].includes(r.source) &&
       [1,4].includes(new Date(iso+'T12:00:00+09:00').getDay()))return false;
    const inward=r.direction==='arrival';
    const departure=inward?r.originDepartureTime:r.time;
    // Operator notice 2026-10-14; the entry/exit days have exceptions.
    if(r.source==='port_highspeed') {
      // Operator notice (2027-01-01 11:40 JST): Jan 1 weather-related planned suspension.
      // https://setonaikaikisen.co.jp/archives/important_news/6026
      if(iso==='2027-01-01'&&(['07:30','09:05','10:50','12:25','15:15','16:45','18:30'].includes(departure)||(!inward&&departure==='20:00')))return false;
      let allowed=null;
      if(iso>='2026-10-31'&&iso<='2026-11-13') {
        allowed=inward?['07:30','10:50','15:15','18:30']:['09:05','12:25','16:45','20:00'];
        if(iso==='2026-10-31')allowed.push(...(inward?['09:05']:['07:30','10:50']));
        if(iso==='2026-11-13')allowed.push(...(inward?['16:45','20:00']:['18:30']));
      } else if(iso>='2026-11-16'&&iso<='2026-11-20') {
        // AIVINT inspection: the opposite four sailings remain in service.
        allowed=inward?['09:05','12:25','16:45','20:00']:
          ['07:30','10:50','15:15','18:30'];
      } else if(iso>='2026-11-30'&&iso<='2026-12-05') {
        allowed=inward?['09:05','12:25','16:45','20:00']:['07:30','10:50','15:15','18:30'];
        if(iso==='2026-11-30')allowed.push(...(inward?['07:30']:['09:05']));
        if(iso==='2026-12-05')allowed.push(...(inward?['15:15','18:30']:['16:45','20:00']));
      }
      // 2026-12-22 operator notice: two-day temporary dock cancellation.
      // https://setonaikaikisen.co.jp/archives/important_news/1033
      if(iso>='2026-12-25'&&iso<='2026-12-26'&&
        (inward?['07:30','10:50','15:15','18:30']:['09:05','12:25','16:45','20:00']).includes(departure))return false;
      if(allowed&&!allowed.includes(departure))return false;
    }
    // 2027-01-01 11:40 JST operator update: weather-related cruise ferry cancellations.
    // https://setonaikaikisen.co.jp/archives/important_news/6026
    if(iso==='2027-01-01'&&['port','port_cruise_official_in'].includes(r.source)&&
      (inward?['05:45','06:45','08:05','09:15','11:20','12:35','13:40','15:05']:['06:20','08:25','09:40','11:00','12:10','14:15','15:30']).includes(departure))return false;
    // Hiroshima–Kure cruise ferry: December reduction is weekdays only; the winter dock reduction is daily.
    if(['port','port_cruise_official_in'].includes(r.source)&&
      ((iso>='2026-12-01'&&iso<='2026-12-25'&&!ferryWeekend(iso))||
       (iso>='2027-01-06'&&iso<='2027-03-12'))&&
      (inward?['08:05','13:40']:['11:00','15:30']).includes(departure))return false;
    if(r.source==='uwajima_usuki') {
      const dock=(iso>='2026-11-30'&&iso<='2026-12-09') || (iso>='2027-01-12'&&iso<='2027-01-20');
      if(dock) {
        const allowed=inward?['02:40','08:50','14:40','20:40']:['05:50','11:45','17:40','23:50'];
        if(inward&&iso==='2027-01-12')allowed.push('00:55');
        if(!inward&&['2026-12-09','2027-01-20'].includes(iso))allowed.push('22:00');
        if(!allowed.includes(departure))return false;
      }
    }
    // Operator's Oct 30 notice: Nov 4 vessel maintenance cancellations.
    // Match actual departing ports, never hide unrelated ferries.
    if(r.source==='boyo'&&iso==='2026-11-04'&&(
      (!inward&&['11:50','17:35'].includes(departure))||
      (inward&&['09:00','14:45'].includes(departure))
    ))return false;
    // Boyo's two all-direct early sailings are also absent from the dock timetable.
    if(r.source==='boyo'&&iso>='2026-12-08'&&iso<='2026-12-23'&&
      ((r.calls||[]).some(c=>c[0]==='伊保田港') || departure===(inward?'01:00':'03:35')))return false;
    if(r.source==='koku94'&&koku94Dock(iso)&&
      ['08:30','11:30','13:30','16:30','19:30','22:30'].includes(departure))return false;
    const cal=r.ferryCalendar;
    // Orange Hope's notice is expressed in each origin port's local departure date.
    if(cal==='niihama-out' && ((iso>='2026-12-25'&&iso<='2027-01-03')||
      (iso>='2027-01-06'&&iso<='2027-01-20')))return false;
    if(cal==='niihama-in' && ((iso>='2026-12-26'&&iso<='2027-01-04')||
      (iso>='2027-01-07'&&iso<='2027-01-21')))return false;
    if(cal==='geiyoHoliday')return ferryWeekend(iso);
    if(cal==='geiyoWeekday')return !ferryWeekend(iso);
    if(cal==='weekday'||cal==='holiday') {
      const special=/-(?:08-(?:1[2-6])|12-(?:29|30|31)|01-0[1-4])$/.test(iso);
      return (ferryWeekend(iso)||special)===(cal==='holiday');
    }
    if(cal==='niihama-out' && (ferryHoliday(iso)||ferryHoliday(shiftIso(iso,1))))return false;
    if(cal==='niihama-in' && (ferryHoliday(iso)||ferryHoliday(shiftIso(iso,-1))))return false;
    return true;
  }
  function firstServiceMinuteFor(board, iso, predicate) {
    const ctx = dayContext(iso);
    const rows = data.records
      .filter(r => r.board === board && validRecord(r, iso))
      .map(r => ({ ...r, time: effectiveTime(r, ctx) }))
      .filter(r => !predicate || predicate(r));
    if (!rows.length) return null;
    return Math.min(...rows.map(r => toMinutes(r.time)));
  }
  // JR, buses and aviation roll over at 04:30 JST, never at midnight.
  // Do not preview the next operating day's services overnight.
  const TRANSPORT_DAY_START_MINUTE = 4 * 60 + 30;
  function boardDisplayIso(board, now) {
    if (board !== 'rail' && board !== 'air' && board !== 'bus') return now.iso;
    return now.minutes < TRANSPORT_DAY_START_MINUTE ? shiftIso(now.iso,-1) : now.iso;
  }
  function jrDecTrackWork(iso) {
    return document.documentElement.classList.contains('company-pc') && iso>='2026-12-07' && iso<='2026-12-10';
  }
  function jrDecCancelledTrain(num,iso) {
    return jrDecTrackWork(iso) && /^10(?:5[7-9]|6[0-8])D$/i.test(String(num||'').trim());
  }
  function jrHolidayThrough(n,iso) {
    return document.documentElement.classList.contains('company-pc') &&
      iso>='2026-12-25' && iso<='2027-01-04' && n>=5 && n<=28;
  }
  // JR official Dec 7–10 maintenance timetable, no stop at Ichitsubo.
  function jrDecReplacementBusItems(now) {
    if(!jrDecTrackWork(now.iso)||now.minutes<TRANSPORT_DAY_START_MINUTE||now.minutes>15*60+15)return [];
    const down=[['09:10','09:40','10:55'],['10:30','11:00','12:15'],['11:30','12:00','13:15'],['12:30','13:00','14:15'],['13:30','14:00','15:15']];
    const up=[['09:35','10:50','11:20'],['10:30','11:45','12:15'],['11:30','12:45','13:15'],['12:30','13:45','14:15'],['13:30','14:45','15:15']];
    const out=['【JR集中工事 12/7～10】伊予市～八幡浜（内子経由）一部運休｜代行バスは松山・伊予市・内子・伊予大洲・八幡浜に停車（市坪駅には停車しません）'];
    const nextDown=down.find(r=>toMinutes(r[0])>=now.minutes);
    const nextIyo=down.find(r=>toMinutes(r[1])>=now.minutes);
    const nextUp=up.find(r=>toMinutes(r[1])>=now.minutes);
    if(nextDown)out.push('代行バス 八幡浜方面｜松山 '+nextDown[0]+'発 → 八幡浜 '+nextDown[2]+'着');
    if(nextIyo)out.push('代行バス 八幡浜方面｜伊予市 '+nextIyo[1]+'発 → 八幡浜 '+nextIyo[2]+'着');
    if(nextUp)out.push('代行バス 松山方面｜伊予市 '+nextUp[1]+'発 → 松山 '+nextUp[2]+'着');
    // Arrival is independent of departure: keep scheduled arrivals visible
    // after the bus's last boarding stop has passed. No live position data.
    const nextArrMatsuyama=up.find(r=>toMinutes(r[2])>=now.minutes);
    const nextArrYawatahama=down.find(r=>toMinutes(r[2])>=now.minutes);
    if(nextArrMatsuyama)out.push('【代行バス到着予定】松山駅 '+nextArrMatsuyama[2]+'着｜八幡浜 '+nextArrMatsuyama[0]+'発の便（所定時刻）');
    if(nextArrYawatahama)out.push('【代行バス到着予定】八幡浜駅 '+nextArrYawatahama[2]+'着｜松山 '+nextArrYawatahama[0]+'発の便（所定時刻）');
    out.push('代行バス乗り場：松山駅旧駅舎南側・伊予市駅前｜乗車券で利用可');
    return out;
  }
  // Date-limited regular trains within the unaffected Matsuyama–Iyo-shi segment.
  // JR timetable (2026-12-07, same four-day work period), checked against station PDF.
  // https://timetable.jr-odekake.net/line-timetable/2469?day=7&month=12&year=2026
  // https://www.city.uwajima.ehime.jp/uploaded/attachment/69192.pdf page 4.
  function jrDecIchitsuboConnections(now) {
    if(!jrDecTrackWork(now.iso)||now.minutes<TRANSPORT_DAY_START_MINUTE||now.minutes>15*60+15)return [];
    const buses=[
      ['09:10','09:40','10:10','10:30','10:55','9','11:29'],
      ['10:30','11:00','11:30','11:50','12:15','11','12:29'],
      ['11:30','12:00','12:30','12:50','13:15','13','13:29'],
      ['12:30','13:00','13:30','13:50','14:15','15','14:29'],
      ['13:30','14:00','14:30','14:50','15:15','17','15:29']
    ];
    const routes=[
      {station:'伊予市',platform:'1',dir:'south',idx:1,minTransfer:10,trains:[
        ['05:28','05:42'],['05:56','06:10'],['06:17','06:35'],['07:01','07:19'],['07:38','07:55'],['08:23','08:40'],['08:49','09:12'],['09:50','10:07'],['10:23','10:35'],['10:50','11:07'],['11:50','12:07'],['12:50','13:07'],['13:50','14:07']
      ]},
      {station:'松山',platform:'2',dir:'north',idx:0,minTransfer:10,trains:[
        ['06:27','06:31'],['07:12','07:16'],['07:38','07:42'],['07:50','07:54'],['08:23','08:27'],['08:34','08:38'],['09:00','09:04'],['09:30','09:33'],['09:49','09:53'],['10:58','11:03'],['11:33','11:38'],['11:58','12:02'],['13:33','13:37']
      ]}
    ];
    const options=[];
    for(const route of routes){
      // Use the board's operating-day filter as an additional check.
      const validTimes=new Set(auxRows('ichitsubo',route.dir,now).map(r=>r.time));
      for(const bus of buses){
        const depart=toMinutes(bus[route.idx]);
        const train=route.trains.filter(([d,a])=>validTimes.has(d)&&toMinutes(d)>now.minutes&&toMinutes(a)+route.minTransfer<=depart).at(-1);
        if(train){options.push({route,bus,train});break;}
      }
    }
    // Prefer direct southward travel on equal arrival; offer the other route as an alternative.
    options.sort((a,b)=>toMinutes(a.bus[4])-toMinutes(b.bus[4])||b.route.idx-a.route.idx);
    const out=options.map(({route,bus,train},i)=>
      (i===0?'【市坪発・代行バス乗継案内】':'【別の乗継方法】')+
      '市坪 '+train[0]+'発（'+route.platform+'番のりば）→ '+route.station+' '+train[1]+'着／'+bus[route.idx]+'発 代行バス → 八幡浜 '+bus[4]+'着｜宇和島方面は八幡浜 '+bus[6]+'発 宇和海'+bus[5]+'号へ（予定）');
    if(options.length)out.push('内子・伊予大洲・八幡浜方面の代行バス｜乗り場：松山駅旧駅舎南側・伊予市駅前｜乗継は所定時刻・乗継保証なし');
    return out;
  }
  function jrDecRailWorkRows(now) {
    if(!jrDecTrackWork(now.iso)||currentRailDir()!=='south')return [];
    const dep=[['09:10',7],['10:30',9],['11:30',11],['12:30',13],['13:30',15],['14:30',17,'松山発は運休・代行なし']];
    const arr=[['11:20',8],['12:15',10],['13:15',12],['14:15',14],['15:15',16],['15:19',18,'松山着は運休・代行なし']];
    const rows=(trip,direction,message)=>trip.map(([time,n,noBus])=>({_jrWork:true,_sortMinutes:toMinutes(time),
      data:{time,service:`宇和海${n}号`,direction,noBus:!!noBus,label:noBus||message}}));
    return [...rows(dep,'departure','八幡浜行・代行バス'),...rows(arr,'arrival','松山着・代行バス')];
  }
  function recordsForDay(board, iso) {
    const ctx=dayContext(iso);
    return data.records.filter(r=>r.board===board && validRecord(r,iso)).map(r=>({...r,time:effectiveTime(r,ctx)}));
  }
  // Position data is authoritative; a diagram or timetable by itself is not.
  function jrPositionUsable(pos) {
    const p=cleanStation(pos);
    return !!p && !/^(?:-|—|不明|未取得|取得中|確認中|データなし|位置情報なし)$/.test(p);
  }
  function jrPositionFeedFresh(maxAge=75000) {
    const ts=Date.parse(String(approachLive.generatedAtJst||''));
    const age=Date.now()-ts;
    const observed=Date.parse(String(approachLive.ichitsubo?.positionObservedAt||''));
    const observedAge=Date.now()-observed;
    return approachLive.ok && approachLive.ichitsubo?.ok === true &&
      Number.isFinite(ts) && age>=-15000 && age<=maxAge &&
      (!approachLive.ichitsubo.positionObservedAt||
       (Number.isFinite(observed)&&observedAge>=-15000&&observedAge<=maxAge));
  }
  function liveRailPassengerRows(rows,now) {
    if(workplaceTestClock.hasOverride())return []; // Never label a virtual departure as live.
    if(!jrPositionFeedFresh() || boardDisplayIso('rail',now)!==now.iso) return [];
    const specialNums=new Set((approachLive.ichitsubo?.matsuyamaSpecialTrains||[]).map(x=>String(x.trainNum||'')));
    const active=Array.isArray(approachLive.ichitsubo?.matsuyamaActiveTrains)
      ? approachLive.ichitsubo.matsuyamaActiveTrains.filter(x=>
          x && String(x.trainNum||'').trim() && !specialNums.has(String(x.trainNum||'')) && jrPositionUsable(x.position))
      : [];
    const taken=new Set();
    return rows.flatMap(r=>{
      const matched=active.filter(x=>{
        if(String(x.direction||'')!==String(r.direction||''))return false;
        if(padTime(x.departure||'')!==padTime(r.time||''))return false;
        const limited=String(x.trainClass||'')==='limited';
        if((r.kind==='limited')!==limited)return false;
        if(limited){
          const label=railLiveTrainLabel(x);
          if(label.kind!=='limited'||!railScheduledServiceMatches(label.service,r.service))return false;
        }
        return true;
      });
      // If multiple live trains share a time/class, do not guess their identity.
      if(matched.length!==1)return [];
      const train=matched[0],number=String(train.trainNum);
      if(taken.has(number))return [];
      taken.add(number);
      return [{...r,liveTrainNum:number,livePosition:cleanStation(train.position),
        liveDelayMinutes:Number(train.delayMinutes)||0,
        vehicleImageNorth:String(train.vehicleImageNorth||r.vehicleImageNorth||''),
        vehicleImageSouth:String(train.vehicleImageSouth||r.vehicleImageSouth||''),
        vehicleImageSource:String(train.vehicleImageSource||r.vehicleImageSource||'')}];
    });
  }
  function currentDirection() { return state.modeIndex % 2 === 0 ? 'departure' : 'arrival'; }
  function currentRailDir() { return state.modeIndex % 2 === 0 ? 'south' : 'north'; }

  function parseAirService(service) {
    const m = String(service).match(/^(.+?)\s+(\d+)$/);
    if (!m) return { airline: service, number: '' };
    const airlineMap = {
      JAL: 'JAL', ANA: 'ANA', IBX: 'IBEXエアラインズ', IBEX: 'IBEXエアラインズ', JJP: 'Jetstar', GK: 'Jetstar', '7C': 'チェジュ航空', JJA: 'チェジュ航空', BR: 'エバー航空', EVA: 'エバー航空', BX: 'エアプサン', MH: 'マレーシア航空'
    };
    return { airline: airlineMap[m[1]] || m[1], number: m[2] };
  }

  // These are immutable, user-approved logo originals committed in this repo.
  // The per-image Git blob version prevents browsers from reusing a stale image
  // after the old external-download build. Do not rename, restyle or replace.
  const AIR_LOGO_BASE=new URL('../assets/airlines/', document.currentScript?.src || location.href).href;
  const APPROVED_AIR_LOGO_VERSIONS=Object.freeze({
    'ana.svg':'f094ed18d5b0',
    'jal.png':'29be9bc653fb',
    'ibex.png':'ea370c058a3e',
    'jetstar.svg':'af2327e0cb3c',
    'jeju.svg':'9bbf717d0fc0',
    'air-busan.svg':'9d19b10577f5',
    'asiana.svg':'b0fe336c87c0',
    'eva.svg':'44b644a6646f'
  });
  const airLogoAsset=(name)=>{
    const version=APPROVED_AIR_LOGO_VERSIONS[name];
    if(!version) throw new Error('Unapproved airline logo: '+name);
    return AIR_LOGO_BASE+name+'?original='+version;
  };

  function airlineMiniLogo(airline) {
    const raw=String(airline||'').trim();
    const a=raw.toUpperCase();

    const logo=(cls,label,src,fallback)=>`<span class="air-mini-logo ${cls}" aria-label="${label}"><span class="air-logo-fallback">${fallback}</span><img src="${src}" alt="${label}" loading="eager" referrerpolicy="no-referrer" onerror="this.remove()"></span>`;

    // Use the same logo artwork that Matsuyama Airport publishes on its flight page
    // whenever that artwork is available.
    if(a==='ANA') return logo('air-mini-logo-ana','ANA',
      airLogoAsset('ana.svg'),'ANA');
    if(a==='JAL') return logo('air-mini-logo-jal','JAL',
      airLogoAsset('jal.png'),'JAL');
    if(/IBEX/.test(a)) return logo('air-mini-logo-ibex','IBEXエアラインズ',
      airLogoAsset('ibex.png'),'IBEX');
    if(/ジェットスター|JETSTAR/.test(a)) return logo('air-mini-logo-jetstar','ジェットスター・ジャパン',
      airLogoAsset('jetstar.svg'),'Jetstar');
    if(/チェジュ|JEJU/.test(raw)) return logo('air-mini-logo-jeju','チェジュ航空',
      airLogoAsset('jeju.svg'),'JEJUair');
    if(/エアプサン|AIR BUSAN/.test(raw)) return logo('air-mini-logo-busan','エアプサン',
      airLogoAsset('air-busan.svg'),'AIR BUSAN');
    if(/アシアナ|ASIANA/.test(raw)) return logo('air-mini-logo-asiana','アシアナ航空',
      airLogoAsset('asiana.svg'),'ASIANA');
    if(/エバー|EVA/.test(raw)) return logo('air-mini-logo-eva','エバー航空',
      airLogoAsset('eva.svg'),'EVA AIR');
    if(/^FDA$|フジドリーム/.test(raw))return airportOfficialExtraLogo('FDA','FDA');
    if(/AERO.?K|エアロK|^EOK$/i.test(raw))return airportOfficialExtraLogo('EOK','Aero K');
    return '';
  }


  // Live airport rows publish flight numbers, not their operator names.
  // Match the winter timetable's known flights without guessing unknown routes.
  function airportCarrierByFlight(number,place=''){
    const n=String(number||'').trim().replace(/^[A-Z]{2,4}/i,'');
    if(!/^\d{1,5}$/.test(n))return '';
    const route=String(place||'').replace(/[\s（()）]/g,'');
    const known=[...new Set(data.records.filter(x=>x.board==='air' &&
      String(parseAirService(x.service).number)===n)
      .map(x=>parseAirService(x.service).airline))];
    if(known.length===1)return known[0];
    if(/青森/.test(route)&&/^(8593|8594)$/.test(n))return 'FDA';
    if(/名古屋|中部/.test(route)){
      if(/^3[3-8]$/.test(n))return 'IBEXエアラインズ';
      if(/^313[3-8]$/.test(n))return 'ANA';
    }
    if(/東京|羽田/.test(route)){
      if(/^4(?:3\d|4[0-3])$/.test(n))return 'JAL';
      if(/^5(?:8\d|9\d)$/.test(n))return 'ANA';
    }
    if(/大阪|伊丹/.test(route)){
      if(/^16(?:3\d|4\d|50)$/.test(n))return 'ANA';
      if(/^23(?:0\d|10)$/.test(n))return 'JAL';
    }
    if(/福岡|鹿児島/.test(route)&&/^3(?:5[8-9]\d|6[0-8]\d)$/.test(n))return 'JAL';
    if(/沖縄|那覇/.test(route)&&/^188[34]$/.test(n))return 'ANA';
    if(/成田/.test(route)){
      if(/^40[0-9]$/.test(n))return 'Jetstar';
      if(/^61(?:0\d|1\d)$/.test(n))return 'JAL';
    }
    if(/ソウル|仁川/.test(route)&&/^17\d{2}$/.test(n))return 'チェジュ航空';
    if(/チョンジュ|清州/.test(route)&&/^(3853|3863)$/.test(n))return 'エアロK';
    if(/釜山|プサン/.test(route)){
      if(/^(133|134|703|704)$/.test(n))return 'エアプサン';
      if(/^959[34]$/.test(n))return 'アシアナ航空';
    }
    if(/台北|桃園/.test(route)&&/^(109|110)$/.test(n))return 'エバー航空';
    return '';
  }
  // Official airport PNG snapshots are stored SEPARATELY from the eight
  // immutable, pre-approved airline logos. This never replaces that artwork.
  // The official site linked four numbered codeshare images that now return
  // HTTP 404; those are displayed as honest codeshare text, not false logos.
  const AIRPORT_OFFICIAL_EXTRA_LOGOS=Object.freeze({
    FDA:'FDA.png',EOK:'EOK.png','9593':'9593.png'
  });
  const AIRPORT_OFFICIAL_MISSING_CODES=new Set([
    '4942','4943','6294','6295','9544'
  ]);
  // ANA codeshare numbers for EVA Air flights: use the approved ANA logo.
  const AIRPORT_KNOWN_CODESHARE_CARRIERS=Object.freeze({
    '6610':'ANA','6611':'ANA'
  });
  const AIRPORT_OFFICIAL_LOGO_BASE=new URL('../assets/airport-official/',
    document.currentScript?.src||location.href).href;
  const airportOfficialExtraLogo=(key,label)=>{
    const file=AIRPORT_OFFICIAL_EXTRA_LOGOS[String(key||'')];
    if(!file)return '';
    const caption=String(label||'共同運航').replace(/[<>"'&]/g,'');
    return '<span class="air-mini-logo air-mini-logo-official" aria-label="'+caption+
      '"><span class="air-logo-fallback">'+caption+'</span><img src="'+AIRPORT_OFFICIAL_LOGO_BASE+file+
      '?snapshot=20261025" alt="'+caption+'" loading="eager" onerror="this.remove()"></span>';
  }

  const JETSTAR_JAL_CODESHARE = {
    '400':'6110','401':'6111','404':'6114','405':'6115','408':'6112','409':'6119'
  };

  function airServiceItems(r,p) {
    let nums=Array.isArray(r?.liveRaw?.numbers) ? r.liveRaw.numbers.map(String).filter(Boolean) : [];
    if(!nums.length) nums=[String(p.number||'')].filter(Boolean);

    // Preserve known codeshares only for static fallback. When the official live
    // endpoint supplies flight numbers, display exactly what it publishes.
    const hasLiveNumbers=Array.isArray(r?.liveRaw?.numbers);
    if(!hasLiveNumbers && nums.length===1){
      const n=nums[0];
      if(/IBEX/i.test(p.airline) && /^3[3-8]$/.test(n)) nums.push(`31${n}`);
      if(/Jetstar/i.test(p.airline) && JETSTAR_JAL_CODESHARE[n]) nums.push(JETSTAR_JAL_CODESHARE[n]);
      if(/エアプサン|AIR BUSAN/i.test(p.airline) && n==='133') nums.push('9593');
      if(/エアプサン|AIR BUSAN/i.test(p.airline) && n==='134') nums.push('9594');
    }

    const place=String(r?.liveRaw?.place||r?.dest||'');
    const recognized=airportCarrierByFlight(nums[0]||p.number,place);
    const primary=/^(?:便名|航空会社確認中)$/i.test(String(p.airline||'').trim())
      ?(recognized||'航空会社確認中'):p.airline;
    return nums.map((number,index)=>{
      const airline=index===0?primary:
        (AIRPORT_KNOWN_CODESHARE_CARRIERS[number]||
         airportCarrierByFlight(number,place)||primary);
      const extraLogo=index>0&&AIRPORT_OFFICIAL_EXTRA_LOGOS[number]
        ?airportOfficialExtraLogo(number,'共同運航 '+number)
        :index>0&&AIRPORT_OFFICIAL_MISSING_CODES.has(number)
        ?'<span class="airline-text-logo">共同運航 '+number+'</span>':'';
      return {airline,number,extraLogo};
    });
  }

  function airServiceHtml(r,p) {
    // Keep the board readable: show the operating flight + at most one codeshare.
    const items=airServiceItems(r,p).slice(0,2);
    return items.map((item,index)=>{
      const logo=item.extraLogo||airlineMiniLogo(item.airline) || `<span class="airline-text-logo">${item.airline}</span>`;
      return `<span class="air-service-brand${index?' codeshare-brand':''}">${logo}<span class="air-flight-no">${item.number||'—'}</span></span>`;
    }).join('<span class="air-codeshare-sep">/</span>');
  }


  function padTime(t) {
    const m=String(t||'').match(/^(\d{1,2}):(\d{2})$/); return m ? `${String(Number(m[1])).padStart(2,'0')}:${m[2]}` : String(t||'');
  }
  function arrivalOriginDeparted(item,now) {
    // Arrival times and changed times are schedules, not evidence of departure.
    const status=String(item?.status||'').trim();
    if(airportAdverseStatus(item)?.terminal) return false;
    // Ground-truth departure status from the origin airport's official board.
    // Accept only a fresh, date-matched independent report.
    const originObserved=Date.parse(String(item?.originDepartedObservedAt||''));
    const originAge=Date.now()-originObserved;
    const trustedOfficialSources=new Set([
      '大阪国際空港公式出発案内',
      '鹿児島空港公式出発案内',
      '那覇空港公式出発案内',
      '中部国際空港公式出発案内',
      '福岡空港公式出発案内',
      '桃園国際空港公式出発案内',
      '金海国際空港公式出発案内'
    ]);
    const verifiedAirportDeparted=item?.originDepartureVerified===true &&
      item?.originDepartureStatus==='出発済み' &&
      trustedOfficialSources.has(String(item?.originDepartureSource||'')) &&
      Number.isFinite(originObserved) && originAge>=-15000 && originAge<=150000;
    if(verifiedAirportDeparted)return true;
    // Matsuyama Airport's own confirmed approach/landing statuses also
    // prove that the flight has already departed its origin.
    // '定刻', '遅れ' and future arrival times do not.
    if(/まもなく到着|ただいま到着|着陸済み|到着済み/.test(status)) {
      const arr=padTime(item?.changed||item?.scheduled||'');
      const minutesToArrival=/^\d{2}:\d{2}$/.test(arr)?toMinutes(arr)-now.minutes:Infinity;
      // An old completion tag mistakenly attached to a future flight is not proof.
      if(minutesToArrival<=15 && minutesToArrival>=-180) return true;
    }
    const statusConfirmed=/(?:出発済み|離陸済み|出発地から出発|出発地を出発|出発空港を出発)/.test(status);
    const actual=padTime(item?.originDepartureActual||'');
    const actualConfirmed=item?.originDepartureConfirmed===true && /^\d{2}:\d{2}$/.test(actual);
    // ADS-B is direct position evidence, including an aircraft waiting on
    // the origin airport's ground. This does not assert it has departed.
    const phase=String(item?.aircraftFlightPhase||'');
    const observation=Date.parse(String(item?.aircraftObservedAt||''));
    const age=Date.now()-observation;
    const positionFresh=item?.aircraftPositionConfirmed===true &&
      /^[A-Z]{3}[0-9]+[A-Z]?$/.test(String(item?.aircraftCallsign||'')) &&
      Number.isFinite(observation) && age>=-15000 && age<=105000;
    if(positionFresh && phase==='waiting')return false;
    if(positionFresh && /^(airborne|approaching)$/.test(phase))return true;
    if(/出発前|搭乗中|搭乗手続|出発待/.test(status))return false;
    if(!statusConfirmed && !actualConfirmed) return false;
    if(actualConfirmed && toMinutes(actual)>now.minutes+1) return false;
    return true;
  }
  // Remember when an official arrival-complete state was first observed.
  // The public airport feed often lacks an actual block-in timestamp.
  const arrivedFlightObservedAt=new Map();
  function arrivalCompletionTime(item,key,now) {
    const clock=padTime(item.actualArrivalTime||item.actualArrival||item.arrivedAt||'');
    const complete=/到着済み|ただいま到着|到着完了/.test(String(item.status||''));
    if(!complete) { arrivedFlightObservedAt.delete(key); return null; }
    if(/^([01]\\d|2[0-3]):[0-5]\\d$/.test(clock))return toMinutes(clock);
    if(!arrivedFlightObservedAt.has(key))arrivedFlightObservedAt.set(key,now.minutes);
    return arrivedFlightObservedAt.get(key);
  }
  // Public Matsuyama flight rows do not normally include a tail number.
  // Explicit aircraft/turnaround IDs win. Otherwise accept a *confirmed*
  // outbound airport-board departure only for a uniquely adjacent
  // same-carrier/same-route flight pair from the published daily timetable.
  // This is an arrival-board cleanup rule, not proof of identical airframes.
  function completedTurnaroundDeparted(arrival, departures, now) {
    if(!Array.isArray(departures)||!departures.length)return false;
    const flightClock=t=>/^\d{2}:\d{2}$/.test(t)?toMinutes(t):NaN;
    const arrivalClock=flightClock(padTime(arrival.actualArrivalTime||arrival.actualArrival||
      arrival.arrivedAt||arrival.changed||arrival.scheduled||''));
    if(!Number.isFinite(arrivalClock)||arrivalClock>now.minutes+1)return false;
    const departed=departures.filter(dep=>/出発済み|離陸済み|出発完了|離陸完了/.test(
      [dep?.status,dep?.changeText].map(v=>String(v||'')).join(' ')));
    if(!departed.length)return false;
    const arrId=String(arrival.aircraftHex||arrival.aircraftRegistration||'').trim().toUpperCase();
    const explicit=Array.isArray(arrival.turnaroundDepartureNumbers)
      ? arrival.turnaroundDepartureNumbers.map(String)
      : [arrival.turnaroundDepartureNumber].filter(Boolean).map(String);
    // Explicit linkage also works if the live page has lost the arrival-complete label.
    for(const dep of departed){
      const depId=String(dep.aircraftHex||dep.aircraftRegistration||'').trim().toUpperCase();
      const sameId=!!(arrId&&depId&&arrId===depId);
      const explicitLink=explicit.length>0 && Array.isArray(dep.numbers) &&
        explicit.some(n=>dep.numbers.map(String).includes(n));
      if(!sameId&&!explicitLink)continue;
      const depClock=flightClock(padTime(dep.actualDepartureTime||dep.actualDeparture||
        dep.changed||dep.scheduled||''));
      if(Number.isFinite(depClock)&&depClock>=arrivalClock&&depClock<=now.minutes+1)return true;
    }
    // The seasonal schedule may have expired TODAY (notably the Oct 25
    // timetable change). Instead, match operating flights on the same-day
    // official Matsuyama ARRIVAL + DEPARTURE boards. A board departure marked
    // "出発済み" is the required proof the outbound service has left;
    // proximity of timetable times alone is NEVER enough.
    const arrivals=Array.isArray(slowLive.airport?.arrivals)
      ?slowLive.airport.arrivals:[];
    const normalizePlace=x=>String(x||'').normalize('NFKC')
      .replace(/[\s()（）・\/／-]/g,'').toUpperCase();
    const carrierOf=item=>{
      const nums=Array.isArray(item?.numbers)?item.numbers:[];
      return airportCarrierByFlight(nums[0],item?.place);
    };
    const carrier=carrierOf(arrival),route=normalizePlace(arrival.place);
    if(!carrier||!route||!arrivals.length||
       !/到着済み|ただいま到着|着陸済み|到着完了/.test(String(arrival.status||'')))return false;
    // We do not know aircraft registration for most public board rows.
    // Only an unambiguous, nearest same-carrier/same-route turnaround is
    // a candidate; another landing before takeoff prevents a guessed link.
    const sameArrivals=arrivals.filter(x=>
      carrierOf(x)===carrier && normalizePlace(x.place)===route &&
      !/欠航|運休|取消/.test(String(x.status||'')));
    const sameDepartures=departed.filter(x=>
      carrierOf(x)===carrier && normalizePlace(x.place)===route);
    const clockOf=item=>flightClock(padTime(item?.actualDepartureTime||
      item?.actualDeparture||item?.actualArrivalTime||item?.actualArrival||
      item?.changed||item?.scheduled||''));
    const originalTime=clockOf(arrival);
    if(!Number.isFinite(originalTime))return false;
    const candidates=sameDepartures.filter(x=>{
      const minute=clockOf(x);
      return Number.isFinite(minute)&&minute<=now.minutes+1 &&
        minute-originalTime>=12&&minute-originalTime<=180;
    }).sort((a,b)=>clockOf(a)-clockOf(b));
    for(const dep of candidates){
      const outboundMinute=clockOf(dep);
      const lastInbound=sameArrivals.filter(x=>{
        const inboundMinute=clockOf(x);
        return Number.isFinite(inboundMinute)&&
          outboundMinute-inboundMinute>=12&&
          outboundMinute-inboundMinute<=180;
      }).sort((a,b)=>clockOf(b)-clockOf(a));
      if(lastInbound.length!==1 ||
         lastInbound[0]!==arrival){
        // For multiple inbound flights, only the uniquely latest arrival
        // can be linked to this outbound. Compare by flight numbers too:
        // two flights landing at one minute are necessarily ambiguous.
        if(!lastInbound.length||lastInbound[0]!==arrival)return false;
        if(lastInbound.length>1 &&
           clockOf(lastInbound[0])===clockOf(lastInbound[1]))return false;
      }
      const otherOutbound=sameDepartures.filter(x=>{
        const minute=clockOf(x);
        return Number.isFinite(minute) &&
          minute>=originalTime+12 && minute<outboundMinute;
      });
      if(otherOutbound.length)return false;
      return true;
    }
    return false;
  }
  const AIRPORT_ARRIVAL_CURFEW_MINUTES=22*60;

  function isDelayedAirportArrival(item) {
    // The official flight board must indicate a delayed arrival.
    // Mere lateness of the current clock is not evidence of delay.
    const explicit=Number(item?.deltaMinutes);
    if(Number.isFinite(explicit) && explicit>0) return true;
    const scheduled=padTime(item?.scheduled||'');
    const revised=padTime(item?.changed||'');
    if(/^\d{2}:\d{2}$/.test(scheduled) &&
       /^\d{2}:\d{2}$/.test(revised) &&
       toMinutes(revised)>toMinutes(scheduled)) return true;
    return /(?:遅延|遅れ|到着時刻変更|到着予定時刻変更)/.test(
      [item?.status,item?.changeText].map(x=>String(x||'')).join(' ')
    );
  }

  function arrivalDelayElapsedMinutes(item, now) {
    // Delay age is counted from the latest reported arrival ETA, not from
    // the original schedule. A future delayed arrival remains active.
    if(!isDelayedAirportArrival(item))return null;
    const eta=padTime(item?.changed||item?.scheduled||'');
    if(!/^\d{2}:\d{2}$/.test(eta))return null;
    let etaMinutes=toMinutes(eta);
    const scheduled=padTime(item?.scheduled||'');
    if(/^\d{2}:\d{2}$/.test(scheduled)){
      const schedMinutes=toMinutes(scheduled);
      const delta=Number(item?.deltaMinutes);
      // If the board reports delay minutes but has no distinct changed
      // clock, its effective ETA is scheduled time + reported delay.
      if(Number.isFinite(delta) && delta>0 &&
         (!item?.changed || etaMinutes===schedMinutes)){
        etaMinutes=schedMinutes+delta;
      }else if(schedMinutes>=18*60 && etaMinutes<6*60 &&
               etaMinutes<schedMinutes){
        etaMinutes+=1440;
      }
    }
    return now.minutes-etaMinutes;
  }
  function delayedArrivalNoticeExpired(item, now) {
    const elapsed=arrivalDelayElapsedMinutes(item,now);
    return elapsed!==null && elapsed>=60;
  }
  // Official same-day arrival records take priority over the 22:00 cutoff.
  function airportOfficialArrivalState(item,now) {
    const status=String(item?.status||'').trim();
    const cancelled=!!airportAdverseStatus(item)?.terminal;
    const completed=/到着済み|ただいま到着|着陸済み|到着完了/.test(status);
    const time=padTime(item?.changed||item?.scheduled||'');
    const minute=/^([01][0-9]|2[0-3]):[0-5][0-9]$/.test(time)?toMinutes(time):NaN;
    const since=Number.isFinite(minute)?now.minutes-minute:Infinity;
    const pendingText=!!airportAdverseStatus(item)||/遅れ|遅延|到着予定|まもなく到着|飛行中|接近中/.test(status);
    const unfinished=!cancelled&&!completed&&Number.isFinite(since)&&since>=-240&&
      (since<=90||(pendingText&&since<=240));
    const recentlyCompleted=completed&&Number.isFinite(since)&&since>=-15&&since<=30;
    return {unfinished,recentlyCompleted,completed,cancelled};
  }
  // A freshly downloaded airport page can still contain the PREVIOUS day's
  // completed statuses during the morning rollover. Detect contradictions.
  function airportLiveHasPreviousDayStatuses(now) {
    if(boardDisplayIso('air',now)!==now.iso)return false;
    const ap=slowLive.airport;
    if(!ap?.ok)return false;
    const dm=String(ap.updatedAt||'').match(/(\d{4})年(\d{1,2})月(\d{1,2})日/);
    if(dm){
      const officialDay=dm[1]+'-'+String(Number(dm[2])).padStart(2,'0')+'-'+String(Number(dm[3])).padStart(2,'0');
      if(officialDay!==now.iso)return true;
    }
    const flights=[
      ...(Array.isArray(ap.arrivals)?ap.arrivals.map(x=>({...x,_arr:true})):[]),
      ...(Array.isArray(ap.departures)?ap.departures.map(x=>({...x,_arr:false})):[])
    ];
    let futureCompleted=0,futureApproach=0;
    for(const item of flights){
      const t=padTime(item.scheduled||'');
      if(!/^([01][0-9]|2[0-3]):[0-5][0-9]$/.test(t))continue;
      const until=toMinutes(t)-now.minutes;
      const st=String(item.status||'');
      if(until>=60&&(item._arr
        ?/到着済み|ただいま到着|着陸済み|到着完了/.test(st)
        :/出発済み|離陸済み|出発完了/.test(st)))futureCompleted++;
      if(item._arr&&until>=90&&/まもなく到着|接近中|着陸態勢/.test(st))futureApproach++;
      if(futureCompleted>=3||(futureCompleted>=1&&futureApproach>=1))return true;
    }
    return false;
  }

  // Official departure-complete tags must not linger as DELAY notices.
  // A future departure time with a stale completion tag is not trusted,
  // matching the airport board's own rollover protections.
  function airportDepartureCompleted(item,now){
    // A delayed outbound flight disappears from BOTH airport delay tickers
    // once there is affirmative evidence it has left Matsuyama. A passed
    // scheduled/revised time alone is NOT proof of departure.
    const text=[item?.status,item?.changeText,item?.departureStatus]
      .map(x=>String(x||'').trim()).join(' ');
    const explicitCompleted=/出発済(?:み)?|離陸済(?:み)?|出発完了|離陸完了|出発しました|離陸しました/.test(text)
      || [item?.status,item?.departureStatus].some(x=>/^(出発|離陸)$/.test(String(x||'').trim()))
      || item?.departureVerified===true || item?.departed===true;
    const actual=padTime(item?.actualDepartureTime||item?.actualDeparture||'');
    const validTime=t=>/^([01]\d|2[0-3]):[0-5]\d$/.test(t);
    // An actual-departure timestamp is positive evidence even if the status
    // text still says '遅れ'. Do not use 'changed' as an actual clock.
    if(validTime(actual))return toMinutes(actual)<=now.minutes+1;
    if(!explicitCompleted)return false;
    const scheduled=padTime(item?.changed||item?.scheduled||'');
    // Ignore prematurely inherited completion tags from an old schedule.
    return !validTime(scheduled)||toMinutes(scheduled)<=now.minutes+1;
  }
  function airportArrivalBoardState(now) {
    const ap=slowLive.airport;
    if(!airportDataFresh()||!Array.isArray(ap.arrivals)||boardDisplayIso('air',now)!==now.iso||airportLiveHasPreviousDayStatuses(now))return 'unverified';
    const dm=String(ap.updatedAt||'').match(/([0-9]{4})年([0-9]{1,2})月([0-9]{1,2})日/);
    const day=dm?dm[1]+'-'+String(Number(dm[2])).padStart(2,'0')+'-'+String(Number(dm[3])).padStart(2,'0'):'';
    if(day&&day!==now.iso)return 'unverified';
    return ap.arrivals.some(x=>airportOfficialArrivalState(x,now).unfinished)?'pending':'complete';
  }
  function liveFlightRows(now) {
    if(workplaceTestClock.hasOverride())return null; // Simulated clock uses the published timetable.
    const dep=currentDirection()==='departure';
    if (boardDisplayIso('air', now) !== now.iso) return dep?null:[];
    const live=dep ? slowLive.airport?.departures : slowLive.airport?.arrivals;
    if (!slowLive.airport?.ok || !Array.isArray(live)) return null;
    // Until the airport source switches operational days, use today's
    // published timetable without importing yesterday's status badges.
    if(airportLiveHasPreviousDayStatuses(now))return null;
    // A stale successful fetch must never keep a historical inbound flight visible.
    if((!dep || slowLive.airport.fallback) && !airportDataFresh())return null;

    // LIVE側の日付が今日と一致しない時だけ静的時刻表へ戻す。
    // 「時刻だけ」で前日便を翌日扱いしないことが重要。
    const upd=String(slowLive.airport?.updatedAt||'');
    const dm=upd.match(/(\d{4})年(\d{1,2})月(\d{1,2})日/);
    if (dm) {
      const liveIso=`${dm[1]}-${String(Number(dm[2])).padStart(2,'0')}-${String(Number(dm[3])).padStart(2,'0')}`;
      if (liveIso!==now.iso) return null;
    }

    const displayIso = boardDisplayIso('air', now);
    const displayCtx = dayContext(displayIso);
    const staticRows=data.records
      .filter(r=>r.board==='air' && r.direction===(dep?'departure':'arrival') && validRecord(r,displayIso))
      .sort((a,b)=>toMinutes(effectiveTime(a,displayCtx))-toMinutes(effectiveTime(b,displayCtx)));
    const lastStaticMinute=staticRows.length?Math.max(...staticRows.map(r=>toMinutes(effectiveTime(r,displayCtx)))):null;
    const out=[];
    live.forEach(source=>{
      let x=source;
      // Guard even isolated leftovers during partial source-day rollover:
      // a 18:00 arrival cannot be 'about to arrive' at 05:06.
      if(!dep){
        const clock=padTime(x.changed||x.scheduled||'');
        const until=/^([01][0-9]|2[0-3]):[0-5][0-9]$/.test(clock)
          ?toMinutes(clock)-now.minutes:NaN;
        if(Number.isFinite(until)&&until>75 &&
           /到着済み|ただいま到着|着陸済み|まもなく到着|接近中/.test(String(x.status||'')))
          x={...x,status:'',sourceStatusUnverified:true};
      }
      // At Matsuyama Airport's 22:00 curfew, remove normal inbound flights
      // from the arrival board. Only officially delayed flights can remain.
      // The departure board is intentionally unchanged.
      const officialArrival=!dep?airportOfficialArrivalState(x,now):null;
      if(!dep && now.minutes>=AIRPORT_ARRIVAL_CURFEW_MINUTES &&
         !officialArrival.unfinished&&!officialArrival.recentlyCompleted)return;
      // A delayed arrival ceases to be an active problem once its revised
      // expected arrival time is one hour in the past.
      if(!dep && delayedArrivalNoticeExpired(x,now) &&
         !officialArrival.unfinished&&!officialArrival.recentlyCompleted)return;
      // An officially departed, uniquely matched later outbound service
      // means the earlier arrival no longer belongs on this board.
      if(!dep && completedTurnaroundDeparted(x,slowLive.airport?.departures,now))return;
      // Official Matsuyama arrivals remain visible as a FORECAST even when
      // we have not yet verified departure at the origin airport.
      // Only explicitly verified evidence can assert departure or location.
      if(!dep && airportAdverseStatus(x)?.terminal) return;
      const departureVerified=!dep && arrivalOriginDeparted(x,now);
      const forecastOnly=!dep && !departureVerified;
      const nums=Array.isArray(x.numbers)?x.numbers.map(String):[];
      let r=staticRows.find(s=>nums.includes(String(parseAirService(s.service).number)) && padTime(s.time)===padTime(x.scheduled));
      if (!r) r=staticRows.find(s=>nums.includes(String(parseAirService(s.service).number)));
      // The monthly timetable may end (e.g. summer -> winter on Oct 25).
      // Do not silently discard a flight reported on today's official board.
      // Old records may identify a carrier, but NEVER supply today's time/place.
      if (!r) {
        const officialTime=padTime(x.scheduled||'');
        const officialPlace=String(x.place||'').trim().replace(/[<>&"'\x60]/g,'');
        const officialNumbers=nums.filter(n=>/^\d{1,5}$/.test(n));
        if(!/^([01]\d|2[0-3]):[0-5]\d$/.test(officialTime) ||
           !officialPlace || !officialNumbers.length)return;
        const previous=data.records.filter(s=>s.board==='air' &&
          s.direction===(dep?'departure':'arrival') &&
          officialNumbers.includes(String(parseAirService(s.service).number)));
        const services=[...new Set(previous.map(s=>String(s.service||'')).filter(Boolean))];
        r={
          board:'air',direction:dep?'departure':'arrival',kind:'flight',
          time:officialTime,dest:officialPlace,
          service:services.length===1?services[0]:('便名 '+officialNumbers[0]),
          info:'松山空港公式・当日運航情報',source:'matsuyama_airport_live',
          id:'air-live-'+(dep?'dep-':'arr-')+officialTime+'-'+officialNumbers[0]
        };
      }
      const eventTime=padTime(x.changed||x.scheduled);
      // Delayed flights can move to after midnight; use the same effective
      // revised ETA for row visibility and the one-hour expiration timer.
      const elapsedDelay=!dep?arrivalDelayElapsedMinutes(x,now):null;
      const diff=elapsedDelay!==null?-elapsedDelay:toMinutes(eventTime)-now.minutes;
      const status=String(x.status||'');
      // Airport live pages sometimes keep stale completion labels on future rows.
      // For departures/arrivals that are already completed, drop them quickly.
      // If a future flight is incorrectly tagged as completed, ignore that label.
      if (dep && /出発済み/.test(status)) {
        if (diff <= 1) return;
      }
      let arrivalAge=null;
      let arrivalCompleted=false;
      if(!dep){
        const key=`${now.iso}|${nums.join('/')}|${padTime(x.scheduled)}`;
        const completion=arrivalCompletionTime(x,key,now);
        arrivalCompleted=completion!==null;

        if(arrivalCompleted){
          arrivalAge=(now.minutes-completion+1440)%1440;
          // A stale completed state must not survive a new page load all day.
          const scheduledAge=(now.minutes-toMinutes(padTime(x.changed||x.scheduled))+1440)%1440;
          if(arrivalAge>=20 || scheduledAge>120)return;
        }
      }
      if(!arrivalCompleted && diff < (!dep && isDelayedAirportArrival(x) ? -60 : -20)) return;
      let liveStatus=status || (Number(x.deltaMinutes)===0?'定刻':'');
      if (dep && /出発済み/.test(liveStatus) && diff > 1) liveStatus='';
      if (!dep && /到着済み|ただいま到着/.test(liveStatus) && diff > 1 && !officialArrival.recentlyCompleted) liveStatus='';
      const delta=Number(x.deltaMinutes);
      if (Number.isFinite(delta) && delta>0 && (!liveStatus || /定刻/.test(liveStatus))) liveStatus=`遅れ +${delta}分`;
      if (Number.isFinite(delta) && delta<0 && (!liveStatus || /定刻/.test(liveStatus))) liveStatus=dep?`変更 ${Math.abs(delta)}分前`:`早着予定 ${Math.abs(delta)}分`;
      if(arrivalCompleted){
        liveStatus='到着済み';
      }
      if (forecastOnly && !arrivalCompleted) {
        // An adjusted airport-board arrival time is still a forecast, never
        // evidence of takeoff or a live aircraft location.
        const originalStatus=String(x.status||'').trim();
        const info=originalStatus && !/^(定刻|通常運航|通常運行)$/.test(originalStatus)
          ? `　｜　${originalStatus}` : '';
        const obsAge=Date.now()-Date.parse(String(x.aircraftObservedAt||''));
        const confirmedWaiting=x.aircraftPositionConfirmed===true &&
          x.aircraftFlightPhase==='waiting' &&
          Number.isFinite(obsAge)&&obsAge>=-15000&&obsAge<=105000;
        liveStatus=confirmedWaiting
          ? `空港地上（離陸未確認）${info}`
          : `到着見込（出発未確認）${info}`;
      }
      out.push({...r,time:padTime(x.changed),liveScheduled:padTime(x.scheduled),liveChangedTime:padTime(x.changed),liveStatus,liveDelta:delta,liveRaw:x,
        destinationArrivalScheduled:dep?padTime(x.destinationArrivalScheduled||''):'',
        arrivalForecastOnly:forecastOnly,isFinal:dep&&Number.isFinite(lastStaticMinute)&&toMinutes(effectiveTime(r,now))===lastStaticMinute,isNextDayStart:false});
    });
    out.sort((a,b)=>toMinutes(a.liveChangedTime)-toMinutes(b.liveChangedTime));
    // LIVE取得に成功して0件なら「本日終了」。誤った静的データへ戻さない。
    return out;
  }

  // Airport limousine times verified for 2026-10-25 through 2026-11-30 against
  // https://www.iyotetsu.co.jp/railbus/limousine/airport/ .
  // Ordinary Matsuyama Airport Line times were checked against the 2026-10-01 timetable.
  const LIMO_CITY_TO_AIRPORT = [
    ['06:41','07:01'],['08:25','08:45'],['08:55','09:15'],['09:25','09:45'],['09:55','10:15'],
    ['10:25','10:45'],['10:55','11:15'],['11:25','11:45'],['11:55','12:15'],['12:25','12:45'],
    ['12:55','13:15'],['13:25','13:45'],['13:55','14:15'],['14:25','14:45'],['14:55','15:15'],
    ['15:25','15:45'],['15:55','16:15'],['16:25','16:45'],['16:55','17:15'],['17:25','17:45'],
    ['17:55','18:15'],['18:25','18:45']
  ];
  const LIMO_JR_TO_AIRPORT = [
    ['06:17','06:40'],['06:25','06:40'],['07:05','07:20'],['07:17','07:40'],['07:57','08:20'],
    ['08:07','08:30'],['08:37','09:00'],['09:07','09:30'],['09:55','10:10'],['10:02','10:25'],
    ['10:12','10:35'],['10:37','11:00'],['11:17','11:40'],['11:42','12:05'],['12:12','12:35'],
    ['12:47','13:10'],['13:22','13:45'],['14:17','14:40'],['14:52','15:15'],['15:22','15:45'],
    ['15:32','15:55'],['15:47','16:10'],['16:22','16:45'],['16:47','17:10'],['17:07','17:30'],
    ['17:22','17:45'],['17:52','18:15'],['18:12','18:35'],['18:37','19:00']
  ];
  const LIMO_AIRPORT_TO_CITY = ['08:10','08:45','09:05','09:10','09:20','09:40','10:05','10:10','10:35','11:00','11:05','11:25','11:30','11:35','11:45','13:45','13:50','14:05','14:10','14:25','15:00','15:35','15:40','16:05','16:10','16:45','16:50','17:15','17:55','18:00','18:05','19:00','19:05','19:15','19:20','19:55','20:00','21:20','21:30','21:35'];

  // Official airport limousine table valid 2026-12-01 through 2027-01-04.
  // https://www.iyotetsu.co.jp/railbus/limousine/airport/202612/timetable.pdf
  // Read the JR station column, not the Ehimeshimbunshamae column.
  const LIMO_DEC_JR_TO_AIRPORT = [["06:25","06:40"],["07:05","07:20"],["07:25","07:40"],["08:05","08:20"],["08:15","08:30"],["08:45","09:00"],["09:15","09:30"],["09:55","10:10"],["10:10","10:25"],["10:20","10:35"],["10:45","11:00"],["11:25","11:40"],["11:50","12:05"],["12:20","12:35"],["12:55","13:10"],["13:30","13:45"],["14:25","14:40"],["15:00","15:15"],["15:30","15:45"],["15:40","15:55"],["15:55","16:10"],["16:30","16:45"],["16:55","17:10"],["17:15","17:30"],["17:40","17:55"],["18:00","18:15"],["18:20","18:35"],["18:45","19:00"]];
  const LIMO_DEC_AIRPORT_TO_CITY = ["08:10","08:45","09:05","09:10","09:20","09:40","10:05","10:15","10:45","11:00","11:05","11:35","11:40","11:45","13:45","13:50","14:05","14:10","14:25","15:00","15:35","15:40","16:05","16:10","16:50","16:55","17:15","17:55","18:00","18:05","19:00","19:10","19:15","19:55","20:00","21:20","21:30","21:35"];
  function airportOrdinaryHoliday(iso) {
    // Route 38 official timetable: 12/29–1/3 treated as holidays.
    // https://www.iyotetsu.co.jp/railbus/timetable/time/38.pdf
    return ferryWeekend(iso)||(iso>='2026-12-29'&&iso<='2027-01-03');
  }
  function airportLimoSchedule(iso) {
    if(iso<'2026-12-01')return {city:LIMO_CITY_TO_AIRPORT,jr:LIMO_JR_TO_AIRPORT,from:LIMO_AIRPORT_TO_CITY,verified:true};
    const from=new Set(LIMO_DEC_AIRPORT_TO_CITY);
    // Official 2027-01-05–01-31 table, including the separate 19:20
    // continuation bus and JJP409's four 20:10 exceptions (JAL3607 still 20:00).
    // https://www.iyotetsu.co.jp/railbus/limousine/airport/?t=202701
    if(iso>='2027-01-05'&&iso<='2027-01-31'){
      from.delete('09:20');from.add('09:25');from.add('19:20');
      if(['2027-01-06','2027-01-13','2027-01-20','2027-01-27'].includes(iso))from.add('20:10');
      return {city:LIMO_CITY_TO_AIRPORT,jr:LIMO_DEC_JR_TO_AIRPORT,from:[...from].sort(),verified:true};
    }
    const verified=iso<='2027-01-04';
    if(verified){
      const winter=iso>='2026-12-26'&&iso<='2027-01-03';
      if(winter){from.delete('10:45');from.add('10:10');from.delete('19:10');from.add('19:05');}
      // JJP409 date exception; JAL3607 also normally serves 20:00.
      if(['2026-12-25','2026-12-30','2027-01-01'].includes(iso)){
        from.add('20:10');
        if(winter)from.delete('20:00');
      }
      if(iso>='2026-12-25'){from.delete('21:20');from.add('21:15');}
    }
    // From Feb 1 onward do not present an expired timetable as a current
    // departure or timed alert until the new table is verified.
    return {city:LIMO_CITY_TO_AIRPORT,jr:LIMO_DEC_JR_TO_AIRPORT,from:[...from].sort(),verified};
  }

  const ORDINARY_WEEKDAY_CITY_TO_AIRPORT = [
    ['07:10','07:42'],['07:20','07:52'],['07:35','08:07'],['07:45','08:17'],['08:00','08:32'],['08:15','08:47'],['08:30','09:02'],['08:45','09:17'],['09:00','09:32'],['09:15','09:47'],['09:30','10:02'],['09:45','10:17'],['10:00','10:32'],['10:15','10:47'],['10:30','11:02'],['10:45','11:17'],['11:00','11:32'],['11:15','11:47'],['11:30','12:02'],
    ['11:45','12:17'],['12:00','12:32'],['12:15','12:47'],['12:30','13:02'],['12:45','13:17'],['13:00','13:32'],['13:15','13:47'],['13:30','14:02'],['13:45','14:17'],['14:00','14:32'],['14:15','14:47'],['14:30','15:02'],['14:45','15:17'],['15:00','15:32'],['15:15','15:47'],['15:30','16:02'],['15:45','16:17'],['16:00','16:32'],['16:15','16:47'],
    ['16:30','17:02'],['16:45','17:17'],['17:00','17:32'],['17:15','17:51'],['17:30','18:06'],['17:45','18:21'],['18:00','18:36'],['18:15','18:51'],['18:30','19:06'],['18:45','19:21'],['19:00','19:35'],['19:20','19:55'],['19:40','20:12'],['20:05','20:34'],['20:35','21:04'],['21:00','21:29'],['21:30','21:59']
  ];
  const ORDINARY_WEEKEND_CITY_TO_AIRPORT = [
    ['07:10','07:42'],['07:35','08:07'],['07:45','08:17'],['08:00','08:32'],['08:15','08:47'],['08:30','09:02'],['08:45','09:17'],['09:00','09:32'],['09:15','09:47'],['09:30','10:02'],['09:45','10:17'],['10:00','10:32'],['10:15','10:47'],['10:30','11:02'],['10:45','11:17'],['11:00','11:32'],['11:15','11:47'],['11:30','12:02'],
    ['11:45','12:17'],['12:00','12:32'],['12:15','12:47'],['12:30','13:02'],['12:45','13:17'],['13:00','13:32'],['13:15','13:47'],['13:30','14:02'],['13:45','14:17'],['14:00','14:32'],['14:15','14:47'],['14:30','15:02'],['14:45','15:17'],['15:00','15:32'],['15:15','15:47'],['15:30','16:02'],['15:45','16:17'],['16:00','16:32'],
    ['16:15','16:47'],['16:30','17:02'],['16:45','17:17'],['17:00','17:32'],['17:15','17:51'],['17:30','18:06'],['17:45','18:21'],['18:00','18:36'],['18:15','18:51'],['18:30','19:06'],['18:45','19:21'],['19:00','19:36'],['19:20','19:55'],['19:40','20:12'],['20:05','20:34'],['20:35','21:04'],['21:00','21:29'],['21:30','21:59']
  ];
  const ORDINARY_WEEKDAY_AIRPORT_TO_CITY = [
    ['06:54','07:26'],['07:09','07:48'],['07:19','07:55'],['07:24','08:03'],['07:39','08:18'],['07:54','08:33'],['08:09','08:48'],['08:24','09:03'],['08:40','09:12'],['08:50','09:22'],['09:05','09:35'],['09:20','09:52'],['09:35','10:05'],['09:50','10:22'],['10:05','10:35'],['10:20','10:52'],['10:35','11:05'],['10:50','11:22'],
    ['11:05','11:35'],['11:20','11:52'],['11:35','12:05'],['11:50','12:22'],['12:05','12:35'],['12:20','12:52'],['12:35','13:05'],['12:50','13:22'],['13:05','13:35'],['13:20','13:52'],['13:35','14:05'],['13:50','14:22'],['14:05','14:35'],['14:20','14:52'],['14:35','15:05'],['14:50','15:22'],['15:05','15:35'],['15:20','15:52'],
    ['15:35','16:05'],['15:50','16:22'],['16:05','16:35'],['16:20','16:56'],['16:35','17:09'],['16:50','17:26'],['17:05','17:39'],['17:20','17:56'],['17:35','18:11'],['17:50','18:26'],['18:05','18:39'],['18:20','18:56'],['18:35','19:09'],['18:55','19:28'],['19:15','19:46'],['19:40','20:13'],['20:10','20:39']
  ];
  const ORDINARY_WEEKEND_AIRPORT_TO_CITY = [
    ['07:10','07:39'],['07:25','07:52'],['07:40','08:09'],['07:55','08:24'],['08:10','08:39'],['08:25','08:54'],['08:40','09:09'],['08:50','09:19'],['09:05','09:32'],['09:20','09:49'],['09:35','10:02'],['09:50','10:19'],['10:05','10:32'],['10:20','10:49'],['10:35','11:02'],['10:50','11:19'],['11:05','11:32'],['11:20','11:49'],
    ['11:35','12:02'],['11:50','12:19'],['12:05','12:32'],['12:20','12:49'],['12:35','13:02'],['12:50','13:19'],['13:05','13:32'],['13:20','13:49'],['13:35','14:02'],['13:50','14:19'],['14:05','14:32'],['14:20','14:49'],['14:35','15:02'],['14:50','15:19'],['15:05','15:32'],['15:20','15:49'],['15:35','16:02'],['15:50','16:19'],
    ['16:05','16:32'],['16:20','16:49'],['16:35','17:02'],['16:50','17:19'],['17:05','17:32'],['17:20','17:49'],['17:35','18:02'],['17:50','18:19'],['18:05','18:32'],['18:20','18:49'],['18:35','19:02'],['18:55','19:22'],['19:15','19:40'],['19:40','20:07'],['20:20','20:45']
  ];

  function nextPair(list, nowMinutes) {
    const hit = list.find(([t]) => toMinutes(t) >= nowMinutes);
    return hit || null;
  }
  function nextTime(list, nowMinutes) {
    return list.find(t => toMinutes(t) >= nowMinutes) || null;
  }
  function airportAccessNotes(now, direction) {
    const weekend = airportOrdinaryHoliday(now.iso);
    const schedule=airportLimoSchedule(now.iso);
    if (direction === 'departure') {
      const limoCity = schedule.verified?nextPair(schedule.city, now.minutes):null;
      const limoJr = schedule.verified?nextPair(schedule.jr, now.minutes):null;
      const ordinary = nextPair(weekend ? ORDINARY_WEEKEND_CITY_TO_AIRPORT : ORDINARY_WEEKDAY_CITY_TO_AIRPORT, now.minutes);
      return [
        !schedule.verified?'空港リムジン（松山市駅発）　新時刻表確認中':limoCity ? `空港リムジン　松山市駅 ${limoCity[0]}発 → 松山空港 ${limoCity[1]}着` : '空港リムジン（松山市駅発）　運行終了',
        !schedule.verified?'空港リムジン（JR松山駅前発）　新時刻表確認中':limoJr ? `空港リムジン　JR松山駅前 ${limoJr[0]}発 → 松山空港 ${limoJr[1]}着` : '空港リムジン（JR松山駅前発）　運行終了',
        ordinary ? `普通便　松山市駅 ${ordinary[0]}発 → JR松山駅前 → 空港通り → 松山空港 ${ordinary[1]}着` : '普通便（松山市駅→松山空港）　運行終了'
      ];
    }
    const limo = schedule.verified?nextTime(schedule.from, now.minutes):null;
    const ordinary = nextPair(weekend ? ORDINARY_WEEKEND_AIRPORT_TO_CITY : ORDINARY_WEEKDAY_AIRPORT_TO_CITY, now.minutes);
    return [
      !schedule.verified?'空港リムジン（松山空港発）　新時刻表確認中':limo ? `空港リムジン　松山空港 ${limo}発 → JR松山駅前 → 松山市駅 → 大街道・道後方面` : '空港リムジン（松山空港発）　運行終了',
      ordinary ? `普通便　松山空港 ${ordinary[0]}発 → 空港通り → JR松山駅前 → 松山市駅 ${ordinary[1]}着` : '普通便（松山空港→松山市駅）　運行終了'
    ];
  }

  function railSouthRoute(record) {
    const dest=String(record.dest||''), info=String(record.info||''),service=String(record.service||'');
    if(record.direction!=='south' || !/伊予大洲|八幡浜|卯之町|宇和島/.test(dest)) return '';
    if(/伊予長浜経由|愛ある伊予灘|海回り/.test(info)) return '愛ある伊予灘線経由';
    // 通常の内子経由（山回り）は注記しない。
    return '';
  }
  function railDestLabel(record) {
    const dest=String(record.dest || ''),route=railSouthRoute(record);
    return route ? dest+'［'+route+'］' : dest;
  }

  function auxRows(board, direction, now) {
    return data.records.filter(r => r.board === board && (!direction || r.direction === direction) && validRecord(r, now.iso))
      .map(r => ({...r, time: effectiveTime(r, now), minutes: toMinutes(effectiveTime(r, now))}))
      .sort((a,b)=>a.minutes-b.minutes);
  }
  function nextAux(board, direction, now) {
    return auxRows(board, direction, now).find(r => r.minutes >= now.minutes) || null;
  }
  function auxUpcoming(board, direction, now, limit=6) {
    const full = auxRows(board, direction, now);
    // "Final" means the last departure from this place today, regardless of direction.
    const allFromPlace = direction ? auxRows(board, null, now) : full;
    const finalMinute=allFromPlace.length?Math.max(...allFromPlace.map(r=>r.minutes)):null;
    return full.filter(r => r.minutes >= now.minutes).slice(0, limit).map(r => ({
      ...r,
      isFinal: Number.isFinite(finalMinute)&&r.minutes===finalMinute,
      isNextDayStart: false
    }));
  }

  function busTravelMinutes(dest) {
    const d = String(dest || '');
    if (/大阪|京都|USJ/.test(d)) return 300;
    if (/神戸/.test(d)) return 255;
    if (/高松/.test(d)) return 160;
    if (/徳島/.test(d)) return 185;
    if (/高知/.test(d)) return 160;
    if (/岡山/.test(d)) return 200;
    if (/新尾道|福山/.test(d)) return 180;
    if (/名古屋/.test(d)) return 480;
    if (/横浜|東京/.test(d)) return 690;
    if (/福岡/.test(d)) return 520;
    if (/鳴門/.test(d)) return 180;
    if (/新居浜/.test(d)) return 140;
    if (/今治/.test(d)) return 80;
    if (/宮浦港/.test(d)) return 145;
    if (/三崎/.test(d)) return 185;
    if (/宇和島/.test(d)) return 125;
    if (/城辺/.test(d)) return 210;
    return 240;
  }
  function portTravelMinutes(record) {
    if (Number(record.travelMinutes) > 0) return Number(record.travelMinutes);
    const svc = String(record.service || '');
    const dest = String(record.dest || '');
    const port = String(record.port || '');
    if (/高速船/.test(svc)) return 70;
    if (/クルーズフェリー/.test(svc)) return /広島/.test(dest) ? 165 : 150;
    if (/中島/.test(svc)) return /大浦|神浦/.test(dest) ? 85 : 60;
    if (/防予フェリー/.test(svc)) return 150;
    if (/国道九四フェリー/.test(svc)) return 70;
    if (/宇和島運輸/.test(svc)) return /臼杵/.test(dest) ? 150 : 170;
    if (/オレンジフェリー/.test(svc)) return /新居浜/.test(port) ? 420 : 480;
    if (/ジャンボフェリー/.test(svc)) return 285;
    return 120;
  }
  function busLocalStopSequence(stop) {
    const s = String(stop || '').trim();
    if (s === 'JR松山駅→松山市駅') return ['JR松山駅', '松山市駅'];
    if (s === '松山市駅→JR松山駅') return ['松山市駅', 'JR松山駅'];
    if (s.includes('→')) return s.split('→').map(x => x.trim()).filter(Boolean);
    return [s || '松山市駅'];
  }
  function busArrivalTail(record) {
    const info = String(record.info || '');
    if (/八幡浜/.test(info)) return { name: '八幡浜', extra: 52 };
    if (/宇和島/.test(info)) return { name: '宇和島', extra: 120 };
    if (/大洲/.test(info)) return { name: '大洲', extra: 60 };
    return null;
  }

  function normalizeBusDepartures(rows) {
    const src = rows.slice().sort((a,b)=>toMinutes(a.time)-toMinutes(b.time));
    const used = new Set();
    const out = [];
    const canonDest = d => String(d || '').replace(/・はりまや橋/g,'').replace(/（梅田）/g,'').trim();

    for (let i = 0; i < src.length; i++) {
      if (used.has(i)) continue;
      const r = src[i];
      const rt = toMinutes(r.time);
      let merged = { ...r, direction:'departure', originName: r.stop || '松山市駅' };

      if ((r.stop || '') === 'JR松山駅') {
        let best = -1, bestDiff = 99;
        for (let j = i + 1; j < src.length; j++) {
          if (used.has(j)) continue;
          const c = src[j];
          const diff = toMinutes(c.time) - rt;
          if (diff < 4 || diff > 12) continue;
          if ((c.stop || '') !== '松山市駅') continue;
          if (String(c.service || '') !== String(r.service || '')) continue;
          if (canonDest(c.dest) !== canonDest(r.dest)) continue;
          if (diff < bestDiff) { best = j; bestDiff = diff; }
        }
        if (best >= 0) {
          const c = src[best]; used.add(best);
          merged.stopText = `JR松山駅発`;
          merged.viaStop = `松山市駅 ${c.time}`;
          merged.originName = 'JR松山駅';
        } else if (/新居浜/.test(String(r.dest || ''))) {
          merged.stopText = 'JR松山駅発';
          merged.viaStop = `松山市駅 ${addMinutes(r.time, 8)}`;
        } else {
          merged.stopText = 'JR松山駅発';
        }
      } else if ((r.stop || '') === '松山市駅') {
        merged.stopText = '松山市駅発';
        merged.originName = '松山市駅';
      } else {
        merged.stopText = `${r.stop || '松山市駅'}発`;
      }
      if (r.originStartName && r.originStartTime && r.originStartName !== (r.stop || '')) {
        merged.viaStop = `始発 ${r.originStartName} ${r.originStartTime}`;
      }
      out.push(merged);
    }
    return out.sort((a,b)=>toMinutes(a.time)-toMinutes(b.time) || String(a.id).localeCompare(String(b.id)));
  }
  function synthBusArrival(record) {
    const localStops = [];
    if (record.originName === 'JR松山駅' && String(record.viaStop || '').startsWith('松山市駅')) {
      localStops.push('松山市駅', 'JR松山駅');
    } else if (record.originName === 'JR松山駅') {
      localStops.push('JR松山駅');
    } else {
      localStops.push('松山市駅');
    }
    const seq = [];
    let current = addMinutes(record.time, busTravelMinutes(record.dest));
    for (const s of localStops) {
      seq.push({ name: s, time: current });
      current = addMinutes(current, 8);
    }
    const terminal = seq[seq.length - 1];
    const arrivalNextDay=toMinutes(seq[0].time)<toMinutes(record.time);
    return { ...record, actualOperator: record.arrivalActualOperator || record.actualOperator || '', syntheticArrival: true, direction: 'arrival', time: seq[0].time, origin: record.dest, originDepartureTime: record.time, arrivalSequence: seq, arrivalTerminal: terminal.name, arrivalTerminalTime: terminal.time, estimatedArrival: true, _arrivalNextDay:arrivalNextDay };
  }
  function synthPortArrival(record) {
    const originTime = record.reverseTime || record.time;
    const t = record.reverseArrivalTime || addMinutes(record.time, portTravelMinutes(record));
    const arrivalNextDay=toMinutes(t)<toMinutes(originTime);
    return { ...record, direction: 'arrival', time: t, origin: record.dest, originDepartureTime: originTime, arrivalPort: record.port, estimatedArrival: !record.reverseArrivalTime, _arrivalNextDay:arrivalNextDay };
  }


  function estimatedJourneyProgress(departureTime, arrivalTime, now, departureDay='') {
    const depText=padTime(departureTime||'');
    const arrText=padTime(arrivalTime||'');
    if(!/^\d{2}:\d{2}$/.test(depText) || !/^\d{2}:\d{2}$/.test(arrText)) return null;

    let dep=toMinutes(depText);
    let arr=toMinutes(arrText);
    const cur=now.minutes;

    if(String(departureDay||'').includes('前日')) {
      dep-=1440;
    } else if(arr<dep) {
      arr+=1440;
    }

    if(!Number.isFinite(dep) || !Number.isFinite(arr) || arr<=dep) return null;
    if(cur<dep || cur>arr) return null;
    return Math.max(0,Math.min(1,(cur-dep)/(arr-dep)));
  }

  function estimatedWaypoint(points, progress) {
    if(!Array.isArray(points) || !points.length || !Number.isFinite(progress)) return '';
    const index=Math.max(0,Math.min(points.length-1,Math.round(progress*(points.length-1))));
    return String(points[index]||'').trim();
  }

  function busEstimatedRoutePoints(record) {
    const origin=String(record.origin||record.dest||'').trim();
    const key=`${origin} ${record.source||''} ${record.service||''}`;
    const terminal=String(record.arrivalTerminal||record.stop||'松山市駅').trim()||'松山市駅';

    if(/東京|横浜/.test(key)) return ['首都圏','東名高速','名古屋周辺','京阪神','淡路島','徳島道','川内IC','松山IC',terminal];
    if(/名古屋/.test(key)) return ['名古屋駅','松茂','徳島駅','高松中央インターBT','高松駅高速BT','三島川之江インター','川内インター','松山インター口','大街道','松山市駅',terminal];
    if(/大阪|京都|USJ/.test(key)) return ['大阪・京都','神戸周辺','淡路島','徳島道','川之江JCT','川内IC','松山IC',terminal];
    if(/神戸/.test(key)) return ['神戸三宮','高速舞子','淡路島','徳島道','川内インター','松山インター口',terminal];
    if(/高松/.test(key)) return ['高松駅高速BT','ゆめタウン高松','高速丸亀','高速善通寺','三島川之江インター','川内インター','松山インター口',terminal];
    if(/徳島|鳴門/.test(key)) return ['徳島駅周辺','脇町BS','三好BS','三島川之江インター','川内インター','松山インター口','大街道','松山市駅',terminal];
    if(/高知/.test(key)) return ['高知駅','一宮バスターミナル','三島川之江インター','川内インター','松山インター口','松山市駅',terminal];
    if(/岡山/.test(key)) return ['岡山駅西口','津高','有城南','鷲羽山北','瀬戸大橋','川内インター','松山インター口','大街道','松山市駅',terminal];
    // Setouchi Matsuyama–Imabari services use Route 317 via Tamagawa,
    // not the old Hojo/Kikuma coast road.
    if(/setouchi_omishima/.test(key) || /今治|宮浦/.test(key))
      return ['今治周辺','玉川','奥道後','松山市内',terminal];
    // The Shimanami express routes must not inherit the obsolete coastal path.
    if(/福山|新尾道/.test(key))
      return ['福山・新尾道','しまなみ海道','大島BS','来島海峡BS','川内インター','松山インター口',terminal];
    if(/福岡/.test(key))
      return ['福岡','小倉','しまなみ海道','今治駅前','今治桟橋','川内インター','松山インター口','余戸南インター',terminal];
    if(/新居浜/.test(key)) return ['新居浜駅前','西条駅前','石鎚神社','川内','横河原','愛大病院前','四国がんセンター','新久米','大街道','松山市駅',terminal];
    if(/三崎|iyotetsu_misaki/.test(key)) return ['三崎港口','伊方町役場前','八幡浜駅前','大洲','内子','中山','伊予市','保免','松山市駅',terminal];
    if(/久万高原|jrshikoku_kumakogen/.test(key)) return ['久万高原','大平','岩谷口','砥部','麻生','森松本町','天山橋','大街道','大手町',terminal];
    if(/宇和島|城辺/.test(key)) return ['宇和島方面','吉田営業所','卯之町営業所','大洲方面','エミフル松前','松山市駅',terminal];

    const label=origin.replace(/[（(].*?[）)]/g,'').trim()||'出発地';
    return [label,'高速道路上','愛媛県内','松山IC',terminal];
  }

  // Orange Ferry morning connection: timetable-based checkpoint intervals.
  // These are estimated sections, NOT live GPS positions.
  function orangeFerryEstimatedPosition(record, now) {
    if(!/orange_ferry_shuttle/.test(String(record.source||'')) ||
       !/東予港/.test(String(record.origin||'')) ||
       String(record.direction||'')!=='arrival') return null;
    const checkpoints=[
      {name:'東予港',minute:6*60+20},
      {name:'川内IC',minute:6*60+58},
      {name:'松山IC口',minute:7*60+8},
      {name:'松山市駅前',minute:7*60+23},
      {name:'JR松山駅前',minute:7*60+33},
      {name:'道後温泉',minute:7*60+48}
    ];
    const cur=Number(now?.minutes);
    if(!Number.isFinite(cur) || cur<checkpoints[0].minute) return '';
    const terminalMinute=toMinutes(padTime(record.arrivalTerminalTime||record.time||'07:33'));
    if(Number.isFinite(terminalMinute) && cur>=terminalMinute) return '';
    for(let i=0;i<checkpoints.length-1;i++){
      if(cur<checkpoints[i+1].minute)
        return checkpoints[i].name+'～'+checkpoints[i+1].name+'間（推定）';
    }
    return '';
  }

  function busEstimatedPosition(record, now) {
    const orange=orangeFerryEstimatedPosition(record, now);
    if(orange!==null) return orange;
    const arrival=padTime(record.arrivalTerminalTime||record.time||'');
    let departure=padTime(record.originDepartureTime||'');
    let departureDay=String(record.originDepartureDay||'');

    if(!departure && /^\d{2}:\d{2}$/.test(arrival)) {
      const origin=String(record.origin||record.dest||'');
      departure=addMinutes(arrival,-busTravelMinutes(origin));
      if(toMinutes(departure)>toMinutes(arrival)) departureDay='前日';
    }

    const progress=estimatedJourneyProgress(departure,arrival,now,departureDay);
    return progress===null ? '' : estimatedWaypoint(busEstimatedRoutePoints(record),progress);
  }

  function ferryEstimatedRoutePoints(record) {
    const origin=String(record.origin||record.dest||'').trim();
    const arrival=String(record.arrivalPort||record.port||'').trim();
    const key=`${origin} ${arrival} ${record.service||''} ${record.source||''}`;

    if(/広島/.test(origin)) return ['広島港沖','似島沖','呉沖','安芸灘','斎灘',arrival?arrival+'沖':'松山沖'];
    if(/呉/.test(origin)) return ['呉港沖','倉橋島沖','安芸灘','斎灘',arrival?arrival+'沖':'松山沖'];
    if(/大浦|中島|睦月|野忽那/.test(origin)) return ['中島沖','睦月島沖','野忽那島沖','興居島沖','高浜沖',arrival?arrival+'沖':'松山沖'];
    if(/別府/.test(origin)) return ['別府湾','国東半島沖','豊後水道','佐田岬沖','伊予灘',arrival?arrival+'沖':'八幡浜沖'];
    if(/臼杵/.test(origin)) return ['臼杵湾','豊後水道','佐田岬沖','伊予灘',arrival?arrival+'沖':'八幡浜沖'];
    if(/佐賀関/.test(origin)) return ['佐賀関沖','豊予海峡','佐田岬沖',arrival?arrival+'沖':'三崎港沖'];
    if(/神戸/.test(origin)) return ['神戸港沖','大阪湾','明石海峡','播磨灘','小豆島沖','備讃瀬戸',arrival?arrival+'沖':'高松港沖'];
    if(/大阪/.test(origin)) return ['大阪湾','明石海峡','播磨灘','燧灘',arrival?arrival+'沖':'東予港沖'];
    if(/高松/.test(origin)) return ['高松港沖','備讃瀬戸','燧灘',arrival?arrival+'沖':'新居浜港沖'];
    if(/今治|大三島|宮浦/.test(key)) return [origin?origin+'沖':'しまなみ海道','しまなみ海道','来島海峡',arrival?arrival+'沖':'今治沖'];

    const from=origin?origin.replace(/港$/,'')+'沖':'出発港沖';
    const to=arrival?arrival.replace(/港$/,'')+'沖':'到着港沖';
    return [from,'航路中間',to];
  }

  function ferryEstimatedPosition(record, now) {
    const departure=padTime(record.originDepartureTime||record.reverseTime||'');
    const arrival=padTime(record.time||record.arrivalTime||'');
    const departureDay=String(record.originDepartureDay||'');
    const progress=estimatedJourneyProgress(departure,arrival,now,departureDay);
    return progress===null ? '' : estimatedWaypoint(ferryEstimatedRoutePoints(record),progress);
  }

  // Timetable interpolation, not AIS: show a PROVISIONAL last waypoint/time.
  // Checkpoints are modelled with equal fractions of the advertised voyage.
  function ferryEstimatedLastPass(record, now) {
    const departure=padTime(record.originDepartureTime||record.reverseTime||'');
    const arrival=padTime(record.time||record.arrivalTime||'');
    if(!/^[0-9]{2}:[0-9]{2}$/.test(departure)||!/^[0-9]{2}:[0-9]{2}$/.test(arrival))return '';
    const departureDay=String(record.originDepartureDay||'');
    let clock=now;
    // When tomorrow's early arrival belongs to today's late departure,
    // reinterpret tonight on the following-day arrival time axis.
    if(departureDay.includes('前日') && record._serviceIso &&
       record._serviceIso!==now.iso && toMinutes(departure)>toMinutes(arrival) &&
       now.minutes>=toMinutes(departure)) {
      clock={...now,minutes:now.minutes-1440};
    }
    const progress=estimatedJourneyProgress(departure,arrival,clock,departureDay);
    if(progress===null)return '';
    const waypoints=ferryEstimatedRoutePoints(record);
    if(!Array.isArray(waypoints)||waypoints.length<2)return '';
    const segments=waypoints.length-1;
    const last=Math.max(0,Math.min(segments,Math.floor(progress*segments+1e-8)));
    const duration=(toMinutes(arrival)-toMinutes(departure)+1440)%1440;
    if(!duration)return '';
    const checkpoint=addMinutes(departure,Math.floor(duration*last/segments));
    return `最終通過見込：${waypoints[last]} ${checkpoint}（仮）`;
  }

  function ferryDeparturePosition(record, now) {
    // Keep an outbound sailing on the departures board after its timetable
    // departure until its estimated destination arrival. Not an AIS fix.
    if(record.sailingInProgress){
      const left=Number(record.estimatedDestinationMinute)-now.minutes;
      const eta=addMinutes(record.time,portTravelMinutes(record));
      const waypoint=ferryEstimatedLastPass({
        ...record,origin:String(record.port||'出発港'),
        originDepartureTime:record.time,originDepartureDay:'',
        arrivalPort:portDestinationName(record.dest),time:eta,arrivalTime:eta
      },now);
      return [waypoint||'出航時刻経過（推定）',
        `${String(record.dest||'目的港')}へ航行中（推定）`,
        `${eta}頃到着予定${left>0?`・あと約${Math.ceil(left)}分`:''}`].join(' ｜ ');
    }
    const port=String(record.port||'出発港').trim()||'出発港';
    const departure=padTime(record.time||'');
    if(!/^\d{2}:\d{2}$/.test(departure)) return '';
    // A future departure is not evidence that a vessel is already berthed.
    // Keep the estimate only shortly before today's departure.
    if(record.isNextDayStart) return '';
    const untilDeparture=toMinutes(departure)-now.minutes;
    return untilDeparture>=0 && untilDeparture<=20 ? `${port} 停泊中（見込）` : '';
  }

  function ferryRouteGuidance(record, direction, now) {
    const via=record._gogoshimaDock
      ? '10/14〜20 ドック臨時ダイヤ・由良⇔泊 無料送迎バス'
      : portViaLabel(record);
    const position=direction==='departure'
      ? ferryDeparturePosition(record,now)
      : ferryEstimatedLastPass(record,now);
    return [via,position].filter(Boolean).join(' ｜ ') || '—';
  }

  // Verified inbound services only: JR Shikoku Bus 2026-06-01 Kochi -> Matsuyama timetable.
  // Do not derive inbound journeys from outbound departures.
  function confirmedHighwayInboundRows(iso) {
    const out=[];
    const add=(route,source,company,departs,arrives,reference)=>{
      departs.forEach((departure,i)=>{
        out.push({id:`verified-${source}-in-${i}`,board:'bus',kind:'bus',
          source,service:company[i]||'高速バス',direction:'arrival',origin:route,
          dest:'JR松山駅',time:arrives[i],originDepartureTime:departure,
          arrivalTerminal:'JR松山駅',arrivalTerminalTime:arrives[i],
          noSyntheticArrival:true,info:'公式時刻表・松山着',timetableReference:reference});
      });
    };
    // 2026-10-01: 坊っちゃんエクスプレス（高松 -> 松山）
    add('高松駅高速BT','takamatsu_official_in',
      ['伊予鉄バス','JR四国バス','四国高速バス','JR四国バス','伊予鉄バス','JR四国バス','四国高速バス','四国高速バス','伊予鉄バス','JR四国バス','四国高速バス','伊予鉄バス'],
      ['07:45','08:45','09:45','11:05','12:40','13:15','14:45','16:05','17:05','18:20','19:20','20:20'],
      ['10:35','11:35','12:35','13:55','15:05','16:05','17:35','18:55','19:30','21:10','22:10','23:10'],
      'https://www.jr-shikokubus.co.jp/businfo/bocchan_ex/matsuyama.html');
    // 2026-05-19 JR official operating schedule: Kansai -> JR Matsuyama.
    // Friday/Saturday only: first Osaka 06:30 service (△ in operator PDF).
    // Overnight 00:00 and 05:40 arrivals depart Kansai the previous day.
    const kansaiJr=[
      ['JR大阪駅','06:30','12:31','西日本JRバス','fri_sat'],
      ['JR大阪駅','08:00','14:01','西日本JRバス'],
      ['JR大阪駅','10:10','16:08','JR四国バス'],
      ['JR大阪駅','11:40','17:38','JR四国バス'],
      ['JR大阪駅','13:20','19:27','西日本JRバス'],
      ['京都駅中央口','12:50','20:08','JR四国バス'],
      ['JR大阪駅','15:20','21:20','西日本JRバス'],
      ['JR大阪駅','16:25','22:33','JR四国バス'],
      ['JR大阪駅','17:55','00:00','西日本JRバス','previous'],
      ['京都駅中央口','21:20','05:40','JR四国バス','previous']
    ];
    const serviceWeekday=new Date(iso+'T12:00:00+09:00').getDay();
    kansaiJr.forEach(([origin,depart,arrive,operator,condition],i)=>{
      if(condition==='fri_sat' && ![5,6].includes(serviceWeekday))return;
      out.push({id:'verified-jr-kansai-in-'+iso+'-'+i,
        board:'bus',kind:'bus',direction:'arrival',
        source:'jr_kansai_official_in',service:operator,
        origin,dest:'JR松山駅',time:arrive,
        originDepartureTime:depart,
        originDepartureDay:condition==='previous'?'前日':'',
        arrivalTerminal:'JR松山駅',arrivalTerminalTime:arrive,
        noSyntheticArrival:true,
        info:'松山エクスプレス／京阪神ドリーム松山・2026年5月19日減便ダイヤ',
        timetableReference:'https://www.jr-shikokubus.co.jp/news/2026/05/82d2a07ba7df0e45584aa4eaa4845505f79ebfd5.pdf'});
    });
    // Cycling Shimanami day was a full suspension; winter peak restores two arrivals.
    if(iso!=='2026-10-25'){
      const kirara=[['10:30','13:10','本四バス'],['16:40','19:25','伊予鉄バス']];
      if(winterKirara(iso))kirara.push(['08:30','11:15','中国バス'],['14:20','17:00','しまなみバス']);
      kirara.forEach(([depart,arrive,operator],i)=>{
          out.push({id:'verified-kirara-in-'+iso+'-'+i,
            board:'bus',kind:'bus',direction:'arrival',
            source:'kirara_official_in',service:operator,
            origin:'福山駅前',dest:'松山市駅',time:arrive,
            originDepartureTime:depart,arrivalTerminal:'松山市駅',
            arrivalTerminalTime:arrive,noSyntheticArrival:true,
            info:'キララエクスプレス・運行便のみ',
            timetableReference:'https://www.iyotetsu.co.jp/kousoku/hiroshima.html'});
        });
    }
    // マドンナエクスプレス（岡山 -> 松山）
    add('岡山駅西口','okayama_official_in',
      ['両備バス','下津井電鉄','JR四国バス','伊予鉄バス'],
      ['08:00','11:10','14:50','17:20'],
      ['11:37','14:37','18:17','20:47'],
      'https://www.iyotetsu.co.jp/kousoku/okayama.html');
    // 吉野川エクスプレス（徳島 -> 松山）公式時刻表
    add('徳島駅前','tokushima_official_in',
      ['JR四国バス','徳島バス','徳島バス','JR四国バス','伊予鉄バス','伊予鉄バス'],
      ['08:00','09:40','12:20','15:20','17:00','18:40'],
      ['11:28','13:08','15:48','18:48','20:28','22:08'],
      'https://www.iyotetsu.co.jp/kousoku/tokushima.html');
    // ホエールエクスプレス（高知 -> 松山）2026-04-01～
    add('高知駅バスターミナル','kochi_official_in',
      ['とさでん交通','伊予鉄バス','とさでん交通','伊予鉄バス'],
      ['07:30','11:45','15:30','19:30'],
      ['10:11','14:20','18:05','22:11'],
      'https://www.iyotetsu.co.jp/kousoku/kochi.html');
    // 神戸三宮発・ハーバーライナー：運休中の便は含めない。
    const kobe=[
      ['07:20','11:32','神姫バス',true],
      ['08:15','12:27','神姫バス',false],
      ['10:20','14:32','神姫バス',false],
      ['14:20','18:32','伊予鉄バス',true],
      ['16:20','20:32','伊予鉄バス',false],
      ['18:20','22:32','伊予鉄バス',false]
    ];
    kobe.filter(x=>!x[3]||kobeExtraRuns(iso)).forEach(([departure,arrival,operator],i)=>{
      out.push({id:`verified-kobe-in-${i}`,board:'bus',kind:'bus',
        source:'iyotetsu_kobe_official_in',service:operator,direction:'arrival',
        origin:'神戸三宮',dest:'松山市駅',time:arrival,
        originDepartureTime:departure,arrivalTerminal:'松山市駅',
        arrivalTerminalTime:arrival,noSyntheticArrival:true,
        info:'ハーバーライナー・公式時刻表',
        timetableReference:'https://www.iyotetsu.co.jp/kousoku/kobe.html'});
    });
    // 名古屋・福岡は出発日の翌朝に松山へ到着する夜行便。
    const departureIso=shiftIso(iso,-1);
    const nagoya2027=departureIso>='2027-02-01';
    const nightly=[
      ['名古屋駅（新幹線口）',nagoya2027?'nagoya_official_in_202702':'nagoya_official_in','伊予鉄バス／名鉄バス／JRバス','23:10',nagoya2027?'08:55':'09:03','JR松山駅','https://www.iyotetsu.co.jp/kousoku/nagoya.html'],
      ['西鉄天神高速BT','fukuoka_official_in','伊予鉄南予バス／瀬戸内運輸','21:10','07:25','松山市駅','https://www.iyotetsu.co.jp/kousoku/fukuoka.html']
    ];
    if(tokyoOrangeRuns(departureIso))nightly.push(
      ['バスタ新宿','iyotetsu_tokyo_official_in','伊予鉄バス／西東京バス','19:50','07:55','松山市駅','https://www.iyotetsu.co.jp/kousoku/tokyo.html']);
    nightly.forEach(([origin,source,service,departure,arrival,terminal,reference])=>{
      out.push({id:`verified-${source}-${iso}`,board:'bus',kind:'bus',
        source,service,direction:'arrival',origin,dest:terminal,
        time:arrival,originDepartureTime:departure,originDepartureDay:'前日',
        arrivalTerminal:terminal,arrivalTerminalTime:arrival,
        noSyntheticArrival:true,info:'夜行・前日出発／公式時刻表',
        timetableReference:reference});
    });
    return out;
  }
  // Official inbound medium-distance services. Never reverse a Matsuyama
  // outbound service and call it an actual inbound timetable.
  // Source: https://www.uwajima-bus.co.jp/matsuyama (2026-04-01)
  // https://www.setouchibus.co.jp/rosen/niihama.html (2025-10-01)
  // https://www.setouchibus.co.jp/rosen/omishima.html (2026-04-01)
  function confirmedRegionalInboundRows(iso) {
    const rows=[];
    const add=(source,operator,origin,terminal,dep,arr,reference)=>{
      if(!/^\d{2}:\d{2}$/.test(dep)||!/^\d{2}:\d{2}$/.test(arr))return;
      rows.push({id:'verified-'+source+'-'+iso+'-'+arr+'-'+dep,
        board:'bus',kind:'midbus',source,direction:'arrival',
        origin,dest:terminal,service:operator,time:arr,
        originDepartureTime:dep,arrivalTerminal:terminal,
        arrivalTerminalTime:arr,noSyntheticArrival:true,
        info:'事業者公式時刻表・松山到着',timetableReference:reference});
    };
    // 宇和島バスセンター -> 松山市駅前 (some services originate in 城辺).
    const uwajimaDep=['06:20','07:00','07:30','08:30','10:00','11:00','12:30','14:00','16:00','18:20'];
    const uwajimaArr=['08:14','09:09','09:39','10:24','11:54','13:09','14:24','16:09','18:09','20:14'];
    uwajimaDep.forEach((t,i)=>add('uwajima_bus_official_in','宇和島自動車',
      '宇和島','松山市駅',t,uwajimaArr[i],
      'https://www.uwajima-bus.co.jp/matsuyama'));
    // 新居浜駅 -> JR松山駅前. The two early arrivals 08:25 are alternate
    // operating-day slots at the same time; show them as one display event.
    // https://www.setouchibus.co.jp/news/2026/nenmatsu.html
    const niihamaHolidaySchedule=ferryWeekend(iso)||(iso>='2026-12-28'&&iso<='2027-01-03');
    const niihamaDep=[niihamaHolidaySchedule?'06:10':'06:00','07:30','09:00','10:30','12:30','14:00','16:00'];
    const niihamaArr=['08:25','09:45','11:15','12:45','14:45','16:15','18:15'];
    niihamaDep.forEach((t,i)=>add('setouchi_niihama_official_in',
      i===4?'伊予鉄バス':'せとうちバス','新居浜駅','JR松山駅',
      t,niihamaArr[i],'https://www.setouchibus.co.jp/rosen/niihama.html'));
    // 2026-04-01 current official through-running 特急. Some services
    // originate at 宮浦港 and run through 今治桟橋; do not mislabel origins.
    const imabariTrips=[
      ['今治桟橋','06:38','07:57'],
      ['宮浦港','06:28','08:49'],
      ['今治桟橋','08:53','10:12'],
      ['今治桟橋','12:33','13:52'],
      ['今治桟橋','14:33','15:52'],
      ['宮浦港','15:00','17:21']
    ];
    imabariTrips.forEach(([origin,dep,arr])=>add('setouchi_omishima_official_in',
      'せとうちバス',origin,'松山市駅',dep,arr,
      'https://www.setouchibus.co.jp/rosen/omishima.html'));
    // 三崎港口 -> 松山市駅: the through service departing 06:42.
    // The later 15:30 service ends at 八幡浜; do not invent a Matsuyama arrival.
    add('iyotetsu_misaki_official_in','伊予鉄南予バス','三崎港口',
      '松山市駅','06:42','09:46',
      'https://www.iyotetsu.co.jp/rosen/bus/time202604/all.pdf');
    return rows;
  }

  // Single direction rule for both the published JR timetable and
  // independently observed live-only trains. Unknown destinations do not
  // override a verified route direction.
  function railDirectionByDestination(dest) {
    const text=cleanStation(dest||'');
    const north=/岡山|高松|観音寺|丸亀|坂出|多度津|今治|新居浜|伊予西条|壬生川|伊予北条|菊間|浅海|大西|波止浜|堀江|伊予和気|三津浜/.test(text);
    const south=/宇和島|八幡浜|伊予大洲|卯之町|伊予市|伊予長浜|内子|市坪|北伊予|南伊予|伊予横田|鳥ノ木|向井原|伊予中山|伊予立川|五十崎|喜多山/.test(text);
    return north===south?'':north?'north':'south';
  }

  function getBoardRecords(board, now) {
    const displayIso = boardDisplayIso(board, now);
    const rows = recordsForDay(board, (board === 'rail' || board === 'air') ? displayIso : now.iso);
    if (board === 'rail') {
      // Images from the day's operation logs remain available before the
      // physical train is observed. They must not imply a confirmed location.
      const withIcons=Array.isArray(approachLive.ichitsubo?.matsuyamaSchedule)
        ? approachLive.ichitsubo.matsuyamaSchedule : [];
      return rows.filter(r=>!jrDecTrackWork(displayIso)||!/^宇和海(?:7|9|11|13|15|17)号$/.test(r.service)).map(base => {
          let r=base;
          const n=Number(String(r.service).match(/^しおかぜ(\d+)号$/)?.[1]);
          if(jrHolidayThrough(n,displayIso)&&n%2===0)
            r={...r,dest:'岡山',info:String(r.info||'').replace(/・いしづち\d+号/,''),jrTransfer:'高松方面は宇多津で乗換'};
          if(['2027-01-12','2027-01-13','2027-01-18','2027-01-19'].includes(displayIso) &&
            document.documentElement.classList.contains('company-pc') && /^宇和海(?:7|9|11|13|15|17)号$/.test(r.service)){
            const bus={'宇和海9号':'11:35','宇和海13号':'13:35','宇和海17号':'15:35'}[r.service];
            r={...r,dest:'八幡浜',jrTransfer:bus?`宇和島へは八幡浜${bus}発 代行バス`:'八幡浜止まり・代行なし'};
          }
          const destText = String(r.dest || '');
          // 方面は列車名ではなく行先で照合。データ側の誤設定を表示時に防止する。
          const correctedDirection = railDirectionByDestination(destText) || r.direction;
          const iconMatches=withIcons.filter(x=>{
            if(String(x.direction||'')!==correctedDirection ||
               padTime(x.departure||'')!==padTime(r.time||''))return false;
            const named=railLiveTrainLabel(x);
            if(r.kind==='limited')return named.kind==='limited' &&
              railScheduledServiceMatches(named.service,r.service);
            if(r.kind==='sightseeing'){
              // Iyo Nada Monogatari entries are classed as local in the
              // operating diagram. Only its verified train numbers/destination
              // may supply a vehicle image; do not repurpose regular locals.
              return r.service==='伊予灘ものがたり' &&
                /^(?:8091|8093|9093)D$/i.test(String(x.trainNum||'')) &&
                cleanStation(x.destination)===cleanStation(r.dest);
            }
            return r.kind==='local' && named.kind==='local';
          });
          const identicalSightseeingImages=r.kind==='sightseeing' &&
            iconMatches.length>1 && iconMatches.every(x=>
              x.vehicleImageNorth && x.vehicleImageSouth &&
              x.vehicleImageNorth===iconMatches[0].vehicleImageNorth &&
              x.vehicleImageSouth===iconMatches[0].vehicleImageSouth);
          // 8093D/9093D both represent the same Iyo-Nada picture on this
          // timetable. Share their unanimously identical vehicle graphic
          // only; do NOT infer a unique train identity or current position.
          const iconMatch=iconMatches.length===1 || identicalSightseeingImages
            ? iconMatches[0] : null;
          return { ...r, direction: correctedDirection, minutes: toMinutes(r.time), displayIso,
            // Image-only evidence: retain the existing timetable-only flag
            // unless the independent live-position matcher confirms position.
            vehicleImageNorth:String(iconMatch?.vehicleImageNorth||''),
            vehicleImageSouth:String(iconMatch?.vehicleImageSouth||''),
            vehicleImageSource:String(iconMatch?.vehicleImageSource||'')
          };
        }).filter(r => r.direction === currentRailDir())
        .sort((a, b) => rMinutes(a) - rMinutes(b));
    }
    if (board === 'air') {
      return rows.map(r => ({ ...r, minutes: toMinutes(r.time), displayIso }))
        .filter(r => r.direction === currentDirection())
        .sort((a, b) => rMinutes(a) - rMinutes(b));
    }
    if (board === 'bus') {
      const explicitArrivals = [...rows.filter(r => r.direction === 'arrival'), ...confirmedHighwayInboundRows(now.iso), ...confirmedRegionalInboundRows(now.iso)].map(r => {
        const terminal = String(r.arrivalTerminal || r.stop || '松山市駅').trim() || '松山市駅';
        const terminalTime = padTime(r.arrivalTerminalTime || r.time || '');
        return {
          ...r,
          origin: String(r.origin || r.dest || '—').trim() || '—',
          arrivalTerminal: terminal,
          arrivalTerminalTime: terminalTime || '—',
          minutes: toMinutes(terminalTime || r.time)
        };
      });
      const depSource = rows.filter(r => r.direction !== 'arrival');
      const deps = normalizeBusDepartures(depSource).map(r => ({ ...r, direction: 'departure', minutes: toMinutes(r.time) }));
      if (currentDirection() === 'departure') return deps.sort((a,b)=>rMinutes(a)-rMinutes(b));

      // 到着は「今日発の同日着」＋「前日発の翌日着」。
      // 今日の夜行便を0時台の到着便として先取り表示しない。
      const prevIso=shiftIso(now.iso,-1);
      const prevRows=recordsForDay('bus',prevIso).filter(r=>r.direction!=='arrival');
      const prevDeps=normalizeBusDepartures(prevRows).map(r=>({...r,direction:'departure',minutes:toMinutes(r.time)}));
      // Outbound timetables do not establish the opposite inbound service.
      // Show arrivals only when an actual inbound schedule record exists.
      // In particular, never manufacture high-speed-bus arrivals by adding
      // estimated travel time to a Matsuyama departure.
      return explicitArrivals.sort((a,b)=>rMinutes(a)-rMinutes(b));
    }
    if (board === 'port') {
      const deps = rows.map(r => ({ ...r, direction: 'departure', minutes: toMinutes(r.time) }));
      if (currentDirection() === 'departure') return deps.sort((a,b)=>rMinutes(a)-rMinutes(b));

      // Ferry arrival board is rolling 24-hour information.
      // Keep departures from today even when they arrive after midnight,
      // and also include previous-day overnight sailings that arrive today.
      const prevIso=shiftIso(now.iso,-1);
      const prevDeps=recordsForDay('port',prevIso).map(r=>({...r,direction:'departure',minutes:toMinutes(r.time)}));

      const sameDay=deps
        .filter(r=>!r.noSyntheticArrival)
        .map(synthPortArrival)
        .map(r=>({
          ...r,
          minutes:toMinutes(r.time)+(r._arrivalNextDay?1440:0)
        }));

      const overnight=prevDeps
        .filter(r=>!r.noSyntheticArrival)
        .map(synthPortArrival)
        .filter(r=>r._arrivalNextDay)
        .map(r=>({
          ...r,
          originDepartureDay:'前日',
          minutes:toMinutes(r.time)
        }));

      return [...overnight,...sameDay].sort((a,b)=>rMinutes(a)-rMinutes(b));
    }
    return [];
  }
  // Takahama - Gogoshima published timetable (Yura and Tomari).
  // https://gogoshima-ferry.com/timetable_faretable/
  function gogoshimaPortRecords(iso) {
    const holidayClosure=/-(?:12-31|01-0[1-3])$/.test(iso);
    // 2026-10-14–20: しとらす dry-dock; only ミソラ operates.
    // Read directly from operator's dated temporary ferry timetable:
    // https://gogoshima-ferry.com/wp-content/uploads/rinji_daiya.pdf
    const dock=iso>='2026-10-14' && iso<='2026-10-20';
    const routes=dock ? [
      {name:'由良港',ship:'フェリーミソラ',travel:13,
       outward:['06:15','07:25','08:08','08:55','09:55','10:55','11:55','13:15','14:40','16:00','17:10','18:10'],
       inward:['05:55','07:08','07:44','08:35','09:35','10:35','11:35','12:55','14:20','15:35','16:40','17:50']}
    ] : [
      {name:'由良港',ship:'フェリーミソラ',travel:13,
       outward:['06:15','07:25','08:08','08:55','09:55','10:55','11:55','13:15','14:40','16:00','17:10','18:10','19:10','20:10'],
       inward:['05:55','07:08','07:44','08:35','09:35','10:35','11:35','12:55','14:20','15:35','16:40','17:50','18:50','19:50']},
      {name:'泊港',ship:'フェリーしとらす',travel:10,
       outward:['06:45','07:17','07:52','09:25','10:25','11:25','12:25','13:55','15:25','16:40','17:40','18:40','19:40','20:25'],
       inward:['06:25','07:00','07:35','08:55','10:05','11:05','12:10','13:35','15:00','16:10','17:20','18:20','19:20','20:10']}
    ];
    const out=[];
    for(const route of routes){
      for(const [direction,times] of [['departure',route.outward],['arrival',route.inward]]){
        times.forEach((time,i)=>{
          if(holidayClosure && i===times.length-1)return;
          const landing=route.name;
          out.push({id:`gogoshima-${landing}-${direction}-${i}`,
            board:'port',kind:'ferry',source:'gogoshima_official',port:'高浜港',
            arrivalPort:direction==='arrival'?'高浜港':landing,
            service:'株式会社ごごしま',shipName:route.ship,
            dest:direction==='departure'?landing:'高浜港',
            origin:direction==='arrival'?landing:'高浜港',
            info:`${route.ship}・${landing}航路${dock?'・ドック臨時便':''}`,
            time:direction==='arrival'?addMinutes(time,route.travel):time,
            originDepartureTime:direction==='arrival'?time:undefined,
            // Operator's published approximate sailing times: Yura ~13 min,
            // Tomari ~10 min. Otherwise portTravelMinutes() defaults to 120.
            travelMinutes:route.travel,
            direction,noSyntheticArrival:true,
            estimatedArrival:true,
            calls:[[direction==='arrival'?'高浜港':landing,addMinutes(time,route.travel),'着']],
            terminalArrivalTime:addMinutes(time,route.travel),
            timetableReference:'https://gogoshima-ferry.com/timetable_faretable/',timetableChecked:'2026-10-21',
            _gogoshima:true,_gogoshimaDock:dock});
        });
      }
    }
    return out;
  }
  // Extract only published high-port calls from Nakajima services.
  // Calling times are used as high-port arrival estimates; they do not
  // independently establish a separate departure minute.
  function nakajimaTakahamaCalls(iso) {
    // Prefecture-published High-Port boarding times: East/West ferry and fast boats.
    // Use the published High-Port time, not the departure at Mitsuhama.
    const highPortDepartures=[
      ['07:40','神浦港','中島汽船高速船（西線）'],
      ['11:40','神浦港','中島汽船高速船（西線）'],
      ['15:15','神浦港','中島汽船高速船（西線）'],
      ['17:25','大浦港','中島汽船高速船（東線）'],
      ['19:25','大浦港','中島汽船高速船（東線）']
    ].map(([time,dest,service],i)=>({
      id:'nakajima-takahama-dep-'+i,board:'port',kind:'ferry',
      source:'nakajima_takahama_departure',port:'高浜港',direction:'departure',
      time,dest,service,info:'高浜港発・中島方面',
      noSyntheticArrival:true
    }));
    const highPortArrivals=recordsForDay('port',iso).flatMap(r=>{
      if(!/nakajima/.test(String(r.source||''))) return [];
      const calls=Array.isArray(r.calls)?r.calls:[];
      return calls.filter(call=>Array.isArray(call) &&
        String(call[0])==='高浜港' && /^\d{1,2}:\d{2}$/.test(String(call[1]||'')))
        .map((call,index)=>({
          ...r,id:`takahama-nakajima-${r.id||r.time}-${index}`,
          source:'nakajima_takahama_call',port:'高浜港',arrivalPort:'高浜港',
          direction:'arrival',time:padTime(call[1]),origin:r.direction==='arrival'?r.origin:'三津浜港',
          originDepartureTime:r.originDepartureTime||r.time,dest:'高浜港',noSyntheticArrival:true,
          calls:calls.slice(0,calls.indexOf(call)+1),
          info:`中島汽船・高浜港寄港（${r.dest||'中島方面'}）`,
          _nakajimaTakahama:true
        }));
    });
    const ferryDepartures=recordsForDay('port',iso).filter(r=>r.direction!=='arrival' && /nakajima/.test(r.source||''))
      .flatMap(r=>{
        const cs=Array.isArray(r.calls)?r.calls:[],i=cs.findIndex(c=>c[0]==='高浜港');
        if(i<0)return [];
        return [{...r,id:'takahama-departure-'+r.id,source:'nakajima_takahama_departure',port:'高浜港',
          time:cs[i][1],calls:cs.slice(i+1),direction:'departure',info:'中島航路・公式高浜時刻',noSyntheticArrival:true}];
      });
    return [...highPortDepartures,...ferryDepartures,...highPortArrivals];
  }
  // Actual inbound Jumbo Ferry sailings from Kobe to Takamatsu.
  // Timetable: https://ferry.co.jp/home/kobe-takamatsu/
  function jumboInboundPortRows(iso) {
    const weekend=jumboHoliday(iso);
    const runs=weekend
      ? [['01:00','05:15','直行'],['08:15','13:00','小豆島経由'],['11:20','16:05','小豆島経由']]
      : [['01:00','05:15','直行'],['08:15','13:00','小豆島経由'],['13:00','17:45','小豆島経由']];
    // The last Kobe departure of the previous day reaches Takamatsu
    // just after midnight of this arrival-board day.
    const prev=shiftIso(iso,-1);
    const prevWeekend=jumboHoliday(prev);
    runs.unshift(prevWeekend?['19:20','00:05','小豆島経由']:['19:45','00:00','直行']);
    return runs.map(([departure,arrival,via],i)=>({
      id:`jumbo-kobe-arrival-${iso}-${i}`,board:'port',kind:'ferry',
      source:'jumbo_ferry_official_arrival',service:'ジャンボフェリー',
      port:'高松東港',arrivalPort:'高松東港',direction:'arrival',
      origin:'神戸港',dest:'高松東港',time:arrival,originDepartureTime:departure,
      ...(i===0?{originDepartureDay:'前日'}:{}),
      info:via,noSyntheticArrival:true,reference:false,
      calls:[...(/小豆島/.test(via)?[['小豆島（坂手）',departure==='08:15'?'11:35':departure==='11:20'?'14:40':departure==='13:00'?'16:20':'22:40','寄港']]:[]),['高松東港',arrival,'着']],
      timetableReference:'https://ferry.co.jp/home/kobe-takamatsu/',timetableChecked:'2026-10-21'
    }));
  }
  function jumboHoliday(iso) {
    return ferryWeekend(iso)||['2026-01-02','2026-08-10','2026-08-12','2026-08-13','2026-08-14',
      '2026-12-28','2026-12-29','2026-12-30','2026-12-31'].includes(iso);
  }
  function jumboDeparturePortRows(iso) {
    const holiday=jumboHoliday(iso);
    const runs=holiday
      ? [['01:00','-','05:15'],['06:00','07:15','10:40'],['14:00','15:15','18:40'],['16:30','17:45','21:00']]
      : [['01:00','-','05:15'],['06:15','07:30','11:00'],['14:00','15:15','18:45'],['19:15','20:30','00:00']];
    return runs.map(([departure,via,arrival],i)=>({
      id:'jumbo-takamatsu-dep-'+iso+'-'+i,board:'port',kind:'ferry',source:'jumbo_ferry_reference',
      service:'ジャンボフェリー',port:'高松東港',dest:'神戸港',time:departure,direction:'departure',
      calls:[...(via==='-'?[]:[['小豆島（坂手）',via,'寄港']]),['神戸港',arrival,'着']],
      terminalArrivalTime:arrival,noSyntheticArrival:true,info:via==='-'?'直行':'小豆島（坂手）経由',
      timetableReference:'https://ferry.co.jp/home/kobe-takamatsu/',timetableChecked:'2026-10-21'
    }));
  }
  // Saga-no-seki -> Misaki, 70 minutes: official scheduled arrivals.
  // 12:00 from Saga-no-seki is EXTRA only on the announced dates.
  // The 23:00 departure reaches Misaki at 00:10 on the FOLLOWING date,
  // so today's 00:10 arrival belongs to yesterday's 23:00 departure.
  function koku94InboundPortRows(iso) {
    const extraDates=['2026-09-19','2026-09-20','2026-09-21','2026-09-22','2026-09-23',
      '2026-10-10','2026-10-12','2026-11-21','2026-11-23'];
    const extra=extraDates.includes(iso)||koku94NewYearExtra(iso);
    const stamp=x=>String(Math.floor(x/60)%24).padStart(2,'0')+':'+String(x%60).padStart(2,'0');
    const make=(id,departure,arrival,previousDay=false)=>({
      id:`koku94-in-${iso}-${id}`,board:'port',kind:'ferry',
      source:'koku94_verified_arrival',service:'国道九四フェリー',
      port:'三崎港',arrivalPort:'三崎港',direction:'arrival',
      origin:'佐賀関港',dest:'三崎港',time:arrival,
      originDepartureTime:departure,
      ...(previousDay?{originDepartureDay:'前日'}:{}),
      noSyntheticArrival:true,info:'佐賀関発の公式到着時刻'
    });
    const today=[make('previous-night','23:00','00:10',true)];
    for(let hour=7;hour<=22;hour++){
      if((hour===12&&!extra)||(koku94Dock(iso)&&[8,10,12,15,18,21].includes(hour)))continue;
      const departure=hour*60;
      today.push(make(String(hour),stamp(departure),stamp(departure+70)));
    }
    return today;
  }
  // Geiyo Kisen published Hab u -> Imabari inbound timetable,
  // 2024-04-01 revision: weekdays and weekends have different morning services.
  function geiyoInboundPortRows(iso) {
    const weekend=ferryWeekend(iso) ||
      /-(?:08-(?:1[2-6])|12-(?:29|30|31)|01-0[1-4])$/.test(iso);
    const runs=weekend
      ? [['07:45','09:05'],['12:20','13:40'],['16:00','17:15'],['18:40','19:55']]
      : [['06:22','07:38'],['12:20','13:40'],['16:00','17:15'],['18:40','19:55']];
    return runs.map(([departure,arrival],i)=>({
      id:`geiyo-habu-imabari-${iso}-${i}`,board:'port',kind:'ferry',
      source:'imabari_geiyo_official_arrival',service:'芸予汽船 高速船',
      port:'今治港',arrivalPort:'今治港',direction:'arrival',
      origin:'土生港（因島）',dest:'今治港',time:arrival,
      originDepartureTime:departure,noSyntheticArrival:true,
      info:departure==='06:22'?'岩城06:44着・06:51発に乗継（委託便は自転車・荷物不可）':'土生・生名・弓削・佐島・岩城・木浦・友浦経由',
      calls:(()=>{
        const clocks={
          '06:22':['06:27','06:32','06:37','06:44','06:51','07:03','07:18','07:38'],
          '07:45':['07:52','07:58','08:05','08:12','08:25','08:45','09:05'],
          '12:20':['12:27','12:33','12:40','12:47','13:00','13:20','13:40'],
          '16:00':['16:05','16:10','16:16','16:23','16:35','16:55','17:15'],
          '18:40':['18:45','18:50','18:56','19:03','19:15','19:35','19:55']};
        const ports=departure==='06:22'?['生名港','弓削港','佐島港','岩城港（乗継）','岩城港（乗継）','木浦港','友浦港','今治港']:
          ['生名港','弓削港','佐島港','岩城港','木浦港','友浦港','今治港'];
        return clocks[departure].map((t,j)=>[ports[j],t,j===ports.length-1?'着':'寄港']);
      })(),
      timetableReference:'https://geiyokisen.com/',timetableChecked:'2026-10-21'
    }));
  }
  function portRolling24Rows(now) {
    const dep=currentDirection()==='departure';
    const prevIso=shiftIso(now.iso,-1);
    const nextIso=shiftIso(now.iso,1);
    const dayRows=iso=>[...recordsForDay('port',iso).filter(r=>r.source!=='jumbo_ferry_reference'),...gogoshimaPortRecords(iso),...nakajimaTakahamaCalls(iso),...jumboDeparturePortRows(iso),...jumboInboundPortRows(iso),...koku94InboundPortRows(iso),...geiyoInboundPortRows(iso)];
    const today=dayRows(now.iso),tomorrow=dayRows(nextIso);
    const out=[];

    if(dep){
      // The departure board shows scheduled departures only until departure.
      // Once sailed, the service belongs to the arrival board instead.
      const appendDeparture=(r,serviceIso,offset,nextDay=false)=>{
        const departure=offset+toMinutes(r.time);
        if(!Number.isFinite(departure) ||
           departure<now.minutes || departure>now.minutes+1440)return;
        out.push({...r,direction:'departure',minutes:departure,_serviceIso:serviceIso,
          isNextDayStart:nextDay,sailingInProgress:false});
      };
      today.filter(r=>r.direction!=='arrival').forEach(r=>appendDeparture(r,now.iso,0));
      tomorrow.filter(r=>r.direction!=='arrival').forEach(r=>appendDeparture(r,nextIso,1440,true));
    }else{
      const pushArrival=(src,baseIso,baseOffset)=>{
        src.filter(r=>r.direction==='arrival').forEach(r=>{
          const m=toMinutes(r.time)+baseOffset;
          if(m>=now.minutes && m<=now.minutes+1440)out.push({...r,minutes:m,_serviceIso:baseIso});
        });
        src.filter(r=>false && r.direction!=='arrival' && !r.noSyntheticArrival && r.source!=='jumbo_ferry_reference' && r.source!=='koku94' && r.source!=='imabari_geiyo' && r.source!=='orange_niihama' && r.source!=='boyo' && r.source!=='port_highspeed' && r.source!=='port').map(synthPortArrival).forEach(r=>{
          let m=toMinutes(r.time);
          if(r._arrivalNextDay) m+=1440;
          m+=baseOffset;
          if(m>=now.minutes && m<=now.minutes+1440){
            out.push({...r,minutes:m,_serviceIso:baseIso});
          }
        });
      };

      const prev=recordsForDay('port',prevIso);
      // Previous-day sailings that cross midnight arrive on the current day.
      prev.filter(r=>false && r.direction!=='arrival' && !r.noSyntheticArrival && r.source!=='jumbo_ferry_reference' && r.source!=='koku94' && r.source!=='imabari_geiyo' && r.source!=='orange_niihama' && r.source!=='boyo' && r.source!=='port_highspeed' && r.source!=='port').map(synthPortArrival).filter(r=>r._arrivalNextDay).forEach(r=>{
        const m=toMinutes(r.time);
        if(m>=now.minutes && m<=now.minutes+1440){
          out.push({...r,originDepartureDay:'前日',minutes:m,_serviceIso:prevIso});
        }
      });

      pushArrival(today,now.iso,0);
      pushArrival(tomorrow,nextIso,1440);
    }

    const seen=new Set();
    return out
      .sort((x,y)=>rMinutes(x)-rMinutes(y))
      .filter(r=>{
        const key=`${r.id||''}|${r._serviceIso||''}|${r.direction||''}|${r.time||''}|${r.origin||''}`;
        if(seen.has(key)) return false;
        seen.add(key);
        return true;
      });
  }

  function rMinutes(r){return typeof r.minutes==='number'?r.minutes:toMinutes(r.time)}
  function finalDepartureKey(board,r) {
    if (board==='rail') return 'JR松山駅';
    if (board==='air') return '松山空港';
    if (board==='port') return String(r.port||'').trim() || '出発港不明';
    return '';
  }

  function finalDepartureRows(board, now) {
    if (board==='bus') return [];
    if (board==='air') {
      if (currentDirection()!=='departure') return [];
      const iso=boardDisplayIso('air',now);
      const ctx=dayContext(iso);
      return data.records
        .filter(r=>r.board==='air' && r.direction==='departure' && validRecord(r,iso))
        .map(r=>({...r,time:effectiveTime(r,ctx),minutes:toMinutes(effectiveTime(r,ctx))}));
    }
    if (board==='rail') {
      const iso=boardDisplayIso('rail',now);
      const ctx=dayContext(iso);
      return data.records
        .filter(r=>r.board==='rail' && validRecord(r,iso))
        .map(r=>({...r,time:effectiveTime(r,ctx),minutes:toMinutes(effectiveTime(r,ctx))}));
    }
    if (board==='port') {
      if (currentDirection()!=='departure') return [];
      return recordsForDay('port',now.iso).map(r=>({...r,minutes:toMinutes(r.time)}));
    }
    return [];
  }

  function nextRows(board, now) {
    // 00:00–04:29: do not show the following day's early JR/bus/air departures.
    // Overnight operational exceptions require their own verified-day handling.
    if (now.minutes < TRANSPORT_DAY_START_MINUTE) {
      if (board==='rail') {
        // Exception: explicitly dated EXTRA passenger trains actually running
        // between midnight and 04:29 remain visible. Do not preload 04:30+
        // regular service or an early train from the next timetable day.
        return recordsForDay('rail',now.iso)
          .filter(r=>r.kind==='extra' && r.direction===currentRailDir() &&
            toMinutes(r.time)>=now.minutes &&
            toMinutes(r.time)<TRANSPORT_DAY_START_MINUTE)
          .map(r=>({...r,minutes:toMinutes(r.time),railTimetableOnly:true,
            displayIso:now.iso}));
      }
      if(board==='bus' || board==='air')return [];
    }
    // Ferries are a rolling 24-hour board, not a calendar-day board.
    // Keep overnight sailings visible until arrival, including next-day arrivals.
    if(board==='port'){
      const list=portRolling24Rows(now);
      const finalTimes=new Map();
      const departureCounts=new Map();
      finalDepartureRows(board,now).forEach(r=>{
        const key=finalDepartureKey(board,r);
        const m=rMinutes(r);
        departureCounts.set(key,(departureCounts.get(key)||0)+1);
        if(!finalTimes.has(key)||m>finalTimes.get(key)) finalTimes.set(key,m);
      });
      return list.map(r=>{
        const key=finalDepartureKey(board,r);
        const enoughServices=(departureCounts.get(key)||0)>=2;
        const sameDayDeparture=currentDirection()==='departure' && !r.isNextDayStart && r._serviceIso===now.iso;
        const isFinal=sameDayDeparture && enoughServices && finalTimes.has(key) && finalTimes.get(key)===toMinutes(r.time);
        return {...r,isFinal};
      });
    }

    // Keep the full published JR timetable visible. Only live-confirmed
    // services may claim a train's actual position; the others say "時刻表".
    const list=board==='rail'
      ? (() => {
          const scheduled=getBoardRecords(board,now);
          const verified=liveRailPassengerRows(scheduled,now);
          const base=scheduled.map(r=>{
            const live=verified.find(x=>x.direction===r.direction &&
              padTime(x.time)===padTime(r.time) && x.kind===r.kind &&
              x.service===r.service && x.dest===r.dest);
            return live ? {...live,railPositionConfirmed:true}
              : {...r,railTimetableOnly:true};
          });
          // Display an additional, actually observed service even when the
          // monthly published timetable does not contain it. The diagram alone
          // never establishes that a train is running.
          if(!jrPositionFeedFresh() || boardDisplayIso('rail',now)!==now.iso) return base;
          const active=Array.isArray(approachLive.ichitsubo?.matsuyamaActiveTrains)
            ? approachLive.ichitsubo.matsuyamaActiveTrains : [];
          const known=new Set(verified.map(v=>String(v.liveTrainNum||'')));
          const specialNums=new Set((approachLive.ichitsubo?.matsuyamaSpecialTrains||[]).map(x=>String(x.trainNum||'')));
          const extras=[];
          const displayedRailDirection=currentRailDir();
          for(const x of active){
            const num=String(x.trainNum||'').trim(),time=padTime(x.departure||'');
            const sourceDirection=String(x.direction||'');
            const destination=cleanStation(x.destination||'');
            const destinationDirection=railDirectionByDestination(destination);
            if(!num || jrDecCancelledTrain(num,now.iso) || specialNums.has(num) || !(/^[0-9]{2}:[0-9]{2}$/.test(time)) ||
                !['north','south'].includes(sourceDirection) ||
                // Live-only extra services must NEVER leak into the opposite page.
                sourceDirection!==displayedRailDirection ||
                // A contradictory direction/destination is not reliable departure data.
                (destinationDirection && sourceDirection!==destinationDirection) ||
                !jrPositionUsable(x.position) || toMinutes(time)<now.minutes ||
                known.has(num)) continue;
            const duplicate=base.some(r=>r.direction===sourceDirection && padTime(r.time)===time &&
              ((r.kind==='limited')===(x.trainClass==='limited')));
            if(duplicate) continue; // no ambiguous extra identity on the board
            known.add(num);
            const named=railLiveTrainLabel(x);
            const limited=x.trainClass==='limited' && named.kind==='limited';
            extras.push({
              board:'rail',direction:sourceDirection,time,kind:limited?'limited':'local',
              service:limited?named.service:'当日運行列車',
              dest:destination||'行先確認中',
              info:'非公式列車運行情報・当日位置確認／列車番号 '+num,
              id:'live-extra-'+num,source:'jr_unofficial_live',
              liveTrainNum:num,livePosition:cleanStation(x.position),
              liveDelayMinutes:Number(x.delayMinutes)||0,railPositionConfirmed:true,
              vehicleImageNorth:String(x.vehicleImageNorth||''),
              vehicleImageSouth:String(x.vehicleImageSouth||''),
              vehicleImageSource:String(x.vehicleImageSource||''),
              isExtraRunning:true
            });
          }
          return [...base,...extras];

        })()
      : getBoardRecords(board,now);

    // Unified definition:
    // FINAL = the last service that DEPARTS from that place on that day.
    // Bus board intentionally has no "final bus" badge.
    // Arrival boards intentionally have no "final" badge.
    const finalTimes=new Map();
    const departureCounts=new Map();
    finalDepartureRows(board,now).forEach(r=>{
      const key=finalDepartureKey(board,r);
      const m=rMinutes(r);
      departureCounts.set(key,(departureCounts.get(key)||0)+1);
      if(!finalTimes.has(key)||m>finalTimes.get(key)) finalTimes.set(key,m);
    });

    const upcoming = list.filter(r => rMinutes(r) >= now.minutes).map(r => {
      const key=finalDepartureKey(board,r);
      const enoughServices = board!=='port' || (departureCounts.get(key)||0) >= 2;
      const isFinal=board!=='bus' && enoughServices && finalTimes.has(key) && finalTimes.get(key)===rMinutes(r);
      return {
        ...r,
        isFinal,
        isNextDayStart: false
      };
    });
    return upcoming;
  }

  function railStops(record) {
    const s = String(record.service || '');
    if (/宇和海/.test(s)) return ['伊予市','内子','八幡浜','卯之町','宇和島'];
    if (/しおかぜ|いしづち/.test(s)) return ['今治','壬生川','伊予西条','新居浜','丸亀','岡山'];
    return [record.dest];
  }
  function addClock(time, offset) {
    const base = toMinutes(padTime(time||''));
    if (!Number.isFinite(base) || !Number.isFinite(offset)) return '';
    const total = base + offset;
    const hh = Math.floor(((total % 1440) + 1440) % 1440 / 60);
    const mm = ((total % 60) + 60) % 60;
    return `${String(hh).padStart(2,'0')}:${String(mm).padStart(2,'0')}`;
  }
  function railExactTimings(record) {
    const raw=Array.isArray(approachLive.ichitsubo?.matsuyamaSchedule)
      ? approachLive.ichitsubo.matsuyamaSchedule
      : [];
    const departure=padTime(record.time||'');
    const direction=String(record.direction||'');
    const matches=raw.filter(x=>padTime(x?.departure||'')===departure && String(x?.direction||'')===direction);
    if(!matches.length) return null;

    const stops=[];
    const seen=new Set();
    matches.forEach(x=>{
      (Array.isArray(x?.stops)?x.stops:[]).forEach(s=>{
        const station=cleanStation(s?.station||'');
        const time=padTime(s?.time||'');
        const key=`${station}|${time}`;
        if(station&&time&&!seen.has(key)){seen.add(key);stops.push({station,time});}
      });
    });
    stops.sort((a,b)=>{
      let am=toMinutes(a.time), bm=toMinutes(b.time);
      if(am<toMinutes(departure)) am+=1440;
      if(bm<toMinutes(departure)) bm+=1440;
      return am-bm;
    });

    const terminals=matches.map(x=>{
      const t=x?.terminal;
      return t ? {station:cleanStation(t.station||''),time:padTime(t.time||'')} : null;
    }).filter(x=>x?.station&&x?.time);
    const terminalSeen=new Set();
    const uniqueTerminals=terminals.filter(x=>{
      const k=`${x.station}|${x.time}`;
      if(terminalSeen.has(k)) return false;
      terminalSeen.add(k);
      return true;
    });
    return {stops,terminals:uniqueTerminals};
  }
  function railTerminalArrivalText(record) {
    const exact=railExactTimings(record);
    if(!exact?.terminals?.length) return '';
    return exact.terminals.map(x=>`${x.station} ${x.time}`).join(' / ');
  }
  function railTimedStops(record) {
    const exact=railExactTimings(record);
    if(!exact?.stops?.length) return [];
    const destText=String(record.dest||'');
    // Coupled Shiokaze/Ishizuchi services can have two branches. Keep all exact
    // timed stops returned by the daily diagram; duplicates were removed above.
    return exact.stops.map(x=>`${x.station}(${x.time})`);
  }
  function busVia(record) {
    const d = String(record.dest || record.origin || '');
    if (/高松/.test(d)) return '松山インター口 → 川内インター → 高速善通寺 → 高松中央';
    if (/徳島/.test(d)) return '松山インター口 → 川内インター → 三島川之江IC → 徳島駅';
    if (/高知/.test(d)) return '松山インター口 → 川内インター → 高知 → はりまや橋';
    if (/岡山/.test(d)) return '松山インター口 → 川内インター → 瀬戸大橋 → 岡山';
    if (/大阪|神戸|京都|USJ/.test(d)) return '松山インター口 → 川内インター → 高速舞子 → 神戸三宮 → 大阪方面';
    if (/福山|新尾道/.test(d)) return '川内インター → 来島海峡BS → 瀬戸田 → 新尾道 → 福山';
    if (/東京|横浜/.test(d)) return '余戸南インター → 松山インター口 → 川内インター → 横浜 → 東京';
    if (/福岡/.test(d)) return '余戸南インター → 松山インター口 → 川内インター → 今治 → 小倉 → 博多';
    return record.info || '主要経由地の案内はありません';
  }
  // Official dated monthly ship rosters, not extrapolated patterns.
  // October: https://setonaikaikisen.co.jp/wp-content/uploads/2026/06/202610seapaseo.pdf
  // November: https://setonaikaikisen.co.jp/wp-content/uploads/2026/06/202611seapaseo.pdf
  // Vessel substitution is possible: all roster assignments are labelled 予定.
  // Timings below are lookup keys, not a substitute for the operator timetable.
  const HIROSHIMA_FERRY_SHIPS={
    '2026-10':{
      fromHiroshima:{
        times:['05:45','06:45','08:05','09:15','11:20','12:35','13:40','15:05','17:15','19:30'],
        odd: ['P','P2','S','A','P','P2','S','A','P','S'],
        even:['P2','P','A','S','P2','P','A','S','P2','A']
      },
      fromMatsuyama:{
        times:['06:20','08:25','09:40','11:00','12:10','14:15','15:30','16:35','18:00','20:10'],
        odd: ['A','P','P2','S','A','P','P2','S','A','P'],
        even:['S','P2','P','A','S','P2','P','A','S','P2']
      }
    },
    '2026-11':{
      // Read from the 2026-09-18 issue of the official NOVEMBER roster.
      // Odd and even days happen to reverse October's assignments; verified
      // against the November table independently, not inferred.
      fromHiroshima:{
        times:['05:45','06:45','08:05','09:15','11:20','12:35','13:40','15:05','17:15','19:30'],
        odd: ['P2','P','A','S','P2','P','A','S','P2','A'],
        even:['P','P2','S','A','P','P2','S','A','P','S']
      },
      fromMatsuyama:{
        times:['06:20','08:25','09:40','11:00','12:10','14:15','15:30','16:35','18:00','20:10'],
        odd: ['S','P2','P','A','S','P2','P','A','S','P2'],
        even:['A','P','P2','S','A','P','P2','S','A','P']
      }
    }
  };
  const HIROSHIMA_FERRY_SHIP_NAMES={
    P:'シーパセオ',P2:'シーパセオ2',S:'翔洋丸',A:'旭洋丸'
  };
  function hiroshimaFerryScheduledVessel(record) {
    if(!/クルーズフェリー/.test(String(record.service||'')))return '';
    // Use the service date rather than the display's current date: the port
    // board includes tomorrow's departures and arrivals in a 24-hour window.
    const iso=String(record._serviceIso||record.displayIso||japanNow().iso);
    const match=/^(\d{4}-\d{2})-(\d{2})$/.exec(iso);
    if(!match)return '';
    const roster=HIROSHIMA_FERRY_SHIPS[match[1]];
    const day=Number(match[2]);
    if(!roster || day<1 || day>31)return '';
    const inbound=record.direction==='arrival';
    if(inbound && record.source!=='port_cruise_official_in')return '';
    if(!inbound && record.source!=='port')return '';
    const series=inbound?roster.fromHiroshima:roster.fromMatsuyama;
    const departure=padTime(inbound?record.originDepartureTime:record.time);
    const slot=series.times.indexOf(departure);
    if(slot<0)return '';
    const shipCode=(day%2?series.odd:series.even)[slot];
    return HIROSHIMA_FERRY_SHIP_NAMES[shipCode]||'';
  }

  // Linear-jet coloured sailing assignment on the operator's normal timetable:
  // https://www.setonaikaikisen.co.jp/kouro/jet/
  // Inbound blue rows are services 1/3/5/7; outbound blue rows are 2/4/6/8.
  // The regular assignment is only applied to the verified October dates
  // before the announced 2026-10-31 docking timetable begins.
  function hiroshimaJetScheduledVessel(record) {
    if(record.source!=='port_highspeed' || String(record.service||'')!=='高速船')return '';
    const iso=String(record._serviceIso||record.displayIso||japanNow().iso);
    if(!/^2026-10-(?:0[1-9]|[12]\d|30)$/.test(iso))return '';
    const inbound=record.direction==='arrival';
    const times=['07:30','09:05','10:50','12:25','15:15','16:45','18:30','20:00'];
    const departure=padTime(inbound?record.originDepartureTime:record.time);
    const index=times.indexOf(departure);
    if(index<0)return '';
    const aivint=inbound ? index%2===0 : index%2===1;
    return aivint?'アイヴィント':'シーマックス';
  }

  // Hiroshima/Kure–Matsuyama is shared by two companies.
  // An individual operator must come from an explicitly identified vessel or
  // operator field; the departure clock alone cannot establish the vessel,
  // because published rosters change by day and operational substitutions occur.
  function hiroshimaPortOperator(record, type) {
    const scheduled=type==='高速船' ? hiroshimaJetScheduledVessel(record) : hiroshimaFerryScheduledVessel(record);
    const explicitlyNamed=record.confirmedShipName||record.shipName||record.vesselName||record.vessel||'';
    const vessel=String(explicitlyNamed||scheduled).trim();
    const stated=String(record.confirmedOperator||record.operatingCompany||'').trim();
    const byVessel=/^(?:シーパセオ(?:2|２)?|SEA\s*PASEO(?:\s*2)?|AIVINT|アイヴィント)$/i.test(vessel)
      ? '瀬戸内海汽船'
      : /^(?:旭洋丸|翔洋丸|シーマックス|SEA\s*MAX)$/i.test(vessel)
      ? '石崎汽船' : '';
    const byOperator=/^(?:瀬戸内海汽船|石崎汽船)$/.test(stated)?stated:'';
    if (byVessel&&byOperator&&byVessel!==byOperator)
      return {name:'運航情報不一致',type:type+'・個別船社の再確認が必要'};
    // The route companies ARE confirmed; only the particular vessel/operator
    // for this sailing may be unspecified. Show both verified joint operators,
    // without claiming either one operates this particular departure.
    if(!byVessel&&!byOperator)
      return {name:'共同運航',type:type+'・使用船未確認'};
    return {name:byVessel||byOperator,
      type:vessel?vessel+(scheduled&&!explicitlyNamed?'（予定）':''):type};
  }

  function portOperator(record) {
    const svc = String(record.service || '');
    if (record.source==='matsuyama_city_cruise') return { name:svc, type:'大型クルーズ船' };
    if (/芸予汽船/.test(svc)) return { name:'芸予汽船', type:'高速船' };
    if (/第二せきぜん/.test(svc)) return { name:'今治市営', type:'フェリー 第二せきぜん' };
    if (/とびしま/.test(svc)) return { name:'今治市営', type:'旅客船 とびしま' };
    if (/大三島ブルーライン/.test(svc)) return { name:'大三島ブルーライン', type:'フェリー' };
    if (/青島海運|あおしま/.test(svc)) return { name:'青島海運', type:'旅客船 あおしま' };
    if (/新居浜市営/.test(svc)) return { name:'新居浜市営', type:'渡海船' };
    if (/クルーズフェリー/.test(svc)) return hiroshimaPortOperator(record,'フェリー');
    if (/^高速船$/.test(svc) && record.source==='port_highspeed') return hiroshimaPortOperator(record,'高速船');
    if (/中島/.test(svc)) return { name:'中島汽船', type:/西線/.test(svc)?'フェリー 西線':'フェリー' };
    if (/防予フェリー/.test(svc)) return { name:'防予フェリー', type:'フェリー' };
    if (/国道九四フェリー/.test(svc)) return { name:'国道九四フェリー', type:'フェリー' };
    if (/宇和島運輸/.test(svc)) return { name:'宇和島運輸', type:'フェリー' };
    if (/オレンジフェリー/.test(svc)) return { name:'四国開発フェリー', type:'フェリー' };
    if (/ジャンボフェリー/.test(svc)) return { name:'ジャンボフェリー', type:'京阪神連絡・参考' };
    return { name: svc || '運航会社', type:'船便' };
  }

  function ferryMiniLogo(name) {
    const n=String(name||'').trim();

    // Keep the established company colors, but use plain readable operator names
    // instead of forcing each operator into a pseudo-logo treatment.
    if(n==='四国開発フェリー') return '<span class="ferry-mini-logo ferry-logo-orange">四国開発フェリー</span>';
    if(n==='中島汽船') return '<span class="ferry-mini-logo ferry-logo-nakajima">中島汽船</span>';
    if(n==='防予フェリー') return '<span class="ferry-mini-logo ferry-logo-boyo">防予フェリー</span>';
    if(n==='国道九四フェリー') return '<span class="ferry-mini-logo ferry-logo-94">国道九四フェリー</span>';
    if(n==='宇和島運輸') return '<span class="ferry-mini-logo ferry-logo-uwajima">宇和島運輸</span>';
    if(n==='ジャンボフェリー') return '<span class="ferry-mini-logo ferry-logo-jumbo">ジャンボフェリー</span>';
    if(n==='今治市営') return '<span class="ferry-mini-logo ferry-logo-imabari">今治市営</span>';
    if(n==='大三島ブルーライン') return '<span class="ferry-mini-logo ferry-logo-blue">大三島ブルーライン</span>';
    if(n==='芸予汽船') return '<span class="ferry-mini-logo ferry-logo-geiyo">芸予汽船</span>';
    if(n==='瀬戸内海汽船') return '<span class="ferry-mini-logo ferry-logo-setouchi">瀬戸内海汽船</span>';
    if(n==='石崎汽船') return '<span class="ferry-mini-logo ferry-logo-ishizaki">石崎汽船</span>';
    if(n==='共同運航') return '<span class="ferry-logo-pair" title="広島・呉～松山航路は2社共同運航（当便の担当船社は未特定）"><span class="ferry-mini-logo ferry-logo-setouchi">瀬戸内海汽船</span><span class="ferry-mini-logo ferry-logo-ishizaki">石崎汽船</span></span>';
    if(n==='青島海運') return '<span class="ferry-mini-logo ferry-logo-aoshima">青島海運</span>';
    if(n==='新居浜市営') return '<span class="ferry-mini-logo ferry-logo-niihama">新居浜市営</span>';
    return '';
  }

  const PORT_WARNING = '⚠ 乗り場注意：松山観光港・三津浜港・高浜港・今治港・東予港・新居浜東港・高松東港・八幡浜港・三崎港は、それぞれ乗り場が違います';
  const EHIME_PORTS = new Set(['松山観光港','三津浜港','高浜港','今治港','東予港','新居浜東港','八幡浜港','三崎港']);
  function ehimePortHtml(name) {
    const n = String(name || '');
    return n ? `<span class="route-port">${n}</span>` : '—';
  }
  function jumboPortHtml(name) {
    const n=String(name||'');
    if (/高松/.test(n)) return `<span class="kagawa-port"><span class="kagawa-badge">香川</span>${n}</span>`;
    return `<span class="route-port">${n}</span>`;
  }

  function portDestinationName(dest) {
    const d = String(dest || '').replace(/（.*?）/g, '').trim();
    const names = {
      '広島': '広島港', '呉': '呉港', '柳井': '柳井港', '大阪南港': '大阪南港',
      '別府': '別府港', '臼杵': '臼杵港', '佐賀関': '佐賀関港', '神戸': '神戸港',
      '中島・大浦': '中島（大浦）', '中島': '中島', '西中':'西中港', '岡村':'岡村港', '木江':'木江港', '青島':'青島', '大島':'大島', '神戸六甲港':'神戸六甲港'
    };
    return names[d] || d;
  }

  function portViaLabel(record) {
    const text = `${record.service || ''} ${record.dest || ''} ${record.info || ''}`;
    if (/呉経由/.test(text)) return '呉経由';
    if (/観光港経由/.test(text)) return '松山観光港経由';
    if (/小豆島|坂手/.test(text)) return '小豆島（坂手）経由・参考';
    if (/京阪神連絡/.test(text)) return '京阪神連絡・参考';
    if (/直行/.test(text)) return '直行';
    return '';
  }

  function isHiroshimaKureVia(record) {
    const svc=String(record.service||'');
    const text=`${record.dest||''} ${record.info||''}`;
    return /広島/.test(String(record.dest||'')) &&
      /呉経由/.test(text) &&
      (/クルーズフェリー/.test(svc) || /^高速船$/.test(svc));
  }

  function portKureUnifiedHtml(record, direction='departure', badges='') {
    const localPort=record.port || '松山観光港';
    const from=direction==='arrival' ? '広島港' : localPort;
    const to=direction==='arrival' ? localPort : '広島港';
    const main=`<span class="route-port">${from}</span><span class="route-arrow"> → </span><span class="route-port">${to}</span>${badges?' '+badges:''}`;
    return `<span class="port-dest-main port-kure-unified no-auto-scroll">${main}</span>`;
  }

  function portRoute(record, direction = 'departure') {
    const svc = String(record.service || '');
    const text = `${record.dest || ''} ${record.info || ''}`;
    const start = record.port || '出発港';
    let route;

    if (/クルーズフェリー/.test(svc) && /広島/.test(record.dest || '')) {
      route = /呉経由/.test(text)
        ? [start, '呉港', '広島港']
        : [start, '広島港'];
    } else if (/中島/.test(svc)) {
      const end = portDestinationName(record.dest || '中島・大浦');
      route = /観光港経由/.test(text)
        ? [start, '松山観光港', end]
        : [start, end];
    } else {
      route = [start, portDestinationName(record.dest)];
    }

    const clean = route.filter((x, i, a) => x && (i === 0 || x !== a[i - 1]));
    if (direction === 'arrival') clean.reverse();
    return clean.join(' → ');
  }

  function portRouteParts(record, direction = 'departure') {
    if(direction==='arrival' && record.origin && (record.arrivalPort||record.port)) {
      const via=/ジャンボフェリー/.test(record.service||'')&&/小豆島/.test(record.info||'')?['小豆島（坂手）']:[];
      return [record.origin,...via,record.arrivalPort||record.port];
    }
    // Explicit Takahama inbound calls already contain their actual origin.
    // Do not reverse a destination of Takahama back into "Takahama → Takahama".
    if(direction==='arrival' && record.source==='koku94_verified_arrival') return ['佐賀関港','三崎港'];
    if(direction==='arrival' && record.source==='imabari_geiyo_official_arrival') return ['土生港（因島）','今治港'];
    if(direction==='arrival' && record.source==='jumbo_ferry_official_arrival') return ['神戸港', ...(String(record.info||'').includes('小豆島')?['小豆島（坂手）']:[]), '高松東港'];
    if(direction==='arrival' && (record.source==='gogoshima_official' || record.source==='nakajima_takahama_call')) {
      const origin=String(record.origin||'').trim();
      return [origin && origin!=='高浜港' ? origin : '出発港未確認','高浜港'];
    }
    const svc = String(record.service || '');
    const text = `${record.dest || ''} ${record.info || ''}`;
    const start = record.port || '出発港';
    let route;
    if (/クルーズフェリー/.test(svc) && /広島/.test(record.dest || '')) {
      route = /呉経由/.test(text) ? [start, '呉港', '広島港'] : [start, '広島港'];
    } else if (/中島/.test(svc)) {
      const end = portDestinationName(record.dest || '中島・大浦');
      route = /観光港経由/.test(text) ? [start, '松山観光港', end] : [start, end];
    } else if (/ジャンボフェリー/.test(svc) && /小豆島|坂手/.test(text)) {
      route = [start, '小豆島（坂手）', portDestinationName(record.dest)];
    } else {
      route = [start, portDestinationName(record.dest)];
    }
    const clean = route.filter((x, i, a) => x && (i === 0 || x !== a[i - 1]));
    return direction === 'arrival' ? clean.reverse() : clean;
  }
  function portRouteHtml(record, direction = 'departure') {
    const jumbo=/ジャンボフェリー/.test(String(record.service||''));
    return portRouteParts(record, direction).map(x => jumbo ? jumboPortHtml(x) : `<span class="route-port">${x}</span>`).join('<span class="route-arrow"> → </span>');
  }

  const CRUISE_DEPARTURE_CALLS = {
    '06:20': [['呉港','08:17'],['広島港','09:02']],
    '08:25': [['呉港','10:22'],['広島港','11:07']],
    '09:40': [['呉港','11:37'],['広島港','12:22']],
    '11:00': [['広島港','13:27']],
    '12:10': [['呉港','14:07'],['広島港','14:52']],
    '14:15': [['呉港','16:12'],['広島港','16:57']],
    '15:30': [['呉港','17:27'],['広島港','18:12']],
    '16:35': [['呉港','18:32'],['広島港','19:17']],
    '18:00': [['呉港','19:57'],['広島港','20:42']],
    '20:10': [['呉港','22:07'],['広島港','22:52']]
  };
  const HIGHSPEED_DEPARTURE_CALLS = {
    '07:30': [['広島港','08:50']],
    '09:05': [['呉港','10:10'],['広島港','10:35']],
    '10:50': [['広島港','12:10']],
    '12:25': [['呉港','13:30'],['広島港','13:55']],
    '15:15': [['広島港','16:35']],
    '16:45': [['呉港','17:50'],['広島港','18:15']],
    '18:30': [['広島港','19:50']],
    '20:00': [['広島港','21:20']]
  };
  const NAKAJIMA_DEPARTURE_CALLS = {
    '06:55': [['高浜港','07:10'],['睦月港','07:40'],['野忽那港','07:57'],['大浦港','08:15']],
    '10:10': [['松山観光港','10:30'],['睦月港','10:55'],['野忽那港','11:12'],['大浦港','11:30']],
    '13:00': [['高浜港','13:15'],['大浦港','13:55']],
    '15:50': [['高浜港','16:05'],['睦月港','16:35'],['野忽那港','16:52'],['大浦港','17:10']],
    '19:05': [['松山観光港','19:30'],['睦月港','19:55'],['大浦港','20:14']],
    '19:10': [['松山観光港','19:30'],['睦月港','19:55'],['大浦港','20:14']]
  };
  function portDepartureCalls(record) {
    // An arrival time is never a departure anchor. Inbound calls must be
    // stored explicitly in their real direction by the official timetable.
    if(record.direction==='arrival')return Array.isArray(record.calls)?record.calls:[];
    if(record.source==='matsuyama_city_cruise') return []; // The next port's arrival time is not published here.
    if (Array.isArray(record.calls) && record.calls.length) return record.calls;
    if (record.arrivalTime) return [[portDestinationName(record.dest), record.arrivalTime]];
    const svc=String(record.service||'');
    if (/クルーズフェリー/.test(svc) && /広島/.test(record.dest||'')) return CRUISE_DEPARTURE_CALLS[record.time] || [];
    if (/高速船/.test(svc) && /広島/.test(record.dest||'')) return HIGHSPEED_DEPARTURE_CALLS[record.time] || [];
    if (/中島/.test(svc) && /大浦/.test(record.dest||'')) return NAKAJIMA_DEPARTURE_CALLS[record.time] || [];
    const t=addMinutes(record.time, portTravelMinutes(record));
    const next=toMinutes(t)<toMinutes(record.time);
    return [[portDestinationName(record.dest), `${next?'翌':''}${t}`]];
  }
  // A calling vessel keeps only its start and terminal in the fixed cell.
  // All intermediate calling-port arrival clocks belong to THIS sailing's
  // scrolling detail, never to the page-wide ferry ticker.
  function ferryIntermediatePorts(record) {
    const origin=record.direction==='arrival'
      ?String(record.origin||''):String(record.port||'');
    const calls=portDepartureCalls(record);
    const terminal=record.direction==='arrival'
      ?String(record.arrivalPort||record.port||record.dest||'')
      :String(calls.at(-1)?.[0]||portDestinationName(record.dest)||'');
    const normalize=p=>String(p||'').replace(/[\s（）()]/g,'').replace(/港$/,'');
    const start=normalize(origin),end=normalize(terminal),seen=new Set();
    return calls.filter(c=>{
      if(!Array.isArray(c)||!c[0])return false;
      const name=normalize(c[0]);
      if(!name||name===start||name===end||seen.has(name))return false;
      seen.add(name);return true;
    }).map(c=>String(c[0]));
  }
  function ferryHasIntermediateCalls(record) {
    if(ferryIntermediatePorts(record).length)return true;
    // Some published route descriptions identify a port call without its
    // time. Keep the badge, but do NOT invent intermediate arrival clocks.
    const text=String(record.info||'');
    if(/(?:寄港なし|寄港しない|寄港せず)/.test(text))return false;
    return /寄港|経由/.test(text) ||
      portRouteParts(record,record.direction||'departure').length>2;
  }
  function ferryCallingBadge(record) {
    return ferryHasIntermediateCalls(record)
      ?'<span class="port-calling-badge" aria-label="寄港便">寄港便</span>':'';
  }
  function ferryTerminalRouteHtml(record,direction='departure') {
    // Two fixed endpoints only. It is the scrolling per-sailing detail that
    // publishes every intermediate port and the full arrival time.
    const parts=portRouteParts(record,direction).filter(Boolean);
    const origin=parts[0]||String(record.port||record.origin||'出発港');
    const terminal=parts.at(-1)||String(record.dest||record.arrivalPort||'到着港');
    const formatter=/ジャンボフェリー/.test(String(record.service||''))
      ?jumboPortHtml:ehimePortHtml;
    return formatter(origin)+'<span class="route-arrow"> → </span>'+
      formatter(terminal);
  }

  function compactPortName(name) {
    const n=String(name||'');
    if (n==='松山観光港') return '観光港';
    return n.replace(/港$/,'');
  }
  function portTimeStackHtml(record) {
    const calls=portDepartureCalls(record);
    if (!calls.length) return `<span class="primary-time">${record.time}</span>`;
    const chunks=calls.map(([name,time],i)=>`${compactPortName(name)} ${time}${i===calls.length-1?'予定':''}`);
    let lines=[];
    if (chunks.length<=2) lines=chunks;
    else if (chunks.length===3) lines=[chunks.slice(0,2).join('・'),chunks[2]];
    else {
      const first=calls[0], last=calls[calls.length-1];
      lines=[`${compactPortName(first[0])} ${first[1]}ほか`,`${compactPortName(last[0])} ${last[1]}予定`];
    }
    return `<span class="primary-time">${record.time}</span>${lines.map(x=>`<span class="port-arrival-line">${x}</span>`).join('')}`;
  }
  function portDepartureDestinationHtml(record, badges='') {
    const route=ferryTerminalRouteHtml(record,'departure');
    const badge=ferryCallingBadge(record);
    return `<div class="port-dest-wrap"><span class="port-dest-main">${route}${badges?' '+badges:''}</span>${badge}</div>`;
  }

  function liveAlertSpan(text, cls, strong=false) {
    const fast=String(text).length>23;
    return `<span class="${cls}${strong?' strong-text':''}${fast?' fast-scroll-text':''}">${text}</span>`;
  }
  function chooseAlert(items, now) {
    if (!items.length) return null;
    return items[Math.floor(Number(now.sec)/4)%items.length];
  }
  function isFinalAuxTime(board,direction,now,time) {
    const rows=auxRows(board,direction,now);
    const last=rows[rows.length-1];
    return !!(last && padTime(last.time)===padTime(time));
  }
  function isKnownStadiumScheduledTime(time, now) {
    const t=padTime(time||'');
    if(!/^\d{2}:\d{2}$/.test(t)) return false;
    return auxRows('stadium',null,now).some(r=>padTime(r.time)===t);
  }
  function madonnaTakeover(now) {
    const live=approachLive.madonna;
    if (!approachLive.ok || !live?.ok) return null;

    // Do not trust a stale "約0分" value from the bus-location page.
    // Recalculate against the predicted/scheduled departure on every render.
    const scheduledTime=live.scheduledDeparture||'';
    // Hard guard: the bus-location page sometimes exposes another stop's time.
    // Only a departure that exists in today's official Madonna Stadium timetable
    // is allowed to trigger the large Matsuyama-shi Station alert.
    if(!isKnownStadiumScheduledTime(scheduledTime,now)) return null;
    const liveTime=live.predictedDeparture||scheduledTime;
    const clockMins=/^\d{1,2}:\d{2}$/.test(String(liveTime)) ? minutesUntil(liveTime,now.minutes) : NaN;
    const serverMins=Number(live.minutesUntilDeparture);
    const stops=Number(live.stopsAway);
    const mins=Number.isFinite(clockMins)?clockMins:serverMins;

    // A failed/old API response must never leave the takeover stuck on screen.
    const generatedAt=Date.parse(String(approachLive.madonnaGeneratedAtJst||''));
    const fresh=!Number.isFinite(generatedAt) || (Date.now()-generatedAt)<=90000;
    if (!fresh) return null;

    const active=Number.isFinite(mins)?(mins>=-1&&mins<=4):(Number.isFinite(stops)&&stops<=2);
    if (!active) return null;
    const departing=Number.isFinite(mins)&&mins<=2;
    const strong=Number.isFinite(mins)&&mins<=1;
    const text=departing?'まもなく松山市駅行きのバスが発車します。':'まもなく松山市駅行きのバスが到着します。';
    return {items:[liveAlertSpan(text,'bus-alert',strong)],className:`live-takeover bus-live${strong?' strong-live':''}${text.length>23?' fast-scroll':''}`};
  }
  function highwayLiveItems() {
    const rows=slowLive.highway?.items;
    if (!Array.isArray(rows)||!rows.length) return [];
    return rows.map(x=>`高速バスLIVE｜${x.operator} ${x.route}｜${delayBadge(x,'bus')}${x.status}`);
  }
  function busTickerItems(now) {
    const takeover=madonnaTakeover(now);
    if (takeover) return takeover.items;
    const items=highwayLiveItems();

    // Airport-bound buses belong with the city-side bus information:
    // show the next limousine / ordinary services from Matsuyama City Station
    // and JR Matsuyama Station in the BUS ticker, not as labels on the airport board.
    const airportTo=airportAccessNotes(now,'departure');
    airportTo.forEach(x=>items.push(`空港アクセス｜${x}`));

    if (!items.length) items.push('WILLER EXPRESS｜松山市駅・JR松山駅には停車しません｜松山一番町をご利用ください');
    const live=approachLive.madonna;
    if (approachLive.ok&&live?.ok&&live.predictedDeparture&&isKnownStadiumScheduledTime(live.scheduledDeparture,now)) {
      const localDiff=minutesUntil(live.predictedDeparture,now.minutes);
      const diff=Number.isFinite(localDiff)?`｜約${localDiff}分後`:'';
      items.push(`マドンナスタジアム｜51系統 松山市駅行｜発車予測 ${padTime(live.predictedDeparture)}${diff}`);
    } else {
      const stadium=nextAux('stadium',null,now);
      items.push(stadium?`マドンナスタジアム｜51系統 松山市駅行｜次便 ${stadium.time}発`:'マドンナスタジアム｜運行終了');
    }
    return items;
  }

  function panelNotes(board, rows) {
    const first = rows[0];
    if (board === 'rail' || board === 'air') return [''];
    if (board === 'bus') return busTickerItems(japanNow());
    if (!first) return board === 'port' ? [PORT_WARNING] : ['運行終了'];
    if (board === 'port') return [PORT_WARNING];
    return ['案内なし'];
  }

  function badgeHtml(kind, label) {
    if (kind === 'final') return `<span class="final-badge">${label || '最終'}</span>`;
    return `<span class="first-badge">${label || '翌日始発'}</span>`;
  }


  function delayInfo(record,kind=''){
    if(!record||typeof record!=='object')return null;
    const s=[record.liveStatus,record.status,record.delayStatus,record.liveRaw?.status].filter(x=>typeof x==='string').join(' ');
    if(/欠航|運休|休航|取消|キャンセル|遅れなし|遅延なし|遅れ情報なし|遅延情報なし/.test(s))return null;
    const numbers=kind==='air'
      ?[record.liveDelta,record.liveRaw?.deltaMinutes,record.deltaMinutes]
      :[record.liveDelayMinutes,record.delayMinutes,record.delay];
    for(const val of numbers){
      if(val===undefined||val===null||String(val)==='')continue;
      const min=Number(val);
      if(Number.isFinite(min)&&min>0&&min<=1440)return {minutes:Math.round(min)};
    }
    const m=s.match(/(?:遅れ|遅延|遅着|遅発)\s*(?:約\s*)?[+＋]?\s*(\d{1,3})分|(?:約\s*)?(\d{1,3})分\s*(?:遅れ|遅延|遅着|遅発)/);
    if(m&&Number(m[1]||m[2])>0)return {minutes:Number(m[1]||m[2])};
    return /遅れ|遅延|遅着|遅発/.test(s)?{minutes:null}:null;
  }
  function delayText(info){return info?'遅れ'+(info.minutes!=null?' '+info.minutes+'分':''):'';}
  function delayBadge(record,kind=''){
    const info=delayInfo(record,kind);
    return info?'<span class="transport-delay-badge">'+delayText(info)+'</span>':'';
  }


  function tickerHtml(items) {
    const content=items.join('<span class="ticker-sep">◆</span>');
    const plainLen=items.join(' ◆ ').replace(/<[^>]+>/g,'').length;
    const fast=items.some(x=>/fast-scroll-text/.test(String(x)))||plainLen>88;
    const dur=fast?Math.max(9,Math.min(18,Math.round(plainLen*.15))):Math.max(22,Math.min(60,Math.round(plainLen*.34)));
    return `<div class="marquee"><div class="marquee-track" style="--ticker-duration:${dur}s"><span>${content}</span><span aria-hidden="true">${content}</span></div></div>`;
  }

  // Live-feed diagram connections. Never claim a platform, guaranteed
  // connecting hold, or "same-platform change" from timetable data alone.
  function railLocalConnectionItems(record) {
    if(!record||!['limited','local'].includes(String(record.kind||'')))return [];
    const feed=approachLive.ichitsubo;
    if(!feed?.ok||!Array.isArray(feed.matsuyamaSchedule))return [];
    const fetched=Date.parse(String(approachLive.generatedAtJst||''));
    const now=japanNow();
    if(!Number.isFinite(fetched)||Date.now()-fetched>120000 ||
       Date.now()-fetched < -15000 || record.displayIso && record.displayIso!==now.iso)return [];
    const departure=padTime(record.time||'');
    const matches=feed.matsuyamaSchedule.filter(x=>
      padTime(x?.departure||'')===departure &&
      x?.direction===record.direction &&
      x?.trainClass===record.kind
    );
    const numbered=String(record.liveTrainNum||'');
    let selected=numbered
      ? matches.filter(x=>String(x.trainNum||'')===numbered)
      : [];
    if(selected.length!==1 && record.kind==='limited') {
      selected=matches.filter(x=>railScheduledServiceMatches(
        railLiveTrainLabel(x).service, record.service));
    }
    if(selected.length!==1 && matches.length===1)selected=matches;
    if(selected.length!==1)return []; // Avoid ambiguous same-minute services.
    const transfers=Array.isArray(selected[0].transfers)?selected[0].transfers:[];
    const seen=new Set();
    return transfers.filter(t=>{
      const station=cleanStation(t?.station||'');
      const arrival=padTime(t?.arrival||'');
      const departure2=padTime(t?.departure||'');
      const transferMinutes=Number(t?.minutes);
      const key=station+'|'+departure2+'|'+String(t?.trainNum||'');
      if(t?.source!=='today_diagram'||
         !station||!/^\d{2}:\d{2}$/.test(arrival)||
         !/^\d{2}:\d{2}$/.test(departure2)||
         !Number.isFinite(transferMinutes)||
         transferMinutes<4||transferMinutes>40||seen.has(key))return false;
      seen.add(key);return true;
    }).slice(0,3).map(t=>{
      const station=railSpecialText(cleanStation(t.station||''));
      const dest=railSpecialText(cleanStation(t.destination||'')||'行先確認中');
      const arrival=padTime(t.arrival);
      const departure2=padTime(t.departure);
      const waiting=t.localArrivesFirst===true &&
        /^\d{2}:\d{2}$/.test(padTime(t.scheduledLocalArrival||''))
        ? '・普通は'+padTime(t.scheduledLocalArrival)+'着予定' : '';
      // "先着" describes the diagram, not a live platform/dispatch check.
      return '乗換案内：'+station+' '+arrival+
        '着 → 普通 '+dest+'行 '+departure2+'発（乗換時間'+
        Math.round(Number(t.minutes))+'分'+waiting+'）';
    });
  }

  // Explain a diagram-confirmed encounter in passenger-facing terms.
  // The diagram proves that two trains share a station/time; it does NOT
  // prove that dispatch will hold a train or guarantee a passenger transfer.
  // Never expose raw operational IDs (e.g. 23M) or speculative "connection?"
  // messages to passengers. Counter-train destinations come from the same
  // day's actual route in the approach feed, not from timetable guesswork.
  function railLocalWaitAndMeetItems(record) {
    if(record?.kind!=='local')return [];
    const source=approachLive.ichitsubo;
    if(!source?.ok||!Array.isArray(source.matsuyamaSchedule))return [];
    const fetched=Date.parse(String(approachLive.generatedAtJst||''));
    const now=japanNow();
    if(!Number.isFinite(fetched)||Date.now()-fetched>120000 ||
       Date.now()-fetched < -15000 ||
       (record.displayIso&&record.displayIso!==now.iso))return [];
    const matching=source.matsuyamaSchedule.filter(x=>
      x?.trainClass==='local'&&x?.direction===record.direction&&
      padTime(x?.departure||'')===padTime(record.time||''));
    const liveNum=String(record.liveTrainNum||'');
    const selected=liveNum?
      matching.filter(x=>String(x.trainNum||'')===liveNum):matching;
    if(selected.length!==1)return []; // Do not guess ambiguous trains.
    const list=Array.isArray(selected[0].meets)?selected[0].meets:[];
    const seen=new Set();
    return list.filter(x=>{
      const station=cleanStation(x?.station||'');
      const mins=Number(x?.dwellMinutes);
      const key=station+'|'+padTime(x?.arrival||'')+'|'+padTime(x?.departure||'');
      if(x?.source!=='today_diagram'||!station||seen.has(key)||
         !Number.isFinite(mins)||mins<2||mins>45 ||
         !/^\d{2}:\d{2}$/.test(padTime(x.arrival||''))||
         !/^\d{2}:\d{2}$/.test(padTime(x.departure||''))||
         !['same','opposing'].includes(x.movement))return false;
      seen.add(key);return true;
    }).slice(0,3).map(x=>{
      const station=railSpecialText(cleanStation(x.station));
      const stopTime=padTime(x.arrival)+'着→'+padTime(x.departure)+'発';
      const mins=Math.round(Number(x.dwellMinutes));
      const simple=station+'駅で'+mins+'分停車（'+stopTime+'）';
      const rawNum=String(x.counterTrainNum||'').trim();
      const trainClass=String(x.counterTrainClass||'');
      const labelled=railLiveTrainLabel({trainNum:rawNum,trainClass});
      let service='';
      if(trainClass==='limited' && labelled.kind==='limited' &&
         labelled.service && labelled.service!=='特急')
        service='特急'+labelled.service;
      else if(trainClass==='local')service='普通列車';
      else if(trainClass==='freight')service='貨物列車';
      // Include "行" only for an actual destination supplied by the diagram,
      // never a guessed direction or an unknown/placeholder destination.
      const dest=cleanStation(x.counterDestination||'');
      if(!service||!dest||/^(?:不明|未確認|未取得|—|-|0+)$/.test(dest))return simple;
      const other=railSpecialText(service)+' '+railSpecialText(dest)+'行';
      const counterTime=padTime(x.counterTime||'');
      const when=/^\d{2}:\d{2}$/.test(counterTime)
        ? '（'+counterTime+'）':'';
      if(x.actualHoldConfirmed===true && x.movement==='same')
        return station+'駅で'+other+'の接続待ち｜'+simple+' '+when;
      if(x.movement==='same' && x.counterEvent==='pass')
        return station+'駅で'+other+'の通過待ち｜'+simple+' '+when;
      if(x.movement==='opposing')
        return station+'駅で'+other+'と列車交換｜'+simple+' '+when;
      // A same-direction train sharing a station does not itself establish
      // a hold for passenger connection. Give the known dwell only.
      return simple;
    });
  }

  // Regional route guidance is not a guaranteed same-day connection.
  // Never invent a transfer departure/arrival time from a route name.
  // Display actual connection times only when the same-day diagram supplies
  // an exact, unambiguous train and a timed onward connection.

  function railRegionalConnectionItems(record) {
    if(record?.kind!=='limited')return [];
    const feed=approachLive.ichitsubo;
    const fetched=Date.parse(String(approachLive.generatedAtJst||''));
    const now=japanNow();
    if(!feed?.ok||!Array.isArray(feed.matsuyamaSchedule)||
      !Number.isFinite(fetched)||Date.now()-fetched>120000||
      Date.now()-fetched < -15000 ||
      (record.displayIso&&record.displayIso!==now.iso))return [];
    const departure=padTime(record.time||'');
    const matches=feed.matsuyamaSchedule.filter(x=>
      padTime(x?.departure||'')===departure &&
      x?.direction===record.direction &&
      x?.trainClass===record.kind);
    const numbered=String(record.liveTrainNum||'');
    let selected=numbered
      ?matches.filter(x=>String(x.trainNum||'')===numbered):[];
    if(selected.length!==1){
      selected=matches.filter(x=>railScheduledServiceMatches(
        railLiveTrainLabel(x).service,record.service));
    }
    if(selected.length!==1&&matches.length===1)selected=matches;
    if(selected.length!==1)return []; // Never attach another train's transfers.

    const areas=new Set(['徳島','岡山','高知','阿波池田','予土線']);
    const entries=Array.isArray(selected[0].regionalTransfers)
      ?selected[0].regionalTransfers:[];
    const seen=new Set();
    const output=[];
    for(const t of entries){
      const area=String(t?.area||'');
      const station=cleanStation(t?.station||'');
      const arrival=padTime(t?.arrival||'');
      const onward=padTime(t?.departure||'');
      const mins=Number(t?.minutes);
      const dest=cleanStation(t?.destination||'');
      if(t?.source!=='today_diagram'||!areas.has(area)||seen.has(area)||
        !station||!/^\d{2}:\d{2}$/.test(arrival)||
        !/^\d{2}:\d{2}$/.test(onward)||
        !Number.isInteger(mins)||mins<5||mins>60||
        (toMinutes(onward)-toMinutes(arrival))!==mins)continue;
      seen.add(area);
      const isRegionalExpress=['高知','阿波池田','徳島'].includes(area);
      const service=String(t?.service||'');
      if(isRegionalExpress && (t?.trainClass!=='limited' ||
          !/^(?:南風|しまんと|うずしお)\d+号$/.test(service)))continue;
      const trainLabel=isRegionalExpress
        ?'特急 '+railSpecialText(service)
        :area==='予土線'?'予土線普通列車':'岡山方面列車';
      output.push(area+'方面：'+railSpecialText(station)+' '+arrival+
        '着 → '+onward+'発 '+trainLabel+
        (dest?' '+railSpecialText(dest)+'行':'')+
        'に乗換（接続'+mins+'分・当日ダイヤ予定）');
    }
    return output;
  }

  // Verified regular timetable candidates, 2026-11-11 through 2026-12-15.
  // JR Shikoku upbound limited-express table (2026-10 edition) and JR West
  // Okayama eastbound station timetable dated 2026-11-11 (revised Oct 3).
  // Only regular Tokyo-bound Nozomi services, with >=8 min standard transfer.
  // These are SCHEDULED connections, not live delay/hold guarantees.
  const VERIFIED_OKAYAMA_NOZOMI_2026={
    4:{matsuyama:'05:05',okayama:'07:51',shinkansen:'08:07',nozomi:82},
    6:{matsuyama:'06:13',okayama:'09:00',shinkansen:'09:20',nozomi:8},
    8:{matsuyama:'07:20',okayama:'10:00',shinkansen:'10:20',nozomi:14},
    10:{matsuyama:'08:10',okayama:'10:58',shinkansen:'11:20',nozomi:18},
    12:{matsuyama:'09:15',okayama:'12:11',shinkansen:'12:20',nozomi:22},
    14:{matsuyama:'10:21',okayama:'13:11',shinkansen:'13:20',nozomi:26},
    16:{matsuyama:'11:23',okayama:'14:11',shinkansen:'14:20',nozomi:30},
    18:{matsuyama:'12:21',okayama:'15:11',shinkansen:'15:20',nozomi:34},
    20:{matsuyama:'13:26',okayama:'16:11',shinkansen:'16:20',nozomi:38},
    22:{matsuyama:'14:23',okayama:'17:11',shinkansen:'17:20',nozomi:44},
    24:{matsuyama:'15:28',okayama:'18:11',shinkansen:'18:20',nozomi:50},
    26:{matsuyama:'16:27',okayama:'19:11',shinkansen:'19:20',nozomi:56},
    28:{matsuyama:'17:37',okayama:'20:12',shinkansen:'20:20',nozomi:62}
  };
  function railShinkansenConnectionItems(record) {
    if(record?.kind!=='limited'||record.direction!=='north')return [];
    const now=japanNow();
    if(now.iso<'2026-11-11'||now.iso>'2026-12-15'||
      (record.displayIso&&record.displayIso!==now.iso))return [];
    const m=String(record.service||'').match(/しおかぜ\s*(\d+)号/);
    if(!m)return [];
    const connection=VERIFIED_OKAYAMA_NOZOMI_2026[Number(m[1])];
    if(!connection || padTime(record.time)!==connection.matsuyama ||
      !/岡山/.test(String(record.dest||'')))return [];
    const wait=toMinutes(connection.shinkansen)-toMinutes(connection.okayama);
    if(wait<8||wait>60)return [];
    return ['新大阪方面 新幹線（定刻予定）：岡山'+connection.okayama+
      '着 → '+connection.shinkansen+'発 のぞみ'+connection.nozomi+
      '号 東京行きに接続（接続'+wait+'分・運行変更要確認）'];
  }

  // Position text for the independent six-row JR card tickers.
  // Only a train-number-specific live fix may claim a yard or a station.
  // Timetable checkpoints provide an explicitly labelled estimated interval.
  function railArrivalLocationText(x,now){
    const live=String(x.position||'').trim();
    if(live)return '現在位置 '+live;
    if(x.scheduledPreDeparture)return String(x.scheduledPreDeparture);
    const arrival=toMinutes(padTime(x.arrival||''));
    const points=(Array.isArray(x.stops)?x.stops:[])
      .filter(st=>st?.station&&Number.isFinite(toMinutes(padTime(st.time||''))))
      .map(st=>({station:cleanStation(st.station),
        minute:toMinutes(padTime(st.time))}))
      .filter(st=>Number.isFinite(arrival)&&st.minute<=arrival)
      .sort((a,b)=>a.minute-b.minute);
    const before=points.filter(st=>st.minute<=now.minutes).at(-1);
    const after=points.find(st=>st.minute>now.minutes);
    if(before&&after&&before.station!==after.station)
      return '時刻表推定 '+before.station+'～'+after.station+'間';
    if(before&&after&&before.station===after.station)
      return '時刻表推定 '+before.station+'駅停車時間帯';
    return '途中駅の位置データ照合中';
  }
  function railDepartureLocationText(record){
    if(record.railPositionConfirmed&&record.livePosition)
      return '現在位置 '+record.livePosition;
    const now=japanNow();
    const departure=toMinutes(padTime(record.time||''));
    if(Number.isFinite(departure)&&now.minutes<departure)
      return '松山駅 発車前（所在未確認）';
    return '現在位置の照合中';
  }

  function railRowDetailItems(record) {
    const items = [];
    const route=railSouthRoute(record);
    if(route) items.push('運転経路：'+route);
    items.push(railDepartureLocationText(record));
    const stops = railStops(record).filter(Boolean);
    const timedStops = railTimedStops(record).filter(Boolean);
    const terminalArrival = railTerminalArrivalText(record);
    if (record.kind === 'limited' || record.kind === 'sightseeing') {
      if (timedStops.length) items.push(`停車駅：${timedStops.join(' → ')}`);
      else if (stops.length) items.push(`停車駅：${stops.join(' → ')}`);
      if (terminalArrival) items.push(`終点着 ${terminalArrival}`);
      items.push(...railRegionalConnectionItems(record));
      items.push(...railShinkansenConnectionItems(record));
      const info = String(record.info || '');
      const coupled = info.match(/(いしづち\d+号)/);
      if (coupled) items.push(`${coupled[1]}を併結予定（当日の分離運転は未確認）`);
      const service = String(record.service || '');
      const time = padTime(record.time || '');
      if (service === 'しおかぜ30号' && time === '18:39') {
        items.push('新幹線 最終連絡：岡山で山陽新幹線に乗換');
      } else if (/岡山/.test(String(record.dest || ''))) {
        items.push('岡山で山陽新幹線に乗換');
      }
      if (record.direction==='north' && /しおかぜ/.test(service)) {
        if (coupled) items.push('高松方面：通常はいしづちに乗ったまま（乗換不要）｜分離運転日は宇多津で乗換・当日の変更は未確認');
        else items.push('高松方面：併結情報未確認・宇多津での乗換案内を確認');
      } else if (/岡山・高松/.test(String(record.dest || ''))) items.push('宇多津で岡山方面・高松方面に分割');
      if (service === '宇和海27号' && time === '19:30') {
        items.push('予土線 最終連絡：宇和島21:06着 → 予土線21:11発');
      }
      if (service === 'いしづち102号' && time === '19:32') {
        items.push('高知方面 最終連絡：多度津 → 南風27号');
        items.push('徳島方面 最終連絡：高松 → うずしお33号');
        items.push('サンライズ瀬戸 最終連絡：坂出で乗換');
      }
    } else {
      items.push('各駅停車');
      const info = String(record.info || '');
      if (/伊予長浜経由/.test(info)) items.push('愛ある伊予灘線経由');
      
      if (record.dest) items.push(`終点 ${record.dest}`);
      if (terminalArrival) items.push(`終点着 ${terminalArrival}`);
    }
    // Each of the six JR detail tickers can show connections without
    // moving the fixed service name, time, or destination columns.
    items.push(...railLocalConnectionItems(record));
    items.push(...railLocalWaitAndMeetItems(record));
    if (record.isFinal) items.push('この方面の最終列車です');
    if (record.isNextDayStart) items.push('翌日始発列車');
    return items.length ? items : ['運行案内'];
  }

  function ichitsuboDirection(x) {
    if(x.direction==='north'||x.direction==='south') return x.direction;
    return /^(松山|伊予北条)$/.test(String(x.destination||''))?'north':'south';
  }
  function ichitsuboIsFinal(x,now) {
    const dir=ichitsuboDirection(x); const rows=auxRows('ichitsubo',dir,now); const last=rows[rows.length-1];
    const scheduled=padTime(x.scheduledIchitsubo||'');
    return !!(last && scheduled && padTime(last.time)===scheduled);
  }
  function ichitsuboTakeover(now) {
    const generatedAt=Date.parse(String(approachLive.generatedAtJst||''));
    if(!jrPositionFeedFresh(45000)) return null;
    const rawList=Array.isArray(approachLive.ichitsubo?.approaching)?approachLive.ichitsubo.approaching:[];
    const list=rawList.filter(x=>{
      if(jrDecCancelledTrain(x?.trainNum,now.iso)||!jrPositionUsable(x?.position))return false;
      const mins=Number(x.minutesToIchitsubo);
      if (Number.isFinite(mins) && mins<0) return false;
      const scheduled=padTime(x.scheduledIchitsubo||'');
      const delay=Number(x.delayMinutes)||0;
      if (/^\d{2}:\d{2}$/.test(scheduled)) {
        let diff=toMinutes(scheduled)+delay-now.minutes;
        if (diff<-720) diff+=1440;
        if (diff>720) diff-=1440;
        if (diff<0) return false;
      }
      return true;
    });
    if (!list.length) return null;
    const alerts=list.map(x=>{
      const kind=String(x.kind||''); const mins=Number(x.minutesToIchitsubo); const strong=Number.isFinite(mins)&&mins<=1;
      let text=''; let mode='stop';
      const dir = ichitsuboDirection(x)==='north' ? '松山方面' : '宇和島方面';
      const serviceLogo=railApproachBadgeHtml(x);
      if (kind==='deadhead') { text=`${serviceLogo} まもなく市坪駅を${dir}へ回送列車が通過します。`; mode='pass'; }
      else if (kind==='freight') { text=`${serviceLogo} まもなく市坪駅を${dir}へ貨物列車が通過します。`; mode='pass'; }
      else if (kind==='unknown') { const num=String(x.trainNum||'').trim(); text=`${serviceLogo} ${num?'列車番号 '+num+'｜':''}市坪駅付近を走行中（運行種別は未判定）。`; mode='pass'; }
      else if (kind==='pass') { text=`${serviceLogo} まもなく市坪駅を${dir}へ列車が通過します。`; mode='pass'; }
      else {
        const finalTrain=ichitsuboIsFinal(x,now); const prefix=finalTrain?'最終列車 ':'';
        text=(Number.isFinite(mins)&&mins<=2)
          ?`${serviceLogo} まもなく市坪駅から${dir}へ${prefix}${x.destination||''}行が発車します。`
          :`${serviceLogo} まもなく市坪駅 ${dir}に${prefix}${x.destination||''}行がまいります。`;
      }
      // Delay status belongs to THIS approaching train only.  Put its red
      // flashing badge inside the same moving ticker item, never in the
      // persistent shared header or in an unrelated train's message.
      const delayed=delayInfo(x,'rail');
      if(delayed){
        const number=String(x.trainNum||'').trim().replace(/[^0-9A-Z]/gi,'').slice(0,9);
        if(number)text+='｜'+railSpecialText(number)+'レ';
        text+=' '+delayBadge(x,'rail');
      }
      return {text,mode,strong};
    });
    return {items:alerts.map(a=>liveAlertSpan(a.text,a.mode==='pass'?'rail-pass-alert':'rail-stop-alert',a.strong)),className:'live-takeover stop-live fast-scroll'};
  }
  function madonnaTopInfo(now) {
    const live=approachLive.madonna;
    const generatedAt=Date.parse(String(approachLive.madonnaGeneratedAtJst||''));
    const fresh=!Number.isFinite(generatedAt) || (Date.now()-generatedAt)<=90000;

    if(approachLive.ok && live?.ok && fresh && isKnownStadiumScheduledTime(live.scheduledDeparture,now)) {
      const t=padTime(live.predictedDeparture||live.scheduledDeparture);
      if(t){
        const diff=minutesUntil(t,now.minutes);
        if(Number.isFinite(diff) && diff>=0){
          return `マドンナスタジアム｜51系統 松山市駅行｜${t}発${diff<=59?`｜あと${diff}分`:''}`;
        }
      }
    }

    const next=nextAux('stadium',null,now);
    return next
      ? `マドンナスタジアム｜51系統 松山市駅行｜次便 ${next.time}発`
      : '';
  }

  let officialJR=null;
  async function loadOfficialJR(){
    try{
      const response=await fetch('../../data/jr_operation.json?t='+Date.now(),{cache:'no-store'});
      if(!response.ok)throw Error(response.status);
      const d=await response.json();
      if(Array.isArray(d.items))officialJR=d;
    }catch(e){console.warn('JR official operation fetch failed',e)}
  }
  // The city station ticker is local; the Matsuyama board retains the full Yosan notices.
  function affectsIchitsuboNotice(message){
    const t=String(message||'').normalize('NFKC').replace(/\s+/g,'');
    if(/市坪/.test(t))return true;
    const south='(?:北伊予|南伊予|伊予横田|鳥ノ木|伊予市|向井原|伊予大洲|内子|伊予長浜|八幡浜|卯之町|宇和島)';
    const sep='(?:[~〜～–—―\\-]|から|と)';
    if(new RegExp('松山(?:駅)?'+sep+south+'|'+south+'(?:駅)?'+sep+'松山').test(t))return true;
    if(/松山(?:駅)?(?:以南|南方)|予讃線全線/.test(t))return true;
    if(/松山(?:方面|駅発|駅行き|駅行)|伊予市方面|宇和島方面/.test(t)&&/普通列車|各駅停車/.test(t)&&/松山|北伊予|南伊予|伊予市/.test(t)&&!/高松|宇多津|坂出|今治|伊予西条/.test(t))return true;
    return false;
  }
  function officialJRItems(scope='rail'){
    if(!officialJR)return [];
    const today=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Tokyo'}).format(new Date());
    const stamp=Date.parse(officialJR.checked_at||'');
    const stale=!Number.isFinite(stamp)||Date.now()-stamp>20*60000||officialJR.status==='error';
    const todayItems=(officialJR.items||[]).filter(x=>x.date===today);
    const items=todayItems.filter(x=>!(jrDecTrackWork(today) &&
      /工事/.test(String(x.message||'')) && /内子/.test(String(x.message||'')) &&
      /松山|八幡浜/.test(String(x.message||''))));
    // A missing or stale feed is not a service disruption; do not occupy the approach ticker.
    if(!items.length)return [];
    return items.filter(x=>scope!=='ichitsubo'||affectsIchitsuboNotice(x.message)).map(x=>(stale?'【JR運行情報・前回確認】':'【JR運行情報】')+x.message+'（'+x.time+'発表）');
  }

  function renderTopLiveAlert(now) {
    const el=$('top-live-alert');
    if(!el)return;
    if(workplaceTestClock.hasOverride()){
      el.className='hero-alert top-live-alert';
      el.replaceChildren();
      el.dataset.alertClass='';el.dataset.alertHtml='';
      return;
    }

    let cls='hero-alert top-live-alert';
    let html='';
    const city=ichitsuboTakeover(now);
    const bus=madonnaTakeover(now);

    // Return to the original behavior: the top marquee only runs for live approach
    // / imminent-departure alerts. Routine next-service information stays out.
    const official=document.documentElement.classList.contains('company-pc')?officialJRItems('ichitsubo'):[];
    if(official.length){
      cls='hero-alert top-live-alert active stop-live fast-scroll';
      html=tickerHtml(official);
    }else if(city){
      cls='hero-alert top-live-alert active stop-live fast-scroll';
      html=tickerHtml(city.items);
    } else if(bus){
      cls='hero-alert top-live-alert active bus-live fast-scroll';
      html=tickerHtml(bus.items);
    } else if(jrDecIchitsuboConnections(now).length){
      cls='hero-alert top-live-alert active bus-live fast-scroll';
      html=tickerHtml(jrDecIchitsuboConnections(now));
    }

    if(el.dataset.alertClass===cls && el.dataset.alertHtml===html) return;
    el.className=cls;
    el.innerHTML=html;
    el.dataset.alertClass=cls;
    el.dataset.alertHtml=html;
  }

  function railReachText(r) {
    return [
      String(r.dest||''),
      String(r.info||''),
      String(r.connectsTo||''),
      String(r.connection||'')
    ].join(' ');
  }

  function railSpecialFinals(now) {
    const displayIso=boardDisplayIso('rail',now);
    const ctx=dayContext(displayIso);
    const rows=data.records
      .filter(r=>r.board==='rail' && validRecord(r,displayIso))
      .map(r=>({...r,time:effectiveTime(r,ctx),minutes:toMinutes(effectiveTime(r,ctx))}))
      .sort((a,b)=>a.minutes-b.minutes);

    // "Reach" can be direct or a same-day connection recorded in connectsTo/connection.
    const northFinal=rows.filter(r=>r.direction==='north').at(-1)||null;
    const southFinal=rows.filter(r=>r.direction==='south').at(-1)||null;

    // Last Matsuyama departure that can still reach Imabari (directly or beyond).
    const imabariFinal=rows.filter(r=>{
      if(r.direction!=='north') return false;
      return /今治|伊予西条|新居浜|観音寺|高松|岡山/.test(railReachText(r));
    }).at(-1)||null;

    const outside=rows.filter(r=>{
      if(r.direction!=='north') return false;
      return /観音寺|高松|岡山/.test(railReachText(r));
    }).at(-1)||null;

    const southwest=rows.filter(r=>{
      if(r.direction!=='south') return false;
      return /八幡浜|宇和島/.test(railReachText(r));
    }).at(-1)||null;

    // Five "last connection" notices for the October 2026 timetable.
    // These are the last Matsuyama departures that still make the listed same-day connection.
    const findService=(time,re)=>rows.find(r=>padTime(r.time)===time && re.test(String(r.service||'')))||null;
    const yodo=findService('19:30',/宇和海27号/);
    const kochi=findService('19:32',/いしづち102号/);
    const tokushima=kochi;
    const shinkansen=findService('18:39',/しおかぜ30号/);
    const sunrise=findService('19:32',/いしづち102号/);

    return {northFinal,southFinal,imabariFinal,outside,southwest,yodo,kochi,tokushima,shinkansen,sunrise};
  }

  function sameRailService(a,b) {
    return !!a && !!b
      && String(a.direction||'')===String(b.direction||'')
      && padTime(a.time)===padTime(b.time)
      && String(a.service||'')===String(b.service||'')
      && String(a.dest||'')===String(b.dest||'');
  }

  function railSpecialFinalBadge(r,now) {
    const s=railSpecialFinals(now);
    const badges=[];
    if(sameRailService(r,s.imabariFinal)) badges.push(badgeHtml('final','今治方面 最終'));
    if(sameRailService(r,s.northFinal)) badges.push(badgeHtml('final','最終'));
    if(sameRailService(r,s.outside)) badges.push(badgeHtml('final','県外最終'));
    if(sameRailService(r,s.southwest)) badges.push(badgeHtml('final','宇和島方面 最終'));
    if(sameRailService(r,s.southFinal)) badges.push(badgeHtml('final','最終'));
    return badges.join('');
  }

  function railVisiblePassengerRows(now) {
    const passenger=nextRows('rail',now).map(r=>({
      type:'passenger',
      sort:(()=>{
        const t=padTime(r.time||'');
        let d=toMinutes(t)-now.minutes;
        if(d < -720) d += 1440;
        return now.minutes+d;
      })(),
      row:r
    }));
    const deadheads=matsuyamaDeadheadArrivals(now).map(x=>({
      type:'deadhead',
      sort:(()=>{
        let d=toMinutes(x.arrival)-now.minutes;
        if(d < -720) d += 1440;
        return now.minutes+d;
      })()
    }));
    const freights=matsuyamaFreightPasses(now).map(x=>({
      type:'freight',
      sort:(()=>{
        let d=toMinutes(x.passTime)-now.minutes;
        if(d < -720) d += 1440;
        return now.minutes+d;
      })()
    }));
    return [...passenger,...deadheads,...freights]
      .sort((a,b)=>a.sort-b.sort)
      .slice(0,3)
      .filter(x=>x.type==='passenger')
      .map(x=>x.row);
  }

  function railTickerServiceHtml(kind,service='',info='') {
    return `<span class="rail-ticker-service">${railServiceBadgeHtml(kind,service,info)}</span>`;
  }

  function railApproachBadgeHtml(x) {
    const kind=String(x?.kind||'');
    if(kind==='deadhead') return railTickerServiceHtml('deadhead');
    if(kind==='freight') return railTickerServiceHtml('freight');
    if(kind==='unknown') return railVehicleIconHtml(x);
    if(kind==='stop' || kind==='pass'){
      const info=railLiveTrainLabel(x);
      if(info.kind==='limited') return railTickerServiceHtml('limited',info.service);
      if(kind==='stop') return railTickerServiceHtml('local');
      return '<span class="rail-ticker-service"><span class="rail-kind-badge rail-kind-pass">通過</span></span>';
    }
    return '';
  }

  function railSpecialFinalTickerItems(now) {
    const s=railSpecialFinals(now);
    const visible=railVisiblePassengerRows(now);
    const isVisible=(r)=>visible.some(v=>sameRailService(v,r));
    const out=[];
    const label=(r)=>{
      const kind=r.kind==='local'?'local':r.kind==='sightseeing'?'tourist':'limited';
      const service=kind==='local'?'':String(r.service||'');
      return `${railTickerServiceHtml(kind,service,r.info)} <span class="rail-ticker-dest">${r.dest}行</span>`;
    };

    if(s.imabariFinal && isVisible(s.imabariFinal)){
      out.push(`<span class="rail-special-final fast-scroll-text rail-direction-final">🚆 今治方面 最終｜松山 ${s.imabariFinal.time}発｜${label(s.imabariFinal)}</span>`);
    }
    if(s.northFinal && isVisible(s.northFinal)){
      out.push(`<span class="rail-special-final fast-scroll-text rail-direction-final">🚆 最終｜松山 ${s.northFinal.time}発｜${label(s.northFinal)}</span>`);
    }
    if(s.southwest && isVisible(s.southwest)){
      out.push(`<span class="rail-special-final fast-scroll-text rail-southwest-final">🚆 宇和島方面 最終｜松山 ${s.southwest.time}発｜${label(s.southwest)}</span>`);
    }
    if(s.southFinal && isVisible(s.southFinal)){
      out.push(`<span class="rail-special-final fast-scroll-text rail-direction-final">🚆 最終｜松山 ${s.southFinal.time}発｜${label(s.southFinal)}</span>`);
    }

    if(s.outside && isVisible(s.outside)){
      out.push(`<span class="rail-special-final fast-scroll-text rail-outside-final">⚠ 県外へ行ける最終｜松山 ${s.outside.time}発｜${label(s.outside)}</span>`);
    }
    // "最終連絡" is reserved for exactly these five notices.
    if(s.yodo && isVisible(s.yodo)){
      out.push(`<span class="rail-special-final fast-scroll-text rail-southwest-final">🚆 予土線 最終連絡｜松山 ${s.yodo.time}発｜${label(s.yodo)} → 宇和島21:06着 → 予土線21:11発</span>`);
    }
    if(s.kochi && isVisible(s.kochi)){
      out.push(`<span class="rail-special-final fast-scroll-text rail-outside-final">🚆 高知方面 最終連絡｜松山 ${s.kochi.time}発｜${label(s.kochi)} → 多度津 → 南風27号</span>`);
    }
    if(s.tokushima && isVisible(s.tokushima)){
      out.push(`<span class="rail-special-final fast-scroll-text rail-outside-final">🚆 徳島方面 最終連絡｜松山 ${s.tokushima.time}発｜${label(s.tokushima)} → 高松 → うずしお33号</span>`);
    }
    if(s.shinkansen && isVisible(s.shinkansen)){
      out.push(`<span class="rail-special-final fast-scroll-text rail-shinkansen-final">🚄 新幹線 最終連絡｜松山 ${s.shinkansen.time}発｜${label(s.shinkansen)} → 岡山で新幹線</span>`);
    }
    if(s.sunrise && isVisible(s.sunrise)){
      out.push(`<span class="rail-special-final fast-scroll-text rail-sunrise-final">🌅 サンライズ瀬戸 最終連絡｜松山 ${s.sunrise.time}発｜${label(s.sunrise)} → 坂出でサンライズ瀬戸</span>`);
    }
    return out;
  }

  function railKnownPositionTickerItems(now) {
    const generatedAt=Date.parse(String(approachLive.generatedAtJst||''));
    if(!jrPositionFeedFresh()) return [];

    const side=currentRailDir();
    const seen=new Set();
    const out=[];
    const push=(x, kindOverride='')=>{
      if(jrDecCancelledTrain(x?.trainNum,now.iso))return;
      const position=cleanStation(x?.position||'');
      if(!jrPositionUsable(position)) return;
      const isMatsuyamaFreight=kindOverride==='freight' && /^(3072|3073)$/.test(String(x?.trainNum||''));
      const dir=ichitsuboDirection(x);
      if(dir!==side) return;

      const key=`${String(x?.trainNum||'')}|${position}|${dir}`;
      if(seen.has(key)) return;
      seen.add(key);

      const kind=kindOverride||String(x?.kind||'');
      const badge=railApproachBadgeHtml({...x,kind});
      const dest=cleanStation(x?.destination||'');
      const delay=Number(x?.delayMinutes)||0;
      const delayText=delay>0?'｜'+delayBadge({delayMinutes:delay},'rail'):'';
      const destText=dest?`｜${dest}行`:'';
      out.push(`<span class="rail-position-live">📍 現在位置 ${position}｜${badge}${destText}${delayText}</span>`);
    };

    for(const x of matsuyamaObservedSpecialRows(now)){
      const badge=railServiceBadgeHtml(x.kind);
      const destination=x.destination?'｜'+railSpecialText(x.destination)+'方面':'';
      const vehicle=x.vehicleSeries?'｜車両形式 '+railSpecialText(x.vehicleSeries)+'（非公式で確認）':'';
      const event=x.stationConfirmed?'｜松山駅 当日ダイヤ照合':'｜松山駅発着未確認';
      out.push('<span class="rail-position-live">📍'+badge+' '+railSpecialText(x.trainNum)+
        '｜現在位置 '+railSpecialText(x.position)+vehicle+destination+event+'</span>');
    }

    const approaching=Array.isArray(approachLive.ichitsubo?.approaching)
      ? approachLive.ichitsubo.approaching
      : [];
    approaching.forEach(x=>push(x));

    const deadheads=Array.isArray(approachLive.ichitsubo?.matsuyamaDeadheads)
      ? approachLive.ichitsubo.matsuyamaDeadheads
      : [];
    deadheads.forEach(x=>push({...x,kind:'deadhead'},'deadhead'));

    const freights=Array.isArray(approachLive.ichitsubo?.matsuyamaFreights)
      ? approachLive.ichitsubo.matsuyamaFreights
      : [];
    freights.forEach(x=>push({...x,kind:'freight'},'freight'));

    return out;
  }

  function railTickerItems(now) {
    // The lower JR ticker is position-based only; no static "next train".
    const positions=railKnownPositionTickerItems(now);
    const specials=railSpecialFinalTickerItems(now);
    const takeover=ichitsuboTakeover(now);
    if(takeover)return [...takeover.items,...positions,...specials];
    const items=[];
    const deadhead=matsuyamaDeadheadArrivals(now)[0];
    if(deadhead){
      items.push(`JR松山駅｜${railTickerServiceHtml('deadhead')} ${deadhead.arrival} 到着予定｜現在位置 ${deadhead.position}`);
    }
    const freight=matsuyamaFreightPasses(now)[0];
    if(freight){
      items.push(freight.timetableOnly
        ? `JR松山駅｜${railTickerServiceHtml('freight')} ${freight.trainNum}レ｜${freight.passTime||'時刻未確認'} 通過予定（当日ダイヤ・運行未確認）${freight.scheduledIchitsubo?'｜市坪 '+freight.scheduledIchitsubo+' 通過予定':''}`
        : `JR松山駅｜${railTickerServiceHtml('freight')} ${freight.trainNum}レ ${freight.passTime||'時刻確認中'} 通過予定｜現在位置 ${freight.position}`);

    }
    const verified=[...positions,...items,...specials];
    return verified.length?verified:['JR列車位置情報を確認中'];
  }

  function airportBusTakeover(now) {
    const weekend=airportOrdinaryHoliday(now.iso);
    const schedule=airportLimoSchedule(now.iso);
    const limoTimes=schedule.verified?schedule.from:[];
    const ordinary=weekend?ORDINARY_WEEKEND_AIRPORT_TO_CITY:ORDINARY_WEEKDAY_AIRPORT_TO_CITY;
    const alerts=[];
    limoTimes.forEach((t,i)=>{
      const d=toMinutes(t)-now.minutes; if(d>=-1&&d<=4){
        const final=i===limoTimes.length-1; const action=d<=2?'発車します':'まもなく乗車できます';
        alerts.push({time:t,text:final?`まもなく道後温泉方面行きのバスが${action}。`:`まもなく道後温泉方面行きのバスが${action}。`,diff:d});
      }
    });
    ordinary.forEach((pair,i)=>{
      const d=toMinutes(pair[0])-now.minutes; if(d>=-1&&d<=4){
        const final=i===ordinary.length-1; const action=d<=2?'発車します':'まもなく乗車できます';
        alerts.push({time:pair[0],text:final?`まもなく松山市駅行きのバスが${action}。`:`まもなく松山市駅行きのバスが${action}。`,diff:d});
      }
    });
    if(!alerts.length)return null; alerts.sort((a,b)=>a.diff-b.diff);
    const pick=chooseAlert(alerts,now); const strong=pick.diff<=1;
    return {items:[liveAlertSpan(pick.text,'airport-bus-alert',strong)],className:`live-takeover airbus-live${strong?' strong-live':''}${pick.text.length>23?' fast-scroll':''}`};
  }
  function airportAccessTickerItems(now) {
    // Airport lower ticker: delay notices only for the direction currently shown.
    // Once that side has no more active flights, clear the ticker completely.
    const airport=slowLive.airport;
    if(!airportDataFresh()||airportLiveHasPreviousDayStatuses(now)) return [''];

    const dep=currentDirection()==='departure';
    const activeRows=liveFlightRows(now) || nextRows('air',now);
    if(!Array.isArray(activeRows) || !activeRows.length) return [''];

    const items=[];
    const addDelayed=(rows,direction)=>{
      if(!Array.isArray(rows)) return;
      rows.forEach(x=>{
        if(direction==='departure' && airportDepartureCompleted(x,now))return;
        if(direction==='arrival' && delayedArrivalNoticeExpired(x,now))return;
        if(direction==='arrival' && completedTurnaroundDeparted(x,airport.departures,now))return;
        const delta=Number(x?.deltaMinutes);
        const status=String(x?.status||'');
        if(!(Number.isFinite(delta) && delta>0) && !/遅延|遅れ/.test(status)) return;

        const scheduled=padTime(x?.scheduled||'');
        const changed=padTime(x?.changed||x?.scheduled||'');
        if(!scheduled || !changed) return;

        const nums=Array.isArray(x?.numbers)?x.numbers.map(String).filter(Boolean):[];
        const flight=nums.length?nums.join(' / '):'便名不明';
        const matchedAirline=nums.map(n=>{
          const row=data.records.find(r=>r.board==='air' && String(parseAirService(r.service).number)===String(n));
          return row?parseAirService(row.service).airline:'';
        }).find(Boolean)||'';
        const miniLogo=airlineMiniLogo(matchedAirline);
        const airlineLabel=miniLogo ? `${miniLogo} ` : (matchedAirline ? `${matchedAirline} ` : '');
        const place=String(x?.place||'').trim();
        const late=Number.isFinite(delta)&&delta>0
          ? `+${delta}分`
          : (status.match(/(?:遅延|遅れ)[^0-9]*([0-9]+)分/)?.[1] ? `+${status.match(/(?:遅延|遅れ)[^0-9]*([0-9]+)分/)?.[1]}分` : '遅延');
        const dirLabel=direction==='departure'?'出発':'到着';
        const route=place ? `｜${place}${direction==='departure'?'行':'発'}` : '';
        items.push(`✈ 遅延｜${dirLabel} ${airlineLabel}${flight}${route}｜定刻 ${scheduled} → ${changed}（${late}）`);
      });
    };

    if(dep) addDelayed(airport.departures,'departure');
    else addDelayed(airport.arrivals,'arrival');
    return items.length?items:[''];
  }


  // Official disruption text may occur in either the remarks or change field.
  function airportAdverseStatus(item) {
    const fields=[item?.status,item?.changeText,item?.originDepartureStatus].map(v=>String(v||'').trim());
    const cancel=/欠航|運休|取消|キャンセル/;
    const returned=/引き返|引返|出発地(?:に|へ)戻|出発空港(?:に|へ)戻|目的地変更|他空港(?:に|へ)?(?:着陸|変更)|ダイバート/;
    const weather=/天候調査|天候確認|天候不良|悪天候|条件付(?:き)?(?:運航|運行)|視界不良|霧のため|強風のため|雪のため/;
    for(const [type,pattern] of [['cancel',cancel],['cancel',returned],['delay',weather]]){
      const matched=fields.find(v=>pattern.test(v));
      if(matched)return {type,detail:matched,terminal:type==='cancel'};
    }
    return null;
  }
  function airportDisruptionItems(now, direction) {
    const airport=slowLive.airport;
    if(!airportDataFresh()) return [{type:'loading',text:'運航情報を確認できません｜時刻表を表示中',officialLink:true}];
    if(airportLiveHasPreviousDayStatuses(now))
      return [{type:'loading',text:'公式サイトの当日運航情報切替待ち｜時刻表を表示中'}];

    const arrival=direction==='arrival';
    const activeRows=liveFlightRows(now) || nextRows('air',now);
    const rows=arrival
      ? (Array.isArray(airport.arrivals)?airport.arrivals:[])
      : (Array.isArray(airport.departures)?airport.departures:[]);
    const items=[];
    rows.forEach(x=>{
      const adverse=airportAdverseStatus(x);
      if(!adverse?.terminal){
        if(!arrival && airportDepartureCompleted(x,now))return;
        if(arrival && adverse && /到着済み|ただいま到着|着陸済み|到着完了/.test(String(x?.status||'')))return;
        if(arrival && !adverse && delayedArrivalNoticeExpired(x,now))return;
        if(arrival && !adverse && completedTurnaroundDeparted(x,airport.departures,now))return;
      }
      const status=String(x?.status||'').trim();
      const delta=Number(x?.deltaMinutes);
      const isDelay=(Number.isFinite(delta)&&delta>0)||/遅延|遅れ/.test(status);
      const isArrivalChange=arrival && /変更|到着予定/.test(status);
      if(!adverse&&!isDelay&&!isArrivalChange) return;

      const nums=Array.isArray(x?.numbers)?x.numbers.map(String).filter(Boolean):[];
      const flight=nums[0]||'便名不明';
      const staticRow=data.records.find(r=>r.board==='air' && String(parseAirService(r.service).number)===flight);
      const airline=staticRow?parseAirService(staticRow.service).airline:'';
      const carrier=airline?airline.replace('エアラインズ',''):'';
      const place=String(x?.place||'').replace(/[（(].*?[）)]/g,'').trim();
      let detail=adverse?.detail||status;
      if(!adverse && isDelay && Number.isFinite(delta)&&delta>0 && !/[0-9]+分/.test(detail)) detail=`遅れ +${delta}分`;
      if(!detail) detail=arrival?'到着遅延':'遅延';
      detail=detail.replace(/[<>&"'\x60]/g,'');
      items.push({
        type:adverse?.type||'delay',
        text:`${carrier?carrier+' ':''}${flight}${place?' '+place:''}　${detail}`
      });
    });
    // Scroll every disruption, even if all remaining flights are cancelled.
    if(items.length)return items;
    if(!Array.isArray(activeRows) || !activeRows.length){
      if(arrival && airportArrivalBoardState(now)!=='complete')
        return [{type:'loading',text:'公式到着情報を確認中（終了未確定）'}];
      return [{type:'ended',text:arrival?'本日の到着便は終了しました':'本日の出発便は終了しました'}];
    }
    return [{type:'ok',text:arrival?'現在、到着便の運航異常情報なし':'現在、出発便の運航異常情報なし'}];
  }

  function airportNextTimes(now) {
    const weekend=airportOrdinaryHoliday(now.iso);
    const schedule=airportLimoSchedule(now.iso);
    const limo=schedule.verified?schedule.from.filter(t=>toMinutes(t)>=now.minutes).slice(0,2):[];
    const ordinaryList=weekend?ORDINARY_WEEKEND_AIRPORT_TO_CITY:ORDINARY_WEEKDAY_AIRPORT_TO_CITY;
    const ordinary=ordinaryList.filter(([t])=>toMinutes(t)>=now.minutes).slice(0,2);
    return {
      limo,
      limoVerified:schedule.verified,
      ordinary,
      ordinaryStops:'南吉田口 → 富久口 → 空港通り → JR松山駅前 → 愛媛新聞社前 → 松山市駅'
    };
  }

  // Cautious bottom-line news. The existing first ticker includes special
  // liveries while the second line keeps airport bus schedules unchanged.
  function airportSpecialLiveryBottomItems(now){
    const active=liveFlightRows(now) || nextRows('air',now);
    const seen=new Set(), output=[];
    // Forecasts for TOMORROW and beyond must appear BEFORE arrival day.
    // Only records with an exact registration + dated published flight qualify.
    const upcoming=currentSpecialAircraftForecast(now)
      .filter(e=>e.direction==='arrival')
      .filter(e=>{
        const time=/^\d{2}:\d{2}$/.test(String(e.arrivalScheduled||''))?e.arrivalScheduled:'23:59';
        const at=Date.parse(e.date+'T'+time+':00+09:00');
        return Number.isFinite(at)&&at>=effectiveClockMs()-15*60000;
      })
      .sort((a,b)=>(a.date+a.arrivalScheduled).localeCompare(b.date+b.arrivalScheduled));
    for(const e of upcoming){
      const key=e.date+'|'+e.direction+'|'+e.airline+'|'+e.flightNumber;
      seen.add(key);
      output.push('特別塗装機情報｜'+e.date.slice(5).replace('-','/')+
        '｜'+e.airline+' '+e.flightNumber+'便 '+(e.arrivalScheduled||'時刻未確認')+' 松山着予定｜'+
        SPECIAL_AIRCRAFT_LIVERIES[e.registration]+'（'+e.registration+
        '）｜'+(e.evidence==='registration_flight_operations_prediction'?'登録番号付き運用予測・未確定':'非公式な機材予定・変更あり'));
    }
    for(const r of (Array.isArray(active)?active:[])){
      const verified=confirmedSpecialAircraftGuidance(r);
      const possible=verified?'':possibleSpecialAircraftGuidance(r,now);
      if(!verified&&!possible)continue;
      const p=parseAirService(r.service);
      if(!p.number)continue;
      const key=now.iso+'|'+r.direction+'|'+p.airline+'|'+p.number;
      if(seen.has(key))continue;
      seen.add(key);
      const dir=r.direction==='arrival'?'到着':'出発';
      const time=padTime(r.liveChangedTime||r.time||'');
      const place=String(r.dest||'').replace(/[<>&"'\x60]/g,'').trim();
      const label=possible
        ?possible.replace(/^特別塗装機「|」/g,'').replace(/（機体未確認・非公式予測）$/,'｜機体未確認・非公式予測')
        :verified.replace(/^特別塗装機「|」で運航$/g,'')+'｜機体番号照合済み（到着・出発完了は未確認）';
      output.push('特別塗装機情報｜'+p.airline+' '+p.number+'便｜'
        +(place?place+(r.direction==='arrival'?'発':'行')+'｜':'')
        +(time?time+' '+dir+'予定｜':'')+label);
    }
    return output.slice(0,3);
  }

  let airportBottomSignature='';
  function renderAirportBottomInfo(now) {
    const el=$('air-note');
    if(!el) return;
    const direction=currentDirection();
    const arrival=direction==='arrival';
    const disruption=airportDisruptionItems(now,direction);
    const bus=airportNextTimes(now);
    const ended=disruption.length===1 && disruption[0]?.type==='ended';
    const disruptionHtml=disruption.map(x=>`<span class="air-bottom-alert air-bottom-${x.type}">${x.type==='delay'?delayBadge({status:x.text},'air'):''}${x.officialLink?`${x.text}　<a href="https://www.matsuyama-airport.co.jp/flight/timetable.html" target="_blank" rel="noopener noreferrer" style="color:inherit">公式運航情報</a>`:x.text}</span>`).join('<span class="air-bottom-dot">・</span>');
    const specialItems=airportSpecialLiveryBottomItems(now);
    const specialHtml=specialItems.map(item=>
      '<span class="air-bottom-livery-notice">'+item+'</span>'
    ).join('<span class="air-bottom-dot">◆</span>');
    const specialLead=specialHtml?specialHtml+'<span class="air-bottom-dot">◆</span>':'';
    // A future verified forecast must keep scrolling even after today's
    // flight-board rows have ended.
    const endedForScroll=ended&&!specialHtml;
    const twoDepartureText=(times)=>{
      if(!times.length) return '本日運行終了';
      const first=times[0];
      const next=times[1];
      return next
        ? `先発 ${first}発　｜　次発 ${next}発`
        : `先発 ${first}発　｜　次発なし`;
    };
    const limoText=bus.limoVerified?twoDepartureText(bus.limo):'新時刻表確認中';
    const ordinaryText=twoDepartureText(bus.ordinary.map(x=>x[0]));
    const directionMark=arrival?'⭐到着⭐':'💎出発💎';
    const snapClock=airportDataFresh()&&slowLive.airport.fallback ? slowLive.airport.fetchedAt.slice(11,16) : '';
    const disruptionLabel='欠航・遅延・天候等'+(/^\d{2}:\d{2}$/.test(snapClock)?'（公式 '+snapClock+' 取得）':'');

    const busHtml=`
      <span class="air-bottom-bus air-bottom-limo"><b>リムジン</b><span>松山空港発　${limoText}</span></span>
      <span class="air-bottom-sep">◆</span>
      <span class="air-bottom-bus air-bottom-ordinary"><b>普通便</b><span>松山空港発　${ordinaryText}</span></span>
      <span class="air-bottom-sep">◆</span>
      <span class="air-bottom-stops"><b>普通便 主な停留所</b><span>${bus.ordinaryStops}</span></span>`;

    const sig=[directionMark,disruptionLabel,disruptionHtml,specialHtml,limoText,ordinaryText,bus.ordinaryStops].join('||');
    if(airportBottomSignature===sig && el.classList.contains('air-bottom-info')) return;
    airportBottomSignature=sig;

    el.className='note air-bottom-info';
    el.innerHTML=`
      <div class="air-bottom-disruption">
        <div class="air-bottom-scroll"><div class="air-bottom-scroll-track air-bottom-scroll-alert${endedForScroll?' air-bottom-ended':''}">
          <span class="air-bottom-scroll-set">${specialLead}<b class="air-bottom-direction">${directionMark} ${disruptionLabel}</b><span class="air-bottom-sep">◆</span>${disruptionHtml}</span>
          ${endedForScroll?'':`<span class="air-bottom-scroll-set" aria-hidden="true">${specialLead}<b class="air-bottom-direction">${directionMark} ${disruptionLabel}</b><span class="air-bottom-sep">◆</span>${disruptionHtml}</span>`}
        </div></div>
      </div>
      <div class="air-bottom-buses">
        <div class="air-bottom-scroll"><div class="air-bottom-scroll-track air-bottom-scroll-bus">
          <span class="air-bottom-scroll-set">${busHtml}</span>
          <span class="air-bottom-scroll-set" aria-hidden="true">${busHtml}</span>
        </div></div>
      </div>`;
  }

  const scrollState = {};
  function modeKey(board) {
    if (board === 'rail') return `${board}-${currentRailDir()}`;
    return `${board}-${currentDirection()}`;
  }
  function rememberScroll(board) {
    const el = $(`${board}-rows`);
    if (el) scrollState[modeKey(board)] = el.scrollTop;
  }
  function restoreScroll(board) {
    const el = $(`${board}-rows`);
    if (!el) return;
    el.scrollTop = scrollState[modeKey(board)] || 0;
  }
  function attachScrollMemory(board) {
    const el = $(`${board}-rows`);
    if (!el || el.dataset.scrollMemory === '1') return;
    el.dataset.scrollMemory = '1';
    el.addEventListener('scroll', () => { scrollState[modeKey(board)] = el.scrollTop; }, { passive:true });
  }
  function emptyRow(type='') {
    const dep = currentDirection() === 'departure';
    if (type === 'rail') return `<div class="cell"></div><div class="cell time"></div><div class="cell main end-message">本日の列車は終了しました</div>`;
    if (type === 'air') {
      const msg=dep?'本日の出発便は終了しました':'本日の到着便は終了しました';      if (dep) return `<div class="cell time"></div><div class="cell main end-message">${msg}</div><div class="cell service"></div><div class="cell sub"></div>`;
      return `<div class="cell main end-message">${msg}</div><div class="cell service"></div><div class="cell sub"></div><div class="cell time"></div>`;
    }
    if (type === 'port') {
      const msg=dep?'本日の出航便は終了しました':'本日の到着便は終了しました';
      if (dep) return `<div class="cell time"></div><div class="cell main port-route end-message">${msg}</div><div class="cell service"></div>`;
      return `<div class="cell main port-route end-message">${msg}</div><div class="cell service"></div><div class="cell time"></div>`;
    }
    const msg=dep?'本日のバスは終了しました':'本日の到着バスは終了しました';
    if (dep) return `<div class="cell time"></div><div class="cell service"></div><div class="cell main end-message">${msg}</div><div class="cell sub"></div>`;
    return `<div class="cell main end-message">${msg}</div><div class="cell service"></div><div class="cell sub"></div><div class="cell time"></div>`;
  }
  function matsuyamaDeadheadArrivals(now) {
    const generatedAt=Date.parse(String(approachLive.generatedAtJst||''));
    if(!jrPositionFeedFresh()) return [];
    const raw=Array.isArray(approachLive.ichitsubo?.matsuyamaDeadheads)
      ? approachLive.ichitsubo.matsuyamaDeadheads
      : [];
    return raw.map(x=>{
      const scheduled=padTime(x.scheduledMatsuyama||'');
      const delay=Number(x.delayMinutes)||0;
      return {
        ...x,
        scheduled,
        arrival: scheduled ? addMinutes(scheduled,delay) : '',
        origin: cleanStation(x.origin||''),
        position: cleanStation(x.position||''),
        delay
      };
    // Do not put scheduled-only deadheads on the Matsuyama timetable.
    // A deadhead is shown only while JR live data provides a current position.
    }).filter(x=>x.arrival && jrPositionUsable(x.position) &&
      // If the live feed already places the train AT Matsuyama, it is NOT
      // still inbound to Matsuyama. Do not show a phantom arrival.
      !/^(?:松山|松山駅)$/.test(x.position) &&
      // Do not roll a completed morning arrival over to tomorrow.
      toMinutes(x.arrival)>=now.minutes);
  }

  function matsuyamaFreightPasses(now) {
    // The day's operating diagram is enough to show "scheduled passage".
    // Live position is optional FOR FREIGHT ONLY, never invent a passage time.
    const ts=Date.parse(String(approachLive.generatedAtJst||''));
    const age=Date.now()-ts;
    if(!approachLive.ok || approachLive.ichitsubo?.ok!==true ||
      !Number.isFinite(age) || age < -15000 || age > 60000 ||
      String(approachLive.generatedAtJst||'').slice(0,10)!==now.iso) return [];

    const scheduled=Array.isArray(approachLive.ichitsubo?.matsuyamaFreightSchedules)
      ? approachLive.ichitsubo.matsuyamaFreightSchedules : [];
    const confirmed=Array.isArray(approachLive.ichitsubo?.matsuyamaFreights)
      ? approachLive.ichitsubo.matsuyamaFreights : [];
    const byTrain=new Map();
    const directionFor=x=>String(x.trainNum)==='3072'?'north':'south';

    scheduled.forEach(x=>{
      const num=String(x.trainNum||'').trim();
      if(!/^(3072|3073)$/.test(num))return;
      const stationTime=padTime(x.scheduledMatsuyama||'');
      const cityTime=padTime(x.scheduledIchitsubo||'');
      if(!/^\d{2}:\d{2}$/.test(stationTime) &&
        !/^\d{2}:\d{2}$/.test(cityTime)) return;
      // A train from this morning must not be presented as tonight's service.
      const upcoming=stationTime||cityTime;
      if(toMinutes(upcoming)<now.minutes)return;
      byTrain.set(num,{
        ...x,trainNum:num,kind:'freight',direction:directionFor(x),
        scheduled:stationTime,passTime:stationTime,
        displayTime:stationTime||'時刻確認中',
        scheduledIchitsubo:cityTime,
        origin:cleanStation(x.origin||''),
        destination:cleanStation(x.destination||''),
        position:'',delay:0,timetableOnly:true,
      });
    });

    confirmed.forEach(x=>{
      const num=String(x.trainNum||'').trim();
      if(!/^(3072|3073)$/.test(num) ||
        !jrPositionFeedFresh() || !jrPositionUsable(x.position))return;
      const previous=byTrain.get(num);
      const scheduled=padTime(x.scheduledMatsuyama||previous?.scheduled||'');
      const delay=Number(x.delayMinutes)||0;
      const passTime=scheduled ? addMinutes(scheduled,delay) : '';
      if(passTime && toMinutes(passTime)<now.minutes) return;
      byTrain.set(num,{
        ...previous,...x,trainNum:num,kind:'freight',direction:directionFor(x),
        scheduled,passTime,displayTime:passTime||'時刻確認中',
        scheduledIchitsubo:padTime(previous?.scheduledIchitsubo||''),
        origin:cleanStation(x.origin||previous?.origin||''),
        destination:cleanStation(x.destination||previous?.destination||''),
        position:cleanStation(x.position),delay,timetableOnly:false,
      });
    });
    return [...byTrain.values()];
  }


  // Original generic train-front illustration. This is NOT a claim about the
  // vehicle series: train number (M/D) does not uniquely identify rolling stock.
  function railVehicleIconHtml(record={}) {
    // Use ONLY vehicle graphics from the unofficial train-operation service
    // or its train-number database. No locally invented SVG substitutes.
    const dir=record.side==='south'?'north':
      record.side==='north'?'south':
      record.direction==='north'||record.direction==='south' ? record.direction : currentRailDir();
    const raw=String((dir==='north'?record.vehicleImageNorth:record.vehicleImageSouth)||'');
    let imageUrl='';
    try {
      const u=new URL(raw);
      if(u.protocol==='https:' && /(^|\.)haruk\.in$/i.test(u.hostname) &&
        (/\.(?:png|webp|gif|jpe?g)(?:$|\?)/i.test(u.href) ||
         /\/webhook\/anpanman-pictures(?:-hub)?\.png/i.test(u.pathname))){
        imageUrl=u.href.replaceAll('&','&amp;').replaceAll('"','&quot;').replaceAll('<','&lt;');
      }
    } catch(e){}
    if(!imageUrl) return '';
    const label='JR四国非公式データの車両画像（当日運用または列車番号別情報）';
    return '<span class="rail-train-illustration" title="'+label+'" aria-label="'+label+'">'+
      '<img class="rail-vehicle-live-image" alt="" loading="eager" referrerpolicy="no-referrer" src="'+imageUrl+'" onerror="this.parentElement.remove()"/>'+
      '</span>';
  }

  function railPassengerServiceName(service,info=''){
    const svc=String(service||'').trim();
    const match=svc.match(/^しおかぜ(\d+)号$/);
    const partner=String(info||'').match(/いしづち(\d+)号/);
    return match && partner && match[1]===partner[1]
      ? svc+'・いしづち'+partner[1]+'号' : svc;
  }
  function railServiceBadgeHtml(kind, service='', info='') {
    const svc=railPassengerServiceName(service,info);
    if(kind==='limited'){
      const name=svc||'特急';
      return `<span class="rail-kind-badge rail-kind-limited">特急</span><span class="rail-name-badge">${name}</span>`;
    }
    if(kind==='tourist'){
      const name=svc||'観光列車';
      return `<span class="rail-kind-badge rail-kind-tourist">観光</span><span class="rail-name-badge rail-name-tourist">${name}</span>`;
    }
    if(kind==='deadhead') return '<span class="rail-kind-badge rail-kind-deadhead">回送</span>';
    if(kind==='freight') return '<span class="rail-kind-badge rail-kind-freight">貨物</span>';
    if(kind==='test') return '<span class="rail-kind-badge rail-kind-test">試運転</span>';
    if(kind==='extra') return '<span class="rail-kind-badge rail-kind-extra rail-event-extra">臨時列車</span>';
    if(kind==='unknown') return ''; // Unresolved service: show a neutral train illustration instead.
    return '<span class="rail-kind-badge rail-kind-local">普通</span>';
  }

  // Compare the scheduled train identity with the unofficial operation data.
  // The departure table stores the main Shiokaze name, while the operational
  // label includes the correctly numbered coupled Ishizuchi service.
  // Only strip that verified matching partner; never match another train.
  function railScheduledServiceMatches(operationService='',scheduledService='') {
    const live=String(operationService||'').trim();
    const planned=String(scheduledService||'').trim();
    if(live===planned)return true;
    const pair=live.match(/^しおかぜ(\d+)号・いしづち(\d+)号$/);
    return !!pair && pair[1]===pair[2] && planned==='しおかぜ'+pair[1]+'号';
  }

  function railLiveTrainLabel(x) {
    const num=String(x?.trainNum||'').trim();
    const m=num.match(/^(\d+)([A-Z]+)$/i);
    const inferredLimited=!!(m && (
      (String(m[2]||'').toUpperCase()==='M' && ((Number(m[1])>=1&&Number(m[1])<=40)||(Number(m[1])>=1000&&Number(m[1])<=1199))) ||
      (String(m[2]||'').toUpperCase()==='D' && Number(m[1])>=1051&&Number(m[1])<=1099)
    ));
    if ((String(x?.trainClass||'')==='limited' || inferredLimited) && m) {
      const n=Number(m[1]);
      const suffix=String(m[2]||'').toUpperCase();
      if (suffix==='M' && n>=1 && n<=40) {
        const name=`しおかぜ${n}号`;
        const joined=!jrHolidayThrough(n,japanNow().iso) && Array.isArray(data.records) && data.records.some(r=>
          r.board==='rail' && r.service===name &&
          String(r.info||'').includes(`いしづち${n}号`));
        return {kind:'limited',service:joined?name+`・いしづち${n}号`:name};
      }
      if (suffix==='D' && n>=1051 && n<=1099) return {kind:'limited',service:`宇和海${n-1050}号`};
      // JR West's published 2026 timetable identifies 1091M as the
      // named Morning EXP Matsuyama. The generic 1000-series "Ishizuchi"
      // arithmetic below would incorrectly call it Ishizuchi 91.
      if (suffix==='M' && n===1091)
        return {kind:'limited',service:'モーニングEXP松山'};
      // Matsuyama-originating Ishizuchi 102/104/106 have 1042M/1044M/1046M
      // in the actual operating diagram, not 1102M/1104M/1106M.
      if (suffix==='M' && [1042,1044,1046].includes(n))
        return {kind:'limited',service:`いしづち${n-940}号`};
      if (suffix==='M' && n>=1000 && n<=1199) return {kind:'limited',service:`いしづち${n-1000}号`};
      return {kind:'limited',service:'特急'};
    }
    return {kind:'local',service:'普通'};
  }

  function railTurnbackLabel(turnback,now) {
    if(!turnback) return '';
    const dep=padTime(turnback.departure||'');
    const dir=String(turnback.direction||'');
    const dest=cleanStation(turnback.destination||'');
    // In the live feed, 00:00 and 00 can be unset placeholders.
    // Never announce a turnback unless its departure and destination
    // are corroborated by an actual scheduled service.
    if(!/^([01]\\d|2[0-3]):[0-5]\\d$/.test(dep) ||
       !['north','south'].includes(dir) ||
       !dest || /^(?:0+|不明|未定|未取得|—|-)$/.test(dest)) return '';
    const matches=data.records.filter(r=>
      r.board==='rail' &&
      r.direction===dir &&
      padTime(r.time||'')===dep &&
      cleanStation(r.dest||'')===dest &&
      validRecord(r,now.iso)
    );
    const liveSchedule=Array.isArray(approachLive.ichitsubo?.matsuyamaSchedule)
      ? approachLive.ichitsubo.matsuyamaSchedule : [];
    const diagramMatch=liveSchedule.find(r=>
      String(r.trainNum||'')===String(turnback.trainNum||'') &&
      padTime(r.departure||'')===dep &&
      String(r.direction||'')===dir &&
      cleanStation(r.destination||'')===dest
    );
    const r=matches[0];
    if(!r && diagramMatch){
      const trainLabel=railLiveTrainLabel({trainNum:diagramMatch.trainNum,trainClass:diagramMatch.trainClass});
      const service=trainLabel.kind==='limited'?'特急 '+trainLabel.service:'普通';
      return `折り返し ${dep}発 ${service} ${dest}行となります（運行図表照合）`;
    }
    if(r){
      const kind=r.kind==='limited'?'特急 ':r.kind==='sightseeing'?'観光 ':'';
      const service=r.kind==='local'?'普通':`${kind}${r.service||''}`.trim();
      return `折り返し ${dep}発 ${service} ${r.dest||dest}行となります`;
    }
    // Unmatched feed data is not a verified turnback. Omit the claim.
    return '';
  }

  function matsuyamaTerminatingArrivals(now) {
    const generatedAt=Date.parse(String(approachLive.generatedAtJst||''));
    const raw=jrPositionFeedFresh() && Array.isArray(approachLive.ichitsubo?.matsuyamaTerminatingArrivals)
      ? approachLive.ichitsubo.matsuyamaTerminatingArrivals
      : [];
    const side=currentRailDir();
    const special=data.records.filter(r=>r.board==='rail_special_arrival' &&
      validRecord(r,now.iso) && r.direction===side).map(r=>({
        trainNum:'',trainClass:'sightseeing',serviceName:r.service,
        specialName:String(r.info||'').split('・')[0],
        side,origin:r.origin,route:r.info,arrival:padTime(r.time),
        position:'',delayMinutes:0,source:'official_timetable',
        isOfficialScheduled:true
      }));
    const observed=raw.filter(x=>!jrDecCancelledTrain(x?.trainNum,now.iso)).map(x=>{
      const arrival=padTime(x.arrival||'');
      // Today-only arrival: never roll a train that already arrived today
      // into the next day. Midnight services require explicit dated records.
      const diff=arrival?toMinutes(arrival)-now.minutes:NaN;
      const position=cleanStation(x.position||'');
      const delay=Number(x.delayMinutes)||0;
      return {...x,arrival,diff,position,delay};
    }).filter(x=>x.arrival && x.side===side && Number.isFinite(x.diff) && x.diff>=0 && x.diff<=180 && (jrPositionUsable(x.position) || !!x.turnback));
    const scheduled=special.map(x=>({...x,diff:toMinutes(x.arrival)-now.minutes,delay:0}))
      .filter(x=>x.diff>=0 && x.diff<=180);
    // Never let a generic live arrival at the same minute overwrite the
    // officially named sightseeing train. The live feed has no positive
    // identity match for that train, so do not assign its position either.
    const otherObserved=observed.filter(v=>!scheduled.some(x=>v.arrival===x.arrival && v.side===x.side));
    return [...otherObserved,...scheduled].sort((a,b)=>a.diff-b.diff);
  }

  // 2026-03-14 JR Shikoku operating-diagram links (8000-series only).
  // Only entries visibly consecutive in the published 2026 operation table;
  // these are planned vehicle workings, not same-day rolling-stock confirmation.
  // Source: https://unyohub.2pd.jp/railroad_shikoku/operation_table/2026-03-14/
  const VERIFIED_SHIOKAZE_WORKINGS_2026={
    '1M':'14M', '3M':'16M', '5M':'18M', '9M':'22M',
    '13M':'26M', '15M':'28M', '17M':'30M'
  };
  // Consecutive Uwakai workings at Matsuyama from the published 2026 operating table.
  // Depot transfers, divides/joins and ambiguous multiple-unit formations are omitted.
  const VERIFIED_UWAKAI_WORKINGS_2026={
    '1054D':'1055D', '1058D':'1059D', '1060D':'1061D',
    '1062D':'1063D', '1064D':'1065D', '1066D':'1067D',
    '1070D':'1071D', '1072D':'1073D', '1076D':'1077D',
    '1080D':'1081D'
  };
  function publishedTrainTurnback(x){
    if(x.trainClass!=='limited') return '';
    const inbound=String(x.trainNum||'').trim().toUpperCase();
    const shiokaze=VERIFIED_SHIOKAZE_WORKINGS_2026[inbound];
    const uwakai=VERIFIED_UWAKAI_WORKINGS_2026[inbound];
    const outbound=shiokaze||uwakai;
    if(!outbound) return '';
    const services=Array.isArray(approachLive.ichitsubo?.matsuyamaSchedule)
      ? approachLive.ichitsubo.matsuyamaSchedule : [];
    const r=services.find(v=>
      String(v.trainNum||'').trim().toUpperCase()===outbound &&
      v.direction===(shiokaze?'north':'south') &&
      /^\d{1,2}:\d{2}$/.test(String(v.departure||''))
    );
    if(!r) return '';
    const arrive=toMinutes(x.arrival),depart=toMinutes(r.departure);
    const gap=(depart-arrive+1440)%1440;
    if(!Number.isFinite(gap) || gap<4 || gap>120) return '';
    const dest=cleanStation(r.destination||'');
    if(!dest || /^(不明|未定|未取得|—|-|0+)$/.test(dest)) return '';
    const n=shiokaze?Number(outbound.replace(/M$/,'')):Number(outbound.replace(/D$/,''))-1050;
    const name=shiokaze?'しおかぜ':'宇和海';
    return `通常運用では折り返し ${padTime(r.departure)}発 特急${name}${n}号 ${dest}行となります（当日車両変更未確認）`;
  }

  function appendMatsuyamaTerminalArrivalRow(root,x,now) {
    const row=document.createElement('div');
    row.className='row rail-row terminal-arrival-row';
    const info=railLiveTrainLabel(x);
    const serviceBadge=railVehicleIconHtml(arrivalVehicleImages(x))+(x.isOfficialScheduled && /臨時列車/.test(String(x.serviceName||''))
      ? railServiceBadgeHtml('extra')
      : x.isOfficialScheduled
      ? '<span class="rail-kind-badge rail-kind-tourist">伊予灘ものがたり</span>'
      : railServiceBadgeHtml(info.kind,info.kind==='limited'?info.service:''));
    // Inbound trains from the Uwajima direction: distinguish the coastal and inland routes.
    const arrivalRoute=(()=>{
      if(x.side!=='south') return '';
      const infoText=[x.route,x.via,x.info,x.origin,x.position].map(v=>String(v||'')).join(' ');
      if(/伊予長浜|海回り|愛ある伊予灘/.test(infoText)) return '愛ある伊予灘線経由';
      // 通常の内子経由（山回り）は注記しない。
      return '';
    })();
    const details=['この列車は松山止まりです'];
    if(x.specialName) details.push(x.specialName+'｜'+x.origin+'発・松山着');
    if(arrivalRoute) details.push('運転経路：'+arrivalRoute);
    if(jrPositionUsable(x.position)) details.push(`📍現在位置 ${x.position}`);
    else details.push('位置情報未確認・到着は時刻表予定');
    if(x.delay>0) details.push(`${x.delay}分遅れ`);
    const published=x.isOfficialScheduled?'':publishedTrainTurnback(x);
    const turnback=railTurnbackLabel(x.turnback,now);
    if(published) details.push(published);
    else if(turnback) details.push(turnback.replace(/^折り返し /,'折り返し候補（同一車両未確認） '));
    else if(!x.isOfficialScheduled) {
      const departures=Array.isArray(approachLive.ichitsubo?.matsuyamaSchedule)
        ? approachLive.ichitsubo.matsuyamaSchedule : [];
      const arrivalMins=toMinutes(x.arrival);
      const candidates=departures.filter(d=>{
        if(d.direction!==x.side || d.trainClass!==x.trainClass) return false;
        const departureMins=toMinutes(padTime(d.departure||''));
        if(!Number.isFinite(departureMins) || !Number.isFinite(arrivalMins)) return false;
        const delta=(departureMins-arrivalMins+1440)%1440;
        return delta>=4 && delta<=(x.trainClass==='limited'?45:30);
      });
      if(candidates.length){
        const labels=candidates.slice(0,3).map(d=>{
          const label=railLiveTrainLabel({trainNum:d.trainNum,trainClass:d.trainClass});
          const service=label.kind==='limited'?'特急 '+label.service:'普通';
          return `${padTime(d.departure)}発 ${service} ${cleanStation(d.destination)}行`;
        });
        details.push(`折り返し候補（同一車両未確認）：${labels.join(' ／ ')}`);
      } else details.push('折り返し先：同一車両の運用情報を確認できません');
    }
    row.innerHTML=`
      <div class="rail-primary">
        <div class="cell rail-service ${info.kind}"><span class="kindtxt">${serviceBadge}</span></div>
        <div class="cell time">${x.arrival}</div>
        <div class="cell main"><span class="rail-terminal-label" title="松山駅止まり・ここから先へは発車しません">松山止</span>${x.isOfficialScheduled ? ( /臨時列車/.test(String(x.serviceName||'')) ? ` ${x.serviceName}` : ` 伊予灘ものがたり ${x.specialName}` ) : ''}${arrivalRoute?`［${arrivalRoute}］`:``}${delayBadge(x,'rail')}</div>
      </div>
      <div class="rail-detail">${tickerHtml(details)}</div>`;
    root.appendChild(row);
  }


  // Real-time exceptional movements, including unlisted test runs, are NOT
  // passenger departures. Never turn a position into a made-up station time.
  function matsuyamaObservedSpecialRows(now) {
    if (!jrPositionFeedFresh()) return [];
    const all=Array.isArray(approachLive.ichitsubo?.matsuyamaSpecialTrains)
      ? approachLive.ichitsubo.matsuyamaSpecialTrains : [];
    const alreadyShown=new Set([
      ...matsuyamaDeadheadArrivals(now).map(x=>String(x.trainNum||'')),
      ...matsuyamaFreightPasses(now).filter(x=>jrPositionUsable(x.position))
        .map(x=>String(x.trainNum||''))
    ]);
    const side=currentRailDir();
    return all.filter(x=>{
      if(!x||!jrPositionUsable(x.position)||
         alreadyShown.has(String(x.trainNum||'')))return false;
      const direction=['north','south'].includes(x.direction)?x.direction:
        railDirectionByDestination(x.destination);
      // A train at Matsuyama is not northbound AND southbound. Route direction
      // or confirmed destination wins; location is only a fallback away from
      // the station. Unknown-direction station movements stay in the global
      // ticker rather than appearing on the wrong directional page.
      return direction ? direction===side : x.corridor===side;
    });
  }
  function railSpecialText(value) {
    return String(value??'').replace(/[&<>"']/g, c=>({
      '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'
    })[c]);
  }
  // A '松山' live position proves location only, not a moving train or
  // established depot storage. Avoid claiming a future Matsuyama arrival
  // for a train already there. Actual layover vs turnback is unverified.
  function railStationedStatus(x, now) {
    const here=cleanStation(x?.position||'');
    // The source confirms location with a yard-shunt label. The live position
    // can be e.g. 松山駅構内 as well as simply 松山.
    if(x?.stationEvent==='shunting' &&
      String(x?.operationLabel||'')==='松山駅構内入換' && /松山/.test(here))
      return '松山駅構内入換（非公式データ）';
    if(!/^(?:松山|松山駅|松山基地)$/.test(here))return '';
    const time=padTime(x?.stationTime||'');
    const depScheduled=x?.stationEvent==='departure' &&
      /^[0-9]{2}:[0-9]{2}$/.test(time) &&
      toMinutes(time)>=now.minutes;
    if(depScheduled)return here+'で発車待ち（位置情報・時刻表）';
    return here+'に在線（留置・折り返し未確認）';
  }

  function appendObservedSpecialTrainRow(root, x) {
    const row=document.createElement('div');
    row.className='row rail-row special-movement-row';
    const kind=['test','deadhead','freight','extra','unknown'].includes(x.kind)?x.kind:'unknown';
    const event=railStationedStatus(x,japanNow()) || ({
      pass:'松山 通過予定', arrival:'松山 到着予定',
      departure:'松山 発車予定',arrival_departure:'松山 発着予定'
    }[x.stationEvent] || '松山駅発着未確認');
    const time=/^([01]?\d|2[0-3]):[0-5]\d$/.test(String(x.stationTime||''))
      ? x.stationTime : '時刻未確認';
    const details=[
      '列車番号 '+railSpecialText(x.trainNum),
      ...(x.eventName?['臨時列車 '+railSpecialText(x.eventName)]:[]),
      ...(x.vehicleSeries?['車両形式 '+railSpecialText(x.vehicleSeries)+'（非公式情報で確認）']:[]),
      '📍現在位置 '+railSpecialText(x.position),
      x.destination?'行先 '+railSpecialText(x.destination):'行先未確認',
      x.stationConfirmed?'松山駅の情報は当日ダイヤ照合':'松山駅の停車・通過は未確認'
    ];
    if(x.stationEvent==='shunting' && x.operationLabel==='松山駅構内入換')
      details.push('非公式運行情報：松山駅構内入換（留置・到着予定とは別）');
    else if(railStationedStatus(x,japanNow()))
      details.push('現在地は確認済み／留置・折返しの実態は未確認');
    if(x.delayMinutes>0)details.push(railSpecialText(x.delayMinutes)+'分遅れ');
    row.innerHTML='<div class="rail-primary">'+
      '<div class="cell rail-service '+kind+'"><span class="kindtxt">'+
      railVehicleIconHtml(x)+railServiceBadgeHtml(kind)+'<span class="rail-name-badge">'+railSpecialText(x.trainNum)+'</span></span></div>'+
      '<div class="cell time">'+railSpecialText(time)+'</div>'+
      '<div class="cell main">'+event+delayBadge(x,'rail')+'</div></div>'+
      '<div class="rail-detail">'+tickerHtml(details)+'</div>';
    root.appendChild(row);
  }

  function appendMatsuyamaDeadheadRow(root, x) {
    const row=document.createElement('div');
    row.className='row rail-row deadhead-row';
    const origin=x.origin||'回送区間';
    const details=[`${origin}発の回送列車が松山駅に到着します`];
    if(x.position) details.push(`現在位置 ${x.position}`);
    if(x.delay>0) details.push(`${x.delay}分遅れ`);
    row.innerHTML=`
      <div class="rail-primary">
        <div class="cell rail-service deadhead"><span class="kindtxt">${railVehicleIconHtml(x)}${railServiceBadgeHtml('deadhead')}</span></div>
        <div class="cell time">${x.arrival}</div>
        <div class="cell main">松山　到着${delayBadge(x,'rail')}</div>
      </div>
      <div class="rail-detail">${tickerHtml(details)}</div>`;
    root.appendChild(row);
  }

  function appendMatsuyamaFreightRow(root, x) {
    const row=document.createElement('div');
    row.className='row rail-row freight-row';
    const routeText=x.origin&&x.destination
      ? `${x.origin} → ${x.destination}`
      : (x.destination ? `${x.destination}方面` : '貨物列車');
    const details=[`貨物列車 ${x.trainNum||''}レ｜${routeText}｜${x.direction==='north'?'今治方面':'宇和島方面'}`];
    if(x.timetableOnly) details.push('時刻表上の通過予定・位置未取得・運行未確認');
    else if(x.position) details.push(`現在位置 ${x.position}`);
    if(x.scheduledIchitsubo) details.push(`市坪駅 ${x.scheduledIchitsubo} 通過予定（当日ダイヤ）`);
    if(x.delay>0) details.push(`${x.delay}分遅れ`);
    row.innerHTML=`
      <div class="rail-primary">
        <div class="cell rail-service freight"><span class="kindtxt">${railVehicleIconHtml(x)}${railServiceBadgeHtml('freight')}<span class="rail-name-badge">${x.trainNum||''}レ</span></span></div>
        <div class="cell time">${x.displayTime||x.passTime||'時刻確認中'}</div>
        <div class="cell main">松山　${x.timetableOnly?'通過予定':'通過'}${delayBadge(x,'rail')}</div>
      </div>
      <div class="rail-detail">${tickerHtml(details)}</div>`;
    root.appendChild(row);
  }

  // When Matsuyama's six-row timetable pages turn, preserve the progress
  // of EACH train's detail ribbon. The scrolling CSS itself is infinite,
  // but replacing a paged-out DOM node previously reset a long itinerary
  // to its first station on every visit.
  const railTickerPhaseCache=new Map();
  function railTickerAnimation(track){
    if(!track||typeof track.getAnimations!=='function')return null;
    return [...track.getAnimations()].find(animation=>
      animation.animationName==='ticker-scroll'&&
      (!animation.effect?.target||animation.effect.target===track))||null;
  }
  function railTickerPhaseKey(row,side=currentRailDir()){
    const identity=railRowIdentity(row);
    const first=row.querySelector(':scope > .rail-detail .marquee-track > span:first-child');
    const details=first?.textContent?.trim()||'';
    return identity&&details
      ?japanNow().iso+'|'+side+'|'+identity+'|'+details:'';
  }
  function captureRailTickerProgress(root){
    // During a corridor switch currentRailDir() already points at the NEW
    // page; capture the OLD rows under their last rendered corridor.
    const previousSide=root.dataset.railTickerDirection||currentRailDir();
    for(const row of root.querySelectorAll(':scope > .rail-row')){
      const key=railTickerPhaseKey(row,previousSide);
      const track=row.querySelector(':scope > .rail-detail .marquee-track');
      const anim=railTickerAnimation(track);
      const ms=Number(anim?.currentTime);
      const duration=Number(anim?.effect?.getComputedTiming?.().duration)||
        parseFloat(track?.style?.getPropertyValue('--ticker-duration')||'')*1000;
      if(!key||!Number.isFinite(ms)||!Number.isFinite(duration)||duration<=0)continue;
      railTickerPhaseCache.set(key,{
        fraction:((ms%duration)+duration)%duration/duration,at:Date.now()
      });
    }
    // Finished, removed and prior-day trains cannot grow this cache forever.
    if(railTickerPhaseCache.size>400){
      const old=[...railTickerPhaseCache.entries()]
        .sort((a,b)=>a[1].at-b[1].at);
      old.slice(0,railTickerPhaseCache.size-300)
        .forEach(([key])=>railTickerPhaseCache.delete(key));
    }
  }
  function restoreRailTickerProgress(rows){
    if(!rows.length)return;
    requestAnimationFrame(()=>{
      for(const row of rows){
        if(!row.isConnected)continue;
        const key=railTickerPhaseKey(row),saved=railTickerPhaseCache.get(key);
        if(!saved||Date.now()-saved.at>30*60*1000)continue;
        const track=row.querySelector(':scope > .rail-detail .marquee-track');
        const anim=railTickerAnimation(track);
        const duration=Number(anim?.effect?.getComputedTiming?.().duration)||
          parseFloat(track?.style?.getPropertyValue('--ticker-duration')||'')*1000;
        if(anim&&Number.isFinite(duration)&&duration>0){
          try{anim.currentTime=saved.fraction*duration;}catch(e){}
        }
      }
    });
  }

  // Preserve the active six independent JR ticker DOMs between each
  // ten-second train-location poll. No whole-board innerHTML clearing.
  const railTickerPending = new WeakMap();
  function railRowIdentity(row) {
    if(!row?.classList?.contains('rail-row')) return '';
    if(row.classList.contains('placeholder'))return 'blank';
    const type=row.classList.contains('special-movement-row')?'special':
      row.classList.contains('terminal-arrival-row')?'arrival':
      row.classList.contains('deadhead-row')?'deadhead':
      row.classList.contains('freight-row')?'freight':'passenger';
    const time=row.querySelector('.rail-primary .cell.time')?.textContent?.trim()||'';
    const name=row.querySelector('.rail-primary .rail-service')?.textContent?.trim()||'';
    return type+'|'+time+'|'+name;
  }
  function updateRailTickerAtCycleEnd(oldRow,newRow) {
    const oldDetail=oldRow.querySelector(':scope > .rail-detail');
    const newDetail=newRow.querySelector(':scope > .rail-detail');
    if(!newDetail)return;
    if(!oldDetail){oldRow.appendChild(newDetail.cloneNode(true));return;}
    const desired=newDetail.innerHTML;
    // Animation duration is calibrated after mount and necessarily differs
    // from the temporary off-screen row. Compare CONTENT, not outer HTML:
    // otherwise every ten-second poll falsely treats the same text as new.
    const contentOf=element=>element.querySelector('.marquee-track > span:first-child')?.innerHTML ||
      element.textContent||'';
    if(contentOf(oldDetail)===contentOf(newDetail)){
      railTickerPending.delete(oldDetail);
      return;
    }
    railTickerPending.set(oldDetail,desired);
    const track=oldDetail.querySelector('.marquee-track');
    if(!track || !getComputedStyle(track).animationName.includes('ticker-scroll')){
      oldDetail.innerHTML=desired;
      railTickerPending.delete(oldDetail);
      return;
    }
    if(track.dataset.railDetailUpdateArmed==='1')return;
    track.dataset.railDetailUpdateArmed='1';
    track.addEventListener('animationiteration',e=>{
      if(e.animationName!=='ticker-scroll')return;
      delete track.dataset.railDetailUpdateArmed;
      const upcoming=railTickerPending.get(oldDetail);
      if(typeof upcoming==='string'){
        oldDetail.innerHTML=upcoming;
        calibrateRailTicker(oldRow);
      }
      railTickerPending.delete(oldDetail);
    },{once:true});
  }
  function calibrateRailTicker(row) {
    const track=row.querySelector('.rail-detail .marquee-track');
    const first=track?.firstElementChild;
    if(!first)return;
    // Width is measured in actual glyphs, not arbitrary text length. Long
    // station lists and transfers now get enough time for one complete loop.
    const distance=first.scrollWidth;
    if(distance<=32)return;
    const duration=Math.max(16,distance/40).toFixed(1)+'s';
    if(track.style.getPropertyValue('--ticker-duration')!==duration)
      track.style.setProperty('--ticker-duration',duration);
  }
  function reconcileRailRows(visibleRoot,renderedRoot) {
    // Capture BEFORE page rotation replaces or removes the previous six rows.
    captureRailTickerProgress(visibleRoot);
    visibleRoot.classList.toggle('rail-end',renderedRoot.classList.contains('rail-end'));
    const next=[...renderedRoot.children];
    const newlyMounted=[];
    for(let i=0;i<next.length;i++){
      const upcoming=next[i];
      const existing=visibleRoot.children[i];
      if(existing && railRowIdentity(existing) &&
         railRowIdentity(existing)===railRowIdentity(upcoming)){
        // A position or final-service badge may update, but never replace
        // its adjacent scrolling detail element.
        if(existing.className!==upcoming.className)
          existing.className=upcoming.className;
        const oldPrimary=existing.querySelector(':scope > .rail-primary');
        const newPrimary=upcoming.querySelector(':scope > .rail-primary');
        if(oldPrimary&&newPrimary&&oldPrimary.innerHTML!==newPrimary.innerHTML)
          oldPrimary.innerHTML=newPrimary.innerHTML;
        updateRailTickerAtCycleEnd(existing,upcoming);
      }else if(existing){
        visibleRoot.replaceChild(upcoming,existing);
        newlyMounted.push(upcoming);
      }else {
        visibleRoot.appendChild(upcoming);
        newlyMounted.push(upcoming);
      }
    }
    while(visibleRoot.children.length>next.length)visibleRoot.lastElementChild.remove();
    activatePanelOverflow(visibleRoot);
    [...visibleRoot.querySelectorAll(':scope > .rail-row')]
      .forEach(calibrateRailTicker);
    // Newly visible page resumes where it last stopped, including when a
    // 60-second stopping-station list spans several twelve-second visits.
    visibleRoot.dataset.railTickerDirection=currentRailDir();
    restoreRailTickerProgress(newlyMounted);
  }

  // Same dated south-side trains for Dec 9 and 10 from the JR official
  // work-period timetables (2470, up). Bus arrivals are handled separately.
  // https://timetable.jr-odekake.net/line-timetable/2470?day=9&month=12&year=2026
  // https://timetable.jr-odekake.net/line-timetable/2470?day=10&month=12&year=2026
  const JR_DEC_SOUTH_ARRIVAL_TIMES = [
    ["4618D","06:31","伊予市","松山","local"],
    ["1052D","06:55","宇和島","松山","limited"],
    ["4620D","07:16","伊予市","松山","local"],
    ["622D","07:42","八幡浜","松山","local"],
    ["912D","07:54","八幡浜","松山","local"],
    ["1054D","08:04","宇和島","松山","limited"],
    ["4624D","08:27","伊予市","松山","local"],
    ["4626D","08:38","伊予市","松山","local"],
    ["628D","09:04","宇和島","松山","local"],
    ["1056D","09:06","宇和島","松山","limited"],
    ["4630M","09:33","伊予市","松山","local"],
    ["4916D","09:53","伊予大洲","松山","local"],
    ["4634M","11:03","伊予市","伊予北条","local"],
    ["4636D","11:38","伊予市","松山","local"],
    ["4918D","12:02","伊予大洲","松山","local"],
    ["4638D","13:37","伊予市","松山","local"],
    ["4920D","14:37","伊予大洲","松山","local"],
    ["4640D","15:37","伊予市","松山","local"],
    ["4642M","16:02","伊予市","伊予北条","local"],
    ["1070D","16:19","宇和島","松山","limited"],
    ["9922D","16:37","伊予大洲","松山","local"],
    ["1072D","17:17","宇和島","松山","limited"],
    ["4644D","17:30","伊予大洲","松山","local"],
    ["4924D","18:02","宇和島","松山","local"],
    ["1074D","18:18","宇和島","松山","limited"],
    ["4646M","19:01","伊予市","松山","local"],
    ["1076D","19:17","宇和島","松山","limited"],
    ["4650D","19:30","伊予大洲","松山","local"],
    ["1078D","20:18","宇和島","松山","limited"],
    ["4926D","20:36","宇和島","松山","local"],
    ["4652M","21:08","伊予市","松山","local"],
    ["1080D","21:19","宇和島","松山","limited"],
    ["4658M","22:26","伊予市","松山","local"],
    ["1082D","22:47","宇和島","松山","limited"],
    ["4660D","23:45","伊予市","松山","local"],
  ];
  // JR's dated north-side arrivals (2469, down); paired train portions are
  // one arrival. Vehicle inspection notice on Dec 9 overrides No. 11 below.
  // https://timetable.jr-odekake.net/line-timetable/2469?day=9&month=12&year=2026
  // https://timetable.jr-odekake.net/line-timetable/2469?day=10&month=12&year=2026
  const JR_DEC_NORTH_ARRIVAL_TIMES = [
    ["4511M","06:11","伊予北条","松山","local",""],
    ["1091M","07:09","新居浜","松山","limited","モーニングEXP松山"],
    ["5513M","07:15","今治","松山","local",""],
    ["515M","07:40","伊予西条","松山","local",""],
    ["1041M","07:57","高松","松山","limited","いしづち101号"],
    ["517M","08:09","伊予西条","松山","local",""],
    ["1043M","08:36","高松","松山","limited","いしづち103号"],
    ["4521M","08:56","伊予北条","松山","local",""],
    ["523M","09:23","新居浜","松山","local",""],
    ["5101M","10:01","伊予西条","松山","local",""],
    ["1M","10:06","岡山・高松","松山","limited","しおかぜ1号・いしづち1号"],
    ["3M","11:15","岡山・高松","松山","limited","しおかぜ3号・いしづち3号"],
    ["4527M","11:23","今治","松山","local",""],
    ["5M","12:10","岡山・高松","松山","limited","しおかぜ5号・いしづち5号"],
    ["4529M","12:16","伊予西条","松山","local",""],
    ["4533M","13:07","伊予北条","松山","local",""],
    ["7M","13:16","岡山・高松","松山","limited","しおかぜ7号・いしづち7号"],
    ["4535M","13:25","伊予西条","松山","local",""],
    ["9M","14:13","岡山・高松","松山","limited","しおかぜ9号・いしづち9号"],
    ["4537M","14:21","観音寺","松山","local",""],
    ["4645M","14:58","伊予北条","伊予市","local",""],
    ["11M","15:17","岡山・高松","松山","limited","しおかぜ11号・いしづち11号"],
    ["4541M","15:25","伊予西条","松山","local",""],
    ["13M","16:16","岡山・高松","松山","limited","しおかぜ13号・いしづち13号"],
    ["5545M","16:24","伊予西条","松山","local",""],
    ["4547M","17:20","観音寺","松山","local",""],
    ["15M","17:24","岡山・高松","松山","limited","しおかぜ15号・いしづち15号"],
    ["4649M","17:58","伊予北条","伊予市","local",""],
    ["4549M","18:21","観音寺","松山","local",""],
    ["17M","18:26","岡山・高松","松山","limited","しおかぜ17号・いしづち17号"],
    ["5551M","18:48","伊予北条","松山","local",""],
    ["4555M","19:19","伊予西条","松山","local",""],
    ["19M","19:23","岡山・高松","松山","limited","しおかぜ19号・いしづち19号"],
    ["559M","20:16","伊予西条","松山","local",""],
    ["21M","20:28","岡山・高松","松山","limited","しおかぜ21号・いしづち21号"],
    ["561M","21:24","観音寺","松山","local",""],
    ["23M","21:34","岡山・高松","松山","limited","しおかぜ23号・いしづち23号"],
    ["25M","22:35","岡山・高松","松山","limited","しおかぜ25号・いしづち25号"],
    ["4565M","22:58","観音寺","松山","local",""],
    ["27M","23:34","岡山・高松","松山","limited","しおかぜ27号・いしづち27号"],
    ["4571M","23:54","伊予北条","松山","local",""],
  ];
  function matsuyamaInboundTimetable(now, liveRows) {
    const valid=Array.isArray(liveRows)?liveRows.filter(x=>x?.source==='today_diagram'&&
      ['north','south'].includes(x.side)&&/^\d{1,5}[MD]$/i.test(String(x.trainNum||''))&&
      /^\d{1,2}:\d{2}$/.test(String(x.arrival||''))):[];
    // Dated, verified morning timetable while the train-position service is
    // under maintenance. Keep it separate from live positions and alerts.
    // https://timetable.jr-odekake.net/line-timetable/2469
    if(now.iso==='2026-12-16'){
      // Both official directions were checked through 07:40 for this date.
      // https://timetable.jr-odekake.net/line-timetable/2470
      const fallback=[['north',JR_DEC_NORTH_ARRIVAL_TIMES],['south',JR_DEC_SOUTH_ARRIVAL_TIMES]]
        .flatMap(([side,rows])=>rows.filter(([trainNum,arrival,,,trainClass])=>arrival<='07:40'&&
          !valid.some(x=>x.side===side&&(String(x.trainNum).toUpperCase()===trainNum||
            (padTime(x.arrival)===arrival&&x.trainClass===trainClass))))
          .map(([trainNum,arrival,origin,destination,trainClass,officialServiceName])=>({
            trainNum,arrival,origin,destination,trainClass,officialServiceName,
            side,source:'official_timetable',terminating:true,
            position:'',delayMinutes:0
          })));
      return valid.concat(fallback);
    }
    // Actual timetable dates independently checked against both JR line
    // timetables, 2469 and 2470. Do not roll these forward as live data.
    // Regular timetable is retained as an explicitly provisional fallback for
    // the current published timetable edition, rather than expiring daily.
    // Never infer a live position, delay or arrival alert from these rows.
    const verifiedArrivalDate=['2026-12-18','2026-12-19','2026-12-20','2026-12-23','2026-12-24'].includes(now.iso);
    const referenceArrivalDate=now.iso>='2026-12-25'&&now.iso<='2027-01-31';
    if(verifiedArrivalDate||referenceArrivalDate){
      const south=JR_DEC_SOUTH_ARRIVAL_TIMES.map(r=>r[0]==='9922D'?['4922D',...r.slice(1)]:r);
      south.push(
        ['1058D','10:18','宇和島','松山','limited'],
        ['1060D','11:19','宇和島','松山','limited'],
        ['1062D','12:19','宇和島','松山','limited'],
        ['1064D','13:19','宇和島','松山','limited'],
        ['1066D','14:19','宇和島','松山','limited'],
        ['1068D','15:19','宇和島','松山','limited']
      );
      if(['2026-12-19','2026-12-20'].includes(now.iso))south.push(
        ['8092D','13:03','伊予大洲','松山','limited','伊予灘ものがたり（双海編）'],
        ['8094D','18:30','八幡浜','松山','limited','伊予灘ものがたり（道後編）']
      );
      const fallback=[['north',JR_DEC_NORTH_ARRIVAL_TIMES],['south',south]]
        .flatMap(([side,rows])=>rows.filter(([trainNum,arrival,,,trainClass])=>
          !valid.some(x=>x.side===side&&(String(x.trainNum).toUpperCase()===trainNum||
            (padTime(x.arrival)===arrival&&x.trainClass===trainClass))))
          .map(([trainNum,arrival,origin,destination,trainClass,officialServiceName])=>({
            trainNum,arrival,origin,destination,trainClass,officialServiceName,side,
            source:'official_timetable',terminating:destination==='松山',
            position:'',delayMinutes:0,scheduledPreDeparture:referenceArrivalDate?'基本ダイヤ（12/23照合）・実運行未確認':'所定時刻のみ・現在位置なし'
          })));
      return valid.concat(fallback);
    }
    if(!['2026-12-09','2026-12-10'].includes(now.iso))return valid;
    const partial=approachLive.ichitsubo?.partialArrivalFeed===true;
    const present=new Set(valid.map(x=>x.side));
    const fallback=[];
    for(const [side,rows] of [['south',JR_DEC_SOUTH_ARRIVAL_TIMES],['north',JR_DEC_NORTH_ARRIVAL_TIMES]]){
      if(present.has(side)&&!partial)continue;
      for(const [trainNum,arrival,from,destination,trainClass,name] of rows){
        // The trial sends observed trains only; retain unobserved scheduled
        // arrivals, without duplicating near-identical diagram variants.
        if(valid.some(x=>x.side===side&&padTime(x.arrival)===arrival&&x.trainClass===trainClass))continue;
        const splitNotice=now.iso==='2026-12-09'&&side==='north'&&trainNum==='11M';
        fallback.push({trainNum,arrival,origin:splitNotice?'岡山':from,destination,
          trainClass,side,source:'official_timetable',terminating:destination==='松山',
          officialServiceName:splitNotice?'しおかぜ11号':name,
          position:'',delayMinutes:0,scheduledPreDeparture:'所定時刻・現在位置不明'});
      }
    }
    return valid.concat(fallback);
  }

  function syncJrLedArrivals(now) {
    if(!FREEWIFI_TV)return;
    const frames=['jr-led-frame','jr-led-frame-arr'].map(id=>document.getElementById(id)).filter(frame=>frame?.contentWindow);
    if(!frames.length)return;
    // Live position + the operating diagram are both required. Never trigger
    // an approach alert using today's theoretical arrivals by themselves.
    const fresh=jrPositionFeedFresh();
    const data=fresh && Array.isArray(approachLive.ichitsubo?.matsuyamaInboundArrivalAlerts)
      ? approachLive.ichitsubo.matsuyamaInboundArrivalAlerts : [];
    const arrivals=data.filter(x=>
      x?.confirmedApproach===true && !jrDecCancelledTrain(x.trainNum,now.iso) &&
      x.source==='live_position_and_today_diagram' &&
      ['south','north'].includes(x.side) &&
      /^\d{1,2}:\d{2}$/.test(String(x.arrival||'')) &&
      /^\d{1,5}[MD]$/i.test(String(x.trainNum||'')) &&
      jrPositionUsable(x.position)
    ).slice(0,24).map(x=>({
      side:x.side,arrival:x.arrival,trainNum:x.trainNum,
      confirmedApproach:true,
      // Prefer inbound sets scheduled to reverse at Matsuyama. This is
      // today's diagram, NOT proof of a vehicle's actual next assignment.
      plannedTurnback:x.plannedTurnback===true,
      delayMinutes:Number.isFinite(Number(x.delayMinutes)) &&
        Number(x.delayMinutes)>=0&&Number(x.delayMinutes)<=60
        ? Number(x.delayMinutes):0
    }));
    // Keep stop/connection diagrams separate from live train positioning:
    // timetable data is valid even when positioning is temporarily unavailable.
    const fetched=Date.parse(String(approachLive.generatedAtJst||''));
    const scheduleFresh=approachLive.ok && approachLive.ichitsubo?.ok===true &&
      boardDisplayIso('rail',now)===now.iso && Number.isFinite(fetched) &&
      Date.now()-fetched>=-15000 && Date.now()-fetched<=90000;
    const scheduled=scheduleFresh && Array.isArray(approachLive.ichitsubo?.matsuyamaSchedule)
      ? approachLive.ichitsubo.matsuyamaSchedule : [];
    const joined=scheduleFresh && Array.isArray(approachLive.ichitsubo?.matsuyamaJoinedPortions)
      ? approachLive.ichitsubo.matsuyamaJoinedPortions : [];
    // The existing JR operating diagram already supplies actual Matsuyama
    // arrival times, origin/destination and tentative turnbacks. Forward them
    // to the replica LED without guessing any platform number.
    const inbound=matsuyamaInboundTimetable(now,scheduleFresh
      ? approachLive.ichitsubo?.matsuyamaPassengerArrivals : []);
    // Inbound diagram entries can lack a position while the separate
    // active-train feed has one. Match by train number and inbound side.
    const inboundLive=Array.isArray(approachLive.ichitsubo?.matsuyamaActiveTrains)
      ?approachLive.ichitsubo.matsuyamaActiveTrains:[];
    const inboundPosition=x=>{
      if(jrPositionUsable(x.position))return String(x.position);
      const matches=inboundLive.filter(v=>
        String(v?.trainNum||'').trim()===String(x.trainNum||'').trim() &&
        jrPositionUsable(v?.position) &&
        (!['north','south'].includes(v?.direction) ||
          v.direction!==(x.side||'')) &&
        (!v.arrival||padTime(v.arrival)===padTime(x.arrival)));
      const distinct=[...new Set(matches.map(v=>cleanStation(v.position)))];
      return distinct.length===1?distinct[0]:'';
    };
    const scheduledArrivals=inbound.filter(x=>
      !jrDecCancelledTrain(x?.trainNum,now.iso) &&
      ['today_diagram','official_timetable'].includes(x?.source) &&
      ['north','south'].includes(x.side) &&
      /^\d{1,5}[MD]$/i.test(String(x.trainNum||'')) &&
      /^\d{1,2}:\d{2}$/.test(String(x.arrival||''))
    ).slice(0,180).map(x=>({
      trainNum:String(x.trainNum),trainClass:x.trainClass==='limited'?'limited':'local',
      arrival:String(x.arrival),side:x.side,
      timetableOnly:x.source==='official_timetable',
      officialServiceName:x.source==='official_timetable'?String(x.officialServiceName||''):'',
      origin:String(x.origin||'').slice(0,48),
      destination:String(x.destination||'').slice(0,48),
      // Preserve verified timetable checkpoints for the same inbound train.
      // The LED may interpolate a *scheduled* segment, never a live position.
      stops:(()=>{
        if(x.source==='official_timetable')return [];
        const sameTrain=[x,
          ...['matsuyamaActiveTrains','matsuyamaTerminatingArrivals']
            .flatMap(key=>Array.isArray(approachLive.ichitsubo?.[key])
              ?approachLive.ichitsubo[key]:[])
            .filter(v=>String(v?.trainNum||'')===String(x.trainNum||'') &&
              (!v.arrival||String(v.arrival)===String(x.arrival)))
        ];
        const source=sameTrain.find(v=>Array.isArray(v?.stops)&&v.stops.length);
        if(!source)return [];
        return source.stops.filter(st=>st&&typeof st.station==='string'&&
          /^\d{1,2}:\d{2}$/.test(String(st.time||''))).slice(0,60)
          .map(st=>({station:String(st.station).trim().slice(0,30),
            time:String(st.time),event:['arrival','departure','pass','passage','through'].includes(String(st.event))?String(st.event):'timetable'}));
      })(),
      terminating:x.terminating===true,
      scheduledPreDeparture:String(x.scheduledPreDeparture||'').slice(0,64),
      position:x.source==='today_diagram'?inboundPosition(x).slice(0,64):'',
      delayMinutes:x.source==='today_diagram'&&jrPositionUsable(x.position)&&Number.isFinite(Number(x.delayMinutes))&&
        Number(x.delayMinutes)>0&&Number(x.delayMinutes)<=60?Number(x.delayMinutes):0,
      turnback:x.turnback&&/^\d{1,2}:\d{2}$/.test(String(x.turnback.departure||''))
        ? {departure:String(x.turnback.departure),
           destination:String(x.turnback.destination||'').slice(0,48),
           trainNum:String(x.turnback.trainNum||'')} : null
    }));
    const departures=[...scheduled,...joined].filter(x=>
      ['limited','local'].includes(x?.trainClass) &&
      ['south','north'].includes(x.direction) &&
      /^\d{1,2}:\d{2}$/.test(String(x.departure||'')) &&
      /^\d{1,5}[MD]$/i.test(String(x.trainNum||'')) &&
      Array.isArray(x.stops) && x.stops.length>0
    ).slice(0,160).map(x=>({
      direction:x.direction,departure:String(x.departure),trainNum:String(x.trainNum),
      trunkTrainNum:String(x.trunkTrainNum||''),
      trainClass:x.trainClass,destination:String(x.destination||'').trim(),
      junction:String(x.junction||'').trim(),
      stops:x.stops.filter(st=>st && typeof st.station==='string' &&
        /^\d{1,2}:\d{2}$/.test(String(st.time||''))).slice(0,80)
        .map(st=>({
          station:String(st.station).trim().slice(0,30),
          time:String(st.time),
          event:['arrival','departure'].includes(st.event)?st.event:'timetable'
        })),
      // These are diagram-matched transfer opportunities, NOT a promise to
      // hold a connecting train or a platform assignment.
      transfers:(Array.isArray(x.transfers)?x.transfers:[]).filter(t=>
        t?.source==='today_diagram' &&
        /^\d{1,2}:\d{2}$/.test(String(t.arrival||'')) &&
        /^\d{1,2}:\d{2}$/.test(String(t.departure||'')) &&
        typeof t.station==='string' && typeof t.destination==='string'
      ).slice(0,18).map(t=>({
        station:String(t.station).trim().slice(0,30),
        arrival:String(t.arrival),departure:String(t.departure),
        destination:String(t.destination).trim().slice(0,30),
        trainNum:String(t.trainNum||'').slice(0,12),source:'today_diagram'
      }))
    })).filter(x=>x.stops.length>0);
    // The arrival LED also receives time-verified non-passenger movements.
    // x.direction is the RUNNING direction; the LED's side is the INBOUND
    // corridor. Keep them opposite (northbound from south / southbound from
    // north), or use an explicitly supplied inbound side. Unknown sides are
    // omitted rather than displaying a train on the wrong approach.
    const inboundSide=x=>{
      if(['north','south'].includes(x?.side))return x.side;
      const from=cleanStation(x?.origin||'').replace(/駅$/,'');
      const northStations=['今治','波止浜','波方','大西','菊間','伊予北条','柳原',
        '粟井','光洋台','堀江','伊予和気','三津浜','新居浜','伊予西条','高松','岡山'];
      const southStations=['市坪','北伊予','南伊予','伊予市','鳥ノ木','向井原',
        '伊予大平','伊予中山','伊予立川','内子','新谷','伊予大洲','八幡浜','宇和島'];
      if(northStations.includes(from))return 'north';
      if(southStations.includes(from))return 'south';
      if(x?.direction==='north')return 'south';
      if(x?.direction==='south')return 'north';
      return '';
    };
    const nonPassengerArrivals=[];
    if(scheduleFresh && !workplaceTestClock.hasOverride()){
      const push=(x,kind,time,event,scheduledOnly=false)=>{
        const side=inboundSide(x);
        if(!side||!/^\d{1,2}:\d{2}$/.test(String(time||'')))return;
        if(toMinutes(padTime(time))<now.minutes-2)return;
        nonPassengerArrivals.push({
          side,kind,event,trainNum:String(x.trainNum||'').slice(0,12),
          time:padTime(time),origin:cleanStation(x.origin||'').slice(0,48),
          destination:cleanStation(x.destination||'').slice(0,48),
          position:jrPositionUsable(x.position)?cleanStation(x.position).slice(0,48):'',
          timetableOnly:scheduledOnly,
          source:scheduledOnly?'today_diagram':'verified_live_and_diagram'
        });
      };
      // A deadhead is inbound only with a current observed position and a
      // specific arrival time (matsuyamaDeadheadArrivals already checks both).
      matsuyamaDeadheadArrivals(now).forEach(x=>push(x,'deadhead',x.arrival,'arrival'));
      // Freight passing Matsuyama is NOT an arrival/stop. Officially inferred
      // station passage from the day's diagram is labeled schedule-only.
      matsuyamaFreightPasses(now).forEach(x=>
        push(x,'freight',x.passTime,'pass',!!x.timetableOnly));
      // Exceptional train movements appear only if the live source positively
      // confirms the Matsuyama station passage and its actual diagram time.
      const specials=Array.isArray(approachLive.ichitsubo?.matsuyamaSpecialTrains)
        ?approachLive.ichitsubo.matsuyamaSpecialTrains:[];
      specials.filter(x=>x?.stationConfirmed===true&&x.stationEvent==='pass'&&
        jrPositionUsable(x.position)).forEach(x=>
          push(x,x.kind==='deadhead'?'deadhead':'pass',x.stationTime,'pass'));
    }
    const uniqueMovements=[...new Map(nonPassengerArrivals.map(x=>[
      [x.side,x.event,x.trainNum,x.time].join('|'),x
    ])).values()].slice(0,80);
    try {
      frames.forEach(frame=>frame.contentWindow.postMessage({
        type:'matsuyama-led-arrivals',
        iso:now.iso,arrivals,departures,scheduledArrivals,
        nonPassengerArrivals:uniqueMovements
      },location.origin));
    } catch(e) {console.warn('JR LED arrival notice unavailable',e);}
  }

  // Loop all Matsuyama rows instead of permanently truncating the list at 6.
  // The two rail directions have independent page counters and timers.
  const railLoopStates={south:{page:0,total:1,clock:0},north:{page:0,total:1,clock:0}};
  const RAIL_LOOP_PAGE_MS=12000;
  const railFeaturedPending=new WeakMap();
  function reconcileRailFeaturedCard(card,markup) {
    if(!card)return;
    const newer=document.createElement('div');
    newer.innerHTML=markup;
    const oldDetails=card.querySelector('.rail-next-details');
    const nextDetails=newer.querySelector('.rail-next-details');
    const oldPrimary=card.querySelector('.rail-next-main');
    const nextPrimary=newer.querySelector('.rail-next-main');
    if(!oldDetails||!nextDetails||!oldPrimary||!nextPrimary){
      if(card.innerHTML!==markup)card.innerHTML=markup;
      return;
    }
    if(oldPrimary.innerHTML!==nextPrimary.innerHTML)
      oldPrimary.innerHTML=nextPrimary.innerHTML;
    const content=box=>box.querySelector('.marquee-track > span:first-child')?.innerHTML||box.innerHTML;
    if(content(oldDetails)===content(nextDetails)){
      railFeaturedPending.delete(oldDetails);
      return;
    }
    railFeaturedPending.set(oldDetails,nextDetails.innerHTML);
    const track=oldDetails.querySelector('.marquee-track');
    if(!track||!getComputedStyle(track).animationName.includes('ticker-scroll')){
      oldDetails.innerHTML=nextDetails.innerHTML;
      railFeaturedPending.delete(oldDetails);
      return;
    }
    if(track.dataset.updateAtLoopEnd==='1')return;
    track.dataset.updateAtLoopEnd='1';
    track.addEventListener('animationiteration',event=>{
      if(event.animationName!=='ticker-scroll')return;
      delete track.dataset.updateAtLoopEnd;
      const pending=railFeaturedPending.get(oldDetails);
      if(typeof pending==='string')oldDetails.innerHTML=pending;
      railFeaturedPending.delete(oldDetails);
    },{once:true});
  }
  function advanceRailLoop(now=japanNow()) {
    if(!FREEWIFI_TV||
       !document.getElementById('panel-rail')?.classList.contains('freewifi-active'))return;
    const loop=railLoopStates[currentRailDir()];
    const stamp=Date.now();
    if(!loop.clock){loop.clock=stamp;return;}
    if(stamp-loop.clock<RAIL_LOOP_PAGE_MS)return;
    loop.clock=stamp;
    if(loop.total<2)return;
    loop.page=(loop.page+1)%loop.total;
    renderRail(nextRows('rail',now));
  }
  // Match the arrival LED's today's-diagram feed also in the lower timeline.
  // Do not imply that a through train terminates at Matsuyama.
  function matsuyamaDiagramArrivalRows(now){
    const stamp=Date.parse(String(approachLive.generatedAtJst||''));
    const fresh=!workplaceTestClock.hasOverride()&&approachLive.ok&&
       approachLive.ichitsubo?.ok===true&&Number.isFinite(stamp)&&
       Date.now()-stamp>= -15000&&Date.now()-stamp<=90000;
    const list=matsuyamaInboundTimetable(now,fresh?approachLive.ichitsubo.matsuyamaPassengerArrivals:[]);
    return list.filter(x=>!jrDecCancelledTrain(x?.trainNum,now.iso)&&
        x.side===currentRailDir()&&/^\d{1,5}[MD]$/i.test(String(x.trainNum||''))&&
        /^\d{1,2}:\d{2}$/.test(String(x.arrival||''))&&
        toMinutes(x.arrival)>=now.minutes&&toMinutes(x.arrival)<=now.minutes+180)
      .sort((a,b)=>toMinutes(a.arrival)-toMinutes(b.arrival));
  }
  function arrivalVehicleImages(x){
    // The diagram itself, terminating feed, active train log and train-number
    // schedule can independently carry vehicle illustrations. Only accept
    // exact train-number matches; never infer rolling stock from service type.
    const source=approachLive.ichitsubo||{};
    const sources=['matsuyamaPassengerArrivals','matsuyamaTerminatingArrivals',
      'matsuyamaActiveTrains','matsuyamaSchedule'];
    const num=String(x.trainNum||'').trim();
    if(!num)return x;
    const candidates=[x,...sources.flatMap(key=>Array.isArray(source[key])?source[key]:[])]
      .filter(v=>String(v?.trainNum||'').trim()===num);
    const pick=key=>{
      const vals=[...new Set(candidates.map(v=>String(v?.[key]||'').trim()).filter(Boolean))];
      // Ambiguous vehicle evidence is not a reason to show a potentially wrong train.
      return vals.length===1?vals[0]:'';
    };
    return {...x,vehicleImageNorth:pick('vehicleImageNorth'),
      vehicleImageSouth:pick('vehicleImageSouth')};
  }
  function appendMatsuyamaDiagramArrivalRow(root,x){
    const row=document.createElement('div');
    row.className='row rail-row terminal-arrival-row';
    const info=railLiveTrainLabel(x);
    const kind=x.trainClass==='limited'?'limited':'local';
    const label=railVehicleIconHtml(arrivalVehicleImages(x))+(kind==='limited'
      ?railServiceBadgeHtml('limited',x.officialServiceName||info.service):railServiceBadgeHtml('local'));
    const origin=railSpecialText(cleanStation(x.origin||'')||'発駅確認中');
    const time=padTime(x.arrival);
    const onward=x.terminating===true?'この列車は松山止まりです':
      x.destination&&cleanStation(x.destination)!=='松山'
        ?'松山から'+railSpecialText(cleanStation(x.destination))+'方面へ運転':'松山到着予定';
    const details=[origin+'発・松山 '+time+'着'+(x.source==='official_timetable'?'（所定）':''),onward];
    details.push(railArrivalLocationText(x,japanNow()));
    row.innerHTML='<div class="rail-primary">'+
      '<div class="cell rail-service '+kind+'"><span class="kindtxt">'+label+'</span></div>'+
      '<div class="cell time">'+time+'</div>'+
      '<div class="cell main">'+origin+'発 → 松山着'+
      (Number(x.delayMinutes)>0&&jrPositionUsable(x.position)?delayBadge({delayMinutes:x.delayMinutes},'rail'):'')+
      '</div></div><div class="rail-detail">'+tickerHtml(details)+'</div>';
    root.appendChild(row);
  }

  // The identical approach warning was previously drawn inside BOTH LED
  // iframes. Use the exact live-position + TODAY-diagram conditions here and
  // present the warning once in the attached, full-width panorama strip.
  function railPanoramaConfirmedApproach(now){
    if(!FREEWIFI_TV||workplaceTestClock.hasOverride()||!jrPositionFeedFresh(45000)||
       !approachLive.ok||approachLive.ichitsubo?.ok!==true||
       String(approachLive.generatedAtJst||'').slice(0,10)!==now.iso)return null;
    const side=currentRailDir();
    const alerts=Array.isArray(approachLive.ichitsubo?.matsuyamaInboundArrivalAlerts)
      ?approachLive.ichitsubo.matsuyamaInboundArrivalAlerts:[];
    const inbound=Array.isArray(approachLive.ichitsubo?.matsuyamaPassengerArrivals)
      ?approachLive.ichitsubo.matsuyamaPassengerArrivals:[];
    const sec=Number(now.sec)||0;
    return alerts.filter(x=>
      x?.confirmedApproach===true&&
      x.source==='live_position_and_today_diagram'&&
      x.side===side&&jrPositionUsable(x.position)&&
      /^\d{1,2}:\d{2}$/.test(String(x.arrival||''))&&
      /^\d{1,5}[MD]$/i.test(String(x.trainNum||''))
    ).map(x=>{
      const delay=Number.isFinite(Number(x.delayMinutes))
        ?Math.max(0,Math.min(60,Number(x.delayMinutes))):0;
      const remaining=(toMinutes(x.arrival)+delay-now.minutes)*60-sec;
      return {x,remaining};
    }).filter(v=>v.remaining>0&&v.remaining<=240)
      .sort((a,b)=>a.remaining-b.remaining)
      .map(({x})=>{
        // Exact inbound train-number, date/side and Matsuyama arrival time;
        // never use a nearby departure's identity for this arrival notice.
        const candidates=inbound.filter(r=>
          r?.source==='today_diagram'&&r.side===side&&
          String(r.trainNum||'')===String(x.trainNum||'')&&
          padTime(r.arrival)===padTime(x.arrival));
        const matched=candidates.length===1?candidates[0]:null;
        const trainClass=matched?.trainClass||x.trainClass||'';
        const label=railLiveTrainLabel({trainNum:x.trainNum,trainClass});
        const name=trainClass==='limited'?(label.kind==='limited'
          ? '特急 '+label.service:'特急列車'):
          trainClass==='local'?'普通列車':'列車';
        const origin=cleanStation(matched?.origin||x.origin||'');
        return {trainNum:String(x.trainNum),time:padTime(x.arrival),name,
          origin:origin&&origin!=='松山'?origin:''};
      })[0]||null;
  }
  function syncRailPanoramaApproachAlert(container,now){
    const node=document.getElementById('jr-panorama-alert');
    if(!node)return;
    const active=railPanoramaConfirmedApproach(now);
    const key=active?[now.iso,currentRailDir(),active.trainNum,active.time,
      active.name,active.origin].join('|'):'';
    if(!active){
      if(container.dataset.alertKey){
        container.dataset.alertKey='';
        node.replaceChildren();
      }
      node.hidden=true;
      container.classList.remove('is-arrival-alert');
      return;
    }
    if(container.dataset.alertKey!==key){
      container.dataset.alertKey=key;
      node.replaceChildren();
      const parts=[
        ['jr-alert-soon','まもなく　'],
        ['jr-alert-name',active.name],
        ['jr-alert-origin',active.origin?'（'+active.origin+'発）':''],
        ['jr-alert-ending',' が到着します']
      ];
      parts.forEach(([cls,label])=>{
        if(!label)return;
        const part=document.createElement('span');
        part.className=cls;
        part.textContent=label;
        node.appendChild(part);
      });
    }
    node.hidden=false;
    container.classList.add('is-arrival-alert');
  }

  // New JR panorama strip: spans the entire pair of LEDs, NOT their
  // second-line scrolling areas. Use only actual upcoming timeline data.
  function updateRailPanoramaTicker(allUpcoming,now) {
    const container=document.getElementById('jr-panorama-ticker');
    const track=document.getElementById('jr-panorama-track');
    if(!container||!track)return;
    // Sync before the unchanged-message fast path. The warning expires by
    // current time even if the normal panorama content did not change.
    syncRailPanoramaApproachAlert(container,now);
    const side=currentRailDir()==='south'?'宇和島方面':'今治方面';
    const events=allUpcoming.filter(item=>Number.isFinite(item._sortMinutes))
      .slice(0,6).map(item=>{
        const x=item.data||{};
        const minutes=((Math.floor(item._sortMinutes)%1440)+1440)%1440;
        const time=String(Math.floor(minutes/60)).padStart(2,'0')+':'+
          String(minutes%60).padStart(2,'0');
        if(item._jrWork){
          if(x.noBus)return x.service+'　'+x.label;
          const route=x.direction==='arrival'?'八幡浜発 → 松山着':'松山発 → 八幡浜行';
          return time+'　代行バス　'+route+'（'+x.service+'は区間運休）';
        }
        if(item._diagramArrival){
          const name=x.trainClass==='limited'
            ? '特急 '+(x.officialServiceName||railLiveTrainLabel(x).service):'普通列車';
          const origin=cleanStation(x.origin||'');
          return time+'　'+name+'　'+(origin?origin+'発 → ':'')+'松山着'+
            (x.source==='official_timetable'?'予定（所定時刻）':'');
        }
        if(item._terminalArrival){
          const name=String(x.serviceName||x.service||'列車').trim();
          return time+'　'+name+'　松山到着予定';
        }
        if(item._deadhead){
          const from=cleanStation(x.origin||'');
          return time+'　回送列車　'+(from?from+'発 → ':'')+'松山到着予定';
        }
        if(item._freight){
          return time+'　貨物列車　松山通過予定'+
            (x.timetableOnly?'（当日ダイヤ・運行未確認）':'');
        }
        if(item._special){
          const kind=x.kind==='deadhead'?'回送列車':
            x.kind==='test'?'試運転列車':x.kind==='extra'?'臨時列車':'列車';
          const action=x.stationEvent==='pass'?'通過予定':
            x.stationEvent==='arrival'?'到着予定':
            x.stationEvent==='departure'?'発車予定':'発着予定';
          return time+'　'+kind+'　松山'+action;
        }
        const name=x.kind==='limited'
          ? '特急 '+railPassengerServiceName(x.service||'特急',x.info||'')
          : x.kind==='local'?'普通列車':String(x.service||'列車');
        const dest=cleanStation(x.dest||'');
        return time+'　'+name+'　'+(dest?dest+'行 ':'')+'松山発';
      });
    if(side==='宇和島方面' && jrDecTrackWork(now.iso) && now.minutes>=9*60 && now.minutes<=15*60+19){
      events.unshift('内子経由は一部運休・海回り（伊予長浜経由）は運行');
    }
    // On the upper JR panorama ribbon, do not scroll empty "checking"
    // placeholders. Keep the separately verified approaching-train alert.
    if(!events.length){
      const key=now.iso+'|'+side+'|empty';
      if(container.dataset.key!==key || track.childElementCount){
        container.dataset.key=key;
        track.classList.remove('is-looping');
        track.replaceChildren();
      }
      return;
    }
    const message='JR松山駅　'+side+'　◆　'+events.join('　◆　');
    const key=now.iso+'|'+side+'|'+message;
    if(container.dataset.key===key)return; // no scroll reset on live polls
    container.dataset.key=key;
    track.classList.remove('is-looping');
    track.replaceChildren();
    for(let i=0;i<2;i++){
      const copy=document.createElement('span');
      copy.className='jr-panorama-copy';
      copy.textContent=message;
      if(i)copy.setAttribute('aria-hidden','true');
      track.appendChild(copy);
    }
    const first=track.firstElementChild;
    const distance=first?.scrollWidth||message.length*17+90;
    const seconds=Math.max(25,Math.min(300,distance/40));
    track.style.setProperty('--jr-panorama-duration',seconds.toFixed(2)+'s');
    void track.offsetWidth;
    track.classList.add('is-looping');
  }

  function renderRail(rows) {
    const visibleRoot = $('rail-rows');
    const root=document.createElement('div');
    const now = japanNow();
    syncJrLedArrivals(now);

    // Separate next-limited-express indicator for the currently shown direction.
    // Timetable entries remain valid even when live positioning is unavailable.
    if (FREEWIFI_TV) {
      const nextLimited=rows.filter(r=>r.kind==='limited')
        .sort((a,b)=>toMinutes(a.time)-toMinutes(b.time))[0];
      const nextCard=document.getElementById('rail-next-express');
      const workNotice=currentRailDir()==='south'&&jrDecTrackWork(now.iso)
          &&now.minutes>=9*60&&now.minutes<=15*60+19;
      if(workNotice){
        const bus=jrDecRailWorkRows(now).find(r=>r.data.direction==='departure'&&!r.data.noBus&&r._sortMinutes>=now.minutes)?.data;
        const info=bus?`松山 ${bus.time}発 → 八幡浜行（市坪は停車なし）`:'松山発の代行バスは終了';
        reconcileRailFeaturedCard(nextCard,`<span class="rail-next-label">内子経由・一部運休</span><span class="rail-next-status">代行バス｜${info}</span>`);
      } else if(nextLimited){
        const confirmed=nextLimited.railPositionConfirmed && nextLimited.livePosition;
        const status=railDepartureLocationText(nextLimited);
        const details=railRowDetailItems(nextLimited);
        reconcileRailFeaturedCard(nextCard,`<div class="rail-next-main"><span class="rail-next-label">次の特急は？</span><span class="rail-next-service">${railVehicleIconHtml(nextLimited)}${railServiceBadgeHtml('limited',nextLimited.service,nextLimited.info)}</span><span class="rail-next-time">${nextLimited.time}発</span><span class="rail-next-dest">${railDestLabel(nextLimited)}行${nextLimited.jrTransfer?` ［${nextLimited.jrTransfer}］`:""}</span>${delayBadge(nextLimited,'rail')}</div><div class="rail-next-details">${tickerHtml(details.length?details:[status])}</div>`);
      } else {
        reconcileRailFeaturedCard(nextCard,'<span class="rail-next-label">次の特急は？</span><span class="rail-next-status">この方面の本日の特急は終了しました</span>');
      }
      // Details remain confined to their independent panel.

      // A separate ordinary-train summary, using the same existing detail ticker.
      const nextLocal=rows.filter(r=>r.kind==='local')
        .sort((a,b)=>toMinutes(a.time)-toMinutes(b.time))[0];
      const localCard=document.getElementById('rail-next-local');
      if(nextLocal){
        const details=railRowDetailItems(nextLocal);
        reconcileRailFeaturedCard(localCard,`<div class="rail-next-main"><span class="rail-next-label">次の普通列車は？</span><span class="rail-next-service">${railVehicleIconHtml(nextLocal)}${railServiceBadgeHtml('local',nextLocal.service)}</span><span class="rail-next-time">${nextLocal.time}発</span><span class="rail-next-dest">${railDestLabel(nextLocal)}行</span>${delayBadge(nextLocal,'rail')}</div><div class="rail-next-details">${tickerHtml(details)}</div>`);
      } else {
        reconcileRailFeaturedCard(localCard,'<span class="rail-next-label">次の普通列車は？</span><span class="rail-next-status">この方面の本日の普通列車は終了しました</span>');
      }
      // The featured card stays in its separate HTML container.
    }

    // Live deadhead arrivals are real train movements too. Show them all day,
    // mixed chronologically with the ordinary/limited-service rows.
    const deadheads = matsuyamaDeadheadArrivals(now).map(x => ({
      _deadhead: true,
      _freight: false,
      _terminalArrival: false,
      // Actual Matsuyama arrival time today, not a rolled-over next day.
      _sortMinutes:toMinutes(x.arrival),
      data: x
    }));
    const freights = matsuyamaFreightPasses(now).map(x => ({
      _deadhead: false,
      _freight: true,
      // No fabricated +15min position. When freight passage time is
      // unknown, mark it unscheduled and put it after timestamped trains.
      _sortMinutes:/^[0-9]{2}:[0-9]{2}$/.test(String(x.passTime||''))
        ? toMinutes(x.passTime) : Number.POSITIVE_INFINITY,
      data: x
    }));
    const observedSpecials=matsuyamaObservedSpecialRows(now).map(x=>({
      _special:true,
      // Only the actual Matsuyama station diagram gives a board time.
      // A live vehicle fix alone is NEVER an estimated Matsuyama stop time.
      _sortMinutes:x.stationConfirmed===true &&
        /^[0-9]{1,2}:[0-9]{2}$/.test(String(x.stationTime||''))
        ? toMinutes(padTime(x.stationTime))
        : Number.POSITIVE_INFINITY,
      data:x
    })).filter(x=>x._sortMinutes>=now.minutes);
    const diagramArrivals=matsuyamaDiagramArrivalRows(now).map(x=>({
      _diagramArrival:true,_sortMinutes:toMinutes(x.arrival),data:x
    }));
    const terminalArrivals = matsuyamaTerminatingArrivals(now).map(x => ({
      _deadhead: false,
      _freight: false,
      _terminalArrival: true,
      _sortMinutes: now.minutes + x.diff,
      data: x
    }));
    // Featured next trains also remain visible in the chronological departures below.
    const services = rows.map(r => ({
      _deadhead: false,
      _freight: false,
      // These are TODAY'S services. Never roll an elapsed time into tomorrow.
      _sortMinutes: toMinutes(padTime(r.time||'')),
      data: r
    }));
    // Six visible rows below the authentic JR LED board, including deadheads/freight.
    const sixRowLedView=FREEWIFI_TV && !!document.getElementById('jr-led-embed');
    const limit=sixRowLedView ? 6 : (FREEWIFI_TV ? (document.documentElement.classList.contains('company-pc') ? 9 : 8) : 3);
    const diagramKeys=new Set(diagramArrivals.map(item=>
      padTime(item.data.arrival)+'|'+String(item.data.trainNum||'')));
    const uniqueTerminalArrivals=terminalArrivals.filter(item=>
      !diagramArrivals.some(other=>padTime(other.data.arrival)===padTime(item.data.arrival) &&
        (!other.data.trainNum||!item.data.trainNum||String(other.data.trainNum)===String(item.data.trainNum))));
    const candidates=[...services,...jrDecRailWorkRows(now),...diagramArrivals,...uniqueTerminalArrivals, ...deadheads, ...freights, ...observedSpecials]
      // Departures, arrivals and passes are removed as soon as their actual
      // displayed minute has elapsed. Stale live positions NEVER keep an
      // already-passed train on the six-row board. Unconfirmed times omitted.
      .filter(item=>Number.isFinite(item._sortMinutes) &&
                    item._sortMinutes >= now.minutes)
      .sort((a,b)=>a._sortMinutes-b._sortMinutes);
    // A live special train without a Matsuyama diagram time must NOT vanish.
    // Place it in a spare sixth-row slot AFTER time-ordered trains, with the
    // honest "時刻未確認" label. Do not displace known departures.
    const untimedLiveExtras=observedSpecials
      .filter(item=>!Number.isFinite(item._sortMinutes) &&
                    item.data?.kind==='extra' &&
                    jrPositionUsable(item.data?.position))
      .sort((a,b)=>String(a.data.trainNum||'').localeCompare(
        String(b.data.trainNum||''),'ja'));
    // The original LED iframe has the published passenger timetable already.
    // Share ONLY real, time-bearing pass-through movements verified by the
    // SAME live feed as this six-row list. No guessed freight passage times.
    if(FREEWIFI_TV){
      const frames=['jr-led-frame','jr-led-frame-arr'].map(id=>document.getElementById(id)).filter(frame=>frame?.contentWindow);
      if(frames.length){
        const side=currentRailDir();
        const knownFreight=freights.filter(v=>
          v.data?.direction===side &&
          Number.isFinite(v._sortMinutes) &&
          v._sortMinutes>=now.minutes-2
        ).map(v=>({
          kind:'freight',time:v.data.passTime,trainNum:String(v.data.trainNum||''),
          direction:side, destination:String(v.data.destination||''),
          timetableOnly:!!v.data.timetableOnly, confirmed:!v.data.timetableOnly
        }));
        const observedPasses=observedSpecials.filter(v=>
          v.data?.stationEvent==='pass' &&
          v.data?.stationConfirmed===true &&
          Number.isFinite(v._sortMinutes) &&
          v._sortMinutes>=now.minutes-2 &&
          (v.data?.corridor===side || v.data?.corridor==='both')
        ).map(v=>({
          kind:'pass',time:padTime(v.data.stationTime),
          trainNum:String(v.data.trainNum||''),direction:side,
          destination:String(v.data.destination||''),
          timetableOnly:false,confirmed:true
        }));
        try{
          frames.forEach(frame=>frame.contentWindow.postMessage({
            type:'matsuyama-led-movements',
            direction:side,iso:now.iso,
            movements:[...knownFreight,...observedPasses]
          },location.origin));
        }catch(e){console.warn('JR LED passage data unavailable',e);}
      }
    }
    // JR departures, arrivals, freight and deadheads use ONE timeline.
    // Never reserve priority slots by train category: earlier times always
    // come before later times, including specials/terminal arrivals.
    const allUpcoming=[...candidates,...untimedLiveExtras];
    updateRailPanoramaTicker(allUpcoming,now);
    const loop=railLoopStates[currentRailDir()];
    loop.total=1;
    loop.page=0; // Show only the next visible services; no forced paging.
    // Expose only a count: the page rotation controller can finish a full
    // tour of all Matsuyama rows before switching to another transport mode.
    if(FREEWIFI_TV)document.getElementById('panel-rail')?.setAttribute(
      'data-rail-loop-pages',String(loop.total));
    const visible=allUpcoming.slice(loop.page*limit,(loop.page+1)*limit);
    const badge=document.getElementById('rail-badge');
    if(FREEWIFI_TV&&badge){
      badge.textContent=currentRailDir()==='south'?'宇和島方面':'今治方面';
    }
    // Departure order is independent of train type and the upper summary cards.
    // Use the full future passenger departure list, not just visible rows:
    // arrivals, freight and deadheads never receive departure-order marks.
    const departureRanks=new Map();
    services.slice().sort((a,b)=>a._sortMinutes-b._sortMinutes)
      .forEach((item,index)=>{if(index<2)departureRanks.set(item.data,index+1);});

    if (!visible.length) {
      // A missing live fix must never be described as an ended service.
      const mode=currentRailDir()==='north'?'NORTHBOUND — 今治方面 —':'SOUTHBOUND — 宇和島方面 —';
      root.classList.add('rail-end');
      root.insertAdjacentHTML('beforeend',`<div class="rail-end-state"><div class="rail-end-mode">🚆 ${mode}</div><div class="rail-end-message">現在表示できる列車はありません</div></div>`);
    } else {
      visible.forEach(item => {
        if(item._jrWork){
          const r=item.data,row=document.createElement('div');
          row.className='row rail-row';
          row.innerHTML=`<div class="rail-primary"><div class="cell rail-service limited"><span class="kindtxt">${railServiceBadgeHtml('limited',r.service)}</span></div><div class="cell time">${r.time}</div><div class="cell main">${r.label}</div></div><div class="rail-detail"></div>`;
          root.appendChild(row);return;
        }
        if(item._diagramArrival){appendMatsuyamaDiagramArrivalRow(root,item.data);return;}
        if(item._special){
          appendObservedSpecialTrainRow(root,item.data);
          return;
        }
        if(item._deadhead){
          appendMatsuyamaDeadheadRow(root,item.data);
          return;
        }
        if(item._freight){
          appendMatsuyamaFreightRow(root,item.data);
          return;
        }
        if(item._terminalArrival){
          appendMatsuyamaTerminalArrivalRow(root,item.data,now);
          return;
        }
        const r=item.data;
        const row = document.createElement('div'); row.className = `row rail-row${r.kind==='extra'?' rail-event-extra-row':''}${r.isFinal ? ' is-final' : ''}${isDepartSoon(r, now) ? ' depart-soon' : ''}`;
        const kind = r.kind === 'limited' ? 'limited' : r.kind === 'sightseeing' ? 'tourist' : r.kind === 'extra' ? 'extra' : 'local';
        const serviceBadge = railVehicleIconHtml(r)+railServiceBadgeHtml(kind,r.service,r.info);
        const departureRank=departureRanks.get(r);
        const departureMark=departureRank===1
          ? '<span class="rail-order-badge rail-order-next" aria-label="発車順一番目">次発</span>'
          : departureRank===2
            ? '<span class="rail-order-badge rail-order-second" aria-label="発車順二番目">次々発</span>'
            : '';
        const badges = `${r.isNextDayStart ? badgeHtml('first') : ''}${railSpecialFinalBadge(r,now)}`;
        row.innerHTML = `
          <div class="rail-primary">
            <div class="cell rail-service ${kind}"><span class="kindtxt">${serviceBadge}</span></div>
            <div class="cell time">${r.time}</div>
            <div class="cell main">${departureMark}${railDestLabel(r)}行${r.jrTransfer?` ［${r.jrTransfer}］`:""} ${badges}${delayBadge(r,'rail')}</div>
          </div>
          <div class="rail-detail">${tickerHtml(railRowDetailItems(r))}</div>`;
        root.appendChild(row);
      });
      while (root.children.length < (sixRowLedView ? 6 : 3)) {
        const row=document.createElement('div'); row.className='row rail-row placeholder blank';
        row.innerHTML=`<div class="rail-primary"><div class="cell"></div><div class="cell time"></div><div class="cell"></div></div><div class="rail-detail"></div>`;
        root.appendChild(row);
      }
    }
    reconcileRailRows(visibleRoot,root);
  }

  function lastAirMovement(now, dep) {
    const direction=dep?'departure':'arrival';
    const displayIso = boardDisplayIso('air', now);
    const displayCtx = dayContext(displayIso);
    const rows=data.records
      .filter(r=>r.board==='air' && r.direction===direction && validRecord(r,displayIso))
      .map(r=>({...r,_time:effectiveTime(r,displayCtx)}))
      .sort((a,b)=>toMinutes(a._time)-toMinutes(b._time));
    if(!rows.length) return null;
    const lastMinute=toMinutes(rows[rows.length-1]._time);
    const tied=rows.filter(r=>toMinutes(r._time)===lastMinute);
    const places=[...new Set(tied.map(r=>String(r.dest||'').trim()).filter(Boolean))];
    return { time:rows[rows.length-1]._time, place:places.join('・')||'—', displayIso };
  }
  function lastRailMovement(now) {
    const displayIso = boardDisplayIso('rail', now);
    const displayCtx = dayContext(displayIso);
    const rows = data.records
      .filter(r => r.board === 'rail' && validRecord(r, displayIso))
      .map(r => ({ ...r, _time: effectiveTime(r, displayCtx) }))
      .sort((a,b)=>toMinutes(a._time)-toMinutes(b._time));
    if (!rows.length) return null;
    const last = rows[rows.length-1];
    return { time: last._time, dest: String(last.dest || '').trim() || '—', service: String(last.service || '').trim() || '', kind: String(last.kind || ''), direction:String(last.direction||''), displayIso };
  }

  // Approximate flight phase, not a tracked aircraft position.
  function airportApproximatePosition(r, departure, now) {
    const status=String(r.liveStatus||r.info||'');
    if(airportAdverseStatus(r.liveRaw||{status}) || /欠航|運休|取消|キャンセル/.test(status)) return '';
    const arrivalOrDeparture=padTime(r.liveChangedTime||r.time||'');
    if(!/^\d{2}:\d{2}$/.test(arrivalOrDeparture) || r.isNextDayStart) return '';
    if(departure){
      const minutesLeft=toMinutes(arrivalOrDeparture)-now.minutes;
      // No gate or aircraft assignment is known, so do not assert an exact berth.
      return minutesLeft>=0 && minutesLeft<=25 ? '松山空港 出発準備中（見込）' : '';
    }
    const raw=r.liveRaw||{};
    // Direct ADS-B aircraft coordinates take priority over time-derived estimates.
    const observation=Date.parse(String(raw.aircraftObservedAt||''));
    if(raw.aircraftPositionConfirmed===true && Number.isFinite(observation) &&
      Date.now()-observation>=-15000 && Date.now()-observation<=105000 &&
      /^(waiting|airborne|approaching)$/.test(String(raw.aircraftFlightPhase||''))) {
      return String(raw.aircraftPositionText||'');
    }
    // No coordinate fix means no claim about the aircraft's current location.
    if(raw.originDepartureVerified===true)return '';
    const origin=String(raw.originAirport||r.dest||'出発地').trim();
    const dep=padTime(raw.originDepartureActual||'');
    if(!/^\d{2}:\d{2}$/.test(dep)) return '';
    const progress=estimatedJourneyProgress(dep,arrivalOrDeparture,now,'');
    if(progress===null || /到着済み|ただいま到着/.test(status)) return '';
    const label=progress<0.15 ? `${origin}周辺` : progress<0.8 ? '航路中間' : '松山空港接近';
    // An official departure timestamp, when supplied, is not an ADS-B fix.
    return `${label}（時刻表による見込）`;
  }

  // Capture CSS animation phase before a LIVE row rebuild, so the same
  // airport/bus message does not jump to its first character once a minute.
  // A truly changed message is allowed to begin a fresh, infinite loop.
  function captureTransportScrollPhases(root) {
    const saved=new Map();
    if(!root)return saved;
    root.querySelectorAll('.overflow-scroll-track').forEach(track=>{
      const content=track.querySelector('.overflow-scroll-copy:not(.overflow-scroll-clone)');
      if(!content)return;
      const key=track.className+'|'+content.textContent;
      try{
        const animation=[...(track.getAnimations?.()||[])].find(a=>
          a.playState==='running' && Number.isFinite(Number(a.currentTime)));
        if(animation){
          if(!saved.has(key))saved.set(key,[]);
          saved.get(key).push(Number(animation.currentTime));
        }
      }catch(e){}
    });
    return saved;
  }
  function restoreTransportScrollPhases(root,saved) {
    if(!saved?.size)return;
    // The overflow observer attaches/recalculates widths on this frame.
    requestAnimationFrame(()=>{
      if(!root.isConnected)return;
      root.querySelectorAll('.overflow-scroll-track').forEach(track=>{
        const content=track.querySelector('.overflow-scroll-copy:not(.overflow-scroll-clone)');
        if(!content)return;
        const times=saved.get(track.className+'|'+content.textContent);
        if(!times?.length)return;
        const phase=times.shift();
        try{
          const animation=[...(track.getAnimations?.()||[])].find(a=>
            a.playState==='running' && Number.isFinite(Number(a.currentTime)));
          if(animation)animation.currentTime=phase;
        }catch(e){}
      });
    });
  }

  // Only an explicitly reported registration identifies a special-livery aircraft.
  // Timetable aircraft type, flight number and airline are NOT sufficient.
  // Registration must come from a positively identified aircraft, never a
  // route or schedule.  Only add aircraft with a published active livery.
  // References (checked 2026-11-11):
  // https://www.ana.co.jp/ja/jp/promotion/pokemonjet/
  // https://cad.www.ana.co.jp/ja/jp/domestic/theme/chiikawa-jet/
  // https://press.jal.co.jp/en/release/202604/009483.html
  // https://press.jal.co.jp/ja/release/202611/009804.html
  // Planned but NOT yet in service: JA56AN (Pokemon Blue). Do not label it
  // until the airline confirms service has started.
  const SPECIAL_AIRCRAFT_LIVERIES=Object.freeze({
    JA609A:'ちいかわジェット',
    JA819A:'ポケモンジェット（赤）',
    JA923A:'ポケモンジェット（緑）',
    JA339J:'JAL Jubilee Express',
    JA344J:'JAL トゥンクトゥンクJET',
    JA228J:'J-AIR創立30周年記念JET',
    JA58AN:'ふるさとJET',
    JA880A:'スターアライアンス塗装',
    JA10RJ:'ベガルタ仙台ジェット'
  });
  function verifiedAircraftRegistration(r){
    const raw=r.liveRaw||{};
    const identifiers=[raw.aircraftRegistration,raw.registration,raw.tailNumber,
      r.aircraftRegistration,r.registration].map(v=>String(v||'').trim().toUpperCase())
      .filter(v=>/^[A-Z0-9-]{4,12}$/.test(v));
    const unique=[...new Set(identifiers)];
    return unique.length===1?unique[0]:'';
  }
  function confirmedSpecialAircraftGuidance(r){
    const number=verifiedAircraftRegistration(r);
    const name=SPECIAL_AIRCRAFT_LIVERIES[number];
    return name?'特別塗装機「'+name+'」で運航':'';
  }
  // Cautious, DATE-BOUNDED visual hints from the 2026-11-12 06:23 JST
  // third-party aircraft-type schedule. These are NOT confirmed allocations.
  // Do not infer a specific registration from the type code alone.
  // Sources: https://www.tsuitachimochi.net/flights/operations?airline=ANA
  //          https://www.flightradar24.com/data/aircraft/ja609a
  //          https://www.flightradar24.com/data/aircraft/ja819a
  //          https://www.matsuyama-airport.co.jp/flight/haneda/
  // This hint expires after 2026-11-12 automatically. To extend it,
  // verify fresh model, origin position and flight schedule first.
  // Aircraft type alone cannot identify a special-livery registration.
  // Removed type-only guesses after ANA585 was identified as JA811A on 2026-11-12.
  // Verified live registrations and independently sourced dated plans still work.
  const SPECIAL_AIRCRAFT_POSSIBLE_FLIGHTS=Object.freeze({});
  // Daily seven-day plans are a separate, nonofficial data source.
  // Never turn a generic aircraft type (76P/78P) into an aircraft registration.
  const specialAircraftForecast={events:[],generatedAtJst:'',sourceChecks:{}};
  const SPECIAL_AIRCRAFT_FORECAST_URL=new URL(
    '../../data/special_aircraft_forecast.json',
    document.currentScript?.src || location.href).href;
  function currentSpecialAircraftForecast(now){
    const ts=Date.parse(String(specialAircraftForecast.generatedAtJst||''));
    const age=effectiveClockMs()-ts;
    if(!Number.isFinite(ts)||age< -86400000 || age>30*3600000)return [];
    return (Array.isArray(specialAircraftForecast.events)?specialAircraftForecast.events:[])
      .filter(e=>e && /^20\d\d-\d\d-\d\d$/.test(String(e.date||'')) &&
        e.date>=now.iso && (
          (e.evidence==='unofficial_aircraft_plan' && String(e.sourceUrl||'').startsWith('https://oyaji-photo.club/')) ||
          (e.evidence==='registration_flight_operations_prediction' && e.airline==='ANA' &&
           String(e.sourceUrl||'').startsWith('https://www.tsuitachimochi.net/flights/operations'))
        ) &&
        SPECIAL_AIRCRAFT_LIVERIES[e.registration]===e.livery);
  }
  function specialForecastMatchesRow(e,r){
    if(e.direction!==r.direction)return false;
    const p=parseAirService(r.service);
    if(p.airline!==e.airline||String(Number(p.number))!==String(Number(e.flightNumber)))return false;
    // Flight-number matching is not enough if the actual airport board
    // explicitly reports a different route than the published plan.
    const rawPlace=String(r.dest||'').trim();
    const expected=String(r.direction==='arrival'?e.origin:e.destination);
    const normal=x=>String(x||'').replace(/[()（）\s・]/g,'');
    const observed=normal(rawPlace), planned=normal(expected);
    if(observed && planned && !observed.includes(planned)&&!planned.includes(observed)){
      const alias=[['東京羽田','羽田'],['大阪伊丹','伊丹'],['札幌新千歳','新千歳']];
      if(!alias.some(([full,short])=>observed.includes(short)&&planned.includes(full) ||
          planned.includes(short)&&observed.includes(full)))return false;
    }
    return true;
  }
  function loadSpecialAircraftForecast(){
    return fetch(SPECIAL_AIRCRAFT_FORECAST_URL+'?t='+Date.now(),{cache:'no-store'})
      .then(res=>{if(!res.ok)throw new Error('Special forecast HTTP '+res.status);return res.json();})
      .then(json=>{
        if(json?.schemaVersion!==1||!Array.isArray(json.events))return;
        specialAircraftForecast.events=json.events;
        specialAircraftForecast.generatedAtJst=String(json.generatedAtJst||'');
        specialAircraftForecast.sourceChecks=json.sourceChecks||{};
        renderAll();
      }).catch(err=>{console.warn('Special-aircraft forecast unavailable',err);});
  }
  function possibleSpecialAircraftGuidance(r,now){
    if(!r || !now || r.isNextDayStart || verifiedAircraftRegistration(r))return '';
    const raw=r.liveRaw||{};
    const published=currentSpecialAircraftForecast(now).find(e=>e.date===now.iso &&
      specialForecastMatchesRow(e,r));
    if(published)return '特別塗装機「'+published.livery+'」（'+published.registration+
      '）飛来予定（非公式な機材予定・変更あり）';
    // Even an unrecognized reported registration overrides type-only speculation.
    if([raw.aircraftRegistration,raw.registration,raw.tailNumber,
      r.aircraftRegistration,r.registration].some(v=>String(v||'').trim()))return '';
    if(/欠航|運休|取消|キャンセル|到着済み|出発済み/.test(
      [r.liveStatus,r.info,raw.status,raw.changeText].map(v=>String(v||'')).join(' ')))return '';
    const p=parseAirService(r.service);
    if(p.airline!=='ANA')return '';
    const byDay=SPECIAL_AIRCRAFT_POSSIBLE_FLIGHTS[now.iso];
    const registration=byDay?.[r.direction]?.[String(Number(p.number))];
    const name=SPECIAL_AIRCRAFT_LIVERIES[registration];
    return name?'特別塗装機「'+name+'」（'+registration+'）の可能性あり（機体未確認・非公式予測）':'';
  }
  function renderAir(rows) {
    const root=$('air-rows');
    const oldScrollPhases=captureTransportScrollPhases(root);
    root.innerHTML='';
    const dep=currentDirection()==='departure';
    root.classList.remove('air-end');
    if(!rows.length){
      const now=japanNow(); const last=dep?lastAirMovement(now,true):null;
      root.classList.add('air-end');
      const mode=dep?'DEPARTURES — 出発便 —':'ARRIVALS — 到着便 —';
      const arrivalBoardState=dep?'':airportArrivalBoardState(now);
      const officialLiveAvailable=airportDataFresh() &&
        Array.isArray(slowLive.airport?.departures) &&
        !airportLiveHasPreviousDayStatuses(now);
      const timetableAvailable=data.records.some(r=>r.board==='air' &&
        r.direction===(dep?'departure':'arrival') &&
        validRecord(r,boardDisplayIso('air',now)));
      const msg=dep?(!officialLiveAvailable && !timetableAvailable
        ?'公式出発情報を取得・確認中':'本日の出発便は終了しました')
        :arrivalBoardState==='unverified'?'公式到着情報を取得・確認中'
        :arrivalBoardState==='pending'?'公式到着情報を確認中（終了未確定）'
        :now.minutes>=AIRPORT_ARRIVAL_CURFEW_MINUTES?'本日の到着便は終了しました'
        :'現在表示できる到着予定便はありません';
      const detail=dep && last ? `最終出発便：${last.place}行　${last.time}　出発済み` : (dep?'':japanNow().minutes>=AIRPORT_ARRIVAL_CURFEW_MINUTES
        ?'22:00以降も公式案内が未完了の便は引き続き表示'
        :'公式の当日到着案内を取得できた便のみ表示');
      root.innerHTML=`<div class="air-end-state"><div class="air-end-mode">✈ ${mode}</div><div class="air-end-message">${msg}</div>${detail?`<div class="air-end-detail">${detail}</div>`:''}</div>`;
    } else {
      const companyPc=document.documentElement.classList.contains('company-pc');
      const visibleRows=FREEWIFI_TV ? rows.slice(0,companyPc?11:10) : rows;
      visibleRows.forEach(r=>{
      const row=document.createElement('div');row.className=`row air-board-row${r.isFinal?' is-final':''}${dep&&isDepartSoon(r,japanNow())?' depart-soon':''}`;
      const p=parseAirService(r.service);
      const finalBadge=dep&&r.isFinal?badgeHtml('final','最終便'):'';
      const place=String(r.dest||'—');
      const firstBadge=r.isNextDayStart?badgeHtml('first',dep?'始発':'初便'):'';
      const publishedDestinationArrival=dep?padTime(
        r.destinationArrivalScheduled||r.liveRaw?.destinationArrivalScheduled||''):'';
      // Exact-match official timetable only; never fabricate an estimated ETA.
      const arrivalForDisplay=/^([01]\d|2[0-3]):[0-5]\d$/.test(publishedDestinationArrival)
        ? publishedDestinationArrival : '';
      const arrivalTimeBasis=String(r.liveRaw?.destinationArrivalTimezone||'')==='現地時刻'
        ? '（現地）' : '';
      const placeHtml=arrivalForDisplay
        ? `<span class="air-place-primary">${place} ${firstBadge}${finalBadge}</span><span class="air-arrival-scheduled">到着予定 ${arrivalForDisplay}${arrivalTimeBasis}</span>`
        : `${place} ${firstBadge}${finalBadge}`;
      const airlineName=airServiceHtml(r,p);

      const airlineKey=/ANA/i.test(p.airline)?'ana':/JAL/i.test(p.airline)?'jal':/IBEX/i.test(p.airline)?'ibex':/Jetstar/i.test(p.airline)?'jetstar':/チェジュ/i.test(p.airline)?'jeju':/エアプサン/i.test(p.airline)?'busan':/エバー/i.test(p.airline)?'eva':'other';
      row.classList.add(`airline-${airlineKey}`);
      const status=r.liveRaw?String(r.liveStatus||r.info||'').trim()
        :(airportLiveHasPreviousDayStatuses(japanNow())
          ?'時刻表（当日運航情報の更新待ち）'
          :String(r.liveStatus||r.info||'').trim());
      const changed=r.liveChangedTime||r.time;
      const scheduled=r.liveScheduled||r.time;
      const delta=Number(r.liveDelta);
      const adverse=airportAdverseStatus(r.liveRaw||{status});
      const guidanceBase=adverse?.detail||status||'—';
      let guidance=(Number.isFinite(delta)&&delta!==0 && !new RegExp(`[+-]${Math.abs(delta)}分`).test(guidanceBase))
        ? `${guidanceBase}　${delta>0?'遅れ':'早着'} ${delta>0?'+':''}${delta}分`
        : guidanceBase;

      if(!dep&&!adverse?.terminal){
        const raw=r.liveRaw||{};
        const originAirport=String(raw.originDepartureAirport||raw.originAirport||'').trim();
        const scheduledOrigin=padTime(raw.originDepartureScheduled||'');
        const actualOrigin=padTime(raw.originDepartureVerified || raw.originDepartureConfirmed ? raw.originDepartureActual : '');
        if(originAirport && actualOrigin){
          const prefix=scheduledOrigin && actualOrigin===scheduledOrigin ? '定刻通り ' : '';
          const originInfo=`${prefix}${actualOrigin}に${originAirport}を出発`;
          guidance = guidance && guidance!=='—' ? `${guidance}　｜　${originInfo}` : originInfo;
        } else if(raw.originDepartureVerified===true && raw.originDepartureStatus==='出発済み'){
          const originInfo=`${originAirport||'出発空港'}から出発済み（公式確認）`;
          guidance = guidance && guidance!=='—' ? `${guidance}　｜　${originInfo}` : originInfo;
        } else if(originAirport && scheduledOrigin){
          const originInfo=`${originAirport} ${scheduledOrigin}発（予定時刻）`;
          guidance = guidance && guidance!=='—' ? `${guidance}　｜　${originInfo}` : originInfo;
        }
      }
      const confirmedLivery=adverse?.terminal?'':confirmedSpecialAircraftGuidance(r);
      const possibleLivery=(confirmedLivery||adverse?.terminal)?'':possibleSpecialAircraftGuidance(r,japanNow());
      const specialLivery=confirmedLivery||possibleLivery;
      if(specialLivery)guidance=guidance&&guidance!=='—'
        ?guidance+'　｜　'+specialLivery:specialLivery;
      const approx=airportApproximatePosition(r,dep,japanNow());
      if(approx) guidance=guidance && guidance!=='—' ? `${guidance}　｜　${approx}` : approx;
      // Only the unconfirmed special-livery hint blinks. All ordinary flight
      // status text and verified livery messages remain stable.
      const guidanceHtml=possibleLivery
        ? guidance.replace(possibleLivery,
            '<span class="air-livery-possible">'+possibleLivery+'</span>')
        : guidance;
      const guidanceAlert=!!adverse||/遅|欠航|運休|変更|受付|保安|搭乗|まもなく|到着/.test(guidance);
      const statusClass=`cell air-guidance${guidanceAlert?' air-guidance-alert':''}${guidance.length>14?' long-status':''}`;
      const deltaHtml=Number.isFinite(delta)&&delta!==0?`<span class="air-delay-minutes ${delta<0?'air-early':''}">${delta>0?'+':''}${delta}分</span>`:'';
      const timeHtml=changed!==scheduled
        ?`<div class="air-time-wrap air-time-changed"><span class="scheduled-time-row"><span class="scheduled-label">定刻</span><span class="scheduled-time">${scheduled}</span><span class="air-time-arrow">→</span></span><span class="live-time changed">${changed}</span></div>`
        :`<div class="air-time-wrap"><span class="live-time">${changed}</span></div>`;
      row.innerHTML=`
        <div class="cell air-service-cell">
          <span class="airline-strip" aria-hidden="true"></span>
          <div class="service-wrap airline-service-wrap">${airlineName}</div>
        </div>
        <div class="cell main air-place">${placeHtml}</div>
        <div class="cell time air-board-time">${timeHtml}</div>
        <div class="${statusClass}">${delayBadge(r,'air')}${overflowScrollHtml(guidanceHtml,'air-status-scroll')}</div>`;
      root.appendChild(row);
      });
    }
    activatePanelOverflow(root); restoreScroll('air'); attachScrollMemory('air');
    restoreTransportScrollPhases(root,oldScrollPhases);
  }

  const BUS_JOINT_OPERATORS = {
    jr_osaka: 'JR四国バス / 西日本JRバス',
    jr_takamatsu: 'JR四国バス / 伊予鉄バス / 四国高速バス',
    jr_takamatsu_new: 'JR四国バス / 伊予鉄バス / 四国高速バス',
    iyo_city_takamatsu_sep: 'JR四国バス / 伊予鉄バス / 四国高速バス',
    iyo_city_takamatsu_oct: 'JR四国バス / 伊予鉄バス / 四国高速バス',
    bus_tokushima: 'JR四国バス / 伊予鉄バス / 徳島バス',
    jr_tokushima_new: 'JR四国バス / 伊予鉄バス / 徳島バス',
    iyo_city_tokushima_sep: 'JR四国バス / 伊予鉄バス / 徳島バス',
    iyo_city_tokushima_oct: 'JR四国バス / 伊予鉄バス / 徳島バス',
    bus_okayama: '伊予鉄バス / 両備バス / 下電バス',
    bus_kochi: '伊予鉄バス / とさでん交通',
    iyo_city_osaka: '伊予鉄バス / 阪急観光バス',
    iyo_city_osaka_arrival: '伊予鉄バス / 阪急観光バス',
    nagoya: 'JR四国バス / JR東海バス / 伊予鉄バス / 名鉄バス',
    iyo_city_nagoya: 'JR四国バス / JR東海バス / 伊予鉄バス / 名鉄バス',
    iyo_city_fukuoka: '伊予鉄バス / 伊予鉄南予バス / せとうちバス',
    iyotetsu_tokyo_202609: '伊予鉄バス / 西東京バス'
  };
  const BUS_REPRESENTATIVE_OPERATOR = {
    jr_osaka: 'JR四国バス',
    jr_takamatsu: '伊予鉄バス',
    jr_takamatsu_new: '伊予鉄バス',
    iyo_city_takamatsu_sep: '伊予鉄バス',
    iyo_city_takamatsu_oct: '伊予鉄バス',
    bus_tokushima: '伊予鉄バス',
    jr_tokushima_new: '伊予鉄バス',
    iyo_city_tokushima_sep: '伊予鉄バス',
    iyo_city_tokushima_oct: '伊予鉄バス',
    bus_okayama: '伊予鉄バス',
    iyo_city_okayama: '伊予鉄バス',
    bus_kochi: '伊予鉄バス',
    iyo_city_osaka: '伊予鉄バス',
    iyo_city_osaka_arrival: '伊予鉄バス',
    nagoya: '伊予鉄バス',
    iyo_city_nagoya: '伊予鉄バス',
    iyo_city_fukuoka: '伊予鉄バス',
    iyotetsu_tokyo_202609: '伊予鉄バス'
  };
  function busOperatorLabel(r) {
    if (r.actualOperator) return r.actualOperator;
    const representative=BUS_REPRESENTATIVE_OPERATOR[r.source];
    if (representative) return representative;
    const raw=String(r.service||'').trim();
    // Operator badges show the company name only. The Imabari service name
    // includes its route description, which exceeds the fixed operator column.
    // Keep 今治桟橋 / 宮浦港 and the via-route in the destination cells.
    if (r.source==='setouchi_omishima' && raw==='せとうちバス（今治・松山特急）')
      return 'せとうちバス';
    // Last safety net: never render a row of multiple operator logos.
    if (/\s*\/\s*/.test(raw)) {
      const first=raw.split(/\s*\/\s*/).filter(Boolean)[0]||'';
      return BUS_OPERATOR_TOKEN[first]||first;
    }
    return raw;
  }
  const BUS_OPERATOR_TOKEN = {
    'JR四国':'JR四国バス','伊予鉄':'伊予鉄バス','四国高速':'四国高速バス','名鉄':'名鉄バス',
    'JR東海':'JR東海バス','南予':'伊予鉄南予バス','せとうち':'せとうちバス','西日本JR':'西日本JRバス',
    '阪急観光':'阪急観光バス'
  };
  function busOperatorParts(r) {
    const raw=String(busOperatorLabel(r)||'').trim();
    if (!raw) return ['—'];
    const parts=raw.split(/\s*\/\s*/).filter(Boolean).map(x=>BUS_OPERATOR_TOKEN[x]||x);
    return parts;
  }
  function operatorLogoImage(kind, cls, label, src, fallback) {
    return `<span class="${kind}-mini-logo ${cls} brand-logo-image no-auto-scroll" title="${label}">
      <span class="brand-logo-fallback">${fallback}</span>
      <img src="${src}" alt="${label}" loading="eager" referrerpolicy="no-referrer">
    </span>`;
  }

  function busMiniLogo(name) {
    // Bus operator badges use Japanese company names only: no English
    // wordmarks, Romanized taglines or separate Latin headings.
    // Keep each company's existing visual colour through the logo class.
    const raw=String(name||'').trim();
    const names={
      'WILLER EXPRESS':'ウィラーエクスプレス',
      'KOTOBUS':'琴平バス',
      'SHINKI BUS':'神姫バス',
      'TOKUBUS':'徳島バス',
      'SHIMODEN':'下電バス',
      'IYOTETSU':'伊予鉄バス'
    };
    const n=names[raw]||raw||'—';
    const styles={
      '伊予鉄バス':'iyo','伊予鉄南予バス':'nanyo',
      'JR四国バス':'jrshikoku','西日本JRバス':'jrwest',
      'JR東海バス':'jrtokai','四国高速バス':'shikoku',
      '徳島バス':'tokushima','下電バス':'shimoden',
      'とさでん交通':'tosaden','阪急観光バス':'hankyu',
      '名鉄バス':'meitetsu','せとうちバス':'setouchi',
      '西東京バス':'nishitokyo','ウィラーエクスプレス':'willer',
      '宇和島自動車':'uwajima','本四バス':'honshi',
      '琴平バス':'kotobus','神姫バス':'shinki',
      'しまなみバス':'shimanami','両備バス':'ryobi',
      '中国バス':'chugoku'
    };
    const theme=styles[n]||'generic';
    return `<span class="bus-mini-logo bus-logo-${theme} brand-logo-custom bus-logo-japanese no-auto-scroll" title="${n}"><span class="brand-word">${n}</span></span>`;
  }
  function busOperatorHtml(r) {
    const parts=busOperatorParts(r);
    return `<div class="operator-wrap bus-logo-group">${parts.map(busMiniLogo).join('')}</div>`;
  }
  function splitDestinationLines(text) {
    let s=String(text||'').replace(/（オレンジフェリー連絡）/g,'').replace(/\s+/g,' ').trim();
    if (!s) return ['—'];

    // 「○○経由 △△」は終着を先に大きく、経由を2段目に出す。
    const via=s.match(/^(.*?経由)\s+(.+)$/);
    if (via) return [via[2],via[1]];
    if (s.length<=11) return [s];

    const par=s.indexOf('（');
    if (par>3) return [s.slice(0,par),s.slice(par)];

    const parts=s.split('・').filter(Boolean);
    if (parts.length>=3) {
      const lines=[];
      for (const part of parts) {
        const last=lines[lines.length-1];
        if (last && `${last}・${part}`.length<=10 && lines.length<=2) lines[lines.length-1]=`${last}・${part}`;
        else if (lines.length<3) lines.push(part);
        else lines[2]=`${lines[2]}・${part}`;
      }
      return lines;
    }
    if (parts.length===2) return parts;
    return [s];
  }
  function overflowScrollHtml(text, extraClass='') {
    return `<span class="overflow-scroll ${extraClass}"><span class="overflow-scroll-track"><span class="overflow-scroll-copy">${text||'—'}</span></span></span>`;
  }
  const overflowObserver = typeof ResizeObserver !== 'undefined'
    ? new ResizeObserver(entries => {
        entries.forEach(entry => syncOverflowBox(entry.target));
      })
    : null;

  function syncOverflowBox(box) {
    if(!box || !box.isConnected) return;
    const track=box.querySelector(':scope > .overflow-scroll-track');
    if(!track) return;

    let copy=track.querySelector(':scope > .overflow-scroll-copy:not(.overflow-scroll-clone)');
    if(!copy){
      copy=document.createElement('span');
      copy.className='overflow-scroll-copy';
      while(track.firstChild) copy.appendChild(track.firstChild);
      track.appendChild(copy);
    }

    const clone=track.querySelector(':scope > .overflow-scroll-clone');
    const boxWidth=box.getBoundingClientRect().width;
    const copyWidth=Math.max(copy.scrollWidth,copy.getBoundingClientRect().width);
    if(!(boxWidth>0) || !(copyWidth>0)) return;

    const overflowPx=Math.max(0,copyWidth-boxWidth);
    const over=overflowPx>2;

    if(over){
      if(!clone){
        const dup=copy.cloneNode(true);
        dup.classList.add('overflow-scroll-clone');
        dup.setAttribute('aria-hidden','true');
        track.appendChild(dup);
      }
      const gap=32;
      const distance=Math.ceil(copyWidth+gap);
      // Readable, constant velocity regardless of text length. Never shrink
      // a longer message into the old 22s window; it must reach its last glyph.
      const duration=box.classList.contains('port-guidance-scroll')
        ? Math.max(12,distance/28) : Math.max(9,distance/28);
      if(box.style.getPropertyValue('--overflow-distance')!==`${distance}px`) {
        box.style.setProperty('--overflow-distance',`${distance}px`);
      }
      if(box.style.getPropertyValue('--overflow-duration')!==`${duration.toFixed(1)}s`) {
        box.style.setProperty('--overflow-duration',`${duration.toFixed(1)}s`);
      }
      box.classList.add('is-overflow');
    } else {
      if(clone) clone.remove();
      box.classList.remove('is-overflow');
      box.style.removeProperty('--overflow-distance');
      box.style.removeProperty('--overflow-duration');
    }
  }

  function activateOverflowScroll(root=document) {
    const boxes=[...root.querySelectorAll('.overflow-scroll')];
    boxes.forEach(box => {
      syncOverflowBox(box);
      if(overflowObserver && !box.dataset.overflowObserved){
        overflowObserver.observe(box);
        box.dataset.overflowObserved='1';
      }
    });
    // Measure again after grid/flex/layout and webfont calculations settle.
    requestAnimationFrame(()=>boxes.forEach(syncOverflowBox));
    setTimeout(()=>boxes.filter(box=>box.isConnected).forEach(syncOverflowBox),120);
  }

  // Common rule: readable text stays still; only text that actually exceeds its box scrolls.
  function activatePanelOverflow(root=document) {
    const selector = [
      '.rail-primary .rail-service .kindtxt',
      '.rail-primary .cell.main',
      '.cell.main.air-place',
      '.service-wrap .name',
      '.service-wrap .code',
      '.bus-destination-line',
      '.bus-via-line',
      '.bus-place-scroll',
      '.bus-terminal-time',
      '.arrival-terminal',
      '.arrival-continuation',
      '.arrival-departure-time',
      '.bus-estimated-position',
      '.port-dest-main',
      '.port-via-line',
      '.port-arrival-line',
      '.port-route',
      '.port-estimated-position',
      '.air-status'
    ].join(',');

    root.querySelectorAll(selector).forEach(el => {
      if (el.closest('.marquee')) return;
      if (el.classList.contains('overflow-scroll')) return;
      if (el.querySelector(':scope > .overflow-scroll')) return;
      if (el.classList.contains('port-route') && el.querySelector('.port-dest-wrap')) return;
      // Ferry destinations and via-port labels are short: keep the whole left column stationary.
      if (el.closest('.panel-port .port-route-main')) return;
      if (el.classList.contains('air-status') && el.querySelector('.overflow-scroll')) return;
      if (el.classList.contains('no-auto-scroll')) return;
      // The JR limited-express service name must stay fixed. Widen its first
      // grid column rather than turning the name into a moving ticker.
      if (el.matches('.rail-primary .rail-service.limited .kindtxt')) return;
      if (el.closest('.bus-mini-logo')) return;
      if (el.closest('.ferry-service-wrap')) return;

      const wrap=document.createElement('span');
      wrap.className='overflow-scroll auto-overflow';
      const track=document.createElement('span');
      track.className='overflow-scroll-track';
      const copy=document.createElement('span');
      copy.className='overflow-scroll-copy';
      while(el.firstChild) copy.appendChild(el.firstChild);
      track.appendChild(copy);
      wrap.appendChild(track);
      el.appendChild(wrap);
    });

    activateOverflowScroll(root);
  }

  function busDestinationParts(r) {
    const raw=String(busDisplayDestination(r)||'').replace(/\s+/g,' ').trim();
    let destination=raw || '—';
    let via='';
    const viaDest=raw.match(/^(.*?経由)\s+(.+)$/);
    if(viaDest){ via=viaDest[1].trim(); destination=viaDest[2].trim(); }
    const info=String(r.info||'').replace(/\s+/g,' ').trim();
    if(/経由/.test(info)) via=info;
    destination=destination.replace(/\s*行$/,'');
    return {destination,via};
  }
  function busDestinationHtml(r,badges='') {
    const p=busDestinationParts(r);
    const first='<span class="dest-line bus-destination-line">'+p.destination+' 行'+(badges?' '+badges:'')+'</span>';
    const second=p.via
      ? '<span class="bus-via-line">'+overflowScrollHtml(p.via,'bus-via-scroll')+'</span>'
      : '';
    return first+second;
  }
  function busArrivalContinuationLabel(r) {
    if (!r.continueTo) return '';
    const time = r.continueArrival ? ` ${r.continueNextDay ? '翌' : ''}${r.continueArrival}頃予定` : '';
    return `終着 ${r.continueTo}${time}`;
  }
  function busDisplayDestination(r) {
    return r.displayDest || r.dest || '';
  }
  function busTerminalName(r) {
    const d=String(busDisplayDestination(r)||r.dest||'').replace(/（.*?）/g,'').trim();
    const via=d.match(/経由\s+(.+)$/);
    if (via) return via[1].trim();
    const parts=d.split('・').map(x=>x.trim()).filter(Boolean);
    return parts[parts.length-1] || d || '終着';
  }
  function busTerminalArrivalLabel(r) {
    if (r.terminalNote) return `終着 ${r.terminalNote.replace(/着$/, '着予定')}`;
    const terminal=busTerminalName(r);
    if (r.terminalArrival) return `終着 ${terminal} ${r.terminalArrivalNextDay ? '翌' : ''}${r.terminalArrival}予定`;
    const t = addMinutes(r.time, busTravelMinutes(r.dest));
    const nextDay = toMinutes(t) < toMinutes(r.time);
    return `終着 ${terminal} ${nextDay ? '翌' : ''}${t}頃予定`;
  }

  function lastBusMovement(now, dep) {
    const list = getBoardRecords('bus', now).slice().sort((a,b)=>rMinutes(a)-rMinutes(b));
    if (!list.length) return null;
    const last = list[list.length-1];
    if (dep) {
      return {
        time: last.time,
        place: busDisplayDestination(last) || last.dest || '—',
        operator: busOperatorParts(last).join('・')
      };
    }
    return {
      time: last.arrivalTerminalTime || last.time,
      place: last.origin || last.dest || '—',
      terminal: last.arrivalTerminal || '松山',
      operator: busOperatorParts(last).join('・')
    };
  }

  function busBoardingPlaceHtml(r) {
    const raw=String(r.stopText||r.stop||'松山市駅').replace(/発$/,'').trim();
    const stop=raw || '松山市駅';
    return `<span class="bus-place-text">${stop}</span>`;
  }

  function busEhimeRoute(r) {
    const src=String(r.source||'');
    const dest=String(r.dest||'');
    const info=String(r.info||'');
    const stop=String(r.stop||'');
    const start=String(r.originStartName||'').trim();
    const startTime=String(r.originStartTime||'').trim();
    const parts=[];

    if (start && startTime && start!==stop) {
      parts.push(`始発 ${start} ${startTime}`);
    }

    if (/jr_osaka/.test(src)) {
      parts.push('大街道','松山インター口','川内インター');
      if(info) parts.push(...info.split('・').filter(Boolean));
    } else if (/orange_ferry_shuttle/.test(src)) {
      const timed=[...info.matchAll(/(松山市駅|松山IC口|川内IC)(\d{1,2}:\d{2})/g)]
        .map(m=>`${m[1]} ${m[2]}`);
      if (timed.length) parts.push(...timed);
    } else if (/koto/.test(src)) {
      parts.push('三島川之江IC','コトバスステーション鳴門IC（乗換）');
    } else if (/willer_202609/.test(src)) {
      parts.push('神戸三宮','USJ','大阪梅田');
    } else if (/iyotetsu_misaki/.test(src)) {
      parts.push('伊予市','中山','内子','大洲','八幡浜駅前','八幡浜港','伊方');
    } else if (/uwajima_bus_matsuyama/.test(src)) {
      if (/大洲/.test(info)) parts.push('大洲');
      if (/卯之町/.test(info)) parts.push('卯之町');
      if (/吉田/.test(info)) parts.push('吉田');
      if (/城辺/.test(dest) || /宇和島経由/.test(info)) parts.push('宇和島');
    } else if (/setouchi_omishima/.test(src)) {
      parts.push('奥道後','玉川','今治');
    } else if (/iyotetsu_niihama/.test(src)) {
      if (stop==='JR松山駅') parts.push('松山市駅');
      parts.push('大街道','新久米','四国がんセンター','横河原','川内','西条駅前');
    } else if (/iyotetsu_tokyo|iyo_city_fukuoka/.test(src) || /東京|横浜|福岡/.test(dest)) {
      parts.push('余戸南インター','松山インター口','川内インター');
      if (/福岡/.test(dest)) parts.push('今治桟橋','今治駅前');
    } else if (/jr_osaka|takamatsu|tokushima|kochi|okayama|nagoya|iyo_city_(?:osaka|takamatsu|tokushima|kochi|okayama|nagoya)/.test(src)
      || /大阪|京都|神戸|高松|徳島|高知|岡山|名古屋/.test(dest)) {
      if (stop==='JR松山駅') parts.push('松山市駅');
      parts.push('松山インター口');
      if(!(/^(?:nagoya|iyo_city_nagoya)$/.test(src)&&['19:40','19:48'].includes(r.time)))parts.push('川内インター');
    } else if (/新尾道|福山/.test(dest)) {
      parts.push('松山インター口','川内インター','来島海峡BS','大島BS');
    }

    const seen=new Set();
    const cleaned=parts.filter(x=>{
      const k=String(x).replace(/\s+/g,' ').trim();
      if(!k || seen.has(k)) return false;
      seen.add(k); return true;
    });
    return cleaned.join(' → ');
  }

  function busBoardingSubline(r) {
    return busEhimeRoute(r);
  }

  // Stops and times from published operator timetables. Neither
  // scheduled passage nor a time between stops confirms actual position.
  const BUS_INBOUND_CHECKPOINTS={"iyo_city_osaka_arrival":{"names":["京都駅八条口","名神大山崎","名神高槻","大阪梅田（阪急三番街）","新大阪","千里ニュータウン","千里中央","宝塚インター","有馬温泉","西宮北インター","川内インター","松山インター口","余戸南インター","松山市駅","大街道","松山室町営業所"],"times":{"08:50":["","","","08:50","","","","","","","13:30","13:40","13:46","14:00","","14:05"],"12:00":["","","","12:00","","","","","","","17:02","17:12","17:18","17:32","17:37","17:47"],"13:50":["","","","13:50","14:00","14:11","","14:30","14:46","","18:49","18:59","19:05","19:20","19:25","19:35"],"14:10":["14:10","14:30","14:39","16:00","","","","","","","20:40","20:50","20:56","21:10","21:15","21:25"],"17:10":["","","","17:10","","","","","","","21:50","22:00","22:05","22:15","22:20","22:30"],"21:00":["21:00","21:20","21:29","22:40","22:50","23:01","23:11","23:30","","23:41","04:55","05:10","05:15","05:25","05:30","05:40"],"23:10":["","","","23:10","23:20","23:31","23:41","00:00","","00:11","05:46","05:56","06:01","06:15","06:20","06:40"]}},"iyotetsu_kobe_official_in":{"names":["高速舞子","川内インター","松山インター口","松山市駅"],"times":{"07:20":["07:50","11:07","11:17","11:32"],"08:15":["08:45","12:02","12:12","12:27"],"10:20":["10:50","14:07","14:17","14:32"],"14:20":["14:50","18:07","18:17","18:32"],"16:20":["16:50","20:07","20:17","20:32"],"18:20":["18:50","22:07","22:17","22:32"]}},"tokushima_official_in":{"names":["三好BS（吉野川SA）","三島川之江IC","川内インター","松山インター口","大街道","松山市駅","JR松山駅"],"times":{"08:00":["09:24","09:53","10:42","10:52","11:12","11:20","11:28"],"09:40":["11:04","11:33","12:22","12:32","12:52","13:00","13:08"],"12:20":["13:44","14:13","15:02","15:12","15:32","15:40","15:48"],"15:20":["16:44","17:13","18:02","18:12","18:32","18:40","18:48"],"17:00":["18:24","18:53","19:42","19:52","20:12","20:20","20:28"],"18:40":["20:04","20:33","21:22","21:32","21:52","22:00","22:08"]}},"takamatsu_official_in":{"names":["高速観音寺","川内インター","松山インター口","松山市駅","JR松山駅"],"times":{"07:45":["08:39","09:49","09:59","10:27","10:35"],"08:45":["09:39","10:49","10:59","11:27","11:35"],"09:45":["10:39","11:49","11:59","12:27","12:35"],"11:05":["11:59","13:09","13:19","13:47","13:55"],"12:40":["","","14:42","14:57","15:05"],"13:15":["14:09","15:19","15:29","15:57","16:05"],"14:45":["15:39","16:49","16:59","17:27","17:35"],"16:05":["16:59","18:09","18:19","18:47","18:55"],"17:05":["","","19:07","19:22","19:30"],"18:20":["19:14","20:24","20:34","21:02","21:10"],"19:20":["20:14","21:24","21:34","22:02","22:10"],"20:20":["21:14","22:24","22:34","23:02","23:10"]}}};
  // Official Matsuyama Express / Keihanshin Dream inbound timetable.
  // Stops not called at by a particular service are intentionally blank.
  // Source: https://www.jr-shikokubus.co.jp/businfo/matsuyama_ex/osaka.html
  // These are scheduled stop/departure times, not live vehicle sightings.
  BUS_INBOUND_CHECKPOINTS.jr_kansai_official_in={
    names:['JR大阪駅','JRなんば駅','三宮バスターミナル','高速観音寺',
      '三島川之江インター','川内インター','松山インター口','天山橋',
      '大街道','JR松山駅'],
    times:{"06:30":["","06:45","07:35","","11:01","11:54","12:06","12:10","12:23","12:31"],"08:00":["","08:15","09:05","","12:31","13:24","13:36","13:40","13:53","14:01"],"10:10":["","10:25","11:14","","14:40","15:29","15:39","15:45","15:59","16:08"],"11:40":["","11:55","12:44","","16:10","16:59","17:09","17:15","17:29","17:38"],"13:20":["","13:35","14:24","","17:57","18:50","19:02","19:06","19:19","19:27"],"12:50":["14:20","14:35","15:24","18:15","18:40","19:29","19:39","19:45","19:59","20:08"],"15:20":["","15:35","16:24","","19:50","20:43","20:55","20:59","21:12","21:20"],"16:25":["","16:40","17:29","","21:04","21:54","22:04","22:10","22:24","22:33"],"17:55":["","18:10","18:59","","22:30","23:23","23:35","23:39","23:52","00:00"],"21:20":["22:40","22:55","23:44","","","05:05","05:15","05:19","05:32","05:40"]}
  };
  // Official inbound stop timetable extensions (IYOTETSU, checked 2026-10-11).
  // Blank times mean the bus does NOT serve the stop. Not live vehicle fixes.
  // Sources: https://www.iyotetsu.co.jp/kousoku/kochi.html
  // https://www.iyotetsu.co.jp/kousoku/okayama.html
  // https://www.iyotetsu.co.jp/kousoku/hiroshima.html
  // https://www.iyotetsu.co.jp/kousoku/nagoya.html
  // https://www.iyotetsu.co.jp/kousoku/fukuoka.html
  // https://www.iyotetsu.co.jp/kousoku/tokushima.html
  Object.assign(BUS_INBOUND_CHECKPOINTS,{
    "kochi_official_in": {
      "names": [
        "はりまや橋",
        "一宮バスターミナル",
        "三島川之江インター",
        "川内インター",
        "松山インター口",
        "松山市駅",
        "大街道",
        "JR松山駅"
      ],
      "times": {
        "07:30": [
          "07:35",
          "07:48",
          "08:37",
          "09:27",
          "09:37",
          "09:52",
          "10:04",
          "10:11"
        ],
        "11:45": [
          "11:50",
          "12:02",
          "",
          "",
          "13:46",
          "14:01",
          "14:13",
          "14:20"
        ],
        "15:30": [
          "15:35",
          "15:47",
          "",
          "",
          "17:31",
          "17:46",
          "17:58",
          "18:05"
        ],
        "19:30": [
          "19:35",
          "19:48",
          "20:37",
          "21:27",
          "21:37",
          "21:52",
          "22:04",
          "22:11"
        ]
      }
    },
    "okayama_official_in": {
      "names": [
        "津高",
        "有城南",
        "鷲羽山北",
        "川内インター",
        "松山インター口",
        "大街道",
        "松山市駅",
        "JR松山駅"
      ],
      "times": {
        "08:00": [
          "08:15",
          "08:32",
          "08:44",
          "10:51",
          "11:01",
          "11:21",
          "11:29",
          "11:37"
        ],
        "11:10": [
          "11:25",
          "11:42",
          "11:54",
          "13:51",
          "14:01",
          "14:21",
          "14:29",
          "14:37"
        ],
        "14:50": [
          "15:05",
          "15:22",
          "15:34",
          "17:31",
          "17:41",
          "18:01",
          "18:09",
          "18:17"
        ],
        "17:20": [
          "17:35",
          "17:52",
          "18:04",
          "20:01",
          "20:11",
          "20:31",
          "20:39",
          "20:47"
        ]
      }
    },
    "kirara_official_in": {
      "names": [
        "新尾道駅",
        "向東BS",
        "向島BS",
        "因島大橋",
        "因島重井BS",
        "瀬戸田BS",
        "瀬戸田PA",
        "大島BS",
        "来島海峡BS",
        "川内インター",
        "松山インター口",
        "松山市駅"
      ],
      "times": {
        "08:30": ["09:05","09:17","09:20","09:24","09:27","09:33","09:38","09:52","10:03","10:50","11:00","11:15"],
        "14:20": ["14:50","15:02","15:05","15:09","15:12","15:18","15:23","15:37","15:48","16:35","16:45","17:00"],
        "10:30": [
          "11:00",
          "11:12",
          "11:15",
          "11:19",
          "11:22",
          "11:28",
          "11:33",
          "11:47",
          "11:58",
          "12:45",
          "12:55",
          "13:10"
        ],
        "16:40": [
          "17:15",
          "17:27",
          "17:30",
          "17:34",
          "17:37",
          "17:43",
          "17:48",
          "18:02",
          "18:13",
          "19:00",
          "19:10",
          "19:25"
        ]
      }
    },
    "iyotetsu_tokyo_official_in": {
      names:['横浜駅西口','川内インター','松山インター口','余戸南インター','松山市駅'],
      times:{'19:50':['20:50','07:20','07:30','07:35','07:55']}
    },
    "nagoya_official_in_202702": {
      names:['松茂（徳島とくとくターミナル）','徳島駅','高松中央インターBT','高松駅高速BT','松山インター口','大街道','松山市駅','JR松山駅'],
      times:{'23:10':['04:35','04:50','05:53','06:14','08:25','08:40','08:47','08:55']}
    },
    "nagoya_official_in": {
      "names": [
        "松茂（徳島とくとくターミナル）",
        "徳島駅",
        "高松中央インターBT",
        "高松駅高速BT",
        "三島川之江インター",
        "川内インター",
        "松山インター口",
        "大街道",
        "松山市駅",
        "JR松山駅"
      ],
      "times": {
        "23:10": [
          "04:35",
          "04:50",
          "05:57",
          "06:17",
          "07:26",
          "08:18",
          "08:29",
          "08:47",
          "08:55",
          "09:03"
        ]
      }
    },
    "fukuoka_official_in": {
      "names": [
        "博多バスターミナル",
        "小倉駅前",
        "今治駅前",
        "今治桟橋",
        "川内インター",
        "松山インター口",
        "余戸南インター",
        "松山市駅"
      ],
      "times": {
        "21:10": [
          "21:30",
          "22:45",
          "05:50",
          "05:55",
          "06:55",
          "07:05",
          "07:10",
          "07:25"
        ]
      }
    },
    "tokushima_official_in": {
      "names": [
        "徳島大学前",
        "鈴江",
        "土成BS",
        "脇町BS",
        "三好BS（吉野川SA）",
        "三島川之江インター",
        "川内インター",
        "松山インター口",
        "大街道",
        "松山市駅",
        "JR松山駅"
      ],
      "times": {
        "08:00": [
          "08:03",
          "08:06",
          "08:30",
          "08:48",
          "09:24",
          "09:53",
          "10:42",
          "10:52",
          "11:12",
          "11:20",
          "11:28"
        ],
        "09:40": [
          "09:43",
          "09:46",
          "10:10",
          "10:28",
          "11:04",
          "11:33",
          "12:22",
          "12:32",
          "12:52",
          "13:00",
          "13:08"
        ],
        "12:20": [
          "12:23",
          "12:26",
          "12:50",
          "13:08",
          "13:44",
          "14:13",
          "15:02",
          "15:12",
          "15:32",
          "15:40",
          "15:48"
        ],
        "15:20": [
          "15:23",
          "15:26",
          "15:50",
          "16:08",
          "16:44",
          "17:13",
          "18:02",
          "18:12",
          "18:32",
          "18:40",
          "18:48"
        ],
        "17:00": [
          "17:03",
          "17:06",
          "17:30",
          "17:48",
          "18:24",
          "18:53",
          "19:42",
          "19:52",
          "20:12",
          "20:20",
          "20:28"
        ],
        "18:40": [
          "18:43",
          "18:46",
          "19:10",
          "19:28",
          "20:04",
          "20:33",
          "21:22",
          "21:32",
          "21:52",
          "22:00",
          "22:08"
        ]
      }
    }
  });

  // Supplement Takamatsu inbound with early city stops and exact
  // operator-specific stop skipping; earlier table covered only the highway.
  // https://www.iyotetsu.co.jp/kousoku/takamatsu.html (2026-10-01 timetable)
  BUS_INBOUND_CHECKPOINTS.takamatsu_official_in={
    "names": [
      "県庁通り",
      "ゆめタウン高松",
      "高松西インター北",
      "高速観音寺",
      "三島川之江インター",
      "川内インター",
      "松山インター口",
      "松山市駅",
      "JR松山駅"
    ],
    "times": {
      "07:45": [
        "07:49",
        "07:56",
        "08:06",
        "08:39",
        "08:53",
        "09:49",
        "09:59",
        "10:27",
        "10:35"
      ],
      "08:45": [
        "08:49",
        "08:56",
        "09:06",
        "09:39",
        "",
        "10:49",
        "10:59",
        "11:27",
        "11:35"
      ],
      "09:45": [
        "09:49",
        "09:56",
        "10:06",
        "10:39",
        "",
        "11:49",
        "11:59",
        "12:27",
        "12:35"
      ],
      "11:05": [
        "11:09",
        "11:16",
        "11:26",
        "11:59",
        "",
        "13:09",
        "13:19",
        "13:47",
        "13:55"
      ],
      "12:40": [
        "12:44",
        "12:51",
        "13:01",
        "",
        "",
        "",
        "14:42",
        "14:57",
        "15:05"
      ],
      "13:15": [
        "13:19",
        "13:26",
        "13:36",
        "14:09",
        "",
        "15:19",
        "15:29",
        "15:57",
        "16:05"
      ],
      "14:45": [
        "14:49",
        "14:56",
        "15:06",
        "15:39",
        "",
        "16:49",
        "16:59",
        "17:27",
        "17:35"
      ],
      "16:05": [
        "16:09",
        "16:16",
        "16:26",
        "16:59",
        "",
        "18:09",
        "18:19",
        "18:47",
        "18:55"
      ],
      "17:05": [
        "17:09",
        "17:16",
        "17:26",
        "",
        "",
        "",
        "19:07",
        "19:22",
        "19:30"
      ],
      "18:20": [
        "18:24",
        "18:31",
        "18:41",
        "19:14",
        "",
        "20:24",
        "20:34",
        "21:02",
        "21:10"
      ],
      "19:20": [
        "19:24",
        "19:31",
        "19:41",
        "20:14",
        "",
        "21:24",
        "21:34",
        "22:02",
        "22:10"
      ],
      "20:20": [
        "20:24",
        "20:31",
        "20:41",
        "21:14",
        "21:28",
        "22:24",
        "22:34",
        "23:02",
        "23:10"
      ]
    }
  };

  const KOBE_MUROMACHI_STARTS={"06:00":"05:40","08:10":"07:50","09:00":"08:40","10:00":"09:40","14:20":"14:00","15:20":"15:00","16:30":"16:10","17:50":"17:30"};
  const OSAKA_YAWATAHAMA_STOPS={"06:40":[["八幡浜","06:40"],["西大洲","06:55"],["大洲本町","07:05"],["内子","07:20"],["松山室町営業所","08:15"],["松山市駅","08:30"]],"10:20":[["八幡浜","10:20"],["西大洲","10:35"],["大洲本町","10:45"],["内子","11:00"],["松山室町営業所","11:55"],["松山市駅","12:10"]]};
  function timetableBusInterval(points,now,previousDay=false,originDepart='') {
    const valid=points.map(p=>({name:String(p[0]),time:padTime(p[1])}))
      .filter(x=>/^\d{2}:\d{2}$/.test(x.time));
    if(valid.length<2)return '';
    const orig=toMinutes(originDepart||valid[0].time);
    const convert=t=>{
      let v=toMinutes(t);
      if(previousDay && v>=orig)v-=1440;
      return v;
    };
    for(let i=1;i<valid.length;i++){
      const a=valid[i-1],b=valid[i];
      if(convert(a.time)<=now.minutes && now.minutes<convert(b.time)){
        return '時刻表：'+a.name+'→'+b.name+' '+b.time+'予定';
      }
    }
    return '';
  }
  function busDeparturePosition(r, now) {
    const departure=padTime(r.time||'');
    if(!/^[0-9]{2}:[0-9]{2}$/.test(departure) || r.isNextDayStart)
      return '翌日出発予定（位置未確認）';
    const remaining=toMinutes(departure)-now.minutes;
    if(remaining<0)return '発車時刻経過（位置未確認）';
    const boarding=String(r.stop||r.originName||r.originStartName||'乗車場所')
      .replace(/発$/,'').trim()||'乗車場所';

    // Five minutes before departure the bus is *expected* at the boarding
    // stop. No position data: never describe this as an observed arrival.
    if(remaining<=5) {
      return `${boarding}で待機中（仮・発車${remaining}分前）`;
    }

    // Prefer known prior stops/depot DEPARTURE schedules when present.
    // Their positions are timetable-based and not confirmed by GPS.
    const kobe=String(r.source||'')==='iyotetsu_kobe_202609' &&
      String(r.stop||'')==='松山市駅';
    const startName=kobe?'松山室町営業所':String(r.originStartName||'').trim();
    const startTime=padTime((kobe?KOBE_MUROMACHI_STARTS[departure]:r.originStartTime)||'');
    if(startName && startName!==String(r.stop||'').trim() &&
      /^[0-9]{2}:[0-9]{2}$/.test(startTime)){
      const yawata=String(r.source||'')==='iyo_city_osaka' &&
        String(startName).includes('八幡浜');
      const timeline=yawata
        ? (OSAKA_YAWATAHAMA_STOPS[startTime]||[])
        : [[startName,startTime],[String(r.stop||'松山市駅'),departure]];
      const segment=timetableBusInterval(timeline,now,false,startTime);
      if(segment)return segment;
      if(now.minutes<toMinutes(startTime)) {
        return /営業所|車庫/.test(startName)
          ? `${startName}で出発準備中（仮）`
          : `${startName} ${startTime}発予定（時刻表・位置未確認）`;
      }
    }

    // No vehicle-location feed or known depot: don't invent a specific
    // operator garage. Use provisional operational phases, not live status.
    if(remaining<=15)return `${boarding}へ向かう・乗車準備中（仮）`;
    return '営業所・車庫等で出発準備中（推定）';
  }
  function busArrivalStatus(r, now) {
    // Bus GPS is not provided. These are scheduled/provisional last-waypoint
    // estimates, NOT records of vehicles having actually passed a stop.
    // Prefer published route stop TIMES; interpolate only if none are available.
    const arrival=padTime(r.arrivalTerminalTime||r.time||'');
    if(!/^[0-9]{2}:[0-9]{2}$/.test(arrival))return '位置未確認';
    const arrivalMinutes=toMinutes(arrival);
    const announcedDeparture=padTime(r.originDepartureTime||'');
    const hasPublishedDeparture=/^[0-9]{2}:[0-9]{2}$/.test(announcedDeparture);
    // If the first departure is missing, use a *provisional* route duration.
    const routeName=String(r.origin||r.dest||'');
    const guessedDuration=busTravelMinutes(routeName);
    const departure=hasPublishedDeparture
      ? announcedDeparture : addMinutes(arrival,-guessedDuration);
    const departureClock=toMinutes(departure);
    const previousDay=String(r.originDepartureDay||'').includes('前日')
      || departureClock>arrivalMinutes;
    const departureMinutes=hasPublishedDeparture
      ? departureClock-(previousDay?1440:0)
      : arrivalMinutes-guessedDuration;

    // The two-hour window can include TOMORROW's arrivals before midnight.
    // Work on the arrival date's clock, even while viewing the previous day.
    const serviceDate=String(r._serviceIso||now.iso||'');
    const currentDate=String(now.iso||'');
    const clock=serviceDate>currentDate ? now.minutes-1440
      : serviceDate<currentDate ? now.minutes+1440 : now.minutes;
    if(clock<departureMinutes)return '出発前（時刻表）｜位置未確認';
    if(clock>arrivalMinutes)return '到着時刻経過（位置未確認）';
    if(arrivalMinutes<=departureMinutes)return '位置未確認';

    const stamp=m=>addMinutes('00:00',m);
    const makeEstimate=(where,minute)=>{
      const location=String(where||'').trim();
      return location ? `最終通過見込：${location} ${stamp(minute)}（仮）` : '';
    };
    const official=hasPublishedDeparture
      ? BUS_INBOUND_CHECKPOINTS[String(r.source||'')] : null;
    const stopTimes=official&&official.times[announcedDeparture];
    if(official&&Array.isArray(stopTimes)&&stopTimes.length===official.names.length){
      // Roadworks: do not imply the temporarily skipped Miyoshi checkpoint.
      const dow=serviceDate?new Date(serviceDate+'T12:00:00+09:00').getDay():-1;
      const stopClosureDate=(serviceDate==='2026-10-08' ||
        (serviceDate>='2026-10-13' && serviceDate<='2026-10-16') ||
        (serviceDate>='2026-10-19' && serviceDate<='2026-10-30'));
      const closed=String(r.source||'')==='tokushima_official_in' &&
        announcedDeparture==='18:40' && stopClosureDate && dow!==0 && dow!==6;
      // The origin is NOT a passed checkpoint. A bus starting from Kyoto
      // cannot report Kyoto as its last passed stop solely because it left.
      const stops=[];
      stopTimes.forEach((t,i)=>{
        const formatted=padTime(t||'');
        const checkpoint=String(official.names[i]||'');
        if(closed&&/^(土成BS|脇町BS|三好BS（吉野川SA）)$/.test(checkpoint))return;
        if(r.source==='okayama_official_in'&&serviceDate==='2026-12-20'&&announcedDeparture==='11:10'&&checkpoint==='津高')return;
        if(r.source==='iyo_city_osaka_arrival'&&serviceDate>='2026-12-26'&&serviceDate<='2027-01-03'&&announcedDeparture==='14:10'&&/^(名神大山崎|名神高槻)$/.test(checkpoint))return;
        if(!/^[0-9]{2}:[0-9]{2}$/.test(formatted))return;
        let minute=toMinutes(formatted);
        if(previousDay && minute>=departureClock)minute-=1440;
        // A departure time at the origin (Kyoto 14:10, for example)
        // is not evidence of a later checkpoint being passed.
        if(minute>departureMinutes && minute<=arrivalMinutes){
          stops.push([official.names[i],minute]);
        }
      });
      const passed=stops.filter(([name,minute])=>name && minute<=clock)
        .sort((a,b)=>a[1]-b[1]);
      if(passed.length){
        const latest=passed[passed.length-1];
        return makeEstimate(latest[0],latest[1]);
      }
      // Known official route, but it has not reached its first documented stop.
      // No GPS fix exists: do not invent a passed checkpoint.
      return `始発 ${String(r.origin||'出発地')} ${departure}発（時刻表）｜通過地点未確認`;
    }

    // No stop-by-stop timetable: estimate a waypoint and its time by
    // dividing the scheduled (or explicitly provisional) running time.
    const waypoints=busEstimatedRoutePoints(r);
    if(Array.isArray(waypoints)&&waypoints.length>1){
      const segments=waypoints.length-1;
      const progress=(clock-departureMinutes)/(arrivalMinutes-departureMinutes);
      const index=Math.min(segments,Math.max(0,Math.floor(progress*segments+1e-8)));
      const checkpoint=departureMinutes+
        Math.floor((arrivalMinutes-departureMinutes)*index/segments);
      // Index 0 is always a city/origin label, not a location passed later.
      if(index===0){
        return `始発 ${String(r.origin||'出発地')} ${departure}発（時刻表）｜通過地点未確認`;
      }
      // Not a recorded passage; both waypoint AND time are crude estimates.
      if(index<segments && String(waypoints[index]||'').trim())
        return `経路推定：${waypoints[index]}付近 ${stamp(checkpoint)}頃（仮）`;
    }
    return '位置未確認';
  }
  // Keep a separate scroll position for inbound/outbound bus departures.
  // The service list is redrawn after each live-data refresh.
  // Keep only the services that fit on the fixed-size workplace board.
  // No automatic or manual scrolling is needed; every page refresh moves
  // the two-hour timetable window forward and picks the next upcoming buses.
  function visibleBusSlots(available, expressCount, regionalCount) {
    // The board shows all services that physically fit, with no scrolling.
    // Each group has one 24px heading; bus rows are 62px + 2px gaps.
    const total=Number(available)>160 ? Number(available) : 480;
    const header=24, pitch=64, gapBetweenGroups=5;
    const capacity=Math.max(1,Math.floor((total-2*header-gapBetweenGroups)/pitch));
    const reserve=Math.max(1,Math.ceil(capacity*.55));
    let express=Math.min(expressCount,reserve);
    let regional=Math.min(regionalCount,Math.max(0,capacity-express));
    if(expressCount && regionalCount && regional===0) {
      regional=1; express=Math.min(expressCount,capacity-1);
    }
    let remaining=capacity-express-regional;
    const moreExpress=Math.min(remaining,Math.max(0,expressCount-express));
    express+=moreExpress; remaining-=moreExpress;
    regional+=Math.min(remaining,Math.max(0,regionalCount-regional));
    return {express,regional,regionalHeight:header+regional*pitch,capacity};
  }
  function renderBus(rows) {
    const now=japanNow();
    const root = $('bus-rows');
    const oldScrollPhases=captureTransportScrollPhases(root);
    root.innerHTML = '';
    const dep = currentDirection() === 'departure';
    root.classList.remove('bus-end');
    if (!rows.length) {
      root.classList.add('bus-end');
      const mode = dep ? 'DEPARTURES — 出発バス —' : 'ARRIVALS — 到着バス —';
      const msg = dep ? '今後2時間以内の出発便はありません' : '今後2時間以内の到着便はありません';
      root.innerHTML = `<div class="bus-end-state"><div class="bus-end-mode">🚌 ${mode}</div><div class="bus-end-message">${msg}</div></div>`;
    } else {
      // Ferry-shuttle buses bound for/from Toyo Port are REGIONAL buses.
      // They are bus services (not the ferry itself), on both directions.
      const isRegional=r=>r.kind==='midbus' || (r.kind==='ferrybus' && /東予港|orange_ferry_shuttle/.test(String(r.dest||'')+' '+String(r.origin||'')+' '+String(r.source||''))) || /kumakogen|misaki|uwajima_bus|setouchi_omishima|iyotetsu_niihama|orange_ferry_shuttle/.test(String(r.source||'')) || /久万高原|三崎港口|宇和島|城辺|大三島|宮浦港|新居浜|東予港/.test(String(r.origin||r.dest||''));
      // Badges only on outbound long-distance/highway routes with >=3
      // scheduled departures on this operating day. Group by boarding stop
      // AND destination so JR松山駅/松山市駅 do not count the same trip twice.
      // Evaluate departure and arrival boards separately. An arrival is
      // counted only when the inbound timetable actually lists that service.
      const routeName=r=>{
        const name=String(dep?r.dest:(r.origin||r.dest)||'').trim();
        if(/大阪|京都|USJ|梅田|なんば/.test(name))return '大阪・京都方面';
        if(/高知|はりまや橋/.test(name))return '高知';
        if(/神戸|三宮/.test(name))return '神戸';
        return name;
      };
      const busRouteKey=r=>String(dep?r.stop:(r.arrivalTerminal||r.stop)||'松山市駅').trim()+'|'+routeName(r);
      const serviceTime=r=>padTime(dep?r.time:(r.arrivalTerminalTime||r.time));
      const dayBusRows=dep
        ? normalizeBusDepartures(recordsForDay('bus',boardDisplayIso('bus',now))
            .filter(r=>r.direction!=='arrival')).filter(r=>!isRegional(r))
        : rows.filter(r=>!isRegional(r));
      const busRouteGroups=new Map();
      for(const service of dayBusRows){
        const key=busRouteKey(service);
        if(!busRouteGroups.has(key))busRouteGroups.set(key,[]);
        const group=busRouteGroups.get(key);
        if(!group.some(x=>serviceTime(x)===serviceTime(service)))group.push(service);
      }
      for(const group of busRouteGroups.values())
        group.sort((a,b)=>toMinutes(serviceTime(a))-toMinutes(serviceTime(b)));
      const busBoundaryBadges=r=>{
        if(isRegional(r))return '';
        const group=busRouteGroups.get(busRouteKey(r));
        if(!group||group.length<3)return '';
        const time=serviceTime(r);
        return (time===serviceTime(group[0])?badgeHtml('first','始発'):'')+
          (time===serviceTime(group[group.length-1])?badgeHtml('final','最終'):'');
      };
      const regional=rows.filter(isRegional);
      const longDistance=rows.filter(r=>!isRegional(r));
      const grouped=FREEWIFI_TV;
      const adaptiveBusLayout=grouped &&
        document.documentElement.classList.contains('company-pc');
      const availableSlots=adaptiveBusLayout
        ? (() => {
            // clientHeight includes the board's own padding, which cannot
            // hold rows. Do not count padded space as a visible service slot.
            const computed=getComputedStyle(root);
            const verticalPad=(parseFloat(computed.paddingTop)||0)+(parseFloat(computed.paddingBottom)||0);
            const usable=Math.max(0,root.clientHeight-verticalPad);
            return visibleBusSlots(usable,longDistance.length,regional.length);
          })()
        : null;
      if(availableSlots) {
        root.style.setProperty('--company-bus-regional-height',availableSlots.regionalHeight+'px');
      }else{
        root.style.removeProperty('--company-bus-regional-height');
      }
      const longRoot=grouped?document.createElement('section'):root;
      const regionalRoot=grouped?document.createElement('section'):root;
      if(grouped) {
        root.classList.add('freewifi-bus-grouped');
        longRoot.className='freewifi-bus-group freewifi-bus-long';
        regionalRoot.className='freewifi-bus-group freewifi-bus-regional';
        for(const [group,label] of [[longRoot,'長距離・高速バス'],[regionalRoot,'中距離バス']]) {
          const head=document.createElement('div');head.className='freewifi-bus-group-head';head.textContent=label;group.appendChild(head);
          root.appendChild(group);
        }
      } else root.classList.remove('freewifi-bus-grouped');
      // Display the first services by actual clock time, never one per route.
      // Overflow is omitted until later departures/arrivals fall into view.
      // Never choose records before sorting: record files are not guaranteed
      // to list the earliest departure/arrival first.
      const byTime=(a,b)=>rMinutes(a)-rMinutes(b);
      const visible=availableSlots
        ? new Set([...longDistance.slice().sort(byTime).slice(0,availableSlots.express),
                   ...regional.slice().sort(byTime).slice(0,availableSlots.regional)])
        : null;
      const selected=rows.filter(r=>!visible||visible.has(r))
        .sort((a,b)=>rMinutes(a)-rMinutes(b));
      selected.forEach(r => {
      const row = document.createElement('div'); row.className = `row${dep && isDepartSoon(r, japanNow()) ? ' depart-soon' : ''}`;
      const busBadge = busBoundaryBadges(r);
      if (dep) {
        const rightTop = busBoardingPlaceHtml(r);
        const rightBottom = busBoardingSubline(r);
        const terminal = busTerminalArrivalLabel(r);
        const ferryExtra = r.kind === 'ferrybus' ? '<span class="route-sub">フェリー連絡</span>' : '';
        const departurePosition=busDeparturePosition(r,japanNow());
        row.innerHTML = `
          <div class="cell time bus-time-stack"><span class="primary-time">${r.time}</span>${terminal?`<span class="bus-terminal-time">${terminal}</span>`:''}</div>
          <div class="cell main bus-dest-cell"><span class="bus-dest-main">${busDestinationHtml(r,busBadge)}${delayBadge(r,'bus')}</span>${ferryExtra}</div>
          <div class="cell sub bus-departure-position-cell"><span class="bus-departure-position">${departurePosition||'—'}</span></div>
          <div class="cell sub bus-boarding-cell"><div class="service-wrap"><span class="name bus-place-logo">${rightTop}</span><span class="code bus-ehime-route">${rightBottom?overflowScrollHtml(rightBottom,'bus-ehime-route-scroll'):''}</span></div></div>
          <div class="cell service">${busOperatorHtml(r)}</div>`;
      } else {
        row.classList.add('bus-arrival-row');
        const depDay = r.originDepartureDay ? `${r.originDepartureDay}` : '';
        const origin = String(r.origin || r.dest || '—').trim() || '—';
        const terminal = String(r.arrivalTerminal || r.stop || '松山市駅').trim() || '松山市駅';
        const terminalTime = padTime(r.arrivalTerminalTime || r.time || '') || '—';
        const operator = busOperatorHtml(r);
        const estimatedPosition = busArrivalStatus(r,japanNow());
        row.innerHTML = `
          <div class="cell main arrival-origin">
            <span class="arrival-place">${overflowScrollHtml(origin,'bus-origin-scroll')} ${busBadge}</span>
            <span class="arrival-departure-time">${depDay}${r.originDepartureTime || '—'}出発</span>
          </div>
          <div class="cell sub bus-estimated-position-cell">
            <span class="bus-estimated-position">${delayBadge(r,'bus')}${estimatedPosition}</span>
          </div>
          <div class="cell sub arrival-terminal-wrap">
            <span class="arrival-terminal">${overflowScrollHtml(terminal,'bus-terminal-scroll')}</span>
          </div>
          <div class="cell service bus-arrival-operator">${operator}</div>
          <div class="cell time bus-arrival-time">${terminalTime}頃予定</div>`;
      }
      (grouped?(isRegional(r)?regionalRoot:longRoot):root).appendChild(row);
      });
      if(grouped){
        if(!longDistance.length)longRoot.querySelector('.freewifi-bus-group-head').textContent+='（該当便なし）';
        if(!regional.length)regionalRoot.querySelector('.freewifi-bus-group-head').textContent+='（該当便なし）';
      }
    }
    activatePanelOverflow(root);
    restoreTransportScrollPhases(root,oldScrollPhases);
  }

  // 三津浜港フェリー ⇔ 伊予鉄バス56番（三津吉田線）。
  // Published Izutetsu bus book April 2026, North-Yoshida/Item-Ehime/Mitsuko,
  // timetable pp36-37; city departure stop A1 since 2026-10-01.
  // https://www.iyotetsu.co.jp/rosen/bus/time202604/all.pdf
  // https://www.iyotetsu.co.jp/whatsnew/2026/1001shieki.html
  // Bus stop "三津港" is at the ferry terminal, NOT 松山観光港 or 高浜港.
  const MITSUHAMA_BUS_TO_PORT_WEEKDAY=[
    ['06:40','07:13'],['07:15','07:48'],['08:05','08:38'],['08:35','09:08'],
    ['09:05','09:36'],['09:35','10:06'],['10:05','10:36'],['10:35','11:06'],
    ['11:05','11:36'],['11:35','12:06'],['12:05','12:36'],['12:35','13:06'],
    ['13:05','13:36'],['13:35','14:06'],['14:05','14:36'],['14:35','15:06'],
    ['15:05','15:36'],['15:35','16:08'],['16:05','16:38'],['16:35','17:08'],
    ['17:05','17:38']
  ];
  const MITSUHAMA_BUS_TO_PORT_HOLIDAY=MITSUHAMA_BUS_TO_PORT_WEEKDAY.slice(1);
  const MITSUHAMA_BUS_FROM_PORT_WEEKDAY=[
    ['07:20','07:59'],['08:10','08:48'],['08:43','09:18'],['09:16','09:49'],
    ['09:46','10:19'],['10:16','10:49'],['10:46','11:19'],['11:16','11:49'],
    ['11:46','12:19'],['12:16','12:49'],['12:46','13:19'],['13:16','13:49'],
    ['13:46','14:19'],['14:16','14:49'],['14:46','15:19'],['15:16','15:49'],
    ['15:46','16:21'],['16:16','16:51'],['16:46','17:21'],['17:16','17:51'],
    ['17:46','18:21']
  ];
  const MITSUHAMA_BUS_FROM_PORT_HOLIDAY=[
    ['08:13','08:45'],['08:43','09:15'],...MITSUHAMA_BUS_FROM_PORT_WEEKDAY.slice(3)
  ];
  function mitsuhamaBusServiceDate(record,now){
    const mins=Number(record?.minutes);
    return Number.isFinite(mins)&&mins>=1440?shiftIso(now.iso,1):
      (String(record?._serviceIso||'')===shiftIso(now.iso,1)?shiftIso(now.iso,1):now.iso);
  }
  function mitsuhamaBusHoliday(iso){
    const dow=new Date(iso+'T12:00:00+09:00').getDay();
    const md=iso.slice(5);
    // The official PDF treats Dec29-Jan3 as holiday service.
    return dow===0||dow===6||(md>='12-29'||md<='01-03')||ferryHoliday(iso);
  }
  function mitsuhamaBusConnection(record,now){
    if(!record||record.source==='matsuyama_city_cruise')return '';
    const direction=record.direction==='arrival'?'arrival':'departure';
    const place=direction==='arrival'
      ?[record.arrivalPort,record.port,record.dest]
      :[record.port];
    if(!place.some(x=>/三津浜港|^三津港$/.test(String(x||''))))return '';
    const date=mitsuhamaBusServiceDate(record,now);
    const weekend=mitsuhamaBusHoliday(date);
    const time=padTime(record.time||'');
    if(!/^\d{2}:\d{2}$/.test(time))return '';
    const stamp=toMinutes(time);
    const toPort=weekend?MITSUHAMA_BUS_TO_PORT_HOLIDAY:MITSUHAMA_BUS_TO_PORT_WEEKDAY;
    const fromPort=weekend?MITSUHAMA_BUS_FROM_PORT_HOLIDAY:MITSUHAMA_BUS_FROM_PORT_WEEKDAY;
    if(direction==='departure'){
      // Present the latest bus ARRIVING >=20 min before ferry departure
      // as a conservative timetable suggestion, never as a guaranteed connection.
      const safe=toPort.filter(pair=>toMinutes(pair[1])<=stamp-20);
      if(!safe.length)return '🚌 三津浜港アクセス｜伊予鉄56番・松山市駅A1のりば発 → 三津港（この出航便に余裕のある接続バスなし／時刻表予定）';
      const bus=safe.at(-1);
      return '🚌 三津浜港アクセス｜伊予鉄56番 松山市駅A1 '+bus[0]+'発 → 三津港 '+bus[1]+'着 → フェリー '+time+'発（接続目安・乗船手続要確認）';
    }
    // For arrivals, allow time to disembark and reach the stop. Do not call
    // tight or no-service cases an actual guaranteed transfer.
    const usable=fromPort.find(pair=>toMinutes(pair[0])>=stamp+10);
    return usable
      ?'🚌 三津浜港から乗換｜伊予鉄56番 三津港 '+usable[0]+'発 → 松山市駅 '+usable[1]+'着（下船後の接続目安・保証なし）'
      :'🚌 三津浜港から乗換｜伊予鉄56番・三津港→松山市駅（到着後の当日バス便なし／時刻表予定）';
  }

  let previousPortRenderSignature='';
  function renderPort(rows) {
    const root = $('port-rows');
    // Periodic feed refreshes often return the very same departures. Rebuilding
    // identical rows every minute restarts a 60+ second ferry itinerary scroll
    // forever, so preserve existing DOM/animation until displayed data changes.
    const dir=currentDirection();
    const signature=JSON.stringify({
      dir,
      rows:rows.map(r=>[
        r.source,r.direction,r.port,r.arrivalPort,r.origin,r.dest,r.time,
        r.service,r.shipName,r.info,r.status,r.delay,r.delayMinutes,
        r.originDepartureTime,r.terminalArrivalTime,r.arrivalTime,
        r.estimatedArrival,r.departureTimeUnconfirmed,
        r.isFinal,r.calls,r.intermediateCalls,r.callTimes
      ])
    });
    if(FREEWIFI_TV && root.classList.contains('freewifi-port-groups')
       && signature===previousPortRenderSignature)return;
    previousPortRenderSignature=signature;
    // Preserve the persistent ticker when the ferry rows are redrawn.
    for(const id of ['port-note','port-limousine-note']) {
      const ticker=$(id);
      if(ticker && root.contains(ticker)) $('panel-port').appendChild(ticker);
    }
    root.innerHTML = '';
    const dep = currentDirection() === 'departure';
    // Most ferry groups use a five-hour near-term window. The "other"
    // ARRIVAL group uses the full already-computed rolling 24-hour arrival
    // timetable: a distant next arrival is not "today's service ended".
    const FIVE_HOURS_MINUTES=300;
    const now=japanNow();
    const nearPortRows=rows.filter(r=>{
      const until=rMinutes(r)-now.minutes;
      return Number.isFinite(until) && until>=0 && until<FIVE_HOURS_MINUTES;
    });

    const makePortRow=(r)=>{
      const row = document.createElement('div');
      row.className = `row${r.isFinal?' is-final':''}${dep && isDepartSoon(r, japanNow()) ? ' depart-soon' : ''}`;
      const op = portOperator(r);
      const firstBadge = '';
      const finalBadge = ''; // Ferry departures have no final-service badge.
      const route = portRouteHtml(r, dep ? 'departure' : 'arrival');
      const ferryLogo=ferryMiniLogo(op.name);
      const operatorHtml=ferryLogo||`<span class="name">${op.name}</span>`;
      const service = `<div class="service-wrap ferry-service-wrap">${operatorHtml}<span class="code no-auto-scroll">${op.type}</span></div>`;
      if (dep) {
        const routeGuidance=ferryRouteGuidance(r,'departure',japanNow());
        const departureCalls=portDepartureCalls(r);
        const lastCall=departureCalls.length?departureCalls[departureCalls.length-1]:null;
        const scheduledArrival=padTime(r.terminalArrivalTime||r.arrivalTime||(lastCall&&lastCall[1])||'');
        const arrivalClock=/^\d{2}:\d{2}$/.test(scheduledArrival)
          ? scheduledArrival : addMinutes(r.time,portTravelMinutes(r));
        const arrivalIsEstimate=r.source==='gogoshima_official' || !/^\d{2}:\d{2}$/.test(scheduledArrival);
        const arrivalDay=toMinutes(arrivalClock)<toMinutes(r.time)?'翌日':'';
        const arrivalPort=String(lastCall?.[0]||r.dest||'目的港').trim();
        const arrivalGuide=`${arrivalPort} ${arrivalDay}${arrivalClock}${arrivalIsEstimate?'頃着（見込）':'着予定'}`;
        const detailTimetable=ferryDetailTimetable(r);
        // Connections are announced in the Mitsuhama/Kanko access ticker
        // immediately ABOVE the Takahama port section, not per-ferry rows.
        const departureGuidance=r.source==='matsuyama_city_cruise'
          ? `大型クルーズ船 ${r.shipName}｜${r.info||'松山市公式の出港予定'}`
          : detailTimetable || [routeGuidance==='—'?'':routeGuidance,arrivalGuide].filter(Boolean).join(' ｜ ');
        row.innerHTML = `
          <div class="cell main port-route port-route-main">${portDepartureDestinationHtml(r,`${firstBadge}${finalBadge}`)}${delayBadge(r,'port')}</div>
          <div class="cell sub port-route-guidance">${overflowScrollHtml(departureGuidance,'port-guidance-scroll')}</div>
          <div class="cell service">${service}</div>
          <div class="cell time port-departure-time">${r.time}発${r.departureTimeUnconfirmed?' ※':''}</div>`;
      } else {
        const arrivalRoute = ferryTerminalRouteHtml(r,'arrival')+
          (firstBadge||finalBadge ? ' '+firstBadge+finalBadge : '');
        const departureTime=padTime(r.originDepartureTime||r.reverseTime||'');
        const arrivalDepartureLabel=/^\d{2}:\d{2}$/.test(departureTime)
          ? `${String(r.origin||'出発港')} ${departureTime}発` : '';
        const baseGuidance=ferryRouteGuidance(r,'arrival',japanNow());
        const detailTimetable=ferryDetailTimetable(r);
        const routeGuidance=detailTimetable ||
          [arrivalDepartureLabel,baseGuidance==='—'?'':baseGuidance].filter(Boolean).join(' ｜ ')||'—';
        row.innerHTML = `
          <div class="cell main port-route port-route-main"><div class="port-dest-wrap"><span class="port-dest-main port-arrival-route-line">${arrivalRoute}</span>${ferryCallingBadge(r)}</div>${delayBadge(r,'port')}</div>
          <div class="cell sub port-route-guidance">${overflowScrollHtml(routeGuidance,'port-guidance-scroll')}</div>
          <div class="cell service">${service}</div>
          <div class="cell time port-arrival-time">${rMinutes(r)>=1440 ? '翌日 ' : ''}${r.time}${r.estimatedArrival?'頃（推定）':'着予定'}</div>`;
      }
      return row;
    };

    if (FREEWIFI_TV) {
      root.classList.add('freewifi-port-groups');
      const kyushu=(r)=>/^(uwajima_beppu|uwajima_usuki|koku94|koku94_verified_arrival)$/.test(String(r.source||'')) || /別府|臼杵|佐賀関|三崎港/.test([r.dest,r.origin,r.port,r.arrivalPort].map(v=>String(v||'')).join(' '));
      const matsuyamaPorts=(r)=>/三津浜港|松山観光港|松山港外港/.test(String(r.port||r.arrivalPort||''));
      const gogoshima=r=>r.source==='gogoshima_official' || r.source==='nakajima_takahama_call' || r.source==='nakajima_takahama_departure';
      const isOtherRoute=r=>!kyushu(r)&&!matsuyamaPorts(r)&&!gogoshima(r);
      const otherArrivalRows=rows.filter(isOtherRoute).slice(0,2);
      const groups=[
        {key:'matsuyama',title:'三津浜港・松山観光港 発着',rows:nearPortRows.filter(r=>!kyushu(r)&&matsuyamaPorts(r)).slice(0,3)},
        {key:'gogoshima',title:'高浜港・興居島・中島航路',rows:nearPortRows.filter(gogoshima).slice(0,1)},
        {key:'kyushu',title:'九州航路',rows:nearPortRows.filter(kyushu).slice(0,3)},
        {key:'other',title:'その他の航路',rows:dep
          ? nearPortRows.filter(isOtherRoute).slice(0,2)
          : otherArrivalRows}
      ];
      groups.forEach(g=>{
        const section=document.createElement('section');
        section.className=`freewifi-port-group freewifi-port-${g.key}`;
        section.style.setProperty('--freewifi-port-row-count', String(Math.max(1,g.rows.length)));
        const head=document.createElement('div');
        head.className='freewifi-port-group-head';
        head.textContent=g.title;
        section.appendChild(head);
        if(g.rows.length){
          g.rows.forEach(r=>section.appendChild(makePortRow(r)));
        } else {
          const empty=document.createElement('div');
          empty.className='row placeholder';
          const noNext= g.key==='other' && !dep;
          empty.innerHTML='<div class="cell main">'+
            (noNext?'24時間以内の到着予定なし':
              dep?'5時間以内の出航予定なし':'5時間以内の到着予定なし')+
            '</div>';
          section.appendChild(empty);
        }
        root.appendChild(section);
        if(g.key==='matsuyama') {
          const limousine=$('port-limousine-note');
          if(limousine) root.appendChild(limousine);
        }
        if(g.key==='other') {
          const note=$('port-note');
          if(note) root.appendChild(note);
        }
      });
    } else {
      root.classList.remove('freewifi-port-groups');
      if (!nearPortRows.length) {
        const row=document.createElement('div'); row.className='row placeholder';
        row.innerHTML='<div class="cell main">'+
          (dep?'5時間以内の出航予定なし':'5時間以内の到着予定なし')+
          '</div>';
        root.appendChild(row);
      } else nearPortRows.forEach(r => root.appendChild(makePortRow(r)));
    }
    activatePanelOverflow(root);
    restoreScroll('port'); attachScrollMemory('port');
  }

  function applyModes() {
    const dep = currentDirection() === 'departure';
    $('air-badge').textContent = dep ? '出発案内' : '到着案内';
    $('bus-badge').textContent = dep ? '出発案内' : '到着案内';
    $('port-badge').textContent = dep ? '出航案内' : '到着案内';
    $('rail-badge').textContent = currentRailDir() === 'south' ? '宇和島方面' : '今治方面';

    const airHead = document.querySelector('#panel-air .table-head');
    const busHead = document.querySelector('#panel-bus .table-head');
    const portHead = document.querySelector('#panel-port .table-head');
    airHead.innerHTML = FREEWIFI_TV
      ? (dep
          ? '<span>航空会社・便名</span><span>行先</span><span>出発時刻</span><span>ご案内</span>'
          : '<span>航空会社・便名</span><span>出発地</span><span>到着時刻</span><span>ご案内</span>')
      : (dep
          ? '<span>時刻</span><span>行先</span><span>航空会社</span><span>便名</span><span>区分</span>'
          : '<span>出発地</span><span>航空会社</span><span>便名</span><span>区分</span><span>到着時刻</span>');
    busHead.innerHTML = dep
      ? '<span>時刻 / 終着</span><span>行先 / 経由地</span><span>運行状況（予定）</span><span>乗車場所</span><span>運行会社</span>'
      : '<span>出発地</span><span>運行状況（予定）</span><span>到着場所</span><span>運行会社</span><span>到着時刻</span>';
    portHead.innerHTML = dep
      ? '<span>時刻 / 到着</span><span>出発港 → 行先 / 寄港</span><span>運航会社 / 船種</span>'
      : '<span>出発港 → 到着港</span><span>運航会社 / 船種</span><span>到着時刻</span>';

    [['panel-air', dep], ['panel-bus', dep], ['panel-port', dep]].forEach(([id, isDep]) => {
      const el = $(id);
      el.classList.toggle('dep-mode', isDep);
      el.classList.toggle('arr-mode', !isDep);
      el.classList.toggle('arrival-columns', !isDep);
    });
    const railEl = $('panel-rail');
    railEl.classList.toggle('south-mode', currentRailDir()==='south');
    railEl.classList.toggle('north-mode', currentRailDir()==='north');
  }

  function currentTakeoverClass(key, now) {
    if(key==='rail') return ichitsuboTakeover(now)?.className||'';
    if(key==='bus') return madonnaTakeover(now)?.className||'';
    if(key==='air') return '';
    return '';
  }
  function berthedCruiseNotices(now=japanNow()) {
    // Scheduled berth interval, not live vessel-position confirmation.
    const clock=now.iso+'T'+now.time;
    const ships=data.records.filter(r=>r.board==='port' &&
      r.source==='matsuyama_city_cruise' && r.direction==='arrival');
    return ships.flatMap(arrival=>{
      const arrivalDate=Array.isArray(arrival.dates)?arrival.dates[0]:'';
      const departure=data.records.find(r=>r.board==='port' &&
        r.source==='matsuyama_city_cruise' && r.direction==='departure' &&
        (r.cruiseCallId || String(r.id).replace(/-out$/, '')) ===
        (arrival.cruiseCallId || String(arrival.id).replace(/-in$/, '')));
      const departureDate=Array.isArray(departure?.dates)?departure.dates[0]:'';
      if(!arrivalDate || !departureDate || !departure ||
         clock<arrivalDate+'T'+arrival.time ||
         clock>=departureDate+'T'+departure.time)return [];
      const nextDay=departureDate!==now.iso?departureDate.slice(5).replace('-','/')+' ':'';
      const ship=String(arrival.shipName||'クルーズ船').replace(/[&<>"']/g,'');
      return [`<span class="cruise-berth-alert">松山外港にクルーズ船${ship}が停泊中（予定）　${nextDay}${departure.time}出航予定</span>`];
    });
  }
  function specialVesselEventNotices(now=japanNow()) {
    // Public ship-viewing events belong in the port ticker, not ferry arrivals.
    // Only show a notice on the published event day, and stop at its end time.
    const events=[
      {date:'2026-10-17',start:'11:00',end:'16:00',
       text:'海上保安庁 巡視船「いよ」一般公開｜松山港外港第2ふ頭｜11:00〜12:00／13:30〜16:00（受付15:30まで）'},
      {date:'2026-11-15',start:'09:30',end:'16:00',
       text:'海上保安庁 巡視艇「はまぎく」体験航海イベント｜マリンパーク新居浜｜9:30〜16:00（乗船条件は主催者案内を確認）'}
    ];
    return events.filter(e=>now.iso===e.date && now.minutes>=toMinutes(e.start)
        && now.minutes<toMinutes(e.end))
      .map(e=>'<span class="special-vessel-event">'+e.text+'</span>');
  }
  function ferryDetailTimetable(r) {
    if(r.source==='matsuyama_city_cruise')return '';
    const inbound=r.direction==='arrival';
    const compact=p=>String(p||'').replace(/港$/,'');
    const origin=inbound?String(r.origin||'出発港'):String(r.port||'出発港');
    const start=inbound?String(r.originDepartureTime||''):String(r.time||'');
    if(!/^\d{1,2}:\d{2}$/.test(start))return '';
    const stops=(Array.isArray(r.calls)?r.calls:[])
      .filter(c=>Array.isArray(c)&&c[0]&&/^\d{1,2}:\d{2}$/.test(String(c[1]||'')))
      .map(c=>c.slice());
    const terminal=inbound?String(r.arrivalPort||r.port||r.dest||'到着港'):
      String(stops.at(-1)?.[0]||r.dest||'到着港');
    const arrival=inbound?String(r.time||''):String(r.terminalArrivalTime||r.arrivalTime||stops.at(-1)?.[1]||'');
    if(inbound && /^\d{1,2}:\d{2}$/.test(arrival)){
      if(stops.length && compact(stops.at(-1)[0])===compact(terminal))stops.pop();
      stops.push([terminal,arrival,'着']);
    }else if(!stops.length && /^\d{1,2}:\d{2}$/.test(arrival))stops.push([terminal,arrival,'着']);
    if(!stops.length)return '';
    const estimated=!!r.estimatedArrival||r.timetableEstimated===true;
    const hasIntermediate=stops.some((c,i)=>i<stops.length-1);
    let day=0,previous=toMinutes(start);
    const parts=stops.map(([port,time,type],i)=>{
      const minute=toMinutes(time);
      if(minute<previous)day++;
      previous=minute;
      const dateTag=day>0?'翌':day<0?'前日':'';
      const action=type==='発'?'発':i===stops.length-1?'着':'着';
      return compact(port)+' '+dateTag+time+action;
    });
    const startTag=r.originDepartureDay==='前日'?'前日':'';
    const route=compact(origin)+' '+startTag+start+'発 → '+parts.join(' → ');
    const status=estimated?'（時刻表推定）':hasIntermediate?'（時刻表予定）':'';
    const missing=/経由|寄港/.test(String(r.info||'')) && !hasIntermediate?'（途中寄港時刻未確認）':'';
    const caution=r.departureTimeUnconfirmed?' ※'+String(r.timetableCaution||'出港時刻未確認'):'';
    return route+status+missing+caution;
  }
  function ferryTickerItems(now=japanNow()) {
    const rows=slowLive.ferry?.items; const items=[];
    if(Array.isArray(rows)&&rows.length){rows.forEach(x=>{const st=String(x.status||'');const cls=/欠航|休航/.test(st)?'ferry-cancel':/減便|一部/.test(st)?'ferry-reduced':'ferry-normal';items.push(`<span class="${cls}">フェリーLIVE｜${x.name}｜${delayBadge(x,'port')}${st}</span>`);});}
    if(now.iso==='2027-01-01'){
      items.unshift('<span class="ferry-cancel">1/1 リニアジェット 松山発 全便運休／広島発 20:00のみ運航予定（11:40公式発表）</span>', '<span class="ferry-cancel">1/1 クルーズフェリー 計画運休｜広島発 5:45～15:05の8便／松山発 6:20～15:30の7便｜以降は気象海象により判断（11:40公式発表）</span>');
    }else if(now.iso==='2026-12-31'){
      items.unshift('<span class="ferry-cancel">1/1 リニアジェット 広島・松山両港発 7:30・9:05・10:50・12:25 計画運休｜以降の便は運航判断待ち</span>', '<span class="ferry-cancel">1/1 クルーズフェリー 計画運休｜広島発 5:45・6:45・8:05・9:15／松山発 6:20・8:25・9:40・11:00｜以降は運航判断待ち（12/31 12:25公式発表）</span>');
    }
    items.unshift(...specialVesselEventNotices(now));
    items.unshift(...berthedCruiseNotices(now));
    if(!items.length)items.push('フェリーLIVE｜公式運航情報を取得中');
    items.push(PORT_WARNING); return items;
  }
  // 伊予鉄バス：観光港連絡バス（2026-04-01公式時刻表、平日／土日祝）。
  // Daytime transfers are port -> Takahama Station -> Iyotetsu Railway.
  // Only publish paired train times shown by the official timetable.

  // Dedicated upper port-access marquee, between "三津浜・松山観光港"
  // and "高浜港・興居島・中島航路". Never put bus transfers into the
  // horizontally scrolling itinerary of an individual ferry row.
  function mitsuhamaTransferTickerItems(now,portRows){
    const dep=currentDirection()==='departure';
    const list=Array.isArray(portRows)?portRows:[];
    const candidates=list.filter(r=>{
      const loc=dep?String(r.port||''):String(r.arrivalPort||r.port||'');
      return /三津浜港|^三津港$/.test(loc) &&
        String(r.direction)===(dep?'departure':'arrival') &&
        Number.isFinite(rMinutes(r)) &&
        rMinutes(r)>=now.minutes && rMinutes(r)<=now.minutes+360;
    }).sort((a,b)=>rMinutes(a)-rMinutes(b));
    for(const r of candidates){
      const notice=mitsuhamaBusConnection(r,now);
      if(!notice||/接続バスなし|当日バス便なし/.test(notice))continue;
      // On departure pages, do not recommend a bus that has ALREADY left
      // 松山市駅 even if the ferry is still in the future.
      if(dep && mitsuhamaBusServiceDate(r,now)===now.iso){
        const busDepart=notice.match(/松山市駅A1\s+(\d{2}:\d{2})発/);
        if(!busDepart||toMinutes(busDepart[1])<now.minutes)continue;
      }
      return [notice];
    }
    const holiday=mitsuhamaBusHoliday(now.iso);
    const table=dep
      ? (holiday?MITSUHAMA_BUS_TO_PORT_HOLIDAY:MITSUHAMA_BUS_TO_PORT_WEEKDAY)
      : (holiday?MITSUHAMA_BUS_FROM_PORT_HOLIDAY:MITSUHAMA_BUS_FROM_PORT_WEEKDAY);
    const next=table.find(pair=>toMinutes(pair[0])>=now.minutes);
    if(dep)return next
      ? ['🚌 三津浜港アクセス｜伊予鉄56番 松山市駅A1 '+next[0]+'発 → 三津港 '+next[1]+'着（次のバス・フェリー接続未確認）']
      : ['🚌 三津浜港アクセス｜伊予鉄56番・松山市駅→三津港　本日バス運行終了'];
    return next
      ? ['🚌 三津浜港から市内へ｜伊予鉄56番 三津港 '+next[0]+'発 → 松山市駅 '+next[1]+'着（次のバス・フェリー接続未確認）']
      : ['🚌 三津浜港から市内へ｜伊予鉄56番・三津港→松山市駅　本日バス運行終了'];
  }
  // Nationwide special-livery observations share the lower port-limousine ticker.
  // Coordinates are observed ADS-B positions, not a predicted destination.
  const nationwideSpecialAircraft={generatedAtUtc:'',aircraft:[]};
  const NATIONWIDE_SPECIAL_AIRCRAFT_URL=new URL(
    '../../data/special_aircraft_positions.json',
    document.currentScript?.src || location.href).href;
  const NATIONWIDE_REGISTRATIONS=Object.keys(SPECIAL_AIRCRAFT_LIVERIES);
  // Region labels are geographic approximations, not airport identities.
  const AIRCRAFT_REGION_LABELS=[
    ['北海道',41.3,45.6,139.2,146.2],['東北',37.0,41.3,139.0,142.5],
    ['関東',34.8,37.1,138.3,141.0],['中部',34.4,37.8,136.0,139.0],
    ['近畿',33.8,35.9,134.0,136.8],['中国地方',33.8,35.7,130.8,134.7],
    ['四国',32.7,34.5,132.0,134.8],['九州',30.5,34.2,129.4,132.2],
    ['沖縄',24.0,27.5,122.0,129.0]
  ];
  function specialAircraftRegion(lat,lon){
    const y=Number(lat),x=Number(lon);
    if(!Number.isFinite(y)||!Number.isFinite(x))return '位置未確認';
    const match=AIRCRAFT_REGION_LABELS.find(r=>y>=r[1]&&y<=r[2]&&x>=r[3]&&x<=r[4]);
    return match?match[0]+'付近':'日本周辺の上空';
  }
  function nationwideSpecialAircraftTickerItems(now=japanNow()){
    const age=effectiveClockMs()-Date.parse(nationwideSpecialAircraft.generatedAtUtc||'');
    const fresh=Number.isFinite(age)&&age>=-60000&&age<=40*60000;
    const seen=fresh&&Array.isArray(nationwideSpecialAircraft.aircraft)
      ? nationwideSpecialAircraft.aircraft:[];
    const byReg=new Map(seen.filter(a=>a&&NATIONWIDE_REGISTRATIONS.includes(a.registration)
      && Number.isFinite(Number(a.latitude))&&Number.isFinite(Number(a.longitude))
      && Number(a.positionAgeSeconds)>=0&&Number(a.positionAgeSeconds)<=90)
      .map(a=>[a.registration,a]));
    const items=[];
    for(const reg of NATIONWIDE_REGISTRATIONS){
      const a=byReg.get(reg),name=SPECIAL_AIRCRAFT_LIVERIES[reg];
      const flight=a&&/^[A-Z0-9]{3,10}$/.test(String(a.callsign||''))
        ?'｜便名 '+a.callsign:'';
      const region=a?specialAircraftRegion(a.latitude,a.longitude)+'を飛行中（行先未確認）'
        :'現在位置未確認';
      // Match a verified, fresh aircraft registration against the official
      // Matsuyama arrival board. Direction/heading alone is NOT evidence.
      const board=slowLive.airport;
      const arrivalRows=board?.ok&&Array.isArray(board.arrivals)?board.arrivals:[];
      const verifiedArrival=a&&arrivalRows.find(row=>
        String(row.aircraftRegistration||'').toUpperCase()===reg &&
        /ADS|AIRPLANES/i.test(String(row.aircraftRegistrationSource||'')) &&
        Number.isFinite(Date.parse(row.aircraftObservedAt||'')) &&
        Math.abs(effectiveClockMs()-Date.parse(row.aircraftObservedAt))<20*60000 &&
        !/欠航|取消|到着済み|着陸済み/.test(String(row.status||'')+' '+String(row.changeText||'')));
      // An independently sourced dated flight assignment is a possibility,
      // not proof that the monitored aircraft is heading to Matsuyama.
      const forecast=currentSpecialAircraftForecast(now).find(e=>
        e.date===now.iso && e.direction==='arrival' && e.registration===reg);
      const level=verifiedArrival?'confirmed':forecast?'possible':'normal';
      const prefix=level==='confirmed'?'【松山行き・機体番号照合済み】'
        :level==='possible'?'【松山飛来の可能性あり・未確定】':'';
      const safeText='✈ 本日の特別塗装機情報｜'+name+'（'+reg+'）｜'+prefix+region+flight;
      items.push(level==='normal'?safeText:
        '<span class="special-aircraft-'+level+'">'+safeText+'</span>');
    }
    return items;
  }
  function loadNationwideSpecialAircraft(){
    return fetch(NATIONWIDE_SPECIAL_AIRCRAFT_URL+'?t='+Date.now(),{cache:'no-store'})
      .then(r=>{if(!r.ok)throw new Error('Nationwide ADS-B HTTP '+r.status);return r.json();})
      .then(j=>{
        if(j?.schemaVersion!==1||!Array.isArray(j.aircraft))return;
        nationwideSpecialAircraft.generatedAtUtc=String(j.generatedAtUtc||'');
        nationwideSpecialAircraft.aircraft=j.aircraft;
        updateNotes();
      }).catch(()=>{nationwideSpecialAircraft.generatedAtUtc='';nationwideSpecialAircraft.aircraft=[];});
  }
  function portLimousineTickerItems(now=japanNow()) {
    const mins=now.minutes;
    const weekend=now.dow===0||now.dow===6;
    const paired=[
      ['07:06','07:08','07:10','07:31'],
      ['07:26','07:28','07:36','07:57'],
      ['07:49','07:51','07:59','08:20'],
      ['08:15','08:17','08:27','08:48'],
      ['08:52','08:54','08:58','09:19'],
      ['09:03','09:05','09:13','09:34']
    ];
    // Weekday-only extra connections, omitted from weekend board.
    if(!weekend)paired.push(
      ['07:13','07:15','07:24','07:45'],
      ['07:40','07:42','07:47','08:08'],
      ['08:01','08:03','08:13','08:34'],
      ['08:30','08:32','08:40','09:01']
    );
    for(let t=9*60+30;t<=20*60+30;t+=15){
      const hhmm=x=>String(Math.floor(x/60)).padStart(2,'0')+':'+String(x%60).padStart(2,'0');
      paired.push([hhmm(t),hhmm(t+2),hhmm(t+13),hhmm(t+34)]);
    }
    paired.push(['20:48','20:50','21:05','21:26'],
      ['21:18','21:20','21:35','21:56']);
    if(weekend)paired.push(['21:28','21:30','22:00','22:21']);
    const incoming=paired.filter(x=>toMinutes(x[0])>=mins)
      .sort((a,b)=>toMinutes(a[0])-toMinutes(b[0]))[0];
    // Official timetable: city-station train at :00/:15/:30/:45,
    // connecting bus from Takahama Station at :22/:37/:52/:07.
    const towardPort=[];
    for(let t=10*60;t<=20*60+30;t+=15){
      const toClock=x=>String(Math.floor(x/60)).padStart(2,'0')+':'+String(x%60).padStart(2,'0');
      towardPort.push([toClock(t),toClock(t+21),toClock(t+22),toClock(t+24)]);
    }
    const outgoing=towardPort.find(x=>toMinutes(x[0])>=mins);
    const items=[];
    if(outgoing)items.push(`🚃 伊予鉄電車⇒伊予鉄バス｜松山市駅${outgoing[0]}発 ⇒ 高浜${outgoing[1]}着 ⇒ 松山観光港${outgoing[3]}着（時刻表予定）`);
    if(incoming)items.push(`🚌 伊予鉄バス→伊予鉄電車｜松山観光港 ${incoming[0]}発 → 高浜駅前 ${incoming[1]}着 → 電車 ${incoming[2]}発 → 松山市駅 ${incoming[3]}着（時刻表予定）`);
    items.unshift(...mitsuhamaTransferTickerItems(now,cachedPortRows));
    items.push(...nationwideSpecialAircraftTickerItems(now));
    if(items.length)return items;
    if(mins<=22*60+22){
      return ['🚌 伊予鉄バス・松山観光港リムジン｜広島フェリー22:12着に接続｜観光港22:22発 → JR松山駅前22:42 → 愛媛新聞社前22:44 → 松山市駅22:50着（時刻表予定）'];
    }
    return ['伊予鉄バス｜観光港連絡便・リムジンの本日分は終了しました'];
  }
  function parseJstClient(s) {
    const t=String(s||'').trim(); if(!t)return NaN; return Date.parse(t.replace(/\//g,'-').replace(' ','T')+(t.includes('+')?'':'+09:00'));
  }
  function disasterTestData() {
    return {eew:{active:true,serial:'第3報',issuedAt:'2026/09/27 15:10:00',hypocenter:'豊後水道',magnitude:6.1,depth:40,local:{area:'愛媛県中予',scaleTo:'4',arrivalTime:new Date(testDisasterArrivalMs).toISOString()}},recentEarthquake:{active:true,time:'2026/09/27 15:09:40',hypocenter:'豊後水道',magnitude:6.1,depth:40,maxScale:'5弱',distanceKm:70,ehimeScale:'4',tsunami:'None'},weather:{active:[{name:'レベル4土砂災害危険警報',status:'発表'}],headlineText:'松山市 土砂災害の危険度が高まっています',reportDatetime:'2026-09-27T15:05:00+09:00'},tsunami:{active:true,issuedAt:'2026/09/27 15:10:10',areas:[{name:'愛媛県瀬戸内海沿岸',grade:'Warning',arrivalTime:'まもなく',maxHeight:'3m'}]}};
  }


  // The user-supplied Docomo Area Mail audio files are served from the site's
  // own static assets. No synthesized substitution and no audio scraping.
  const DISASTER_AUDIO_URLS=Object.freeze({
    eew:new URL('../disaster-audio/areamail-earthquake.mp3',location.href).href,
    chime:new URL('../disaster-audio/areamail-evacuation.mp3',location.href).href
  });
  let lastDisasterSoundKey='';
  let disasterAudioPlayer=null;

  // P2P Earthquake Info (code 556) is JMA's EEW warning feed. Its "local"
  // record describes an alert region in Ehime. Category 10/11/19 is a
  // public EEW warning for that region, not a generic earthquake notice.
  // P2P code 552 uses grade Warning / MajorWarning / Watch. Only the former
  // two are Area Mail tsunami alerts, and only the Seto Inland Sea coast
  // warning region concerns Matsuyama. Advisory "Watch" is deliberately mute.
  function qualifyingDisasterSound(d,test,nowMs=Date.now()) {
    if(test||!d)return null;
    const e=d.eew;
    const local=e?.local;
    const issue=local ? parseJstClient(e.issuedAt) : NaN;
    const eewAge=nowMs-issue;
    if(e?.active&&local&&['10','11','19'].includes(String(local.kindCode||'')) &&
       Number.isFinite(issue)&&eewAge>=-60000&&eewAge<=5*60*1000) {
      return {kind:'eew',key:'eew|'+(e.originTime||e.issuedAt||'')+'|'+(e.hypocenter||'')};
    }
    const t=d.tsunami;
    const coast=Array.isArray(t?.areas) ? t.areas.some(a=>
      ['Warning','MajorWarning'].includes(String(a?.grade||'')) &&
      /愛媛/.test(String(a?.name||'')) &&
      /瀬戸内海|松山/.test(String(a?.name||''))) : false;
    const issued=coast ? parseJstClient(t?.issuedAt) : NaN;
    const age=nowMs-issued;
    if(t?.active&&coast&&Number.isFinite(issued)&&age>=-60000&&age<=30*60*1000) {
      return {kind:'chime',key:'tsunami|'+String(t.issuedAt||'')};
    }
    // A JMA weather warning is NOT proof that any municipality transmitted
    // an Area Mail evacuation notice. Do not trigger the alarm from weather.
    return null;
  }

  function disasterSoundStatusButton() {
    const overlay=$('disaster-overlay');
    if(!overlay)return null;
    let btn=$('disaster-sound-enable');
    if(btn)return btn;
    btn=document.createElement('button');
    btn.id='disaster-sound-enable';
    btn.type='button';
    btn.textContent='🔊 警報音を有効にする';
    btn.style.cssText='position:absolute;right:16px;top:18px;z-index:400;cursor:pointer;border:3px solid #ffe17a;border-radius:8px;background:#971b1b;color:#fff;padding:12px 18px;font:900 18px sans-serif;box-shadow:0 0 20px #000';
    overlay.appendChild(btn);
    return btn;
  }

  async function playUrgentDisasterAlarm(kind,key) {
    if(!DISASTER_AUDIO_URLS[kind])return;
    try{
      if(disasterAudioPlayer){
        disasterAudioPlayer.pause();
        disasterAudioPlayer.currentTime=0;
      }
      const player=new Audio(DISASTER_AUDIO_URLS[kind]);
      disasterAudioPlayer=player;
      player.volume=1;
      player.preload='auto';
      await player.play();
      try{
        localStorage.setItem('matsuyama.areaMailPlayed.'+kind,key);
      }catch(e){}
      const btn=$('disaster-sound-enable');
      if(btn)btn.remove();
    }catch(err){
      // Desktop browsers may block sound until an actual click. A visible
      // emergency-screen button lets the user explicitly start exact audio.
      const btn=disasterSoundStatusButton();
      if(btn){
        btn.textContent='🔊 警報音を鳴らす（クリック）';
        btn.onclick=()=>{playUrgentDisasterAlarm(kind,key);};
      }
      console.warn('Emergency sound playback prevented:',err);
    }
  }

  function maybePlayDisasterAlarm(d,test) {
    if(test||!disasterLive.ok)return;
    // Do not trust a retained stale feed (e.g. after losing connectivity).
    const fetched=Date.parse(String(disasterLive.generatedAtJst||''));
    if(!Number.isFinite(fetched)||Math.abs(Date.now()-fetched)>120000)return;
    const alert=qualifyingDisasterSound(d,false);
    if(!alert||lastDisasterSoundKey===alert.key)return;
    lastDisasterSoundKey=alert.key;
    try{
      if(localStorage.getItem('matsuyama.areaMailPlayed.'+alert.kind)===alert.key)
        return;
    }catch(e){}
    playUrgentDisasterAlarm(alert.kind,alert.key);
  }

  // TEST mode: user clicks to hear the actual embedded alert MP3s.
  // No fake/synthesized notes and no automatic test playback.
  function installDisasterPreviewAudioControl(overlay) {
    if($('disaster-preview-audio-control'))return;
    const bar=document.createElement('div');
    bar.id='disaster-preview-audio-control';
    bar.style.cssText='position:absolute;right:12px;top:9px;z-index:350;display:flex;align-items:center;gap:7px;flex-wrap:wrap;max-width:97%;padding:8px;background:#121b22;border:2px solid #ffe075;border-radius:8px;color:#ffe075;font:900 14px sans-serif';
    const note=document.createElement('span');
    note.textContent='訓練・テスト（実際の災害ではありません）';
    const result=document.createElement('span');
    result.id='disaster-preview-sound-result';
    result.textContent='ドコモの実音2種類を内蔵';
    result.style.cssText='font:700 12px sans-serif;color:#f7e4a5';
    let playing=null;
    function stop(){
      if(playing){playing.pause();playing.currentTime=0;playing=null;}
    }
    function makeButton(label,kind) {
      const b=document.createElement('button');
      b.type='button';b.textContent=label;
      b.style.cssText='cursor:pointer;background:#ffe075;color:#211700;padding:8px 10px;border:0;border-radius:5px;font:900 13px sans-serif';
      b.onclick=async()=>{
        stop();
        if(!kind){
          result.textContent='津波注意報ではエリアメール音を鳴らしません';
          return;
        }
        const player=new Audio(DISASTER_AUDIO_URLS[kind]);
        playing=player;player.volume=1;
        try{
          await player.play();
          result.textContent=(kind==='eew'?'緊急地震速報':'津波警報・避難情報')+'の実音を再生中';
        }catch(err){
          result.textContent='再生できません。ブラウザの音声・スピーカー設定を確認してください';
          console.warn('Disaster test sound:',err);
        }
      };
      return b;
    }
    const stopButton=document.createElement('button');
    stopButton.type='button';stopButton.textContent='■ 停止';
    stopButton.style.cssText='cursor:pointer;background:#692d31;color:#fff;border:1px solid #ffa5a5;border-radius:5px;padding:8px 10px;font:900 13px sans-serif';
    stopButton.onclick=()=>{stop();result.textContent='停止しました';};
    bar.append(note,
      makeButton('🔊 地震速報', 'eew'),
      makeButton('🔊 津波警報', 'chime'),
      makeButton('🔊 避難情報', 'chime'),
      makeButton('🔇 津波注意報（無音）', null),
      stopButton,result);
    overlay.appendChild(bar);
  }

  const DISASTER_ROTATE_MS=20000;
  let disasterRotationSignature='';
  let disasterRotationStartedAt=0;

  function currentDisasterFocus(eewActive,tsunamiActive,weatherActive,recentActive) {
    const types=[];
    if(eewActive) types.push('eew');
    if(tsunamiActive) types.push('tsunami');
    if(weatherActive) types.push('weather');
    // Do not duplicate the same earthquake as a separate summary while EEW is active.
    if(recentActive && !eewActive) types.push('summary');

    const signature=types.join('|');
    if(signature!==disasterRotationSignature){
      disasterRotationSignature=signature;
      disasterRotationStartedAt=Date.now();
    }
    if(!types.length) return {type:'summary',count:0,index:0};
    const index=types.length>1
      ? Math.floor((Date.now()-disasterRotationStartedAt)/DISASTER_ROTATE_MS)%types.length
      : 0;
    return {type:types[index],count:types.length,index};
  }

  function applyDisasterFocus(overlay,focus) {
    overlay.classList.add('single-focus');
    ['summary','eew','weather','tsunami'].forEach(type=>{
      overlay.classList.toggle(`focus-${type}`,focus.type===type);
    });
    overlay.dataset.focusCount=String(focus.count);
    overlay.dataset.focusIndex=String(focus.index);
  }
  function earthquakeNoticeKey(recent) {
    if(!recent) return '';
    return [
      String(recent.time||''),
      String(recent.hypocenter||''),
      String(recent.magnitude??''),
      String(recent.maxScale??'')
    ].join('|');
  }

  function acknowledgedEarthquakeKey() {
    try { return localStorage.getItem('matsuyama.ackEarthquake') || ''; }
    catch(e) { return ''; }
  }

  function acknowledgeEarthquake(recent) {
    const key=earthquakeNoticeKey(recent);
    if(!key) return;
    try { localStorage.setItem('matsuyama.ackEarthquake',key); } catch(e) {}
    disasterRotationSignature='';
    renderDisaster(japanNow());
  }

  function renderDisaster(now) {
    const test=workplaceTestEnabled && !!testDisasterKind;
    const d=test?disasterTestData():(disasterLive.data||{});
    if(test && testDisasterKind!=='all'){
      if(testDisasterKind!=='eew')d.eew=null;
      if(testDisasterKind!=='tsunami')d.tsunami=null;
      if(testDisasterKind!=='weather')d.weather=null;
      if(testDisasterKind!=='summary')d.recentEarthquake=null;
    }
    const recent=d.recentEarthquake; const recentMs=parseJstClient(recent?.time);
    const recentKey=earthquakeNoticeKey(recent);
    const recentAcknowledged=!test && recentKey && acknowledgedEarthquakeKey()===recentKey;
    const recentActive=test ? testDisasterKind==='summary' : !!recent && !recentAcknowledged && Number.isFinite(recentMs) && Date.now()-recentMs<20*60*1000;
    const weatherActive=Array.isArray(d.weather?.active)&&d.weather.active.length>0; const eewActive=!!(d.eew?.active&&d.eew?.local); const tsunamiActive=!!d.tsunami?.active;
    const active=test||eewActive||tsunamiActive||weatherActive||recentActive;
    const overlay=$('disaster-overlay');
    if(!overlay)return;
    overlay.hidden=!active;
    // Lively and multiple FreeWiFi layers sometimes keep an old display rule.
    // Force the original alert overlay above the transport/cinema/shift boards
    // in TRAINING only, but always below the interactive test toolbar.
    if(test){
      overlay.dataset.workplaceTraining='1';
      overlay.style.setProperty('display','block','important');
      overlay.style.setProperty('z-index','1000','important');
    }else{
      delete overlay.dataset.workplaceTraining;
      overlay.style.removeProperty('display');
      overlay.style.removeProperty('z-index');
    }
    if(test) installDisasterPreviewAudioControl(overlay);
    maybePlayDisasterAlarm(d,test);
    if(!active){
      disasterRotationSignature='';
      overlay.classList.remove('single-focus','focus-summary','focus-eew','focus-weather','focus-tsunami');
      return;
    }
    const focus=currentDisasterFocus(eewActive,tsunamiActive,weatherActive,recentActive);
    applyDisasterFocus(overlay,focus);
    overlay.classList.toggle('eew-active',focus.type==='eew');
    overlay.classList.toggle('tsunami-active',focus.type==='tsunami');
    const confirmWrap=$('quake-confirm-wrap');
    const confirmBtn=$('quake-confirm');
    if(confirmWrap) confirmWrap.hidden=focus.type!=='summary' || !recentActive;
    if(confirmBtn){
      confirmBtn.onclick=()=>{
        if(focus.type!=='summary' || !recentActive) return;
        acknowledgeEarthquake(recent);
      };
    }
    $('disaster-time').textContent=now.time;
    $('disaster-mainline').textContent=test?'【訓練】表示確認中（実際の災害情報ではありません）':eewActive?'緊急地震速報を受信しています':tsunamiActive?'津波情報が発表されています':weatherActive?'松山市に気象警報・注意報が発表されています':'近隣で地震が発生しました';
    $('quake-summary').textContent=recent?`震源 ${recent.hypocenter}　M${recent.magnitude}　深さ ${recent.depth}km　最大震度 ${recent.maxScale}${recent.ehimeScale?`　愛媛 ${recent.ehimeScale}`:''}`:'地震情報を確認中';
    const e=d.eew; $('eew-serial').textContent=e?.serial?`第${String(e.serial).replace(/[^0-9]/g,'')}報`:'—'; $('eew-scale').textContent=e?.local?.scaleTo||e?.local?.scaleFrom||'—';
    let sec=null; const arr=parseJstClient(e?.local?.arrivalTime); if(Number.isFinite(arr))sec=Math.round((arr-(test?effectiveClockMs():Date.now()))/1000); $('eew-countdown').textContent=sec==null?'—':sec>0?`あと ${sec} 秒`:'到達予想時刻';
    $('eew-detail').textContent=e?`震源地 ${e.hypocenter||'—'}　M${e.magnitude??'—'}　深さ ${e.depth??'—'}km　${e.local?.area||''}`:'現在、緊急地震速報はありません';
    const w=d.weather; $('weather-title').textContent=weatherActive?(w.headlineText||'松山市に警報・注意報発表'):'発表中の警報・注意報はありません'; $('weather-list').textContent=weatherActive?w.active.map(x=>`${x.name||x.code} ${x.status||''}`).join('　'):'—'; $('weather-issued').textContent=`${w?.reportDatetime||''}　松山地方気象台`;
    const t=d.tsunami; const areas=Array.isArray(t?.areas)?t.areas:[]; $('tsunami-grade').textContent=areas[0]?.grade||'—'; $('tsunami-main').textContent=tsunamiActive||test?'愛媛県沿岸の津波情報に注意してください':'現在、愛媛県沿岸への津波警報等はありません'; $('tsunami-detail').textContent=areas.length?areas.map(a=>`${a.name}　${a.maxHeight||''}　${a.arrivalTime||a.condition||''}`).join(' ／ '):'—';
  }

  function verifiedMonthLabel(now = japanNow()) {
    const vm = data.verifiedMonth || String(data.checked || '').slice(0,7) || '未確認';
    const formatted = vm === '未確認' ? vm : `${vm.replace('-', '年')}月`;
    if (vm === now.month) return `ダイヤ確認 ${formatted}`;
    // Partial monthly updates are real, but NOT an all-transport audit.
    const partial = data.partialUpdates || {};
    const checkedThisMonth = Object.values(partial).some(item =>
      item && typeof item === 'object' &&
      [item.checked,item.validTo].some(value =>
        String(value||'').slice(0,7)===now.month));
    if (checkedThisMonth) return `ダイヤ${Number(now.month.slice(5,7))}月版（自動更新設定済）`;
    const continuing = localStorage.getItem('matsuyama.skipMonth') === now.month;
    return `ダイヤ確認 ${formatted}${continuing ? '（継続使用）' : '（要更新）'}`;
  }
  function setupMonthlyUpdatePrompt() {
    if(workplaceTestEnabled)return; // Never modify real monthly acknowledgement in tests.
    const now = japanNow();
    $('data-status').textContent = verifiedMonthLabel(now);
    const modal = $('update-modal');
    if(!modal)return;
    // Unattended workplace wallpaper: never show a monthly modal. Continue
    // showing verified/partial status quietly in the header.
    if(document.documentElement.classList.contains('company-pc')){
      modal.hidden=true;
      return;
    }
    const verified = data.verifiedMonth || String(data.checked || '').slice(0,7);
    const skipMonth = localStorage.getItem('matsuyama.skipMonth') || '';
    const snoozeUntil = localStorage.getItem('matsuyama.snoozeUntil') || '';
    const needs = verified !== now.month && skipMonth !== now.month && (!snoozeUntil || now.iso >= snoozeUntil);
    if (!needs) return;
    $('update-message').textContent = `現在のダイヤ確認は ${verified || '未確認'} です。${now.month} の航空便・空港バス・高速バス・フェリー等を確認しますか？`;
    modal.hidden = false;
    $('update-now').onclick = async () => {
      const request = `松山交通総合発着案内 FINAL の交通ダイヤを ${now.month} 版へ更新してください。航空便、空港リムジン・普通便、高速/中距離バス、フェリー、JRの変更有無を公式情報で確認し、verifiedMonthも更新してください。`;
      let copied = true;
      try { await navigator.clipboard.writeText(request); } catch(e) { copied = false; }
      $('update-help').textContent = copied
        ? '更新依頼文をコピーしました。このFINAL版ZIPと一緒にChatGPTへ渡してください。7日後に再確認します。'
        : `このFINAL版ZIPと一緒にChatGPTへ依頼してください：${request}`;
      const d = new Date(`${now.iso}T12:00:00+09:00`); d.setDate(d.getDate()+7);
      const y=d.getFullYear(), m=String(d.getMonth()+1).padStart(2,'0'), day=String(d.getDate()).padStart(2,'0');
      localStorage.setItem('matsuyama.snoozeUntil', `${y}-${m}-${day}`);
      setTimeout(()=>{ modal.hidden=true; }, 4200);
    };
    $('update-keep').onclick = () => {
      localStorage.setItem('matsuyama.skipMonth', now.month);
      localStorage.removeItem('matsuyama.snoozeUntil');
      $('data-status').textContent = verifiedMonthLabel(now);
      modal.hidden = true;
    };
    $('update-later').onclick = () => {
      const d = new Date(`${now.iso}T12:00:00+09:00`); d.setDate(d.getDate()+7);
      const y=d.getFullYear(), m=String(d.getMonth()+1).padStart(2,'0'), day=String(d.getDate()).padStart(2,'0');
      localStorage.setItem('matsuyama.snoozeUntil', `${y}-${m}-${day}`);
      modal.hidden = true;
    };
  }

  let cachedNotes = { rail:[''], air:[''], bus:[''], port:[''] };
  let cachedPortRows=[];
  function renderAll() {
    const now = japanNow();
    $('date-label').textContent = now.date;
    $('clock-label').innerHTML = `${now.time}<span>:${now.sec}</span>`;
    renderDisaster(now);
    renderTopLiveAlert(now);

    applyModes();
    const railRows = nextRows('rail', now);
    const airRows = liveFlightRows(now) || nextRows('air', now);
    // Bus departures and arrivals are TODAY ONLY. When departures are sparse,
    // fill from later tonight (up to four rows), but NEVER include tomorrow's
    // first buses just to fill an empty screen. Day changes at local midnight.
    // Arrivals retain the rolling 2-hour window, clipped to today's 23:59.
    const BUS_LOOKAHEAD_MINUTES=120;
    const BUS_MIN_DEPARTURES=4;
    const BUS_SPARSE_EXTENSION_MINUTES=720;
    const showingBusDepartures=currentDirection()==='departure';
    const busLimit=Math.min(1439,now.minutes+BUS_LOOKAHEAD_MINUTES);
    const busFutureLimit=Math.min(1439,now.minutes+(showingBusDepartures
      ? BUS_SPARSE_EXTENSION_MINUTES : BUS_LOOKAHEAD_MINUTES));
    const futureBus=nextRows('bus',now).filter(r=>{
      const m=rMinutes(r);
      return Number.isFinite(m) && m>=now.minutes && m<=busFutureLimit;
    }).sort((a,b)=>rMinutes(a)-rMinutes(b));
    const primaryBus=futureBus.filter(r=>rMinutes(r)<=busLimit);
    const busRows=showingBusDepartures && primaryBus.length<BUS_MIN_DEPARTURES
      ? futureBus.slice(0,BUS_MIN_DEPARTURES) : primaryBus;
    const portRows = nextRows('port', now);
    cachedPortRows=portRows;
    renderRail(railRows); renderAir(airRows); renderBus(busRows); renderPort(portRows);
    cachedNotes = {
      rail: railTickerItems(now),
      air: airportAccessTickerItems(now),
      bus: busTickerItems(now),
      port: ferryTickerItems(now)
    };
    updateNotes();
  }

  const tickerSignature={rail:'',air:'',bus:'',port:''};
  function updatePersistentTicker(id,key,items) {
    const safeItems=items&&items.length?items:['案内を準備中です']; const now=japanNow(); const cls=currentTakeoverClass(key,now); const sig=`${cls}::${safeItems.join('||')}`;
    if(tickerSignature[key]===sig)return; tickerSignature[key]=sig; const el=$(id); el.className=`note${cls?' '+cls:''}`; el.innerHTML=tickerHtml(safeItems);
  }
  // JR Shikoku's published train-position maintenance windows; not train cancellations.
  // https://train.jr-shikoku.co.jp/
  function jrPositionMaintenanceTicker(now,positionFresh) {
    const planned=(now.iso==='2026-12-15'&&now.minutes>=20*60)||
      (now.iso==='2026-12-16'&&now.minutes<6*60);
    const routine=now.minutes>=90&&now.minutes<390&&!positionFresh;
    if(!planned&&!routine)return '';
    const label=planned?'JR列車位置サービス メンテ中（6:00まで）':
      'JR列車位置サービス 通常メンテ時間帯（6:30まで）';
    return '<span class="jr-position-maintenance" style="color:#ff6868;font-weight:900">'+label+'</span>';
  }
  function updateNotes() {
    const now=japanNow();
    const official=document.documentElement.classList.contains('company-pc')?officialJRItems():[];
    const replacementBus=[...jrDecIchitsuboConnections(now),...jrDecReplacementBusItems(now)];
    const maintenance=jrPositionMaintenanceTicker(now,jrPositionFeedFresh());
    const railItems=official.length?
      [...official,'発車時刻は所定ダイヤ・実際の運行はJR公式をご確認ください']:railTickerItems(now);
    updatePersistentTicker('rail-note','rail',[
      ...(maintenance?[maintenance]:[]),...replacementBus,
      ...railItems.filter(item=>!maintenance||item!=='JR列車位置情報を確認中')
    ]);
    renderAirportBottomInfo(now);
    updatePersistentTicker('bus-note','bus',busTickerItems(now));
    updatePersistentTicker('port-note','port',ferryTickerItems(now));
    updatePersistentTicker('port-limousine-note','port-limousine',portLimousineTickerItems(now));
  }

  function scale() {
    const wall = $('wall');
    const freeWifiTv = FREEWIFI_TV || new URLSearchParams(location.search).get('freewifi') === '1';
    const companyPc = document.documentElement.classList.contains('company-pc');

    // Company PC keeps the former workplace geometry:
    // leave the desktop/icon area on the left and anchor the board to the right.
    const workplaceGeometry = companyPc || !freeWifiTv;
    const iconSpace = workplaceGeometry ? (window.innerWidth >= 900 ? 300 : 12) : 0;
    const edge = workplaceGeometry ? 16 : 8;
    const usableW = Math.max(320, window.innerWidth - iconSpace - edge * 2);
    const usableH = window.innerHeight - (workplaceGeometry ? 32 : 16);
    const baseH = wall.offsetHeight || 724;
    const ratio = workplaceGeometry
      ? Math.min(0.82, usableW / 1180, usableH / baseH)
      : Math.min(usableW / 1220, usableH / baseH);
    if(companyPc) wall.style.setProperty('--company-wall-scale', String(ratio));

    if (!workplaceGeometry) {
      wall.style.left = '50%';
      wall.style.right = 'auto';
      wall.style.top = '50%';
      wall.style.transformOrigin = 'center center';
      wall.style.transform = `translate(-50%,-50%) scale(${ratio})`;
    } else {
      wall.style.left = 'auto';
      wall.style.right = `${edge}px`;
      wall.style.top = '50%';
      wall.style.transformOrigin = 'right center';
      // Chromium CSS zoom rerenders glyphs and graphics at the final size.
      // Avoid compositor scale() on Windows wallpaper: it blurs the whole board.
      // Keep the same right-hand position and the 300px icon space.
      wall.style.transform = companyPc
        ? 'translateY(-50%)'
        : `translateY(-50%) scale(${ratio})`;
    }
  }

  window.addEventListener('resize', scale);
  window.addEventListener('resize', ()=>activateOverflowScroll(document));
  scale();

  // FreeWiFi/company-PC controller: keep page and departure/arrival timing in lockstep.
  window.MATSUYAMA_TRANSPORT_UI = {
    setMode(index, durationMs) {
      ['rail','air','bus','port'].forEach(rememberScroll);
      state.modeIndex = Number(index) % 2;
      if(FREEWIFI_TV&&document.getElementById('panel-rail')?.classList.contains('freewifi-active')){
        // A direction just entered from another page gets its full 12s slot.
        // Keep its cyclic page index, not a stale timer from the last visit.
        railLoopStates[currentRailDir()].clock=Date.now();
      }
      const duration = Number(durationMs) > 0 ? Number(durationMs) : MODE_SWITCH_MS;
      nextModeSwitchAt = Date.now() + duration;
      renderAll();
      updateModeCountdown();
    },
    getMode() {
      return state.modeIndex % 2;
    },
    setTestDisaster(kind){
      if(!workplaceTestEnabled)return false;
      if(!['','eew','tsunami','weather','summary','all'].includes(kind))return false;
      testDisasterKind=kind;
      if(kind==='eew'||kind==='all')testDisasterArrivalMs=effectiveClockMs()+18000;
      disasterRotationSignature='';
      renderDisaster(japanNow());
      return true;
    },
    getTestDisaster(){return workplaceTestEnabled?testDisasterKind:'';}
  };
  if(workplaceTestEnabled){
    window.addEventListener('matsuyama-test-clock-changed',()=>renderAll());
  }

  // Hold off between the end of overnight service and the 04:30 board rollover.
  // Weather/disaster polling is independent (except while Supabase rejects all scopes).
  function railFastQuiet(now){
    return now.minutes>=60&&now.minutes<TRANSPORT_DAY_START_MINUTE;
  }
  function railFastInterval(now){
    const jr=approachLive.ichitsubo;
    if(!jrPositionFeedFresh()||!jr)return 60000;
    const live=(Array.isArray(jr.approaching)?jr.approaching:[]).some(x=>
      jrPositionUsable(x?.position)&&
      x.minutesToIchitsubo!=null&&Number(x.minutesToIchitsubo)>=0&&Number(x.minutesToIchitsubo)<=6);
    const inbound=(Array.isArray(jr.matsuyamaPassengerArrivals)?jr.matsuyamaPassengerArrivals:[]).some(x=>{
      if(!jrPositionUsable(x?.position)||!/^\d{1,2}:\d{2}$/.test(String(x.arrival||'')))return false;
      const rem=toMinutes(padTime(x.arrival))+Math.max(0,Number(x.delayMinutes)||0)-now.minutes;
      return rem>=0&&rem<=6;
    });
    return live||inbound?30000:60000;
  }
  let fastInFlight=false,fastLastStart=-Infinity;
  async function pollApproach(){
    const now=japanNow();
    if(railFastQuiet(now)){
      if(approachLive.ok){
        Object.assign(approachLive,{ok:false,ichitsubo:null,madonna:null,generatedAtJst:''});
        renderAll();
      }
      return;
    }
    if(fastInFlight||(!useCloudflareJr&&Date.now()<liveQuotaUntil)||Date.now()-fastLastStart<railFastInterval(now))return;
    fastInFlight=true;
    fastLastStart=Date.now();
    try{
      await loadApproach();
      const current=japanNow();
      renderRail(nextRows('rail',current));
      cachedNotes.rail=railTickerItems(current);
      cachedNotes.bus=busTickerItems(current);
      updateNotes();
    }finally{fastInFlight=false;}
  }
  Promise.all([pollApproach(),loadSlowLive(),loadDisasterLive()]).then(()=>renderAll());
  setInterval(pollApproach,5000);
  setInterval(()=>{loadSlowLive().then(()=>renderAll());},60000);
  // Forecast crawler commits the data file independently; poll for updates
  // without a full wallpaper reload. Date and age checks prevent stale hints.
  loadSpecialAircraftForecast();
  loadOfficialJR().then(()=>renderAll());
  setInterval(()=>loadOfficialJR().then(()=>renderAll()),60000);
  setInterval(loadSpecialAircraftForecast,600000);
  loadNationwideSpecialAircraft();
  setInterval(loadNationwideSpecialAircraft,300000);
  setInterval(()=>{loadDisasterLive().then(()=>renderDisaster(japanNow()));},10000);
  renderAll(); setupMonthlyUpdatePrompt();
  checkDeployment();
  setInterval(checkDeployment,DEPLOY_CHECK_MS);
  updateModeCountdown();
  // Re-evaluate the arrival board right at 22:00, rather than waiting
  // for the next slow airport fetch or normal mode rotation.
  let lastArrivalCurfewWindow=japanNow().minutes>=AIRPORT_ARRIVAL_CURFEW_MINUTES;
  let lastAirportArrivalMinute=japanNow().minutes;
  let lastRailBoardMinute=japanNow().time;
  let lastSimulatedMinute=japanNow().iso+'|'+japanNow().time;
  setInterval(()=>{const now=japanNow();
    if(workplaceTestClock.hasOverride()){
      const virtualMinute=now.iso+'|'+now.time;
      if(virtualMinute!==lastSimulatedMinute){
        lastSimulatedMinute=virtualMinute;
        renderAll();
      }
    }$('date-label').textContent=now.date;$('clock-label').innerHTML=`${now.time}<span>:${now.sec}</span>`;renderDisaster(now);renderTopLiveAlert(now);
    const curfewWindow=now.minutes>=AIRPORT_ARRIVAL_CURFEW_MINUTES;
    const arrivalMinuteChanged=now.minutes!==lastAirportArrivalMinute;
    lastAirportArrivalMinute=now.minutes;
    // The JR departure/passage board must roll over at the clock minute,
    // not wait for a possibly failing live feed request.
    if(now.time!==lastRailBoardMinute){
      lastRailBoardMinute=now.time;
      renderRail(nextRows('rail',now));
    }
    if(curfewWindow!==lastArrivalCurfewWindow || arrivalMinuteChanged){
      lastArrivalCurfewWindow=curfewWindow;
      if(currentDirection()==='arrival'){
        renderAir(liveFlightRows(now)||nextRows('air',now));
        renderAirportBottomInfo(now);
      }
    }
    cachedNotes.rail=railTickerItems(now);cachedNotes.air=airportAccessTickerItems(now);cachedNotes.bus=busTickerItems(now);updateNotes();updateModeCountdown();advanceRailLoop(now);},1000);
  if (!FREEWIFI_TV) {
    setInterval(()=>{
      ['rail','air','bus','port'].forEach(rememberScroll);
      state.modeIndex=(state.modeIndex+1)%2;
      nextModeSwitchAt=Date.now()+MODE_SWITCH_MS;
      renderAll();
      updateModeCountdown();
    },MODE_SWITCH_MS);
  }
})();
