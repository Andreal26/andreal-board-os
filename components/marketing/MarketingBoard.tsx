'use client';
import { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import type { MktDashboard, MktTable } from '@/server/integrations/marketing-layout';

const SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
/** "2026-09" → "Sep-26" (as the sheet writes it) or "September 2026". */
const monthName = (ym: string, long = false) => {
  if (ym === 'FY') return long ? 'the full year (Apr–Mar)' : 'Full year';
  const [y, m] = ym.split('-').map(Number);
  return long ? `${LONG[m - 1]} ${y}` : `${SHORT[m - 1]}-${String(y).slice(2)}`;
};
const inr = (v: number, dp = 0) => v.toLocaleString('en-IN', { maximumFractionDigits: dp });
const num = (s: string) => {
  const t = s.replace(/[₹,+\s]/g, '').replace(/%$/, '');
  if (!t || /^(n\/?a|-|—)$/i.test(t)) return null;
  const x = Number(t);
  return Number.isFinite(x) ? x : null;
};

type Metrics = Record<string, number>;
/** "Vishva Electrotech Ltd (Polar Indiavishva …)" → "Vishva Electrotech Ltd"; "… Pvt. Ltd" dropped. */
const shortName = (d: Pick<MktDashboard, 'name'>) => d.name.replace(/\s*\(.*\)\s*/g, ' ').replace(/\s+(Pvt\.?|Private)\s+(Ltd\.?|Limited)\.?$/i, '').replace(/\s+Industries$/i, '').trim();
/** Months that have any number in the sheet (social, traffic, paid or SEO). */
const activeMonths = (d: MktDashboard) => {
  const set = new Set<string>();
  for (const s of d.sections) for (const t of s.tables) for (const r of t.rows) r.cells.forEach((c, i) => { if (num(c) !== null && d.months[i]) set.add(d.months[i]); });
  return d.months.filter((m) => set.has(m));
};
const followers = (m?: Metrics) => (m && (m.followersFb !== undefined || m.followersIg !== undefined) ? (m.followersFb ?? 0) + (m.followersIg ?? 0) : undefined);
const growth = (m?: Metrics) => (m && (m.followerGrowthFb !== undefined || m.followerGrowthIg !== undefined) ? (m.followerGrowthFb ?? 0) + (m.followerGrowthIg ?? 0) : undefined);
/** The sheet's own Engagement rate row wins; otherwise Engagement ÷ Reach. */
const engRate = (m?: Metrics) => (m?.sheetEngagementRate !== undefined ? m.sheetEngagementRate : m?.engagements !== undefined && (m.reach || m.impressions) ? (m.engagements / (m.reach || m.impressions)) * 100 : undefined);

/** "FY" = the whole financial year: flows summed, followers at the latest month, engagement rate averaged. */
export const FY = 'FY';
const SUM_KEYS = ['reach', 'impressions', 'engagements', 'likes', 'shares', 'comments', 'postsPublished', 'organicTraffic', 'clicks', 'actualSpend', 'leads', 'mql', 'formsTaken', 'admissions', 'revenueInfluenced', 'followerGrowthFb', 'followerGrowthIg'];
function annual(d: MktDashboard): Metrics | undefined {
  const ms = activeMonths(d).map((m) => d.metrics[m]).filter(Boolean);
  if (!ms.length) return undefined;
  const out: Metrics = {};
  for (const k of SUM_KEYS) { const v = ms.filter((m) => m[k] !== undefined); if (v.length) out[k] = v.reduce((a, m) => a + m[k], 0); }
  const last = [...ms].reverse();
  for (const k of ['followersFb', 'followersIg']) { const v = last.find((m) => m[k] !== undefined); if (v) out[k] = v[k]; }
  const rates = ms.map((m) => engRate(m)).filter((x): x is number => x !== undefined);
  if (rates.length) out.sheetEngagementRate = rates.reduce((a, b) => a + b, 0) / rates.length;
  for (const k of ['avgEngagementTime', 'bounceRate']) { const v = ms.filter((m) => m[k] !== undefined); if (v.length) out[k] = v.reduce((a, m) => a + m[k], 0) / v.length; }
  return out;
}
const metricsFor = (d: MktDashboard, month: string) => (month === FY ? annual(d) : d.metrics[month]);
const seoMonth = (d: MktDashboard, month: string) => (month === FY ? [...activeMonths(d)].reverse().find((m) => d.seo[m]) ?? '' : month);

interface Card { label: string; value?: number; prev?: number; unit?: '₹' | '%' | 'x' | 'sec'; better?: 'higher' | 'lower'; note?: string; tone?: 'good' | 'bad' }

function cardsFor(d: MktDashboard, month: string): { section: string; cards: Card[] }[] {
  const fy = month === FY;
  const i = d.months.indexOf(month);
  const pm = !fy && i > 0 ? d.months[i - 1] : undefined;
  const m = metricsFor(d, month), p = pm ? d.metrics[pm] : undefined;
  const sm = seoMonth(d, month);
  const s = d.seo[sm], ps = pm ? d.seo[pm] : undefined;
  const er = engRate(m);
  const cpl = m?.actualSpend && m.leads ? m.actualSpend / m.leads : undefined;
  const pcpl = p?.actualSpend && p.leads ? p.actualSpend / p.leads : undefined;
  const roi = m?.actualSpend && m.revenueInfluenced ? m.revenueInfluenced / m.actualSpend : undefined;
  return [
    { section: 'Organic', cards: [
      { label: 'Followers (FB + IG)', value: followers(m), prev: followers(p) },
      { label: 'Follower growth', value: growth(m), prev: growth(p) },
      { label: 'Reach', value: m?.reach, prev: p?.reach },
      { label: 'Engagement', value: m?.engagements, prev: p?.engagements },
      { label: 'Engagement rate', value: er, prev: engRate(p), unit: '%',
        note: d.benchmark !== null && er !== undefined ? `Benchmark ${d.benchmark}%` : undefined,
        tone: d.benchmark !== null && er !== undefined ? (er >= d.benchmark ? 'good' : 'bad') : undefined },
      { label: 'Posts published', value: m?.postsPublished, prev: p?.postsPublished },
    ] },
    { section: 'SEO', cards: [
      { label: 'Organic traffic', value: m?.organicTraffic, prev: p?.organicTraffic },
      { label: 'Keywords in top 10', value: s?.top10, prev: ps?.top10, note: s ? `of ${s.keywords} ranking` : undefined },
      { label: 'Average Google position', value: s?.avgRank ?? undefined, prev: ps?.avgRank ?? undefined, better: 'lower' },
      { label: 'Avg engagement time', value: m?.avgEngagementTime, prev: p?.avgEngagementTime, unit: 'sec', better: 'higher' },
      { label: 'Bounce rate', value: m?.bounceRate, prev: p?.bounceRate, unit: '%', better: 'lower' },
      { label: 'Keywords improved', value: s?.improved, note: s?.dropped ? `${s.dropped} dropped` : undefined, tone: s?.dropped ? 'bad' : undefined },
    ] },
    { section: 'Performance', cards: [
      { label: 'Ad spend', value: m?.actualSpend, prev: p?.actualSpend, unit: '₹', better: 'lower' },
      { label: 'Leads', value: m?.leads, prev: p?.leads },
      { label: 'Qualified leads', value: m?.mql, prev: p?.mql },
      { label: 'CPL', value: cpl, prev: pcpl, unit: '₹', better: 'lower' },
      { label: 'Business value', value: m?.revenueInfluenced, prev: p?.revenueInfluenced, unit: '₹' },
      { label: 'ROI', value: roi, unit: 'x' },
    ] },
  ];
}

/** Card-group heading → section key, so a brand only shows the card groups for the sections its sheet has. */
const SECTION_KEY: Record<string, string> = { Organic: 'organic', SEO: 'seo', Performance: 'paid' };

const fmtDuration = (sec: number) => { const s = Math.round(sec); return s >= 60 ? `${Math.floor(s / 60)}m ${s % 60}s` : `${s}s`; };
const fmtRoas = (n: number) => `${inr(n, Number.isInteger(n) ? 0 : 2)}x`;
const showVal = (c: Card) => (c.value === undefined ? '—'
  : c.unit === '₹' ? `₹${inr(c.value)}` : c.unit === '%' ? `${inr(c.value, 1)}%` : c.unit === 'x' ? `${inr(c.value, 1)}x` : c.unit === 'sec' ? fmtDuration(c.value) : inr(c.value, c.value % 1 ? 1 : 0));

function KCard({ c }: { c: Card }) {
  const has = c.value !== undefined && c.prev !== undefined && c.prev !== 0;
  const pct = has ? ((c.value! - c.prev!) / Math.abs(c.prev!)) * 100 : null;
  const good = pct === null || Math.abs(pct) < 0.05 ? null : (pct > 0) === ((c.better ?? 'higher') === 'higher');
  return (
    <div className="card px-3 py-2.5">
      <div className="text-[11px] text-gray-400">{c.label}</div>
      <div className={`font-display text-xl font-extrabold ${c.value === undefined ? 'text-ink-500' : c.tone === 'bad' ? 'text-rag-red' : c.tone === 'good' ? 'text-rag-green' : 'text-white'}`}>{showVal(c)}</div>
      <div className="flex flex-wrap gap-x-2 text-[11px]">
        {pct !== null && <span className={good === null ? 'text-gray-400' : good ? 'text-rag-green' : 'text-rag-red'}>{pct > 0 ? '▲' : pct < 0 ? '▼' : '•'} {inr(Math.abs(pct), 1)}% vs last month</span>}
        {c.note && <span className="text-gray-400">{c.note}</span>}
      </div>
    </div>
  );
}

/** Why a brand needs attention in a month (same rules as the alert engine). */
function watchList(d: MktDashboard, month: string): string[] {
  if (month === FY) month = activeMonths(d).at(-1) ?? month;
  const i = d.months.indexOf(month);
  const m = d.metrics[month], p = i > 0 ? d.metrics[d.months[i - 1]] : undefined;
  const out: string[] = [];
  const er = engRate(m);
  if (d.benchmark !== null && er !== undefined && er < d.benchmark) out.push(`Engagement rate ${inr(er, 1)}% is below the ${d.benchmark}% benchmark`);
  if (m?.engagements !== undefined && p?.engagements && (m.engagements - p.engagements) / p.engagements <= -0.3)
    out.push(`Engagement fell ${inr(((p.engagements - m.engagements) / p.engagements) * 100, 0)}% vs last month`);
  const g = growth(m);
  if (g !== undefined && g < 0) out.push(`Followers went down by ${inr(-g)}`);
  const s = d.seo[month];
  if (s?.lostTop10) out.push(`${s.lostTop10} keyword${s.lostTop10 > 1 ? 's' : ''} left Google's top 10`);
  if (s?.dropped) out.push(`${s.dropped} keyword${s.dropped > 1 ? 's' : ''} dropped in Google — e.g. ${s.dropList.slice(0, 2).join(', ')}`);
  return out;
}

function rankTone(c: string) {
  const r = num(c);
  if (r === null) return 'text-ink-500';
  return r <= 3 ? 'text-rag-green font-semibold' : r <= 10 ? 'text-teal-300' : r <= 30 ? 'text-rag-amber' : 'text-gray-400';
}

function SheetTable({ t, cols, labels, sel, isSeo, compare }: { t: MktTable; cols: number[]; labels: string[]; sel: number; isSeo: boolean; compare: boolean }) {
  const months = cols;
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b border-ink-700 text-[11px] uppercase tracking-wide text-gray-400">
            <th className="sticky left-0 z-10 bg-ink-850 py-2 pr-3 text-left font-medium">{t.header}</th>
            {months.map((i) => <th key={i} className={`px-2 py-2 text-right font-medium ${i === sel ? 'text-teal-300' : ''}`}>{labels[i]}</th>)}
            {compare && <th className="px-2 py-2 text-right font-medium">Change</th>}
          </tr>
        </thead>
        <tbody>
          {t.rows.map((r, ri) => {
            const a = num(r.cells[sel] ?? ''), b = sel > 0 ? num(r.cells[sel - 1] ?? '') : null;
            let change = '';
            let tone = 'text-gray-400';
            if (compare && a !== null && b !== null) {
              if (isSeo) { const d = b - a; change = d === 0 ? '—' : `${d > 0 ? '▲' : '▼'} ${Math.abs(d)}`; tone = d > 0 ? 'text-rag-green' : d < 0 ? 'text-rag-red' : tone; }
              else if (b !== 0 && !/rate/i.test(r.label)) { const d = ((a - b) / Math.abs(b)) * 100; change = `${d > 0 ? '▲' : d < 0 ? '▼' : ''} ${inr(Math.abs(d), 1)}%`; tone = d > 0 ? 'text-rag-green' : d < 0 ? 'text-rag-red' : tone; }
              else if (/rate/i.test(r.label)) { const d = a - b; change = `${d > 0 ? '▲' : d < 0 ? '▼' : ''} ${inr(Math.abs(d), 1)} pts`; tone = d > 0 ? 'text-rag-green' : d < 0 ? 'text-rag-red' : tone; }
            } else if (compare && isSeo && a !== null && b === null && sel > 0) { change = 'new'; tone = 'text-rag-green'; }
            else if (compare && isSeo && a === null && b !== null) { change = 'lost'; tone = 'text-rag-red'; }
            return (
              <tr key={ri} className="border-b border-ink-800 last:border-0 hover:bg-white/[0.02]">
                <td className={`sticky left-0 z-10 bg-ink-850 py-1.5 pr-3 ${r.sub ? 'pl-4 text-gray-400' : 'text-gray-200'}`}>{r.sub ? `— ${r.label}` : r.label}</td>
                {months.map((i) => {
                  const c = r.cells[i] ?? '';
                  return <td key={i} className={`whitespace-nowrap px-2 py-1.5 text-right tabular-nums ${i === sel ? 'bg-teal-400/[0.07]' : ''} ${isSeo ? rankTone(c) : c ? 'text-gray-100' : ''}`}>{c || <span className="text-ink-600">·</span>}</td>;
                })}
                {compare && <td className={`whitespace-nowrap px-2 py-1.5 text-right text-xs ${tone}`}>{change}</td>}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

export default function MarketingBoard({ dashboards, initialBrand, initialMonth }: { dashboards: MktDashboard[]; initialBrand?: string; initialMonth?: string }) {
  const filled = dashboards.filter((d) => activeMonths(d).length);
  const [brand, setBrand] = useState<string>(() =>
    dashboards.find((d) => d.key === initialBrand || d.name === initialBrand)?.key ?? (initialBrand === 'all' ? 'all' : filled[0]?.key ?? dashboards[0]?.key ?? 'all'));
  const allMonths = useMemo(() => [...new Set(dashboards.flatMap((d) => d.months))].sort(), [dashboards]);
  const current = dashboards.find((d) => d.key === brand);
  const months = current?.months ?? allMonths;
  const active = current ? activeMonths(current) : [...new Set(filled.flatMap(activeMonths))].sort();
  const latest = active.at(-1) ?? months[0];
  const [pick, setPick] = useState<string | undefined>(initialMonth);
  const month = pick === FY || (pick && months.includes(pick)) ? pick! : latest;
  const [view, setView] = useState<'mom' | 'month'>('mom');
  const router = useRouter();
  const [refreshing, setRefreshing] = useState(false);
  const [refreshMsg, setRefreshMsg] = useState('');
  const refresh = async () => {
    setRefreshing(true); setRefreshMsg('');
    try {
      const res = await fetch('/api/integrations/marketing', { method: 'POST' });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) { setRefreshMsg(d?.error ? `Failed: ${d.error}` : 'Refresh failed'); return; }
      setRefreshMsg(`Refreshed ${d.sheets ?? ''} sheets`);
      router.refresh();
    } catch {
      setRefreshMsg('Refresh failed');
    } finally {
      setRefreshing(false);
    }
  };

  const sync = (b: string, m?: string) => {
    const u = new URL(window.location.href);
    u.searchParams.set('brand', b);
    if (m) u.searchParams.set('month', m); else u.searchParams.delete('month');
    window.history.replaceState(null, '', u.toString());
  };
  const chooseBrand = (b: string) => { setBrand(b); sync(b, pick); };
  const chooseMonth = (m: string) => { setPick(m); sync(brand, m); };
  const mi = months.indexOf(month);
  const groups = useMemo(() => {
    const out = new Map<string, MktDashboard[]>();
    for (const d of dashboards) {
      const g = activeMonths(d).length ? shortName({ ...d, name: d.brand }) : 'Not filled yet';
      out.set(g, [...(out.get(g) ?? []), d]);
    }
    return [...out.entries()].sort(([a], [b]) => (a === 'Not filled yet' ? 1 : b === 'Not filled yet' ? -1 : 0));
  }, [dashboards]);

  if (!dashboards.length)
    return <div className="card card-pad text-sm text-gray-400">No client dashboards synced yet. Go to Settings → Sync integrations → Run now.</div>;

  return (
    <div className="space-y-4">
      {/* One toolbar: brand · month · view */}
      <div className="card flex flex-wrap items-center gap-x-4 gap-y-2 px-3 py-2">
        <label className="flex items-center gap-2 text-xs text-gray-400">
          Brand
          <select value={brand} onChange={(e) => chooseBrand(e.target.value)}
            className="min-w-[220px] rounded-md border border-ink-700 bg-ink-900 px-2 py-1.5 text-sm text-white focus:border-teal-400 focus:outline-none">
            <option value="all">All brands — overview</option>
            {groups.map(([g, list]) => (
              <optgroup key={g} label={g}>
                {list.map((d) => <option key={d.key} value={d.key}>{shortName(d)}</option>)}
              </optgroup>
            ))}
          </select>
        </label>
        <div className="flex items-center gap-1 text-xs text-gray-400">
          <span className="mr-1">Month</span>
          <button disabled={mi <= 0} onClick={() => chooseMonth(months[mi - 1])} className="rounded-md border border-ink-700 px-2 py-1 text-sm text-gray-300 hover:border-ink-500 disabled:opacity-30" aria-label="Previous month">‹</button>
          <select value={month} onChange={(e) => chooseMonth(e.target.value)}
            className="rounded-md border border-ink-700 bg-ink-900 px-2 py-1.5 text-sm text-white focus:border-teal-400 focus:outline-none">
            <option value={FY}>Full year (Apr–Mar) — annual summary</option>
            {months.map((m) => <option key={m} value={m}>{monthName(m, true)}{active.includes(m) ? '' : ' (no data yet)'}</option>)}
          </select>
          <button disabled={mi >= months.length - 1} onClick={() => chooseMonth(months[mi + 1])} className="rounded-md border border-ink-700 px-2 py-1 text-sm text-gray-300 hover:border-ink-500 disabled:opacity-30" aria-label="Next month">›</button>
        </div>
        {current && month !== FY && (
          <div className="flex overflow-hidden rounded-md border border-ink-700 text-xs">
            <button onClick={() => setView('mom')} className={`px-3 py-1.5 ${view === 'mom' ? 'bg-ink-700 text-white' : 'text-gray-400'}`}>Month on month</button>
            <button onClick={() => setView('month')} className={`px-3 py-1.5 ${view === 'month' ? 'bg-ink-700 text-white' : 'text-gray-400'}`}>vs last month</button>
          </div>
        )}
        <div className="ml-auto flex items-center gap-2">
          {refreshMsg && <span className="text-[11px] text-gray-400">{refreshMsg}</span>}
          <button onClick={refresh} disabled={refreshing} title="Re-read every client dashboard sheet now"
            className="inline-flex items-center gap-1.5 rounded-md border border-teal-500/40 bg-teal-400/10 px-3 py-1.5 text-xs font-medium text-teal-200 hover:bg-teal-400/20 disabled:opacity-50">
            <span aria-hidden className={refreshing ? 'animate-spin' : ''}>↻</span> {refreshing ? 'Refreshing…' : 'Refresh all sheets'}
          </button>
        </div>
      </div>

      {current ? <BrandSheet d={current} month={month} view={view} /> : <AllBrands dashboards={dashboards} month={month} onOpen={chooseBrand} />}
    </div>
  );
}

function BrandSheet({ d, month, view }: { d: MktDashboard; month: string; view: 'mom' | 'month' }) {
  const labels = d.months.map((m) => monthName(m));
  const fyView = month === FY;
  const sel = fyView ? d.months.indexOf(activeMonths(d).at(-1) ?? '') : d.months.indexOf(month);
  const cols = fyView ? d.months.map((_, i) => i).filter((i) => i <= Math.max(sel, 0)) : view === 'month' ? [sel - 1, sel].filter((i) => i >= 0) : d.months.map((_, i) => i).filter((i) => i <= sel);
  const hasData = fyView ? activeMonths(d).length > 0 : activeMonths(d).includes(month);
  const secKeys = new Set<string>(d.sections.map((s) => s.key));
  // ROAS banner is pinned to the latest month that actually has a ROAS, not the selected month — so it stays visible with a fixed date; only the number differs per client.
  const roasMonth = [...d.months].reverse().find((mm) => d.metrics[mm]?.roas !== undefined) ?? '';
  const roas = roasMonth ? d.metrics[roasMonth]?.roas : undefined;
  const watch = hasData ? watchList(d, month) : [];
  const updated = d.settings.find(([k]) => /last updated/i.test(k))?.[1];
  const fy = d.settings.find(([k]) => /financial year/i.test(k))?.[1];
  return (
    <div className="space-y-4">
      <div className="card card-pad">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="h-display text-2xl">{d.title} — Monthly Performance Dashboard</h2>
            <p className="mt-0.5 text-xs text-gray-400">Prepared by Andreal · Updated every Saturday · FY {fy || '2026-27'} (April–March){updated ? ` · Last updated ${updated}` : ''}</p>
          </div>
          <a href={`https://docs.google.com/spreadsheets/d/${d.sheetId}/edit`} target="_blank" rel="noreferrer" className="text-xs text-teal-300 hover:underline">Open sheet ↗</a>
        </div>
        {!hasData && <div className="mt-2 text-sm text-rag-amber">No figures in the sheet for {monthName(month, true)} yet.</div>}
        {watch.length > 0 && (
          <ul className="mt-2 space-y-0.5 rounded-lg border border-rag-red/40 bg-rag-red/[0.06] px-3 py-2 text-xs text-coral-300">
            {watch.map((w) => <li key={w}>● {w}</li>)}
          </ul>
        )}
      </div>

      {roas !== undefined && (
        <div className="card card-pad flex items-center justify-between gap-4 border-teal-400/40 bg-teal-500/10">
          <div>
            <div className="kicker text-teal-300">Return on Ad Spend · {monthName(roasMonth)}</div>
            <div className="mt-0.5 text-xs text-gray-400">Revenue earned for every ₹1 spent on ads</div>
          </div>
          <div className="font-display text-4xl font-extrabold leading-none text-teal-300">{fmtRoas(roas)}</div>
        </div>
      )}

      {hasData && (
        <div className="grid gap-3 lg:grid-cols-3">
          {cardsFor(d, month).filter((g) => secKeys.has(SECTION_KEY[g.section])).map((g) => {
            const shown = g.cards.filter((c) => c.value !== undefined);
            return (
              <div key={g.section}>
                <div className="kicker mb-1.5">{g.section} · {monthName(month)}</div>
                {shown.length ? <div className="grid grid-cols-2 gap-2">{shown.map((c) => <KCard key={c.label} c={c} />)}</div>
                  : <div className="card px-3 py-3 text-xs text-ink-500">Not filled in the sheet for this month.</div>}
              </div>
            );
          })}
        </div>
      )}

      {d.sections.map((s) => (
        <div key={s.key} className="card card-pad space-y-3">
          <h3 className="font-display text-sm font-bold uppercase tracking-wider text-teal-300">{s.title}</h3>
          {s.tables.map((t, ti) => {
            const isSeo = /keyword/i.test(t.header);
            return (
              <div key={ti}>
                {isSeo && <div className="mb-1 text-[11px] text-gray-400">Green = top 3 · teal = top 10 · amber = 11–30 · grey = beyond 30 or N/A</div>}
                <SheetTable t={t} cols={cols} labels={labels} sel={sel} isSeo={isSeo} compare={view === 'month'} />
              </div>
            );
          })}
        </div>
      ))}
    </div>
  );
}

function AllBrands({ dashboards, month, onOpen }: { dashboards: MktDashboard[]; month: string; onOpen: (k: string) => void }) {
  return (
    <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
      {dashboards.map((d) => {
        const has = month === FY ? activeMonths(d).length > 0 : activeMonths(d).includes(month);
        const m = metricsFor(d, month);
        const s = d.seo[seoMonth(d, month)];
        const watch = has ? watchList(d, month) : [];
        const er = engRate(m);
        const rows: [string, string][] = [
          ['Reach', m?.reach !== undefined ? inr(m.reach) : '—'],
          ['Engagement rate', er !== undefined ? `${inr(er, 1)}%` : '—'],
          ['Follower growth', growth(m) !== undefined ? inr(growth(m)!) : '—'],
          ['Organic traffic', m?.organicTraffic !== undefined ? inr(m.organicTraffic) : '—'],
          ['Avg engagement time', m?.avgEngagementTime !== undefined ? fmtDuration(m.avgEngagementTime) : '—'],
          ['Bounce rate', m?.bounceRate !== undefined ? `${inr(m.bounceRate, 1)}%` : '—'],
          ['Keywords in top 10', s ? `${s.top10} of ${s.keywords}` : '—'],
          ['Business value', m?.revenueInfluenced !== undefined ? `₹${inr(m.revenueInfluenced)}` : '—'],
        ];
        return (
          <button key={d.key} onClick={() => onOpen(d.key)} className="card card-pad text-left transition hover:border-teal-400/60">
            <div className="flex items-start justify-between gap-2">
              <div className="font-display font-bold text-white">{d.name}</div>
              {watch.length > 0 && <span className="rounded-full bg-rag-red/15 px-2 py-0.5 text-[10px] text-coral-300">Needs attention</span>}
            </div>
            {has ? (
              <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1 text-xs">
                {rows.map(([k, v]) => (<div key={k} className="flex justify-between gap-2 border-b border-ink-800 py-0.5"><dt className="text-gray-400">{k}</dt><dd className="tabular-nums text-gray-100">{v}</dd></div>))}
              </dl>
            ) : <div className="mt-2 text-xs text-ink-500">No figures for {monthName(month, true)} yet.</div>}
            {watch.length > 0 && <div className="mt-2 text-[11px] text-coral-300">{watch[0]}</div>}
            <div className="mt-2 text-[11px] text-teal-300">Open dashboard →</div>
          </button>
        );
      })}
    </div>
  );
}

