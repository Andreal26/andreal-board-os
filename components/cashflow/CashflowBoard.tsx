import type { CashflowSummary } from '@/server/cashflow';

const inr = (v: number) => `₹${v.toLocaleString('en-IN')}`;
const lakh = (v: number) => (Math.abs(v) >= 1e7 ? `₹${(v / 1e7).toFixed(2)} Cr` : Math.abs(v) >= 1e5 ? `₹${(v / 1e5).toFixed(2)} L` : inr(v));
const monthLabel = (ym: string) => new Date(`${ym}-01T00:00:00Z`).toLocaleDateString('en-GB', { month: 'short', year: '2-digit', timeZone: 'UTC' });
const dateLabel = (s: string) => (s === 'Previous years' ? s : s ? new Date(`${s}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: '2-digit', timeZone: 'UTC' }) : '—');

function Tile({ label, value, sub, tone }: { label: string; value: string; sub?: string; tone?: string }) {
  return (
    <div className="rounded-lg border border-ink-700 px-3 py-2.5">
      <div className="text-[11px] text-gray-400">{label}</div>
      <div className={`font-display text-2xl font-extrabold tabular-nums ${tone ?? 'text-white'}`}>{value}</div>
      {sub && <div className="mt-0.5 text-[11px] text-gray-400">{sub}</div>}
    </div>
  );
}

export default function CashflowBoard({ s }: { s: CashflowSummary }) {
  const maxMonth = Math.max(1, ...s.collections.byMonth.map((m) => m.value));
  const momChange = s.collections.lastMonth ? Math.round(((s.collections.thisMonth - s.collections.lastMonth) / s.collections.lastMonth) * 1000) / 10 : null;
  const maxAge = Math.max(1, ...s.receivables.ageing.map((a) => a.value));
  const ageColor = ['bg-rag-green', 'bg-teal-400', 'bg-rag-amber', 'bg-rag-red'];

  return (
    <div className="space-y-4">
      {/* 1 — Collections (money in) */}
      <section className="card card-pad space-y-3">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="font-display text-sm font-bold uppercase tracking-wider text-teal-300">1 · Collections — money received</h2>
          <span className="text-[11px] text-gray-400">Payment Response tab · {s.counts.payments} payments</span>
        </div>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          <Tile label="This financial year" value={lakh(s.collections.fy)} tone="text-rag-green" />
          <Tile label="This month" value={lakh(s.collections.thisMonth)} sub={momChange === null ? undefined : `${momChange >= 0 ? '▲' : '▼'} ${Math.abs(momChange)}% vs last month`} />
          <Tile label="Last month" value={lakh(s.collections.lastMonth)} />
          <Tile label="Collection rate (FY)" value={s.collectionRate === null ? '—' : `${s.collectionRate}%`} sub="collected ÷ (collected + this-year dues)" tone={s.collectionRate !== null && s.collectionRate >= 80 ? 'text-rag-green' : s.collectionRate !== null && s.collectionRate >= 60 ? 'text-rag-amber' : 'text-rag-red'} />
        </div>
        {s.collections.byMonth.length > 0 && (
          <div>
            <div className="mb-1 text-[11px] text-gray-400">Collections by month (this financial year)</div>
            <div className="flex items-end gap-1.5" style={{ height: 120 }}>
              {s.collections.byMonth.map((m) => (
                <div key={m.month} className="flex flex-1 flex-col items-center justify-end gap-1">
                  <div className="text-[9px] tabular-nums text-gray-400">{m.value ? lakh(m.value).replace('₹', '') : ''}</div>
                  <div className="w-full rounded-t bg-teal-400/70" style={{ height: `${Math.max(2, (m.value / maxMonth) * 92)}px` }} title={`${monthLabel(m.month)} · ${inr(m.value)}`} />
                  <div className="text-[9px] text-gray-500">{monthLabel(m.month).slice(0, 3)}</div>
                </div>
              ))}
            </div>
          </div>
        )}
      </section>

      {/* 2 — Receivables (money owed) */}
      <section className="card card-pad space-y-3">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="font-display text-sm font-bold uppercase tracking-wider text-teal-300">2 · Receivables — money owed to us</h2>
          <span className="text-[11px] text-gray-400">Current Yr Payment Dues + Outstanding · {s.counts.currentDues + s.counts.oldDues} invoices</span>
        </div>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          <Tile label="Total outstanding" value={lakh(s.receivables.total)} tone="text-white" />
          <Tile label="This year's dues" value={lakh(s.receivables.currentYear)} sub={`${s.counts.currentDues} invoices`} />
          <Tile label="Previous years (old)" value={lakh(s.receivables.previousYears)} sub={`${s.counts.oldDues} invoices · high risk`} tone={s.receivables.previousYears ? 'text-rag-red' : 'text-gray-300'} />
          <Tile label="Above 90 days" value={lakh(s.receivables.ageing[3].value)} tone={s.receivables.ageing[3].value ? 'text-rag-red' : 'text-rag-green'} />
        </div>
        <div>
          <div className="mb-1 text-[11px] text-gray-400">Ageing — how old the dues are</div>
          <div className="space-y-1.5">
            {s.receivables.ageing.map((a, i) => (
              <div key={a.bucket} className="flex items-center gap-2">
                <div className="w-20 text-[11px] text-gray-400">{a.bucket}</div>
                <div className="h-5 flex-1 overflow-hidden rounded bg-ink-800">
                  <div className={`h-full ${ageColor[i]}`} style={{ width: `${(a.value / maxAge) * 100}%` }} />
                </div>
                <div className="w-24 text-right text-xs tabular-nums text-gray-200">{lakh(a.value)}</div>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* 3 — By company + top clients */}
      <div className="grid gap-4 lg:grid-cols-2">
        <section className="card card-pad space-y-2">
          <h2 className="font-display text-sm font-bold uppercase tracking-wider text-teal-300">3 · By company</h2>
          <table className="w-full text-sm">
            <thead><tr className="border-b border-ink-700"><th className="py-1.5 text-left text-[11px] font-medium text-gray-400">Company</th><th className="py-1.5 text-right text-[11px] font-medium text-gray-400">Collected (FY)</th><th className="py-1.5 text-right text-[11px] font-medium text-gray-400">Outstanding</th></tr></thead>
            <tbody>
              {s.byCompany.map((c) => (
                <tr key={c.company} className="border-b border-ink-800">
                  <td className="py-1.5 text-gray-100">{c.company}</td>
                  <td className="py-1.5 text-right tabular-nums text-rag-green">{lakh(c.collectedFy)}</td>
                  <td className="py-1.5 text-right tabular-nums text-gray-200">{lakh(c.outstanding)}</td>
                </tr>
              ))}
              {s.byCompany.length === 0 && <tr><td colSpan={3} className="py-2 text-gray-400">No data yet.</td></tr>}
            </tbody>
          </table>
        </section>

        <section className="card card-pad space-y-2">
          <h2 className="font-display text-sm font-bold uppercase tracking-wider text-teal-300">4 · Top clients by outstanding</h2>
          <table className="w-full text-sm">
            <thead><tr className="border-b border-ink-700"><th className="py-1.5 text-left text-[11px] font-medium text-gray-400">Client</th><th className="py-1.5 text-right text-[11px] font-medium text-gray-400">Outstanding</th><th className="py-1.5 text-right text-[11px] font-medium text-gray-400">Oldest</th></tr></thead>
            <tbody>
              {s.topOutstanding.map((t) => (
                <tr key={t.party} className="border-b border-ink-800">
                  <td className="py-1.5 text-gray-100">{t.party}<span className="ml-1 text-[10px] text-gray-500">{t.company}</span></td>
                  <td className="py-1.5 text-right tabular-nums text-gray-200">{lakh(t.amount)}</td>
                  <td className="py-1.5 text-right text-[11px] text-gray-400">{dateLabel(t.oldest)}</td>
                </tr>
              ))}
              {s.topOutstanding.length === 0 && <tr><td colSpan={3} className="py-2 text-gray-400">Nothing outstanding.</td></tr>}
            </tbody>
          </table>
        </section>
      </div>

      <p className="text-[11px] text-gray-400">
        Collections = Payment Response tab (money actually received, by payment date and bank). Receivables = Current Yr Payment Dues (this financial year&apos;s unpaid invoices, aged by invoice date) + Outstanding (previous years&apos; unpaid invoices, all counted as 90+). Company split by Account (ATPL = Anderson; AIPL / ANDREAL / others = Andreal). Updated daily at 06:00.
      </p>
    </div>
  );
}
