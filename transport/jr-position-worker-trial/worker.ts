const JR_POSITIONS_URL = "https://jr-shikoku-api-data-storage.haruk.in/tmp/currentPositions.json";
const JR_DIAGRAM_URL = "https://jr-shikoku-api-data-storage.haruk.in/tmp/diagram-today.json";

type RoutePoint = { station: string; event: string; time: string };
type Route = {
  trainNum: string;
  points: RoutePoint[];
  cityIndex: number;
  passOnly: boolean;
  cityTime: string;
  matsuyamaIndex: number;
  matsuyamaTime: string;
  matsuyamaDepartureIndex: number;
  matsuyamaDepartureTime: string;
  origin: string;
  destination: string;
};

const diagramCache: { at: number; map: Map<string, Route> } = {
  at: 0,
  map: new Map(),
};

function corsHeaders() {
  return {
    "access-control-allow-origin": "*",
    "access-control-allow-methods": "GET, OPTIONS",
    "access-control-allow-headers": "content-type",
    "content-type": "application/json; charset=utf-8",
    "cache-control": "public, max-age=0, s-maxage=10, stale-while-revalidate=20",
  };
}


// RAIL_VEHICLE_IMAGE_PIPELINE_20261015
// Optional, best-effort vehicle images from the same public feeds as the JR Shikoku
// unofficial app. A failed request must not block the train-position board.
const VEHICLE_OPERATION_API = "https://jr-shikoku-backend-api-v1.haruk.in/operation-logs";
const VEHICLE_TRAIN_DATA_API = "https://jr-shikoku-backend-api-v1.haruk.in/train-data";
let vehicleImageCache: {until:number, map:Record<string,any>, available:boolean} | null = null;
const vehicleImageUrl = (raw:unknown):string => {
  if (typeof raw !== "string" || raw.length > 1600) return "";
  try {
    const u=new URL(raw);
    // Only remote train-image hosts documented in upstream public code.
    if(u.protocol!=="https:" || !/(^|\.)haruk\.in$/i.test(u.hostname)) return "";
    if(!/\.(?:png|webp|gif|jpe?g)(?:$|\?)/i.test(u.href) &&
       !/\/webhook\/anpanman-pictures(?:-hub)?\.png/i.test(u.pathname)) return "";
    return u.href;
  } catch {return "";}
};
const vehicleRows = (raw:unknown):Record<string,any>[] => {
  if(Array.isArray(raw)) return raw.filter(x=>x&&typeof x==="object");
  if(!raw || typeof raw!=="object") return [];
  const x=raw as Record<string,any>;
  for(const candidate of [x.data,x.results,x.items,x.logs,x.train_data,x.operation_logs]){
    if(Array.isArray(candidate)) return candidate.filter(v=>v&&typeof v==="object");
  }
  return [];
};
const imageTrainKey=(v:unknown):string=>{
  const raw=String(v??"").trim().split(",")[0].trim();
  return /^(?:回)?\d{1,6}[A-Z]?$/i.test(raw) ? raw.replace(/^回/,"").toUpperCase() : "";
};
// Read rolling-stock series ONLY when the public feed explicitly reports a
// model/form, never from the train number or a generic image filename.
function confirmedVehicleSeries(row: Record<string,unknown>):string {
  for(const key of ["vehicle_series","vehicleSeries","vehicle_type","vehicleType",
    "rolling_stock","rollingStock","car_type","carType","car_series","carSeries",
    "formation_type","formationType","series","vehicle_model","vehicleModel",
    "train_series","trainSeries","vehicle_name","vehicleName","車両形式","車両型式","形式",
    "Type","TrainType","type"]){
    const value=row[key];
    if(typeof value!=="string")continue;
    const name=value.normalize("NFKC").trim().replace(/\s+/g," ");
    if(name.length>0&&name.length<=64&&
      /(?:\d{2,4}\s*(?:系|形|型)|[NE]2000|キハ\s*\d{2,4}|キロ\s*\d{2,4})/i.test(name))
      return name;
  }
  return "";
}

async function fetchVehicleImages():Promise<Record<string,any>>{
  if(vehicleImageCache && Date.now()<vehicleImageCache.until)return vehicleImageCache.map;
  const [ops,trains] = await Promise.allSettled([
    fetchTimeout(VEHICLE_OPERATION_API,false,10000),
    fetchTimeout(VEHICLE_TRAIN_DATA_API,false,10000)
  ]);
  const result:Record<string,any>={};
  // Exact train-number fallback from the source application's train-data.
  const trainDefaults:Record<string,any>={};
  const today=jstNow().iso.slice(0,10);
  const knownSeries:Record<string,{name:string,source:string}>={};
  const seriesConflicts=new Set<string>();
  const recordSeries=(id:string,name:string,source:string)=>{
    if(!id||!name||seriesConflicts.has(id))return;
    if(knownSeries[id]&&knownSeries[id].name!==name){
      delete knownSeries[id];seriesConflicts.add(id);return;
    }
    // When both sources agree, the same-day operating log wins.
    if(!knownSeries[id]||source==="operation-logs")
      knownSeries[id]={name,source};
  };
  // Baseline icon: exact train_id only, never infer vehicle type from M/D suffix.
  if(trains.status==="fulfilled"){
    for(const row of vehicleRows(trains.value)){
      const id=imageTrainKey(row.train_id??row.trainId??row.train_num);
      recordSeries(id,confirmedVehicleSeries(row),"train-data");
      const url=vehicleImageUrl(row.train_info_img_hub)||vehicleImageUrl(row.train_info_img);
      if(id&&url){
        const fallback={north:url,south:url,source:"train-data"};
        result[id]=fallback;
        trainDefaults[id]=fallback;
      }
    }
  }
  if(ops.status==="fulfilled"){
    for(const row of vehicleRows(ops.value)){
      const rowDate=String(row.date??row.operation_date??"").slice(0,10);
      if(rowDate && rowDate!==today)continue;
      if(Number(row.state)===100)continue; // mirrors upstream WebView filtering
      const north=vehicleImageUrl(row.vehicle_img_hub)||vehicleImageUrl(row.vehicle_img);
      const south=vehicleImageUrl(row.vehicle_img_right_hub)||vehicleImageUrl(row.vehicle_img_right);
      const explicitModel=confirmedVehicleSeries(row);
      const ids=[...(Array.isArray(row.train_ids)?row.train_ids:[]),
        ...(Array.isArray(row.related_train_ids)?row.related_train_ids:[])];
      if(typeof row.train_id==="string")ids.push(row.train_id);
      for(const rawId of ids){
        const id=imageTrainKey(rawId);
        if(!id)continue;
        recordSeries(id,explicitModel,"operation-logs");
        if(!north&&!south)continue;
        const existing=result[id];
        if(existing?.source==="operation-logs" &&
          (existing.north!==(north||south) || existing.south!==(south||north))){
          // Multiple consists/rolling-stock images exist for the same train.
          // Do NOT discard the known exact-number base image: use the source
          // application's train-data image as an honest generic-for-that-train
          // fallback, including its live Anpanman picture endpoint.
          const base=trainDefaults[id];
          result[id]=base ? {...base,source:"train-data-conflicting-operation-logs"}
            : {north:"",south:"",source:"ambiguous-operation-logs"};
          continue;
        }
        if(existing?.source==="ambiguous-operation-logs" ||
           existing?.source==="train-data-conflicting-operation-logs")continue;
        result[id]={north:north||south,south:south||north,source:"operation-logs"};
      }
    }
  }
  // JR Shikoku app's published historical icon table and today's user-confirmed
  // Ishizuchi 21 identification. Not a live rolling-stock confirmation.
  // Never override the same-day operation record or exact train-data image.
  if(!result["1021M"] || result["1021M"].source==="ambiguous"){
    if(result["1021M"]?.source!=="ambiguous"){
      result["1021M"]={
        north:"https://storage.haruk.in/s8000ap.png",
        south:"https://storage.haruk.in/s8000ap.png",
        source:"published-icon-fallback"
      };
    }
  }
  for(const [id,model] of Object.entries(knownSeries)){
    result[id]={...(result[id]||{}),vehicleSeries:model.name,
      vehicleSeriesSource:model.source};
  }
  const available=ops.status==="fulfilled"||trains.status==="fulfilled";
  // Keep series updates reasonably prompt while avoiding repeated requests.
  vehicleImageCache={until:Date.now()+(available?25000:15000),map:result,available};
  return result;
}
function withVehicleImage<T extends Record<string,any>>(row:T, icons:Record<string,any>):T{
  const id=imageTrainKey(row.trainNum);
  const found=id?icons[id]:null;
  const direct=confirmedVehicleSeries(row);
  const model=direct||String(found?.vehicleSeries||"");
  let decorated:Record<string,any>={...row};
  if(found?.north||found?.south){
    decorated={...decorated,vehicleImageNorth:found.north||"",
      vehicleImageSouth:found.south||"",vehicleImageSource:found.source};
  }
  if(model){
    decorated.vehicleSeries=model;
    decorated.vehicleSeriesSource=direct?"live-position":found?.vehicleSeriesSource||"";
  }
  return decorated as T;
}

