/**
 * Sir's Sales snapshot: Effort → Results → Existing clients → Outbound / Inbound → deal status → pipeline vs target.
 * Periods are running totals to today (India time): last working day, WTD (from Monday), MTD, YTD (from 1 April).
 * Working days are Monday–Saturday.
 */
import { query, one } from '@/db/client';
import { loadAll } from '@/server/records';
import { fyStart } from '@/server/integrations/zoho-activity';
import type { RecordData } from '@/types';

export type PeriodKey = 'yday' | 'wtd' | 'mtd' | 'ytd';
export const PERIODS: { key: PeriodKey; label: string }[] = [
  { key: 'yday', label: 'Last working day' }, { key: 'wtd', label: 'WTD' }, { key: 'mtd', label: 'MTD' }, { key: 'ytd', label: 'YTD' },
];
export interface EffortTargets { [person: string]: { calls?: number; meetings?: number } }
export interface SalesTargets {
  effort: EffortTargets;
  /** Per company, per month. */
  rfqPerMonth: Record<string, number | null>;
  wonPerMonth: Record<string, number | null>;
  /** Weighted pipeline target (₹) per company. */
  pipeline: Record<string, number | null>;
}
export const DEFAULT_TARGETS: SalesTargets = {
  effort: { Rupsa: { calls: 70, meetings: 4 } },
  rfqPerMonth: { Andreal: null, Anderson: null },
  wonPerMonth: { Andreal: null, Anderson: null },
  pipeline: { Andreal: 16_000_000, Anderson: 16_000_000 },
};
const TARGETS_KEY = 'sales_snapshot_targets';

export async function getSalesTargets(): Promise<SalesTargets> {
  const row = await one<{ value: string }>(`SELECT value FROM app_settings WHERE key = $1`, [TARGETS_KEY]);
  if (!row) return DEFAULT_TARGETS;
  try { return { ...DEFAULT_TARGETS, ...(JSON.parse(row.value) as Partial<SalesTargets>) }; } catch { return DEFAULT_TARGETS; }
}
export async function saveSalesTargets(t: SalesTargets) {
  await query(`INSERT INTO app_settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`, [TARGETS_KEY, JSON.stringify(t)]);
}

// ── dates
const dayStr = (d: Date) => d.toISOString().slice(0, 10);
const addDays = (s: string, n: number) => dayStr(new Date(Date.parse(`${s}T00:00:00Z`) + n * 86400_000));
const dow = (s: string) => new Date(`${s}T00:00:00Z`).getUTCDay();
/** Target days are Monday–Friday. Saturday calls still count as actuals, but carry no target. */
const isTargetDay = (s: string) => dow(s) >= 1 && dow(s) <= 5;
function targetDays(from: string, to: string) {
  let n = 0;
  for (let d = from; d <= to; d = addDays(d, 1)) if (isTargetDay(d)) n++;
  return n;
}
/**
 * Every period runs to the end of yesterday (data arrives with the 06:00 sync, so today is never complete).
 * "Last day" is the last Monday–Friday; WTD runs Monday → yesterday (Saturday's calls included).
 */
export function periodRanges(today: string): Record<PeriodKey, { from: string; to: string }> {
  const end = addDays(today, -1);
  let last = end;
  while (!isTargetDay(last)) last = addDays(last, -1);
  const monday = addDays(end, -((dow(end) + 6) % 7));
  return {
    yday: { from: last, to: last },
    wtd: { from: monday, to: end },
    mtd: { from: `${end.slice(0, 8)}01`, to: end },
    ytd: { from: fyStart(end), to: end },
  };
}
const inRange = (d: unknown, r: { from: string; to: string }) => typeof d === 'string' && d.slice(0, 10) >= r.from && d.slice(0, 10) <= r.to;

