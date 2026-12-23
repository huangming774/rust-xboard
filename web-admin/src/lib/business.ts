import type { Schemas } from '@/api/client';
import { centsToYuanString } from '@/lib/format';
import { downloadTextFile } from '@/lib/utils';

type Report = Schemas['BusinessReport'];

export function businessTotals(data: Report, start: string) {
  // Pre-upgrade log rotation may have removed statistics older than 60 days.
  const trafficSince = new Date(Date.parse(data.summary.tracking_since) - 59 * 86400000).toISOString().slice(0, 10);
  const revenue = data.trend.reduce((sum, p) => sum + p.revenue, 0);
  const orders = data.trend.reduce((sum, p) => sum + p.orders, 0);
  const bytes = data.nodes.reduce((sum, n) => sum + n.bytes, 0);
  const cost = data.entries.reduce((sum, n) => sum + n.amount, 0);
  const missing = data.nodes.filter((n) => n.cost == null).length;
  // Allocate integer cents by cumulative share so that node estimates sum to receipts.
  const covered = start >= trafficSince;
  let volume = 0;
  let allocated = 0;
  const nodes = data.nodes.map((node) => {
    volume += node.bytes;
    const target = bytes > 0 ? Math.round(revenue * (volume / bytes)) : 0;
    const share = covered && bytes > 0 ? target - allocated : null;
    allocated = target;
    return { ...node, share, profit: share != null && node.cost != null ? share - node.cost : null };
  });
  return { revenue, orders, cost, missing, nodes, covered, trafficSince };
}

function cell(raw: string | number) {
  const value = typeof raw === 'string' && /^[\s\u0000-\u001f]*[=+@-]/.test(raw) ? "'" + raw : String(raw);
  return '"' + value.replaceAll('"', '""') + '"';
}

export function exportBusiness(data: Report, start: string, end: string, grain: string) {
  const totals = businessTotals(data, start);
  const s = data.summary;
  const amount = (n?: number | null) => n == null ? '' : Number(centsToYuanString(n));
  const rate = (n: number, d: number) => d ? (100 * n / d).toFixed(2) + '%' : '';
  const rows: (string | number)[][] = [
    ['起始日 UTC', start, '结束日 UTC', end, '币种', data.symbol, '周期', grain],
    ['实收', amount(totals.revenue), '已录入成本', amount(totals.cost), '实收减已录成本', amount(totals.revenue - totals.cost), '未录成本节点数',totals.missing],
    ['注册', s.registrations, '注册后付费', s.converted, '转化率', rate(s.converted, s.registrations), '新增付费', s.first_payers],
    ['到期',s.due,'续费',s.renewed,'续费率',rate(s.renewed,s.due),'流失率',rate(s.due-s.renewed,s.due),'追踪始于',s.tracking_since],
    ['未来七天到期用户',s.expiring], [],
    ['周期起点 UTC', '实收', '付费订单'],
    ...data.trend.map((p) => [p.day, amount(p.revenue), p.orders]), [],
    ['套餐 ID', '套餐', '销量', '实收'],
    ...data.plans.map((p) => [p.id, p.name, p.orders, amount(p.revenue)]), [],
    ['渠道 ID', '支付渠道', '发起订单', '成功订单', '成功率'],
    ...data.channels.map((p) => [p.id, p.name, p.attempts, p.paid, rate(p.paid, p.attempts)]), [],
    ['节点流量覆盖起始日 UTC',totals.trafficSince,totals.covered ? '区间在覆盖范围内' : '区间包含历史缺口，暂停按节点分摊'],
    ['节点 ID','节点','流量（字节）','成本','按流量分摊实收','估算毛利'],
    ...totals.nodes.map((n) => [n.id,n.name,totals.covered ? n.bytes : '',amount(n.cost),amount(n.share),amount(n.profit)]), [],
    ['节点 ID','入账日 UTC','当日成本'],
    ...data.entries.map((e) => [e.server_id, e.booked_on, amount(e.amount)]),
  ];
  downloadTextFile('运营报表-' + start + '-' + end + '.csv', '\uFEFF' + rows.map((row) => row.map(cell).join(',')).join('\r\n'));
}
