import { STYLE_24_KEYS } from "./wfc/wfc_archetypes.js";
import { extractLandcoverPolys } from "./features/vegetation_extract.js"; // [feature/vegetation]
import { buildOverviewGround } from "./features/ground_cover.js"; // [ground]
import { INFILL_MAX } from "./features/infill_buildings.js"; // [ground]
import { waterwayWidth } from "./features/waterways.js"; // [terrain-roads]
import { extractPlaceFeatures } from "./features/places_extract.js"; // feature/places
import { extractRailFeatures } from "./features/rail_extract.js"; // [feature/rail-transit]
import { extractVenues } from "./features/venues.js"; // [venues]
import { makeLandmarkSuppressor, LANDMARKS, landmarkWorldXZ } from "./features/landmarks/registry.js"; // feature/famous-landmarks

const DEFAULT_TILE_TEMPLATE = "https://tiles.openfreemap.org/planet/20261018_080001_pt/{z}/{x}/{y}.pbf";
let resolvedTileTemplate = null;
let templatePromise = null;

const tileCache = new Map();     // "z/x/y" -> decoded layers
const tileInFlight = new Map();  // "z/x/y" -> Promise
// Decoded Z14 tiles are large object trees (~3-4 MB each). The 5x5 chunk streaming area touches at most ~16
// of them, so 24 leaves slack for moving around; 160 let a long session hold over half a gigabyte.
// Phones stream 3x3 chunks and get 12 (setTileCacheLimit, applied in both the main thread and the chunk worker).
let MAX_CACHED_TILES = 24;

export function setTileCacheLimit(n) {
  MAX_CACHED_TILES = Math.max(4, n | 0);
  while (tileCache.size > MAX_CACHED_TILES) tileCache.delete(tileCache.keys().next().value);
}

export const QUICK_WORLD_DESTINATIONS = [
  { id: "nyc_times_sq", name: "New York · Times Square", nameZh: "纽约 · 时代广场", street: "Broadway & 7th Ave", city: "New York, US", cityZh: "美国 纽约", lat: 40.7580, lon: -73.9855 },
  { id: "nyc_liberty", name: "New York · Statue of Liberty", nameZh: "纽约 · 自由女神像", street: "Liberty Island", city: "New York, US", cityZh: "美国 纽约", lat: 40.6892, lon: -74.0445 }, // feature/famous-landmarks
  { id: "tokyo_shibuya", name: "Tokyo · Shibuya", nameZh: "东京 · 涩谷十字路口", street: "Shibuya Crossing", city: "Tokyo, JP", cityZh: "日本 东京", lat: 35.6595, lon: 139.7004 },
  { id: "sf_embarcadero", name: "San Francisco · Embarcadero", nameZh: "旧金山 · 内河码头", street: "The Embarcadero", city: "San Francisco, US", cityZh: "美国 旧金山", lat: 37.7955, lon: -122.3937 },
  { id: "sf_golden_gate", name: "San Francisco · Golden Gate", nameZh: "旧金山 · 金门大桥", street: "Golden Gate Bridge · US 101", city: "San Francisco, US", cityZh: "美国 旧金山", lat: 37.8199, lon: -122.4783 },
  { id: "sf_alcatraz", name: "San Francisco · Alcatraz Island", nameZh: "旧金山 · 恶魔岛", street: "Alcatraz Island · SF Bay", city: "San Francisco, US", cityZh: "美国 旧金山", lat: 37.8267, lon: -122.4230 },
  { id: "london_westminster", name: "London · Westminster", nameZh: "伦敦 · 威斯敏斯特", street: "Bridge St · Westminster", city: "London, UK", cityZh: "英国 伦敦", lat: 51.5007, lon: -0.1246 },
  { id: "paris_eiffel", name: "Paris · Eiffel Tower", nameZh: "巴黎 · 埃菲尔铁塔", street: "Quai Jacques Chirac", city: "Paris, FR", cityZh: "法国 巴黎", lat: 48.8584, lon: 2.2945 },
  { id: "hk_central", name: "Hong Kong · Central", nameZh: "香港 · 中环维港", street: "Connaught Rd Central", city: "Hong Kong, CN", cityZh: "中国 香港", lat: 22.2819, lon: 114.1581 },
  { id: "bj_guomao", name: "Beijing · CBD Guomao", nameZh: "北京 · 国贸 CBD", street: "East 3rd Ring Rd · CBD", city: "Beijing, CN", cityZh: "中国 北京", lat: 39.9095, lon: 116.4615 },
  { id: "bj_forbidden_city", name: "Beijing · Forbidden City", nameZh: "北京 · 故宫天安门", street: "Chang\x27an Ave", city: "Beijing, CN", cityZh: "中国 北京", lat: 39.9087, lon: 116.3975 },
  { id: "sf_city_hall", name: "SF City Hall · Civic Center", nameZh: "旧金山 · 市政厅", street: "1 Dr Carlton B Goodlett Pl", city: "San Francisco, US", cityZh: "美国 旧金山", lat: 37.7793, lon: -122.4193 },
  { id: "sv_apple_park", name: "Apple Park · Cupertino", nameZh: "库比蒂诺 · 苹果园区 Apple Park", street: "One Apple Park Way", city: "Cupertino, US", cityZh: "美国 库比蒂诺", lat: 37.3349, lon: -122.0090 },
  { id: "sv_googleplex", name: "Googleplex · Mountain View", nameZh: "山景城 · 谷歌总部 Googleplex", street: "1600 Amphitheatre Pkwy", city: "Mountain View, US", cityZh: "美国 山景城", lat: 37.4220, lon: -122.0841 },
  { id: "sv_google_bayview", name: "Google Bay View · Mountain View", nameZh: "山景城 · 谷歌湾景园区 Bay View", street: "100 Bay View Dr", city: "Mountain View, US", cityZh: "美国 山景城", lat: 37.4184, lon: -122.0575 },
  { id: "sv_nvidia_hq", name: "NVIDIA HQ · Santa Clara", nameZh: "圣克拉拉 · 英伟达总部 NVIDIA HQ", street: "2788 San Tomas Expy · Endeavor & Voyager", city: "Santa Clara, US", cityZh: "美国 圣克拉拉", lat: 37.3707, lon: -121.9642 },
  { id: "sv_meta_hq", name: "Meta HQ · Menlo Park", nameZh: "门洛帕克 · Meta 总部", street: "1 Hacker Way", city: "Menlo Park, US", cityZh: "美国 门洛帕克", lat: 37.4845, lon: -122.1477 },
  { id: "la_hollywood_sign", name: "Hollywood Sign · Los Angeles", nameZh: "洛杉矶 · 好莱坞标志 Hollywood Sign", street: "Mount Lee Dr · Griffith Park", city: "Los Angeles, US", cityZh: "美国 洛杉矶", lat: 34.1341, lon: -118.3215 },
  { id: "la_griffith", name: "Griffith Observatory · Los Angeles", nameZh: "洛杉矶 · 格里菲斯天文台", street: "2800 E Observatory Rd", city: "Los Angeles, US", cityZh: "美国 洛杉矶", lat: 34.1184, lon: -118.3004 },
  { id: "dc_us_capitol", name: "US Capitol · Washington DC", nameZh: "华盛顿 · 美国国会大厦 US Capitol", street: "First St SE · Capitol Hill", city: "Washington DC, US", cityZh: "美国 华盛顿", lat: 38.8898, lon: -77.0091 },
  { id: "dc_white_house", name: "White House · Washington DC", nameZh: "华盛顿 · 白宫 White House", street: "1600 Pennsylvania Ave NW", city: "Washington DC, US", cityZh: "美国 华盛顿", lat: 38.8977, lon: -77.0365 },
  { id: "dc_pentagon", name: "The Pentagon · Washington DC", nameZh: "华盛顿 · 五角大楼 Pentagon", street: "1400 Defense Pentagon", city: "Arlington, US", cityZh: "美国 阿灵顿", lat: 38.8719, lon: -77.0563 },
  {"id":"sea_amazon_spheres","name":"Amazon Spheres & HQ · Seattle","nameZh":"西雅图 · 亚马逊球体生态园与总部 Amazon Spheres","street":"2111 7th Ave · Doppler & Spheres","city":"Seattle, US","cityZh":"美国 西雅图","lat":47.6156,"lon":-122.3395},
  {"id":"sea_microsoft_hq","name":"Microsoft HQ · Redmond","nameZh":"雷德蒙德 · 微软总部园区 Microsoft HQ","street":"One Microsoft Way · Redmond Campus","city":"Redmond, US","cityZh":"美国 雷德蒙德","lat":47.6423,"lon":-122.1369},
  {"id":"sf_openai_hq","name":"OpenAI HQ · San Francisco","nameZh":"旧金山 · OpenAI 总部园区 Mission Bay","street":"1455 3rd St · Mission Bay","city":"San Francisco, US","cityZh":"美国 旧金山","lat":37.7685,"lon":-122.3905},
  {"id":"sf_ferry_building","name":"SF Ferry Building · Embarcadero","nameZh":"旧金山 · 渡轮大厦 Ferry Building","street":"1 Ferry Building · The Embarcadero","city":"San Francisco, US","cityZh":"美国 旧金山","lat":37.7955,"lon":-122.3937},
  {"id":"sf_salesforce_park","name":"Salesforce Park & Tower · SF","nameZh":"旧金山 · Salesforce 空中花园与大厦","street":"425 Mission St · Transbay","city":"San Francisco, US","cityZh":"美国 旧金山","lat":37.7897,"lon":-122.396},
  {"id":"sv_stanford","name":"Stanford University · Main Quad & Hoover Tower","nameZh":"斯坦福 · 斯坦福大学主方院与胡佛塔","street":"450 Jane Stanford Way · Palm Dr","city":"Stanford, US","cityZh":"美国 斯坦福","lat":37.4275,"lon":-122.1697},
  {"id":"bos_mit_dome","name":"MIT Great Dome · Cambridge","nameZh":"剑桥 · 麻省理工学院大圆顶 MIT","street":"77 Massachusetts Ave · Killian Court","city":"Cambridge, US","cityZh":"美国 剑桥","lat":42.3598,"lon":-71.0921},
  {"id":"nyc_nyse","name":"NYSE & Wall Street · New York","nameZh":"纽约 · 纽约证券交易所与华尔街 NYSE","street":"11 Wall St · Federal Hall","city":"New York, US","cityZh":"美国 纽约","lat":40.7069,"lon":-74.0113},
  {"id":"tx_tesla_giga","name":"Tesla Gigafactory · Austin","nameZh":"奥斯汀 · 特斯拉超级工厂 Giga Texas","street":"1 Tesla Rd · Cybertruck & Megafactory","city":"Austin, US","cityZh":"美国 奥斯汀","lat":30.2223,"lon":-97.6171},
  {"id":"tx_spacex_starbase","name":"SpaceX Starbase · Boca Chica","nameZh":"博卡奇卡 · SpaceX 星舰发射基地 Starbase","street":"Rocket Rd · Mechazilla & Starship","city":"Starbase, TX","cityZh":"美国 得州星舰基地","lat":25.9968,"lon":-97.1545},
  {"id":"tw_tsmc_hq","name":"TSMC HQ & Fab 12 · Hsinchu","nameZh":"新竹 · 台积电全球研发中心与十二厂总部 TSMC","street":"8 Li-Hsin Rd 6 · Hsinchu Science Park","city":"Hsinchu, TW","cityZh":"新竹 科学园区","lat":24.7738,"lon":121.0118},
  {"id":"sz_tencent_hq","name":"Tencent Seafront Towers · Shenzhen","nameZh":"深圳 · 腾讯滨海大厦总部 Tencent HQ","street":"Binhai Ave · Nanshan Hi-Tech Park","city":"Shenzhen, CN","cityZh":"中国 深圳","lat":22.5229,"lon":113.9353},
  {"id":"kr_samsung_hq","name":"Samsung Town HQ · Seoul","nameZh":"首尔 · 三星瑞草总部大厦 Samsung HQ","street":"129 Samsung-ro · Seocho-gu Digital City","city":"Seoul, KR","cityZh":"韩国 首尔","lat":37.4967,"lon":127.0266},
  {"id":"ch_cern_globe","name":"CERN Science Gateway & Globe · Geneva","nameZh":"日内瓦 · 欧洲核子研究中心科学之球 CERN","street":"Esplanade des Particules 1 · LHC","city":"Geneva, CH","cityZh":"瑞士 日内瓦","lat":46.233,"lon":6.0557},
  {"id":"paris_louvre","name":"Louvre Pyramid & Museum · Paris","nameZh":"巴黎 · 卢浮宫金字塔 Musée du Louvre","street":"Cour Napoléon · Rue de Rivoli","city":"Paris, FR","cityZh":"法国 巴黎","lat":48.861,"lon":2.3358},
  {"id":"bj_cctv","name":"CCTV Headquarters · Beijing","nameZh":"北京 · 中央电视台总部大楼（大裤衩）CCTV","street":"32 East 3rd Ring Middle Rd · CBD","city":"Beijing, CN","cityZh":"中国 北京","lat":39.9138,"lon":116.458},
  {"id":"fl_nasa_ksc","name":"NASA Kennedy Space Center · LC-39B","nameZh":"卡纳维拉尔角 · NASA 肯尼迪航天中心 LC-39B","street":"Launch Complex 39B · VAB & SLS Artemis · Cape Canaveral","city":"Cape Canaveral, FL","cityZh":"美国 佛州卡纳维拉尔角","keywords":"nasa kennedy space center cape canaveral lc-39b lc39b vab sls artemis orion 肯尼迪航天中心 卡纳维拉尔角","lat":28.6272,"lon":-80.6209},
  {"id":"cn_jiuquan","name":"Jiuquan Satellite Launch Center · Pad 921","nameZh":"酒泉 · 中国酒泉卫星发射中心 921 发射塔","street":"Pad 921 · Long March 2F & Shenzhou (东风航天城)","city":"Jiuquan, CN","cityZh":"中国 酒泉东风航天城","keywords":"jiuquan shenzhou long march cz-2f tiangong cmsa 酒泉 酒泉卫星发射中心 神舟 长征二号 东风航天城 921","lat":40.9581,"lon":100.2911},
  {"id":"kz_baikonur","name":"Baikonur Cosmodrome · Site 1/5","nameZh":"拜科努尔 · 拜科努尔航天发射场加加林发射台","street":"Site 1/5 Gagarin's Start · Soyuz R-7 Pad","city":"Baikonur, KZ","cityZh":"哈萨克斯坦 拜科努尔","keywords":"baikonur cosmodrome soyuz gagarin start roscosmos r-7 拜科努尔 联盟号 加加林","lat":45.9203,"lon":63.3422},
  {"id":"gf_kourou_esa","name":"ESA Guiana Space Centre · Kourou ELA-4","nameZh":"库鲁 · 欧洲航天局圭亚那航天中心 ELA-4","street":"ELA-4 Launch Complex · Ariane 6 Pad","city":"Kourou, GF","cityZh":"法属圭亚那 库鲁","keywords":"esa kourou ariane 6 ariane6 ela-4 guiana space centre csg 欧洲航天局 库鲁 阿丽亚娜","lat":5.2360,"lon":-52.7686},
  {"id":"jp_tanegashima_jaxa","name":"JAXA Tanegashima Space Center · Yoshinobu","nameZh":"种子岛 · 日本 JAXA 种子岛宇宙中心吉信射点","street":"Yoshinobu Launch Complex LP-2 · H3 Rocket","city":"Tanegashima, JP","cityZh":"日本 鹿儿岛种子岛","keywords":"jaxa tanegashima h3 rocket yoshinobu 种子岛 種子島 宇宙中心","lat":30.4009,"lon":130.9777},
  {"id":"sfo_airport","name":"SFO International Airport · San Francisco","nameZh":"旧金山 · SFO 国际机场航站楼与停机坪","street":"International Terminal & Runways 28L/28R","city":"San Francisco, US","cityZh":"美国 旧金山国际机场","keywords":"sfo airport san francisco international airport boeing airbus runway terminal 机场 旧金山机场 飞机场 波音 空客","lat":37.6188,"lon":-122.3750},
  {"id":"lax_airport","name":"LAX International Airport · Los Angeles","nameZh":"洛杉矶 · LAX 国际机场汤姆布拉德利航站楼","street":"World Way · Tom Bradley International Terminal","city":"Los Angeles, US","cityZh":"美国 洛杉矶国际机场","keywords":"lax airport los angeles international airport boeing airbus 洛杉矶机场 机场","lat":33.9425,"lon":-118.4081},
  {"id":"jfk_airport","name":"JFK International Airport · New York","nameZh":"纽约 · 肯尼迪国际机场 JFK","street":"Terminal 4 Apron & Runways 13R/31L","city":"New York, US","cityZh":"美国 纽约肯尼迪机场","keywords":"jfk airport kennedy international airport new york boeing airbus 肯尼迪机场 纽约机场","lat":40.6413,"lon":-73.7781},
  {"id":"lhr_airport","name":"London Heathrow Airport · LHR","nameZh":"伦敦 · 希思罗国际机场 LHR","street":"Terminal 5 Apron & Runways 09L/27R","city":"London, UK","cityZh":"英国 伦敦希思罗机场","keywords":"lhr heathrow airport london british airways boeing airbus 希思罗机场 伦敦机场","lat":51.4715,"lon":-0.4580},
  {"id":"nrt_airport","name":"Tokyo Narita International Airport · NRT","nameZh":"东京 · 成田国际机场 NRT","street":"Terminal 1 Apron & Runway 16R/34L","city":"Tokyo, JP","cityZh":"日本 东京成田机场","keywords":"nrt narita airport tokyo ana jal boeing airbus 成田机场 东京机场","lat":35.7653,"lon":140.3856},
  {"id":"pek_airport","name":"Beijing Capital International Airport · PEK","nameZh":"北京 · 首都国际机场 T3 航站楼 PEK","street":"Terminal 3 Apron & Runway 36R/18L","city":"Beijing, CN","cityZh":"中国 北京首都国际机场","keywords":"pek airport beijing capital international airport air china t3 首都机场 北京机场 飞机场","lat":40.0725,"lon":116.5975},
];

