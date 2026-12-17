import { notFound } from 'next/navigation';
import { one } from '@/db/client';
import { requireUser, scopeCompany, canViewDept, canEditDept, canManageTargets } from '@/server/auth';
import { DEPARTMENTS, isDeptKey } from '@/config/departments';
import { listRecords } from '@/server/records';
import FilterBar from '@/components/layout/FilterBar';
import RecordTable from '@/components/records/RecordTable';
import OpsProjectTable from '@/components/records/OpsProjectTable';
import Productivity from '@/components/ops/Productivity';
import Postings from '@/components/ops/Postings';
import TaskSearch from '@/components/ops/TaskSearch';
import { postingSummary, searchTasks } from '@/server/ops-postings';
import { productivity, PROD_PERIODS, type ProdPeriod } from '@/server/ops-productivity';
import KpiCard from '@/components/dashboard/KpiCard';
import { DEPT_PAGE_KPIS, KPI_LINKS } from '@/config/metrics';
import { getBoard } from '@/server/board';
import MarketingBoard from '@/components/marketing/MarketingBoard';
import CashflowBoard from '@/components/cashflow/CashflowBoard';
import { cashflowSummary } from '@/server/cashflow';
import SalesSnapshot from '@/components/sales/SalesSnapshot';
import { salesSnapshot } from '@/server/sales-snapshot';
import { getMarketingDashboards } from '@/server/integrations/marketing-sheets';

type Props = { params: Promise<{ dept: string }>; searchParams: Promise<{ company?: string; status?: string; where?: string; view?: string; brand?: string; month?: string; prod?: string; tq?: string; tp?: string }> };

export default async function DeptPage({ params, searchParams }: Props) {
  const user = await requireUser();
  const { dept } = await params;
  if (!isDeptKey(dept)) notFound();
  if (!canViewDept(user, dept)) return <p className="text-gray-400">You don&apos;t have access to this department.</p>;
  const sp = await searchParams;
  const company = scopeCompany(user, sp.company);
  const cfg = DEPARTMENTS[dept];
  if (dept === 'sales' && sp.view !== 'records' && !sp.where && !sp.status) {
    const snap = await salesSnapshot(undefined, sp.month ?? null);
    return (
      <div className="space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="max-w-3xl">
            <div className="kicker">Department data</div>
            <h1 className="h-display mt-1 text-3xl">Sales — snapshot</h1>
            <p className="mt-1 text-sm text-gray-400">Effort and results from Zoho CRM, WTD / MTD / YTD against target{snap.month ? '' : ', to today'}.</p>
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
  if (dept === 'cashflow' && sp.view !== 'records' && !sp.where) {
    const cash = await cashflowSummary(company);
    return (
      <div className="space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="max-w-3xl">
            <div className="kicker">Department data</div>
            <h1 className="h-display mt-1 text-3xl">Cashflow / Accounts</h1>
            <p className="mt-1 text-sm text-gray-400">Collections, receivables and ageing from the Andreal Accounts sheet. Updated daily at 06:00.</p>
          </div>
          <a href="/d/cashflow?view=records" className="text-xs text-gray-400 hover:text-teal-300">Invoice list →</a>
        </div>
        <CashflowBoard s={cash} />
      </div>
    );
  }
  const records = await listRecords(dept, company);
  const prodPer = (PROD_PERIODS.some((p) => p.key === sp.prod) ? sp.prod : 'mtd') as ProdPeriod;
  const prod = dept === 'operations' && !sp.where && !sp.status ? { per: prodPer, data: await productivity(prodPer) } : null;
  const posts = prod ? await postingSummary().catch(() => null) : null;
  const tq = (sp.tq ?? '').slice(0, 100), tp = (sp.tp ?? '').slice(0, 100);
  const hits = prod && (tq || tp) ? await searchTasks(tq, tp).catch(() => []) : null;
  const canEdit = canEditDept(user, dept);
  const kpiIds = DEPT_PAGE_KPIS[dept] ?? [];
  const board = kpiIds.length ? await getBoard(company) : null;
  // HR: warn when the attendance sheet hasn't been filled up to the last working day (blank cells read as present).
  let attWarn: string | null = null;
  if (dept === 'hr') {
    const r = await one<{ value: string }>(`SELECT value FROM app_settings WHERE key = 'hr_attendance_filled'`);
    if (r) {
      const a = JSON.parse(r.value) as { lastFilled: string | null; month: string };
      let due = new Date(Date.now() + 5.5 * 3600_000 - 86400_000);
      while (due.getUTCDay() === 0) due = new Date(due.getTime() - 86400_000);
      const dueDay = due.toISOString().slice(0, 10);
      const nice = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
      if (!a.lastFilled || a.lastFilled < dueDay)
        attWarn = `The ${a.month} attendance sheet is filled only up to ${a.lastFilled ? nice(a.lastFilled) : 'no date yet'} — HR needs to update it to ${nice(dueDay)} (and daily after that). Until then attendance %, leave and "on leave today" can be wrong: unfilled days count as present.`;
    }
  }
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
      {attWarn && <div className="rounded-lg border border-rag-amber/50 bg-rag-amber/[0.08] px-4 py-3 text-sm text-amber-200">⚠ {attWarn}</div>}
      {posts && <Postings s={posts} />}
      {prod && <Productivity data={prod.data} period={prod.per} />}
      {prod && <TaskSearch q={tq} project={tp} hits={hits} today={new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10)} />}
      {dept === 'operations' ? (
        <OpsProjectTable key={sp.status ?? ''} rows={JSON.parse(JSON.stringify(records))} canEdit={canEdit} company={company} initialFilter={sp.status} />
      ) : (
        <RecordTable key={`${sp.status ?? ''}|${sp.where ?? ''}`} dept={dept} rows={JSON.parse(JSON.stringify(records))} canEdit={canEdit} company={company} initialFilter={sp.status} where={sp.where} />
      )}
    </div>
  );
}