function normalizeStationName(name: unknown) {
  const station=String(name ?? "")
    .replace(/（.*?）/g, "")
    .replace(/予告窓/g, "")
    .trim();
  // 波方 is a real station. Do not treat the trailing 方 as a directional suffix.
  return station==="波方" ? station : station.replace(/方$/g, "").trim();
}

function toMinutes(t: unknown) {
  const m = String(t ?? "").match(/^(\d{1,2}):(\d{2})$/);
  return m ? Number(m[1]) * 60 + Number(m[2]) : NaN;
}

function jstNow() {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Tokyo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date());
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  const h = Number(get("hour"));
  const m = Number(get("minute"));
  return {
    iso: `${get("year")}-${get("month")}-${get("day")}T${get("hour")}:${get("minute")}:${get("second")}+09:00`,
    minutes: h * 60 + m,
  };
}

async function fetchTimeout(url: string, asText = false, timeoutMs = 7000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const r = await fetch(url, {
      signal: controller.signal,
      headers: {
        "user-agent": "Mozilla/5.0 Matsuyama-Patapata/1.0",
        "accept-language": "ja,en;q=0.8",
      },
    });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return asText ? await r.text() : await r.json();
  } finally {
    clearTimeout(timer);
  }
}

function parseDiagramRecord(trainNum: string, raw: unknown): Route | null {
  const points = String(raw ?? "")
    .split("#")
    .map((part) => {
      const cols = part.split(",");
      return {
        station: String(cols[0] ?? "").trim(),
        event: String(cols[1] ?? "").trim(),
        time: String(cols[2] ?? "").trim(),
      };
    })
    .filter((p) => p.station && p.station !== ".");

  if (!points.length) return null;
  const city = points.filter((p) => normalizeStationName(p.station) === "市坪");
  const passengerStop = city.some((p) => !/通/.test(p.event) && /着|発/.test(p.event));
  const cityTimePoint =
    city.find((p) => /通|着|発/.test(p.event) && /^\d{1,2}:\d{2}$/.test(p.time)) ?? city[0];

  const matsuyamaArrivalIndex = points.findIndex((p) =>
    normalizeStationName(p.station) === "松山" &&
    /着/.test(p.event) &&
    /^\d{1,2}:\d{2}$/.test(p.time)
  );
  const matsuyamaAnyIndex = points.findIndex((p) =>
    normalizeStationName(p.station) === "松山" &&
    /着|発|通/.test(p.event) &&
    /^\d{1,2}:\d{2}$/.test(p.time)
  );
  const matsuyamaIndex = matsuyamaArrivalIndex >= 0 ? matsuyamaArrivalIndex : matsuyamaAnyIndex;
  const matsuyamaTime = matsuyamaIndex >= 0 ? String(points[matsuyamaIndex]?.time ?? "") : "";
  const matsuyamaDepartureIndex = points.findIndex((p) =>
    normalizeStationName(p.station) === "松山" &&
    /発/.test(p.event) &&
    /^\d{1,2}:\d{2}$/.test(p.time)
  );
  const matsuyamaDepartureTime = matsuyamaDepartureIndex >= 0
    ? String(points[matsuyamaDepartureIndex]?.time ?? "")
    : "";
  const origin = points.find((p) => normalizeStationName(p.station));
  const terminal =
    [...points].reverse().find((p) => p.station && p.station !== "松山基地") ?? points[points.length - 1];

  return {
    trainNum: String(trainNum),
    points,
    cityIndex: points.findIndex((p) => normalizeStationName(p.station) === "市坪"),
    passOnly: !passengerStop,
    cityTime: cityTimePoint?.time ?? "",
    matsuyamaIndex,
    matsuyamaTime,
    matsuyamaDepartureIndex,
    matsuyamaDepartureTime,
    origin: normalizeStationName(origin?.station ?? ""),
    destination: normalizeStationName(terminal?.station ?? ""),
  };
}

async function loadDiagram() {
  const now = Date.now();
  if (diagramCache.map.size && now - diagramCache.at < 30 * 60 * 1000) return diagramCache.map;

  const json = await fetchTimeout(JR_DIAGRAM_URL) as unknown[];
  const map = new Map<string, Route>();

  for (const obj of Array.isArray(json) ? json : []) {
    if (!obj || typeof obj !== "object") continue;
    for (const [num, raw] of Object.entries(obj as Record<string, unknown>)) {
      const parsed = parseDiagramRecord(num, raw);
      if (parsed) map.set(String(num), parsed);
    }
  }

  if (map.size) {
    diagramCache.map = map;
    diagramCache.at = now;
  }
  return map;
}

function matsuyamaRouteDirection(route: Route) {
  const idx = route.matsuyamaDepartureIndex;
  if (idx < 0) return "";
  const here = normalizeStationName(route.points[idx]?.station);
  const next = route.points.slice(idx + 1)
    .map((p) => normalizeStationName(p.station))
    .find((s) => s && s !== here) ?? "";
  if (/^(市坪|北伊予|南伊予|伊予横田|鳥ノ木|伊予市|向井原|内子|伊予大洲|八幡浜|宇和島)$/.test(next)) return "south";
  if (/^(三津浜|伊予和気|堀江|光洋台|粟井|柳原|伊予北条|今治|伊予西条|新居浜|観音寺|高松|岡山)$/.test(next)) return "north";
  return "";
}

function matsuyamaInboundSide(route: Route) {
  const idx = route.matsuyamaIndex;
  if (idx < 0) return "";
  const here = normalizeStationName(route.points[idx]?.station);
  const prev = route.points.slice(0, idx).reverse()
    .map((p) => normalizeStationName(p.station))
    .find((s) => s && s !== here && s !== "松山基地") ?? "";
  if (/^(三津浜|伊予和気|堀江|光洋台|粟井|柳原|伊予北条|今治|伊予西条|新居浜|観音寺|高松|岡山)$/.test(prev)) return "north";
  if (/^(市坪|北伊予|南伊予|伊予横田|鳥ノ木|伊予市|向井原|内子|伊予大洲|八幡浜|宇和島)$/.test(prev)) return "south";
  return "";
}

function matsuyamaTrainClass(trainNum: string) {
  const m = String(trainNum || "").trim().match(/^(\d+)([A-Z]+)$/i);
  if (!m) return "local";
  const n = Number(m[1]);
  const suffix = String(m[2] || "").toUpperCase();
  if (suffix === "M" && ((n >= 1 && n <= 40) || (n >= 1000 && n <= 1199))) return "limited";
  if (suffix === "D" && n >= 1051 && n <= 1099) return "limited";
  return "local";
}

function routeTerminatesAtMatsuyama(route: Route) {
  if (route.matsuyamaIndex < 0 || !/^\d{1,2}:\d{2}$/.test(route.matsuyamaTime)) return false;
  if (normalizeStationName(route.destination) !== "松山") return false;
  const after = route.points.slice(route.matsuyamaIndex + 1)
    .map((p) => normalizeStationName(p.station))
    .filter((s) => s && s !== "松山" && s !== "松山基地");
  return after.length === 0;
}

function exactStopsAfterMatsuyama(route: Route) {
  const idx = route.matsuyamaDepartureIndex;
  if (idx < 0) return [];
  const out: { station: string; time: string; event: string }[] = [];
  const seen = new Set<string>();
  for (const p of route.points.slice(idx + 1)) {
    const station = normalizeStationName(p.station);
    if (!station || station === "松山基地" || seen.has(station)) continue;
    if (/通/.test(p.event) || !/着|発/.test(p.event) || !/^\d{1,2}:\d{2}$/.test(p.time)) continue;
    // Prefer the arrival event when both arrival/departure points exist.
    const same = route.points.slice(idx + 1).filter((q) =>
      normalizeStationName(q.station) === station &&
      !/通/.test(q.event) &&
      /着/.test(q.event) &&
      /^\d{1,2}:\d{2}$/.test(q.time)
    );
    const t = same[0]?.time || p.time;
    out.push({ station, time: String(t), event: same.length ? "arrival" : "departure" });
    seen.add(station);
  }
  return out;
}

function stationIndexes(route: Route, station: string) {
  const out: number[] = [];
  route.points.forEach((p, i) => {
    if (normalizeStationName(p.station) === station) out.push(i);
  });
  return out;
}

function nextRouteIndex(route: Route, idx: number) {
  if (idx < 0) return -1;
  const here = normalizeStationName(route.points[idx]?.station);
  for (let i = idx + 1; i < route.points.length; i++) {
    if (normalizeStationName(route.points[i].station) !== here) return i;
  }
  return -1;
}

