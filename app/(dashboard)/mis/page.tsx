import { requireUser, canViewDept } from '@/server/auth';
import { misConfigured } from '@/server/team-mis';

export const dynamic = 'force-dynamic';

export default async function TeamMisPage() {
  const user = await requireUser();
  if (!canViewDept(user, 'hr')) return <p className="text-gray-400">You don&apos;t have access to the Team MIS.</p>;
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <div className="kicker">Department data</div>
          <h1 className="h-display mt-1 text-3xl">Team MIS</h1>
          <p className="mt-1 text-sm text-gray-400">Team and employee scores, live from the MIS Google Sheets.</p>
        </div>
        {misConfigured() && <a href="/mis-app/index.html" target="_blank" rel="noreferrer" className="text-xs text-teal-300 hover:underline">Open full screen ↗</a>}
      </div>
      <iframe src="/mis-app/index.html" title="Team MIS" className="h-[calc(100vh-170px)] min-h-[640px] w-full rounded-xl border border-ink-700 bg-white" />
    </div>
  );
}