// ── output shapes
export interface Cell { actual: number; target: number | null; pct: number | null; remaining: number | null }
export interface EffortRow { person: string; calls: Record<PeriodKey, Cell>; meetings: Record<PeriodKey, Cell>; targets: { calls?: number; meetings?: number } }
export interface CompanyBlock {
  company: string;
  rfqAdded: Record<PeriodKey, Cell>;
  won: Record<PeriodKey, Cell>;
  wonValue: Record<PeriodKey, number>;
  lost: Record<PeriodKey, number>;
  /** Won ÷ (won + lost) closed in the period, %. */
  closingPct: Record<PeriodKey, number | null>;
  /** RFQs added in the period that are still open (running), and their share of RFQs added. */
  running: Record<PeriodKey, { count: number; pct: number | null }>;
  totalDeals: number;
  existing: { added: Record<PeriodKey, number>; won: Record<PeriodKey, number>; open: number };
  outbound: { added: Record<PeriodKey, number>; won: Record<PeriodKey, number> };
  inbound: { added: Record<PeriodKey, number>; won: Record<PeriodKey, number> };
  status: { hot: number; warm: number; cold: number; quiet: number; open: number; wonMtd: number; lostMtd: number };
  pipeline: { weighted: number; open: number; target: number | null; pct: number | null };
}
export interface LeadsSummary {
  asOf: string;
  total: number;
  working: number;
  byStatus: Record<string, number>;
  /** Lead Stage (Hot / Warm / Cold) of the working leads. */
  stageWorking: Record<string, number>;
  added: Record<PeriodKey, number>;
}
export const WORKING_STATUSES = ['Active', 'Contacted', 'Pre-Qualified', 'MQL', 'SQL', 'Cadence'];
export interface SalesSnapshot {
  today: string;
  ranges: Record<PeriodKey, { from: string; to: string }>;
  effort: EffortRow[];
  companies: CompanyBlock[];
  targets: SalesTargets;
  activityRows: number;
  leads: LeadsSummary | null;
}

const cell = (actual: number, target: number | null): Cell => ({ actual, target, pct: target ? Math.round((actual / target) * 1000) / 10 : null, remaining: target ? Math.max(0, Math.round(target - actual)) : null });
const n0 = (v: unknown) => (Number.isFinite(Number(v)) ? Number(v) : 0);
const todayIst = () => new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);

