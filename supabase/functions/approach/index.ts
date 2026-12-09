const JR_POSITIONS_URL = "https://jr-shikoku-api-data-storage.haruk.in/tmp/currentPositions.json";
const JR_DIAGRAM_URL = "https://jr-shikoku-api-data-storage.haruk.in/tmp/diagram-today.json";
const IYOTETSU_MADONNA_URL =
  "https://iyotetsu.bus-navigation.jp/wgsys/wgs/bus.htm?tabName=signpoleTab&selectedLandmarkCatCd=&from=%E3%83%9E%E3%83%89%E3%83%B3%E3%83%8A%E3%82%B9%E3%82%BF%E3%82%B8%E3%82%A2%E3%83%A0&fromType=1&to=&toType=&locale=ja&fromlat=&fromlng=&tolat=&tolng=&fromSignpoleKey=9895&routeLayoutCd=&bsid=2&fromBusStopCd=&toBusStopCd=&mapFlag=false&existYn=N&routeKey=&nextDiagramFlag=&diaRevisedDate=&timeTableDirevtionCd=&searchDate=&searchTime=&fromBusStopKey=&toBusStopKey=&tramSearchFlg=";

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
    fetchVehicleImages().catch(() => ({} as Record<string,any>)),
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
    const positionConfirmed=!!pos&&!/^(?:松山|松山駅|松山基地|—|-|不明|未取得|取得中|確認中)$/.test(pos);
    const delay=Number(live?.delay);
    return [{
      trainNum:num,trainClass:matsuyamaTrainClass(num),side,
      arrival:String(actualArrival.time),origin:String(route.origin||""),
      destination:String(route.destination||""),terminating:terminal,
      position:positionConfirmed?pos:"",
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

function fullWidthToAscii(s: string) {
  return s.replace(/[０-９]/g, (c) => String(c.charCodeAt(0) - 0xfee0));
}

function htmlToText(html: string) {
  return fullWidthToAscii(
    html
      .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, " ")
      .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, " ")
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<\/p>|<\/div>|<\/li>|<\/tr>|<\/td>|<\/th>/gi, "\n")
      .replace(/<[^>]+>/g, " ")
      .replace(/&nbsp;|&#160;/gi, " ")
      .replace(/&amp;/gi, "&")
      .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCharCode(parseInt(h, 16)))
      .replace(/&#(\d+);/g, (_, d) => String.fromCharCode(Number(d)))
  ).replace(/[ \t]+/g, " ").replace(/\n\s+/g, "\n").trim();
}

function minutesFromNow(hhmm: string | null, nowMinutes: number) {
  const m = toMinutes(hhmm);
  if (!Number.isFinite(m)) return null;
  let diff = m - nowMinutes;
  if (diff < -720) diff += 1440;
  if (diff > 720) diff -= 1440;
  return diff;
}

async function getMadonna(now: { minutes: number }) {
  const html = await fetchTimeout(IYOTETSU_MADONNA_URL, true) as string;
  const text = htmlToText(html);

  // マドンナスタジアム発は伊予鉄51系統。ページ内の時刻数字を「系統」と誤認しないよう固定。
  const route = "51";
  const destination =
    ((text.match(/行き先\s*[:：]?\s*([^\n]+)/) ?? [])[1] ?? "松山市駅")
      .replace(/所要時間.*$/, "")
      .trim();

  const depBlock = text.match(
    /発\s*マドンナスタジアム[\s\S]{0,500}?予定時刻\s*(\d{1,2}:\d{2})[\s\S]{0,160}?発車予測\s*(\d{1,2}:\d{2})/
  );
  const scheduled = depBlock?.[1] ?? null;
  const predicted = depBlock?.[2] ?? scheduled;

  // If the page no longer contains a Madonna Stadium departure block,
  // do not borrow a time from another stop/route on the same page.
  if (!scheduled) {
    return {
      ok: true,
      source: "伊予鉄バスロケ",
      stop: "マドンナスタジアム",
      route,
      destination,
      scheduledDeparture: null,
      predictedDeparture: null,
      stopsAway: null,
      minutesUntilDeparture: null,
      alert: false,
      message: "",
    };
  }

  const stopMatches = [...text.matchAll(/([0-9]+)\s*個前の停留所/g)]
    .map((m) => Number(m[1]))
    .filter(Number.isFinite);
  const stopsAway = stopMatches.length ? Math.min(...stopMatches) : null;

  const pageMinutes = (text.match(/約\s*([0-9]+)\s*分で発車/) ?? [])[1];
  const clockMinutes = minutesFromNow(predicted, now.minutes);
  const minutes =
    Number.isFinite(clockMinutes) ? clockMinutes :
    (pageMinutes != null ? Number(pageMinutes) : null);

  // Predicted clock time wins. Stale "約0分" / stop-count text must not
  // keep the alert alive after the bus has already departed.
  const alert =
    Number.isFinite(minutes)
      ? (minutes as number) >= -1 && (minutes as number) <= 4
      : (Number.isFinite(stopsAway) && (stopsAway as number) <= 2);

  const message = alert
    ? `まもなく　マドンナスタジアムに　${route}番 ${destination}行バスがまいります${Number.isFinite(stopsAway) ? `（${stopsAway}個前）` : ""}`
    : "";

  return {
    ok: true,
    source: "伊予鉄バスロケ",
    stop: "マドンナスタジアム",
    route,
    destination,
    scheduledDeparture: scheduled,
    predictedDeparture: predicted,
    stopsAway,
    minutesUntilDeparture: Number.isFinite(minutes) ? minutes : null,
    alert,
    message,
  };
}


const AIRPORT_LIVE_URL = "https://www.matsuyama-airport.co.jp/flight/timetable.html?arrival=1";
const AIRPORT_ROUTE_URLS: Record<string, string> = {
  "東京(羽田)": "https://www.matsuyama-airport.co.jp/flight/haneda/",
  "大阪(伊丹)": "https://www.matsuyama-airport.co.jp/flight/itami/",
  "名古屋(中部)": "https://www.matsuyama-airport.co.jp/flight/chubu/",
  "成田": "https://www.matsuyama-airport.co.jp/flight/narita/",
  "福岡": "https://www.matsuyama-airport.co.jp/flight/fukuoka/",
  "沖縄(那覇)": "https://www.matsuyama-airport.co.jp/flight/okinawa/",
  "鹿児島": "https://www.matsuyama-airport.co.jp/flight/kagoshima/",
};
const AIRPORT_ORIGIN_LABELS: Record<string, string> = {
  "東京(羽田)": "羽田空港",
  "大阪(伊丹)": "伊丹空港",
  "名古屋(中部)": "中部国際空港",
  "成田": "成田空港",
  "福岡": "福岡空港",
  "沖縄(那覇)": "那覇空港",
  "鹿児島": "鹿児島空港",
};
const airportRouteScheduleCache: {
  at: number;
  map: Map<string, { departure: string; arrival: string; place: string }>;
} = { at: 0, map: new Map() };
// Reverse lookup for MYJ departures. Do not substitute inbound arrival
// schedules: outbound arrivals must be matched by route + flight number +
// exactly published Matsuyama departure time.
const airportDepartureArrivalCache:{
  map: Map<string, string>;
}={map:new Map()};
const ORANGE_FERRY_URL = "https://www.orange-ferry.co.jp/";
const BOYO_FERRY_URL = "https://www.boyoferry.co.jp/smp/status.html";
const KOKU94_URL = "https://www.koku94.jp/";
const IYOTETSU_HIGHWAY_URL = "https://www.iyotetsu.co.jp/topics/rinji/kousoku.html";
const JR_HIGHWAY_URL = "https://www.jr-shikokubus.co.jp/unkouinfo/";

function flatText(html: string) {
  return htmlToText(html).replace(/\s+/g, " ").trim();
}

function minuteDelta(from: string, to: string) {
  const a = toMinutes(from);
  const b = toMinutes(to);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  let d = b - a;
  if (d < -720) d += 1440;
  if (d > 720) d -= 1440;
  return d;
}

function airportScheduleClock(raw:unknown):string {
  const match=String(raw??"").trim().match(/^(\d{1,2}):(\d{2})$/);
  if(!match||Number(match[1])>=24||Number(match[2])>=60)return "";
  return String(Number(match[1])).padStart(2,"0")+":"+match[2];
}

