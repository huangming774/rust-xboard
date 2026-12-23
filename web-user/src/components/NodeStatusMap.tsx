import { geoGraticule10, geoNaturalEarth1, geoPath } from 'd3-geo';
import type { Feature, FeatureCollection, Geometry } from 'geojson';
import { Glass } from 'glisse';
import { Globe2, MapPin, Minus, Plus, RotateCcw, X } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { feature, mesh } from 'topojson-client';
import type { Schemas } from '@/api/client';
import { cn } from '@/lib/utils';
import { useI18n } from '@/providers/i18n';

type UserNode = Schemas['UserNodeDto'];

export interface RegionAnchor {
  id: string;
  labelZh: string;
  labelEn: string;
  /** Real-world [longitude, latitude] of the region's main PoP city. */
  coord: [number, number];
  /** ISO 3166-1 numeric code in world-atlas, for country highlighting. */
  iso?: string;
  patterns: RegExp;
}

/** Ordered by specificity: city-level SAR / island regions before their larger neighbours. */
export const REGION_ANCHORS: readonly RegionAnchor[] = [
  { id: 'HK', labelZh: '中国香港', labelEn: 'Hong Kong', coord: [114.17, 22.32], patterns: /(\bhk\b|hong\s*kong|香港|深港|沪港|广港)/i },
  { id: 'MO', labelZh: '中国澳门', labelEn: 'Macau', coord: [113.54, 22.2], patterns: /(\bmo\b|macau|macao|澳门)/i },
  { id: 'TW', labelZh: '中国台湾', labelEn: 'Taiwan', coord: [121.56, 25.03], iso: '158', patterns: /(\btw\b|taiwan|taipei|台湾|台北|新北|彰化)/i },
  { id: 'JP', labelZh: '日本', labelEn: 'Japan', coord: [139.69, 35.69], iso: '392', patterns: /(\bjp\b|japan|tokyo|osaka|日本|东京|大阪)/i },
  { id: 'KR', labelZh: '韩国', labelEn: 'Korea', coord: [126.98, 37.57], iso: '410', patterns: /(\bkr\b|korea|seoul|韩国|首尔|春川)/i },
  { id: 'SG', labelZh: '新加坡', labelEn: 'Singapore', coord: [103.82, 1.35], patterns: /(\bsg\b|singapore|新加坡|狮城)/i },
  { id: 'MY', labelZh: '马来西亚', labelEn: 'Malaysia', coord: [101.69, 3.14], iso: '458', patterns: /(\bmy\b|malaysia|kuala\s*lumpur|马来西亚|吉隆坡)/i },
  { id: 'TH', labelZh: '泰国', labelEn: 'Thailand', coord: [100.5, 13.76], iso: '764', patterns: /(\bth\b|thailand|bangkok|泰国|曼谷)/i },
  { id: 'VN', labelZh: '越南', labelEn: 'Vietnam', coord: [106.63, 10.82], iso: '704', patterns: /(\bvn\b|vietnam|hanoi|越南|胡志明|河内)/i },
  { id: 'PH', labelZh: '菲律宾', labelEn: 'Philippines', coord: [120.98, 14.6], iso: '608', patterns: /(\bph\b|philippines|manila|菲律宾|马尼拉)/i },
  { id: 'ID', labelZh: '印度尼西亚', labelEn: 'Indonesia', coord: [106.85, -6.21], iso: '360', patterns: /(\bid\b|indonesia|jakarta|印尼|印度尼西亚|雅加达)/i },
  { id: 'IN', labelZh: '印度', labelEn: 'India', coord: [72.88, 19.08], iso: '356', patterns: /(\bindia\b|mumbai|印度|孟买)/i },
  { id: 'CN', labelZh: '中国大陆', labelEn: 'Mainland China', coord: [121.47, 31.23], iso: '156', patterns: /(\bcn\b|china|shanghai|beijing|上海|北京|广州|深圳|杭州|江苏|中转|国内)/i },
  { id: 'AE', labelZh: '阿联酋', labelEn: 'UAE', coord: [55.27, 25.2], iso: '784', patterns: /(\bae\b|\buae\b|dubai|阿联酋|迪拜)/i },
  { id: 'TR', labelZh: '土耳其', labelEn: 'Türkiye', coord: [28.98, 41.01], iso: '792', patterns: /(\btr\b|turkey|türkiye|istanbul|土耳其|伊斯坦布尔)/i },
  { id: 'RU', labelZh: '俄罗斯', labelEn: 'Russia', coord: [37.62, 55.76], iso: '643', patterns: /(\bru\b|russia|moscow|俄罗斯|莫斯科)/i },
  { id: 'GB', labelZh: '英国', labelEn: 'United Kingdom', coord: [-0.13, 51.51], iso: '826', patterns: /(\buk\b|\bgb\b|london|britain|英国|伦敦)/i },
  { id: 'NL', labelZh: '荷兰', labelEn: 'Netherlands', coord: [4.9, 52.37], iso: '528', patterns: /(\bnl\b|netherlands|amsterdam|荷兰|阿姆斯特丹)/i },
  { id: 'DE', labelZh: '德国', labelEn: 'Germany', coord: [8.68, 50.11], iso: '276', patterns: /(\bde\b|germany|frankfurt|德国|法兰克福)/i },
  { id: 'FR', labelZh: '法国', labelEn: 'France', coord: [2.35, 48.86], iso: '250', patterns: /(\bfr\b|france|paris|法国|巴黎)/i },
  { id: 'CH', labelZh: '瑞士', labelEn: 'Switzerland', coord: [8.54, 47.37], iso: '756', patterns: /(\bch\b|switzerland|zurich|瑞士|苏黎世)/i },
  { id: 'IT', labelZh: '意大利', labelEn: 'Italy', coord: [9.19, 45.46], iso: '380', patterns: /(\bit\b|italy|milan|意大利|米兰)/i },
  { id: 'ES', labelZh: '西班牙', labelEn: 'Spain', coord: [-3.7, 40.42], iso: '724', patterns: /(\bes\b|spain|madrid|西班牙|马德里)/i },
  { id: 'PL', labelZh: '波兰', labelEn: 'Poland', coord: [21.01, 52.23], iso: '616', patterns: /(\bpl\b|poland|warsaw|波兰|华沙)/i },
  { id: 'SE', labelZh: '瑞典', labelEn: 'Sweden', coord: [18.07, 59.33], iso: '752', patterns: /(\bse\b|sweden|stockholm|瑞典|斯德哥尔摩)/i },
  { id: 'US', labelZh: '美国', labelEn: 'United States', coord: [-118.24, 34.05], iso: '840', patterns: /(\bus\b|\busa\b|america|united\s*states|los\s*angeles|san\s*jose|seattle|new\s*york|dallas|美国|洛杉矶|硅谷|圣何塞|西雅图|纽约|达拉斯)/i },
  { id: 'CA', labelZh: '加拿大', labelEn: 'Canada', coord: [-79.38, 43.65], iso: '124', patterns: /(\bca\b|canada|toronto|vancouver|加拿大|多伦多|温哥华)/i },
  { id: 'MX', labelZh: '墨西哥', labelEn: 'Mexico', coord: [-99.13, 19.43], iso: '484', patterns: /(\bmx\b|mexico|墨西哥)/i },
  { id: 'BR', labelZh: '巴西', labelEn: 'Brazil', coord: [-46.63, -23.55], iso: '076', patterns: /(\bbr\b|brazil|sao\s*paulo|巴西|圣保罗)/i },
  { id: 'AR', labelZh: '阿根廷', labelEn: 'Argentina', coord: [-58.38, -34.6], iso: '032', patterns: /(\bar\b|argentina|buenos\s*aires|阿根廷)/i },
  { id: 'ZA', labelZh: '南非', labelEn: 'South Africa', coord: [28.05, -26.2], iso: '710', patterns: /(\bza\b|south\s*africa|johannesburg|南非|约翰内斯堡)/i },
  { id: 'AU', labelZh: '澳大利亚', labelEn: 'Australia', coord: [151.21, -33.87], iso: '036', patterns: /(\bau\b|australia|sydney|melbourne|澳大利亚|澳洲|悉尼|墨尔本)/i },
];

