import assert from 'node:assert/strict';
import test from 'node:test';
import { incidentWindow, minute, seriesPath } from '../src/lib/incidentTimeline.ts';

test('window spans local midnight and pages long incidents in absolute time', () => {
  const incident = { id: 1, server_name: 'test', server_id: 2, reason: 'CPU', opened_at: '2026-12-20T00:05:22+08:00' };
  const now = Date.parse('2026-12-22T00:00:00+08:00');
  const first = incidentWindow(incident, 0, now);
  const last = incidentWindow(incident, 100, now);
  assert.equal(first.start, '2026-12-19T15:35:00.000Z');
  assert.equal(first.pages, 3);
  assert.equal(Date.parse(first.end) - Date.parse(first.start), 1440 * minute);
  assert.equal(Date.parse(last.end), now);
  const closed = incidentWindow({ ...incident, closed_at: '2026-12-20T00:20:00+08:00' }, 0, now);
  assert.equal(closed.end, '2026-12-19T16:50:00.000Z');
});

test('chart preserves zero and breaks missing samples for each measurement cadence', () => {
  const samples = Array.from({ length: 16 }, (_, i) => ({
    at: new Date(i * minute).toISOString(), averaged: true, source: 'node',
    rx: [0, 5, 15].includes(i) ? i : null,
    cpu: i < 2 || i === 6 ? i : null,
  }));
  const bandwidth = seriesPath(samples, 'rx', 15);
  assert.match(bandwidth, /^M0.00 100.00/);
  assert.equal(bandwidth.match(/M/g)?.length, 2);
  assert.equal(bandwidth.match(/L/g)?.length, 1);
  const cpu = seriesPath(samples.map((s) => ({ ...s, source: 'history' })), 'cpu', 100);
  assert.equal(cpu.match(/M/g)?.length, 2);
  assert.equal(seriesPath(samples, 'disk', 100), '');
});