export async function salesSnapshot(today = todayIst()): Promise<SalesSnapshot> {
  const ranges = periodRanges(today);
  const targets = await getSalesTargets();

  // Effort
  const acts = await query<{ kind: string; day: string; person: string; nature: string | null }>(
    `SELECT kind, day, person, nature FROM crm_activity WHERE day >= $1 AND day <= $2`, [ranges.ytd.from, ranges.ytd.to]);
  const people = new Map<string, { first: string; recent: boolean }>();
  for (const a of acts) {
    const p = people.get(a.person) ?? { first: a.day, recent: false };
    if (a.day < p.first) p.first = a.day;
    if (a.day >= addDays(ranges.ytd.to, -60)) p.recent = true;
    people.set(a.person, p);
  }
  for (const name of Object.keys(targets.effort)) if (!people.has(name)) people.set(name, { first: ranges.mtd.from, recent: true });
  const effort: EffortRow[] = [];
  for (const [person, info] of people) {
    if (!info.recent && !targets.effort[person]) continue;
    const t = targets.effort[person] ?? {};
    const mine = acts.filter((a) => a.person === person);
    const row: EffortRow = { person, targets: t, calls: {} as Record<PeriodKey, Cell>, meetings: {} as Record<PeriodKey, Cell> };
    for (const { key } of PERIODS) {
      const r = ranges[key];
      const from = info.first > r.from ? info.first : r.from; // targets start from the person's first logged day
      const days = from <= r.to ? targetDays(from, r.to) : 0;
      const calls = mine.filter((a) => a.kind === 'call' && a.day >= r.from && a.day <= r.to).length;
      const meetings = mine.filter((a) => a.kind === 'meeting' && !/failed/i.test(a.nature ?? '') && a.day >= r.from && a.day <= r.to).length;
      row.calls[key] = cell(calls, t.calls ? t.calls * days : null);
      row.meetings[key] = cell(meetings, t.meetings ? t.meetings * days : null);
    }
    effort.push(row);
  }
  effort.sort((a, b) => b.calls.mtd.actual + b.meetings.mtd.actual * 10 - (a.calls.mtd.actual + a.meetings.mtd.actual * 10));

  // Results, from the Zoho deals
  const all = (await loadAll('All')).sales;
  const end = ranges.ytd.to;
  const monthsYtd = (Number(end.slice(0, 4)) - Number(ranges.ytd.from.slice(0, 4))) * 12 + Number(end.slice(5, 7)) - 4 + 1;
  const scale: Record<PeriodKey, number | null> = { yday: null, wtd: null, mtd: 1, ytd: monthsYtd };
  const companies: CompanyBlock[] = ['Andreal', 'Anderson'].map((company) => {
    const deals = all.filter((d) => (d._company ?? d.company) === company);
    const per = <T,>(f: (r: { from: string; to: string }, k: PeriodKey) => T) =>
      Object.fromEntries(PERIODS.map(({ key }) => [key, f(ranges[key], key)])) as Record<PeriodKey, T>;
    const added = (r: { from: string; to: string }, pred: (d: RecordData) => boolean = () => true) => deals.filter((d) => inRange(d.leadDate, r) && pred(d)).length;
    const wonIn = (r: { from: string; to: string }, pred: (d: RecordData) => boolean = () => true) => deals.filter((d) => d.dealStatus === 'Won' && inRange(d.actualCloseDate, r) && pred(d));
    const rfqT = targets.rfqPerMonth[company] ?? null, wonT = targets.wonPerMonth[company] ?? null;
    const open = deals.filter((d) => (d.dealStatus ?? 'Open') === 'Open');
    const weighted = open.reduce((s, d) => s + n0(d.weightedValue ?? (n0(d.expectedValue) * n0(d.probabilityPct)) / 100), 0);
    const pTarget = targets.pipeline[company] ?? null;
    const ch = (c: string) => (d: RecordData) => d.salesChannel === c;
    return {
      company,
      rfqAdded: per((r, k) => cell(added(r), rfqT && scale[k] ? rfqT * scale[k]! : null)),
      won: per((r, k) => cell(wonIn(r).length, wonT && scale[k] ? wonT * scale[k]! : null)),
      wonValue: per((r) => wonIn(r).reduce((s, d) => s + n0(d.expectedValue), 0)),
      lost: per((r) => deals.filter((d) => d.dealStatus === 'Lost' && inRange(d.actualCloseDate, r)).length),
      closingPct: per((r) => {
        const w = wonIn(r).length, l = deals.filter((d) => d.dealStatus === 'Lost' && inRange(d.actualCloseDate, r)).length;
        return w + l ? Math.round((w / (w + l)) * 1000) / 10 : null;
      }),
      running: per((r) => {
        const a = deals.filter((d) => inRange(d.leadDate, r));
        const o = a.filter((d) => (d.dealStatus ?? 'Open') === 'Open').length;
        return { count: o, pct: a.length ? Math.round((o / a.length) * 1000) / 10 : null };
      }),
      totalDeals: deals.length,
      existing: { added: per((r) => added(r, ch('Existing'))), won: per((r) => wonIn(r, ch('Existing')).length), open: open.filter(ch('Existing')).length },
      outbound: { added: per((r) => added(r, ch('Outbound'))), won: per((r) => wonIn(r, ch('Outbound')).length) },
      inbound: { added: per((r) => added(r, ch('Inbound'))), won: per((r) => wonIn(r, ch('Inbound')).length) },
      status: {
        hot: open.filter((d) => d.leadQuality === 'Hot').length,
        warm: open.filter((d) => d.leadQuality === 'Warm').length,
        cold: open.filter((d) => d.leadQuality === 'Cold').length,
        quiet: open.filter((d) => n0(d.daysSinceContact) > 14).length,
        open: open.length,
        wonMtd: wonIn(ranges.mtd).length,
        lostMtd: deals.filter((d) => d.dealStatus === 'Lost' && inRange(d.actualCloseDate, ranges.mtd)).length,
      },
      pipeline: { weighted: Math.round(weighted), open: open.length, target: pTarget, pct: pTarget ? Math.round((weighted / pTarget) * 1000) / 10 : null },
    };
  });
  // Leads (whole CRM — leads carry no company)
  let leads: LeadsSummary | null = null;
  const lrow = await one<{ value: string }>(`SELECT value FROM app_settings WHERE key = 'crm_leads_summary'`);
  if (lrow) {
    try {
      const raw = JSON.parse(lrow.value) as { asOf: string; byStatus: Record<string, number>; stageWorking: Record<string, number>; createdByDay: Record<string, number> };
      const added = Object.fromEntries(PERIODS.map(({ key }) => [key, Object.entries(raw.createdByDay).filter(([d]) => d >= ranges[key].from && d <= ranges[key].to).reduce((a, [, n]) => a + n, 0)])) as Record<PeriodKey, number>;
      const total = Object.values(raw.byStatus).reduce((a, b) => a + b, 0);
      const working = WORKING_STATUSES.reduce((a, k) => a + (raw.byStatus[k] ?? 0), 0);
      leads = { asOf: raw.asOf, total, working, byStatus: raw.byStatus, stageWorking: raw.stageWorking, added };
    } catch { leads = null; }
  }
  return { today, ranges, effort, companies, targets, activityRows: acts.length, leads };
}