function isDeadhead(pos: Record<string, unknown>, route: Route) {
  const num = String(pos.TrainNum ?? route.trainNum ?? "").trim();
  const type = String(pos.Type ?? pos.type ?? pos.TrainType ?? "").trim();
  // A trailing R alone is not positive evidence of a deadhead.
  // 非公式アプリの列番仕様: R/E=通常回送、A/B/L=基地回送、T=単機回送。
  // 明示的な旅客列車の種別が優先される。
  if (/^(?:普通|各停|各駅停車|local|regional|rapid)(?:$|[:：])/i.test(type)) return false;
  return /回送|deadhead|out.of.service|入換|入れ換え|入替/i.test(type) ||
    /^[0-9]{1,5}[REABLT]$/i.test(num) || /^回[0-9]/.test(num);
}

function isFreight(pos: Record<string, unknown>, route: Route) {
  const num = String(pos.TrainNum ?? route.trainNum ?? "").trim();
  // Current Matsuyama freight pair: Takamatsu Freight Terminal <-> Matsuyama Freight.
  return /^(?:3072|3073)$/.test(num);
}


// Special movements must originate from the live position feed, not solely
// from a timetable. In particular, test runs can be absent from today's diagram.
function liveSpecialKind(pos: Record<string, unknown>, route: Route | null) {
  const num = String(pos.TrainNum ?? route?.trainNum ?? "").trim();
  const type = String(pos.Type ?? pos.type ?? pos.TrainType ?? "").trim();
  if (/試運転|試験運転|検測|試験列車|試送|(^|[^a-z])(?:test|trial|inspection)(?:[^a-z]|$)/i.test(type) ||
      /^試(?:運転)?[0-9]/.test(num)) return "test";
  if (/回送|deadhead|out.of.service|入換|入れ換え|入替/i.test(type) ||
      /^[0-9]{1,4}[AE]$/i.test(num) || /^回[0-9]/.test(num)) return "deadhead";
  if (/貨物|freight/i.test(type) || /^(3072|3073)$/.test(num)) return "freight";
  // Screenshot-confirmed 2026-10-17 RE:MEDIA special 9635M is explicitly
  // labelled 臨時 / 市坪行 even if today's raw position Type says 普通.
  if (num==="9635M" && jstNow().iso.startsWith("2026-10-17"))
    return "extra";
  if (/臨時|extra|special/i.test(type)) return "extra";
  // 明示的な旅客種別は優先。末尾記号の意味は非公式アプリ開発者公開仕様に準拠。
  if (/^(?:普通|各停|各駅停車|local|regional|rapid)(?:$|[:：])/i.test(type)) return "";
  if (/^[0-9]{1,5}[REABLT]$/i.test(num)) return "deadhead";
  if (/^[0-9]{1,5}H$/i.test(num)) return "test";
  // 9xxxD/M は通常「臨時」系統。実際の位置が確認された場合にのみ案内する。
  if (/^9[0-9]{3,4}[DMS]$/i.test(num)) return "extra";
  // 認識できない特殊列番だけ、引き続き種別未確認とする。
  if (/^9[0-9]{3,4}[A-Z]$/i.test(num)) return "unknown";
  return "";
}

function matsuyamaCorridorAt(position: string) {
  const value = String(position ?? "").replace(/駅/g, "");
  const north = /三津浜|伊予和気|堀江|光洋台|粟井|柳原|伊予北条|大浦|浅海|菊間|伊予亀岡|大西|波方|波止浜|今治/.test(value);
  const south = /市坪|北伊予|南伊予|伊予横田|鳥ノ木|伊予市|向井原|伊予大平|伊予中山|伊予立川|内子|五十崎|喜多山|伊予大洲|伊予長浜/.test(value);
  return north && south ? "both" : north ? "north" : south ? "south" : /松山/.test(value) ? "both" : "";
}

function liveSpecialDestination(pos: Record<string, unknown>, route: Route | null) {
  for (const key of ["Destination", "destination", "Dest", "To", "to", "EndStation"]) {
    const value = String(pos[key] ?? "").trim();
    if (value && !/^(?:不明|未取得|—|-)$/.test(value)) return normalizeStationName(value);
  }
  const type = String(pos.Type ?? pos.type ?? "");
  const match = type.match(/^(?:test|trial|試運転|試験運転|回送|臨時)[:：](.+)$/i);
  if (match) return normalizeStationName(match[1]);
  return route?.destination ?? "";
}

function collectMatsuyamaSpecialTrains(positions: Record<string, unknown>[], diagram: Map<string, Route>) {
  const seen = new Set<string>();
  return positions.map((pos) => {
    const num = String(pos.TrainNum ?? "").trim();
    const route = diagram.get(num) ?? diagram.get(num.replace(/^(?:試運転|試|回送|回)/, "")) ?? null;
    const kind = liveSpecialKind(pos, route);
    const position = normalizeStationName(pos.Pos ?? "");
    if (!num || !kind || !position ||
        /^(?:-|—|不明|未取得|取得中|確認中|データなし|位置情報なし)$/.test(position)) return null;
    const corridor = matsuyamaCorridorAt(position);
    const crossesMatsuyama = !!route?.points.some((point) => normalizeStationName(point.station) === "松山");
    // A train elsewhere in Shikoku is not evidence of a Matsuyama movement.
    if (!corridor && !crossesMatsuyama) return null;
    const key = num + "|" + position;
    if (seen.has(key)) return null;
    seen.add(key);
    const stationPoints = route?.points.filter((point) =>
      normalizeStationName(point.station) === "松山" && /着|発|通/.test(point.event)) ?? [];
    const pass = stationPoints.find((point) => /通/.test(point.event));
    const arrival = stationPoints.find((point) => /着/.test(point.event));
    const departure = stationPoints.find((point) => /発/.test(point.event));
    // A labelled Matsuyama yard shunt is not an inbound deadhead or 留置.
    // Require the unofficial position/diagram to explicitly identify 入換;
    // never infer it from the train number or its location alone.
    const remarks = [
      pos.Type, pos.type, pos.TrainType, pos.Destination, pos.destination,
      pos.Status, pos.status, pos.Info, pos.info, pos.Remarks, pos.remarks,
      route?.destination, ...(route?.points ?? []).flatMap(p => [p.station, p.event])
    ].map(v => String(v ?? "").trim()).filter(Boolean);
    const hasYardLabel = remarks.some(v =>
      /松山.*(?:入換|入れ換え|入替)|構内(?:入換|入れ換え|入替)/.test(v));
    const yardShunt = kind === "deadhead" && /松山/.test(position) && hasYardLabel;
    const yardPoint = yardShunt ? route?.points.find(p =>
      /松山/.test(normalizeStationName(p.station)) &&
      /入換|入れ換え|入替/.test(p.event) &&
      /^[0-9]{1,2}:[0-9]{2}$/.test(p.time)) : undefined;
    const stationEvent = yardShunt ? "shunting" :
      pass ? "pass" : arrival && departure ? "arrival_departure" :
      arrival ? "arrival" : departure ? "departure" : "unconfirmed";
    const stationTime = yardShunt ? yardPoint?.time :
      stationEvent === "pass" ? pass?.time :
      stationEvent === "departure" ? departure?.time : arrival?.time;
    const time = /^[0-9]{1,2}:[0-9]{2}$/.test(String(stationTime ?? "")) ? String(stationTime) : "";
    const delay = Number(pos.delay);
    return {
      trainNum: num, kind, position, corridor: corridor || "unknown",
      direction: route ? matsuyamaRouteDirection(route) : "",
      vehicleSeries: confirmedVehicleSeries(pos),
      // Keep date-scoped screenshot evidence separate from live-confirmed
      // arrival/departure times; never fabricate a time or platform.
      eventName: num==="9635M" && jstNow().iso.startsWith("2026-10-17")
        ? "RE:MEDIA FESTIVAL 2026" : "",
      destination: num==="9635M" && jstNow().iso.startsWith("2026-10-17")
        ? "市坪" : liveSpecialDestination(pos, route),
      origin: route?.origin ?? "",
      stationEvent, stationTime: time,
      operationLabel: yardShunt ? "松山駅構内入換" : "",
      stationConfirmed: yardShunt ? !!yardPoint : stationPoints.length > 0,
      delayMinutes: Number.isFinite(delay) ? delay : 0,
      timeSource: time ? "today_diagram" : "unavailable",
      // If the train has no entry in the operating diagram, its event and
      // exact Matsuyama station time must remain explicitly unconfirmed.
    };
  }).filter(Boolean);
}

function displayName(pos: Record<string, unknown>, route: Route) {
  if (isDeadhead(pos, route)) return "回送列車";
  if (isFreight(pos, route)) return "貨物列車";
  const type = String(pos.Type ?? "").replace(/\r/g, "").trim();
  const named = type.match(/^(?:express|rapid):(.+)$/i);
  if (named?.[1]) return named[1].trim();
  return `列車 ${String(pos.TrainNum ?? route.trainNum).trim()}`;
}

function ichitsuboRouteDirection(route: Route) {
  // Infer the actual movement across Ichitsubo from today's diagram,
  // not the service's terminal (freight services may terminate at a depot).
  const i=route.cityIndex;
  if(i<0) return "";
  const before=route.points.slice(0,i).reverse().map(p=>normalizeStationName(p.station)).find(v=>v && v!=="市坪")||"";
  const after=route.points.slice(i+1).map(p=>normalizeStationName(p.station)).find(v=>v && v!=="市坪")||"";
  if(before==="松山" || after==="北伊予" || after==="南伊予") return "south";
  if(after==="松山" || before==="北伊予" || before==="南伊予") return "north";
  return "";
}

