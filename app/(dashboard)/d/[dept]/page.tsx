import { notFound } from 'next/navigation';
import { requireUser, scopeCompany, canViewDept, canEditDept, canManageTargets } from '@/server/auth';
import { DEPARTMENTS, isDeptKey } from '@/config/departments';
import { listRecords } from '@/server/records';
import FilterBar from '@/components/layout/FilterBar';
import RecordTable from '@/components/records/RecordTable';
import OpsProjectTable from '@/components/records/OpsProjectTable';
import KpiCard from '@/components/dashboard/KpiCard';
import { DEPT_PAGE_KPIS, KPI_LINKS } from '@/config/metrics';
import { getBoard } from '@/server/board';
import MarketingBoard from '@/components/marketing/MarketingBoard';
import SalesSnapshot from '@/components/sales/SalesSnapshot';
import { salesSnapshot } from '@/server/sales-snapshot';
import { getMarketingDashboards } from '@/server/integrations/marketing-sheets';

type Props = { params: Promise<{ dept: string }>; searchParams: Promise<{ company?: string; status?: string; where?: string; view?: string; brand?: string; month?: string }> };

export default async function DeptPage({ params, searchParams }: Props) {
  const user = await requireUser();
  const { dept } = await params;
  if (!isDeptKey(dept)) notFound();
  if (!canViewDept(user, dept)) return <p className="text-gray-400">You don&apos;t have access to this department.</p>;
  const sp = await searchParams;
  const company = scopeCompany(user, sp.company);
  const cfg = DEPARTMENTS[dept];
  if (dept === 'sales' && sp.view !== 'records' && !sp.where && !sp.status) {
    const snap = await salesSnapshot();
    return (
      <div className="space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="max-w-3xl">
            <div className="kicker">Department data</div>
            <h1 className="h-display mt-1 text-3xl">Sales — snapshot</h1>
            <p className="mt-1 text-sm text-gray-400">Effort and results from Zoho CRM, WTD / MTD / YTD against target.</p>
          </div>
          <a href="/d/sales?view=records" className="text-xs text-gray-400 hover:text-teal-300">Deal list →</a>
        </div>
        <SalesSnapshot snapshot={snap} canEditTargets={canManageTargets(user)} />
      </div>
    );
  }
  if (dept === 'marketing' && sp.view !== 'records' && !sp.where && company !== 'Anderson') {
    const dashboards = await getMarketingDashboards();
    return (
      <div className="space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="max-w-3xl">
            <div className="kicker">Department data</div>
            <h1 className="h-display mt-1 text-3xl">Marketing — client dashboards</h1>
            <p className="mt-1 text-sm text-gray-400">Each brand&apos;s client dashboard sheet, live. Updated daily at 06:00.</p>
          </div>
          <a href="/d/marketing?view=records" className="text-xs text-gray-400 hover:text-teal-300">Record list →</a>
        </div>
        <MarketingBoard dashboards={dashboards} initialBrand={sp.brand} initialMonth={sp.month} />
      </div>
    );
  }
  const records = await listRecords(dept, company);
  const canEdit = canEditDept(user, dept);
  const kpiIds = DEPT_PAGE_KPIS[dept] ?? [];
  const board = kpiIds.length ? await getBoard(company) : null;
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="max-w-3xl">
          <div className="kicker">Department data</div>
          <h1 className="h-display mt-1 text-3xl">{cfg.name}</h1>
          <p className="mt-1 text-sm text-gray-400">{cfg.purpose}</p>
          {!canEdit && <p className="mt-1 text-xs text-rag-amber">View only — ask an admin to make you an owner of this department to edit.</p>}
        </div>
        <FilterBar company={company} period="MTD" showPeriod={false} lockCompany={user.company !== 'All'} />
      </div>
      {board && (
        <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
          {kpiIds.map((id) => {
            const link = KPI_LINKS[id];
            const href = link ? link + (company !== 'All' ? `${link.includes('?') ? '&' : '?'}company=${company}` : '') : undefined;
            return <KpiCard key={id} id={id} value={board.kpis[id]} target={board.targets[id]} href={href} />;
          })}
        </div>
      )}
      {dept === 'operations' ? (
        <OpsProjectTable key={sp.status ?? ''} rows={JSON.parse(JSON.stringify(records))} canEdit={canEdit} company={company} initialFilter={sp.status} />
      ) : (
        <RecordTable key={`${sp.status ?? ''}|${sp.where ?? ''}`} dept={dept} rows={JSON.parse(JSON.stringify(records))} canEdit={canEdit} company={company} initialFilter={sp.status} where={sp.where} />
      )}
    </div>
  );
}