export function computeWorldOrigin(lat, lon, displayName = "Beijing, CN", streetName = "") {
  const latRad = (lat * Math.PI) / 180.0;
  const mPerDegLat = 111132.92 - 559.82 * Math.cos(2 * latRad) + 1.175 * Math.cos(4 * latRad);
  const mPerDegLon = 111412.84 * Math.cos(latRad) - 93.5 * Math.cos(3 * latRad);
  const distBeijingKm = Math.hypot((lat - 39.9087) * 111.0, (lon - 116.3975) * 85.4);
  return {
    centerLat: lat,
    centerLon: lon,
    mPerDegLat: distBeijingKm < 30.0 ? 111033.0 : mPerDegLat,
    mPerDegLon: distBeijingKm < 30.0 ? 85387.0 : mPerDegLon,
    name: displayName,
    street: streetName,
    isBeijing: distBeijingKm < 30.0,
  };
}

/**
 * fetch() that cannot hang: gives up after timeoutMs (headers and body together) and retries timeouts,
 * network errors, 429 and 5xx with backoff. Resolves { ok, status, bytes }; rejects when every attempt failed.
 */
export async function fetchBytes(url, { timeoutMs = 15000, attempts = 3 } = {}) {
  for (let i = 1; ; i++) {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), timeoutMs);
    try {
      const resp = await fetch(url, { signal: ctl.signal });
      const retry = (resp.status === 429 || resp.status >= 500) && i < attempts;
      if (!retry) return { ok: resp.ok, status: resp.status, bytes: resp.ok ? await resp.arrayBuffer() : null };
    } catch (err) {
      if (i >= attempts) throw err;
    } finally {
      clearTimeout(timer);
    }
    await new Promise((r) => setTimeout(r, 400 * 3 ** (i - 1)));
  }
}

export async function discoverTileTemplate() {
  if (resolvedTileTemplate) return resolvedTileTemplate;
  if (templatePromise) return templatePromise;
  templatePromise = (async () => {
    try {
      const resp = await fetchBytes("https://tiles.openfreemap.org/planet", { timeoutMs: 8000, attempts: 2 });
      if (resp.ok) {
        const json = JSON.parse(new TextDecoder().decode(resp.bytes));
        if (json && Array.isArray(json.tiles) && json.tiles[0]) {
          resolvedTileTemplate = json.tiles[0];
          return resolvedTileTemplate;
        }
      }
    } catch {
      // Fallback to default planet snapshot template
    }
    resolvedTileTemplate = DEFAULT_TILE_TEMPLATE;
    return resolvedTileTemplate;
  })();
  return templatePromise;
}

export function latLonToTileXY(lat, lon, z) {
  const n = Math.pow(2, z);
  const clampedLat = Math.max(-85.0511, Math.min(85.0511, lat));
  const latRad = (clampedLat * Math.PI) / 180.0;
  const x = Math.max(0, Math.min(n - 1, Math.floor(((lon + 180.0) / 360.0) * n)));
  const y = Math.max(
    0,
    Math.min(n - 1, Math.floor(((1.0 - Math.log(Math.tan(latRad) + 1.0 / Math.cos(latRad)) / Math.PI) / 2.0) * n))
  );
  return [x, y];
}

export function tileLocalToLatLon(z, tx, ty, gx, gy, extent = 4096) {
  const n = Math.pow(2, z);
  const lon = ((tx + gx / extent) / n) * 360.0 - 180.0;
  const latRad = Math.atan(Math.sinh(Math.PI * (1.0 - (2.0 * (ty + gy / extent)) / n)));
  const lat = (latRad * 180.0) / Math.PI;
  return [lat, lon];
}

const textDecoder = new TextDecoder();

function readVarint(buf, p) {
  let val = 0;
  let shift = 0;
  while (p.i < buf.length) {
    const b = buf[p.i++];
    val += (b & 0x7f) * Math.pow(2, shift);
    if ((b & 0x80) === 0) return val;
    shift += 7;
  }
  return val;
}

function skipField(buf, p, wire) {
  if (wire === 0) readVarint(buf, p);
  else if (wire === 1) p.i += 8;
  else if (wire === 2) p.i += readVarint(buf, p);
  else if (wire === 5) p.i += 4;
  else p.i = buf.length;
}

function decodeZigZag(n) {
  return (n >>> 1) ^ -(n & 1);
}

function decodeMvtGeometry(geomCmds, ftype, z, tx, ty, extent) {
  let cx = 0;
  let cy = 0;
  let i = 0;
  const rings = [];
  let curRing = null;

  while (i < geomCmds.length) {
    const cmdInt = geomCmds[i++];
    const cmd = cmdInt & 0x7;
    const count = cmdInt >>> 3;
    if (cmd === 1) {
      // MoveTo
      for (let k = 0; k < count && i + 1 < geomCmds.length; k++) {
        cx += decodeZigZag(geomCmds[i++]);
        cy += decodeZigZag(geomCmds[i++]);
        if (curRing && curRing.length > 0) rings.push(curRing);
        curRing = [[cx, cy]];
      }
    } else if (cmd === 2) {
      // LineTo
      if (!curRing) curRing = [];
      for (let k = 0; k < count && i + 1 < geomCmds.length; k++) {
        cx += decodeZigZag(geomCmds[i++]);
        cy += decodeZigZag(geomCmds[i++]);
        curRing.push([cx, cy]);
      }
    } else if (cmd === 7) {
      // ClosePath
      if (curRing && curRing.length >= 3) {
        const first = curRing[0];
        const last = curRing[curRing.length - 1];
        if (first[0] !== last[0] || first[1] !== last[1]) {
          curRing.push([first[0], first[1]]);
        }
      }
    }
  }
  if (curRing && curRing.length > 0) rings.push(curRing);

  if (ftype === 1) {
    // POINT
    const pts = [];
    for (const r of rings) {
      for (const [gx, gy] of r) {
        pts.push(tileLocalToLatLon(z, tx, ty, gx, gy, extent));
      }
    }
    return pts;
  }

  if (ftype === 2) {
    // LINESTRING
    const lines = [];
    for (const r of rings) {
      if (r.length < 2) continue;
      const line = new Array(r.length);
      for (let k = 0; k < r.length; k++) {
        line[k] = tileLocalToLatLon(z, tx, ty, r[k][0], r[k][1], extent);
      }
      lines.push(line);
    }
    return lines;
  }

  if (ftype === 3) {
    // POLYGON: classify exterior vs interior hole rings by screen-space signed area
    const polys = [];
    let currentPoly = null;
    for (const r of rings) {
      if (r.length < 3) continue;
      let area2 = 0;
      for (let k = 0; k < r.length; k++) {
        const p1 = r[k];
        const p2 = r[(k + 1) % r.length];
        area2 += p1[0] * p2[1] - p2[0] * p1[1];
      }
      // Remove duplicate closing vertex
      const cleanLen =
        r.length > 3 && r[0][0] === r[r.length - 1][0] && r[0][1] === r[r.length - 1][1]
          ? r.length - 1
          : r.length;
      const latLonRing = new Array(cleanLen);
      for (let k = 0; k < cleanLen; k++) {
        latLonRing[k] = tileLocalToLatLon(z, tx, ty, r[k][0], r[k][1], extent);
      }
      if (area2 >= 0 || !currentPoly) {
        currentPoly = { outer: latLonRing, holes: [] };
        polys.push(currentPoly);
      } else {
        currentPoly.holes.push(latLonRing);
      }
    }
    return polys;
  }

  return [];
}

const INTERESTING_LAYERS = new Set([
  "transportation",
  "transportation_name",
  "building",
  "water",
  "waterway",
  "park",
  "landuse",
  "landcover",
  "place",
  "poi", // feature/places
  "housenumber",
  "aeroway", // feature/places
  "mountain_peak", // feature/places
  "water_name", // feature/places
  "aerodrome_label", // feature/places
  "boundary", // places-info: admin borders (minimap dashes + crossing toast)
]);

export function decodeMvtTile(arrayBuffer, z, tx, ty, wanted = INTERESTING_LAYERS) { // [live-traffic] wanted: other tile sets' layers
  const buf = arrayBuffer instanceof Uint8Array ? arrayBuffer : new Uint8Array(arrayBuffer);
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const layers = {};
  const p = { i: 0 };

  while (p.i < buf.length) {
    const tag = readVarint(buf, p);
    const fn = tag >>> 3;
    const wire = tag & 7;
    if (fn === 3 && wire === 2) {
      const layerLen = readVarint(buf, p);
      const layerEnd = p.i + layerLen;
      let layerName = "";
      let extent = 4096;
      const keys = [];
      const vals = [];
      const rawFeats = [];

      while (p.i < layerEnd) {
        const ltag = readVarint(buf, p);
        const lfn = ltag >>> 3;
        const lwire = ltag & 7;
        if (lfn === 1 && lwire === 2) {
          const slen = readVarint(buf, p);
          layerName = textDecoder.decode(buf.subarray(p.i, p.i + slen));
          p.i += slen;
          if (layerName && !wanted.has(layerName)) {
            p.i = layerEnd;
            break;
          }
        } else if (lfn === 2 && lwire === 2) {
          const flen = readVarint(buf, p);
          rawFeats.push(p.i, p.i + flen);
          p.i += flen;
        } else if (lfn === 3 && lwire === 2) {
          const klen = readVarint(buf, p);
          keys.push(textDecoder.decode(buf.subarray(p.i, p.i + klen)));
          p.i += klen;
        } else if (lfn === 4 && lwire === 2) {
          const vlen = readVarint(buf, p);
          const vend = p.i + vlen;
          let val = null;
          while (p.i < vend) {
            const vtag = readVarint(buf, p);
            const vfn = vtag >>> 3;
            const vw = vtag & 7;
            if (vfn === 1 && vw === 2) {
              const s = readVarint(buf, p);
              val = textDecoder.decode(buf.subarray(p.i, p.i + s));
              p.i += s;
            } else if (vfn === 2 && vw === 5) {
              val = dv.getFloat32(p.i, true);
              p.i += 4;
            } else if (vfn === 3 && vw === 1) {
              val = dv.getFloat64(p.i, true);
              p.i += 8;
            } else if ((vfn === 4 || vfn === 5) && vw === 0) {
              val = readVarint(buf, p);
            } else if (vfn === 6 && vw === 0) {
              val = decodeZigZag(readVarint(buf, p));
            } else if (vfn === 7 && vw === 0) {
              val = Boolean(readVarint(buf, p));
            } else {
              skipField(buf, p, vw);
            }
          }
          vals.push(val);
        } else if (lfn === 5 && lwire === 0) {
          extent = readVarint(buf, p);
        } else {
          skipField(buf, p, lwire);
        }
      }

      if (!wanted.has(layerName)) {
        p.i = layerEnd;
        continue;
      }

      const decodedFeats = [];
      for (let fIdx = 0; fIdx < rawFeats.length; fIdx += 2) {
        const fp = { i: rawFeats[fIdx] };
        const fend = rawFeats[fIdx + 1];
        let fid = (fIdx >>> 1) + 1;
        let ftype = 0;
        const tags = {};
        const geomCmds = [];

        while (fp.i < fend) {
          const ft = readVarint(buf, fp);
          const ffn = ft >>> 3;
          const fw = ft & 7;
          if (ffn === 1 && fw === 0) {
            fid = readVarint(buf, fp);
          } else if (ffn === 2 && fw === 2) {
            const tlen = readVarint(buf, fp);
            const tend = fp.i + tlen;
            while (fp.i < tend) {
              const ki = readVarint(buf, fp);
              const vi = readVarint(buf, fp);
              if (ki < keys.length && vi < vals.length) {
                tags[keys[ki]] = vals[vi];
              }
            }
          } else if (ffn === 3 && fw === 0) {
            ftype = readVarint(buf, fp);
          } else if (ffn === 4 && fw === 2) {
            const glen = readVarint(buf, fp);
            const gend = fp.i + glen;
            while (fp.i < gend) {
              geomCmds.push(readVarint(buf, fp));
            }
          } else if (ffn === 4 && fw === 0) {
            geomCmds.push(readVarint(buf, fp));
          } else {
            skipField(buf, fp, fw);
          }
        }

        if (ftype > 0 && geomCmds.length > 0) {
          const geom = decodeMvtGeometry(geomCmds, ftype, z, tx, ty, extent);
          decodedFeats.push({ id: fid, type: ftype, tags, geom });
        }
      }
      layers[layerName] = decodedFeats;
    } else {
      skipField(buf, p, wire);
    }
  }
  return layers;
}

/**
 * Fetches and decodes one vector tile. `cache: false` is for one-off reads (the per-teleport Z12 overview):
 * those tiles cover a whole city each and are used once, so keeping them only fills the cache.
 * A tile that could not be loaded (timeout, network or server error, after retries) resolves `{}`, or
 * rejects with `strict: true` so the caller can try again later; a tile the server does not have is `{}`.
 */
export async function fetchDecodedMvtTile(z, tx, ty, { cache = true, strict = false } = {}) {
  const key = `${z}/${tx}/${ty}`;
  if (tileCache.has(key)) return tileCache.get(key);
  const settle = (tile) => {
    if (!tile && strict) throw new Error(`map tile ${key} could not be loaded`);
    return tile || {};
  };
  if (tileInFlight.has(key)) return tileInFlight.get(key).then(settle);

  const prom = (async () => {
    try {
      const tpl = await discoverTileTemplate();
      const url = tpl.replace("{z}", String(z)).replace("{x}", String(tx)).replace("{y}", String(ty));
      const resp = await fetchBytes(url);
      if (!resp.ok) return resp.status === 429 || resp.status >= 500 ? null : {};
      let buf = new Uint8Array(resp.bytes);
      if (buf.length >= 2 && buf[0] === 0x1f && buf[1] === 0x8b && typeof DecompressionStream !== "undefined") {
        const ds = new DecompressionStream("gzip");
        const stream = new Blob([buf]).stream().pipeThrough(ds);
        buf = new Uint8Array(await new Response(stream).arrayBuffer());
      }
      const decoded = decodeMvtTile(buf, z, tx, ty);
      if (!cache) return decoded;
      while (tileCache.size >= MAX_CACHED_TILES) tileCache.delete(tileCache.keys().next().value);
      tileCache.set(key, decoded);
      return decoded;
    } catch {
      return null;
    } finally {
      tileInFlight.delete(key);
    }
  })();

  tileInFlight.set(key, prom);
  return prom.then(settle);
}

