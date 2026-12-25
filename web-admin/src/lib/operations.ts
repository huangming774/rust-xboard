import type { Schemas } from '../api/client';

export type Operations = Schemas['OperationsOverview'];
export type Service = 'nodes' | 'postgres' | 'redis';
export type Tone = 'ok' | 'warning' | 'error' | 'idle';
type Incident = Schemas['Incident'];

export function freshLoad(node: Schemas['LiveNode'], now: number) {
  return node.sample_at != null && node.sample_at >= now - 600;
}

export function nodeStatus(node: Schemas['LiveNode'], unresolved: boolean) {
  if (node.issue) return node.issue;
  if (node.initializing) return '等待上报';
  if (!node.online) return '心跳延迟';
  return unresolved ? '待确认恢复' : '在线';
}

export function serviceHealth(data: Operations): Record<Service, Tone> {
  const nodes = data.details?.nodes;
  const nodesState = !nodes?.length ? 'idle' : nodes.some((n) => n.issue) ? 'error'
    : nodes.some((n) => !n.online) || data.details?.incidents.some((i) => !i.closed_at) ? 'warning' : 'ok';
  return {
    nodes: nodesState,
    postgres: data.postgres_ms == null ? 'error' : 'ok',
    redis: data.redis_state === 'disabled' ? 'idle' : data.redis_ms == null ? 'error' : 'ok',
  };
}

export interface IncidentSnapshot {
  newest: number;
  active: Set<number>;
}

// All monitoring windows include active incidents. Older closed incidents may
// reappear when the range changes and must not produce recovery notifications.
export function incidentChanges(previous: IncidentSnapshot | null, incidents: Incident[]) {
  const snapshot: IncidentSnapshot = { newest: previous?.newest ?? 0, active: new Set() };
  const opened: Incident[] = [];
  const recovered: Incident[] = [];
  for (const item of incidents) {
    snapshot.newest = Math.max(snapshot.newest, item.id);
    if (!item.closed_at) {
      snapshot.active.add(item.id);
      if (previous && item.id > previous.newest) opened.push(item);
    } else if (previous?.active.has(item.id) && item.resolution === '已恢复') {
      recovered.push(item);
    }
  }
  return { snapshot, opened, recovered };
}