function parseAirportFlights(html: string) {
  const text = flatText(html);
  const updated =
    (text.match(/(\d{4}年\d{1,2}月\d{1,2}日\s*\d{1,2}:\d{2}\s*現在)/) ?? [])[1] ?? "";
  const departures: any[] = [];
  const arrivals: any[] = [];

  const segments = text.split(/(?=定刻\s*\d{1,2}:\d{2})/);
  for (const seg of segments) {
    const head = seg.match(
      /^定刻\s*(\d{1,2}:\d{2})(?:\s+(\d{1,2}:\d{2}))?\s*(行き先|出発地)\s*(.*?)\s*航空会社/
    );
    if (!head) continue;

    const scheduled = head[1];
    const changed = head[2] || scheduled;
    const direction = head[3] === "行き先" ? "departure" : "arrival";
    const place = String(head[4] || "").trim();
    const flightText = (seg.match(/便名\s*([0-9A-Z/]+)/i) ?? [])[1] ?? "";
    const numbers = flightText.split("/").map(x => x.trim()).filter(Boolean);
    if (!numbers.length) continue;

    const changeText = ((seg.match(/変更\s*(.*?)(?:備考|$)/) ?? [])[1] ?? "").trim();
    const status = ((seg.match(/備考\s*(.*?)(?:経路検索|$)/) ?? [])[1] ?? "").trim();
    const deltaMinutes = minuteDelta(scheduled, changed);
    const timing =
      deltaMinutes == null || deltaMinutes === 0
        ? ""
        : deltaMinutes > 0
          ? `+${deltaMinutes}分`
          : `${Math.abs(deltaMinutes)}分早`;

    const item = {
      scheduled,
      changed,
      place,
      numbers,
      status,
      changeText,
      deltaMinutes,
      timing,
    };
    (direction === "departure" ? departures : arrivals).push(item);
  }

  return { ok: departures.length > 0 || arrivals.length > 0, updatedAt: updated, departures, arrivals };
}

function parseAirportRouteSchedule(html: string, place: string) {
  const text = flatText(html);
  const out: { number: string; departure: string; arrival: string; place: string }[] = [];
  const re = /出発時刻\s*(\d{1,2}:\d{2})\s*到着時刻\s*(\d{1,2}:\d{2}).{0,100}?便名\s*(?:[A-Z]{2,4}\s*)?(\d{1,4})/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    out.push({
      departure: m[1],
      arrival: m[2],
      number: m[3],
      place,
    });
  }
  return out;
}

async function loadAirportRouteSchedules() {
  const now = Date.now();
  if (airportRouteScheduleCache.map.size && now - airportRouteScheduleCache.at < 6 * 60 * 60 * 1000) {
    return airportRouteScheduleCache.map;
  }

  const entries = Object.entries(AIRPORT_ROUTE_URLS);
  const settled = await Promise.allSettled(
    entries.map(async ([place, url]) => {
      const html = await fetchTimeout(url, true, 6500) as string;
      return parseAirportRouteSchedule(html, place);
    })
  );

  const map = new Map<string, { departure: string; arrival: string; place: string }>();
  const depMap = new Map<string,string>();
  const conflictingDepartureKeys = new Set<string>();
  settled.forEach((result, index) => {
    if (result.status !== "fulfilled") return;
    const [place] = entries[index];
    for (const row of result.value) {
      const key = `${place}|${row.number}|${airportScheduleClock(row.arrival)}`;
      map.set(key, { departure: row.departure, arrival: row.arrival, place });
      const departureKey = `${place}|${row.number}|${airportScheduleClock(row.departure)}`;
      const previous = depMap.get(departureKey);
      if(previous && previous!==row.arrival) conflictingDepartureKeys.add(departureKey);
      else if(!previous) depMap.set(departureKey,row.arrival);
    }
  });
  for(const key of conflictingDepartureKeys)depMap.delete(key);

  if (map.size) {
    airportRouteScheduleCache.map = map;
    airportRouteScheduleCache.at = now;
    airportDepartureArrivalCache.map=depMap;
  }
  return airportRouteScheduleCache.map;
}


// A single free 250 NM ADS-B query for aircraft potentially approaching RJOM.
// Never infer an origin departure from the published flight schedule.
const MATSUGYAMA_ADSB_URLS = [
  "https://api.adsb.lol/v2/point/33.8272/132.6997/250",
  "https://api.airplanes.live/v2/point/33.8272/132.6997/250",
];
const matsuyamaAdsbCache: {at:number; result:any} = {at:0,result:null};
async function loadMatsuyamaAdsbAircraft() {
  const now=Date.now();
  if(matsuyamaAdsbCache.result && now-matsuyamaAdsbCache.at<40000) return matsuyamaAdsbCache.result;
  for(const [index,url] of MATSUGYAMA_ADSB_URLS.entries()) {
    try {
      const input:any=await fetchTimeout(url,false,5200);
      if(!Array.isArray(input?.ac)) throw Error("ADS-B missing aircraft array");
      const source=index===0?"ADSB.lol":"Airplanes.live";
      const observedAt=new Date().toISOString();
      const aircraft=input.ac.filter((a:any)=>{
        const flight=String(a?.flight||"").trim().toUpperCase().replace(/\s+/g,"");
        const seen=Number(a?.seen),seenPos=Number(a?.seen_pos);
        const altitude=Number(a?.alt_baro);
        return /^(?:JAL|ANA|IBX|JJP|JJA|ABL|EVA|JTA|RAC|FDA|ADO|SFJ)\d+[A-Z]?$/.test(flight)
          && Number.isFinite(Number(a.lat))&&Number.isFinite(Number(a.lon))
          && Number.isFinite(Number(a.track))&&Number.isFinite(Number(a.gs))
          && a.alt_baro!=="ground" && Number.isFinite(altitude) && altitude>350
          && Number(a.gs)>75 && Number.isFinite(seen)&&seen>=0&&seen<=30
          && Number.isFinite(seenPos)&&seenPos>=0&&seenPos<=30;
      }).map((a:any)=>({
        flight:String(a.flight).trim().toUpperCase().replace(/\s+/g,""),
        registration:String(a?.r||"").trim().toUpperCase(),
        hex:String(a.hex||"").slice(0,12),
        lat:Number(a.lat),lon:Number(a.lon),
        track:Number(a.track),groundSpeedKt:Number(a.gs),
        altitudeFt:Number(a.alt_baro),seenPosSeconds:Number(a.seen_pos)
      })).slice(0,140);
      if(aircraft.length===0)continue;
      const result={ok:true,source,observedAt,aircraft};
      matsuyamaAdsbCache.at=now;
      matsuyamaAdsbCache.result=result;
      return result;
    }catch(_){/* Free ADS-B endpoint may be unreachable or rate-limited. */}
  }
  const result={ok:false,source:"ADS-B unavailable",observedAt:new Date().toISOString(),aircraft:[]};
  matsuyamaAdsbCache.at=now;
  matsuyamaAdsbCache.result=result;
  return result;
}


