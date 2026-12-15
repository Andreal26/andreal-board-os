/**
 * Occupancy, Efficiency and Utilization from Zoho Projects (tasks with each owner's estimated hours + time logs):
 *   Occupancy   = assigned task hours ÷ available working hours
 *   Efficiency  = standard estimated hours ÷ actual hours taken           (tasks completed in the period that have a real
 *                 estimate and time logged; Zoho's automatic 9 h/day fill-in and 1-minute placeholders are left out)
 *   Utilization = estimated hours of completed tasks ÷ available working hours
 * Available working hours = working days (Mon–Sat) in the period × 8, minus leave days × 8 (this month, from HR).
 */
import { query, one } from '@/db/client';
import { fetchJson } from '@/server/integrations/shared';
import { zohoAccessToken } from '@/server/integrations/zoho-oauth';
import { zohoProjectsPortals, apiBase } from '@/server/integrations/zoho-projects';
import { fyStart } from '@/server/integrations/zoho-activity';

const HOURS_PER_DAY = Number(process.env.HOURS_PER_DAY || 8);
const str = (v: unknown) => String(v ?? '').trim();
const hrs = (v: unknown) => { const m = str(v).match(/^(\d+):(\d{2})$/); return m ? Number(m[1]) + Number(m[2]) / 60 : Number(v) || 0; };
/** ISO time → India date */
const istDay = (v: unknown) => { const t = Date.parse(str(v)); return Number.isFinite(t) ? new Date(t + 5.5 * 3600_000).toISOString().slice(0, 10) : null; };
const unescapeHtml = (v: string) => v.replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>');
const todayIst = () => new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
const addDays = (s: string, n: number) => new Date(Date.parse(`${s}T00:00:00Z`) + n * 86400_000).toISOString().slice(0, 10);
const dow = (s: string) => new Date(`${s}T00:00:00Z`).getUTCDay();
const isWorkday = (s: string) => dow(s) !== 0; // Mon–Sat
function workdays(from: string, to: string) { let n = 0; for (let d = from; d <= to; d = addDays(d, 1)) if (isWorkday(d)) n++; return n; }