/**
 * Clips a 2D polygon ring `[x0, z0, x1, z1, ...]` to axis-aligned box `[minB, maxB] x [minB, maxB]`
 * via Sutherland-Hodgman clipping.
 */
function clipRingToBoxXZ(flatXZ, minB, maxB) {
  let pts = [];
  for (let i = 0; i < flatXZ.length; i += 2) {
    pts.push([flatXZ[i], flatXZ[i + 1]]);
  }
  const clipPlane = (input, insideFn, intersectFn) => {
    const out = [];
    const n = input.length;
    if (n === 0) return out;
    for (let i = 0; i < n; i++) {
      const cur = input[i];
      const prev = input[(i - 1 + n) % n];
      const curIn = insideFn(cur);
      const prevIn = insideFn(prev);
      if (curIn) {
        if (!prevIn) out.push(intersectFn(prev, cur));
        out.push(cur);
      } else if (prevIn) {
        out.push(intersectFn(prev, cur));
      }
    }
    return out;
  };

  pts = clipPlane(pts, (p) => p[0] >= minB, (a, b) => [minB, a[1] + ((b[1] - a[1]) * (minB - a[0])) / (b[0] - a[0] || 1e-9)]);
  pts = clipPlane(pts, (p) => p[0] <= maxB, (a, b) => [maxB, a[1] + ((b[1] - a[1]) * (maxB - a[0])) / (b[0] - a[0] || 1e-9)]);
  pts = clipPlane(pts, (p) => p[1] >= minB, (a, b) => [a[0] + ((b[0] - a[0]) * (minB - a[1])) / (b[1] - a[1] || 1e-9), minB]);
  pts = clipPlane(pts, (p) => p[1] <= maxB, (a, b) => [a[0] + ((b[0] - a[0]) * (maxB - a[1])) / (b[1] - a[1] || 1e-9), maxB]);

  const outFlat = [];
  for (let i = 0; i < pts.length; i++) {
    const [x, z] = pts[i];
    if (outFlat.length >= 2 && Math.hypot(x - outFlat[outFlat.length - 2], z - outFlat[outFlat.length - 1]) < 0.25) {
      continue;
    }
    outFlat.push(Math.round(x * 10) / 10, Math.round(z * 10) / 10);
  }
  return outFlat;
}

const ROAD_CLASS_MAP = {
  motorway: { cls: "motorway", linkCls: "motorway_link", lanes: 3, width: 12.5, oneway: 1 },
  trunk: { cls: "trunk", linkCls: "trunk_link", lanes: 3, width: 11.5, oneway: 1 },
  primary: { cls: "primary", linkCls: "primary_link", lanes: 2, width: 9.5, oneway: 0 },
  secondary: { cls: "secondary", linkCls: "secondary_link", lanes: 2, width: 8.0, oneway: 0 },
  tertiary: { cls: "tertiary", linkCls: "tertiary_link", lanes: 2, width: 6.5, oneway: 0 },
  minor: { cls: "residential", linkCls: "residential", lanes: 1, width: 5.5, oneway: 0 },
  street: { cls: "residential", linkCls: "residential", lanes: 1, width: 5.5, oneway: 0 },
  residential: { cls: "residential", linkCls: "residential", lanes: 1, width: 5.5, oneway: 0 },
  service: { cls: "service", linkCls: "service", lanes: 1, width: 3.8, oneway: 0 },
  track: { cls: "footway", linkCls: "footway", lanes: 1, width: 3.0, oneway: 0 }, // [terrain-roads] trail, no cars
  path: { cls: "footway", linkCls: "footway", lanes: 1, width: 2.2, oneway: 0 },
  pedestrian: { cls: "pedestrian", linkCls: "pedestrian", lanes: 1, width: 4.5, oneway: 0 },
  busway: { cls: "tertiary", linkCls: "tertiary_link", lanes: 2, width: 7.0, oneway: 0 },
  raceway: { cls: "secondary", linkCls: "secondary_link", lanes: 2, width: 9.0, oneway: 1 },
  construction: { cls: "service", linkCls: "service", lanes: 1, width: 4.5, oneway: 0 },
  motorway_construction: { cls: "service", linkCls: "service", lanes: 1, width: 5.5, oneway: 0 },
  trunk_construction: { cls: "service", linkCls: "service", lanes: 1, width: 5.2, oneway: 0 },
  primary_construction: { cls: "service", linkCls: "service", lanes: 1, width: 4.8, oneway: 0 },
  secondary_construction: { cls: "service", linkCls: "service", lanes: 1, width: 4.5, oneway: 0 },
  tertiary_construction: { cls: "service", linkCls: "service", lanes: 1, width: 4.2, oneway: 0 },
  minor_construction: { cls: "service", linkCls: "service", lanes: 1, width: 3.8, oneway: 0 },
  service_construction: { cls: "service", linkCls: "service", lanes: 1, width: 3.5, oneway: 0 },
  path_construction: { cls: "footway", linkCls: "footway", lanes: 1, width: 2.2, oneway: 0 },
  track_construction: { cls: "footway", linkCls: "footway", lanes: 1, width: 2.8, oneway: 0 },
  raceway_construction: { cls: "service", linkCls: "service", lanes: 1, width: 4.5, oneway: 0 },
};

const LINK_SPECS = {
  motorway_link: { lanes: 1, width: 6.0, oneway: 1 },
  trunk_link: { lanes: 1, width: 5.8, oneway: 1 },
  primary_link: { lanes: 1, width: 5.2, oneway: 1 },
  secondary_link: { lanes: 1, width: 4.8, oneway: 1 },
  tertiary_link: { lanes: 1, width: 4.5, oneway: 1 },
};

const HIGH_RISE_STYLES = [
  "S01_zgc_pailou_glass",
  "S02_cbd_sapphire_curtain",
  "S03_emerald_ribbon_tech",
  "S04_granite_rib_financial",
  "S05_champagne_artdeco_tower",
  "S11_90s_yayuncun_bluewhite",
  "S12_05s_haidian_sienna_bay",
  "S13_10s_wangjing_khaki_modern",
  "S14_15s_neoclassical_stone",
  "S15_20s_silver_minimal_flat",
  "S21_sanlitun_obsidian_retail",
  "S22_90s_bronze_hotel",
];

const MID_LOW_STYLES_GLOBAL = [
  "S06_50s_soviet_redbrick",
  "S07_80s_zhichunli_brick_stucco",
  "S08_80s_huangzhuang_ochre",
  "S09_90s_fangzhuang_redtile",
  "S10_renovated_pastel_slab",
  "S14_15s_neoclassical_stone",
  "S16_50s_sanlihe_ministry",
  "S17_90s_whitetile_blueglass",
  "S18_campus_redbrick_arch",
  "S19_798_industrial_loft",
  "S20_wudaokou_vibrant_mall",
  "S21_sanlitun_obsidian_retail",
];

/**
 * Fetches intersecting Zoom-14 OpenFreeMap vector tiles and converts features into the exact
 * chunk schema expected by `chunk_builder.js`.
 */