export function classifyNodeRegion(node: Pick<UserNode, 'name' | 'tags'>): RegionAnchor | null {
  const haystack = `${node.name} ${(node.tags ?? []).join(' ')}`;
  for (const anchor of REGION_ANCHORS) {
    if (anchor.patterns.test(haystack)) {
      return anchor;
    }
  }
  return null;
}

export interface RegionCluster {
  anchor: RegionAnchor;
  nodes: UserNode[];
  onlineCount: number;
  minRate: number;
}

const VIEW_W = 960;
const VIEW_H = 500;

interface WorldGeo {
  countries: Feature<Geometry, { name?: string }>[];
  borders: string;
  land: string;
  sphere: string;
  graticule: string;
}

type CountriesTopology = Parameters<typeof mesh>[0];
type CountriesObject = NonNullable<Parameters<typeof mesh>[1]>;

let worldCache: Promise<WorldGeo> | null = null;

/** Lazily bundles the Natural Earth 1:110m world atlas into its own same-origin chunk (no CDN). */
function loadWorld(): Promise<WorldGeo> {
  worldCache ??= import('world-atlas/countries-110m.json').then((mod) => {
    const topo = (mod.default ?? mod) as unknown as CountriesTopology;
    const countriesObj = (topo.objects as Record<string, unknown>).countries as CountriesObject;
    const collection = feature(topo, countriesObj) as unknown as FeatureCollection<
      Geometry,
      { name?: string }
    >;
    // Antarctica (010) only wastes vertical space for a network map.
    const countries = collection.features.filter((f) => String(f.id) !== '010');
    const projection = buildProjection();
    const path = geoPath(projection);
    const borders =
      path(mesh(topo, countriesObj, (a, b) => a !== b)) ?? '';
    const land = path({ type: 'FeatureCollection', features: countries }) ?? '';
    return {
      countries,
      borders,
      land,
      sphere: path({ type: 'Sphere' }) ?? '',
      graticule: path(geoGraticule10()) ?? '',
    };
  });
  return worldCache;
}

