import { Link } from '@tanstack/react-router';
import { ArrowDownLeft, ArrowUpRight, ChevronDown, ChevronRight, Cpu, Database, HardDrive, Layers3, MemoryStick, Server } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { Schemas } from '@/api/client';
import { formatBytes } from '@/lib/format';
import { freshLoad, nodeStatus, type Operations, type Service } from '@/lib/operations';

interface Props {
  data: Operations;
  selected: Service;
  node?: Schemas['LiveNode'];
  chooseNode: (id: number) => void;
  updated: number;
}

const clock = (at: number) => new Date(at).toLocaleTimeString('zh-CN', { hour12: false });
const speed = (n?: number | null) => n == null ? '—' : formatBytes(n) + '/s';

function Meter({ value }: { value?: number | null }) {
  const pct = value == null ? 0 : Math.max(0, Math.min(value, 100));
  return <div className="ops-meter" aria-hidden="true">
    <span style={{ width: pct + '%' }} data-hot={pct >= 90} />
  </div>;
}

export function NodeLoad({ nodes, node, chooseNode, pending }: Pick<Props, 'node' | 'chooseNode'> & {
  nodes?: Schemas['LiveNode'][]; pending: boolean;
}) {
  if (!node || !nodes) return <div className="ops-empty">
    <div className="ops-empty-icon"><Server size={22} /></div>
    <div>
      <h3>{nodes ? '暂无启用的节点' : '暂时无法读取节点'}</h3>
      <p>{nodes ? '启用节点后可查看负载和带宽' : '请检查 PostgreSQL 连接。'}</p>
    </div>
    {nodes && <Link to="/nodes">前往节点管理<ChevronRight size={14} /></Link>}
  </div>;
  const fresh = freshLoad(node, Date.now() / 1000);
  return <>
    <div className="ops-line">
      <h3><Server size={16} />节点负载</h3>
      <label className="ops-target">
        <span>{node.name}</span><ChevronDown size={15} />
        <select value={node.id} aria-label="查看节点负载" onChange={(event) => chooseNode(Number(event.target.value))}>
          {nodes.map((n) => <option key={n.id} value={n.id}>{n.name} · #{n.id}</option>)}
        </select>
      </label>
    </div>
    <div className="ops-line ops-subline">
      <span className={node.issue ? 'ops-error' : node.online && !pending ? 'ops-ok' : 'ops-warning'}>
        {nodeStatus(node, pending)}
      </span>
      <span>{node.sample_at ? (fresh ? '采样 ' : '样本已过期 · ') + clock(node.sample_at * 1000) : '暂无资源样本'}</span>
    </div>
    <div className="ops-meters">
      {([['CPU', Cpu, node.cpu], ['内存', MemoryStick, node.memory], ['磁盘', HardDrive, node.disk]] as const)
        .map(([name, Icon, measurement]) => {
          const value = fresh ? measurement : null;
          return <div key={name}>
            <span><Icon size={15} />{name}</span>
            <Meter value={value} />
            <strong className={value != null && value >= 90 ? 'ops-error' : ''}>{value == null ? '—' : value.toFixed(1) + '%'}</strong>
          </div>;
        })}
    </div>
    <div className="ops-speeds">
      <div><span><ArrowDownLeft size={16} />入站{node.averaged ? '均速' : '带宽'}</span><b>{speed(node.rx)}</b></div>
      <div><span><ArrowUpRight size={16} />出站{node.averaged ? '均速' : '带宽'}</span><b>{speed(node.tx)}</b></div>
    </div>
  </>;
}

type Probe = { at: number; postgres?: number | null; redis?: number | null };

function ProbeHistory({ history, name }: { history: Probe[]; name: 'postgres' | 'redis' }) {
  const max = Math.max(0.01, ...history.map((p) => p[name] ?? 0));
  return <div className="ops-history">
    <div className="ops-line"><span>本页探测记录</span><span>最近 {history.length} 次</span></div>
    <div className="ops-bars">
      {history.map((sample) => {
        const ms = sample[name];
        const label = clock(sample.at) + ' · ' + (ms == null ? '无读数' : ms.toFixed(2) + ' ms');
        return <span key={sample.at} title={label} aria-label={label} role="img" data-missing={ms == null}
          style={{ height: ms == null ? 3 : Math.max(6, ms / max * 100) + '%' }} />;
      })}
    </div>
  </div>;
}

export function ServiceInspector(props: Props) {
  const { data, selected, updated } = props;
  const [history, setHistory] = useState<Probe[]>([]);
  useEffect(() => {
    setHistory((last) => last.some((point) => point.at >= updated) ? last :
      [...last.slice(-19), { at: updated, postgres: data.postgres_ms, redis: data.redis_ms }]);
  }, [data.postgres_ms, data.redis_ms, updated]);

  const pg = selected === 'postgres';
  const latency = pg ? data.postgres_ms : data.redis_ms;
  const off = !pg && data.redis_state === 'disabled';
  const busy = Math.max(0, data.pool_size - data.pool_idle);
  return (
    <section id="ops-inspector" className="ops-inspector" aria-label="服务详情">
      {selected === 'nodes' ? <NodeLoad {...props} nodes={data.details?.nodes}
        pending={!!data.details?.incidents.some((i) => i.server_id === props.node?.id && !i.closed_at)} /> : <>
        <div className="ops-line">
          <h3>{pg ? <Database size={17} /> : <Layers3 size={17} />}
            {pg ? 'PostgreSQL' : data.redis_cluster ? 'Redis Cluster' : 'Redis'}
          </h3>
          <span className={off ? 'ops-idle' : latency == null ? 'ops-error' : 'ops-ok'}>
            {off ? '未启用' : latency == null ? '连接异常' : '连接正常'}
          </span>
        </div>
        <div className="ops-latency">
          <span>{pg ? '查询耗时' : 'PING 耗时'}</span>
          <b>{latency == null ? '—' : latency.toFixed(2)}{latency != null && <small> ms</small>}</b>
        </div>
        {pg ? <>
          <div className="ops-line"><span>连接池占用</span><strong>{busy} / {data.pool_limit}</strong></div>
          <Meter value={data.pool_limit ? busy / data.pool_limit * 100 : null} />
          <p>已建立 {data.pool_size} 个连接，当前空闲 {data.pool_idle} 个。</p>
        </> : <>
          <p>{off ? '当前没有启用 Redis 缓存。' : data.redis_state === 'fallback'
            ? '缓存连接中断，系统已回退到 PostgreSQL。' : latency == null
            ? '本次探测未收到有效响应，请检查缓存连接。' : (data.redis_cluster ? '集群' : '单机') + '缓存已连接。'}</p>
          <Link to="/settings">管理 Redis 缓存 ↗</Link>
        </>}
        {off ? <p>启用缓存后可在这里查看连接延迟。</p> : <ProbeHistory history={history} name={selected} />}
      </>}
    </section>
  );
}