const MATSUGYAMA_ARRIVAL_FLIGHT_SPECS = [{"number":"431","place":"東京（羽田）","callsign":"JAL431","name":"羽田空港","lat":35.5494,"lon":139.7798},{"number":"583","place":"東京（羽田）","callsign":"ANA583","name":"羽田空港","lat":35.5494,"lon":139.7798},{"number":"585","place":"東京（羽田）","callsign":"ANA585","name":"羽田空港","lat":35.5494,"lon":139.7798},{"number":"433","place":"東京（羽田）","callsign":"JAL433","name":"羽田空港","lat":35.5494,"lon":139.7798},{"number":"589","place":"東京（羽田）","callsign":"ANA589","name":"羽田空港","lat":35.5494,"lon":139.7798},{"number":"435","place":"東京（羽田）","callsign":"JAL435","name":"羽田空港","lat":35.5494,"lon":139.7798},{"number":"593","place":"東京（羽田）","callsign":"ANA593","name":"羽田空港","lat":35.5494,"lon":139.7798},{"number":"437","place":"東京（羽田）","callsign":"JAL437","name":"羽田空港","lat":35.5494,"lon":139.7798},{"number":"439","place":"東京（羽田）","callsign":"JAL439","name":"羽田空港","lat":35.5494,"lon":139.7798},{"number":"595","place":"東京（羽田）","callsign":"ANA595","name":"羽田空港","lat":35.5494,"lon":139.7798},{"number":"599","place":"東京（羽田）","callsign":"ANA599","name":"羽田空港","lat":35.5494,"lon":139.7798},{"number":"443","place":"東京（羽田）","callsign":"JAL443","name":"羽田空港","lat":35.5494,"lon":139.7798},{"number":"401","place":"東京（成田）","callsign":"JJP401","name":"成田空港","lat":35.7719,"lon":140.3929},{"number":"405","place":"東京（成田）","callsign":"JJP405","name":"成田空港","lat":35.7719,"lon":140.3929},{"number":"409","place":"東京（成田）","callsign":"JJP409","name":"成田空港","lat":35.7719,"lon":140.3929},{"number":"1633","place":"大阪（伊丹）","callsign":"ANA1633","name":"伊丹空港","lat":34.7855,"lon":135.4382},{"number":"1635","place":"大阪（伊丹）","callsign":"ANA1635","name":"伊丹空港","lat":34.7855,"lon":135.4382},{"number":"2301","place":"大阪（伊丹）","callsign":"JAL2301","name":"伊丹空港","lat":34.7855,"lon":135.4382},{"number":"1639","place":"大阪（伊丹）","callsign":"ANA1639","name":"伊丹空港","lat":34.7855,"lon":135.4382},{"number":"1641","place":"大阪（伊丹）","callsign":"ANA1641","name":"伊丹空港","lat":34.7855,"lon":135.4382},{"number":"1643","place":"大阪（伊丹）","callsign":"ANA1643","name":"伊丹空港","lat":34.7855,"lon":135.4382},{"number":"2309","place":"大阪（伊丹）","callsign":"JAL2309","name":"伊丹空港","lat":34.7855,"lon":135.4382},{"number":"1645","place":"大阪（伊丹）","callsign":"ANA1645","name":"伊丹空港","lat":34.7855,"lon":135.4382},{"number":"1647","place":"大阪（伊丹）","callsign":"ANA1647","name":"伊丹空港","lat":34.7855,"lon":135.4382},{"number":"1649","place":"大阪（伊丹）","callsign":"ANA1649","name":"伊丹空港","lat":34.7855,"lon":135.4382},{"number":"33","place":"名古屋（中部）","callsign":"IBX33","name":"中部国際空港","lat":34.8584,"lon":136.8054},{"number":"35","place":"名古屋（中部）","callsign":"IBX35","name":"中部国際空港","lat":34.8584,"lon":136.8054},{"number":"37","place":"名古屋（中部）","callsign":"IBX37","name":"中部国際空港","lat":34.8584,"lon":136.8054},{"number":"3591","place":"福岡","callsign":"JAL3591","name":"福岡空港","lat":33.5859,"lon":130.4507},{"number":"3595","place":"福岡","callsign":"JAL3595","name":"福岡空港","lat":33.5859,"lon":130.4507},{"number":"3601","place":"福岡","callsign":"JAL3601","name":"福岡空港","lat":33.5859,"lon":130.4507},{"number":"3607","place":"福岡","callsign":"JAL3607","name":"福岡空港","lat":33.5859,"lon":130.4507},{"number":"3687","place":"鹿児島","callsign":"JAL3687","name":"鹿児島空港","lat":31.8034,"lon":130.7194},{"number":"1884","place":"沖縄（那覇）","callsign":"ANA1884","name":"那覇空港","lat":26.1958,"lon":127.6459},{"number":"1701","place":"ソウル（仁川）","callsign":"JJA1701","name":"仁川国際空港","lat":37.4602,"lon":126.4407},{"number":"1771","place":"ソウル（仁川）","callsign":"JJA1771","name":"仁川国際空港","lat":37.4602,"lon":126.4407},{"number":"110","place":"台北（桃園）","callsign":"EVA110","name":"桃園国際空港","lat":25.0797,"lon":121.2342},{"number":"1703","place":"ソウル（仁川）","callsign":"JJA1703","name":"仁川国際空港","lat":37.4602,"lon":126.4407},{"number":"134","place":"釜山","callsign":"ABL134","name":"金海国際空港","lat":35.1795,"lon":128.9382}];
function airportPlaceKey(p:unknown) {
  return String(p||"").normalize("NFKC").replace(/[\s()（）\-・]/g,"");
}
function flightKm(lat1:number,lon1:number,lat2:number,lon2:number) {
  const rad=Math.PI/180,dLat=(lat2-lat1)*rad,dLon=(lon2-lon1)*rad;
  const a=Math.sin(dLat/2)**2+Math.cos(lat1*rad)*Math.cos(lat2*rad)*Math.sin(dLon/2)**2;
  return 6371*2*Math.atan2(Math.sqrt(a),Math.sqrt(Math.max(0,1-a)));
}
function flightBearing(lat1:number,lon1:number,lat2:number,lon2:number) {
  const a=lat1*Math.PI/180,b=lat2*Math.PI/180,dl=(lon2-lon1)*Math.PI/180;
  return (Math.atan2(Math.sin(dl)*Math.cos(b),Math.cos(a)*Math.sin(b)-Math.sin(a)*Math.cos(b)*Math.cos(dl))*180/Math.PI+360)%360;
}
function compassFromAirport(bearing:number) {
  return ["北","北東","東","南東","南","南西","西","北西"][Math.round(bearing/45)%8];
}
const MATSUGYAMA_LAT=33.8272,MATSUGYAMA_LON=132.6997;
const arrivalAdsbCache:{at:number;key:string;aircraft:any[];source:string}={at:0,key:"",aircraft:[],source:""};
async function fetchMatsuyamaArrivalsByCallsign(callsigns:string[]) {
  const key=callsigns.slice().sort().join(",");
  if(arrivalAdsbCache.at && arrivalAdsbCache.key===key && Date.now()-arrivalAdsbCache.at<45000)
    return {ok:true,source:arrivalAdsbCache.source,aircraft:arrivalAdsbCache.aircraft,observedAt:new Date(arrivalAdsbCache.at).toISOString()};
  const bases=["https://api.adsb.lol/v2/callsign/","https://api.airplanes.live/v2/callsign/"];
  // Keep the query small and avoid per-flight API calls.
  const path=encodeURIComponent(key).replace(/%2C/gi,",");
  for(const base of bases){
    try{
      const raw:any=await fetchTimeout(base+path,false,6000);
      if(!Array.isArray(raw?.ac))throw Error("Missing ADS-B aircraft list");
      const unique=new Map<string,any>();
      for(const a of raw.ac){
        const callsign=String(a?.flight||"").trim().toUpperCase().replace(/\s+/g,"");
        if(!callsigns.includes(callsign))continue;
        const lat=Number(a?.lat),lon=Number(a?.lon),seen=Number(a?.seen_pos);
        if(!Number.isFinite(lat)||!Number.isFinite(lon)||!Number.isFinite(seen)||seen<0||seen>35)continue;
        const flight={flight:callsign,registration:String(a?.r||"").trim().toUpperCase(),hex:String(a?.hex||""),lat,lon,seenPosSeconds:seen,
          altBaro:a?.alt_baro,gs:Number(a?.gs),track:Number(a?.track)};
        const previous=unique.get(callsign);
        if(!previous||seen<previous.seenPosSeconds)unique.set(callsign,flight);
      }
      const aircraft=[...unique.values()];
      if(aircraft.length===0) continue; // Try the second ADS-B network on an empty result.
      const at=Date.now();
      arrivalAdsbCache.at=at;arrivalAdsbCache.key=key;
      arrivalAdsbCache.aircraft=aircraft;arrivalAdsbCache.source=base.includes("adsb.lol")?"ADSB.lol":"Airplanes.live";
      return {ok:true,source:arrivalAdsbCache.source,aircraft,observedAt:new Date(at).toISOString()};
    }catch(_){/* Public API can time out or reject repeated requests. */}
  }
  // Callsign-list lookups may be empty even while an approaching plane is
  // visible in the regional ADS-B feed. Try the existing 250 NM area query.
  const nearby=await loadMatsuyamaAdsbAircraft();
  const matches=(nearby.aircraft||[]).filter((x:any)=>callsigns.includes(x.flight))
    .map((x:any)=>({
      flight:x.flight,registration:x.registration,hex:x.hex,lat:x.lat,lon:x.lon,
      seenPosSeconds:x.seenPosSeconds,altBaro:x.altitudeFt,
      gs:x.groundSpeedKt,track:x.track
    }));
  console.info("MATS_ADSB_REGIONAL",nearby.source,(nearby.aircraft||[]).length,matches.length);
  if(Date.now()<Date.parse("2026-10-10T02:40:00Z")) console.info("MATS_ADSB_SAMPLE",JSON.stringify((nearby.aircraft||[]).slice(0,24).map((a:any)=>({id:a.flight,distance:Math.round(flightKm(a.lat,a.lon,MATSUGYAMA_LAT,MATSUGYAMA_LON)),direction:Math.round(a.track)}))));
  if(matches.length>0){
    return {ok:true,source:nearby.source+" regional",aircraft:matches,observedAt:nearby.observedAt};
  }
  return {ok:false,source:"ADS-B aircraft not verified",aircraft:[],observedAt:new Date().toISOString()};
}
async function enrichArrivalsWithAdsb(arrivals:any[]) {
  const keys=new Map<string,{callsign:string;number:string;place:string;name:string;lat:number;lon:number}>();
  for(const s of MATSUGYAMA_ARRIVAL_FLIGHT_SPECS){
    keys.set(airportPlaceKey(s.place)+"|"+s.number,s);
  }
  const matchSpecs=arrivals.map(item=>{
    const nums=(Array.isArray(item?.numbers)?item.numbers:[]).map(String);
    const matches=nums.map(n=>keys.get(airportPlaceKey(item?.place)+"|"+n)).filter(Boolean);
    // Only one distinct operator/flight can be used as an exact identity.
    const unique=[...new Set(matches.map(m=>m!.callsign))];
    return unique.length===1 ? matches[0] : null;
  });
  const callsigns=[...new Set(matchSpecs.filter(Boolean).map(s=>s!.callsign))];
  if(!callsigns.length)return {arrivals,adsb:{ok:false,source:"No matched flight callsigns",aircraft:[]}};
  const adsb=await fetchMatsuyamaArrivalsByCallsign(callsigns);
  console.info('MATS_DIAG_COUNTS',callsigns.length,(adsb.aircraft||[]).length,adsb.source);
  const seen=new Map<string,any>();
  for(const a of adsb.aircraft||[]){
    if(!seen.has(a.flight))seen.set(a.flight,a);
    else { // Ambiguous aircraft for a callsign: fail closed rather than guess.
      seen.set(a.flight,null);
    }
  }
  const now=jstNow().minutes;
  const output=arrivals.map((item,index)=>{
    const spec=matchSpecs[index],a=spec?seen.get(spec.callsign):null;
    if(!spec||!a)return item;
    const arrMinute=toMinutes(item.changed||item.scheduled);
    let before=arrMinute-now;
    if(before< -720)before+=1440;
    if(before>720)before-=1440;
    if(!Number.isFinite(before)||before< -20||before>260)return item;
    // Flight identity and registration do not depend on whether the aircraft
    // is airborne, pointed at Matsuyama, or still at its origin airport.
    // The callsign is uniquely matched above; never infer a registration.
    const registration=/^[A-Z]{1,3}[A-Z0-9-]{2,9}$/.test(String(a.registration||""))
      ?String(a.registration):"";
    const aircraftFields=registration?{aircraftRegistration:registration,
      aircraftCallsign:spec.callsign,aircraftObservedAt:adsb.observedAt,
      aircraftRegistrationSource:adsb.source}:{};
    const identified={...item,...aircraftFields};
    const atOrigin=flightKm(a.lat,a.lon,spec.lat,spec.lon);
    const atMatsuyama=flightKm(a.lat,a.lon,MATSUGYAMA_LAT,MATSUGYAMA_LON);
    const speed=Number(a.gs),alt=Number(a.altBaro);
    const onGround=a.altBaro==="ground" ||
      (Number.isFinite(alt)&&alt<1800&&Number.isFinite(speed)&&speed<45);
    const sourceText=(adsb.source||"ADS-B")+" 機体位置";
    // Waiting only when the plane is physically at its named origin airport.
    if(atOrigin<=5 && onGround && before>=0){
      return {...identified,aircraftFlightPhase:"waiting",aircraftPositionConfirmed:true,
        aircraftObservedAt:adsb.observedAt,aircraftCallsign:spec.callsign,
        aircraftPositionText:spec.name+"地上（離陸未確認）",aircraftDataSource:sourceText};
    }
    if(!Number.isFinite(alt)||alt<500||!Number.isFinite(speed)||speed<85||atMatsuyama>1650)return identified;
    if(!Number.isFinite(a.track))return identified;
    const bearingToMatsuyama=flightBearing(a.lat,a.lon,MATSUGYAMA_LAT,MATSUGYAMA_LON);
    const deviation=Math.abs(((a.track-bearingToMatsuyama+540)%360)-180);
    if(atMatsuyama>30&&deviation>85)return identified;
    const direction=compassFromAirport(flightBearing(MATSUGYAMA_LAT,MATSUGYAMA_LON,a.lat,a.lon));
    const distance=Math.max(5,Math.round(atMatsuyama/5)*5);
    const place=atMatsuyama<55
      ? "松山空港へ接近中（約"+distance+"km）"
      : "現在 松山空港の"+direction+" 約"+distance+"kmを航行中";
    return {...identified,originDepartureConfirmed:true,aircraftFlightPhase:atMatsuyama<55?"approaching":"airborne",
      aircraftPositionConfirmed:true,aircraftObservedAt:adsb.observedAt,
      aircraftCallsign:spec.callsign,aircraftPositionText:place,aircraftDataSource:sourceText};
  });
  // Only metadata from confirmed position matches; never claim real takeoff clock time.
  return {arrivals:output,adsb:{ok:adsb.ok,source:adsb.source,observedAt:adsb.observedAt,matchedFlights:output.filter(x=>x.aircraftPositionConfirmed).length}};
}


