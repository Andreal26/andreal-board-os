import type { TaskHit } from '@/server/ops-postings';

const shortDate = (s: string) => new Date(`${s}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: '2-digit', timeZone: 'UTC' });
const TH = 'px-2 py-2 text-left text-[11px] font-medium uppercase tracking-wide text-gray-400';

/** Find tasks in Zoho Projects by keyword and project — e.g. "Christmas" in "Baldwin". Plain GET form, so a search can be bookmarked. */
export default function TaskSearch({ q, project, hits, today }: { q: string; project: string; hits: TaskHit[] | null; today: string }) {
  const inp = 'rounded-md border border-ink-700 bg-ink-900 px-2 py-1.5 text-sm text-white focus:border-teal-400 focus:outline-none';
  const open = hits?.filter((h) => !h.closed).length ?? 0;
  return (
    <section id="tasks" className="card card-pad space-y-3">
      <h2 className="font-display text-sm font-bold uppercase tracking-wider text-teal-300">Find tasks</h2>
      <form method="get" action="/d/operations#tasks" className="flex flex-wrap items-end gap-2">
        <label className="flex flex-col text-[11px] text-gray-400">Task name contains
          <input name="tq" defaultValue={q} placeholder="e.g. Christmas" className={`${inp} w-56`} />
        </label>
        <label className="flex flex-col text-[11px] text-gray-400">Project contains
          <input name="tp" defaultValue={project} placeholder="e.g. Baldwin" className={`${inp} w-56`} />
        </label>
        <button className="rounded-md bg-teal-400 px-3 py-1.5 text-sm font-semibold text-ink-950 hover:bg-teal-300">Search</button>
        {(q || project) && <a href="/d/operations#tasks" className="text-xs text-gray-400 hover:text-teal-300">Clear</a>}
      </form>
      {hits && (
        hits.length === 0 ? <p className="text-sm text-gray-400">No tasks match.</p> : (
          <>
            <p className="text-xs text-gray-400">{hits.length} task{hits.length === 1 ? '' : 's'}{hits.length >= 300 ? ' (first 300)' : ''} · {open} open · {hits.length - open} closed</p>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead><tr className="border-b border-ink-700"><th className={TH}>Project</th><th className={TH}>Task list</th><th className={TH}>Task</th><th className={TH}>Status</th><th className={TH}>Due</th><th className={TH}>Done</th><th className={TH}>Owners</th></tr></thead>
                <tbody>
                  {hits.map((h) => {
                    const late = !h.closed && h.due && h.due < today;
                    return (
                      <tr key={h.id} className="border-b border-ink-800">
                        <td className="px-2 py-1.5 text-gray-300">{h.project}</td>
                        <td className="px-2 py-1.5 text-gray-400">{h.tasklist}</td>
                        <td className="px-2 py-1.5 text-gray-100" style={{ paddingLeft: `${8 + h.depth * 12}px` }}>{h.name}</td>
                        <td className={`px-2 py-1.5 ${h.closed ? 'text-rag-green' : late ? 'text-rag-red' : 'text-gray-200'}`}>{h.status}</td>
                        <td className={`px-2 py-1.5 tabular-nums ${late ? 'text-rag-red' : 'text-gray-300'}`}>{h.due ? shortDate(h.due) : '—'}</td>
                        <td className="px-2 py-1.5 tabular-nums text-gray-400">{h.done ? shortDate(h.done) : ''}</td>
                        <td className="px-2 py-1.5 text-gray-400">{h.owners}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </>
        )
      )}
    </section>
  );
}