function buildProjection() {
  return geoNaturalEarth1()
    .rotate([-10, 0])
    .fitExtent(
      [
        [6, 6],
        [VIEW_W - 6, VIEW_H + 70],
      ],
      { type: 'Sphere' },
    )
    .translate([VIEW_W / 2, VIEW_H / 2 + 36]);
}

interface PlacedLabel {
  x: number;
  y: number;
  anchor: 'start' | 'middle' | 'end';
}

/** Greedy collision-aware label placement around each beacon. */
function placeLabels(
  points: { id: string; x: number; y: number; text: string }[],
): Map<string, PlacedLabel> {
  const placed = new Map<string, PlacedLabel>();
  const boxes: { x1: number; y1: number; x2: number; y2: number }[] = [];
  const sorted = [...points].sort((a, b) => a.y - b.y);
  for (const p of sorted) {
    const w = p.text.length * 6.4 + 8;
    const h = 14;
    const candidates: (PlacedLabel & { box: { x1: number; y1: number; x2: number; y2: number } })[] = [
      { x: p.x, y: p.y - 13, anchor: 'middle', box: { x1: p.x - w / 2, y1: p.y - 13 - h, x2: p.x + w / 2, y2: p.y - 13 } },
      { x: p.x + 12, y: p.y + 4, anchor: 'start', box: { x1: p.x + 10, y1: p.y - 8, x2: p.x + 12 + w, y2: p.y + 6 } },
      { x: p.x - 12, y: p.y + 4, anchor: 'end', box: { x1: p.x - 12 - w, y1: p.y - 8, x2: p.x - 10, y2: p.y + 6 } },
      { x: p.x, y: p.y + 24, anchor: 'middle', box: { x1: p.x - w / 2, y1: p.y + 12, x2: p.x + w / 2, y2: p.y + 26 } },
    ];
    const pick =
      candidates.find(
        (c) =>
          !boxes.some(
            (b) => c.box.x1 < b.x2 && c.box.x2 > b.x1 && c.box.y1 < b.y2 && c.box.y2 > b.y1,
          ),
      ) ?? candidates[0]!;
    boxes.push(pick.box);
    placed.set(p.id, { x: pick.x, y: pick.y, anchor: pick.anchor });
  }
  return placed;
}

