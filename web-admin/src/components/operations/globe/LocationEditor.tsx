import { useMutation, useQueryClient } from '@tanstack/react-query';
import { MapPin } from 'lucide-react';
import { useState } from 'react';
import { adminPathParams, apiClient, unwrapEnvelope } from '@/api/client';
import { cities, locate, type LiveNode, type Position } from '@/lib/globe';

export function LocationEditor({ node, close }: { node: LiveNode; close: () => void }) {
  const point = locate(node);
  const [label, setLabel] = useState(point?.label ?? '');
  const [lat, setLat] = useState(point?.latitude.toString() ?? '');
  const [lon, setLon] = useState(point?.longitude.toString() ?? '');
  const cache = useQueryClient();
  const save = useMutation({
    mutationFn: async (position: Position | null) => unwrapEnvelope(await apiClient.POST('/api/v2/{secure_path}/system/nodeLocation', {
      params: { path: adminPathParams() }, body: { server_id: node.id, position, clear: position === null },
    })),
    onSuccess: async () => {
      await cache.invalidateQueries({ queryKey: ['admin', 'operations'] });
      close();
    },
  });
  return <form className="geo-editor" onSubmit={e => {
    e.preventDefault();
    if (label.trim() && !save.isPending) save.mutate({ label: label.trim(), latitude: Number(lat), longitude: Number(lon) });
  }}>
    <h3><MapPin size={16} />标记节点位置</h3>
    <strong>{node.name} · #{node.id}</strong>
    <label>常用城市
      <select value="" onChange={e => {
        const match = cities.find(c => c.label === e.target.value);
        if (match) { setLabel(match.label); setLat(String(match.latitude)); setLon(String(match.longitude)); }
      }}>
        <option value="">选择城市以填入坐标</option>
        {cities.map(c => <option key={c.label} value={c.label}>{c.label}</option>)}
      </select>
    </label>
    <label>地点名称<input required maxLength={40} value={label} onChange={e => setLabel(e.target.value)} placeholder="如 东京" /></label>
    <div className="geo-fields">
      <label>纬度（北纬为正）<input type="number" step="any" required min={-90} max={90} value={lat} placeholder="−90 ～ 90" onChange={e => setLat(e.target.value)} /></label>
      <label>经度（东经为正）<input type="number" step="any" required min={-180} max={180} value={lon} placeholder="−180 ～ 180" onChange={e => setLon(e.target.value)} /></label>
    </div>
    {save.isError && <p role="alert" className="ops-error">{save.error.message || '位置保存失败'}</p>}
    <div className="geo-actions">
      {node.location && <button type="button" disabled={save.isPending} onClick={() => save.mutate(null)}>恢复自动识别</button>}
      <button type="button" disabled={save.isPending} onClick={close}>取消</button>
      <button type="submit" disabled={save.isPending || !label.trim()}>保存位置</button>
    </div>
  </form>;
}
