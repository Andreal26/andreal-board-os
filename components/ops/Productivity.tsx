import { Fragment } from 'react';
import { PROD_PERIODS, type ProdPeriod, type ProdRow } from '@/server/ops-productivity';

const fmt = (v: number | null) => (v === null ? '—' : `${v.toLocaleString('en-IN', { maximumFractionDigits: 1 })}%`);
const h = (v: number) => v.toLocaleString('en-IN', { maximumFractionDigits: 1 });
/** Occupancy / Utilization: green 80%+, amber 60–79%, red below. Efficiency: green 100%+, amber 85–99%, red below. */
const tone = (v: number | null, kind: 'occ' | 'eff') => {
  if (v === null) return 'text-gray-500';
  const [g, a] = kind === 'eff' ? [100, 85] : [80, 60];
  return v >= g ? 'text-rag-green' : v >= a ? 'text-rag-amber' : 'text-rag-red';
};
/** The last Monday–Saturday on or before a date. */
const lastWorkday = (s: string) => { let d = new Date(`${s}T00:00:00Z`); while (d.getUTCDay() === 0) d = new Date(d.getTime() - 86400_000); return d.toISOString().slice(0, 10); };
const shortDate = (s: string) => new Date(`${s}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });

function Row({ r, strong }: { r: ProdRow; strong?: boolean }) {
  return (
    <tr className={`border-b border-ink-800 ${strong ? 'bg-white/[0.03] font-semibold' : ''}`}>
      <td className="px-2 py-1.5 text-left text-gray-100">{r.person}</td>
      <td className={`px-2 py-1.5 text-right tabular-nums ${tone(r.occupancy, 'occ')}`}>{fmt(r.occupancy)}</td>
      <td className={`px-2 py-1.5 text-right tabular-nums ${tone(r.efficiency, 'eff')}`}>{fmt(r.efficiency)}</td>
      <td className={`px-2 py-1.5 text-right tabular-nums ${tone(r.utilization, 'occ')}`}>{fmt(r.utilization)}</td>
      <td className="px-2 py-1.5 text-right tabular-nums text-gray-400">{h(r.available)}</td>
      <td className="px-2 py-1.5 text-right tabular-nums text-gray-400">{h(r.assigned)}</td>
      <td className="px-2 py-1.5 text-right tabular-nums text-gray-400">{h(r.completedEst)}</td>
      <td className="px-2 py-1.5 text-right tabular-nums text-gray-400">{r.actualOnCompleted ? `${h(r.effEst)} / ${h(r.actualOnCompleted)}` : '—'}</td>
      <td className="px-2 py-1.5 text-right tabular-nums text-gray-400">{h(r.logged)}</td>
      <td className="px-2 py-1.5 text-right tabular-nums text-gray-400">{r.lastLog ? shortDate(r.lastLog) : '—'}</td>
    </tr>
  );
}

export default function Productivity({ data, period }: { data: { range: { from: string; to: string }; rows: ProdRow[]; teams: ProdRow[]; total: ProdRow | null }; period: ProdPeriod }) {
  const TH = 'px-2 py-2 text-right text-[11px] font-medium uppercase tracking-wide text-gray-400';
  return (
    <section className="card card-pad space-y-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="font-display text-sm font-bold uppercase tracking-wider text-teal-300">Productivity — Occupancy · Efficiency · Utilization</h2>
        <div className="flex flex-wrap gap-1 text-xs">
          {PROD_PERIODS.map((p) => (
            <a key={p.key} href={`/d/operations?prod=${p.key}`} className={`rounded-md border px-2.5 py-1 ${p.key === period ? 'border-teal-400 bg-teal-400 font-semibold text-ink-950' : 'border-ink-700 text-gray-300 hover:border-ink-500'}`}>{p.label}</a>
          ))}
        </div>
      </div>
      <p className="text-[11px] text-gray-400">
        {shortDate(data.range.from)} – {shortDate(data.range.to)} · <b className="text-gray-300">Occupancy</b> = assigned task hours ÷ available hours ·{' '}
        <b className="text-gray-300">Efficiency</b> = estimated hours ÷ actual hours taken (completed tasks) · <b className="text-gray-300">Utilization</b> = estimated hours of completed tasks ÷ available hours ·
        available = working days (Mon–Sat) × 8 h{period === 'mtd' ? ' minus leave' : ''}. Efficiency counts only completed tasks that have a real estimate and time logged against them — Zoho&apos;s automatic 9 h-per-day estimate (task set to &quot;1 day&quot; with no hours typed) and 1-minute placeholders are left out
        {data.total ? <> (based on <b className="text-gray-300">{data.total.effTasks}</b> of {data.total.doneTasks} completed task assignments)</> : ''}. From Zoho Projects task estimates and time logs.
      </p>
      {data.total?.lastLog && data.total.lastLog < lastWorkday(data.range.to) && (
        <div className="rounded-lg border border-rag-amber/50 bg-rag-amber/[0.08] px-3 py-2 text-xs text-amber-200">⚠ No time has been logged in Zoho Projects after {shortDate(data.total.lastLog)} — figures after that date are incomplete until the team logs their hours.</div>
      )}
      {!data.total ? <p className="text-sm text-gray-400">No task estimates or time logs for this period yet.</p> : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-ink-700">
                <th className={`${TH} text-left`}>Person</th><th className={TH}>Occupancy</th><th className={TH}>Efficiency</th><th className={TH}>Utilization</th>
                <th className={TH}>Avail. h</th><th className={TH}>Assigned h</th><th className={TH}>Est. h done</th><th className={TH}>Est. / actual h (logged tasks)</th><th className={TH}>Logged h</th><th className={TH}>Last log</th>
              </tr>
            </thead>
            <tbody>
              <Row r={data.total} strong />
              {data.teams.map((t) => (
                <Fragment key={t.team}>
                  <tr className="bg-ink-850"><td colSpan={10} className="px-2 pb-1 pt-3 text-[11px] font-semibold uppercase tracking-wider text-teal-300">{t.team}</td></tr>
                  <Row r={{ ...t, person: `${t.team} — team` }} strong />
                  {data.rows.filter((r) => r.team === t.team).map((r) => <Row key={r.person} r={r} />)}
                </Fragment>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