export function NodeStatusMap({
  nodes,
  selectedRegion,
  onSelectRegion,
  compact = false,
}: {
  nodes: readonly UserNode[];
  selectedRegion?: string | null;
  onSelectRegion?: (regionId: string | null) => void;
  compact?: boolean;
}) {
  const { locale, t } = useI18n();
  const isZh = locale.startsWith('zh');
  const [world, setWorld] = useState<WorldGeo | null>(null);
  const [zoom, setZoom] = useState(1);
  const [hovered, setHovered] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    void loadWorld().then((w) => {
      if (alive) setWorld(w);
    });
    return () => {
      alive = false;
    };
  }, []);

  const projection = useMemo(() => buildProjection(), []);
  const pathGen = useMemo(() => geoPath(projection), [projection]);

  const { clusters, unmappedCount } = useMemo(() => {
    const byId = new Map<string, RegionCluster>();
    let unmapped = 0;
    for (const node of nodes) {
      const anchor = classifyNodeRegion(node);
      if (!anchor) {
        unmapped += 1;
        continue;
      }
      const existing = byId.get(anchor.id);
      const rateNum = Number(node.rate) || 1;
      if (existing) {
        existing.nodes.push(node);
        if (node.is_online === 1) existing.onlineCount += 1;
        if (rateNum < existing.minRate) existing.minRate = rateNum;
      } else {
        byId.set(anchor.id, {
          anchor,
          nodes: [node],
          onlineCount: node.is_online === 1 ? 1 : 0,
          minRate: rateNum,
        });
      }
    }
    return {
      clusters: Array.from(byId.values()).sort((a, b) => b.nodes.length - a.nodes.length),
      unmappedCount: unmapped,
    };
  }, [nodes]);

  const projected = useMemo(
    () =>
      clusters
        .map((c) => {
          const xy = projection(c.anchor.coord);
          return xy ? { cluster: c, x: xy[0], y: xy[1] } : null;
        })
        .filter((v): v is { cluster: RegionCluster; x: number; y: number } => v !== null),
    [clusters, projection],
  );

  const highlightedIso = useMemo(
    () => new Set(clusters.map((c) => c.anchor.iso).filter((v): v is string => Boolean(v))),
    [clusters],
  );

  const regionLabel = (a: RegionAnchor) => (isZh ? a.labelZh : a.labelEn);

  const labels = useMemo(
    () =>
      placeLabels(
        projected.map((p) => ({
          id: p.cluster.anchor.id,
          x: p.x,
          y: p.y,
          text: `${regionLabel(p.cluster.anchor)} ${p.cluster.onlineCount}/${p.cluster.nodes.length}`,
        })),
      ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [projected, isZh],
  );

  const hub = projected[0] ?? null;
  const arcs = useMemo(() => {
    if (!hub) return [] as { id: string; d: string }[];
    return projected.slice(1).map((p) => ({
      id: p.cluster.anchor.id,
      // Real great-circle route between PoPs, resampled by d3-geo.
      d:
        pathGen({
          type: 'LineString',
          coordinates: [hub.cluster.anchor.coord, p.cluster.anchor.coord],
        }) ?? '',
    }));
  }, [hub, pathGen, projected]);

  const activeCluster = clusters.find((c) => c.anchor.id === selectedRegion) ?? null;
  const focus = projected.find((p) => p.cluster.anchor.id === selectedRegion) ?? null;
  const k = focus ? Math.max(zoom, 2.2) : zoom;
  const cx = focus ? focus.x : VIEW_W / 2;
  const cy = focus ? focus.y : VIEW_H / 2;
  const tx = VIEW_W / 2 - cx * k;
  const ty = VIEW_H / 2 - cy * k;
  const clampedTx = Math.min(0, Math.max(VIEW_W - VIEW_W * k, tx));
  const clampedTy = Math.min(0, Math.max(VIEW_H - VIEW_H * k, ty));
  const transform = `translate(${clampedTx}px, ${clampedTy}px) scale(${k})`;

  return (
    <Glass
      variant="regular"
      className={cn('xb-card relative overflow-hidden rounded-2xl', compact ? 'p-5' : 'p-5 sm:p-6')}
    >
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Globe2 className="h-4.5 w-4.5 text-brand" aria-hidden="true" />
          <h2 className="text-base font-bold text-foreground">{t('node.mapTitle')}</h2>
          <span className="text-xs text-secondary tabular-nums">
            ({clusters.length} {t('node.regionsCount')})
          </span>
        </div>

        <div className="flex items-center gap-1.5">
          {selectedRegion && onSelectRegion && activeCluster && (
            <button
              type="button"
              onClick={() => onSelectRegion(null)}
              className="inline-flex items-center gap-1 rounded-full bg-brand-soft px-2.5 py-1 text-xs font-medium text-brand cursor-pointer"
            >
              <span>{regionLabel(activeCluster.anchor)}</span>
              <X className="h-3.5 w-3.5" />
            </button>
          )}
          {!compact && (
            <div className="flex items-center rounded-full border border-border/70 bg-subtle/40">
              <button
                type="button"
                aria-label="Zoom out"
                disabled={k <= 1}
                onClick={() => setZoom((z) => Math.max(1, z - 0.5))}
                className="rounded-full p-1.5 text-secondary hover:text-foreground disabled:opacity-35 cursor-pointer"
              >
                <Minus className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                aria-label="Reset view"
                onClick={() => {
                  setZoom(1);
                  onSelectRegion?.(null);
                }}
                className="rounded-full p-1.5 text-secondary hover:text-foreground cursor-pointer"
              >
                <RotateCcw className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                aria-label="Zoom in"
                disabled={k >= 4}
                onClick={() => setZoom((z) => Math.min(4, z + 0.5))}
                className="rounded-full p-1.5 text-secondary hover:text-foreground disabled:opacity-35 cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5" />
              </button>
            </div>
          )}
        </div>
      </div>

      <div
        className={cn(
          'relative w-full select-none overflow-hidden rounded-xl',
          compact ? 'aspect-[960/500] max-h-64' : 'aspect-[960/500]',
        )}
      >
        <svg
          viewBox={`0 0 ${VIEW_W} ${VIEW_H}`}
          className="h-full w-full"
          role="img"
          aria-label={t('node.mapTitle')}
        >
          <defs>
            <radialGradient id="xb-map-ocean" cx="50%" cy="45%" r="70%">
              <stop offset="0%" stopColor="color-mix(in srgb, var(--brand) 9%, transparent)" />
              <stop offset="100%" stopColor="color-mix(in srgb, var(--brand) 2%, transparent)" />
            </radialGradient>
          </defs>

          <g
            style={{
              transform,
              transformOrigin: '0 0',
              transition: 'transform 420ms cubic-bezier(0.22, 1, 0.36, 1)',
            }}
          >
            {world ? (
              <>
                <path d={world.sphere} fill="url(#xb-map-ocean)" />
                <path
                  d={world.graticule}
                  fill="none"
                  stroke="color-mix(in srgb, var(--fg-secondary) 12%, transparent)"
                  strokeWidth={0.6}
                  vectorEffect="non-scaling-stroke"
                />
                <path
                  d={world.land}
                  fill="color-mix(in srgb, var(--fg-primary) 9%, transparent)"
                />
                {world.countries
                  .filter((c) => highlightedIso.has(String(c.id)))
                  .map((c) => (
                    <path
                      key={String(c.id)}
                      d={pathGen(c) ?? ''}
                      fill="color-mix(in srgb, var(--brand) 22%, transparent)"
                      stroke="color-mix(in srgb, var(--brand) 55%, transparent)"
                      strokeWidth={0.8}
                      vectorEffect="non-scaling-stroke"
                    >
                      <title>{c.properties?.name}</title>
                    </path>
                  ))}
                <path
                  d={world.borders}
                  fill="none"
                  stroke="color-mix(in srgb, var(--bg-surface) 85%, transparent)"
                  strokeWidth={0.7}
                  vectorEffect="non-scaling-stroke"
                />
                <path
                  d={world.sphere}
                  fill="none"
                  stroke="color-mix(in srgb, var(--brand) 22%, transparent)"
                  strokeWidth={1}
                  vectorEffect="non-scaling-stroke"
                />
              </>
            ) : (
              <rect
                x={0}
                y={0}
                width={VIEW_W}
                height={VIEW_H}
                rx={18}
                className="xb-skeleton"
                fill="color-mix(in srgb, var(--fg-primary) 5%, transparent)"
              />
            )}

            {arcs.map((arc) => (
              <path
                key={`arc-${arc.id}`}
                d={arc.d}
                fill="none"
                stroke="color-mix(in srgb, var(--brand) 60%, transparent)"
                strokeWidth={1.4}
                strokeDasharray="5 5"
                strokeLinecap="round"
                vectorEffect="non-scaling-stroke"
                className="xb-map-arc"
                opacity={
                  selectedRegion && selectedRegion !== arc.id && hub?.cluster.anchor.id !== selectedRegion
                    ? 0.25
                    : 0.9
                }
              />
            ))}

            {projected.map(({ cluster, x, y }) => {
              const { anchor, onlineCount, nodes: rNodes } = cluster;
              const allOnline = onlineCount === rNodes.length;
              const someOnline = onlineCount > 0;
              const selected = selectedRegion === anchor.id;
              const isHover = hovered === anchor.id;
              const color = allOnline
                ? 'var(--success)'
                : someOnline
                  ? 'var(--brand)'
                  : 'var(--warning)';
              const label = labels.get(anchor.id);
              const inv = 1 / k;
              return (
                <g
                  key={anchor.id}
                  role="button"
                  tabIndex={0}
                  aria-label={`${regionLabel(anchor)} ${onlineCount}/${rNodes.length}`}
                  aria-pressed={selected}
                  onClick={() => onSelectRegion?.(selected ? null : anchor.id)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      onSelectRegion?.(selected ? null : anchor.id);
                    }
                  }}
                  onPointerEnter={() => setHovered(anchor.id)}
                  onPointerLeave={() => setHovered(null)}
                  className="cursor-pointer outline-none"
                >
                  <g transform={`translate(${x} ${y}) scale(${inv})`}>
                    {someOnline && (
                      <circle r={9} fill={color} opacity={0.35} className="xb-map-pulse" />
                    )}
                    <circle
                      r={selected || isHover ? 15 : 11}
                      fill={`color-mix(in srgb, ${color} 22%, transparent)`}
                      style={{ transition: 'r 160ms ease-out' }}
                    />
                    <circle
                      r={selected ? 6.5 : 5}
                      fill={color}
                      stroke="var(--bg-surface)"
                      strokeWidth={2}
                    />
                  </g>
                  {label && (
                    <text
                      x={x + (label.x - x) * inv}
                      y={y + (label.y - y) * inv}
                      textAnchor={label.anchor}
                      fill="var(--fg-primary)"
                      fontSize={11 * inv}
                      fontWeight={600}
                      paintOrder="stroke"
                      stroke="color-mix(in srgb, var(--bg-surface) 85%, transparent)"
                      strokeWidth={3 * inv}
                      strokeLinejoin="round"
                      className="pointer-events-none"
                    >
                      {regionLabel(anchor)}
                      <tspan fill="var(--fg-secondary)" fontWeight={500}>
                        {` ${onlineCount}/${rNodes.length}`}
                      </tspan>
                    </text>
                  )}
                </g>
              );
            })}
          </g>
        </svg>
      </div>

      {clusters.length > 0 ? (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          {clusters.map((cluster) => {
            const active = selectedRegion === cluster.anchor.id;
            const healthy = cluster.onlineCount > 0;
            return (
              <button
                key={cluster.anchor.id}
                type="button"
                onClick={() => onSelectRegion?.(active ? null : cluster.anchor.id)}
                onPointerEnter={() => setHovered(cluster.anchor.id)}
                onPointerLeave={() => setHovered(null)}
                className={cn(
                  'inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium tabular-nums transition-colors cursor-pointer',
                  active
                    ? 'border-brand bg-brand-soft text-brand'
                    : 'border-border/75 hover:bg-subtle/55 text-secondary',
                )}
              >
                <span
                  className={cn('h-2 w-2 rounded-full', healthy ? 'bg-success' : 'bg-warning')}
                />
                <span>{regionLabel(cluster.anchor)}</span>
                <span className="text-muted">
                  {cluster.onlineCount}/{cluster.nodes.length}
                </span>
              </button>
            );
          })}
          {unmappedCount > 0 && (
            <span className="inline-flex items-center gap-1 px-2 text-xs text-muted">
              <MapPin className="h-3.5 w-3.5" />
              <span>+{unmappedCount}</span>
            </span>
          )}
        </div>
      ) : (
        <p className="mt-2 text-center text-xs text-secondary">{t('common.empty')}</p>
      )}
    </Glass>
  );
}
