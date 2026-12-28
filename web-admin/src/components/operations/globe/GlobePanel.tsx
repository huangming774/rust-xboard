import { Expand, MapPin, Minimize, Orbit, PencilLine, Radio, TriangleAlert } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { Schemas } from '@/api/client';
import { groupSites, locate, type LiveNode } from '@/lib/globe';
import { NodeLoad } from '../ServiceInspector';
import { GlobeCanvas } from './GlobeCanvas';
import { LocationEditor } from './LocationEditor';
import './globe.css';

interface Props {
  nodes?: LiveNode[];
  incidents?: Schemas['Incident'][];
  selected?: LiveNode;
  choose: (id: number) => void;
  demo: boolean;
  setDemo: (on: boolean) => void;
  updated: number;
  stale: boolean;
}

// Deliberately client-side only. Samples never enter the live query or incident totals.
function preview(): LiveNode[] {
  const names = ['新加坡', '东京', '香港', '悉尼', '迪拜', '孟买', '首尔', '法兰克福', '洛杉矶',
    '伦敦', '多伦多', '开普敦', '圣保罗', '胡志明市', '西雅图', '赫尔辛基', '奥克兰', '雅加达'];
  return names.map((name, i) => ({
    name: name + ' · ' + String(i + 1).padStart(2, '0'), id: i + 1, averaged: false,
    online: i !== 8, initializing: false, issue: i === 1 ? 'CPU 过高' : i === 8 ? '心跳中断' : null,
    cpu: i === 1 ? 94.6 : 32.6 + i * 23 % 54, memory: 54.8 + i * 13 % 31, disk: 41.2 + i * 17 % 37,
    rx: (82.7 - i * 19 % 72) * 1048576, tx: (126.4 - i * 17 % 115) * 1048576,
    sample_at: Math.floor(Date.now() / 1000),
    ...(i === 8 ? { sample_at: null, rx: null, tx: null } : {}),
  }));
}

function coords(lat: number, lon: number) {
  return Math.abs(lat).toFixed(2) + '°' + (lat < 0 ? 'S' : 'N') + '  ' + Math.abs(lon).toFixed(2) + '°' + (lon < 0 ? 'W' : 'E');
}