function approachingIchitsubo(pos: Record<string, unknown>, route: Route, nowMinutes: number) {
  if (route.cityIndex < 0) return false;
  const clean = String(pos.Pos ?? "")
    .replace(/（.*?）/g, "")
    .replace(/予告窓/g, "")
    .trim();
  if (!clean) return false;

  const delay = Number(pos.delay ?? 0) || 0;
  let scheduledSoon = true;
  if (/^\d{1,2}:\d{2}$/.test(route.cityTime)) {
    let diff = toMinutes(route.cityTime) + delay - nowMinutes;
    if (diff < -720) diff += 1440;
    if (diff > 720) diff -= 1440;
    scheduledSoon = diff >= 0 && diff <= 5;
  }

  if (normalizeStationName(clean) === "市坪") return true;

  if (clean.includes("～")) {
    const [a0, b0] = clean.split("～");
    const a = normalizeStationName(a0);
    const b = normalizeStationName(b0);
    if (a !== "市坪" && b !== "市坪") return false;
    const aIdx = route.points.findIndex((p) => normalizeStationName(p.station) === a);
    const bIdx = route.points.findIndex((p, i) => i > aIdx && normalizeStationName(p.station) === b);
    if (aIdx >= 0 && bIdx >= 0) return b === "市坪" && bIdx === route.cityIndex;
    return scheduledSoon;
  }

  const station = normalizeStationName(clean);
  return stationIndexes(route, station).some((idx) => nextRouteIndex(route, idx) === route.cityIndex && scheduledSoon);
}