// Identify outbound ANA aircraft only from a current ADS-B callsign and
// registration observed near Matsuyama. Flight schedules cannot identify a jet.
const MATSUGYAMA_ANA_DEPARTURES=new Set([
  "582","584","586","588","590","592","594","596","598","600",
  "1634","1636","1638","1640","1642","1644","1646","1648","1650","1883"
]);
async function enrichDeparturesWithRegistration(departures:any[]) {
  const now=jstNow().minutes;
  const calls=departures.map((item:any)=>{
    const nums=(Array.isArray(item.numbers)?item.numbers:[]).map(String);
    const ana=nums.filter((n:string)=>MATSUGYAMA_ANA_DEPARTURES.has(n));
    const minute=toMinutes(item.changed||item.scheduled);
    return ana.length===1 && Number.isFinite(minute) &&
      minute-now>=-35 && minute-now<=100 ? `ANA${ana[0]}` : "";
  });
  const unique=[...new Set(calls.filter(Boolean))];
  if(!unique.length)return departures;
  const adsb=await fetchMatsuyamaArrivalsByCallsign(unique);
  const matches=new Map<string,any>();
  for(const a of adsb.aircraft||[]){
    if(matches.has(a.flight))matches.set(a.flight,null);
    else matches.set(a.flight,a);
  }
  return departures.map((item:any,index:number)=>{
    const a=matches.get(calls[index]);
    if(!a || !/^JA[A-Z0-9]{4,6}$/.test(a.registration||"") ||
       flightKm(a.lat,a.lon,MATSUGYAMA_LAT,MATSUGYAMA_LON)>110)return item;
    return {...item,aircraftRegistration:a.registration,
      aircraftRegistrationSource:adsb.source,aircraftObservedAt:adsb.observedAt};
  });
}

const ITAMI_DEPARTURE_BOARD_URL="https://www.osaka-airport.co.jp/flight/search?direction=DEP&duration=all";
async function getItamiDepartures() {
  try {
    const html=await fetchTimeout(ITAMI_DEPARTURE_BOARD_URL,true,8500) as string;
    const text=flatText(html);
    const today=String(jstNow().iso).slice(0,10);
    const m=today.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if(!m||!new RegExp("本日\\s*"+Number(m[2])+"月"+Number(m[3])+"日").test(text))
      throw Error("Itami board date not verified for "+today);
    const results=new Map<string,any>();
    const exp=/松山\s+(NH|JL)\s*(\d{3,4})\s*\/\s*[^]{0,75}?ターミナル:\s*(?:北|南)\s*(?:ゲート:\s*[0-9A-Z]+\s*)?(\d{1,2}:\d{2})(?:\s+(\d{1,2}:\d{2}))?(?:\s+(出発済み?|欠航|搭乗中|搭乗口誘導中|搭乗ご案内|出発準備中|搭乗手続中|遅延))?/g;
    for(const match of text.matchAll(exp)) {
      const carrier=match[1]==="NH"?"ANA":"JAL";
      const key=carrier+match[2];
      const time=match[3],actual=match[4]||"";
      const status=String(match[5]||"").trim();
      if(results.has(key)){results.delete(key);continue;}
      results.set(key,{status,scheduled:time,actual:actual||null,origin:"伊丹空港"});
    }
    console.info("ITAMI_STATUS_DIAG",JSON.stringify({date:today,rows:results.size,
      departed:[...results.entries()].filter(x=>/出発済/.test(x[1].status)).map(x=>x[0]),
      sample:[...results.entries()].slice(0,7).map(x=>({id:x[0],status:x[1].status}))}));
    return results;
  }catch(e){
    console.info("ITAMI_STATUS_ERROR",String(e));
    return new Map<string,any>();
  }
}



const KAGOSHIMA_DEPARTURES_URL="https://www.koj-ab.co.jp/flight/today-dom-departure.html";
async function getKagoshimaDepartures() {
  const map=new Map<string,any>();
  try{
    const html=await fetchTimeout(KAGOSHIMA_DEPARTURES_URL,true,7400) as string;
    const text=flatText(html);
    const iso=String(jstNow().iso).slice(0,10);
    const date=(text.match(/(\d{4})\/(\d{1,2})\/(\d{1,2})\s+\d{1,2}:\d{2}\s+現在/)||[]);
    const parsedDate=date.length?date[1]+"-"+String(Number(date[2])).padStart(2,"0")+"-"+String(Number(date[3])).padStart(2,"0"):"";
    if(parsedDate!==iso)throw Error("Kagoshima timetable date differs from today");
    if(!/本日のフライト（国内線出発）/.test(text))throw Error("Not domestic departures page");
    const matches=[...text.matchAll(/(?:^|\s)(\d{3,4})\s+松山\s+(\d{1,2}:\d{2})(?:\s+(\d{1,2}:\d{2}))?\s*(出発済み?|欠航|搭乗ご案内中|搭乗手続き受付中|遅延|搭乗中)?/g)];
    for(const m of matches){
      const number=m[1],status=String(m[4]||"");
      if(map.has("JAL"+number)){map.delete("JAL"+number);continue;}
      map.set("JAL"+number,{status,scheduled:m[2],actual:null,origin:"鹿児島空港"});
    }
    console.info("KAGOSHIMA_STATUS_DIAG",JSON.stringify([...map.entries()].map(x=>({flight:x[0],status:x[1].status}))));
  }catch(e){console.info("KAGOSHIMA_STATUS_ERROR",String(e))}
  return map;
}






