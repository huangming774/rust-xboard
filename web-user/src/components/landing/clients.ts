import clashMetaAndroid from '@/assets/clients/clash-meta-android.png';
import clashParty from '@/assets/clients/clash-party.png';
import clashVergeRev from '@/assets/clients/clash-verge-rev.png';
import loon from '@/assets/clients/loon.png';
import mihomo from '@/assets/clients/mihomo.png';
import quantumultX from '@/assets/clients/quantumult-x.png';
import shadowrocket from '@/assets/clients/shadowrocket.png';
import singBox from '@/assets/clients/sing-box.svg';
import stash from '@/assets/clients/stash.png';
import surfboard from '@/assets/clients/surfboard.png';
import surge from '@/assets/clients/surge.png';
import v2rayn from '@/assets/clients/v2rayn.png';
import v2rayng from '@/assets/clients/v2rayng.png';

export interface ClientApp {
  name: string;
  icon: string;
  /** Open-source clients link to their GitHub repo; closed-source ones to the official site or App Store. */
  href: string;
  source: 'github' | 'site' | 'appstore';
}

export const CLIENT_APPS = {
  clashVergeRev: { name: 'Clash Verge Rev', icon: clashVergeRev, href: 'https://github.com/clash-verge-rev/clash-verge-rev', source: 'github' },
  clashParty: { name: 'Clash Party', icon: clashParty, href: 'https://github.com/mihomo-party-org/clash-party', source: 'github' },
  v2rayN: { name: 'v2rayN', icon: v2rayn, href: 'https://github.com/2dust/v2rayN', source: 'github' },
  v2rayNG: { name: 'v2rayNG', icon: v2rayng, href: 'https://github.com/2dust/v2rayNG', source: 'github' },
  singBox: { name: 'Sing-box', icon: singBox, href: 'https://github.com/SagerNet/sing-box', source: 'github' },
  clashMetaAndroid: { name: 'Clash Meta for Android', icon: clashMetaAndroid, href: 'https://github.com/MetaCubeX/ClashMetaForAndroid', source: 'github' },
  mihomo: { name: 'Mihomo', icon: mihomo, href: 'https://github.com/MetaCubeX/mihomo', source: 'github' },
  surfboard: { name: 'Surfboard', icon: surfboard, href: 'https://github.com/getsurfboard/surfboard', source: 'github' },
  surge: { name: 'Surge', icon: surge, href: 'https://nssurge.com/', source: 'site' },
  stash: { name: 'Stash', icon: stash, href: 'https://stash.ws/', source: 'site' },
  shadowrocket: { name: 'Shadowrocket', icon: shadowrocket, href: 'https://apps.apple.com/app/shadowrocket/id932747118', source: 'appstore' },
  quantumultX: { name: 'Quantumult X', icon: quantumultX, href: 'https://apps.apple.com/app/quantumult-x/id1443988620', source: 'appstore' },
  loon: { name: 'Loon', icon: loon, href: 'https://apps.apple.com/app/loon/id1373567447', source: 'appstore' },
} satisfies Record<string, ClientApp>;

type ClientId = keyof typeof CLIENT_APPS;

export const PLATFORM_CLIENTS: { value: string; label: string; clients: ClientId[] }[] = [
  { value: 'windows', label: 'Windows', clients: ['clashVergeRev', 'clashParty', 'v2rayN', 'singBox'] },
  { value: 'macos', label: 'macOS', clients: ['clashVergeRev', 'clashParty', 'surge', 'stash', 'singBox'] },
  { value: 'ios', label: 'iOS', clients: ['shadowrocket', 'stash', 'quantumultX', 'loon', 'surge', 'singBox'] },
  { value: 'android', label: 'Android', clients: ['clashMetaAndroid', 'singBox', 'surfboard', 'v2rayNG'] },
  { value: 'linux', label: 'Linux', clients: ['clashVergeRev', 'clashParty', 'mihomo', 'singBox'] },
];

/** Order used by the scrolling strip under the hero. */
export const MARQUEE_CLIENTS: ClientId[] = [
  'clashVergeRev', 'clashParty', 'singBox', 'shadowrocket', 'surge', 'quantumultX',
  'stash', 'loon', 'surfboard', 'clashMetaAndroid', 'v2rayN', 'v2rayNG',
];
