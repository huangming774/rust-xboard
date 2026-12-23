import { useQuery } from '@tanstack/react-query';
import { Copy, Filter, Globe2, RefreshCw, RotateCcw } from 'lucide-react';
import { useMemo, useState } from 'react';
import { apiClient, unwrapRaw } from '@/api/client';
import { classifyNodeRegion, NodeStatusMap } from '@/components/NodeStatusMap';
import { QueryFailure } from '@/components/QueryFailure';
import { Button } from '@/components/ui/button';
import { Card, ContextMenu, Menu, SegmentedControl } from '@/components/ui/controls';
import { SearchField, Select } from '@/components/ui/input';
import { TableRowsSkeleton } from '@/components/ui/skeleton';
import { formatDateTime } from '@/lib/format';
import { cn } from '@/lib/utils';
import { useI18n } from '@/providers/i18n';
import { useToast } from '@/providers/toast';

type NodeViewMode = 'both' | 'map' | 'list';

export function NodesPage() {
  const { locale, t } = useI18n();
  const toast = useToast();
  const isZh = locale.startsWith('zh');

  const [viewMode, setViewMode] = useState<NodeViewMode>('both');
  const [protocolFilter, setProtocolFilter] = useState<string>('ALL');
  const [regionFilter, setRegionFilter] = useState<string | null>(null);
  const [keyword, setKeyword] = useState('');

  const nodesQuery = useQuery({
    queryKey: ['user', 'nodes'],
    queryFn: async () => unwrapRaw(await apiClient.GET('/api/v1/user/server/fetch')),
    refetchInterval: 30_000,
  });

  const nodes = nodesQuery.data?.data ?? [];

  const protocolOptions = useMemo(() => {
    const set = new Set<string>();
    for (const node of nodes) {
      if (node.type) set.add(node.type.toUpperCase());
    }
    const sorted = Array.from(set).sort();
    if (sorted.length === 0) return [];
    return [
      { value: 'ALL', label: t('common.all') },
      ...sorted.map((proto) => ({ value: proto, label: proto })),
    ];
  }, [nodes, t]);

  const filteredNodes = useMemo(() => {
    const kw = keyword.trim().toLowerCase();
    return nodes.filter((node) => {
      if (protocolFilter !== 'ALL' && node.type.toUpperCase() !== protocolFilter) {
        return false;
      }
      if (regionFilter) {
        const region = classifyNodeRegion(node);
        if (region?.id !== regionFilter) return false;
      }
      if (!kw) return true;
      return (
        node.name.toLowerCase().includes(kw) ||
        node.tags.some((tag) => tag.toLowerCase().includes(kw))
      );
    });
  }, [keyword, nodes, protocolFilter, regionFilter]);

  const onlineCount = useMemo(() => nodes.filter((n) => n.is_online === 1).length, [nodes]);

  const copyNodeName = async (name: string) => {
    try {
      await navigator.clipboard.writeText(name);
      toast.success(t('common.copied'));
    } catch {
      // ignore clipboard errors
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-foreground">{t('node.title')}</h1>
          <p className="mt-1 text-sm text-secondary">{t('node.subtitle')}</p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <span className="text-xs font-medium text-secondary tabular-nums">
            {t('node.online')}: <strong className="text-foreground">{onlineCount}</strong> /{' '}
            {nodes.length}
          </span>
          <SegmentedControl
            size="sm"
            aria-label={t('node.mapTitle')}
            value={viewMode}
            onValueChange={setViewMode}
            items={[
              { value: 'both', label: t('node.viewBoth') },
              { value: 'map', label: t('node.viewMap') },
              { value: 'list', label: t('node.viewList') },
            ]}
          />
          <Button
            type="button"
            variant="outline"
            size="sm"
            icon={<RefreshCw />}
            loading={nodesQuery.isFetching}
            onClick={() => void nodesQuery.refetch()}
          >
            <span>{t('common.refresh')}</span>
          </Button>
        </div>
      </div>

      {/* Global Node Status Map */}
      {viewMode !== 'list' && !nodesQuery.isLoading && !nodesQuery.isError && (
        <NodeStatusMap
          nodes={nodes}
          selectedRegion={regionFilter}
          onSelectRegion={setRegionFilter}
        />
      )}

      {/* Filters */}
      {viewMode !== 'map' && (
        <search className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          {protocolOptions.length > 0 ? (
            protocolOptions.length <= 5 ? (
              <div className="min-w-0 xb-segmented-scroll">
                <SegmentedControl
                  aria-label={t('node.protocol')}
                  items={protocolOptions}
                  value={protocolFilter}
                  onValueChange={setProtocolFilter}
                />
              </div>
            ) : (
              <Select
                aria-label={t('node.protocol')}
                className="w-full sm:w-64"
                items={protocolOptions}
                value={protocolFilter}
                onValueChange={(next) => setProtocolFilter(next ?? 'ALL')}
              />
            )
          ) : (
            <div />
          )}

          <div className="w-full sm:w-68 sm:shrink-0">
            <SearchField
              name="keyword"
              enterKeyHint="search"
              value={keyword}
              onValueChange={setKeyword}
              placeholder={t('common.search')}
              aria-label={t('common.search')}
            />
          </div>
        </search>
      )}

      {nodesQuery.isError && !nodesQuery.data ? (
        <QueryFailure query={nodesQuery} />
      ) : nodesQuery.isLoading ? (
        <TableRowsSkeleton rows={6} cols={6} />
      ) : viewMode === 'map' ? null : filteredNodes.length === 0 ? (
        <Card className="rounded-2xl p-10 text-center text-sm text-secondary">
          <p>{t('common.empty')}</p>
          {(protocolFilter !== 'ALL' || regionFilter !== null || keyword.trim() !== '') && (
            <div className="mt-4">
              <Button
                type="button"
                variant="outline"
                size="sm"
                icon={<RotateCcw />}
                onClick={() => {
                  setProtocolFilter('ALL');
                  setRegionFilter(null);
                  setKeyword('');
                }}
              >
                <span>{t('node.clearFilters')}</span>
              </Button>
            </div>
          )}
        </Card>
      ) : (
        <Card className="rounded-2xl">
          <div className="overflow-x-auto rounded-[inherit]">
            <table className="w-full text-start text-sm">
              <thead>
                <tr className="border-b border-border bg-subtle/45 text-xs font-medium text-secondary">
                  <th className="px-5 py-3.5">{t('common.status')}</th>
                  <th className="px-5 py-3.5">{t('node.name')}</th>
                  <th className="px-5 py-3.5">{t('node.protocol')}</th>
                  <th className="px-5 py-3.5">{t('dash.rate')}</th>
                  <th className="px-5 py-3.5">{t('node.tags')}</th>
                  <th className="px-5 py-3.5 text-end">{t('node.lastCheck')}</th>
                  <th className="w-12 px-3 py-3.5" aria-label={t('common.actions')} />
                </tr>
              </thead>
              <tbody className="divide-y divide-border/75 tabular-nums">
                {filteredNodes.map((node) => {
                  const online = node.is_online === 1;
                  const region = classifyNodeRegion(node);
                  const menuItems = [
                    {
                      label: t('node.copyName'),
                      icon: <Copy className="h-4 w-4" />,
                      onSelect: () => void copyNodeName(node.name),
                    },
                    {
                      label: `${t('node.protocol')}: ${node.type.toUpperCase()}`,
                      icon: <Filter className="h-4 w-4" />,
                      onSelect: () => setProtocolFilter(node.type.toUpperCase()),
                    },
                    ...(region
                      ? [
                          {
                            label: `${t('node.mapTitle')}: ${isZh ? region.labelZh : region.labelEn}`,
                            icon: <Globe2 className="h-4 w-4" />,
                            onSelect: () => setRegionFilter(region.id),
                          },
                        ]
                      : []),
                    ...(protocolFilter !== 'ALL' || regionFilter !== null || keyword
                      ? [
                          'separator' as const,
                          {
                            label: t('node.clearFilters'),
                            icon: <RotateCcw className="h-4 w-4" />,
                            onSelect: () => {
                              setProtocolFilter('ALL');
                              setRegionFilter(null);
                              setKeyword('');
                            },
                          },
                        ]
                      : []),
                  ];

                  return (
                    <tr
                      key={`${node.type}-${node.id}`}
                      className="hover:bg-subtle/35 transition-colors duration-150"
                    >
                      <td className="px-5 py-3.5 whitespace-nowrap">
                        <span className="inline-flex items-center gap-2 text-xs font-medium">
                          <span
                            className={cn(
                              'h-2 w-2 rounded-full',
                              online ? 'bg-success' : 'bg-warning',
                            )}
                          />
                          <span className={online ? 'text-success' : 'text-warning'}>
                            {online ? t('node.online') : t('node.offline')}
                          </span>
                        </span>
                      </td>
                      <td className="px-5 py-3.5 font-semibold text-foreground">
                        <ContextMenu aria-label={node.name} items={menuItems}>
                          <span className="block cursor-context-menu py-0.5">{node.name}</span>
                        </ContextMenu>
                      </td>
                      <td className="px-5 py-3.5 text-xs font-semibold text-brand">
                        {node.type.toUpperCase()}
                      </td>
                      <td className="px-5 py-3.5 font-medium text-foreground">
                        {String(node.rate)}x
                      </td>
                      <td className="px-5 py-3.5 text-xs text-secondary">
                        {node.tags.length > 0 ? node.tags.join(' · ') : '—'}
                      </td>
                      <td className="px-5 py-3.5 text-end text-xs text-secondary whitespace-nowrap">
                        {formatDateTime(node.last_check_at)}
                      </td>
                      <td className="px-3 py-3.5 text-end">
                        <Menu aria-label={node.name} align="end" items={menuItems} />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </Card>
      )}
    </div>
  );
}