// ───────── sync
export async function syncOpsProductivity(): Promise<{ tasks: number; logs: number }> {
  const token = await zohoAccessToken('projects');
  const portals = await zohoProjectsPortals(token);
  const base = await apiBase();
  const auth = { headers: { Authorization: `Zoho-oauthtoken ${token}` } };
  const fy = fyStart(todayIst());
  let tasks = 0, logs = 0;
  for (const portal of portals) {
    // Tasks: newest changes first — back to 60 days before the financial year on the first run, then to 2 days before the last run.
    // Version 2 adds ops_tasks and the estimate kind: re-read all tasks once.
    const tver = await one<{ value: string }>(`SELECT value FROM app_settings WHERE key = 'ops_tasks_version'`);
    const cur = tver?.value === '2' ? await one<{ value: string }>(`SELECT value FROM app_settings WHERE key = 'ops_tasks_cursor'`) : null;
    const stopAt = cur ? Date.parse(cur.value) - 2 * 86400_000 : Date.parse(`${addDays(fy, -60)}T00:00:00Z`);
    const startedAt = new Date().toISOString();
    for (let page = 1; page <= 500; page++) {
      const qs = new URLSearchParams({ page: String(page), per_page: '100', sort_by: 'DESC(last_modified_time)' });
      const body = await fetchJson(`${base}/api/v3/portal/${portal.id}/tasks?${qs}`, auth);
      const list: any[] = body?.tasks ?? [];
      let old = false;
      for (const t of list) {
        if (Date.parse(str(t.last_modified_time)) < stopAt) { old = true; break; }
        const owners: any[] = t.owners_and_work?.owners ?? [];
        const closed = !!(t.is_completed || t.status?.is_closed_type);
        await query(
          `INSERT INTO ops_tasks (task_id, project, tasklist, name, parent_id, depth, status, closed, start_day, due_day, done_day, owners, modified)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
           ON CONFLICT (task_id) DO UPDATE SET project=EXCLUDED.project, tasklist=EXCLUDED.tasklist, name=EXCLUDED.name, parent_id=EXCLUDED.parent_id,
             depth=EXCLUDED.depth, status=EXCLUDED.status, closed=EXCLUDED.closed, start_day=EXCLUDED.start_day, due_day=EXCLUDED.due_day,
             done_day=EXCLUDED.done_day, owners=EXCLUDED.owners, modified=EXCLUDED.modified`,
          [str(t.id), str(t.project?.name).slice(0, 200), str(t.tasklist?.name).slice(0, 200), unescapeHtml(str(t.name)).replace(/\s+/g, ' ').slice(0, 300),
            str(t.parental_info?.parent_task_id) || null, Number(t.depth) || 0, str(t.status?.name) || null, closed,
            istDay(t.start_date), istDay(t.end_date), istDay(t.completed_on), owners.map((o) => str(o.name)).filter(Boolean).join(', ') || null, str(t.last_modified_time)],
        );
        // Estimate kind: Zoho fills 9 h per owner per day when a task has a duration in days and no hours were typed.
        const durDays = t.duration?.type === 'days' ? Number(str(t.duration?.value).split(':')[0]) || 0 : 0;
        for (const o of owners) {
          const h = hrs(o.work_values);
          const kind = h <= 0 ? 'none' : h <= 0.1 ? 'placeholder' : durDays > 0 && h >= 9 && Math.abs(h % 9) < 0.01 ? 'default' : 'real';
          o.__kind = kind;
        }
        for (const o of owners) {
          const pid = str(o.zpuid); if (!pid) continue;
          const person = [str(o.first_name), str(o.last_name)].filter(Boolean).join(' ') || str(o.name);
          await query(
            `INSERT INTO ops_task_work (task_id, person_id, person, task, project, est_hours, start_day, end_day, done_day, closed, est_kind)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
             ON CONFLICT (task_id, person_id) DO UPDATE SET person=EXCLUDED.person, task=EXCLUDED.task, project=EXCLUDED.project, est_hours=EXCLUDED.est_hours,
               start_day=EXCLUDED.start_day, end_day=EXCLUDED.end_day, done_day=EXCLUDED.done_day, closed=EXCLUDED.closed, est_kind=EXCLUDED.est_kind`,
            [str(t.id), pid, person, str(t.name).slice(0, 200), str(t.project?.name).slice(0, 200), hrs(o.work_values), istDay(t.start_date), istDay(t.end_date), istDay(t.completed_on), closed, o.__kind],
          );
        }
        tasks++;
      }
      if (old || !body?.page_info?.has_next_page) break;
    }
    await query(`INSERT INTO app_settings (key, value) VALUES ('ops_tasks_cursor', $1) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`, [startedAt]);
    await query(`INSERT INTO app_settings (key, value) VALUES ('ops_tasks_version', '2') ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`);
    // Time logs: the whole financial year the first time, then the last 45 days.
    // Full year once (and again whenever the loader version changes), then the last 45 days.
    const ver = await one<{ value: string }>(`SELECT value FROM app_settings WHERE key = 'ops_timelog_version'`);
    const full = ver?.value !== '3';
    const from = full ? fy : addDays(todayIst(), -45);
    const to = todayIst();
    const agg = new Map<string, { pid: string; person: string; task: string; day: string; hours: number }>();
    // One week per request: Zoho quietly returns only about the first 15 days of a longer range.
    // Neighbouring weeks can overlap by a day (time zones), so each log is counted once, by its id.
    const windows: [string, string][] = [];
    for (let a = from; a <= to; a = addDays(a, 7)) { const b = addDays(a, 6); windows.push([a, b < to ? b : to]); }
    const seen = new Set<string>();
    for (const [wa, wb] of windows) for (const type of ['task', 'general', 'issue']) {
      for (let page = 1; page <= 100; page++) {
        const qs = new URLSearchParams({ start_date: wa, end_date: wb, module: JSON.stringify({ type }), page: String(page), per_page: '100' });
        let body: any;
        try { body = await fetchJson(`${base}/api/v3/portal/${portal.id}/timelogs?${qs}`, auth); } catch (e) { if (type === 'task') throw e; break; }
        for (const d of body?.time_logs ?? []) for (const l of d.log_details ?? []) {
          const pid = str(l.owner?.zpuid); if (!pid) continue;
          const lid = str(l.id);
          if (lid) { if (seen.has(lid)) continue; seen.add(lid); }
          const person = str(l.owner?.name) || [str(l.owner?.first_name), str(l.owner?.last_name)].filter(Boolean).join(' ');
          const task = type === 'task' ? str(l.module_detail?.id) : '';
          const day = str(l.date ?? d.date).slice(0, 10);
          if (day < from || day > to) continue;
          const k = `${pid}|${task}|${day}`;
          const curL = agg.get(k) ?? { pid, person, task, day, hours: 0 };
          curL.hours += hrs(l.log_hour);
          agg.set(k, curL);
          logs++;
        }
        if (!body?.page_info?.has_next_page) break;
      }
    }
    await query(full ? `DELETE FROM ops_timelog` : `DELETE FROM ops_timelog WHERE day >= $1 AND day <= $2`, full ? [] : [from, to]);
    for (const r of agg.values())
      await query(`INSERT INTO ops_timelog (person_id, person, task_id, day, hours) VALUES ($1,$2,$3,$4,$5)
                   ON CONFLICT (person_id, task_id, day) DO UPDATE SET hours = EXCLUDED.hours, person = EXCLUDED.person`, [r.pid, r.person, r.task, r.day, r.hours]);
  }
  await query(`INSERT INTO app_settings (key, value) VALUES ('ops_timelog_version', '3') ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`);
  return { tasks, logs };
}