export async function fetchGlobalChunkData(cx, cz, worldOrigin) {
  const origin = worldOrigin || computeWorldOrigin(39.9087, 116.3975, "Beijing, CN");
  const { centerLat, centerLon, mPerDegLat, mPerDegLon, isBeijing } = origin;
  const ox = -20000 + cx * 1000 + 500;
  const oz = -20000 + cz * 1000 + 500;

  const padM = 620.0;
  const minLat = centerLat - (oz + padM) / mPerDegLat;
  const maxLat = centerLat - (oz - padM) / mPerDegLat;
  const minLon = centerLon + (ox - padM) / mPerDegLon;
  const maxLon = centerLon + (ox + padM) / mPerDegLon;

  const z = 14;
  const [tx0, ty0] = latLonToTileXY(maxLat, minLon, z);
  const [tx1, ty1] = latLonToTileXY(minLat, maxLon, z);

  const tilePromises = [];
  const tileXY = []; // [feature/rail-transit] tile coords for exact-extent rail clipping
  for (let tx = Math.min(tx0, tx1); tx <= Math.max(tx0, tx1); tx++) {
    for (let ty = Math.min(ty0, ty1); ty <= Math.max(ty0, ty1); ty++) {
      tilePromises.push(fetchDecodedMvtTile(z, tx, ty, { strict: true })); // a failed tile fails the chunk, which is retried
      tileXY.push([z, tx, ty]); // [feature/rail-transit]
    }
  }
  const tiles = await Promise.all(tilePromises);

  const toLocalXZ = (lat, lon) => [
    (lon - centerLon) * mPerDegLon - ox,
    (centerLat - lat) * mPerDegLat - oz,
  ];

  // 1. Collect road names & route refs from `transportation_name`
  const formatRouteRef = (rawRef, network) => {
    if (!rawRef) return "";
    const first = String(rawRef).split(";")[0].trim();
    if (!first) return "";
    const net = String(network || "").toUpperCase();
    if (/^[0-9]+[A-Z]?$/.test(first)) {
      if (net.includes("US:I") || net.includes("INTERSTATE")) return "I-" + first;
      if (net.includes("US:US") || net === "US-HIGHWAY") return "US " + first; // [ui-mobile] OpenMapTiles network names
      if (net === "US-STATE") return "SR " + first; // [ui-mobile]
      if (net.includes("US:CA")) return "CA " + first;
      if (net.includes("US:NY")) return "NY " + first;
    }
    return first;
  };
  const namedRoadSamples = [];
  const pushSample = (lx, lz, dx, dz, nm, nmZh, ref, cls, isTunnel = false, isBridge = false) => {
    if (lx >= -680 && lx <= 680 && lz >= -680 && lz <= 680) {
      namedRoadSamples.push({ lx, lz, dx, dz, name: nm, nameZh: nmZh, ref, cls, isTunnel, isBridge });
    }
  };
  const highwayJunctions = [];
  const seenJunctionKeys = new Set();
  for (const t of tiles) {
    for (const f of t.transportation_name || []) {
      const nm = f.tags["name:en"] || f.tags.name_en || f.tags["name:latin"] || f.tags.name || "";
      const nmZh = f.tags["name:zh-Hans"] || f.tags["name:zh"] || f.tags.name || nm; // [road-names-zh] native/Chinese name
      const subCls = f.tags.subclass || "";
      const rawCls = f.tags.class || "";
      if (subCls === "junction" || rawCls === "junction") {
        const rawJuncRef = String(f.tags.ref || f.tags.route_1 || "").split(";")[0].trim();
        if (rawJuncRef && f.type === 1) {
          for (const pt of f.geom) {
            const [lx, lz] = toLocalXZ(pt[0], pt[1]);
            if (lx >= -620 && lx <= 620 && lz >= -620 && lz <= 620) {
              const jKey = `${Math.round(lx / 6)},${Math.round(lz / 6)},${rawJuncRef}`;
              if (!seenJunctionKeys.has(jKey)) {
                seenJunctionKeys.add(jKey);
                highwayJunctions.push({
                  lx: Math.round(lx * 10) / 10,
                  lz: Math.round(lz * 10) / 10,
                  ref: rawJuncRef,
                  name: nm,
                });
              }
            }
          }
        }
        continue;
      }
      const net = f.tags.network || f.tags.route_1_network || "";
      // Ignore walking/cycling trail route networks (rwn, lwn, nwn, rcn, lcn, ncn) when extracting highway refs
      const isTrailNet = /^[rln][wc]n$/i.test(String(net).trim());
      const ref = isTrailNet ? "" : formatRouteRef(f.tags.ref || f.tags.route_1 || "", net);
      const cls = rawCls || subCls;
      if (
        cls === "path" || cls === "footway" || cls === "pedestrian" || cls === "steps" ||
        cls === "cycleway" || cls === "corridor" || cls === "ferry" || cls === "aerialway" ||
        cls === "pier" || cls.endsWith("_construction")
      ) continue;
      if (nm.includes("...") || nm.includes("Herb Caen")) continue;
      if (!nm && !ref) continue;
      const sampIsBridge = Boolean(f.tags.brunnel === "bridge" || (f.tags.layer || 0) > 0);
      const sampIsTunnel = Boolean(
        (f.tags.brunnel === "tunnel" && !sampIsBridge) ||
        (f.tags.layer || 0) < 0 ||
        (!sampIsBridge && /\btunnel\b|隧道|地道/i.test(nm || nmZh))
      );
      if (f.type === 1) {
        for (const pt of f.geom) {
          const [lx, lz] = toLocalXZ(pt[0], pt[1]);
          pushSample(lx, lz, 0, 0, nm, nmZh, ref, cls, sampIsTunnel, sampIsBridge);
        }
      } else if (f.type === 2) {
        for (const line of f.geom) {
          for (let i = 0; i < line.length; i++) {
            const [lx, lz] = toLocalXZ(line[i][0], line[i][1]);
            let dx = 0, dz = 0;
            if (i + 1 < line.length) {
              const [nx, nz] = toLocalXZ(line[i + 1][0], line[i + 1][1]);
              const segD = Math.hypot(nx - lx, nz - lz);
              if (segD > 1e-3) {
                dx = (nx - lx) / segD;
                dz = (nz - lz) / segD;
              }
              pushSample(lx, lz, dx, dz, nm, nmZh, ref, cls, sampIsTunnel, sampIsBridge);
              if (segD > 18) {
                const steps = Math.min(16, Math.floor(segD / 16));
                for (let s = 1; s < steps; s++) {
                  const u = s / steps;
                  pushSample(lx + (nx - lx) * u, lz + (nz - lz) * u, dx, dz, nm, nmZh, ref, cls, sampIsTunnel, sampIsBridge);
                }
              }
            } else if (i > 0) {
              const [px, pz] = toLocalXZ(line[i - 1][0], line[i - 1][1]);
              const segD = Math.hypot(lx - px, lz - pz);
              if (segD > 1e-3) {
                dx = (lx - px) / segD;
                dz = (lz - pz) / segD;
              }
              pushSample(lx, lz, dx, dz, nm, nmZh, ref, cls, sampIsTunnel, sampIsBridge);
            }
          }
        }
      }
    }
  }

  // 2. Collect raw roads & railways from `transportation`
  const rawRoads = [];
  const railways = [];
  const groundNodeCounts = new Map();
  const bridgeNodeCounts = new Map();
  let roadIdSeq = (cx * 40 + cz) * 10000 + 1;

  for (const t of tiles) {
    for (const f of t.transportation || []) {
      if (f.type !== 2) continue;
      const rawCls = f.tags.class || "";
      const subCls = f.tags.subclass || "";

      if (rawCls === "rail" || rawCls === "transit") {
        const isBridge = f.tags.brunnel === "bridge" || (f.tags.layer || 0) > 0 ? 1 : 0;
        const isTunnel = f.tags.brunnel === "tunnel" || (f.tags.layer || 0) < 0 ? 1 : 0;
        if (isTunnel) continue;
        const layer = f.tags.layer !== undefined ? Number(f.tags.layer) : isBridge ? 1 : 0;
        const rY = isBridge ? Math.max(1, layer || 1) * 7.4 : 0.0;
        for (const line of f.geom) {
          let inBounds = false;
          const flatXYZ = [];
          for (let i = 0; i < line.length; i++) {
            const [lx, lz] = toLocalXZ(line[i][0], line[i][1]);
            if (lx >= -540 && lx <= 540 && lz >= -540 && lz <= 540) inBounds = true;
            flatXYZ.push(Math.round(lx * 10) / 10, rY, Math.round(lz * 10) / 10);
          }
          if (inBounds && flatXYZ.length >= 6) {
            const rtype = subCls === "subway" || rawCls === "transit" ? "subway" : "rail";
            railways.push([roadIdSeq++, rtype, f.tags.name || "", "#0092d8", isBridge, isTunnel, layer, flatXYZ]);
          }
        }
        continue;
      }

      const baseSpec = ROAD_CLASS_MAP[rawCls] || ROAD_CLASS_MAP[subCls] || (rawCls.endsWith("_construction") || subCls.endsWith("_construction") ? ROAD_CLASS_MAP.construction : null);
      if (!baseSpec) continue;

      const isRamp = Boolean(f.tags.ramp);
      let cls = isRamp ? baseSpec.linkCls : baseSpec.cls;
      if (rawCls === "path") {
        if (subCls === "pedestrian" || subCls === "platform") cls = "pedestrian";
        else if (subCls === "cycleway") cls = "cycleway";
        else cls = "footway";
      }
      // [terrain-roads] trail surface: OMT `surface` is paved/unpaved; tracks, bridleways & hiking paths default to dirt
      const surf = String(f.tags.surface || "");
      const isTrail = cls === "footway" || cls === "cycleway";
      const unpaved = isTrail && (surf ? surf === "unpaved" : rawCls === "track" || subCls === "bridleway" || subCls === "path") ? 1 : 0;
      const linkSpec = LINK_SPECS[cls];
      const lanes = Number(f.tags.lanes) || (linkSpec ? linkSpec.lanes : baseSpec.lanes);
      const widthM = linkSpec ? linkSpec.width : baseSpec.width;
      const oneway = f.tags.oneway !== undefined ? (f.tags.oneway ? 1 : 0) : linkSpec ? linkSpec.oneway : baseSpec.oneway;
      const onewayRev = Number(f.tags.oneway) === -1; // OSM oneway=-1: traffic flows against the way geometry
      const isBridge = f.tags.brunnel === "bridge" || (f.tags.layer || 0) > 0 ? 1 : 0;
      const rawWayName = f.tags["name:en"] || f.tags.name_en || f.tags.name || "";
      const rawWayNameZh = f.tags["name:zh-Hans"] || f.tags["name:zh"] || f.tags.name || "";
      const hasTunnelName = !isBridge && (f.tags.layer || 0) <= 0 && /\btunnel\b|隧道|地道/i.test(rawWayName || rawWayNameZh);
      // [release-6-integ] a "tunnel" with layer > 0 is a building passage on a bridge (Tower Bridge towers): keep it a
      // bridge deck, otherwise the deck graph loses the tower sections and the bascule span drops to the water (~6 m walls)
      const isTunnel = (f.tags.brunnel === "tunnel" && !((f.tags.layer || 0) > 0)) || (f.tags.layer || 0) < 0 || hasTunnelName ? 1 : 0;
      const layer = f.tags.layer !== undefined ? Number(f.tags.layer) : isBridge ? 1 : isTunnel ? -1 : 0;

      for (const rawLine of f.geom) {
        if (rawLine.length < 2) continue;
        const line = onewayRev ? rawLine.slice().reverse() : rawLine;
        let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
        const ptsXZ = new Array(line.length);
        for (let i = 0; i < line.length; i++) {
          const [lx, lz] = toLocalXZ(line[i][0], line[i][1]);
          ptsXZ[i] = [lx, lz];
          if (lx < minX) minX = lx;
          if (lx > maxX) maxX = lx;
          if (lz < minZ) minZ = lz;
          if (lz > maxZ) maxZ = lz;
        }
        // fix/bridge-continuity: ways just outside the chunk are kept as `road_context` so bridge approach ramps
        // that start in a neighbouring chunk are computed from the same ways in both chunks
        if (maxX < -1000 || minX > 1000 || maxZ < -1000 || minZ > 1000) continue;
        const isContext = maxX < -540 || minX > 540 || maxZ < -540 || minZ > 540;

        const startKey = `${Math.round(ptsXZ[0][0] / 2)},${Math.round(ptsXZ[0][1] / 2)}`;
        const endKey = `${Math.round(ptsXZ[ptsXZ.length - 1][0] / 2)},${Math.round(ptsXZ[ptsXZ.length - 1][1] / 2)}`;
        if (isBridge) {
          bridgeNodeCounts.set(startKey, (bridgeNodeCounts.get(startKey) || 0) + 1);
          bridgeNodeCounts.set(endKey, (bridgeNodeCounts.get(endKey) || 0) + 1);
        } else if (!isTunnel) {
          groundNodeCounts.set(startKey, (groundNodeCounts.get(startKey) || 0) + 1);
          groundNodeCounts.set(endKey, (groundNodeCounts.get(endKey) || 0) + 1);
        }

        rawRoads.push({
          id: roadIdSeq++,
          cls,
          rawCls,
          name: f.tags["name:en"] || f.tags.name_en || f.tags.name || "",
          nameZh: f.tags["name:zh-Hans"] || f.tags["name:zh"] || f.tags.name || "", // [road-names-zh]
          ref: f.tags.ref || "",
          lanes,
          widthM,
          oneway,
          isBridge,
          isTunnel,
          layer,
          ptsXZ,
          startKey,
          endKey,
          isContext,
          unpaved, // [terrain-roads]
        });
      }
    }
  }

  // 3. Match road names & compute 3D elevation profile with smooth cosine ramps at bridge abutments
  const roads = [];
  const roadContext = []; // fix/bridge-continuity
  const intersectionNodes = new Map();

  for (const r of rawRoads) {
    let { id, cls, rawCls, name, nameZh, ref, lanes, widthM, oneway, isBridge, isTunnel, layer, ptsXZ, startKey, endKey, isContext, unpaved } = r; // [fix/bridge-continuity] isContext, [terrain-roads] unpaved

    const isPedOrService = cls === "footway" || cls === "pedestrian" || cls === "steps" || cls === "cycleway" || cls === "service";
    if (!isPedOrService && (!name || !ref) && namedRoadSamples.length > 0) {
      const midIdx = Math.floor(ptsXZ.length * 0.5);
      const mid = ptsXZ[midIdx];
      const p0 = ptsXZ[0];
      const p1 = ptsXZ[ptsXZ.length - 1];
      const q1 = [p0[0] * 0.7 + mid[0] * 0.3, p0[1] * 0.7 + mid[1] * 0.3];
      const q2 = [p1[0] * 0.7 + mid[0] * 0.3, p1[1] * 0.7 + mid[1] * 0.3];
      const rLen = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]);
      const rdx = rLen > 1e-3 ? (p1[0] - p0[0]) / rLen : 0;
      const rdz = rLen > 1e-3 ? (p1[1] - p0[1]) / rLen : 0;
      let bestD2 = 26.0 * 26.0;
      for (let k = 0; k < namedRoadSamples.length; k++) {
        const ns = namedRoadSamples[k];
        if (Boolean(ns.isTunnel) !== Boolean(isTunnel)) continue;
        if (ns.cls && ns.cls !== rawCls) continue;
        if ((ns.dx !== 0 || ns.dz !== 0) && (rdx !== 0 || rdz !== 0)) {
          if (Math.abs(rdx * ns.dx + rdz * ns.dz) < 0.72) continue;
        }
        const dMid = (mid[0] - ns.lx) ** 2 + (mid[1] - ns.lz) ** 2;
        const dQ1 = (q1[0] - ns.lx) ** 2 + (q1[1] - ns.lz) ** 2;
        const dQ2 = (q2[0] - ns.lx) ** 2 + (q2[1] - ns.lz) ** 2;
        const d2 = Math.min(dMid, dQ1, dQ2);
        if (d2 < bestD2) {
          bestD2 = d2;
          if (!name && ns.name) { name = ns.name; nameZh = ns.nameZh; }
          if (!ref && ns.ref) ref = ns.ref;
        }
      }
    }

    if (isBridge && ptsXZ.length >= 2) {
      const dense = [ptsXZ[0]];
      for (let i = 1; i < ptsXZ.length; i++) {
        const [x0, z0] = ptsXZ[i - 1];
        const [x1, z1] = ptsXZ[i];
        const segD = Math.hypot(x1 - x0, z1 - z0);
        const steps = Math.max(1, Math.min(32, Math.ceil(segD / 4.0)));
        for (let s = 1; s <= steps; s++) {
          const u = s / steps;
          dense.push([x0 + (x1 - x0) * u, z0 + (z1 - z0) * u]);
        }
      }
      ptsXZ = dense;
    }

    const nPts = ptsXZ.length;
    const cumDist = new Float32Array(nPts);
    let totalLen = 0;
    for (let i = 1; i < nPts; i++) {
      totalLen += Math.hypot(ptsXZ[i][0] - ptsXZ[i - 1][0], ptsXZ[i][1] - ptsXZ[i - 1][1]);
      cumDist[i] = totalLen;
    }

    const targetElev = isBridge ? Math.max(1, layer || 1) * 7.4 : isTunnel ? -6.8 : 0.0;

    const flatXYZ = [];
    for (let i = 0; i < nPts; i++) {
      const [lx, lz] = ptsXZ[i];
      const y = targetElev;
      flatXYZ.push(Math.round(lx * 10) / 10, Math.round(y * 100) / 100, Math.round(lz * 10) / 10);
    }

    if (isContext) {
      roadContext.push([id, cls, name, ref, lanes, widthM, oneway, isBridge, isTunnel, layer, flatXYZ, unpaved ? 1 : 0, nameZh && nameZh !== name ? nameZh : ""]);
      continue;
    }

    // Track major intersections for traffic lights & highway gantries
    if (!isTunnel && cls !== "footway" && cls !== "service") {
      for (const ep of [ptsXZ[0], ptsXZ[nPts - 1]]) {
        if (ep[0] >= -480 && ep[0] <= 480 && ep[1] >= -480 && ep[1] <= 480) {
          const nk = `${Math.round(ep[0] / 8)},${Math.round(ep[1] / 8)}`;
          let info = intersectionNodes.get(nk);
          if (!info) {
            info = { lx: ep[0], lz: ep[1], y: isBridge ? targetElev : 0, deg: 0, isMotorway: false, isLink: false };
            intersectionNodes.set(nk, info);
          }
          info.deg++;
          if (cls === "motorway" || cls === "trunk") info.isMotorway = true;
          if (cls.endsWith("_link")) info.isLink = true;
        }
      }
    }

    const roadTuple = [id, cls, name, ref, lanes, widthM, oneway, isBridge, isTunnel, layer, flatXYZ, unpaved ? 1 : 0, nameZh && nameZh !== name ? nameZh : ""]; // [11] unpaved [terrain-roads], [12] native/zh name when != name [road-names-zh]
    roads.push(roadTuple);
  }

  // 3b. Extract POI points & `housenumber` street address points for building name/role binding
  const pointInFlatRingXZ = (px, pz, flat) => {
    let inside = false;
    for (let i = 0, j = flat.length - 2; i < flat.length; j = i, i += 2) {
      const xi = flat[i], zi = flat[i + 1];
      const xj = flat[j], zj = flat[j + 1];
      if ((zi > pz) !== (zj > pz) && px < ((xj - xi) * (pz - zi)) / (zj - zi + 1e-12) + xi) {
        inside = !inside;
      }
    }
    return inside;
  };
  const pointToFlatRingDistXZ = (px, pz, flat) => {
    let minD2 = Infinity;
    for (let i = 0, j = flat.length - 2; i < flat.length; j = i, i += 2) {
      const x1 = flat[j], z1 = flat[j + 1];
      const x2 = flat[i], z2 = flat[i + 1];
      const dx = x2 - x1, dz = z2 - z1;
      const len2 = dx * dx + dz * dz;
      const t = len2 > 1e-6 ? Math.max(0, Math.min(1, ((px - x1) * dx + (pz - z1) * dz) / len2)) : 0;
      const cxp = x1 + dx * t, czp = z1 + dz * t;
      const d2 = (px - cxp) * (px - cxp) + (pz - czp) * (pz - czp);
      if (d2 < minD2) minD2 = d2;
    }
    return Math.sqrt(minD2);
  };
  const classifyPoiRole = (cls, subCls, rank) => {
    const c = String(cls || "").toLowerCase();
    const s = String(subCls || "").toLowerCase();
    const rPenalty = Math.min(20, Math.max(0, Number(rank) || 10));
    // A clinic or doctor's practice is a tenant, not a hospital building (and must not outrank the real institutions)
    // (the tiles' "hospital" class also carries clinics, opticians and nursing homes: only the hospital subclass counts)
    if (s === "clinic" || s === "doctors" || (c === "hospital" && s && s !== "hospital")) return { btype: "commercial", priority: 60 - rPenalty };
    if (c === "hospital" || s === "hospital") return { btype: "hospital", priority: 100 - rPenalty };
    if (c === "university" || s === "university") return { btype: "university", priority: 98 - rPenalty };
    if (c === "college" || s === "college") return { btype: "college", priority: 96 - rPenalty };
    if (c === "school" || s === "school" || s === "kindergarten") return { btype: s === "kindergarten" ? "kindergarten" : "school", priority: 94 - rPenalty };
    if (c === "town_hall" || s === "town_hall" || s === "courthouse" || s === "embassy" || s === "government" || s === "community_centre") return { btype: "government", priority: 96 - rPenalty };
    // (the tiles' "library" class also carries book shops: only the library subclass is a civic building)
    if (c === "library" && s && s !== "library") return { btype: "retail", priority: 58 - rPenalty };
    if (c === "museum" || s === "museum" || s === "art_gallery") return { btype: "museum", priority: 92 - rPenalty };
    if (c === "library" || s === "library" || s === "theatre" || s === "arts_centre") return { btype: "civic", priority: 92 - rPenalty };
    if (c === "police" || c === "fire_station" || c === "post" || s === "police" || s === "fire_station" || s === "post_office") return { btype: "public", priority: 90 - rPenalty };
    if (c === "place_of_worship" || s === "place_of_worship" || s === "church" || s === "cathedral" || s === "temple" || s === "mosque" || s === "shrine") {
      // (the tiles give a place of worship's religion as its subclass, so a Buddhist temple or Shinto shrine is not a "church")
      const bt = s === "temple" || s === "shrine" || s === "buddhist" || s === "shinto" || s === "taoist" || s === "hindu" ? "temple"
        : s === "mosque" || s === "muslim" ? "mosque" : s === "cathedral" ? "cathedral" : "church";
      return { btype: bt, priority: 92 - rPenalty };
    }
    if (c === "stadium" || s === "stadium" || s === "sports_centre" || s === "arena" || c === "Ice_rink" || c === "swimming_pool") {
      return { btype: c === "stadium" || s === "stadium" ? "stadium" : "sports_centre", priority: 92 - rPenalty };
    }
    if (s === "ferry_terminal" || c === "ferry_terminal") return { btype: "ferry_terminal", priority: 90 - rPenalty };
    if (c === "railway" || s === "station" || s === "subway" || s === "bus_station") return { btype: "train_station", priority: 90 - rPenalty };
    if (c === "hangar" || s === "hangar") return { btype: "airport_hangar", priority: 93 - rPenalty };
    if (c === "aeroway" || c === "aerodrome" || s === "terminal" || s === "aerodrome" || s === "airport_terminal") return { btype: "airport_terminal", priority: 95 - rPenalty };
    if (c === "lodging" || s === "hotel" || s === "motel" || s === "hostel" || s === "guest_house") return { btype: "hotel", priority: 88 - rPenalty };
    if (c === "attraction" || c === "castle" || c === "monument" || c === "memorial" || c === "historic") return { btype: "civic", priority: 86 - rPenalty };
    if (c === "office" || s === "office" || s === "company" || s === "financial" || c === "bank" || s === "bank") return { btype: "office", priority: 78 - rPenalty };
    if (c === "mall" || s === "mall" || c === "department_store" || s === "department_store") return { btype: "mall", priority: 78 - rPenalty };
    if (s === "supermarket" || c === "supermarket" || s === "marketplace") {
      return { btype: s === "supermarket" || c === "supermarket" ? "supermarket" : "commercial", priority: 76 - rPenalty };
    }
    if (c === "parking" || s === "parking") return { btype: "parking", priority: 72 - rPenalty };
    if (c === "industrial" || s === "industrial" || s === "warehouse") return { btype: "industrial", priority: 70 - rPenalty };
    if (c === "shop" || c === "grocery" || c === "clothing_store" || c === "restaurant" || c === "cafe" || c === "fast_food" || c === "bar" || c === "pharmacy" || c === "bakery" || c === "commercial" || c === "retail") {
      return { btype: "retail", priority: 58 - rPenalty };
    }
    // Street furniture and open-air points say nothing about the building next to them (their name can still label it)
    if (/^(bus|park|playground|information|drinking_water|toilets|recycling|garden|dog_park|cemetery|picnic_site|campsite|bicycle_parking|bicycle_rental|bench|atm|telephone|post_box|fountain|viewpoint|artwork|pitch)$/.test(c)) {
      return { btype: "", priority: 50 - rPenalty };
    }
    return { btype: "commercial", priority: 50 - rPenalty };
  };

  const chunkPois = [];
  for (const t of tiles) {
    for (const f of t.poi || []) {
      if (f.type !== 1) continue;
      const cls = f.tags.class || "";
      const subCls = f.tags.subclass || "";
      const nm = String(f.tags["name:en"] || f.tags.name_en || f.tags.name || "").trim();
      if (!nm && !cls && !subCls) continue;
      const role = classifyPoiRole(cls, subCls, f.tags.rank);
      for (const pt of f.geom) {
        const [lx, lz] = toLocalXZ(pt[0], pt[1]);
        if (lx < -520 || lx > 520 || lz < -520 || lz > 520) continue;
        chunkPois.push({ lx, lz, name: nm, btype: role.btype, priority: role.priority });
      }
    }
  }

  // Collect road name sample points in chunk-local XZ for pairing `housenumber` points with their street name
  const localStreetPts = [];
  for (const r of roads) {
    const [, rCls, rName, , , , , , , , flatXYZ] = r;
    if (!rName || rCls === "footway" || rCls === "steps" || rCls === "cycleway") continue;
    for (let i = 0; i < flatXYZ.length; i += 6) {
      localStreetPts.push({ lx: flatXYZ[i], lz: flatXYZ[i + 2], name: rName });
    }
  }
  const chunkHousenumbers = [];
  const seenHnKeys = new Set();
  for (const t of tiles) {
    for (const f of t.housenumber || []) {
      if (f.type !== 1) continue;
      const rawHn = String(f.tags.housenumber || "").trim();
      if (!rawHn || rawHn.length > 16) continue;
      for (const pt of f.geom) {
        const [lx, lz] = toLocalXZ(pt[0], pt[1]);
        if (lx < -515 || lx > 515 || lz < -515 || lz > 515) continue;
        const hk = `${Math.round(lx / 3)},${Math.round(lz / 3)},${rawHn}`;
        if (seenHnKeys.has(hk)) continue;
        seenHnKeys.add(hk);
        chunkHousenumbers.push({ lx, lz, num: rawHn });
      }
    }
  }

  // 3b. Collect aeroway aprons, gates, aerodrome zones, and aerodrome_label points for airport building tagging
  const aeroAprons = [];
  const aeroGates = [];
  const aeroZones = [];
  const aeroLabels = [];
  for (const t of tiles) {
    for (const f of t.aerodrome_label || []) {
      if (f.type !== 1) continue;
      for (const pt of f.geom || []) {
        const [lx, lz] = toLocalXZ(pt[0], pt[1]);
        if (lx >= -900 && lx <= 900 && lz >= -900 && lz <= 900) {
          aeroLabels.push({ lx, lz });
        }
      }
    }
    for (const f of t.aeroway || []) {
      const cls = String(f.tags.class || "").toLowerCase();
      if (cls === "gate" && (f.type === 1 || f.type === 3)) {
        const gPts = f.type === 1 ? f.geom : (f.geom[0] && f.geom[0].outer ? [f.geom[0].outer[0]] : []);
        for (const pt of gPts) {
          const [lx, lz] = toLocalXZ(pt[0], pt[1]);
          if (lx >= -600 && lx <= 600 && lz >= -600 && lz <= 600) {
            aeroGates.push({ lx, lz });
          }
        }
      } else if ((cls === "apron" || cls === "aerodrome") && f.type === 3) {
        for (const poly of f.geom || []) {
          const outer = poly.outer;
          if (!outer || outer.length < 3) continue;
          let aMinX = Infinity, aMaxX = -Infinity, aMinZ = Infinity, aMaxZ = -Infinity;
          const flat = [];
          for (let i = 0; i < outer.length; i++) {
            const [lx, lz] = toLocalXZ(outer[i][0], outer[i][1]);
            flat.push(lx, lz);
            if (lx < aMinX) aMinX = lx;
            if (lx > aMaxX) aMaxX = lx;
            if (lz < aMinZ) aMinZ = lz;
            if (lz > aMaxZ) aMaxZ = lz;
          }
          if (aMaxX < -650 || aMinX > 650 || aMaxZ < -650 || aMinZ > 650) continue;
          const targetArr = cls === "apron" ? aeroAprons : aeroZones;
          targetArr.push({ minX: aMinX, maxX: aMaxX, minZ: aMinZ, maxZ: aMaxZ, flat });
        }
      }
    }
  }
  const flatRingAreaXZ = (flat) => {
    let a2 = 0.0;
    for (let i = 0; i < flat.length; i += 2) {
      const x1 = flat[i], z1 = flat[i + 1];
      const x2 = flat[(i + 2) % flat.length], z2 = flat[(i + 3) % flat.length];
      a2 += x1 * z2 - x2 * z1;
    }
    return Math.abs(a2) * 0.5;
  };
  const distBuildingToPoly = (bFlat, bMinX, bMaxX, bMinZ, bMaxZ, bCx, bCz, pObj, maxDist) => {
    if (bMaxX < pObj.minX - maxDist || bMinX > pObj.maxX + maxDist || bMaxZ < pObj.minZ - maxDist || bMinZ > pObj.maxZ + maxDist) {
      return Infinity;
    }
    if (pointInFlatRingXZ(bCx, bCz, pObj.flat)) return 0.0;
    let minD = pointToFlatRingDistXZ(bCx, bCz, pObj.flat);
    if (minD <= maxDist) return minD;
    for (let i = 0; i < bFlat.length; i += 2) {
      const vx = bFlat[i], vz = bFlat[i + 1];
      if (pointInFlatRingXZ(vx, vz, pObj.flat)) return 0.0;
      const d = pointToFlatRingDistXZ(vx, vz, pObj.flat);
      if (d < minD) {
        minD = d;
        if (minD <= maxDist) return minD;
      }
    }
    for (let i = 0; i < pObj.flat.length; i += 2) {
      const vx = pObj.flat[i], vz = pObj.flat[i + 1];
      if (vx < bMinX - maxDist || vx > bMaxX + maxDist || vz < bMinZ - maxDist || vz > bMaxZ + maxDist) continue;
      if (pointInFlatRingXZ(vx, vz, bFlat)) return 0.0;
      const d = pointToFlatRingDistXZ(vx, vz, bFlat);
      if (d < minD) {
        minD = d;
        if (minD <= maxDist) return minD;
      }
    }
    return minD;
  };
  const AIRPORT_TERM_NAME_RE = /\b(terminal|concourse|airport|aeroport|flughafen)\b|航站楼|机场|空港/i;
  const AIRPORT_HANGAR_NAME_RE = /\b(hangar)\b|机库/i;
  const AIRPORT_EXCLUDE_RE = /\b(hotel|inn|suites|motel|parking|garage|marriott|hilton|hyatt|sheraton|holiday inn|car rental|rental car|fire\s+station|firehouse|police)\b/i;
  const TRAIN_STATION_NAME_RE = /\b(station|central station|grand central|penn station|union station|gare|bahnhof|shinjuku|tokyo station)\b|火车站|高铁站|火车南站|火车东站|火车北站|站房/i;
  const TRAIN_STATION_EXCLUDE_RE = /\b(fire|police|power|gas|petrol|fuel|service|substation|pumping|radio|tv|television|broadcast|weather|ranger|coast guard|lifeguard|ambulance|charging)\s+station\b|消防站|派出所|变电站|加油站|充电站|广播站|气象站/i;
  const GENERIC_SPECIAL_SRC_BTYPES = new Set(["yes", "commercial", "industrial", "transportation", "public"]);

  // 4. Extract 3D Buildings from `building` layer
  const buildings = [];
  const extractedBldgBounds = [];
  const seenBldgKeys = new Set();
  let bldgIdSeq = (cx * 40 + cz) * 50000 + 1;

  for (const t of tiles) {
    for (const f of t.building || []) {
      if (f.type !== 3) continue;
      if (f.tags.hide_3d === true || f.tags.hide_3d === 1) continue;

      for (const poly of f.geom) {
        const outer = poly.outer;
        if (!outer || outer.length < 3) continue;

        let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
        const flatOuter = [];
        for (let i = 0; i < outer.length; i++) {
          const [lx, lz] = toLocalXZ(outer[i][0], outer[i][1]);
          flatOuter.push(Math.round(lx * 10) / 10, Math.round(lz * 10) / 10);
          if (lx < minX) minX = lx;
          if (lx > maxX) maxX = lx;
          if (lz < minZ) minZ = lz;
          if (lz > maxZ) maxZ = lz;
        }

        const bcx = (minX + maxX) * 0.5;
        const bcz = (minZ + maxZ) * 0.5;
        if (bcx < -500.0 || bcx >= 500.0 || bcz < -500.0 || bcz >= 500.0) continue;

        const dedupKey = `${Math.round((ox + bcx) * 0.5)},${Math.round((oz + bcz) * 0.5)},${Math.round(f.tags.render_min_height || 0)}`;
        if (seenBldgKeys.has(dedupKey)) continue;
        seenBldgKeys.add(dedupKey);

        const flatHoles = [];
        for (const hRing of poly.holes || []) {
          if (hRing.length < 3) continue;
          const fh = [];
          for (let i = 0; i < hRing.length; i++) {
            const [lx, lz] = toLocalXZ(hRing[i][0], hRing[i][1]);
            fh.push(Math.round(lx * 10) / 10, Math.round(lz * 10) / 10);
          }
          flatHoles.push(fh);
        }

        const spanW = maxX - minX;
        const spanD = maxZ - minZ;
        const approxArea = spanW * spanD;
        const bSeed = (((Math.round(ox + bcx) * 73856093) ^ (Math.round(oz + bcz) * 19349663) ^ ((f.id || bldgIdSeq) * 2654435761)) >>> 0);

        let rawH = Number(f.tags.render_height) || 0;
        const rawMinH = Math.max(0, Number(f.tags.render_min_height) || 0);
        if (rawH <= 2.5) {
          if (approxArea > 1800) rawH = 28 + (bSeed % 36);
          else if (approxArea > 600) rawH = 16 + (bSeed % 22);
          else rawH = 9 + (bSeed % 12);
        }
        if (rawH <= rawMinH + 2.0) rawH = rawMinH + 6.0;

        const levels = Math.max(1, Math.round(rawH / 3.4));
        const isPart = rawMinH > 0 ? 1 : 0;

        let styleKey;
        if (isBeijing && rawH <= 8.5 && Math.hypot(ox + bcx, oz + bcz) < 4200 && (bSeed % 10) < 5) {
          styleKey = "S23_shichahai_siheyuan";
        } else if (rawH >= 42.0) {
          styleKey = HIGH_RISE_STYLES[bSeed % HIGH_RISE_STYLES.length];
        } else if (rawH <= 20.0) {
          styleKey = MID_LOW_STYLES_GLOBAL[bSeed % MID_LOW_STYLES_GLOBAL.length];
        } else {
          styleKey = STYLE_24_KEYS[bSeed % 22];
        }

        if (approxArea < 16.0 && rawH < 12.0) continue;
        let bName = f.tags["name:en"] || f.tags.name_en || f.tags.name || "";
        let btype = f.tags.class || f.tags.building || "yes";
        const rawSrcBtype = String(btype || "yes").toLowerCase();
        let hasMatchedPoi = false;

        // Spatially bind POI points and `housenumber` addresses inside or within 14m of building footprint
        if (!bName || btype === "yes") {
          let bestPoi = null;
          let bestPoiScore = -Infinity;
          let bestNamedPoi = null;
          let bestNamedPoiScore = -Infinity;
          for (let pIdx = 0; pIdx < chunkPois.length; pIdx++) {
            const p = chunkPois[pIdx];
            if (p.lx < minX - 14.0 || p.lx > maxX + 14.0 || p.lz < minZ - 14.0 || p.lz > maxZ + 14.0) continue;
            const inside = pointInFlatRingXZ(p.lx, p.lz, flatOuter);
            const dist = inside ? 0.0 : pointToFlatRingDistXZ(p.lx, p.lz, flatOuter);
            if (!inside && dist > 14.0) continue;
            const sc = p.priority * 10.0 - (inside ? 0.0 : dist * 5.5);
            // An institution (priority >= 86: hospital, school, town hall, museum, police, church, stadium, station, hotel)
            // types only the building its point stands in. Within 14 m it used to out-score every shop, so one shrine,
            // clinic or police box turned the whole row around it into churches, hospitals and civic halls.
            // A shop or office point (lower priority) usually sits on its facade line, so it may be up to 5 m outside;
            // at 14 m every house beside a cafe or a bus stop became a commercial block with a flat roof.
            if (p.btype && sc > bestPoiScore && (inside || (p.priority < 66 && dist <= 5.0))) {
              bestPoiScore = sc;
              bestPoi = p;
            }
            if (p.name && sc > bestNamedPoiScore) {
              bestNamedPoiScore = sc;
              bestNamedPoi = p;
            }
          }
          if (bestPoi || bestNamedPoi) hasMatchedPoi = true;
          if (bestPoi && btype === "yes" && bestPoi.btype) {
            btype = bestPoi.btype === "retail" && rawH > 36.0 ? "commercial" : bestPoi.btype;
          }
          if (!bName && bestNamedPoi && (bestNamedPoi.priority >= 68 || rawH <= 28.0)) {
            bName = bestNamedPoi.name;
          }
          if (!bName && chunkHousenumbers.length > 0) {
            let bestHn = null;
            let bestHnDist = 14.01;
            for (let hIdx = 0; hIdx < chunkHousenumbers.length; hIdx++) {
              const hn = chunkHousenumbers[hIdx];
              if (hn.lx < minX - 14.0 || hn.lx > maxX + 14.0 || hn.lz < minZ - 14.0 || hn.lz > maxZ + 14.0) continue;
              const inside = pointInFlatRingXZ(hn.lx, hn.lz, flatOuter);
              const dist = inside ? 0.0 : pointToFlatRingDistXZ(hn.lx, hn.lz, flatOuter);
              if (dist < bestHnDist) {
                bestHnDist = dist;
                bestHn = hn;
                if (inside) break;
              }
            }
            if (bestHn) {
              let nearStreet = "";
              let bestRoadD2 = 135.0 * 135.0;
              for (let sIdx = 0; sIdx < localStreetPts.length; sIdx++) {
                const sp = localStreetPts[sIdx];
                const d2 = (bestHn.lx - sp.lx) * (bestHn.lx - sp.lx) + (bestHn.lz - sp.lz) * (bestHn.lz - sp.lz);
                if (d2 < bestRoadD2) {
                  bestRoadD2 = d2;
                  nearStreet = sp.name;
                }
              }
              if (nearStreet) {
                bName = /[\u4e00-\u9fa5]/.test(nearStreet)
                  ? `${nearStreet}${bestHn.num}号`
                  : `${bestHn.num} ${nearStreet}`;
              } else {
                bName = `No. ${bestHn.num}`;
              }
            }
          }
          if (!bName && bestNamedPoi) {
            bName = bestNamedPoi.name;
          }
        }

        const polyArea = flatRingAreaXZ(flatOuter);
        if (btype === "terminal") btype = "airport_terminal";
        else if (btype === "hangar") btype = "airport_hangar";
        else if (btype === "art_gallery") btype = "museum";
        else if (btype === "department_store") btype = "mall";

        const isGenericBtype = GENERIC_SPECIAL_SRC_BTYPES.has(btype);
        const canReclaimAirportFromPoi = GENERIC_SPECIAL_SRC_BTYPES.has(rawSrcBtype) &&
          (btype === "train_station" || btype === "museum" || btype === "mall" || btype === "retail" || btype === "office");
        if (isGenericBtype || canReclaimAirportFromPoi) {
          let nearGate = false;
          let gateWithin90 = false;
          if (aeroGates.length > 0) {
            for (let gIdx = 0; gIdx < aeroGates.length; gIdx++) {
              const g = aeroGates[gIdx];
              if (g.lx < minX - 90.0 || g.lx > maxX + 90.0 || g.lz < minZ - 90.0 || g.lz > maxZ + 90.0) continue;
              const inside = pointInFlatRingXZ(g.lx, g.lz, flatOuter);
              const gd = inside ? 0.0 : pointToFlatRingDistXZ(g.lx, g.lz, flatOuter);
              if (gd <= 45.0) { nearGate = true; gateWithin90 = true; break; }
              if (gd <= 90.0) gateWithin90 = true;
            }
          }
          let apronDist = Infinity;
          if (isGenericBtype) {
            for (let aIdx = 0; aIdx < aeroAprons.length; aIdx++) {
              const d = distBuildingToPoly(flatOuter, minX, maxX, minZ, maxZ, bcx, bcz, aeroAprons[aIdx], 65.0);
              if (d < apronDist) {
                apronDist = d;
                if (apronDist <= 0.1) break;
              }
            }
          }
          let inAeroZone = false;
          if (isGenericBtype) {
            for (let zIdx = 0; zIdx < aeroZones.length; zIdx++) {
              const z = aeroZones[zIdx];
              if (bcx >= z.minX && bcx <= z.maxX && bcz >= z.minZ && bcz <= z.maxZ && pointInFlatRingXZ(bcx, bcz, z.flat)) {
                inAeroZone = true;
                break;
              }
            }
            if (!inAeroZone && aeroLabels.length > 0 && (btype === "transportation" || btype === "public")) {
              for (let lIdx = 0; lIdx < aeroLabels.length; lIdx++) {
                const al = aeroLabels[lIdx];
                if (Math.hypot(bcx - al.lx, bcz - al.lz) <= 280.0) { inAeroZone = true; break; }
              }
            }
          }

          if (bName && AIRPORT_HANGAR_NAME_RE.test(bName)) {
            btype = "airport_hangar";
          } else if (
            (bName && AIRPORT_TERM_NAME_RE.test(bName) && !AIRPORT_EXCLUDE_RE.test(bName)) ||
            (nearGate && !AIRPORT_EXCLUDE_RE.test(bName || ""))
          ) {
            btype = "airport_terminal";
          } else if (
            isGenericBtype &&
            apronDist <= 65.0 &&
            !gateWithin90 &&
            btype !== "transportation" &&
            btype !== "public" &&
            (btype === "industrial" || (apronDist <= 38.0 && polyArea >= 450 && polyArea <= 6500 && rawH <= 22.0))
          ) {
            btype = "airport_hangar";
          } else if (isGenericBtype && polyArea >= 800 && (apronDist <= 65.0 || inAeroZone) && !AIRPORT_EXCLUDE_RE.test(bName || "")) {
            btype = "airport_terminal";
          }
        }

        if (
          btype !== "airport_terminal" &&
          btype !== "airport_hangar" &&
          btype !== "ferry_terminal" &&
          btype !== "hospital" &&
          btype !== "museum" &&
          btype !== "fire_station" &&
          btype !== "police" &&
          bName &&
          polyArea >= 400 &&
          TRAIN_STATION_NAME_RE.test(bName) &&
          !TRAIN_STATION_EXCLUDE_RE.test(bName)
        ) {
          btype = "train_station";
        }

        extractedBldgBounds.push({ minX, maxX, minZ, maxZ, cx: bcx, cz: bcz, flat: flatOuter });
        const bId = f.id || bldgIdSeq++;
        buildings.push({
          score: rawH * Math.sqrt(Math.max(16.0, approxArea)) + (bName ? 500 : 0) + (hasMatchedPoi ? 2500 : 0),
          tuple: [
            bId,
            bName,
            btype,
            isPart,
            Math.round(rawH * 10) / 10,
            Math.round(rawMinH * 10) / 10,
            levels,
            styleKey,
            "flat",
            f.tags.colour || null,
            null,
            flatOuter,
            flatHoles,
          ],
        });
      }
    }
  }

  // 4b. Fallback: emit un-extruded aeroway=terminal / aeroway=hangar polygons when no t.building centroid overlaps them
  for (const t of tiles) {
    for (const f of t.aeroway || []) {
      if (f.type !== 3) continue;
      const cls = String(f.tags.class || "").toLowerCase();
      if (cls !== "terminal" && cls !== "hangar") continue;
      for (const poly of f.geom || []) {
        const outer = poly.outer;
        if (!outer || outer.length < 3) continue;
        let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
        const flatOuter = [];
        for (let i = 0; i < outer.length; i++) {
          const [lx, lz] = toLocalXZ(outer[i][0], outer[i][1]);
          flatOuter.push(Math.round(lx * 10) / 10, Math.round(lz * 10) / 10);
          if (lx < minX) minX = lx;
          if (lx > maxX) maxX = lx;
          if (lz < minZ) minZ = lz;
          if (lz > maxZ) maxZ = lz;
        }
        const bcx = (minX + maxX) * 0.5;
        const bcz = (minZ + maxZ) * 0.5;
        if (bcx < -500.0 || bcx >= 500.0 || bcz < -500.0 || bcz >= 500.0) continue;
        const dedupKey = `${Math.round((ox + bcx) * 0.5)},${Math.round((oz + bcz) * 0.5)},0`;
        if (seenBldgKeys.has(dedupKey)) continue;
        let overlaps = false;
        for (let bIdx = 0; bIdx < extractedBldgBounds.length; bIdx++) {
          const eb = extractedBldgBounds[bIdx];
          if (
            (bcx >= eb.minX - 6.0 && bcx <= eb.maxX + 6.0 && bcz >= eb.minZ - 6.0 && bcz <= eb.maxZ + 6.0 &&
              (pointInFlatRingXZ(bcx, bcz, eb.flat) || pointToFlatRingDistXZ(bcx, bcz, eb.flat) <= 6.0)) ||
            (eb.cx >= minX && eb.cx <= maxX && eb.cz >= minZ && eb.cz <= maxZ && pointInFlatRingXZ(eb.cx, eb.cz, flatOuter))
          ) {
            overlaps = true;
            break;
          }
        }
        if (overlaps) continue;
        seenBldgKeys.add(dedupKey);
        const flatHoles = [];
        for (const hRing of poly.holes || []) {
          if (hRing.length < 3) continue;
          const fh = [];
          for (let i = 0; i < hRing.length; i++) {
            const [lx, lz] = toLocalXZ(hRing[i][0], hRing[i][1]);
            fh.push(Math.round(lx * 10) / 10, Math.round(lz * 10) / 10);
          }
          flatHoles.push(fh);
        }
        const spanW = maxX - minX, spanD = maxZ - minZ;
        const approxArea = spanW * spanD;
        if (approxArea < 60.0) continue;
        const rawH = Number(f.tags.render_height) > 3 ? Number(f.tags.render_height) : (cls === "terminal" ? 16.0 : 13.0);
        const bName = f.tags["name:en"] || f.tags.name_en || f.tags.name || "";
        const btype = cls === "terminal" ? "airport_terminal" : "airport_hangar";
        const bId = f.id || bldgIdSeq++;
        buildings.push({
          score: rawH * Math.sqrt(Math.max(16.0, approxArea)) + 3000,
          tuple: [
            bId,
            bName,
            btype,
            0,
            Math.round(rawH * 10) / 10,
            0,
            cls === "terminal" ? 4 : 3,
            STYLE_24_KEYS[0],
            "flat",
            f.tags.colour || null,
            null,
            flatOuter,
            flatHoles,
          ],
        });
      }
    }
  }
  // [ground] Dense districts (Shibuya, SF, Copacabana) map 1-2.5k footprints per km^2: the 420 highest-scoring get the
  // detailed facade build, the rest come back flagged (tuple[13] = 1) as plain infill blocks (features/infill_buildings.js)
  // instead of being dropped, which left whole blocks empty.
  buildings.sort((a, b) => b.score - a.score);
  if (buildings.length > 420) {
    if (buildings.length > 420 + INFILL_MAX) buildings.length = 420 + INFILL_MAX;
    for (let i = 420; i < buildings.length; i++) buildings[i].tuple[13] = 1;
  }
  // Always process non-part footprints (isPart === 0) before building parts (isPart === 1), and highest-scoring / tallest first
  // so primary towers are never suppressed by low podiums and elevated parts can verify their supporting base.
  buildings.sort((a, b) => ((a.tuple[13] || 0) - (b.tuple[13] || 0)) || (a.tuple[3] - b.tuple[3]) || (b.score - a.score));
  for (let i = 0; i < buildings.length; i++) {
    buildings[i] = buildings[i].tuple;
  }

  // 5. Extract `water_polys`, cross-tile `island_holes`, and `water_lines`
  const water_polys = [];
  const water_lines = [];
  const island_holes = [];
  const seenWaterKeys = new Set();
  const seenHoleKeys = new Set();
  let waterIdSeq = (cx * 40 + cz) * 5000 + 1;

  // First pass: collect all island holes across all overlapping tiles so an adjacent tile un-holed water polygon never drowns an island
  for (const t of tiles) {
    for (const f of t.water || []) {
      if (f.type !== 3) continue;
      for (const poly of f.geom) {
        for (const hRing of poly.holes || []) {
          const rawH = [];
          for (let i = 0; i < hRing.length; i++) {
            const [lx, lz] = toLocalXZ(hRing[i][0], hRing[i][1]);
            rawH.push(lx, lz);
          }
          const ch = clipRingToBoxXZ(rawH, -504.0, 504.0);
          if (ch.length >= 6) {
            let hsx = 0, hsz = 0;
            for (let i = 0; i < ch.length; i += 2) { hsx += ch[i]; hsz += ch[i + 1]; }
            const hn = ch.length / 2;
            const hKey = `${Math.round(hsx / hn / 6)},${Math.round(hsz / hn / 6)},${hn}`;
            if (!seenHoleKeys.has(hKey)) {
              seenHoleKeys.add(hKey);
              island_holes.push(ch);
            }
          }
        }
      }
    }
  }

  for (const t of tiles) {
    for (const f of t.water || []) {
      if (f.type !== 3) continue;
      for (const poly of f.geom) {
        const rawOuter = [];
        for (let i = 0; i < poly.outer.length; i++) {
          const [lx, lz] = toLocalXZ(poly.outer[i][0], poly.outer[i][1]);
          rawOuter.push(lx, lz);
        }
        const clippedOuter = clipRingToBoxXZ(rawOuter, -502.0, 502.0);
        if (clippedOuter.length < 6) continue;

        let sx = 0, sz = 0;
        for (let i = 0; i < clippedOuter.length; i += 2) {
          sx += clippedOuter[i];
          sz += clippedOuter[i + 1];
        }
        const n = clippedOuter.length / 2;
        const wKey = `${Math.round(sx / n / 8)},${Math.round(sz / n / 8)},${ n }`;
        if (seenWaterKeys.has(wKey)) continue;
        seenWaterKeys.add(wKey);

        const clippedHoles = [];
        for (const hRing of poly.holes || []) {
          const rawH = [];
          for (let i = 0; i < hRing.length; i++) {
            const [lx, lz] = toLocalXZ(hRing[i][0], hRing[i][1]);
            rawH.push(lx, lz);
          }
          const ch = clipRingToBoxXZ(rawH, -502.0, 502.0);
          if (ch.length >= 6) clippedHoles.push(ch);
        }

        water_polys.push([waterIdSeq++, f.tags.name || "", clippedOuter, clippedHoles]);
      }
    }

    for (const f of t.waterway || []) {
      if (f.type !== 2) continue;
      if (f.tags.brunnel === "tunnel" || Number(f.tags.layer) < 0) continue;
      const wCls = f.tags.class || "river";
      const widthM = waterwayWidth(wCls, f.tags); // [terrain-roads] per-class widths
      for (const line of f.geom) {
        const flatXZ = [];
        let inChunk = false;
        for (let i = 0; i < line.length; i++) {
          const [lx, lz] = toLocalXZ(line[i][0], line[i][1]);
          if (lx >= -520 && lx <= 520 && lz >= -520 && lz <= 520) inChunk = true;
          flatXZ.push(Math.round(lx * 10) / 10, Math.round(lz * 10) / 10);
        }
        if (inChunk && flatXZ.length >= 4) {
          water_lines.push([waterIdSeq++, wCls, f.tags.name || "", widthM, flatXZ]);
        }
      }
    }
  }

  // 6. Extract `parks` from `park`, `landuse`, and `landcover`
  const parks = [];
  const seenParkKeys = new Set();
  let parkIdSeq = (cx * 40 + cz) * 5000 + 1;
  const PARK_LANDUSE = new Set([
    "park", "grass", "cemetery", "pitch", "stadium", "recreation_ground", "garden", "village_green", "playground", "golf_course"
  ]);
  const PARK_LANDCOVER = new Set(["grass", "wood", "forest"]);

  for (const t of tiles) {
    const parkCandidates = [
      ...(t.park || []).filter((f) => f.type === 3),
      ...(t.landuse || []).filter((f) => f.type === 3 && PARK_LANDUSE.has(f.tags.class)),
      ...(t.landcover || []).filter((f) => f.type === 3 && PARK_LANDCOVER.has(f.tags.class)),
    ];
    for (const f of parkCandidates) {
      const ptype = f.tags.class === "pitch" || f.tags.class === "stadium" ? "pitch" : "park";
      for (const poly of f.geom) {
        const rawOuter = [];
        for (let i = 0; i < poly.outer.length; i++) {
          const [lx, lz] = toLocalXZ(poly.outer[i][0], poly.outer[i][1]);
          rawOuter.push(lx, lz);
        }
        const clipped = clipRingToBoxXZ(rawOuter, -500.0, 500.0);
        if (clipped.length < 6) continue;
        let sx = 0, sz = 0;
        for (let i = 0; i < clipped.length; i += 2) {
          sx += clipped[i];
          sz += clipped[i + 1];
        }
        const n = clipped.length / 2;
        const pKey = `${Math.round(sx / n / 12)},${Math.round(sz / n / 12)}`;
        if (seenParkKeys.has(pKey)) continue;
        seenParkKeys.add(pKey);
        parks.push([parkIdSeq++, f.tags.name || "", ptype, clipped]);
      }
    }
  }

  // 7. Synthesize `facilities` (traffic signals `tl`, crosswalks `cr`, highway gantry signs `mj`)
  const facilities = [];
  for (const info of intersectionNodes.values()) {
    if (info.isMotorway && info.isLink) {
      facilities.push(["mj", Math.round(info.lx * 10) / 10, info.y, Math.round(info.lz * 10) / 10]);
    } else if (info.deg >= 3 && info.y === 0) {
      facilities.push(["tl", Math.round((info.lx + 5.5) * 10) / 10, 0, Math.round((info.lz + 5.5) * 10) / 10]);
      facilities.push(["cr", Math.round((info.lx - 4.5) * 10) / 10, 0, Math.round(info.lz * 10) / 10]);
    }
  }

  // feature/famous-landmarks: drop generic OSM buildings inside or overlapping hand-built landmark footprints
  const lmSuppress = makeLandmarkSuppressor(origin);
  if (lmSuppress) {
    for (let i = buildings.length - 1; i >= 0; i--) {
      const fo = buildings[i][11];
      if (!fo || fo.length < 6) continue;
      let sx = 0, sz = 0, hit = false;
      for (let k = 0; k < fo.length; k += 2) {
        const vx = fo[k], vz = fo[k + 1];
        sx += vx;
        sz += vz;
        if (!hit && lmSuppress(ox + vx, oz + vz)) hit = true;
      }
      const n = fo.length / 2;
      if (hit || lmSuppress(ox + sx / n, oz + sz / n)) buildings.splice(i, 1);
    }
  }

  // Ensure Alcatraz Island (37.8267, -122.4230) has an explicit water cutout hole, rocky dry-land ground, and iconic 3D Cellhouse/Lighthouse/Water Tower
  if (Math.abs(centerLat - 37.8267) < 0.25 && Math.abs(centerLon - -122.4230) < 0.25) {
    const [acx, acz] = toLocalXZ(37.8267, -122.4230);
    if (Math.abs(acx) < 820 && Math.abs(acz) < 820) {
      const ang = -0.62; // NW-SE axis of Alcatraz Island (-35.5 deg)
      const ca = Math.cos(ang), sa = Math.sin(ang);
      const makeEllipticalRing = (rx, rz, nPts = 24) => {
        const ring = [];
        for (let i = 0; i < nPts; i++) {
          const th = (i / nPts) * Math.PI * 2;
          const ex = Math.cos(th) * rx, ez = Math.sin(th) * rz;
          const lx = acx + ex * ca - ez * sa;
          const lz = acz + ex * sa + ez * ca;
          ring.push(Math.round(lx * 10) / 10, Math.round(lz * 10) / 10);
        }
        return ring;
      };
      const rawShore = makeEllipticalRing(295.0, 136.0, 24);
      const clippedShore = clipRingToBoxXZ(rawShore, -504.0, 504.0);
      if (clippedShore.length >= 6) {
        island_holes.push(clippedShore);
        const clippedGround = clipRingToBoxXZ(makeEllipticalRing(284.0, 128.0, 24), -500.0, 500.0);
        if (clippedGround.length >= 6) {
          parks.push([parkIdSeq++, "Alcatraz Island · 恶魔岛", "square", clippedGround]);
        }
        const clippedGarden = clipRingToBoxXZ(makeEllipticalRing(245.0, 102.0, 20), -500.0, 500.0);
        if (clippedGarden.length >= 6) {
          parks.push([parkIdSeq++, "Alcatraz Gardens", "park", clippedGarden]);
        }
      }
      // Boost height of existing Alcatraz buildings & add signature 3D landmarks if center is in chunk
      for (const b of buildings) {
        const fo = b[11];
        if (!fo || fo.length < 6) continue;
        const bx = fo[0], bz = fo[1];
        if (Math.hypot(bx - acx, bz - acz) < 280.0) {
          if (b[4] < 11.5) b[4] = 12.5;
          if (!b[1]) b[1] = "Alcatraz Historic Building · 恶魔岛建筑";
          if (!b[9]) b[9] = "#d6c7b2";
        }
      }
      const addAlcatrazLandmark = (idOff, name, lat, lon, hw, hd, heightM, colorHex) => {
        const [lx, lz] = toLocalXZ(lat, lon);
        if (lx < -500 || lx >= 500 || lz < -500 || lz >= 500) return;
        const corners = [[-hw, -hd], [hw, -hd], [hw, hd], [-hw, hd]];
        const ring = [];
        for (const [cx0, cz0] of corners) {
          ring.push(
            Math.round((lx + cx0 * ca - cz0 * sa) * 10) / 10,
            Math.round((lz + cx0 * sa + cz0 * ca) * 10) / 10
          );
        }
        ring.push(ring[0], ring[1]);
        buildings.push([
          980000 + idOff,
          name,
          "public",
          0,
          heightM,
          0,
          Math.max(2, Math.round(heightM / 3.8)),
          "modern",
          "flat",
          colorHex,
          null,
          ring,
          [],
        ]);
      };
      addAlcatrazLandmark(1, "Alcatraz Main Cellhouse · 恶魔岛主监狱大楼", 37.8267, -122.4230, 54.0, 18.0, 21.0, "#d8cbb8");
      addAlcatrazLandmark(2, "Alcatraz Lighthouse · 恶魔岛灯塔", 37.8260, -122.4222, 5.5, 5.5, 28.5, "#f2efe9");
      addAlcatrazLandmark(3, "Alcatraz Water Tower · 恶魔岛水塔", 37.8275, -122.4239, 6.2, 6.2, 30.0, "#c7beb0");
      addAlcatrazLandmark(4, "Alcatraz Ferry Dock & Barracks · 恶魔岛码头营房", 37.8269, -122.4215, 32.0, 11.0, 14.5, "#cbbca8");
    }
  }

  const venues = extractVenues(tiles, toLocalXZ, buildings); // [venues] also drops stadium shell buildings
  // feature/beijing-landmarks: a hand-built landmark (e.g. the Bird's Nest) replaces the generic stadium venue
  if (lmSuppress && venues && venues.stadiums) {
    venues.stadiums = venues.stadiums.filter((st) => {
      const fo = st.outer;
      if (!fo || fo.length < 6) return true;
      let sx = 0, sz = 0;
      for (let k = 0; k < fo.length; k += 2) { sx += fo[k]; sz += fo[k + 1]; }
      const n = fo.length / 2;
      return !lmSuppress(ox + sx / n, oz + sz / n);
    });
  }
  return {
    roads,
    road_context: roadContext, // fix/bridge-continuity: approach context for computeRoadLiftProfiles only
    railways,
    buildings,
    venues, // [venues]
    water_polys,
    water_lines,
    island_holes,
    parks,
    facilities,
    highwayJunctions,
    osm_trees: [],
    vegetation: { lat: centerLat, lon: centerLon, landcover: extractLandcoverPolys(tiles, toLocalXZ) }, // [feature/vegetation]
    places: extractPlaceFeatures(tiles, toLocalXZ, origin), // feature/places
    rail: extractRailFeatures(tiles, tileXY, toLocalXZ), // [feature/rail-transit]
  };
}