// Date-matched, exact flight-number departure evidence from airport-run feeds.
// Never substitute a scheduled time, changed time, or other airport's route.
const additionalOriginCache=new Map<string,{at:number,rows:Map<string,any>}>();
async function airportSourceCache(key:string,fn:()=>Promise<Map<string,any>>) {
  // Per-local-day cache: never reuse yesterday's flight-status evidence.
  const dateKey=key+"|"+String(jstNow().iso).slice(0,10);
  const hit=additionalOriginCache.get(dateKey);
  if(hit && Date.now()-hit.at<125000)return hit.rows;
  const rows=await fn();
  // Cache only successful nonempty airport feeds; failures may recover quickly.
  if(rows.size)additionalOriginCache.set(dateKey,{at:Date.now(),rows});
  return rows;
}
function officialOriginPut(dest:Map<string,any>,bad:Set<string>,key:string,entry:any){
  if(bad.has(key))return;
  if(dest.has(key)){dest.delete(key);bad.add(key);return}
  dest.set(key,entry);
}
function originDateParts(){
  const iso=String(jstNow().iso).slice(0,10);
  return {iso,compact:iso.replace(/-/g,"")};
}
function reportedActual(dateTime:unknown,compact:string){
  const t=String(dateTime||"");
  return t.startsWith(compact)&&/^\d{12,14}$/.test(t)?t.slice(8,10)+":"+t.slice(10,12):null;
}
async function getNahaDepartures(){
  return airportSourceCache("naha",async()=>{
    const rows=new Map<string,any>(),bad=new Set<string>();
    try{
      const data:any=await fetchTimeout("https://www.naha-airport.co.jp/fis/fis_national.json",false,7500);
      const {iso,compact}=originDateParts();
      if(String(data?.created_at||"").slice(0,10)!==iso.replace(/-/g,"/"))
        throw Error("Naha report date mismatch");
      if(!Array.isArray(data?.data))throw Error("Naha flights absent");
      for(const x of data.data){
        if(!Array.isArray(x)||String(x[10])!=="D"||String(x[4]||"").slice(0,8)!==compact)continue;
        if(String(x[3]||"").toUpperCase().trim()!=="MATSUYAMA")continue;
        const carrier=String(x[0]||"").replace(/^\uFEFF/,"").trim();
        if(carrier!=="NH")continue; // ANA1884; no unverified codeshares.
        const num=String(Number(x[1]));
        if(!/^\d{2,5}$/.test(num))continue;
        const status=String(x[7]||"").trim();
        officialOriginPut(rows,bad,"ANA"+num,{
          status,origin:"那覇空港",actual:/出発済/.test(status)?reportedActual(x[6],compact):null
        });
      }
    }catch(e){console.info("NAHA_ORIGIN_ERROR",String(e))}
    console.info("NAHA_ORIGIN_COUNT",rows.size,[...rows.entries()].map(x=>({no:x[0],status:x[1].status})));
    return rows;
  });
}
async function getCentrairDepartures(){
  return airportSourceCache("centrair",async()=>{
    const rows=new Map<string,any>(),bad=new Set<string>();
    try{
      const data:any=await fetchTimeout("https://www.centrair.jp/sys-assets/flight/search/flight_list_ja.json",false,7700);
      const {iso,compact}=originDateParts();
      if(!String(data?.data_update||"").startsWith(Number(iso.slice(0,4))+"年"+Number(iso.slice(5,7))+"月"+Number(iso.slice(8,10))+"日"))
        throw Error("Centrair report date mismatch");
      const current=Array.isArray(data?.dateList)
        ?data.dateList.filter((d:any)=>String(d.date||"")===compact):[];
      if(current.length!==1||!Array.isArray(current[0].list))throw Error("Centrair flights for today missing");
      for(const item of current[0].list){
        if(String(item?.final)!=="MYJ"||String(item?.extArrId)!=="D"||
          String(item?.airDate)!==compact||String(item?.designator)!=="IBX")continue;
        const match=String(item.designatorNo||"").match(/^IBX\s*(\d+)$/);
        if(!match)continue;
        const status=String(item.status?.infoInfo||item.infoTypeInfo||"").trim();
        const actual=/出発済/.test(status)&&String(item.extActDate||"")===compact&&/^\d{4}$/.test(String(item.extActTime||""))
          ?String(item.extActTime).slice(0,2)+":"+String(item.extActTime).slice(2):null;
        officialOriginPut(rows,bad,"IBX"+match[1],{status,actual,origin:"中部国際空港"});
      }
    }catch(e){console.info("CENTRAIR_ORIGIN_ERROR",String(e))}
    console.info("CENTRAIR_ORIGIN_COUNT",rows.size,[...rows.entries()].map(x=>({no:x[0],status:x[1].status})));
    return rows;
  });
}
async function getFukuokaDepartures(){
  return airportSourceCache("fukuoka",async()=>{
    const rows=new Map<string,any>(),bad=new Set<string>();
    try{
      const data:any=await fetchTimeout("https://www.fukuoka-airport.jp/api/flight_schedule/flight_schedule.json",false,8000);
      const {iso,compact}=originDateParts();
      if(!data||typeof data!=="object"||Array.isArray(data))throw Error("Fukuoka schedule JSON absent");
      for(const item of Object.values(data) as any[]){
        if(!item||String(item.flt_ymd)!==iso||String(item.deparv_div)!=="D"||
          String(item.tofrom_cd)!=="MYJ"||String(item.airline_cd)!=="JAL")continue;
        const num=String(Number(item.flt_num_no));
        if(!/^\d{2,5}$/.test(num))continue;
        const status=String(item.remarks||"").trim();
        officialOriginPut(rows,bad,"JAL"+num,{
          status,origin:"福岡空港",
          actual:/出発済/.test(status)?reportedActual(item.true_ymdhm,compact):null
        });
      }
    }catch(e){console.info("FUKUOKA_ORIGIN_ERROR",String(e))}
    console.info("FUKUOKA_ORIGIN_COUNT",rows.size,[...rows.entries()].map(x=>({no:x[0],status:x[1].status})));
    return rows;
  });
}






// Taoyuan Airport official government CSV (V2). Exact 2026 local date,
// airline BR, destination MYJ and '已飛'/'Flew' are all mandatory.
function parseAirportCsv(src:string){
  const rows:string[][]=[];let record:string[]=[],field="",quoted=false;
  for(let i=0;i<src.length;i++){
    const c=src[i];
    if(c==='"'){
      if(quoted && src[i+1]==='"'){field+='"';i++}else quoted=!quoted;
    }else if(c===','&&!quoted){record.push(field);field="";}
    else if((c==='\r'||c==='\n')&&!quoted){
      if(c==='\r'&&src[i+1]==='\n')i++;
      record.push(field);field="";
      if(record.some(v=>v.trim()))rows.push(record);
      record=[];
    }else field+=c;
  }
  if(field||record.length){record.push(field);rows.push(record)}
  return rows;
}
async function getTaoyuanDepartures() {
  return airportSourceCache("taoyuan",async()=>{
    const rows=new Map<string,any>(),bad=new Set<string>();
    try{
      const csv=await fetchTimeout("https://odp.taoyuan-airport.com/dataset/2025102001?format=csv",true,7400) as string;
      const data=parseAirportCsv(csv);
      if(!Array.isArray(data)||data.length<20||
        String(data[0]?.[0]||"").replace(/^\uFEFF/,"")!=="航廈"||data[0]?.[1]!=="方向")
        throw Error("Taoyuan V2 CSV header mismatch");
      const localDay=String(jstNow().iso).slice(0,10);
      for(const r of data.slice(1)){
        if(r.length<18||r[1]!=="D"||r[2]!=="BR"||r[10]!=="MYJ"||
          String(r[6]||"").slice(0,10)!==localDay)continue;
        const num=String(Number(r[4]));
        if(!/^\d{2,5}$/.test(num))continue;
        const movement=String(r[16]||"").trim();
        const movementEn=String(r[17]||"").trim();
        const airportStatus=String(r[13]||"").trim();
        const departed=movement==="已飛"||/^flew$/i.test(movementEn);
        const canceled=/取消|停飛|欠航|cancel/i.test(movement+" "+movementEn+" "+airportStatus);
        officialOriginPut(rows,bad,"EVA"+num,{
          status:canceled?"欠航":departed?"出発済み":movement||airportStatus||"出発未確認",
          actual:null,origin:"桃園国際空港"
        });
      }
    }catch(e){console.info("TAOYUAN_ORIGIN_ERROR",String(e))}
    console.info("TAOYUAN_ORIGIN_COUNT",rows.size,
      [...rows.entries()].slice(0,6).map(([id,x])=>({flight:id,status:x.status})));
    return rows;
  });
}