// ───────── metrics
export type ProdPeriod = 'wtd' | 'lastweek' | 'mtd' | 'lastmonth' | 'ytd';
export const PROD_PERIODS: { key: ProdPeriod; label: string }[] = [
  { key: 'wtd', label: 'This week' }, { key: 'lastweek', label: 'Last week' }, { key: 'mtd', label: 'This month' }, { key: 'lastmonth', label: 'Last month' }, { key: 'ytd', label: 'This FY' },
];
export function prodRange(p: ProdPeriod, today = todayIst()): { from: string; to: string } {
  const end = addDays(today, -1);
  const monday = addDays(end, -((dow(end) + 6) % 7));
  const m1 = `${end.slice(0, 8)}01`;
  switch (p) {
    case 'wtd': return { from: monday, to: end };
    case 'lastweek': return { from: addDays(monday, -7), to: addDays(monday, -1) };
    case 'lastmonth': { const last = addDays(m1, -1); return { from: `${last.slice(0, 8)}01`, to: last }; }
    case 'ytd': return { from: fyStart(end), to: end };
    default: return { from: m1, to: end };
  }
}

/** Department by first name (SB's mapping); anyone else is "Other". */
const TEAMS: Record<string, string[]> = {
  'DM — Design': ['bipasa', 'nikita', 'manalisha'],
  'DM — Video': ['sayan', 'subhojyoti', 'subhajyoti', 'debangsu'],
  'PPC': ['pritwish', 'prithwish', 'prithiwish', 'susmita', 'debangana'],
  'Copy': ['oindrila', 'ritu', 'rituparna', 'avipsa'],
  'Print': ['samir', 'sreya', 'akansha'],
  'Web': ['atanu', 'ajahar', 'sucharita', 'anshuman', 'angsuman'],
};
export const teamOf = (person: string) => {
  const first = person.toLowerCase().replace(/[^a-z\s]/g, ' ').trim().split(/\s+/)[0] ?? '';
  return Object.entries(TEAMS).find(([, names]) => names.includes(first))?.[0] ?? 'Other';
};

export interface ProdRow {
  person: string; team: string;
  available: number; assigned: number; completedEst: number; effEst: number; actualOnCompleted: number; logged: number; lastLog: string | null;
  /** Completed (person, task) pairs in the period, and how many of them Efficiency is based on. */
  doneTasks: number; effTasks: number;
  occupancy: number | null; efficiency: number | null; utilization: number | null;
}
const pct = (a: number, b: number) => (b > 0 ? Math.round((a / b) * 1000) / 10 : null);