/**
 * Fetches Zoom-12 AWS Terrarium elevation PNG tiles covering [-20000m, +20000m] around (centerLat, centerLon)
 * and builds a 201x201 DEM state compatible with `environment.js` and `chunk_worker.js`.
 */
export async function fetchGlobalDem(centerLat, centerLon) {
  const origin = computeWorldOrigin(centerLat, centerLon);
  const { mPerDegLat, mPerDegLon, isBeijing } = origin;
  const gridSize = 401;
  const stepM = 100.0;
  const minWorld = -20000.0;

  if (typeof OffscreenCanvas === "undefined" && typeof document === "undefined") {
    return {
      gridSize,
      stepM,
      minWorld,
      baseAslM: 0,
      elevations: new Float32Array(gridSize * gridSize),
      osmPeaks: [],
      isBeijing,
    };
  }

  // Use Zoom-12 AWS Terrarium elevation PNG tiles covering [-20000m, +20000m]
  const z = 12;
  const minLat = centerLat - 20500.0 / mPerDegLat;
  const maxLat = centerLat + 20500.0 / mPerDegLat;
  const minLon = centerLon - 20500.0 / mPerDegLon;
  const maxLon = centerLon + 20500.0 / mPerDegLon;

  const [tx0, ty0] = latLonToTileXY(maxLat, minLon, z);
  const [tx1, ty1] = latLonToTileXY(minLat, maxLon, z);

  const tilePixelMap = new Map();
  const tasks = [];
  for (let tx = Math.min(tx0, tx1); tx <= Math.max(tx0, tx1); tx++) {
    for (let ty = Math.min(ty0, ty1); ty <= Math.max(ty0, ty1); ty++) {
      tasks.push(
        (async () => {
          try {
            const url = `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${z}/${tx}/${ty}.png`;
            const resp = await fetchBytes(url);
            if (!resp.ok) return;
            const blob = new Blob([resp.bytes], { type: "image/png" });
            const bmp = await createImageBitmap(blob);
            const canvas =
              typeof OffscreenCanvas !== "undefined"
                ? new OffscreenCanvas(256, 256)
                : Object.assign(document.createElement("canvas"), { width: 256, height: 256 });
            const ctx = canvas.getContext("2d");
            ctx.drawImage(bmp, 0, 0);
            if (bmp.close) bmp.close();
            const imgData = ctx.getImageData(0, 0, 256, 256).data;
            tilePixelMap.set(`${tx}/${ty}`, imgData);
          } catch {
            // Ignore failed elevation tile
          }
        })()
      );
    }
  }
  await Promise.all(tasks);

  const sampleRawAsl = (lat, lon) => {
    const n = Math.pow(2, z);
    const clampedLat = Math.max(-85.0511, Math.min(85.0511, lat));
    const latRad = (clampedLat * Math.PI) / 180.0;
    const fx = ((lon + 180.0) / 360.0) * n;
    const fy = ((1.0 - Math.log(Math.tan(latRad) + 1.0 / Math.cos(latRad)) / Math.PI) / 2.0) * n;
    const tx = Math.floor(fx);
    const ty = Math.floor(fy);
    const pixels = tilePixelMap.get(`${tx}/${ty}`);
    if (!pixels) return 0.0;
    const px = Math.max(0, Math.min(255, Math.floor((fx - tx) * 256)));
    const py = Math.max(0, Math.min(255, Math.floor((fy - ty) * 256)));
    const idx = (py * 256 + px) * 4;
    const r = pixels[idx];
    const g = pixels[idx + 1];
    const b = pixels[idx + 2];
    const elev = r * 256.0 + g + b / 256.0 - 32768.0;
    return Math.max(0.0, elev);
  };

  // Sample 50 m resolution raw Terrarium grid (801x801) to separate bare-earth LiDAR from urban SRTM DSM spikes.
  const fineN = 801;
  const fineStep = 50.0;
  const rawFine = new Float32Array(fineN * fineN);
  const fracFine = new Uint8Array(fineN * fineN);
  for (let iz = 0; iz < fineN; iz++) {
    const wz = minWorld + iz * fineStep;
    const lat = centerLat - wz / mPerDegLat;
    const rowOff = iz * fineN;
    for (let ix = 0; ix < fineN; ix++) {
      const wx = minWorld + ix * fineStep;
      const lon = centerLon + wx / mPerDegLon;
      const e = sampleRawAsl(lat, lon);
      rawFine[rowOff + ix] = e;
      if (e > 0.5 && Math.abs(e - Math.round(e)) > 0.02) fracFine[rowOff + ix] = 1;
    }
  }

  // O(N) separable 1D sliding-window morphological min/max/blur on the 50 m grid
  const morph1d = (src, r, isMax) => {
    const tmp = new Float32Array(fineN * fineN);
    const out = new Float32Array(fineN * fineN);
    const dqIdx = new Int32Array(fineN);
    const dqVal = new Float32Array(fineN);
    for (let z = 0; z < fineN; z++) {
      const off = z * fineN;
      let head = 0, tail = 0;
      for (let x = 0; x < fineN + r; x++) {
        if (x < fineN) {
          const v = src[off + x];
          while (tail > head && (isMax ? dqVal[tail - 1] <= v : dqVal[tail - 1] >= v)) tail--;
          dqIdx[tail] = x; dqVal[tail] = v; tail++;
        }
        const outX = x - r;
        if (outX >= 0) {
          while (head < tail && dqIdx[head] < outX - r) head++;
          tmp[off + outX] = dqVal[head];
        }
      }
    }
    for (let x = 0; x < fineN; x++) {
      let head = 0, tail = 0;
      for (let z = 0; z < fineN + r; z++) {
        if (z < fineN) {
          const v = tmp[z * fineN + x];
          while (tail > head && (isMax ? dqVal[tail - 1] <= v : dqVal[tail - 1] >= v)) tail--;
          dqIdx[tail] = z; dqVal[tail] = v; tail++;
        }
        const outZ = z - r;
        if (outZ >= 0) {
          while (head < tail && dqIdx[head] < outZ - r) head++;
          out[outZ * fineN + x] = dqVal[head];
        }
      }
    }
    return out;
  };
  const blur1d = (src, r) => {
    const tmp = new Float32Array(fineN * fineN);
    const out = new Float32Array(fineN * fineN);
    for (let z = 0; z < fineN; z++) {
      const off = z * fineN;
      let acc = 0, cnt = 0;
      for (let x = 0; x <= r; x++) { acc += src[off + x]; cnt++; }
      for (let x = 0; x < fineN; x++) {
        tmp[off + x] = acc / cnt;
        if (x + r + 1 < fineN) { acc += src[off + x + r + 1]; cnt++; }
        if (x - r >= 0) { acc -= src[off + x - r]; cnt--; }
      }
    }
    for (let x = 0; x < fineN; x++) {
      let acc = 0, cnt = 0;
      for (let z = 0; z <= r; z++) { acc += tmp[z * fineN + x]; cnt++; }
      for (let z = 0; z < fineN; z++) {
        out[z * fineN + x] = acc / cnt;
        if (z + r + 1 < fineN) { acc += tmp[(z + r + 1) * fineN + x]; cnt++; }
        if (z - r >= 0) { acc -= tmp[(z - r) * fineN + x]; cnt--; }
      }
    }
    return out;
  };

  // Fill 1-pixel SRTM radar shadow pits (+-50m closing), strip urban building DSM spikes (+-350m opening), then smooth
  const closed = morph1d(morph1d(rawFine, 1, true), 1, false);
  const opened = morph1d(morph1d(closed, 7, false), 7, true);
  const bareEarth = blur1d(opened, 2);

  // Detect per-point whether Terrarium tile has sub-meter bare-earth LiDAR precision or 1m-quantized SRTM DSM spikes
  const localFracRatio = (iz, ix) => {
    let land = 0, frac = 0;
    const z0 = Math.max(0, iz - 2), z1 = Math.min(fineN - 1, iz + 2);
    const x0 = Math.max(0, ix - 2), x1 = Math.min(fineN - 1, ix + 2);
    for (let z = z0; z <= z1; z++) {
      const off = z * fineN;
      for (let x = x0; x <= x1; x++) {
        if (rawFine[off + x] > 0.5) {
          land++;
          if (fracFine[off + x]) frac++;
        }
      }
    }
    return land > 0 ? frac / land : 1.0;
  };

  const filteredFine = new Float32Array(fineN * fineN);
  const isBareLidar = new Uint8Array(gridSize * gridSize);
  for (let iz = 0; iz < fineN; iz++) {
    const off = iz * fineN;
    for (let ix = 0; ix < fineN; ix++) {
      const fr = localFracRatio(iz, ix);
      const t = fr <= 0.25 ? 0.0 : fr >= 0.45 ? 1.0 : (fr - 0.25) / 0.20;
      const sm = t * t * (3.0 - 2.0 * t);
      filteredFine[off + ix] = bareEarth[off + ix] + (rawFine[off + ix] - bareEarth[off + ix]) * sm;
      if ((iz & 1) === 0 && (ix & 1) === 0 && fr >= 0.35) {
        isBareLidar[(iz >> 1) * gridSize + (ix >> 1)] = 1;
      }
    }
  }

  // Use minimum filtered ASL within ~6 km so coastal cities/islands keep 0.0m sea-level baseline
  let baseAslM = filteredFine[400 * fineN + 400];
  const centerIdx0 = Math.max(0, 400 - 120), centerIdx1 = Math.min(fineN - 1, 400 + 120);
  for (let iz = centerIdx0; iz <= centerIdx1; iz += 4) {
    const off = iz * fineN;
    for (let ix = centerIdx0; ix <= centerIdx1; ix += 4) {
      if (filteredFine[off + ix] < baseAslM) baseAslM = filteredFine[off + ix];
    }
  }

  const elevations = new Array(gridSize * gridSize);
  let ptr = 0;
  for (let iz = 0; iz < gridSize; iz++) {
    const off = (iz * 2) * fineN;
    for (let ix = 0; ix < gridSize; ix++) {
      const rel = filteredFine[off + ix * 2] - baseAslM;
      elevations[ptr++] = Math.round(Math.max(-2.0, rel) * 10) / 10;
    }
  }

  // Max-preserving summits for bare-earth LiDAR regions or real alpine peaks (>= 180m) so narrow summits stay crisp
  // without amplifying <180m SRTM skyscraper/urban DSM noise.
  const raw = elevations.slice();
  for (let iz = 1; iz < gridSize - 1; iz++) {
    for (let ix = 1; ix < gridSize - 1; ix++) {
      const i = iz * gridSize + ix, e = raw[i];
      if (e < 30 || (!isBareLidar[i] && e < 180)) continue;
      let isMax = true;
      for (let dz = -1; dz <= 1 && isMax; dz++) for (let dx = -1; dx <= 1; dx++) if ((dx || dz) && raw[i + dz * gridSize + dx] > e) { isMax = false; break; }
      if (!isMax) continue;
      const wz = minWorld + iz * stepM, wx = minWorld + ix * stepM;
      let m = e;
      for (let sz = -50; sz <= 50; sz += 20) {
        for (let sx = -50; sx <= 50; sx += 20) {
          m = Math.max(m, sampleRawAsl(centerLat - (wz + sz) / mPerDegLat, centerLon + (wx + sx) / mPerDegLon) - baseAslM);
        }
      }
      elevations[i] = Math.round(m * 10) / 10;
    }
  }

  // Smooth out SRTM radar rooftop/canopy bumps across wide flat-ground campus/plaza landmarks so the entire
  // campus, courtyard, and surrounding perimeter streets sit on a single level ground grade without cliff walls.
  for (const l of LANDMARKS) {
    if (!l.on || Number.isFinite(l.ele) || l.deck || l.id === "hollywoodsign" || l.id === "christ") continue;
    const p = landmarkWorldXZ(l, origin);
    if (!p) continue;
    const s = typeof l.supp === "number" ? { r: l.supp } : (l.supp || { r: 20 });
    const footR = s.r || Math.hypot(s.hw || 20, s.hd || 20);
    if (footR < 45) continue;
    const [lx, lz] = p;
    const flatR = footR + 90;
    const blendR = flatR + 280;
    const samples = [];
    for (let iz = 0; iz < gridSize; iz++) {
      const wz = minWorld + iz * stepM;
      if (Math.abs(wz - lz) > flatR) continue;
      for (let ix = 0; ix < gridSize; ix++) {
        const wx = minWorld + ix * stepM;
        if (Math.hypot(wx - lx, wz - lz) <= flatR) {
          samples.push(elevations[iz * gridSize + ix]);
        }
      }
    }
    if (!samples.length) continue;
    samples.sort((a, b) => a - b);
    const padEle = Math.round(samples[Math.floor((samples.length - 1) * 0.25)] * 10) / 10;
    for (let iz = 0; iz < gridSize; iz++) {
      const wz = minWorld + iz * stepM;
      if (Math.abs(wz - lz) > blendR) continue;
      for (let ix = 0; ix < gridSize; ix++) {
        const wx = minWorld + ix * stepM;
        const d = Math.hypot(wx - lx, wz - lz);
        if (d >= blendR) continue;
        const idx = iz * gridSize + ix;
        if (d <= flatR) {
          elevations[idx] = padEle;
        } else {
          const u = (d - flatR) / (blendR - flatR);
          const t = u * u * (3 - 2 * u);
          elevations[idx] = Math.round((padEle + (elevations[idx] - padEle) * t) * 10) / 10;
        }
      }
    }
  }

  const osmPeaks = [];
  // Landmarks with a known ground elevation (registry `ele`) get a summit bump where the DEM is too low/misplaced.
  for (const l of LANDMARKS) {
    if (!l.on || !Number.isFinite(l.ele)) continue;
    const p = landmarkWorldXZ(l, origin);
    if (p) osmPeaks.push([l.name, p[0], p[1], l.ele - baseAslM]);
  }
  if (Math.abs(centerLat - 37.82) < 0.35 && Math.abs(centerLon - -122.44) < 0.35) {
    const addPeak = (name, pLat, pLon, relEle) => {
      const wx = Math.round((pLon - centerLon) * mPerDegLon);
      const wz = Math.round((centerLat - pLat) * mPerDegLat);
      osmPeaks.push([name, wx, wz, relEle]);
    };
    // Alcatraz Island rocky sandstone ridge (~28m-39m ASL)
    addPeak("Alcatraz North Ridge", 37.8278, -122.4243, 28.0);
    addPeak("Alcatraz Cellhouse Plateau", 37.8267, -122.4230, 39.0);
    addPeak("Alcatraz South Lighthouse Bluff", 37.8256, -122.4216, 31.0);
    // Golden Gate Bridge North (Marin) & South (Presidio) approach bluffs + Yerba Buena Island
    addPeak("Marin Headlands GGB Bluff", 37.8328, -122.4798, 66.0);
    addPeak("Presidio Fort Point Bluff", 37.8075, -122.4754, 58.0);
    addPeak("Yerba Buena Island", 37.8105, -122.3655, 48.0);
  }

  return {
    gridSize,
    stepM,
    minWorld,
    baseAslM: Math.round(baseAslM * 10) / 10,
    centerLat, // [terrain-roads] latitude-dependent snowline
    elevations,
    osmPeaks,
    isBeijing,
  };
}