async function getIchitsubo(now: { minutes: number }) {
  // Daily diagram remains usable for *scheduled* freight notices even
  // when the separate live-position endpoint has no data or times out.
  const [diagram, positionResult, vehicleImages] = await Promise.all([
    loadDiagram(),
    fetchTimeout(JR_POSITIONS_URL)
      .then((data) => ({ ok:true, data }))
      .catch(() => ({ ok:false, data:null })),
    Promise.resolve({} as Record<string,any>), // JR-only trial: no vehicle illustrations requested.
  ]);

  const pjson = (positionResult.data ?? {}) as Record<string, unknown>;
  const positions = Array.isArray(pjson?.data)
    ? (pjson.data as Record<string, unknown>[]).filter((x) => x && x.TrainNum)
    : [];
  const positionByTrain = new Map(
    positions.map((x) => [String(x.TrainNum), x] as const)
  );

  const approaching = positions.map((pos) => {
    const route = diagram.get(String(pos.TrainNum));
    if (!route || !approachingIchitsubo(pos, route, now.minutes)) return null;

    const delay = Number(pos.delay ?? 0) || 0;
    let diff = 999;
    if (/^\d{1,2}:\d{2}$/.test(route.cityTime)) {
      diff = toMinutes(route.cityTime) + delay - now.minutes;
      if (diff < -720) diff += 1440;
      if (diff > 720) diff -= 1440;
    }

    const specialKind = liveSpecialKind(pos, route);
    const deadhead = specialKind === "deadhead";
    const freight = specialKind === "freight";
    const unclassified = specialKind === "unknown";
    const passing = deadhead || freight || unclassified || route.passOnly;
    const threshold = deadhead || freight ? 2 : passing ? 1 : 4;

    if (Number.isFinite(diff) && !(diff >= 0 && diff <= threshold)) return null;

    let message = "";
    if (deadhead) message = "まもなく　市坪駅を　回送列車が通過します";
    else if (freight) message = "まもなく　市坪駅を　貨物列車が通過します";
    else if (unclassified) message = "まもなく　市坪駅付近を　種別未確認の列車が通ります";
    else if (route.passOnly) message = `まもなく　市坪駅を　${displayName(pos, route)}が通過します`;
    else message = `まもなく　市坪駅に　${route.destination}行がまいります`;

    return {
      alert: true,
      message,
      trainNum: String(pos.TrainNum),
      kind: deadhead ? "deadhead" : freight ? "freight" : unclassified ? "unknown" : route.passOnly ? "pass" : "stop",
      destination: route.destination,
      direction: ichitsuboRouteDirection(route),
      position: String(pos.Pos ?? ""),
      delayMinutes: delay,
      minutesToIchitsubo: Number.isFinite(diff) ? diff : null,
      thresholdMinutes: threshold,
      scheduledIchitsubo: route.cityTime,
    };
  }).filter(Boolean).sort((a: any, b: any) => (a.minutesToIchitsubo ?? 999) - (b.minutesToIchitsubo ?? 999));

  const matsuyamaDeadheads = positions.map((pos) => {
    const route = diagram.get(String(pos.TrainNum));
    if (!route || !isDeadhead(pos, route) || route.matsuyamaIndex < 0) return null;
    const matsuyamaPoint = route.points[route.matsuyamaIndex];
    if (!matsuyamaPoint || !/着/.test(String(matsuyamaPoint.event || ""))) return null;
    if (!/^\d{1,2}:\d{2}$/.test(route.matsuyamaTime)) return null;

    const stations = [...new Set(route.points.map((p) => normalizeStationName(p.station)).filter(Boolean))];
    if (stations.length <= 1) return null;

    const delay = Number(pos.delay ?? 0) || 0;
    let diff = toMinutes(route.matsuyamaTime) + delay - now.minutes;
    if (diff < -720) diff += 1440;
    if (diff > 720) diff -= 1440;
    if (!Number.isFinite(diff) || diff < -2 || diff > 240) return null;

    return {
      trainNum: String(pos.TrainNum),
      kind: "deadhead",
      origin: route.origin || "",
      destination: "松山",
      position: String(pos.Pos ?? ""),
      delayMinutes: delay,
      scheduledMatsuyama: route.matsuyamaTime,
      minutesToMatsuyama: diff,
    };
  }).filter(Boolean).sort((a: any, b: any) => (a.minutesToMatsuyama ?? 999) - (b.minutesToMatsuyama ?? 999));

  // Freight 3072/3073 terminate at Matsuyama Freight Station, not JR Matsuyama.
  // Keep confirmed positions even when the through-time of Matsuyama is absent
  // from the daily diagram. A missing time is NOT a license to invent one.
  // Timetable-only source: today's own operating diagram, not positions.
  // Do not substitute the Matsuyama Freight terminal time for a passage time.
  const matsuyamaFreightSchedules = ["3072","3073"].map((num) => {
    const route=diagram.get(num);
    if(!route) return null;
    const matsuyamaPoint=route.points.find(p=>
      normalizeStationName(p.station)==="松山" &&
      /^\d{1,2}:\d{2}$/.test(p.time) &&
      /通|着|発/.test(p.event));
    const scheduledMatsuyama=matsuyamaPoint?.time || "";
    const scheduledIchitsubo=/^\d{1,2}:\d{2}$/.test(route.cityTime)
      ? route.cityTime : "";
    if(!scheduledMatsuyama && !scheduledIchitsubo) return null;
    return {
      trainNum:num,kind:"freight",direction:num==="3072"?"north":"south",
      origin:route.origin||"",destination:route.destination||"",
      scheduledMatsuyama,scheduledIchitsubo,
      timeSource:"today_diagram",positionConfirmed:false,
    };
  }).filter(Boolean);

  const matsuyamaFreights = positions.map((pos) => {
    const num=String(pos.TrainNum||"").trim();
    if (!/^(3072|3073)$/.test(num)) return null;
    const route=diagram.get(num);
    if (!route || (route.matsuyamaIndex<0 && route.cityIndex<0)) return null;
    const position=normalizeStationName(pos.Pos ?? "");
    if(!position || /^(?:-|—|不明|未取得|取得中|確認中|データなし|位置情報なし)$/.test(position)) return null;
    const scheduled=/^\d{1,2}:\d{2}$/.test(route.matsuyamaTime)
      ? route.matsuyamaTime : "";
    const delay=Number(pos.delay)||0;
    const diff=scheduled ? toMinutes(scheduled)+delay-now.minutes : null;
    return {
      trainNum:num,kind:"freight",origin:route.origin||"",
      destination:route.destination||"",
      direction:num==="3072"?"north":"south",
      position,delayMinutes:delay,
      scheduledMatsuyama:scheduled,
      minutesToMatsuyama:Number.isFinite(diff)?diff:null,
      timeSource:scheduled?"today_diagram":"unavailable",
    };
  }).filter(Boolean).sort((a:any,b:any)=>
    (a.minutesToMatsuyama ?? 9999)-(b.minutesToMatsuyama ?? 9999));

  // Actual diagram-based transfers, NOT a claim that the connecting operator
  // will hold a train. Only a timed arrival and timed later LOCAL departure at
  // the same station produce a connection candidate. Platform numbers are
  // deliberately omitted: today's diagram has no confirmed platform data.
  // Build this station index ONCE per invocation rather than once for every
  // Matsuyama train. The live API is polled every 10 seconds.
  const localTransfersByStation = (()=>{
    const byStation=new Map<string,Array<{
      route:Route,departure:number,arrival:number,departureText:string
    }>>();
    for(const route of diagram.values()){
      const number=String(route.trainNum||"");
      if(!/^\d{1,5}[MD]$/i.test(number)||
         Number(number.replace(/\D/g,""))>=8000 ||
         matsuyamaTrainClass(number)!=="local")continue;
      route.points.forEach((p,i)=>{
        if(!/発/.test(p.event)||/通/.test(p.event))return;
        const station=normalizeStationName(p.station);
        const departure=toMinutes(p.time);
        if(!station||!Number.isFinite(departure))return;
        const later=route.points.slice(i+1).find(q=>
          normalizeStationName(q.station)!==station &&
          normalizeStationName(q.station)!=="松山基地");
        if(!later)return;
        // Use a same-station arrival when the local stops BEFORE this train.
        // This establishes its scheduled dwell, never a guaranteed hold.
        const previous=route.points.slice(0,i).reverse()
          .find(q=>normalizeStationName(q.station)===station &&
            /着/.test(q.event)&&Number.isFinite(toMinutes(q.time)));
        const arrival=previous?toMinutes(previous.time):NaN;
        const list=byStation.get(station)||[];
        list.push({route,departure,arrival,departureText:p.time});
        byStation.set(station,list);
      });
    }
    return byStation;
  })();
  function timetableLocalTransfers(source: Route) {
    const home=source.matsuyamaDepartureIndex;
    if(home<0)return [];
    const byStation=localTransfersByStation;
    const earlierStations=new Set(source.points.slice(0,home+1)
      .map(x=>normalizeStationName(x.station)));
    const results:Array<Record<string,unknown>>=[];
    const seen=new Set<string>();
    for(let i=home+1;i<source.points.length;i++){
      const p=source.points[i];
      const station=normalizeStationName(p.station);
      if(!station||!/着/.test(p.event)||/通/.test(p.event))continue;
      const arrival=toMinutes(p.time);
      if(!Number.isFinite(arrival)||station==="松山基地")continue;
      // A passing train doesn't serve the skipped station: a local train
      // stopping there is a useful onward connection.
      const sourceAfter=source.points.slice(i+1)
        .filter(x=>!/通/.test(x.event)&&/着|発/.test(x.event))
        .map(x=>normalizeStationName(x.station)).filter(Boolean);
      const through=new Set(sourceAfter);
      const viable=(byStation.get(station)||[]).filter(candidate=>{
        if(candidate.route.trainNum===source.trainNum)return false;
        const gap=candidate.departure-arrival;
        if(gap<4||gap>40)return false;
        const r=candidate.route,depPoint=r.points.findIndex(q=>
          normalizeStationName(q.station)===station &&
          /発/.test(q.event)&&toMinutes(q.time)===candidate.departure);
        const onward=r.points.slice(depPoint+1)
          .map(x=>normalizeStationName(x.station))
          .filter(x=>x&&x!==station&&x!=="松山基地");
        if(!onward.length)return false;
        if(earlierStations.has(onward[0]))return false;
        // A transfer is useful only if the new service reaches somewhere the
        // current train won't, or if the incoming train terminates here.
        return sourceAfter.length===0 || onward.some(x=>!through.has(x));
      }).sort((a,b)=>{
        const aw=Number.isFinite(a.arrival)&&a.arrival<=arrival &&
            a.departure>=arrival?0:1;
        const bw=Number.isFinite(b.arrival)&&b.arrival<=arrival &&
            b.departure>=arrival?0:1;
        return aw-bw || a.departure-b.departure;
      });
      for(const cand of viable.slice(0,2)){
        const key=station+"|"+cand.route.trainNum+"|"+cand.departure;
        if(seen.has(key))continue;seen.add(key);
        const waiting=Number.isFinite(cand.arrival)&&
          cand.arrival<=arrival&&cand.arrival>=arrival-60;
        const localDestination=normalizeStationName(cand.route.destination);
        results.push({
          station,arrival:padHHMM(arrival),trainNum:cand.route.trainNum,
          destination:localDestination,departure:cand.departureText,
          minutes:cand.departure-arrival,
          scheduledLocalArrival:waiting?padHHMM(cand.arrival):"",
          localArrivesFirst:waiting,
          source:"today_diagram",platformConfirmed:false
        });
      }
      earlierStations.add(station);
    }
    return results.sort((a:any,b:any)=>
      toMinutes(a.arrival)-toMinutes(b.arrival) ||
      Number(b.localArrivesFirst)-Number(a.localArrivesFirst))
      .slice(0,6);
  }
  function padHHMM(minutes:number) {
    return String(Math.floor(minutes/60)).padStart(2,"0")+":"+
      String(minutes%60).padStart(2,"0");
  }
  // Detect potential meets during a local's scheduled station dwell.
  // A 2-platform/4-track station can involve opposite-direction trains, but
  // timetable coincidence is NOT proof of dispatch hold or platform assignment.
  const meetingEventsByStation=(()=>{
    const index=new Map<string,Array<{
      route:Route,trainNum:string,kind:string,event:string,time:number
    }>>();
    for(const route of diagram.values()){
      const trainNum=String(route.trainNum||"").trim();
      if(!/^(?:\d{1,5}[MD]|\d{4})$/i.test(trainNum))continue;
      const kind=/^(?:3072|3073)$/.test(trainNum)?"freight":
        matsuyamaTrainClass(trainNum);
      for(const p of route.points){
        if(!/着|発|通/.test(p.event))continue;
        const station=normalizeStationName(p.station),minute=toMinutes(p.time);
        if(!station||!Number.isFinite(minute))continue;
        const records=index.get(station)||[];
        records.push({route,trainNum,kind,
          event:/通/.test(p.event)?"pass":/着/.test(p.event)?"arrival":"departure",
          time:minute});
        index.set(station,records);
      }
    }
    return index;
  })();
  function stationPathRelation(a:Route,b:Route,station:string) {
    const aNames=a.points.map(p=>normalizeStationName(p.station));
    const bNames=b.points.map(p=>normalizeStationName(p.station));
    const aAt=aNames.indexOf(station),bAt=bNames.indexOf(station);
    if(aAt<0||bAt<0)return '';
    // Two common stations, encountered in inverse order, establish opposing
    // travel. A mere shared platform at one junction cannot establish it.
    let reverse=0,forward=0;
    for(const name of new Set(aNames)){
      if(!name||name===station)continue;
      const ia=aNames.indexOf(name),ib=bNames.indexOf(name);
      if(ia<0||ib<0)continue;
      const sign=(ia-aAt)*(ib-bAt);
      if(sign<0)reverse++;
      if(sign>0)forward++;
    }
    return reverse>0&&forward===0?'opposing':
      forward>0&&reverse===0?'same':'';
  }
  function timetableLocalOpposingMeets(route:Route) {
    if(matsuyamaTrainClass(String(route.trainNum||""))!=="local"||
       route.matsuyamaDepartureIndex<0)return [];
    const points=route.points.slice(route.matsuyamaDepartureIndex+1);
    const list:Array<Record<string,unknown>>=[];
    const seen=new Set<string>();
    for(let i=0;i<points.length;i++){
      const p=points[i],station=normalizeStationName(p.station);
      if(!station||!/着/.test(p.event)||/通/.test(p.event))continue;
      const arrival=toMinutes(p.time);
      if(!Number.isFinite(arrival))continue;
      const end=points.slice(i+1).find(q=>
        normalizeStationName(q.station)===station&&
        /発/.test(q.event)&&Number.isFinite(toMinutes(q.time)));
      if(!end)continue;
      const departure=toMinutes(end.time),dwell=departure-arrival;
      if(dwell<2||dwell>45)continue; // Real dwell, not a terminal layover.
      const choices=(meetingEventsByStation.get(station)||[])
        .filter(other=>other.trainNum!==route.trainNum &&
          other.time>=arrival && other.time<=departure)
        .map(other=>({...other,relation:
          stationPathRelation(route,other.route,station)}))
        .filter(other=>other.relation==='opposing' ||
          (other.relation==='same' &&
            (other.kind==='limited'||other.event==='pass')))
        .sort((a,b)=>a.time-b.time||a.trainNum.localeCompare(b.trainNum));
      for(const candidate of choices){
        const key=station+"|"+candidate.trainNum;
        if(seen.has(key))continue;
        seen.add(key);
        list.push({
          station,arrival:padHHMM(arrival),departure:padHHMM(departure),
          dwellMinutes:dwell,counterTrainNum:candidate.trainNum,
          counterTrainClass:candidate.kind,
          // The actual diagram route supplies the other train's terminal.
          // Never infer a destination from train number or running direction.
          counterDestination:String(candidate.route.destination || "").trim(),
          counterEvent:candidate.event,counterTime:padHHMM(candidate.time),
          movement:candidate.relation,source:"today_diagram",
          platformConfirmed:false,actualHoldConfirmed:false
        });
      }
    }
    return list.slice(0,5);
  }
  const matsuyamaSchedule = [...diagram.values()].map((route) => {
    if (route.matsuyamaDepartureIndex < 0 || !/^\d{1,2}:\d{2}$/.test(route.matsuyamaDepartureTime)) return null;
    const num = String(route.trainNum || "").trim();
    if (/^[0-9]{1,4}[AE]$/i.test(num) || /^(?:3072|3073)$/.test(num)) return null;
    // A train ending in R is a passenger departure only if the live feed
    // explicitly identifies it as such; otherwise it is shown as a separately
    // observed, type-unconfirmed movement.
    if (/^[0-9]{1,4}R$/i.test(num)) {
      const observed = positionByTrain.get(num);
      if (!observed || !/^(?:普通|各停|各駅停車|local|regional|rapid)(?:$|[:：])/i
        .test(String(observed.Type ?? observed.type ?? observed.TrainType ?? "").trim())) return null;
    }
    const direction = matsuyamaRouteDirection(route);
    if (!direction) return null;

    const stops = exactStopsAfterMatsuyama(route);
    const terminal = stops.length ? stops[stops.length - 1] : null;
    return {
      trainNum: num,
      trainClass: matsuyamaTrainClass(num),
      departure: route.matsuyamaDepartureTime,
      direction,
      destination: route.destination || terminal?.station || "",
      stops,
      terminal,
      // Diagram-based local connections, no unverified platform or hold claims.
      transfers: timetableLocalTransfers(route),
      meets: timetableLocalOpposingMeets(route),
    };
  }).filter(Boolean).sort((a: any, b: any) => toMinutes(a.departure) - toMinutes(b.departure));

  // Shiokaze and Ishizuchi are ONE departure from Matsuyama until Utazu,
  // then separate service portions to Okayama and Takamatsu. Resolve each
  // Takamatsu portion against today's independent 10xxM diagram, not an
  // approximate shared "usual stops" list. Source train IDs must agree.
  const matsuyamaJoinedPortions = (matsuyamaSchedule as Record<string,any>[])
    .flatMap(main=>{
      const id=String(main.trainNum||"");
      const m=id.match(/^(\d{1,2})M$/);
      const n=m?Number(m[1]):NaN;
      if(main.direction!=="north" || main.destination!=="岡山" ||
         !Number.isInteger(n) || n<4 || n>30 || n%2!==0)return [];
      const joinedNum="10"+String(n).padStart(2,"0")+"M";
      const branch=diagram.get(joinedNum);
      const sharedStops=(main.stops as {station:string,time:string}[])||[];
      const junctionIndex=sharedStops.findIndex(s=>
        normalizeStationName(s.station)==="宇多津" &&
        Number.isFinite(toMinutes(s.time)));
      if(!branch || branch.destination!=="高松" || junctionIndex<0)return [];
      const junctionDepartIndex=branch.points.findIndex(p=>
        normalizeStationName(p.station)==="宇多津" &&
        /発/.test(p.event) && Number.isFinite(toMinutes(p.time)));
      if(junctionDepartIndex<0)return [];
      const diff=toMinutes(branch.points[junctionDepartIndex].time) -
        toMinutes(sharedStops[junctionIndex].time);
      if(!Number.isFinite(diff) || diff<0 || diff>8)return [];
      const branchStops:{station:string,time:string,event:string}[]=[];
      const seen=new Set<string>();
      for(const point of branch.points.slice(junctionDepartIndex+1)){
        const station=normalizeStationName(point.station);
        if(!station || seen.has(station) || /通/.test(point.event) ||
           !/着|発/.test(point.event) ||
           !Number.isFinite(toMinutes(point.time)))continue;
        seen.add(station);
        branchStops.push({station,time:point.time,event:/着/.test(point.event)?"arrival":"departure"});
      }
      if(!branchStops.length ||
         branchStops[branchStops.length-1].station!=="高松")return [];
      return [{
        trainNum:joinedNum,trunkTrainNum:id,trainClass:"limited",
        direction:"north",departure:String(main.departure),
        destination:"高松",junction:"宇多津",
        stops:[...sharedStops.slice(0,junctionIndex+1),...branchStops]
      }];
    });


  // Dated, exact-stop diagram connections for Matsuyama limited expresses.
  // Do not infer a connection from a destination label or guarantee a hold.
  // Diagram routes are refreshed by the existing cache and use today's times.
  const regionalHubIndex=(()=>{
    const hubs=new Set(["多度津","宇多津","高松","宇和島"]);
    const byStation=new Map<string,Array<{
      route:Route,index:number,departure:number,after:string[]
    }>>();
    for(const route of diagram.values()){
      if(!/^\d{1,5}[MD]$/i.test(String(route.trainNum||"")))continue;
      route.points.forEach((p,i)=>{
        const station=normalizeStationName(p.station);
        if(!hubs.has(station)||!/発/.test(p.event)||/通/.test(p.event))return;
        const departure=toMinutes(p.time);
        if(!Number.isFinite(departure))return;
        const after=route.points.slice(i+1)
          .filter(q=>/着|発/.test(q.event)&&!/通/.test(q.event))
          .map(q=>normalizeStationName(q.station))
          .filter(x=>x&&x!==station&&x!=="松山基地");
        if(!after.length)return;
        const rows=byStation.get(station)||[];
        rows.push({route,index:i,departure,after});
        byStation.set(station,rows);
      });
    }
    for(const rows of byStation.values())rows.sort((a,b)=>a.departure-b.departure);
    return byStation;
  })();

  // JR Shikoku exact public service identifiers. Restrict these regional
  // connections to confirmed limited-express train IDs, never arbitrary D trains.
  function regionalLimitedExpressName2026(trainNum:string,area:string):string {
    const m=String(trainNum||"").match(/^(\d+)D$/i);
    if(!m)return "";
    const n=Number(m[1]);
    if(area==="徳島"&&n>=3001&&n<=3033&&n%2===1)
      return "うずしお"+(n-3000)+"号";
    if(area==="高知"||area==="阿波池田"){
      if(n>=31&&n<=59&&n%2===1)return "南風"+(n-30)+"号";
      if(n>=2001&&n<=2011&&n%2===1)return "しまんと"+(n-2000)+"号";
    }
    return "";
  }

  function timetableRegionalConnections2026(main:Record<string,any>) {
    if(main.trainClass!=="limited")return [];
    const sourceRoute=diagram.get(String(main.trainNum||""));
    if(!sourceRoute||sourceRoute.matsuyamaDepartureIndex<0)return [];
    const joined=(matsuyamaJoinedPortions as Record<string,any>[])
      .find(x=>String(x.trunkTrainNum)===String(main.trainNum));
    const entries:Record<string,any>[]=[];
    const named=[
      {area:"高知",hub:"多度津",point:"高知"},
      {area:"阿波池田",hub:"多度津",point:"阿波池田"},
      {area:"徳島",hub:"高松",point:"徳島"},
      {area:"予土線",hub:"宇和島",point:"江川崎"},
      {area:"岡山",hub:"宇多津",point:"岡山"}
    ];
    const arrivalAt=(hub:string):number=>{
      const point=sourceRoute.points.slice(sourceRoute.matsuyamaDepartureIndex+1)
        .find(p=>normalizeStationName(p.station)===hub &&
          /着/.test(p.event)&&Number.isFinite(toMinutes(p.time)));
      if(point)return toMinutes(point.time);
      if(hub==="高松"&&joined){
        const stop=(joined.stops as Record<string,any>[]).find(x=>
          normalizeStationName(x.station)==="高松" &&
          Number.isFinite(toMinutes(x.time)));
        if(stop)return toMinutes(stop.time);
      }
      return NaN;
    };
    for(const spec of named){
      if(main.direction==="south" && spec.area!=="予土線")continue;
      if(main.direction==="north" && spec.area==="予土線")continue;
      if(spec.area==="岡山"&&main.destination==="岡山")continue;
      const arrival=arrivalAt(spec.hub);
      if(!Number.isFinite(arrival))continue;
      const candidates=(regionalHubIndex.get(spec.hub)||[]).filter(c=>{
        if(String(c.route.trainNum)===String(main.trainNum))return false;
        const gap=c.departure-arrival;
        if(gap<5||gap>60)return false;
        if(["高知","阿波池田","徳島"].includes(spec.area) &&
          !regionalLimitedExpressName2026(String(c.route.trainNum),spec.area))
          return false;
        if(!c.after.includes(spec.point)){
          // Some Yodo services terminate at Kinaga (short of Ekawasaki).
          if(!(spec.area==="予土線"&&
              c.after.some(x=>["務田","伊予宮野下","近永","松丸","江川崎","窪川"].includes(x))))return false;
        }
        if(spec.area==="徳島"&&spec.hub==="高松"&&!joined)return false;
        // Require the departing train to head away from the arrival corridor.
        if(spec.area==="高知"||spec.area==="阿波池田"){
          if(!c.after.includes("阿波池田"))return false;
        }
        return true;
      });
      if(!candidates.length)continue;
      const best=candidates[0];
      entries.push({
        area:spec.area,station:spec.hub,
        arrival:padHHMM(arrival),departure:padHHMM(best.departure),
        minutes:best.departure-arrival,
        trainNum:String(best.route.trainNum),
        trainClass:spec.area==="予土線"?"local":"limited",
        service:regionalLimitedExpressName2026(String(best.route.trainNum),spec.area),
        destination:normalizeStationName(best.route.destination),
        source:"today_diagram",platformConfirmed:false,connectionGuaranteed:false
      });
    }
    return entries;
  }
  for(const entry of matsuyamaSchedule as Record<string,any>[]){
    entry.regionalTransfers=timetableRegionalConnections2026(entry);
  }

  // Position-confirmed Matsuyama departures only. The diagram gives the
  // schedule, but never makes a train live unless currentPositions contains
  // a matching train number with a real position.
  const matsuyamaActiveTrains = matsuyamaSchedule.map((scheduled) => {
    const pos = positionByTrain.get(String(scheduled.trainNum));
    if (!pos) return null;
    const position = normalizeStationName(pos.Pos ?? "");
    if (!position || /^(?:-|—|不明|未取得|取得中|確認中|データなし)$/.test(position)) return null;
    const rawDelay = Number(pos.delay);
    return {
      trainNum: scheduled.trainNum,
      direction: scheduled.direction,
      departure: scheduled.departure,
      destination: scheduled.destination,
      trainClass: scheduled.trainClass,
      position,
      delayMinutes: Number.isFinite(rawDelay) ? rawDelay : 0,
    };
  }).filter(Boolean);

  const matsuyamaTerminatingArrivals = [...diagram.values()].map((route) => {
    const num = String(route.trainNum || "").trim();
    if (!routeTerminatesAtMatsuyama(route)) return null;
    if (/^[0-9]{1,4}[AE]$/i.test(num) || /^(?:3072|3073)$/.test(num)) return null;
    if (/^[0-9]{1,4}R$/i.test(num)) {
      const observed = positionByTrain.get(num);
      if (!observed || !/^(?:普通|各停|各駅停車|local|regional|rapid)(?:$|[:：])/i
        .test(String(observed.Type ?? observed.type ?? observed.TrainType ?? "").trim())) return null;
    }
    const side = matsuyamaInboundSide(route);
    if (!side) return null;

    const arrival = String(route.matsuyamaTime || "");
    const trainClass = matsuyamaTrainClass(num);
    const maxGap = trainClass === "limited" ? 45 : 30;
    const candidates = matsuyamaSchedule.filter((x: any) => {
      if (!x || x.direction !== side || x.trainClass !== trainClass) return false;
      let gap = toMinutes(x.departure) - toMinutes(arrival);
      if (gap < -720) gap += 1440;
      return gap >= 4 && gap <= maxGap;
    });

    // Only claim "turnback" when today's diagram produces one unambiguous
    // same-corridor/same-class departure in a short turn-around window.
    const turnback = candidates.length === 1
      ? {
          trainNum: candidates[0].trainNum,
          departure: candidates[0].departure,
          direction: candidates[0].direction,
          destination: candidates[0].destination,
        }
      : null;

    const livePos = positionByTrain.get(num);
    const rawDelay = livePos?.delay;
    const numericDelay = Number(rawDelay);
    return {
      trainNum: num,
      trainClass,
      arrival,
      side,
      origin: route.origin || "",
      position: String(livePos?.Pos ?? ""),
      delayMinutes: Number.isFinite(numericDelay) ? numericDelay : 0,
      liveState: typeof rawDelay === "string" && rawDelay ? rawDelay : "",
      turnback,
    };
  }).filter(Boolean).sort((a: any, b: any) => toMinutes(a.arrival) - toMinutes(b.arrival));

  // Matsuyama is a major turnback terminal. Prefer a train known from today's
  // operating diagram to terminate and have ONE plausible subsequent departure.
  // This is a planned turnback only: the app cannot promise a specific set
  // or that the service is actually still using that rolling stock.
  const mappedInboundTurnbacks=new Map(matsuyamaTerminatingArrivals
    .filter(x=>x.turnback).map(x=>[x.trainNum,x.turnback]));

  // All *scheduled* passenger arrivals at JR Matsuyama from today's EXISTING
  // operating diagram. This includes through trains as well as terminators:
  // never invent arrival times, platform numbers, or live position fixes.
  // IMPORTANT route.passOnly means 市坪 pass-through, NOT 松山 non-stop.
  // Require explicit "松山 着" event below instead of filtering on passOnly.
  const matsuyamaPassengerArrivals=[...diagram.values()].flatMap(route=>{
    const trainNum=String(route.trainNum||"").trim();
    if(!/^\d{1,5}[MD]$/i.test(trainNum)||
       /^(?:3072|3073)$/i.test(trainNum))return [];
    const terminal=routeTerminatesAtMatsuyama(route);
    if(Number(trainNum.replace(/\D/g,""))>=8000 && !terminal)return [];
    const side=matsuyamaInboundSide(route);
    if(!side)return [];
    const actualArrival=route.points.find((p,i)=>i>=route.matsuyamaIndex &&
      normalizeStationName(p.station)==="松山" &&
      /着/.test(p.event)&&!/通/.test(p.event)&&
      /^\d{1,2}:\d{2}$/.test(p.time));
    if(!actualArrival)return [];
    const num=String(trainNum);
    const live=positionByTrain.get(num);
    if(live&&(isDeadhead(live,route)||isFreight(live,route)))return [];
    const pos=normalizeStationName(String(live?.Pos??""));
    const positionConfirmed=!!pos&&!/^(?:松山|松山駅|—|-|不明|未取得|取得中|確認中)$/.test(pos);
    const inboundPoints=route.points.slice(0,route.matsuyamaIndex);
    const originDeparture=inboundPoints.find(p=>
      /発/.test(p.event)&&/^\d{1,2}:\d{2}$/.test(p.time)&&
      !/基地|車庫|留置/.test(normalizeStationName(p.station)));
    const originStation=normalizeStationName(originDeparture?.station||route.origin||"");
    const beforeOriginDeparture=!!originDeparture&&
      now.minutes<toMinutes(originDeparture.time);
    const inYard=positionConfirmed&&/基地|車庫|留置/.test(pos);
    // Yard whereabouts are explicit live evidence, never inferred from a missing fix.
    const displayPosition=inYard
      ? (beforeOriginDeparture?"車庫で待機中（位置情報）":"車庫付近（位置情報）")
      : positionConfirmed&&beforeOriginDeparture&&pos===originStation
        ? originStation+"駅で発車待ち（位置情報）"
        : positionConfirmed?pos:"";
    // A timetable alone proves pre-departure status, not physical stabling.
    const scheduledPreDeparture=!positionConfirmed&&beforeOriginDeparture&&
      !!originStation&&!/基地|車庫|留置/.test(originStation)
        ? originStation+"駅 発車前（所在未確認）":"";
    const delay=Number(live?.delay);
    return [{
      trainNum:num,trainClass:matsuyamaTrainClass(num),side,
      arrival:String(actualArrival.time),origin:String(route.origin||""),
      destination:String(route.destination||""),terminating:terminal,
      position:displayPosition,
      scheduledPreDeparture,
      // Pass intermediate checkpoints for this exact inbound train through to
      // the LED. The downstream display uses these only for schedule estimates.
      stops:route.points.slice(0,route.matsuyamaIndex+1)
        .filter(p=>p.station&&/^\d{1,2}:\d{2}$/.test(p.time))
        .map(p=>({station:p.station,time:p.time,event:
          /発/.test(p.event)?"departure":/着/.test(p.event)?"arrival":
          /通/.test(p.event)?"pass":"timetable"})),
      delayMinutes:positionConfirmed&&Number.isFinite(delay)&&delay>0&&delay<=60?delay:0,
      turnback:terminal?(mappedInboundTurnbacks.get(num)||null):null,
      source:"today_diagram",platform:""
    }];
  });
  // Conflicting timetable variants with identical unconfirmed arrival and
  // turnback information are one service, not two confirmed trains.
  const ledArrivalKey=(x:Record<string,any>)=>[
    x.side,x.arrival,x.trainClass,x.origin,x.destination,
    x.terminating,x.turnback?.departure||"",x.turnback?.destination||""
  ].join("|");
  // Prefer position-confirmed train when the diagram has an unobserved
  // alternate code for the same service (e.g. 8094D / 9094D).
  const confirmedLedArrivalKeys=new Set(matsuyamaPassengerArrivals
    .filter(x=>!!x.position).map(ledArrivalKey));
  const seenUnconfirmedLedArrivals=new Set<string>();
  const uniqueMatsuyamaPassengerArrivals=matsuyamaPassengerArrivals
    .filter(x=>{
      if(x.position)return true;
      const key=ledArrivalKey(x);
      if(confirmedLedArrivalKeys.has(key)||seenUnconfirmedLedArrivals.has(key))
        return false;
      seenUnconfirmedLedArrivals.add(key);return true;
    }).sort((a,b)=>toMinutes(a.arrival)-toMinutes(b.arrival));

  // Live-confirmed approach only. Timetable-only services are never announced
  // as "まもなく到着します", and a train already at Matsuyama is excluded.
  const matsuyamaInboundArrivalAlerts=[...diagram.values()].flatMap(route=>{
    const num=String(route.trainNum||"").trim();
    if(!/^\d{1,5}[MD]$/i.test(num))return [];
    // Some valid terminating train numbers begin with 8 or 9. They must not
    // be thrown out merely because they are 8000-series diagram variants.
    const isTerminator=routeTerminatesAtMatsuyama(route);
    if(Number(num.replace(/\D/g,""))>=8000&&!isTerminator)return [];
    const side=matsuyamaInboundSide(route);
    if(!side)return [];
    const arrivalPoint=route.points.find((p,i)=>
      i>=route.matsuyamaIndex &&
      normalizeStationName(p.station)==="松山" &&
      /着/.test(p.event)&&!/通/.test(p.event) &&
      /^\d{1,2}:\d{2}$/.test(p.time));
    if(!arrivalPoint)return [];
    const live=positionByTrain.get(num);
    if(!live||isDeadhead(live,route)||isFreight(live,route))return [];
    const position=normalizeStationName(String(live.Pos??"").trim());
    if(!position||/^(?:松山|松山駅|松山基地|—|-|不明|未取得|取得中|確認中)$/.test(position))
      return [];
    const nearSouth=/(?:市坪|北伊予|南伊予)/.test(position);
    const nearNorth=/(?:三津浜|伊予和気)/.test(position);
    if(!(side==="south"?nearSouth:nearNorth))return [];
    // Delay is meaningful only when reported as a finite, bounded number.
    const delay=Number(live.delay);
    const delayMinutes=Number.isFinite(delay)&&delay>=0&&delay<=60?delay:0;
    return [{
      trainNum:num,side,arrival:arrivalPoint.time,
      position,trainClass:matsuyamaTrainClass(num),
      delayMinutes,plannedTurnback:mappedInboundTurnbacks.has(num),
      turnbackDeparture:mappedInboundTurnbacks.get(num)?.departure||"",
      source:"live_position_and_today_diagram",
      confirmedApproach:true
    }];
  });
  // The daily diagram may include multiple unconfirmed train-number variants
  // for the SAME terminating service (e.g. 8094D and 9094D, both 18:30
  // Yawatahama -> Matsuyama and both linked to 4655D). Do not render
  // duplicate identical arrivals while neither variant has a live position.
  // Position-confirmed trains are kept as distinct observations.
  const uniqueMatsuyamaTerminatingArrivals: Record<string,any>[] = [];
  const unconfirmedArrivalKeys = new Map<string, Record<string,any>>();
  for (const raw of matsuyamaTerminatingArrivals) {
    const x = raw as Record<string,any>;
    const pos=String(x.position??"").trim();
    const positionConfirmed=pos!=="" && !/^(?:-|—|不明|未取得|取得中|確認中|データなし|位置情報なし)$/.test(pos);
    const turn=x.turnback || {};
    const identity=[
      x.side,x.arrival,x.trainClass,x.origin,
      turn.trainNum || "",turn.departure || "",turn.destination || ""
    ].join("|");
    const matched = !positionConfirmed ? unconfirmedArrivalKeys.get(identity) : null;
    if (matched) {
      if(!matched.possibleTrainNums.includes(x.trainNum))matched.possibleTrainNums.push(x.trainNum);
      continue;
    }
    const entry={...x,possibleTrainNums:[x.trainNum]};
    uniqueMatsuyamaTerminatingArrivals.push(entry);
    if(!positionConfirmed)unconfirmedArrivalKeys.set(identity,entry);
  }
  const matsuyamaSpecialTrains = collectMatsuyamaSpecialTrains(positions, diagram);

  return {
    ok: true,
    source: "JR四国非公式アプリ系公開データ",
    fetchedAt: pjson?.fetchedAt ?? null,
    approaching: approaching.map(x=>withVehicleImage(x as Record<string,any>,vehicleImages)),
    matsuyamaDeadheads: matsuyamaDeadheads.map(x=>withVehicleImage(x as Record<string,any>,vehicleImages)),
    matsuyamaFreights: matsuyamaFreights.map(x=>withVehicleImage(x as Record<string,any>,vehicleImages)),
    matsuyamaFreightSchedules,
    matsuyamaInboundArrivalAlerts,
    matsuyamaPassengerArrivals:uniqueMatsuyamaPassengerArrivals,
    matsuyamaSpecialTrains: matsuyamaSpecialTrains.map(x=>withVehicleImage(x as Record<string,any>,vehicleImages)),
    positionFeedOk: positionResult.ok,
    matsuyamaSchedule: matsuyamaSchedule.map(x=>withVehicleImage(x as Record<string,any>,vehicleImages)),
    matsuyamaJoinedPortions,
    matsuyamaActiveTrains: matsuyamaActiveTrains.map(x=>withVehicleImage(x as Record<string,any>,vehicleImages)),
    matsuyamaTerminatingArrivals: uniqueMatsuyamaTerminatingArrivals.map((x)=>{
      const nums=x.possibleTrainNums as string[];
      if(nums.length<=1)return withVehicleImage(x,vehicleImages);
      const candidates=nums.map(num=>vehicleImages[imageTrainKey(num)]);
      const first=candidates[0];
      // A merged, unconfirmed service may show a real icon only if all
      // possible train numbers independently have the SAME vehicle image.
      const same=first && first.north && first.south &&
        candidates.every(c=>c?.north===first.north && c?.south===first.south);
      return same ? {...x,vehicleImageNorth:first.north,vehicleImageSouth:first.south,
                       vehicleImageSource:"merged-identical-operation-images"}
        : {...x,vehicleImageNorth:"",vehicleImageSouth:"",vehicleImageSource:"ambiguous-variant"};
    }),
    alert: approaching.length > 0,
    message: (approaching[0] as any)?.message ?? "",
  };
}