async function getGimhaeDepartures(){
  return airportSourceCache("gimhae",async()=>{
    const rows=new Map<string,any>(),bad=new Set<string>();
    try{
      const date=String(jstNow().iso).slice(0,10);
      const query=new URLSearchParams({
        pInoutGbn:"O",pAirport:"PUS",pGbn:"I",pActDate:date,
        pSthourMin:"00:00",pEnhourMin:"23:59",pCity:"MYJ",
        pAirline:"",pFlight:"",p0:"web"
      }).toString();
      const raw:any=await fetchTimeout(
        "https://www.airport.co.kr/gimhae/ajaxf/frPryInfoSvc/getPryInfoList.do?"+query,
        false,7100);
      const flights=raw?.data?.list;
      if(!Array.isArray(flights))throw Error("Gimhae official flights unavailable");
      const compact=date.replace(/-/g,"");
      for(const item of flights){
        if(String(item?.AIRPORT)!=="PUS" || String(item?.ACT_C_DATE)!==compact ||
          String(item?.ARRIVED_ENG||"").toUpperCase()!=="MATSUYAMA"||
          String(item?.AIR_FLN||"").trim()!=="BX134")continue;
        const korean=String(item.RMK_KOR||"").trim();
        const english=String(item.RMK_ENG||"").trim();
        const canceled=/^(결항|사전결항)$/.test(korean)||/cancel/i.test(english);
        const departed=korean==="출발"||/^departed$/i.test(english);
        const status=canceled?"欠航":departed?"出発済み":korean||"出発未確認";
        officialOriginPut(rows,bad,"ABL134",{status,origin:"金海国際空港",actual:null});
      }
    }catch(e){console.info("GIMHAE_ORIGIN_ERROR",String(e))}
    console.info("GIMHAE_ORIGIN_COUNT",rows.size,
      [...rows.entries()].slice(0,3).map(([no,r])=>({flight:no,status:r.status})));
    return rows;
  });
}

async function getAirportLive() {
  const itamiPromise=airportSourceCache("itami",getItamiDepartures);



  const kagoshimaPromise=airportSourceCache("kagoshima",getKagoshimaDepartures);
  const nahaPromise=getNahaDepartures();
  const centrairPromise=getCentrairDepartures();
  const fukuokaPromise=getFukuokaDepartures();
  // Match official arrivals to their specific ADS-B callsigns after parsing.
  const html = await fetchTimeout(AIRPORT_LIVE_URL, true, 9000) as string;
  const parsed = parseAirportFlights(html);
  // No reason to download a large Taiwanese feed on days with no Taoyuan arrival.
  const taoyuanPromise=parsed.arrivals.some((r:any)=>/^(台北|台湾)/.test(airportPlaceKey(r?.place)))
    ? getTaoyuanDepartures():Promise.resolve(new Map<string,any>());
  const gimhaePromise=parsed.arrivals.some((r:any)=>airportPlaceKey(r?.place)===airportPlaceKey("釜山"))
    ? getGimhaeDepartures():Promise.resolve(new Map<string,any>());
  try {
    const schedules = await loadAirportRouteSchedules();
    const outboundArrivals=airportDepartureArrivalCache.map;
    parsed.departures=parsed.departures.map((item:any)=>{
      const place=String(item?.place||"").trim();
      const departure=airportScheduleClock(item?.scheduled);
      const numbers=Array.isArray(item?.numbers)?item.numbers.map(String):[];
      const matched=[...new Set(numbers.map((number:string)=>
        outboundArrivals.get(`${place}|${number}|${departure}`)).filter(Boolean))];
      // Share an ETA only when all matching flight numbers resolve to a
      // single, official scheduled destination arrival time.
      if(matched.length!==1)return item;
      return {...item,destinationArrivalScheduled:matched[0],
        destinationArrivalSource:"松山空港公式月間時刻表"};
    });
    // 2026 summer timetable published by the Matsuyama International
    // Airport promotion council. Local times at the DESTINATION airport.
    // Exact flight number + departure time + date only; do not guess when
    // a live flight differs from the published schedule.
    const intlSummer=[
      {place:"ソウル",flight:"1702",dep:"09:35",arrival:"11:15"},
      {place:"ソウル",flight:"1704",dep:"15:50",arrival:"17:30"},
      {place:"釜山",flight:"133",dep:"18:35",arrival:"19:55"},
      {place:"台北",flight:"109",dep:"11:25",arrival:"13:05"},
    ];
    const today=jstNow().iso.slice(0,10);
    if(today>="2026-03-29"&&today<="2026-10-24"){
      parsed.departures=parsed.departures.map((item:any)=>{
        if(item.destinationArrivalScheduled)return item;
        const dep=airportScheduleClock(item.scheduled);
        const numbers=Array.isArray(item.numbers)?item.numbers.map(String):[];
        const matches=intlSummer.filter(v=>v.place===item.place &&
          v.dep===dep && numbers.includes(v.flight));
        return matches.length===1?{...item,
          destinationArrivalScheduled:matches[0].arrival,
          destinationArrivalSource:"松山空港国際線運航ダイヤ（2026夏季）",
          destinationArrivalTimezone:"現地時刻"}:item;
      });
    }
    parsed.arrivals = parsed.arrivals.map((item: any) => {
      const place = String(item?.place || "").trim();
      const scheduled = airportScheduleClock(item?.scheduled);
      const numbers = Array.isArray(item?.numbers) ? item.numbers.map(String) : [];
      let match: { departure: string; arrival: string; place: string } | undefined;
      for (const n of numbers) {
        match = schedules.get(`${place}|${n}|${scheduled}`);
        if (match) break;
      }
      if (!match) return item;
      return {
        ...item,
        originAirport: AIRPORT_ORIGIN_LABELS[place] || `${place}空港`,
        originDepartureScheduled: match.departure,
        originDepartureSource: "松山空港公式月間時刻表",
      };
    });
  } catch (_) {
    // Live arrival board remains usable even when route timetable enrichment fails.
  }

  const linked=await enrichArrivalsWithAdsb(parsed.arrivals);
  const itami=await itamiPromise;
  const kagoshima=await kagoshimaPromise;
  const naha=await nahaPromise;
  const centrair=await centrairPromise;
  const fukuoka=await fukuokaPromise;
  const taoyuan=await taoyuanPromise;
  const gimhae=await gimhaePromise;
  const officialOriginFeeds=[
    {place:"大阪(伊丹)",name:"伊丹空港",source:"大阪国際空港公式出発案内",map:itami,prefixes:["ANA","JAL"]},
    {place:"鹿児島",name:"鹿児島空港",source:"鹿児島空港公式出発案内",map:kagoshima,prefixes:["JAL"]},
    {place:"沖縄(那覇)",name:"那覇空港",source:"那覇空港公式出発案内",map:naha,prefixes:["ANA"]},
    {place:"名古屋(中部)",name:"中部国際空港",source:"中部国際空港公式出発案内",map:centrair,prefixes:["IBX"]},
    {place:"福岡",name:"福岡空港",source:"福岡空港公式出発案内",map:fukuoka,prefixes:["JAL"]},
    {place:"台北(桃園)",name:"桃園国際空港",source:"桃園国際空港公式出発案内",map:taoyuan,prefixes:["EVA"],aliases:["台北","台湾(桃園)"]},
    {place:"釜山",name:"金海国際空港",source:"金海国際空港公式出発案内",map:gimhae,prefixes:["ABL"],aliases:["プサン"]}
  ];
  const sourceCounts:Record<string,number>={};
  linked.arrivals=linked.arrivals.map((item:any)=>{
    const feed=officialOriginFeeds.find(x=>[x.place,...(x.aliases||[])].some(k=>airportPlaceKey(item?.place)===airportPlaceKey(k)));
    if(!feed)return item;
    const numbers=(Array.isArray(item?.numbers)?item.numbers:[]).map(String);
    const evidence=[...new Set(numbers.flatMap(n=>feed.prefixes.map(p=>feed.map.get(p+n)).filter(Boolean)))];
    if(evidence.length!==1)return item;
    const e=evidence[0];
    if(/欠航/.test(e.status))return {...item,originDepartureStatus:"欠航"};
    if(/出発済/.test(e.status)){
      sourceCounts[feed.name]=(sourceCounts[feed.name]||0)+1;
      return {...item,originDepartureVerified:true,originDepartureConfirmed:true,
        originDepartedObservedAt:new Date().toISOString(),
        originDepartureStatus:"出発済み",originDepartureAirport:feed.name,
        originDepartureActual:e.actual||null,
        originDepartureSource:feed.source};
    }
    if(/搭乗中|搭乗口誘導中|搭乗ご案内|出発準備中|搭乗手続中/.test(e.status)){
      return {...item,originDepartureStatus:e.status,
        originDepartureAirport:feed.name,originDepartureSource:feed.source};
    }
    return item;
  });
  console.info("ORIGIN_MATCH_COUNTS",JSON.stringify(sourceCounts));
  // Short-lived diagnostic: official rows vs actual ADS-B correlated rows.
  if(Date.now()<Date.parse("2026-10-10T03:00:00Z")) {
    console.info("MATSUYAMA_AIRPORT_DIAG",JSON.stringify({
      parsedOk:parsed.ok,officialDepartures:parsed.departures.length,officialArrivals:parsed.arrivals.length,
      adsbOk:linked.adsb.ok,source:linked.adsb.source,matched:linked.adsb.matchedFlights??0,
      sample:linked.arrivals.filter((x:any)=>x.aircraftPositionConfirmed).slice(0,5)
        .map((x:any)=>({numbers:x.numbers,place:x.place,phase:x.aircraftFlightPhase}))
    }));
  }
  parsed.arrivals=linked.arrivals;
  parsed.departures=await enrichDeparturesWithRegistration(parsed.departures);
  return {
    source: "松山空港公式",
    ...parsed,
    adsb: linked.adsb,
  };
}