/**
 * Builds a dynamic global overview (macro arterials, water, parks, subways) around `worldOrigin`
 * from Zoom-12 OpenFreeMap tiles so the Horizon layer and World Map (`M`) work anywhere on Earth.
 */
export async function buildGlobalOverviewFromTiles(worldOrigin) {
  const { centerLat, centerLon, mPerDegLat, mPerDegLon } = worldOrigin;
  const z = 12;
  const spanM = 16000.0;
  const [tx0, ty0] = latLonToTileXY(centerLat + spanM / mPerDegLat, centerLon - spanM / mPerDegLon, z);
  const [tx1, ty1] = latLonToTileXY(centerLat - spanM / mPerDegLat, centerLon + spanM / mPerDegLon, z);

  const proms = [];
  for (let tx = Math.min(tx0, tx1); tx <= Math.max(tx0, tx1); tx++) {
    for (let ty = Math.min(ty0, ty1); ty <= Math.max(ty0, ty1); ty++) {
      proms.push(fetchDecodedMvtTile(z, tx, ty, { cache: false }));
    }
  }
  const tiles = await Promise.all(proms);

  const toWorldXZ = (lat, lon) => [
    Math.round((lon - centerLon) * mPerDegLon),
    Math.round((centerLat - lat) * mPerDegLat),
  ];

  const arterials = [];
  const water = [];
  const parks = [];
  const subways = [];
  let seq = 1;

  for (const t of tiles) {
    for (const f of t.transportation || []) {
      if (f.type !== 2) continue;
      const cls = f.tags.class || "";
      if (cls === "rail" || cls === "transit") {
        for (const line of f.geom) {
          const flat = [];
          for (let i = 0; i < line.length; i++) {
            const [wx, wz] = toWorldXZ(line[i][0], line[i][1]);
            flat.push(wx, wz);
          }
          if (flat.length >= 4) subways.push([seq++, f.tags.name || "", "#0092d8", flat]);
        }
        continue;
      }
      if (cls !== "motorway" && cls !== "trunk" && cls !== "primary" && cls !== "secondary") continue;
      const isBridge = f.tags.brunnel === "bridge" || (f.tags.layer || 0) > 0 ? 1 : 0;
      const isTunnel = f.tags.brunnel === "tunnel" || (f.tags.layer || 0) < 0 ? 1 : 0;
      if (isTunnel) continue;
      const layer = isBridge ? 1 : 0;
      const widthM = cls === "motorway" || cls === "trunk" ? 12.0 : 9.0;
      const rY = isBridge ? 6.0 : 0.0;
      for (const line of f.geom) {
        const flatXYZ = [];
        for (let i = 0; i < line.length; i++) {
          const [wx, wz] = toWorldXZ(line[i][0], line[i][1]);
          flatXYZ.push(wx, rY, wz);
        }
        if (flatXYZ.length >= 6) {
          arterials.push([seq++, cls, f.tags.name || "", widthM, isBridge, isTunnel, layer, flatXYZ]);
        }
      }
    }

    for (const f of t.water || []) {
      if (f.type !== 3) continue;
      for (const poly of f.geom) {
        const flat = [];
        for (let i = 0; i < poly.outer.length; i++) {
          const [wx, wz] = toWorldXZ(poly.outer[i][0], poly.outer[i][1]);
          flat.push(wx, wz);
        }
        const holes = [];
        for (const h of poly.holes || []) {
          const hf = [];
          for (let i = 0; i < h.length; i++) {
            const [hx, hz] = toWorldXZ(h[i][0], h[i][1]);
            hf.push(hx, hz);
          }
          if (hf.length >= 6) holes.push(hf);
        }
        if (flat.length >= 6) {
          water.push([seq++, f.tags.name || "", "poly", 0, flat, holes]);
        }
      }
    }

    for (const f of t.park || []) {
      if (f.type !== 3) continue;
      for (const poly of f.geom) {
        const flat = [];
        for (let i = 0; i < poly.outer.length; i++) {
          const [wx, wz] = toWorldXZ(poly.outer[i][0], poly.outer[i][1]);
          flat.push(wx, wz);
        }
        if (flat.length >= 6) {
          parks.push([seq++, "park", flat, f.tags.name || ""]);
        }
      }
    }
  }

  return {
    meta: worldOrigin,
    bookmarks: [],
    arterials,
    water,
    parks,
    subways,
    stations: [],
    skyline: [],
    ground: buildOverviewGround(tiles, toWorldXZ), // [ground] coarse land use for the horizon terrain
  };
}

