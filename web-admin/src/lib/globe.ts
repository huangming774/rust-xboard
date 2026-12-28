import type { Schemas } from '../api/client';

export type LiveNode = Schemas['LiveNode'];
export type Position = Schemas['NodePosition'];
export type Point = [longitude: number, latitude: number];
export type Health = 'ok' | 'warning' | 'error';

function city(label: string, latitude: number, longitude: number, pattern: RegExp) {
  return { label, latitude, longitude, pattern };
}

// Only explicit city names and common node codes. A country alone is ambiguous.
export const cities = [
  city('香港', 22.32, 114.17, /香港|香江|hong[ -]?kong|(?:^|[^a-z])hk(?:g)?(?![a-z])/i),
  city('澳门', 22.2, 113.55, /澳门|澳門|macau|macao/i),
  city('台北', 25.03, 121.56, /台北|臺北|taipei|\btpe(?![a-z])/i),
  city('东京', 35.68, 139.69, /东京|東京|tokyo|\b(?:tyo|nrt|hnd)(?![a-z])/i),
  city('大阪', 34.69, 135.5, /大阪|osaka|\bkix(?![a-z])/i),
  city('首尔', 37.57, 126.98, /首尔|首爾|seoul|\bicn(?![a-z])/i),
  city('新加坡', 1.35, 103.82, /新加坡|狮城|獅城|singapore|(?:^|[^a-z])(?:sg|sgp|sin)(?![a-z])/i),
  city('吉隆坡', 3.14, 101.69, /吉隆坡|kuala lumpur/i),
  city('曼谷', 13.76, 100.5, /曼谷|bangkok|\bbkk(?![a-z])/i),
  city('马尼拉', 14.6, 120.98, /马尼拉|馬尼拉|manila/i),
  city('雅加达', -6.21, 106.85, /雅加达|雅加達|jakarta/i),
  city('胡志明市', 10.78, 106.7, /胡志明|ho chi minh/i),
  city('孟买', 19.08, 72.88, /孟买|孟買|mumbai|\bbom(?![a-z])/i),
  city('新德里', 28.61, 77.21, /新德里|delhi/i),
  city('迪拜', 25.2, 55.27, /迪拜|杜拜|dubai|\bdxb(?![a-z])/i),
  city('北京', 39.9, 116.41, /北京|beijing/i),
  city('上海', 31.23, 121.47, /上海|shanghai/i),
  city('广州', 23.13, 113.26, /广州|廣州|guangzhou/i),
  city('深圳', 22.54, 114.06, /深圳|shenzhen/i),
  city('悉尼', -33.87, 151.21, /悉尼|雪梨|sydney|\bsyd(?![a-z])/i),
  city('墨尔本', -37.81, 144.96, /墨尔本|墨爾本|melbourne/i),
  city('奥克兰', -36.85, 174.76, /奥克兰|奧克蘭|auckland/i),
  city('洛杉矶', 34.05, -118.24, /洛杉矶|洛杉磯|los angeles|\blax(?![a-z])/i),
  city('旧金山', 37.77, -122.42, /旧金山|舊金山|三藩市|san francisco|\bsfo(?![a-z])/i),
  city('圣何塞', 37.34, -121.89, /圣何塞|聖何塞|san jose|\bsjc(?![a-z])/i),
  city('西雅图', 47.61, -122.33, /西雅图|西雅圖|seattle/i),
  city('纽约', 40.71, -74.01, /纽约|紐約|new york|\bnyc(?![a-z])/i),
  city('芝加哥', 41.88, -87.63, /芝加哥|chicago/i),
  city('达拉斯', 32.78, -96.8, /达拉斯|達拉斯|dallas/i),
  city('温哥华', 49.28, -123.12, /温哥华|溫哥華|vancouver/i),
  city('多伦多', 43.65, -79.38, /多伦多|多倫多|toronto/i),
  city('圣保罗', -23.55, -46.63, /圣保罗|聖保羅|s[aã]o paulo/i),
  city('伦敦', 51.51, -0.13, /伦敦|倫敦|london|\blhr(?![a-z])/i),
  city('巴黎', 48.86, 2.35, /巴黎|paris/i),
  city('法兰克福', 50.11, 8.68, /法兰克福|法蘭克福|frankfurt|\bfra(?![a-z])/i),
  city('阿姆斯特丹', 52.37, 4.9, /阿姆斯特丹|amsterdam|\bams(?![a-z])/i),
  city('赫尔辛基', 60.17, 24.94, /赫尔辛基|赫爾辛基|helsinki/i),
  city('斯德哥尔摩', 59.33, 18.07, /斯德哥尔摩|斯德哥爾摩|stockholm/i),
  city('莫斯科', 55.76, 37.62, /莫斯科|moscow/i),
  city('伊斯坦布尔', 41.01, 28.98, /伊斯坦布[尔爾]|istanbul/i),
  city('约翰内斯堡', -26.2, 28.05, /约翰内斯堡|約翰內斯堡|johannesburg/i),
  city('开普敦', -33.92, 18.42, /开普敦|開普敦|cape town/i),
];

export function locate(node: Pick<LiveNode, 'name' | 'location'>): Position | undefined {
  if (node.location) return node.location;
  const matches = cities.filter((c) => c.pattern.test(node.name));
  if (matches.length === 1) {
    const { label, longitude, latitude } = matches[0];
    return { label, longitude, latitude };
  }
}

export interface Site {
  point: Point;
  label: string;
  nodes: LiveNode[];
  health: Health;
  // Visual intensity only. Two nodes may share one machine's reading.
  rx: number;
  tx: number;
}

export function groupSites(nodes: LiveNode[], unresolved: Set<number>) {
  const sites = new Map<string, Site>();
  let missing = 0;
  for (const node of nodes) {
    const location = locate(node);
    if (!location) { missing++; continue; }
    const { latitude, longitude, label } = location;
    const key = [latitude, longitude].join(',');
    let site = sites.get(key);
    if (!site) {
      site = { point: [longitude, latitude], label, nodes: [], health: 'ok', rx: 0, tx: 0 };
      sites.set(key, site);
    }
    site.nodes.push(node);
    if (node.issue) site.health = 'error';
    else if (site.health === 'ok' && (!node.online || unresolved.has(node.id))) site.health = 'warning';
    if (node.online) {
      site.rx = Math.max(site.rx, node.rx ?? 0);
      site.tx = Math.max(site.tx, node.tx ?? 0);
    }
  }
  return { sites: [...sites.values()], missing };
}

export const radians = Math.PI / 180;
export function wrap(angle: number) {
  return ((angle + 180) % 360 + 360) % 360 - 180;
}

// Orthographic camera, positive z faces the observer. Elevated trails may
// remain visible beyond the limb, even after their endpoints set.
export function camera([lon, lat]: Point, radius: number, x: number, y: number) {
  const tilt = lat * radians;
  const s = Math.sin(tilt), c = Math.cos(tilt);
  return ([lng, phi]: Point, height = 1) => {
    const delta = (lng - lon) * radians;
    const sin = Math.sin(phi * radians), cos = Math.cos(phi * radians);
    const side = cos * Math.sin(delta), depth = cos * Math.cos(delta);
    const z = c * depth + s * sin;
    return {
      x: x + radius * height * side,
      y: y - radius * height * (c * sin - s * depth),
      z, visible: z >= 0 || height * height * (1 - z * z) > 1.00001,
    };
  };
}
