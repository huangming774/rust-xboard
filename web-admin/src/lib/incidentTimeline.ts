import type { Schemas } from '../api/client';

export type Metric = 'cpu' | 'memory' | 'disk' | 'rx' | 'tx';
type Sample = Schemas['IncidentSample'];
export const minute = 60_000;
const day = 1440 * minute;

export function incidentWindow(incident: Schemas['Incident'], offset: number, now: number) {
  const origin = Math.floor(Date.parse(incident.opened_at) / minute) * minute - 30 * minute;
  const finish = incident.closed_at ? Math.min(now, Date.parse(incident.closed_at) + 30 * minute) : now;
  const pages = Math.max(1, Math.ceil((finish - origin) / day));
  const page = Math.max(0, Math.min(pages - 1, offset));
  const start = origin + page * day;
  return { page, pages, start: new Date(start).toISOString(), end: new Date(Math.min(start + day, finish)).toISOString() };
}

// The API returns a complete minute grid. Connect consecutive observations only
// within their original cadence. Retain single points and genuine zeroes.
export function seriesPath(samples: Sample[], key: Metric, max: number) {
  const bandwidth = key === 'rx' || key === 'tx';
  const xStep = 1000 / Math.max(1, samples.length - 1);
  let last = -1;
  let previousCadence = 0;
  let path = '';
  for (const [i, sample] of samples.entries()) {
    const value = sample[key];
    if (value == null) continue;
    const cadence = (bandwidth ? sample.averaged : sample.source !== 'history') ? 5 : 1;
    const connects = last >= 0 && i - last === Math.min(previousCadence, cadence);
    const x = (i * xStep).toFixed(2);
    const y = (100 - Math.min(100, Math.max(0, value / max * 100))).toFixed(2);
    path += (connects ? 'L' : 'M') + x + ' ' + y + (connects ? '' : 'h0.01');
    previousCadence = cadence;
    last = i;
  }
  return path;
}