function compactStatus(text: string) {
  const s = String(text || "").replace(/\s+/g, " ").trim();
  if (/通常運航|通常運行/.test(s)) return "通常運航";
  if (/週末減便/.test(s)) return "週末減便";
  if (/減便/.test(s)) return "減便";
  if (/全便運休/.test(s)) return "全便運休";
  if (/一部.*運休|一部の便を運休/.test(s)) return "一部便運休";
  if (/休航/.test(s)) return "休航";
  if (/欠航/.test(s)) return "欠航";
  if (/遅延/.test(s)) return "遅延";
  return s.slice(0, 32);
}

function statusAfter(text: string, marker: string) {
  const i = text.indexOf(marker);
  if (i < 0) return "";
  const s = text.slice(i + marker.length, i + marker.length + 220);
  const m = s.match(/([^。\n]{1,90}(?:。|$))/);
  return compactStatus(m?.[1] || s);
}

async function getFerryLive() {
  const [orangeR, boyoR, kokuR] = await Promise.allSettled([
    fetchTimeout(ORANGE_FERRY_URL, true, 9000),
    fetchTimeout(BOYO_FERRY_URL, true, 9000),
    fetchTimeout(KOKU94_URL, true, 9000),
  ]);

  const items: any[] = [];

  if (orangeR.status === "fulfilled") {
    const t = flatText(orangeR.value as string);
    const pairs = [
      ["東予―大阪", "東予-大阪"],
      ["八幡浜―臼杵（オレンジ）", "八幡浜-臼杵"],
      ["新居浜―神戸", "新居浜-神戸"],
    ];
    for (const [name, marker] of pairs) {
      const status = statusAfter(t, marker);
      if (status) items.push({ name, status, source: "オレンジフェリー" });
    }
  }

  if (boyoR.status === "fulfilled") {
    const t = flatText(boyoR.value as string);
    const status = compactStatus(
      ((t.match(/本日の運航状況\s*([^。]{1,90}。?)/) ?? [])[1] ?? "")
    );
    if (status) items.push({ name: "三津浜―柳井", status, source: "防予フェリー" });
  }

  if (kokuR.status === "fulfilled") {
    const t = flatText(kokuR.value as string);
    const status = compactStatus(
      ((t.match(/現在の運航状況\s*:?\s*([^。]{1,90})/) ?? [])[1] ?? "")
    );
    if (status) items.push({ name: "三崎―佐賀関", status, source: "国道九四フェリー" });
  }

  return {
    ok: items.length > 0,
    items,
    unavailable: ["松山観光港―広島・呉", "中島航路"],
  };
}

function routeSegment(text: string, marker: string) {
  const i = text.indexOf(marker);
  if (i < 0) return "";
  return text.slice(i, i + 240);
}

function iyotetsuRouteStatus(text: string, marker: string) {
  const s = routeSegment(text, marker);
  if (!s) return "";
  if (/通常運行/.test(s)) return "通常運行";
  if (/毎日運行/.test(s)) return "毎日運行";
  if (/特定日運行/.test(s)) return "特定日運行";
  if (/一部の便の運行を再開/.test(s)) return "一部運行";
  if (/一部の便を運休/.test(s)) return "一部便運休";
  return "";
}

function jrRouteStatus(text: string, marker: string) {
  const i = text.indexOf(marker);
  if (i < 0) return "";
  const before = text.slice(0, i);
  const sections = [
    ["全便運休中路線", "全便運休"],
    ["減便中路線", "減便"],
    ["通常運行している路線", "通常運行"],
  ] as const;
  let best = { pos: -1, status: "" };
  for (const [key, status] of sections) {
    const pos = before.lastIndexOf(key);
    if (pos > best.pos) best = { pos, status };
  }
  return best.status;
}

async function getHighwayLive() {
  const [iyoR, jrR] = await Promise.allSettled([
    fetchTimeout(IYOTETSU_HIGHWAY_URL, true, 9000),
    fetchTimeout(JR_HIGHWAY_URL, true, 9000),
  ]);
  const items: any[] = [];

  if (iyoR.status === "fulfilled") {
    const t = flatText(iyoR.value as string);
    const routes = [
      ["東京", "松山 - 東京線"],
      ["名古屋", "松山 - 名古屋線"],
      ["神戸", "松山 - 神戸線"],
      ["岡山", "松山 - 岡山線"],
      ["新尾道・福山", "松山 - 新尾道・福山線"],
      ["福岡", "松山・今治 – 福岡線"],
    ];
    for (const [name, marker] of routes) {
      const status = iyotetsuRouteStatus(t, marker);
      if (status) items.push({ operator: "伊予鉄", route: name, status });
    }
  }

  if (jrR.status === "fulfilled") {
    const t = flatText(jrR.value as string);
    const routes = [
      ["大阪・京都", "松山エクスプレス号"],
      ["高知", "なんごくエクスプレス号"],
      ["岡山", "マドンナエクスプレス号"],
      ["名古屋", "瀬戸内エクスプレス名古屋号"],
      ["高松", "坊っちゃんエクスプレス号"],
      ["徳島", "吉野川エクスプレス号"],
    ];
    for (const [name, marker] of routes) {
      const status = jrRouteStatus(t, marker);
      if (status) items.push({ operator: "JR四国バス", route: name, status });
    }
  }

  return { ok: items.length > 0, items };
}


const P2P_HISTORY_URL = "https://api.p2pquake.net/v2/history?codes=551&codes=552&codes=556&limit=30";
const JMA_EHIME_WARNING_URL = "https://www.jma.go.jp/bosai/warning/data/warning/380000.json";
const MATSUYAMA_LAT = 33.8392;
const MATSUYAMA_LON = 132.7657;

const warningNames: Record<string,string> = {
  "02":"暴風雪警報","03":"大雨警報","04":"洪水警報","05":"暴風警報","06":"大雪警報","07":"波浪警報","08":"高潮警報",
  "09":"レベル3土砂災害警報","10":"大雨注意報","12":"大雪注意報","13":"風雪注意報","14":"雷注意報","15":"強風注意報",
  "16":"波浪注意報","17":"融雪注意報","18":"洪水注意報","19":"高潮注意報","20":"濃霧注意報","21":"乾燥注意報",
  "22":"なだれ注意報","23":"低温注意報","24":"霜注意報","25":"着氷注意報","26":"着雪注意報","27":"その他の注意報",
  "29":"レベル2土砂災害注意報","32":"暴風雪特別警報","33":"レベル5大雨特別警報","35":"暴風特別警報","36":"大雪特別警報",
  "37":"波浪特別警報","38":"レベル5高潮特別警報","39":"レベル5土砂災害特別警報","43":"レベル4大雨危険警報",
  "48":"レベル4高潮危険警報","49":"レベル4土砂災害危険警報"
};

function scaleLabel(v: unknown) {
  const n = Number(v);
  const map: Record<number,string> = {
    0:"0",10:"1",20:"2",30:"3",40:"4",45:"5弱",46:"5弱以上",50:"5強",55:"6弱",60:"6強",70:"7",99:"程度以上"
  };
  return map[n] ?? (Number.isFinite(n) ? String(n) : "不明");
}