/**
 * [ground] Coarse land-use grid for the horizon terrain: from the overview when it was built from tiles, otherwise
 * (prebuilt Beijing overview JSON) from a fresh read of the z12 tiles.
 */
export async function horizonGroundFor(overview, worldOrigin) {
  if (overview && overview.ground) return overview.ground;
  if (!worldOrigin) return null;
  const { centerLat, centerLon, mPerDegLat, mPerDegLon } = worldOrigin;
  const z = 12, spanM = 16000.0;
  const [tx0, ty0] = latLonToTileXY(centerLat + spanM / mPerDegLat, centerLon - spanM / mPerDegLon, z);
  const [tx1, ty1] = latLonToTileXY(centerLat - spanM / mPerDegLat, centerLon + spanM / mPerDegLon, z);
  const proms = [];
  for (let tx = Math.min(tx0, tx1); tx <= Math.max(tx0, tx1); tx++) {
    for (let ty = Math.min(ty0, ty1); ty <= Math.max(ty0, ty1); ty++) proms.push(fetchDecodedMvtTile(z, tx, ty, { cache: false }));
  }
  const tiles = await Promise.all(proms);
  const toWorldXZ = (lat, lon) => [(lon - centerLon) * mPerDegLon, (centerLat - lat) * mPerDegLat];
  const grid = buildOverviewGround(tiles, toWorldXZ);
  if (overview) overview.ground = grid;
  return grid;
}