export async function productivity(p: ProdPeriod = 'mtd', today = todayIst()): Promise<{ range: { from: string; to: string }; rows: ProdRow[]; teams: ProdRow[]; total: ProdRow | null }> {
  const range = prodRange(p, today);
  const days = workdays(range.from, range.to);
  const work = await query<{ task_id: string; person_id: string; person: string; est_hours: number; start_day: string | null; end_day: string | null; done_day: string | null; est_kind: string | null }>(
    `SELECT task_id, person_id, person, est_hours, start_day, end_day, done_day, est_kind FROM ops_task_work WHERE est_hours > 0`);
  const logs = await query<{ person_id: string; person: string; task_id: string; day: string; hours: number }>(`SELECT person_id, person, task_id, day, hours FROM ops_timelog`);
  // Leave days this month by first name, from HR (only for month periods).
  const leave = new Map<string, number>();
  if (p === 'mtd') {
    for (const r of await query<{ data: Record<string, unknown> }>(`SELECT data FROM records WHERE dept = 'hr' AND COALESCE(data->>'employmentStatus','') <> 'Exited'`)) {
      const f = String(r.data.employeeName ?? '').toLowerCase().split(/\s+/)[0];
      if (f) leave.set(f, Number(r.data.leavesThisMonth) || 0);
    }
  }
  const people = new Map<string, ProdRow>();
  const names = new Map<string, string>();
  for (const l of logs) if (l.person.length > (names.get(l.person_id)?.length ?? 0)) names.set(l.person_id, l.person);
  for (const w of work) if (!names.has(w.person_id)) names.set(w.person_id, w.person);
  const get = (pid: string) => {
    let r = people.get(pid);
    if (!r) {
      const person = names.get(pid) ?? pid;
      const lv = leave.get(person.toLowerCase().split(/\s+/)[0]) ?? 0;
      r = { person, team: teamOf(person), available: Math.max(0, (days - lv) * HOURS_PER_DAY), assigned: 0, completedEst: 0, effEst: 0, actualOnCompleted: 0, logged: 0, lastLog: null, doneTasks: 0, effTasks: 0, occupancy: null, efficiency: null, utilization: null };
      people.set(pid, r);
    }
    return r;
  };
  const actualByTask = new Map<string, number>();
  for (const l of logs) {
    if (l.task_id) actualByTask.set(`${l.person_id}|${l.task_id}`, (actualByTask.get(`${l.person_id}|${l.task_id}`) ?? 0) + l.hours);
    if (l.day >= range.from && l.day <= range.to) get(l.person_id).logged += l.hours;
  }
  for (const w of work) {
    // Assigned hours: spread over the task's working days, the share inside the period.
    const s = w.start_day || w.end_day, e = w.end_day || w.start_day;
    if (s && e && e >= range.from && s <= range.to) {
      const span = Math.max(1, workdays(s, e));
      const inside = workdays(s > range.from ? s : range.from, e < range.to ? e : range.to);
      if (inside > 0) get(w.person_id).assigned += w.est_hours * (inside / span);
    }
    if (w.done_day && w.done_day >= range.from && w.done_day <= range.to) {
      const r = get(w.person_id);
      r.completedEst += w.est_hours;
      r.doneTasks++;
      // Efficiency only compares tasks with a real estimate (not Zoho's 9 h/day fill-in, not a 1-minute placeholder)
      // and time logged against them.
      const act = actualByTask.get(`${w.person_id}|${w.task_id}`) ?? 0;
      if (act > 0 && (w.est_kind ?? 'real') === 'real') { r.effEst += w.est_hours; r.actualOnCompleted += act; r.effTasks++; }
    }
  }
  const lastByPid = new Map<string, string>();
  for (const l of logs) if (l.hours > 0 && (!lastByPid.has(l.person_id) || l.day > lastByPid.get(l.person_id)!)) lastByPid.set(l.person_id, l.day);
  for (const [pid, r] of people) r.lastLog = lastByPid.get(pid) ?? null;
  const finish = (r: ProdRow) => {
    r.occupancy = pct(r.assigned, r.available);
    r.efficiency = r.actualOnCompleted > 0 ? pct(r.effEst, r.actualOnCompleted) : null;
    r.utilization = pct(r.completedEst, r.available);
    for (const k of ['available', 'assigned', 'completedEst', 'effEst', 'actualOnCompleted', 'logged'] as const) r[k] = Math.round(r[k] * 10) / 10;
    return r;
  };
  const rows = [...people.values()].filter((r) => !/^unassigned/i.test(r.person) && (r.assigned > 0 || r.logged > 0 || r.completedEst > 0)).map(finish)
    .sort((a, b) => a.team.localeCompare(b.team) || a.person.localeCompare(b.person));
  const sum = (list: ProdRow[], person: string, team: string): ProdRow => finish({
    person, team, available: list.reduce((a, r) => a + r.available, 0), assigned: list.reduce((a, r) => a + r.assigned, 0),
    completedEst: list.reduce((a, r) => a + r.completedEst, 0), effEst: list.reduce((a, r) => a + r.effEst, 0), actualOnCompleted: list.reduce((a, r) => a + r.actualOnCompleted, 0),
    logged: list.reduce((a, r) => a + r.logged, 0), lastLog: list.map((r) => r.lastLog).filter(Boolean).sort().pop() ?? null,
    doneTasks: list.reduce((a, r) => a + r.doneTasks, 0), effTasks: list.reduce((a, r) => a + r.effTasks, 0), occupancy: null, efficiency: null, utilization: null,
  });
  const teams = [...new Set(rows.map((r) => r.team))].map((t) => sum(rows.filter((r) => r.team === t), t, t));
  return { range, rows, teams, total: rows.length ? sum(rows, 'All teams', '') : null };
}