function parseJstSlash(s: unknown) {
  const t = String(s || "").trim();
  if (!t) return NaN;
  return Date.parse(t.replace(/\//g,"-").replace(" ","T") + "+09:00");
}

function haversineKm(lat1:number, lon1:number, lat2:number, lon2:number) {
  const r = 6371;
  const toRad = (x:number) => x * Math.PI / 180;
  const p1=toRad(lat1), p2=toRad(lat2);
  const dp=toRad(lat2-lat1), dl=toRad(lon2-lon1);
  const a=Math.sin(dp/2)**2 + Math.cos(p1)*Math.cos(p2)*Math.sin(dl/2)**2;
  return 2*r*Math.asin(Math.sqrt(a));
}

function latestByCode(items:any[], code:number) {
  return items.find((x:any)=>Number(x?.code)===code) || null;
}

function parseWeatherWarning(json:any) {
  const municipal = Array.isArray(json?.areaTypes)
    ? json.areaTypes.flatMap((x:any)=>Array.isArray(x?.areas)?x.areas:[])
        .find((x:any)=>String(x?.code)==="3820100")
    : null;
  const active = (Array.isArray(municipal?.warnings)?municipal.warnings:[])
    .filter((w:any)=>w?.code && !/解除|発表警報・注意報はなし/.test(String(w?.status||"")))
    .map((w:any)=>({
      code:String(w.code),
      name:warningNames[String(w.code)] || ("警報・注意報 "+String(w.code)),
      status:String(w.status||"")
    }));
  return {
    ok:true,
    area:"松山市",
    reportDatetime:String(json?.reportDatetime||""),
    headlineText:String(json?.headlineText||""),
    active
  };
}

function parseDisaster(history:any[], weather:any) {
  const nowMs=Date.now();

  const eew = latestByCode(history,556);
  let eewOut:any = null;
  if (eew && !eew.cancelled && !eew.test) {
    const issueMs=parseJstSlash(eew?.issue?.time);
    if (Number.isFinite(issueMs) && nowMs-issueMs <= 5*60*1000) {
      const areas=Array.isArray(eew.areas)?eew.areas:[];
      const local=areas.find((a:any)=>
        /愛媛/.test(String(a?.pref||"")) && /中予|愛媛/.test(String(a?.name||""))
      ) || areas.find((a:any)=>/愛媛/.test(String(a?.pref||"")));
      eewOut={
        active:true,
        source:"P2P地震情報（気象庁EEW）",
        issuedAt:String(eew?.issue?.time||""),
        serial:String(eew?.issue?.serial||""),
        hypocenter:String(eew?.earthquake?.hypocenter?.name||""),
        magnitude:Number(eew?.earthquake?.hypocenter?.magnitude),
        depth:Number(eew?.earthquake?.hypocenter?.depth),
        originTime:String(eew?.earthquake?.originTime||""),
        domesticTsunami:String(eew?.earthquake?.domesticTsunami||""),
        local: local ? {
          area:String(local.name||"愛媛県"),
          scaleFrom:scaleLabel(local.scaleFrom),
          scaleTo:scaleLabel(local.scaleTo),
          kindCode:String(local.kindCode||""),
          arrivalTime:local.arrivalTime || null
        } : null
      };
    }
  }

  const tsunami = latestByCode(history,552);
  let tsunamiOut:any = null;
  if (tsunami && !tsunami.cancelled) {
    const areas=(Array.isArray(tsunami.areas)?tsunami.areas:[])
      .filter((a:any)=>/愛媛/.test(String(a?.name||"")))
      .map((a:any)=>({
        name:String(a.name||""),
        grade:String(a.grade||""),
        immediate:!!a.immediate,
        arrivalTime:a?.firstHeight?.arrivalTime || null,
        condition:String(a?.firstHeight?.condition||""),
        maxHeight:String(a?.maxHeight?.description||"")
      }));
    if (areas.length) {
      tsunamiOut={
        active:true,
        source:"P2P地震情報（気象庁津波情報）",
        issuedAt:String(tsunami?.issue?.time||""),
        areas
      };
    }
  }

  const recent = history.find((x:any)=>{
    if (Number(x?.code)!==551) return false;
    const h=x?.earthquake?.hypocenter;
    if (!h || Number(h.latitude)<=-100 || Number(h.longitude)<=-100) return false;
    const t=parseJstSlash(x?.earthquake?.time);
    if (!Number.isFinite(t) || nowMs-t > 3*60*60*1000) return false;
    const dist=haversineKm(MATSUYAMA_LAT,MATSUYAMA_LON,Number(h.latitude),Number(h.longitude));
    return dist <= 450 && (Number(h.magnitude)>=3 || Number(x?.earthquake?.maxScale)>=30);
  }) || null;

  let recentOut:any=null;
  if (recent) {
    const h=recent.earthquake.hypocenter;
    const dist=Math.round(haversineKm(MATSUYAMA_LAT,MATSUYAMA_LON,Number(h.latitude),Number(h.longitude)));
    const localPoints=(Array.isArray(recent.points)?recent.points:[]).filter((p:any)=>/愛媛/.test(String(p?.pref||"")));
    const localMax=localPoints.length ? Math.max(...localPoints.map((p:any)=>Number(p.scale)||-1)) : -1;
    recentOut={
      active:true,
      source:"P2P地震情報（気象庁地震情報）",
      time:String(recent?.earthquake?.time||""),
      hypocenter:String(h?.name||""),
      magnitude:Number(h?.magnitude),
      depth:Number(h?.depth),
      maxScale:scaleLabel(recent?.earthquake?.maxScale),
      distanceKm:dist,
      ehimeScale:localMax>=0?scaleLabel(localMax):null,
      tsunami:String(recent?.earthquake?.domesticTsunami||"")
    };
  }

  return {
    ok:true,
    eew:eewOut,
    tsunami:tsunamiOut,
    recentEarthquake:recentOut,
    weather:parseWeatherWarning(weather)
  };
}

async function getDisasterLive() {
  const [history,weather]=await Promise.all([
    fetchTimeout(P2P_HISTORY_URL,false,7000),
    fetchTimeout(JMA_EHIME_WARNING_URL,false,7000)
  ]);
  return parseDisaster(Array.isArray(history)?history:[],weather);
}



// Clients opting in can reuse a list only when its exact content tag matches.
// Older clients still receive the complete response. Live alerts are never elided.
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
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders() });
  if (req.method !== "GET") {
    return new Response(JSON.stringify({ ok: false, error: "GET only" }), {
      status: 405,
      headers: corsHeaders(),
    });
  }

  const now = jstNow();
  const params = new URL(req.url).searchParams;
  const scope = params.get("scope") || "all";
  const body: any = {
    ok: true,
    generatedAtJst: now.iso,
    pollAfterSeconds: scope === "disaster" ? 10 : (scope === "fast" ? 15 : 60),
  };

  if (scope === "fast" || scope === "all") {
    const [jr, bus] = await Promise.allSettled([getIchitsubo(now), getMadonna(now)]);
    body.ichitsubo =
      jr.status === "fulfilled"
        ? jr.value
        : { ok: false, alert: false, message: "", error: String(jr.reason) };
    body.madonna =
      bus.status === "fulfilled"
        ? bus.value
        : { ok: false, alert: false, message: "", error: String(bus.reason) };
    body.ok = body.ok && (jr.status === "fulfilled" || bus.status === "fulfilled");
  }

  if (scope === "disaster" || scope === "all") {
    const disaster = await Promise.allSettled([getDisasterLive()]);
    body.disaster = disaster[0].status === "fulfilled"
      ? disaster[0].value
      : { ok:false, eew:null, tsunami:null, recentEarthquake:null, weather:{ok:false,active:[]}, error:String(disaster[0].reason) };
    body.ok = body.ok && disaster[0].status === "fulfilled";
  }


  if (scope === "slow" || scope === "all") {
    const [airport, ferry, highway] = await Promise.allSettled([
      getAirportLive(),
      getFerryLive(),
      getHighwayLive(),
    ]);
    body.airport =
      airport.status === "fulfilled"
        ? airport.value
        : { ok: false, error: String(airport.reason) };
    body.ferry =
      ferry.status === "fulfilled"
        ? ferry.value
        : { ok: false, items: [], error: String(ferry.reason) };
    body.highway =
      highway.status === "fulfilled"
        ? highway.value
        : { ok: false, items: [], error: String(highway.reason) };
    body.ok = body.ok && (
      airport.status === "fulfilled" ||
      ferry.status === "fulfilled" ||
      highway.status === "fulfilled"
    );
  }

  if(scope==="fast")await reuseJrLists(body,params);
  return new Response(JSON.stringify(body), {
    status: body.ok ? 200 : 502,
    headers: corsHeaders(),
  });
});