export function GlobePanel({ nodes, incidents, selected, choose, demo, setDemo, updated, stale }: Props) {
  const [sample, setSample] = useState(1);
  const [expanded, setExpanded] = useState(false);
  const [editing, setEditing] = useState<number>();
  const modal = useRef<HTMLDialogElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const [native, setNative] = useState(false);
  useEffect(() => {
    const sync = () => setNative(document.fullscreenElement === panel.current);
    document.addEventListener('fullscreenchange', sync);
    return () => document.removeEventListener('fullscreenchange', sync);
  }, []);
  useEffect(() => {
    if (!expanded) return;
    const dialog = modal.current!;
    dialog.showModal();
    return () => dialog.close();
  }, [expanded]);
  async function enlarge() {
    if (native) await document.exitFullscreen();
    else if (expanded) setExpanded(false);
    else {
      try { await panel.current!.requestFullscreen(); }
      catch { setExpanded(true); }
    }
  }
  const visibleNodes = useMemo(() => demo ? preview() : nodes, [demo, nodes, updated]);
  const unresolved = useMemo(() => new Set(demo ? [] : incidents?.filter(i => !i.closed_at).map(i => i.server_id)), [incidents, demo]);
  const { sites, missing } = useMemo(() => groupSites(visibleNodes ?? [], unresolved), [visibleNodes, unresolved]);
  const node = demo ? visibleNodes?.find(n => n.id === sample) : selected;
  const focus = sites.find(s => s.nodes.some(n => n.id === node?.id));
  const position = node && locate(node);
  const pick = (id: number) => { setEditing(undefined); if (demo) setSample(id); else choose(id); };
  const problems = visibleNodes?.filter(n => n.issue || unresolved.has(n.id)) ?? [];
  const problemIndex = problems.findIndex(n => n.id === node?.id);
  const nextProblem = problems.length ? problems[(problemIndex + 1) % problems.length] : undefined;
  const missingNode = missing ? visibleNodes?.find(n => !locate(n)) : undefined;
  const large = native || expanded;
  const toggleDemo = () => { setEditing(undefined); setSample(1); setDemo(!demo); };
  const fullLabel = large ? '退出全屏' : '全屏查看';
  const view = <div className="geo-panel" ref={panel} data-large={large} data-demo={demo}>
    <div className="geo-tools">
      {large && <h2>全球节点</h2>}
      {demo && <span className="geo-demo">模拟数据</span>}
      {large && !demo && <span className={stale || !nodes ? 'ops-error' : 'ops-ok'}>
        {!nodes ? '数据不可用' : stale ? '刷新失败' : '更新于 ' + new Date(updated).toLocaleTimeString()}
      </span>}
      <button type="button" aria-pressed={demo} onClick={toggleDemo}><Orbit />{demo ? '退出演示' : '演示'}</button>
      <button type="button" aria-label={fullLabel} title={fullLabel} onClick={() => void enlarge()}>{large ? <Minimize /> : <Expand />}</button>
    </div>
    <div className="geo-body">
      <div className="geo-atlas">
        <div className="geo-count">
          <span><Radio size={15} />{visibleNodes ? sites.length + ' 个地点' : '暂无数据'}</span>
          {visibleNodes && <span>{visibleNodes.length - missing} 个节点已定位</span>}
          {missingNode && <button type="button" onClick={() => pick(missingNode.id)}>{missing} 个待定位</button>}
        </div>
        <GlobeCanvas sites={sites} selectedId={node?.id} focus={focus} pick={pick}
          showTraffic={!!node?.online && (demo || !stale)} />
        <div className="geo-key">
          <span className="ops-ok">在线</span><span className="ops-warning">待确认</span><span className="ops-error">异常</span>
        </div>
      </div>
      <div className="ops-inspector geo-inspector" aria-label="地图节点详情" role="region">
        {node && editing === node.id && !demo ?
          <LocationEditor key={node.id} node={node} close={() => setEditing(undefined)} /> : <>
          {node && <div className="geo-position">
            <MapPin size={18}/>
            <div>
              <strong>{position?.label ?? '未定位'}</strong>
              {position && <span>{demo ? '演示' : node.location ? '已标记' : '名称推测'}</span>}
              <p>{position ? coords(position.latitude, position.longitude) : '请设置地点和坐标以在地图上显示'}</p>
            </div>
            {!demo && <button type="button" title="设置节点位置" onClick={() => { choose(node.id); setEditing(node.id); }}><PencilLine />{node.location ? '修改' : '定位'}</button>}
          </div>}
          <NodeLoad node={node} nodes={visibleNodes} chooseNode={pick} pending={!!node && unresolved.has(node.id)} />
          {!node && nodes && <button type="button" className="geo-preview" onClick={toggleDemo}><Orbit />预览模拟流量</button>}
          {!!problems.length && <div className="geo-problems">
            <TriangleAlert size={15} />
            <span>{problems.length} 个异常或待恢复</span>
            {nextProblem && nextProblem.id !== node?.id && <button type="button" onClick={() => pick(nextProblem.id)}>
              {problemIndex >= 0 ? '下一处' : '查看异常'}
            </button>}
          </div>}
        </>}
      </div>
    </div>
    <div className="geo-foot">
      <span>拖动旋转 · 点击标记查看节点</span>
      <span>{!sites.length ? '可通过城市名自动识别或手动标记位置' :
        !demo && stale ? '刷新失败，已暂停流量飞线' :
        !focus || !node?.online ? '选中已定位的在线节点以查看飞线' :
        !sites.some(s => s !== focus && (s.rx || s.tx)) ? '等待其他地点的有效带宽数据' :
        <>飞线示意其他地点的<b>入站</b>和<b>出站</b>带宽，不代表真实路由</>}</span>
    </div>
  </div>;
  return expanded ? <dialog ref={modal} className="geo-dialog" aria-label="全球节点大屏" onCancel={() => setExpanded(false)}>{view}</dialog> : view;
}
