/**
 * Zoho Projects time logs → hours logged per person this month (for HR utilisation).
 * Uses the portal-wide v3 endpoint: GET /api/v3/portal/{portal}/timelogs?start_date&end_date&module={"type":"task"}
 * (100 logs a page). Needs the ZohoProjects.timesheets.READ scope (Settings → Reconnect Zoho Projects).
 */
import { fetchJson } from '@/server/integrations/shared';
import { zohoAccessToken } from '@/server/integrations/zoho-oauth';
import { zohoProjectsPortals, apiBase } from '@/server/integrations/zoho-projects';

export interface PersonHours { name: string; email?: string; logged: number; billable: number; days: number }

const str = (v: unknown) => String(v ?? '').trim();
/** "06:11" → 6.18 h */
const hours = (v: unknown) => {
  const m = str(v).match(/^(\d+):(\d{2})$/);
  if (m) return Number(m[1]) + Number(m[2]) / 60;
  const x = Number(v);
  return Number.isFinite(x) ? x : 0;
};
export const nameKey = (v: unknown) => str(v).toLowerCase().replace(/[^a-z]/g, '');

/** Hours per person between two dates (YYYY-MM-DD, inclusive), across every portal and log type. */
export async function fetchTimeLogs(from: string, to: string): Promise<Map<string, PersonHours>> {
  const token = await zohoAccessToken('projects');
  const portals = await zohoProjectsPortals(token);
  const out = new Map<string, PersonHours & { dates: Set<string> }>();
  const types = (process.env.ZOHO_TIMELOG_TYPES || 'task,general,issue').split(',').map((t) => t.trim()).filter(Boolean);
  const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86400_000).toISOString().slice(0, 10);
  // One week per request (Zoho returns only ~15 days of a longer range); each log counted once by id.
  const windows: [string, string][] = [];
  for (let a = from; a <= to; a = addDays(a, 7)) { const b = addDays(a, 6); windows.push([a, b < to ? b : to]); }
  const seen = new Set<string>();
  for (const portal of portals) {
    for (const [wa, wb] of windows) for (const type of types) {
      for (let page = 1; page <= 50; page++) {
        const qs = new URLSearchParams({ start_date: wa, end_date: wb, module: JSON.stringify({ type }), page: String(page), per_page: '100' });
        let body: any;
        try {
          body = await fetchJson(`${await apiBase()}/api/v3/portal/${portal.id}/timelogs?${qs}`, { headers: { Authorization: `Zoho-oauthtoken ${token}` } });
        } catch (e) {
          if (type !== 'task') break; // general / issue logs are optional
          throw e;
        }
        for (const day of body?.time_logs ?? []) {
          for (const l of day.log_details ?? []) {
            const lid = str(l.id);
            if (lid) { if (seen.has(lid)) continue; seen.add(lid); }
            const ld = str(l.date ?? day.date).slice(0, 10);
            if (ld && (ld < from || ld > to)) continue;
            const name = str(l.owner?.name) || [str(l.owner?.first_name), str(l.owner?.last_name)].filter(Boolean).join(' ');
            if (!name) continue;
            const k = nameKey(name);
            const p = out.get(k) ?? { name, email: str(l.owner?.email) || undefined, logged: 0, billable: 0, days: 0, dates: new Set<string>() };
            const h = hours(l.log_hour);
            p.logged += h;
            if (/^billable$/i.test(str(l.billing_status))) p.billable += h;
            p.dates.add(str(l.date ?? day.date));
            out.set(k, p);
          }
        }
        if (!body?.page_info?.has_next_page) break;
      }
    }
  }
  const round = (x: number) => Math.round(x * 10) / 10;
  return new Map([...out].map(([k, p]) => [k, { name: p.name, email: p.email, logged: round(p.logged), billable: round(p.billable), days: p.dates.size }]));
}