const JR_REPEAT_FIELDS=["matsuyamaSchedule","matsuyamaPassengerArrivals","matsuyamaFreightSchedules","matsuyamaJoinedPortions","matsuyamaTerminatingArrivals"];
async function reuseJrLists(body: any, params: URLSearchParams) {
  if(params.get("jr_v")!=="1"||body.ichitsubo?.ok!==true)return;
  const jr={...body.ichitsubo};
  const tags=await Promise.all(JR_REPEAT_FIELDS.map(async (name,i)=>{
    if(!Array.isArray(jr[name]))return null;
    const data=new TextEncoder().encode(JSON.stringify(jr[name]));
    const digest=await crypto.subtle.digest("SHA-256",data);
    const tag=Array.from(new Uint8Array(digest).slice(0,8),x=>x.toString(16).padStart(2,"0")).join("");
    if(params.get("jr_"+i)===tag)delete jr[name];
    return tag;
  }));
  body.ichitsubo=jr;
  body.jrRepeatTags=tags;
}

export default {
  async fetch(req: Request): Promise<Response> {
    const url=new URL(req.url);
    const headers=new Headers(corsHeaders());
    headers.set("Cache-Control", "no-store");
    if(req.method==="OPTIONS")return new Response(null,{status:204,headers});
    if(req.method!=="GET")return Response.json({ok:false},{status:405,headers});
    if(!["/","/approach"].includes(url.pathname))return Response.json({ok:false},{status:404,headers});
    const now=jstNow();
    try {
      const jr=await getIchitsubo(now);
      const stamp=Date.parse(String(jr.fetchedAt||""));
      const age=Date.now()-stamp;
      if(!jr.positionFeedOk||!Number.isFinite(stamp)||age< -30000||age>120000){
        return Response.json({ok:false,generatedAtJst:now.iso,error:"JR位置データが未取得または古いため表示しません"},{status:503,headers});
      }
      // This endpoint is a trial, not a drop-in replacement for the full wallpaper API.
      // Keep only real-position rows and exact matching current-day arrivals.
      const approachKeys=new Set(jr.matsuyamaInboundArrivalAlerts.map(x=>x.trainNum+"|"+x.arrival));
      const arrivals=jr.matsuyamaPassengerArrivals.filter(x=>x.position||approachKeys.has(x.trainNum+"|"+x.arrival));
      const body={ok:true,generatedAtJst:now.iso,ichitsubo:{
        ok:true,fetchedAt:jr.fetchedAt,positionFeedOk:true,
        approaching:jr.approaching,
        matsuyamaInboundArrivalAlerts:jr.matsuyamaInboundArrivalAlerts,
        matsuyamaPassengerArrivals:arrivals.map(({stops,...row})=>row),
      }};
      await reuseJrLists(body,url.searchParams);
      return Response.json(body,{headers});
    } catch (e) {
      console.error("JR trial upstream failed", String(e));
      return Response.json({ok:false,error:"JR位置データを取得できません"},{status:502,headers});
    }
  }
};
