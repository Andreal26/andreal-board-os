import type { PostingSummary } from '@/server/ops-postings';

const shortDate = (s: string) => new Date(`${s}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const TH = 'px-2 py-2 text-right text-[11px] font-medium uppercase tracking-wide text-gray-400';

export default function Postings({ s }: { s: PostingSummary }) {
  const tiles: [string, number, string][] = [
    ['Pending today', s.pendingToday, s.pendingToday ? 'text-rag-red' : 'text-rag-green'],
    ['— overdue', s.overdue, s.overdue ? 'text-rag-red' : 'text-gray-300'],
    ['— due today', s.dueToday, 'text-rag-amber'],
    [`Still to post by ${shortDate(s.monthEnd)}`, s.remainingMonth, 'text-white'],
    ['Posted this month', s.postedMonth, 'text-rag-green'],
    ['Open posts with no date', s.undated, s.undated ? 'text-rag-amber' : 'text-gray-300'],
  ];
  return (
    <section id="postings" className="card card-pad space-y-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="font-display text-sm font-bold uppercase tracking-wider text-teal-300">Postings — as of today, {shortDate(s.today)}</h2>
        <span className="text-[11px] text-gray-400">Zoho Projects · &quot;Calendar Post&quot; task list of each DM project · a post&apos;s due date = its posting date</span>
      </div>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
        {tiles.map(([l, v, c]) => (
          <div key={l} className="rounded-lg border border-ink-700 px-3 py-2">
            <div className={`font-display text-2xl font-extrabold tabular-nums ${c}`}>{v}</div>
            <div className="text-[11px] text-gray-400">{l}</div>
          </div>
        ))}
      </div>
      {s.byClient.length > 0 && (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead><tr className="border-b border-ink-700">
              <th className={`${TH} text-left`}>Client</th><th className={TH}>Overdue</th><th className={TH}>Due today</th><th className={TH}>Still to post this month</th><th className={TH}>Posted this month</th><th className={TH}>No date</th>
            </tr></thead>
            <tbody>
              {s.byClient.map((c) => (
                <tr key={c.client} className="border-b border-ink-800">
                  <td className="px-2 py-1.5 text-left text-gray-100">{c.client}</td>
                  <td className={`px-2 py-1.5 text-right tabular-nums ${c.overdue ? 'font-semibold text-rag-red' : 'text-gray-500'}`}>{c.overdue}</td>
                  <td className={`px-2 py-1.5 text-right tabular-nums ${c.dueToday ? 'text-rag-amber' : 'text-gray-500'}`}>{c.dueToday}</td>
                  <td className="px-2 py-1.5 text-right tabular-nums text-gray-100">{c.remainingMonth}</td>
                  <td className="px-2 py-1.5 text-right tabular-nums text-rag-green">{c.postedMonth}</td>
                  <td className={`px-2 py-1.5 text-right tabular-nums ${c.undated ? 'text-rag-amber' : 'text-gray-500'}`}>{c.undated}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {s.pendingList.length > 0 && (
        <details className="text-sm">
          <summary className="cursor-pointer text-xs text-teal-300">Show the {s.pendingList.length} pending posts</summary>
          <ul className="mt-2 space-y-1">
            {s.pendingList.map((p) => (
              <li key={p.id} className="flex flex-wrap gap-x-3 border-b border-ink-800 pb-1 text-xs">
                <span className={p.due && p.due < s.today ? 'text-rag-red' : 'text-rag-amber'}>{p.due ? shortDate(p.due) : '—'}</span>
                <span className="text-gray-400">{p.client}</span>
                <span className="text-gray-100">{p.name}</span>
                <span className="text-gray-500">{p.status}{p.owners ? ` · ${p.owners}` : ''}</span>
              </li>
            ))}
          </ul>
        </details>
      )}
      <p className="text-[11px] text-gray-400">Pending today = open posts due today or earlier. COPY, DESIGN, Correction and approval steps are not counted as posts. Open posts with no due date can&apos;t be tracked against a date — give them their posting date in Zoho.</p>
    </section>
  );
}
