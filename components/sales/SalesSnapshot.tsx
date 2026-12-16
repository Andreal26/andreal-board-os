'use client';
import { useState, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import type { SalesSnapshot as Snap, Cell, PeriodKey, SalesTargets, CompanyBlock } from '@/server/sales-snapshot';

const COLS: { key: PeriodKey; label: string }[] = [
  { key: 'yday', label: 'Last day' }, { key: 'wtd', label: 'WTD' }, { key: 'mtd', label: 'MTD' }, { key: 'ytd', label: 'YTD' },
];
const inr = (v: number) => v.toLocaleString('en-IN', { maximumFractionDigits: 0 });
const money = (v: number) => (v >= 1e7 ? `₹${(v / 1e7).toLocaleString('en-IN', { maximumFractionDigits: 2 })} Cr` : v >= 1e5 ? `₹${(v / 1e5).toLocaleString('en-IN', { maximumFractionDigits: 1 })} L` : `₹${inr(v)}`);
const monthName = (m: string) => new Date(`${m}-01T00:00:00Z`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const shortDate = (s: string) => new Date(`${s}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
/** Red below 80%, yellow 80–99%, green at 100%+ */
const tone = (pct: number | null) => (pct === null ? 'text-gray-100' : pct >= 100 ? 'text-rag-green' : pct >= 80 ? 'text-rag-amber' : 'text-rag-red');
const dot = (pct: number | null) => (pct === null ? '' : pct >= 100 ? 'bg-rag-green' : pct >= 80 ? 'bg-rag-amber' : 'bg-rag-red');

function Num({ c }: { c: Cell }) {
  return (
    <div className="leading-tight">
      <span className={`font-semibold tabular-nums ${tone(c.pct)}`}>{inr(c.actual)}</span>
      {c.target !== null && <span className="text-[11px] text-gray-400"> / {inr(Math.round(c.target))}</span>}
      {c.pct !== null && <div className={`text-[11px] tabular-nums ${tone(c.pct)}`}>{c.pct}%{c.remaining ? <span className="text-gray-400"> · {inr(c.remaining)} left</span> : ''}</div>}
    </div>
  );
}

const TH = 'px-2 py-2 text-right text-[11px] font-medium uppercase tracking-wide text-gray-400';
const TD = 'px-2 py-1.5 text-right align-top';

const fmtN = (n: number) => n.toLocaleString('en-IN');
function targetLine(t: SalesTargets['effort'][string]) {
  const part = (label: string, d?: number, m?: number, y?: number) => {
    const bits = [d ? `${fmtN(d)}/day` : '', m ? `${fmtN(m)}/month` : '', y ? `${fmtN(y)}/year` : ''].filter(Boolean);
    return bits.length ? `${label} ${bits.join(' · ')}` : '';
  };
  const out = [part('Calls', t.calls, t.callsMonth, t.callsYear), part('Meetings', t.meetings, t.meetingsMonth, t.meetingsYear)].filter(Boolean);
  return out.length ? `Target — ${out.join(' | ')}` : 'No target set';
}

function Effort({ s }: { s: Snap }) {
  /** Team total; a team target and % only when everyone listed has a target (else the % would mislead). */
  const total = (kind: 'calls' | 'meetings', k: PeriodKey): Cell => {
    const actual = s.effort.reduce((a, r) => a + r[kind][k].actual, 0);
    const current = s.effort.filter((r) => !r.person.startsWith('Earlier'));
    const all = current.length > 0 && current.every((r) => r[kind][k].target !== null);
    const target = all ? current.reduce((a, r) => a + (r[kind][k].target ?? 0), 0) : null;
    return { actual, target, pct: target ? Math.round((actual / target) * 1000) / 10 : null, remaining: target ? Math.max(0, Math.round(target - actual)) : null };
  };
  return (
    <section className="card card-pad">
      <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="font-display text-sm font-bold uppercase tracking-wider text-teal-300">1 · Effort — calls and meetings vs target</h2>
        <span className="text-[11px] text-gray-400">{s.month ? `${monthName(s.month)} · totals to ${shortDate(s.ranges.ytd.to)}` : `Running totals to today, ${shortDate(s.ranges.ytd.to)}`} · WTD from {shortDate(s.ranges.wtd.from)} · YTD from {shortDate(s.ranges.ytd.from)} · targets Mon–Fri, Saturday calls still count</span>
      </div>
      {s.effort.length === 0 ? <p className="text-sm text-gray-400">No calls or meetings synced yet — run Sync integrations in Settings.</p> : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-ink-700">
                <th className={`${TH} text-left`} rowSpan={2}>Person</th>
                <th className={`${TH} border-l border-ink-700 text-center`} colSpan={4}>Calls</th>
                <th className={`${TH} border-l border-ink-700 text-center`} colSpan={4}>Meetings</th>
              </tr>
              <tr className="border-b border-ink-700">
                {COLS.map((c) => <th key={`c${c.key}`} className={`${TH} ${c.key === 'yday' ? 'border-l border-ink-700' : ''}`}>{c.label}</th>)}
                {COLS.map((c) => <th key={`m${c.key}`} className={`${TH} ${c.key === 'yday' ? 'border-l border-ink-700' : ''}`}>{c.label}</th>)}
              </tr>
            </thead>
            <tbody>
              {s.effort.map((r) => (
                <tr key={r.person} className="border-b border-ink-800">
                  <td className="px-2 py-1.5 text-left text-gray-100">
                    {r.person}
                    <div className="text-[11px] text-gray-400">{r.person.startsWith('Earlier') ? 'No calls in the last 60 days' : targetLine(r.targets)}</div>
                  </td>
                  {COLS.map((c) => <td key={`c${c.key}`} className={`${TD} ${c.key === 'yday' ? 'border-l border-ink-800' : ''}`}><Num c={r.calls[c.key]} /></td>)}
                  {COLS.map((c) => <td key={`m${c.key}`} className={`${TD} ${c.key === 'yday' ? 'border-l border-ink-800' : ''}`}><Num c={r.meetings[c.key]} /></td>)}
                </tr>
              ))}
              <tr className="bg-white/[0.03]">
                <td className="px-2 py-1.5 text-left font-semibold text-white">Team</td>
                {COLS.map((c) => <td key={`c${c.key}`} className={`${TD} ${c.key === 'yday' ? 'border-l border-ink-800' : ''}`}><Num c={total('calls', c.key)} /></td>)}
                {COLS.map((c) => <td key={`m${c.key}`} className={`${TD} ${c.key === 'yday' ? 'border-l border-ink-800' : ''}`}><Num c={total('meetings', c.key)} /></td>)}
              </tr>
            </tbody>
          </table>
        </div>
      )}
      <p className="mt-2 text-[11px] text-gray-400">Last day and WTD targets = daily target × Monday–Friday days (Saturday calls count but carry no target); MTD = monthly target and YTD = annual target where set, otherwise daily × working days so far. Last day = {shortDate(s.ranges.yday.from)}. Source: Zoho CRM Calls by Caller and Call Start Time, every call status counted (same as the CRM &quot;WTD MTD YTD&quot; dashboard); meetings by Meeting generated by, Failed not counted. Green 100%+, yellow 80–99%, red below 80%.</p>
    </section>
  );
}

function CompanyCard({ b }: { b: CompanyBlock }) {
  const rows: { label: string; sub?: boolean; cells: (k: PeriodKey) => ReactNode }[] = [
    { label: 'RFQs added', cells: (k) => <Num c={b.rfqAdded[k]} /> },
    { label: b.closingSource === 'Estimate to Job' ? 'Closed jobs (Estimate to Job)' : 'RFQs closed (won)', cells: (k) => <Num c={b.won[k]} /> },
    { label: b.closingSource === 'Estimate to Job' ? 'Closing value (Estimate to Job)' : 'Won value', cells: (k) => <span className="tabular-nums text-gray-100">{b.wonValue[k] ? money(b.wonValue[k]) : '—'}</span> },
    { label: 'Lost', cells: (k) => <span className="tabular-nums text-gray-300">{b.lost[k]}</span> },
    { label: 'Closing % (Deals: won ÷ won + lost)', cells: (k) => <span className={`tabular-nums ${b.closingPct[k] === null ? 'text-gray-500' : 'text-gray-100'}`}>{b.closingPct[k] === null ? '—' : `${b.closingPct[k]}%`}</span> },
    { label: 'Running — still open of RFQs added', cells: (k) => <span className="tabular-nums text-gray-100">{b.running[k].count}{b.running[k].pct !== null ? <span className="text-[11px] text-gray-400"> · {b.running[k].pct}%</span> : ''}</span> },
    { label: 'Existing clients — RFQs added / closed', cells: (k) => <span className="tabular-nums text-gray-100">{b.existing.added[k]} / {b.existing.won[k]}</span> },
    { label: 'Outbound — added / closed', cells: (k) => <span className="tabular-nums text-gray-100">{b.outbound.added[k]} / {b.outbound.won[k]}</span> },
    { label: 'Inbound — leads in / closed', cells: (k) => <span className="tabular-nums text-gray-100">{b.inbound.added[k]} / {b.inbound.won[k]}</span> },
  ];
  const p = b.pipeline;
  const w = p.pct === null ? 0 : Math.min(100, p.pct);
  return (
    <section className="card card-pad space-y-3">
      <h3 className="font-display text-lg font-extrabold text-white">{b.company}</h3>
      <div>
        <div className="flex items-baseline justify-between text-sm">
          <span className="text-gray-300">Pipeline <span className="text-[11px] text-gray-400">(Hot + Warm + Cold deals)</span></span>
          <span className={`font-semibold tabular-nums ${tone(p.pct)}`}>{money(p.value)}{p.target ? <span className="text-gray-400"> of {money(p.target)} · {p.pct}%</span> : ''}</span>
        </div>
        {p.target ? <div className="mt-1 h-2 overflow-hidden rounded-full bg-ink-800"><div className={`h-full rounded-full ${dot(p.pct)}`} style={{ width: `${w}%` }} /></div> : null}
        <div className="mt-1.5 flex flex-wrap gap-x-3 text-[11px] text-gray-400">
          <span>Hot <b className="text-rag-red">{money(p.hot)}</b></span><span>Warm <b className="text-rag-amber">{money(p.warm)}</b></span><span>Cold <b className="text-sky-300">{money(p.cold)}</b></span>
          <span>{p.deals} deals · WORK DONE FOR {b.company.toUpperCase()} · FY {p.years.join(', ')}</span>
        </div>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead><tr className="border-b border-ink-700"><th className={`${TH} text-left`}>Results</th>{COLS.map((c) => <th key={c.key} className={TH}>{c.label}</th>)}</tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.label} className="border-b border-ink-800 last:border-0">
                <td className="px-2 py-1.5 text-left text-gray-200">{r.label}</td>
                {COLS.map((c) => <td key={c.key} className={TD}>{r.cells(c.key)}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="flex flex-wrap gap-1.5 text-xs">
        {[
          ['Deals (all)', b.totalDeals, ''], ['Open deals', b.status.open, ''], ['Hot', b.status.hot, 'text-rag-red'], ['Warm', b.status.warm, 'text-rag-amber'], ['Cold', b.status.cold, 'text-sky-300'],
          ['Quiet 14+ days', b.status.quiet, b.status.quiet ? 'text-rag-amber' : ''], ['Won this month', b.status.wonMtd, 'text-rag-green'], ['Lost this month', b.status.lostMtd, ''],
        ].map(([l, v, c]) => (
          <span key={String(l)} className="rounded-full border border-ink-700 px-2.5 py-1 text-gray-300">{l} <b className={`tabular-nums ${c || 'text-white'}`}>{v}</b></span>
        ))}
      </div>
    </section>
  );
}

function Leads({ s }: { s: Snap }) {
  const l = s.leads!;
  const stages = ['Hot', 'Warm', 'Cold', 'None', 'Lost'];
  const all = l.stageAll && Object.keys(l.stageAll).length ? l.stageAll : null;
  const statusOrder = Object.entries(l.byStatus).sort((a, b) => b[1] - a[1]);
  return (
    <section className="card card-pad">
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="font-display text-sm font-bold uppercase tracking-wider text-teal-300">2 · Leads — working leads and lead pipeline</h2>
        <span className="text-[11px] text-gray-400">Zoho CRM Leads · all companies · {inr(l.total)} leads read</span>
      </div>
      <div className="grid gap-4 lg:grid-cols-3">
        <div>
          <div className="text-[11px] text-gray-400">Working leads</div>
          <div className="font-display text-3xl font-extrabold text-white">{inr(l.working)}</div>
          <div className="text-[11px] text-gray-400">of {inr(l.total)} leads · Active, Contacted, Pre-Qualified, MQL, SQL, Cadence</div>
          <div className="mt-2 text-[11px] text-gray-400">Leads added (Created Time): last day <b className="text-gray-100">{l.added.yday}</b> · WTD <b className="text-gray-100">{l.added.wtd}</b> · MTD <b className="text-gray-100">{l.added.mtd}</b> · YTD <b className="text-gray-100">{l.added.ytd}</b></div>
        </div>
        <div>
          <div className="mb-1 text-[11px] text-gray-400">Leads pipeline (all leads by Lead Stage — same as the CRM &quot;26-27 Dashboard&quot;)</div>
          <div className="grid grid-cols-5 gap-2">
            {stages.map((k) => (
              <div key={k} className="rounded-lg border border-ink-700 px-1 py-2 text-center">
                <div className={`font-display text-lg font-extrabold ${k === 'Hot' ? 'text-rag-red' : k === 'Warm' ? 'text-rag-amber' : k === 'Cold' ? 'text-sky-300' : 'text-gray-400'}`}>{inr((all ?? l.stageWorking)[k] ?? (k === 'None' ? (all ?? l.stageWorking)['Not set'] ?? 0 : 0))}</div>
                <div className="text-[11px] text-gray-400">{k}</div>
              </div>
            ))}
          </div>
        </div>
        <div>
          <div className="mb-1 text-[11px] text-gray-400">All leads by status</div>
          <div className="flex flex-wrap gap-1.5 text-xs">
            {statusOrder.map(([k, v]) => <span key={k} className="rounded-full border border-ink-700 px-2.5 py-1 text-gray-300">{k} <b className="tabular-nums text-white">{inr(v)}</b></span>)}
          </div>
        </div>
      </div>
    </section>
  );
}

function TargetsForm({ s, onClose }: { s: Snap; onClose: () => void }) {
  const router = useRouter();
  const [t, setT] = useState<SalesTargets>(() => {
    const effort = { ...s.targets.effort };
    for (const r of s.effort) if (!effort[r.person] && !r.person.startsWith('Earlier')) effort[r.person] = {};
    return { ...s.targets, effort };
  });
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState('');
  type F = 'calls' | 'meetings' | 'callsMonth' | 'meetingsMonth' | 'callsYear' | 'meetingsYear';
  const setEffort = (p: string, k: F, v: string) => setT((x) => ({ ...x, effort: { ...x.effort, [p]: { ...x.effort[p], [k]: v === '' ? undefined : Number(v) } } }));
  const setCo = (field: 'rfqPerMonth' | 'wonPerMonth' | 'pipeline', c: string, v: string) => setT((x) => ({ ...x, [field]: { ...x[field], [c]: v === '' ? null : Number(v) } }));
  const save = async () => {
    setSaving(true); setErr('');
    const res = await fetch('/api/sales/targets', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(t) });
    setSaving(false);
    if (!res.ok) { setErr((await res.json().catch(() => ({})))?.error ?? 'Could not save'); return; }
    onClose(); router.refresh();
  };
  const inp = 'w-24 rounded-md border border-ink-700 bg-ink-900 px-2 py-1 text-right text-sm text-white placeholder:text-gray-600 focus:border-teal-400 focus:outline-none';
  const th = 'px-1 text-[11px] font-medium text-gray-400';
  // Empty monthly / annual boxes show what the daily target adds up to (greyed); that is what MTD / YTD use until a number is typed.
  const cols: { f: F; label: string; base?: 'calls' | 'meetings'; days?: number }[] = [
    { f: 'calls', label: 'Daily' }, { f: 'callsMonth', label: 'Monthly', base: 'calls', days: s.workDays.month }, { f: 'callsYear', label: 'Annual', base: 'calls', days: s.workDays.year },
    { f: 'meetings', label: 'Daily' }, { f: 'meetingsMonth', label: 'Monthly', base: 'meetings', days: s.workDays.month }, { f: 'meetingsYear', label: 'Annual', base: 'meetings', days: s.workDays.year },
  ];
  return (
    <section className="card card-pad space-y-4">
      <h2 className="font-display text-sm font-bold uppercase tracking-wider text-teal-300">Set targets</h2>
      <div>
        <div className="mb-1 text-xs text-gray-400">Calls and meetings per person — daily (Mon–Fri), monthly and annual (April–March)</div>
        <div className="overflow-x-auto">
          <table className="text-sm">
            <thead>
              <tr>
                <th className={`${th} pr-3 text-left`} rowSpan={2}>Person</th>
                <th className={`${th} border-l border-ink-700 text-center`} colSpan={3}>Calls</th>
                <th className={`${th} border-l border-ink-700 text-center`} colSpan={3}>Meetings</th>
              </tr>
              <tr>{cols.map((c, i) => <th key={c.f} className={`${th} ${i === 0 || i === 3 ? 'border-l border-ink-700' : ''}`}>{c.label}</th>)}</tr>
            </thead>
            <tbody>
              {Object.keys(t.effort).filter((p) => !p.startsWith('Earlier')).map((p) => (
                <tr key={p}>
                  <td className="py-1 pr-3 text-gray-200">{p}</td>
                  {cols.map((c, i) => {
                    const daily = c.base ? t.effort[p][c.base] : undefined;
                    const hint = daily && c.days ? String(Math.round(daily * c.days)) : '';
                    return (
                      <td key={c.f} className={`px-1 ${i === 0 || i === 3 ? 'border-l border-ink-700 pl-2' : ''}`}>
                        <label className="sr-only" htmlFor={`${c.f}-${p}`}>{c.label} {c.f.startsWith('calls') ? 'calls' : 'meetings'} target for {p}</label>
                        <input id={`${c.f}-${p}`} type="number" min={0} step={c.f === 'meetings' ? '0.5' : '1'} className={inp} placeholder={hint}
                          value={t.effort[p][c.f] ?? ''} onChange={(e) => setEffort(p, c.f, e.target.value)} />
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-1 text-[11px] text-gray-400">
          Last day and WTD use the daily target. MTD uses the monthly target, YTD the annual target; if those are left empty, they use the daily target × working days ({s.workDays.month} this month, {s.workDays.year} this financial year — shown greyed).
        </p>
      </div>
      <div>
        <div className="mb-1 text-xs text-gray-400">Per company</div>
        <table className="text-sm">
          <thead><tr><th className="pr-3 text-left text-[11px] text-gray-400" /><th className="px-1 text-[11px] text-gray-400">Andreal</th><th className="px-1 text-[11px] text-gray-400">Anderson</th></tr></thead>
          <tbody>
            {([['rfqPerMonth', 'RFQs per month'], ['wonPerMonth', 'Closures per month'], ['pipeline', 'Pipeline target (₹)']] as const).map(([f, l]) => (
              <tr key={f}>
                <td className="py-1 pr-3 text-gray-200">{l}</td>
                {['Andreal', 'Anderson'].map((c) => (
                  <td key={c} className="px-1"><label className="sr-only" htmlFor={`${f}-${c}`}>{l} for {c}</label><input id={`${f}-${c}`} type="number" min={0} className={`${inp} ${f === 'pipeline' ? 'w-32' : ''}`} value={t[f][c] ?? ''} onChange={(e) => setCo(f, c, e.target.value)} /></td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {err && <p className="text-sm text-rag-red">{err}</p>}
      <div className="flex gap-2">
        <button onClick={save} disabled={saving} className="rounded-md bg-teal-400 px-4 py-2 text-sm font-semibold text-ink-950 disabled:opacity-50">{saving ? 'Saving…' : 'Save targets'}</button>
        <button onClick={onClose} className="rounded-md border border-ink-700 px-4 py-2 text-sm text-gray-300">Cancel</button>
      </div>
    </section>
  );
}

function MonthFilter({ s }: { s: Snap }) {
  const router = useRouter();
  return (
    <label className="flex items-center gap-2 text-xs text-gray-400">
      Month
      <select
        className="rounded-md border border-ink-700 bg-ink-900 px-2 py-1.5 text-sm text-white focus:border-teal-400 focus:outline-none"
        value={s.month ?? ''}
        onChange={(e) => router.push(e.target.value ? `/d/sales?month=${e.target.value}` : '/d/sales')}
      >
        <option value="">This month — to date</option>
        {s.months.map((m) => <option key={m} value={m}>{monthName(m)}</option>)}
      </select>
    </label>
  );
}

export default function SalesSnapshot({ snapshot, canEditTargets }: { snapshot: Snap; canEditTargets: boolean }) {
  const [editing, setEditing] = useState(false);
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <MonthFilter s={snapshot} />
        {canEditTargets && !editing && <button onClick={() => setEditing(true)} className="rounded-md bg-teal-400 px-3 py-1.5 text-xs font-semibold text-ink-950 hover:bg-teal-300">Set targets</button>}
      </div>
      {editing && <TargetsForm s={snapshot} onClose={() => setEditing(false)} />}
      <Effort s={snapshot} />
      {snapshot.leads && <Leads s={snapshot} />}
      <div className="kicker">3 · Results, existing clients, outbound / inbound — by company</div>
      <div className="grid gap-4 xl:grid-cols-2">
        {snapshot.companies.map((b) => <CompanyCard key={b.company} b={b} />)}
      </div>
      <p className="text-[11px] text-gray-400">RFQ = a deal in Zoho CRM (Created Time). Andreal closing = CRM Estimate to Job, Closing Amount by Closing Date, departments Direct Bill, Campaign, Direct Purchase and Reimbursement left out (same rule as the CRM &quot;Andreal Closing Total&quot; widget, this financial year). Anderson closing = Deals marked Won (Closing Date). Existing / Outbound / Inbound closings use the job&apos;s Client Type (Andreal) or the deal&apos;s Type and Lead Source (Anderson). Pipeline = Deals, sum of Amount, Deal Status Hot / Warm / Cold, this and last financial year (same rule as the CRM &quot;Andreal PipeLine&quot; widget). The CRM is re-read every 2 hours between 08:00 and 20:00.</p>
    </div>
  );
}