/**
 * Geocodes any global address, landmark, city, or "lat, lon" coordinate string.
 */
function _searchCleanStr(str) {
  return String(str || "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function _searchCoreLabel(item, rawName) {
  const raw = String(rawName || "").trim();
  if (!raw) return "";
  const segments = raw
    .split(/\s*[·•]\s*|\s+-\s+/)
    .map((part) => part.trim())
    .filter(Boolean);
  const cityWords = new Set(
    [item?.city, item?.cityZh]
      .filter(Boolean)
      .flatMap((c) => _searchCleanStr(c).split(" "))
      .filter((w) => w.length >= 2 || /[\u4e00-\u9fff]/.test(w))
  );
  let core = segments[0] || raw;
  if (segments.length > 1) {
    const firstTokens = _searchCleanStr(segments[0]).split(" ").filter(Boolean);
    const firstIsCity = firstTokens.length > 0 && firstTokens.every((tok) => cityWords.has(tok));
    if (firstIsCity) {
      core = segments.slice(1).join(" ");
    }
  } else if (core.includes(",")) {
    core = core.split(",")[0].trim();
  }
  return _searchCleanStr(core);
}

function _searchKeys(item) {
  const keys = new Set();
  for (const cand of [item?.name, item?.nameZh, item?.street]) {
    const k = _searchCoreLabel(item, cand);
    if (k) keys.add(k);
  }
  return keys;
}

export function dedupeSearchResults(items) {
  const out = [];
  const meta = [];
  for (const it of items || []) {
    if (!it) continue;
    const lat = Number(it.lat);
    const lon = Number(it.lon);
    const hasCoord = Number.isFinite(lat) && Number.isFinite(lon);
    const keys = _searchKeys(it);
    let dup = false;
    for (let i = 0; i < out.length; i++) {
      const prev = out[i];
      const prevLat = Number(prev.lat);
      const prevLon = Number(prev.lon);
      if (hasCoord && Number.isFinite(prevLat) && Number.isFinite(prevLon)) {
        if (Math.abs(lat - prevLat) > 0.012 || Math.abs(lon - prevLon) > 0.012) continue;
        if (Math.hypot(lat - prevLat, lon - prevLon) > 0.014) continue;
        for (const k of keys) {
          if (meta[i].has(k)) {
            dup = true;
            break;
          }
        }
        if (dup) break;
      } else {
        const nameA = _searchCleanStr(it.name);
        const nameB = _searchCleanStr(prev.name);
        if (nameA && nameA === nameB) {
          dup = true;
          break;
        }
      }
    }
    if (dup) continue;
    out.push(it);
    meta.push(keys);
  }
  return out;
}

export async function searchAddress(query) {
  const q = (query || "").trim();
  if (!q) return QUICK_WORLD_DESTINATIONS;

  // 1. Direct "lat, lon" coordinate input
  const coordMatch = q.match(/^\s*([-+]?\d+(?:\.\d+)?)\s*[,;\s]\s*([-+]?\d+(?:\.\d+)?)\s*$/);
  if (coordMatch) {
    const lat = parseFloat(coordMatch[1]);
    const lon = parseFloat(coordMatch[2]);
    if (lat >= -85 && lat <= 85 && lon >= -180 && lon <= 180) {
      return [
        {
          name: `${lat.toFixed(4)}, ${lon.toFixed(4)}`,
          street: `${lat.toFixed(4)}°N, ${lon.toFixed(4)}°E`,
          city: "Custom Coordinates",
          lat,
          lon,
        },
      ];
    }
  }

  // 2. Match curated destinations & 3D landmarks first for instant response
  const ql = q.toLowerCase();
  const localMatches = QUICK_WORLD_DESTINATIONS.filter(
    (d) =>
      d.id.toLowerCase().includes(ql) ||
      d.name.toLowerCase().includes(ql) ||
      d.nameZh.includes(q) ||
      d.street.toLowerCase().includes(ql) ||
      d.city.toLowerCase().includes(ql) ||
      (d.cityZh && d.cityZh.includes(q)) ||
      (d.keywords && d.keywords.toLowerCase().includes(ql))
  );
  for (const lm of LANDMARKS) {
    if (!lm.on) continue;
    if (
      lm.id.toLowerCase().includes(ql) ||
      lm.name.toLowerCase().includes(ql) ||
      (lm.nameZh && lm.nameZh.includes(q))
    ) {
      const dup = localMatches.some((m) => Math.hypot(m.lat - lm.lat, m.lon - lm.lon) < 0.005);
      if (!dup) {
        localMatches.push({
          id: "lm_" + lm.id,
          name: lm.name,
          nameZh: lm.nameZh || lm.name,
          street: lm.name,
          city: "3D Landmark",
          lat: lm.lat,
          lon: lm.lon,
        });
      }
    }
  }

  // 3. Query Photon (Komoot OpenStreetMap geocoder)
  try {
    const resp = await fetch(`https://photon.komoot.io/api/?q=${encodeURIComponent(q)}&limit=6`);
    if (resp.ok) {
      const data = await resp.json();
      const results = [...localMatches];
      for (const feat of data.features || []) {
        const [lon, lat] = feat.geometry?.coordinates || [];
        if (typeof lat !== "number" || typeof lon !== "number") continue;
        const p = feat.properties || {};
        const primary = p.name || p.street || p.city || q;
        const city = [p.city || p.state || p.county, p.countrycode || p.country].filter(Boolean).join(", ");
        const street = p.street ? `${p.street}${p.housenumber ? " " + p.housenumber : ""}` : primary;
        results.push({
          name: city ? `${primary} · ${city}` : primary,
          street,
          city: city || p.country || "Earth",
          lat,
          lon,
        });
      }
      if (results.length > 0) return dedupeSearchResults(results).slice(0, 7);
    }
  } catch {
    // Fallback to Nominatim below
  }

  // 4. Fallback to Nominatim OpenStreetMap search
  try {
    const resp = await fetch(
      `https://nominatim.openstreetmap.org/search?format=json&q=${encodeURIComponent(q)}&limit=6`
    );
    if (resp.ok) {
      const items = await resp.json();
      const results = [...localMatches];
      for (const it of items || []) {
        const lat = parseFloat(it.lat);
        const lon = parseFloat(it.lon);
        if (isNaN(lat) || isNaN(lon)) continue;
        const parts = (it.display_name || q).split(",").map((s) => s.trim());
        const primary = parts[0] || q;
        const city = parts.slice(1, 3).join(", ") || "Earth";
        results.push({
          name: `${primary} · ${city}`,
          street: primary,
          city,
          lat,
          lon,
        });
      }
      if (results.length > 0) return dedupeSearchResults(results).slice(0, 7);
    }
  } catch {
    // Ignore network error
  }

  return dedupeSearchResults(localMatches).slice(0, 7);
}

export const BEIJING_DEFAULT_ORIGIN = computeWorldOrigin(39.9087, 116.3975, "Beijing", "Chang\x27an Ave");
export const createWorldOrigin = computeWorldOrigin;

export const WORLD_DESTINATIONS = QUICK_WORLD_DESTINATIONS;
