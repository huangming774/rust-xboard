import assert from 'node:assert/strict';
import test from 'node:test';
import { camera, cities, groupSites, locate, wrap, type LiveNode } from '../src/lib/globe.ts';

const node: LiveNode = { id: 1, name: '东京 01', online: true, initializing: false, averaged: false, rx: 109, tx: 201 };

test('local hints are unique, manual positions win, and ambiguous names stay unplaced', () => {
  for (const c of cities) assert.equal(locate({name:c.label})?.label, c.label);
  assert.equal(locate({name: 'VIP-HKG-01'})?.label, '香港');
  assert.equal(locate({name: 'Tokyo ③'})?.label, '东京');
  assert.equal(locate({name: '日本'})?.label, undefined);
  assert.equal(locate({name: '香港 → Tokyo'})?.label, undefined);
  assert.equal(locate({name: 'hosting'})?.label, undefined);
  const location = { label: '原点', longitude: 0, latitude: 0 };
  assert.deepEqual(locate({...node, location}), location);
});

test('co-located sites keep all nodes, highest severity and maxima rather than double-counting the same machine', () => {
  const second = { ...node, name:'东京 02', id: 2 };
  const { sites, missing } = groupSites([node, second, {...node,id:3,name:'Edge'}], new Set([2]));
  assert.equal(missing, 1);
  assert.equal(sites.length, 1);
  assert.equal(sites[0].nodes.length, 2);
  assert.equal(sites[0].health, 'warning');
  assert.equal(sites[0].rx, 109);
  assert.equal(sites[0].tx, 201);
  assert.equal(groupSites([{ ...node, issue:'CPU 过高' }, second], new Set([2])).sites[0].health, 'error');
});

test('offline and missing samples do not animate traffic', () => {
  const { sites } = groupSites([{...node, online:false}, {...node, id:2, rx:undefined, tx:null}], new Set());
  assert.deepEqual([sites[0].rx, sites[0].tx], [0,0]);
  assert.equal(groupSites([node], new Set()).sites[0].health,'ok');
});

test('spherical projection respects longitude wrap, hemisphere occlusion and the elevated limb', () => {
  const project = camera([0, 0], 100, 150, 170);
  assert.deepEqual(project([0,0]), {x:150, y:170, z:1, visible:true});
  assert.equal(project([180,0]).visible, false);
  assert.equal(project([100,0]).visible, false);
  assert.equal(project([100,0], 1.2).visible, true);
  assert.equal(project([90,0]).x, 250);
  assert.equal(project([0,90]).y, 70);
  assert.equal(wrap(179 - (-179)), -2);
  assert.equal(wrap(-179 - 179), 2);
  const sydney = camera([151.21,-33.87], 100, 0,0)([151.21,-33.87]);
  assert.ok(Math.abs(sydney.x) + Math.abs(sydney.y) < 0.0001 && sydney.visible);
});
