import assert from 'node:assert/strict';
import test from 'node:test';
import { freshLoad, incidentChanges, nodeStatus, serviceHealth, type Operations } from '../src/lib/operations.ts';

const node = {
  id: 8, name: 'Tokyo', online: true, initializing: false, averaged: true, sample_at: 1000, cpu: 93,
};
const fault = {
  id: 10, server_name: node.name, server_id: node.id, reason: 'CPU 过高', opened_at: '2026-01-01T00:00:00Z',
};
const restored = { ...fault, resolution: '已恢复', closed_at: '2026-01-01T00:10:00Z' };

test('a fresh incident and its confirmed recovery notify once across refreshes', () => {
  const initial = incidentChanges(null, []);
  const first = incidentChanges(initial.snapshot, [fault]);
  assert.deepEqual(first.opened, [fault]);
  const repeat = incidentChanges(first.snapshot, [fault]);
  assert.deepEqual(repeat.opened, []);
  const next = incidentChanges(repeat.snapshot, [restored]);
  assert.deepEqual(next.recovered, [restored]);
  assert.deepEqual(incidentChanges(next.snapshot, [restored]).recovered, []);
});

test('initial history, older windows, disabled nodes and changed reasons do not announce recovery', () => {
  const first = incidentChanges(null, [fault]);
  assert.deepEqual(first.opened, []);
  const older = { ...restored, id: 2 };
  assert.deepEqual(incidentChanges(first.snapshot, [fault, older]).recovered, []);
  for (const resolution of ['节点已停用或删除', '异常类型变更']) {
    assert.deepEqual(incidentChanges(first.snapshot, [{ ...restored, resolution }]).recovered, []);
  }
});

test('only fresh resource readings are shown and unresolved incidents remain visible', () => {
  assert.equal(freshLoad(node, 1600), true);
  assert.equal(freshLoad(node, 1601), false);
  assert.equal(freshLoad({ ...node, sample_at: null }, 1000), false);
  assert.equal(nodeStatus(node, true), '待确认恢复');
  assert.equal(nodeStatus({ ...node, issue: fault.reason }, true), fault.reason);
  assert.equal(nodeStatus({ ...node, online: false, initializing: true }, false), '等待上报');
});

test('service states distinguish absent data, unavailable PostgreSQL, disabled Redis and cache fallback', () => {
  const empty: Operations = {
    pool_idle: 0, pool_size: 0, pool_limit: 8, redis_cluster: false, redis_state: 'disabled', routes: [],
  };
  assert.deepEqual(serviceHealth(empty), { nodes: 'idle', postgres: 'error', redis: 'idle' });
  const details = {
    nodes: [node], availability: [], incidents: [], failed: [], queues: [],
    telegram: false, webhook: false, email: false,
  };
  const live = { ...empty, details, postgres_ms: 0, redis_state: 'active', redis_ms: 0.5 };
  assert.deepEqual(serviceHealth(live), { nodes: 'ok', postgres: 'ok', redis: 'ok' });
  assert.equal(serviceHealth({ ...live, redis_state: 'fallback', redis_ms: null }).redis, 'error');
  assert.equal(serviceHealth({ ...live, details: { ...details, incidents: [fault] } }).nodes, 'warning');
  assert.equal(serviceHealth({ ...live, details: { ...details, nodes: [{ ...node, issue: fault.reason }] } }).nodes, 'error');
});
