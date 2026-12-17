import { n0, num, round, todayUTC } from '@/lib/utils';
import { inPeriod } from '@/lib/periods';
import type { DeptKey, Metric, RecordData } from '@/types';

/**
 * KPI definitions. Every board number is defined once here with its unit, direction and
 * whether it is a flow (counted inside the selected period) or a stock (current state).
 * The engine that evaluates them lives in server/kpi-engine.ts.
 */
export type { Metric } from '@/types';

export const sum = (rows: RecordData[], k: string) => rows.reduce((a, r) => a + n0(r[k]), 0);
export const avg = (rows: RecordData[], k: string) => {
  const vals = rows.map((r) => num(r[k])).filter((v): v is number => v !== null);
  return vals.length ? round(vals.reduce((a, b) => a + b, 0) / vals.length, 1) : null;
};
const div = (a: number, b: number, pct = false) => (b ? round((a / b) * (pct ? 100 : 1), pct ? 1 : 0) : null);
const todayStr = () => todayUTC().toISOString().slice(0, 10);

// Row filters (shared with alert rules)
export const opsActive = (r: RecordData) => !['Delivered', 'Closed'].includes(r.deliveryStatus);
/** Open jobs more than this many days past their committed date are treated as stale (to close in Zoho), not delayed. */
export const OPS_STALE_DAYS = Number(process.env.OPS_STALE_DAYS || 90);
export const opsStale = (r: RecordData) => opsActive(r) && n0(r.delayDays) > OPS_STALE_DAYS;
export const opsAtRisk = (r: RecordData) => opsActive(r) && !opsStale(r) && ['Delayed', 'At Risk'].includes(r.deliveryStatus);
export const salesOpen = (r: RecordData) => (r.dealStatus ?? 'Open') === 'Open';
export const mktLatest = (r: RecordData) => r.isLatestMonth === 'Yes';
/** Latest-month marketing warning signs (also used by alerts). */
export const mktFlag = (r: RecordData) => {
  const rate = r.sheetEngagementRate !== undefined ? Number(r.sheetEngagementRate) : Number(r.reach) ? (Number(r.engagements) / Number(r.reach)) * 100 : null;
  return (Number(r.engagementChangePct) <= -30) || (rate !== null && r.engagementBenchmark !== undefined && rate < Number(r.engagementBenchmark))
    || Number(r.followerGrowthFb) < 0 || Number(r.followerGrowthIg) < 0 || Number(r.seoDropped) > 0 || Number(r.seoLostTop10) > 0;
};
export const hrActive = (r: RecordData) => ['Active', 'Probation', 'Notice'].includes(r.employmentStatus);
export const rndActive = (r: RecordData) => !['Launch', 'Paused'].includes(r.stage);
const isPast = (d: unknown) => !!d && String(d).slice(0, 10) < todayStr();

export const METRICS: Metric[] = [
  // ── Operations
  { id: 'ops_active_jobs', label: 'Active projects / jobs', dept: 'operations', unit: 'count', kind: 'stock', better: 'higher', agg: 'avg',
    help: 'Jobs not yet Delivered or Closed.', compute: (d) => d.operations.filter(opsActive).length },
  { id: 'ops_delayed_jobs', label: 'Delayed / at-risk jobs', dept: 'operations', unit: 'count', kind: 'stock', better: 'lower', agg: 'avg',
    help: `Open jobs marked Delayed or At Risk, up to ${OPS_STALE_DAYS} days overdue. Escalate if rising.`, compute: (d) => d.operations.filter(opsAtRisk).length },
  { id: 'ops_stale_jobs', label: `Stale jobs (${OPS_STALE_DAYS}+ days overdue)`, dept: 'operations', unit: 'count', kind: 'stock', better: 'lower', agg: 'avg',
    help: `Open jobs more than ${OPS_STALE_DAYS} days past their committed date — close them in Zoho or set a new date. Not counted as delayed.`, compute: (d) => d.operations.filter(opsStale).length },
  { id: 'ops_wip_value', label: 'Work-in-progress value', dept: 'operations', unit: 'currency', kind: 'stock', better: 'higher', agg: 'avg',
    help: 'Job value of all open jobs.', compute: (d) => sum(d.operations.filter(opsActive), 'jobValue') },
  { id: 'ops_gross_contribution', label: 'Gross contribution', dept: 'operations', unit: 'currency', kind: 'flow', better: 'higher', agg: 'sum',
    help: 'Job value − actual cost − outwork, for jobs started in the period.',
    compute: (d, p) => sum(d.operations.filter((r) => inPeriod(r.startDate, p)), 'grossContribution') },
  { id: 'ops_contribution_pct', label: 'Gross contribution %', dept: 'operations', unit: 'percent', kind: 'flow', better: 'higher', agg: 'avg',
    help: 'Revenue quality after direct cost.',
    compute: (d, p) => {
      const rows = d.operations.filter((r) => inPeriod(r.startDate, p) && num(r.jobValue));
      return div(sum(rows, 'grossContribution'), sum(rows, 'jobValue'), true);
    } },
  { id: 'ops_on_time_pct', label: 'On-time delivery %', dept: 'operations', unit: 'percent', kind: 'flow', better: 'higher', agg: 'avg',
    help: 'Delivered/closed jobs (committed date in period) with zero delay days.',
    compute: (d, p) => {
      const done = d.operations.filter((r) => !opsActive(r) && inPeriod(r.committedDate, p));
      return div(done.filter((r) => n0(r.delayDays) === 0).length, done.length, true);
    } },
  { id: 'ops_unbilled_delivered', label: 'Delivered but not billed', dept: 'operations', unit: 'currency', kind: 'stock', better: 'lower', agg: 'avg',
    help: 'Value of delivered jobs whose billing status is still Not Billed — cash left on the table.',
    compute: (d) => sum(d.operations.filter((r) => !opsActive(r) && (r.billingStatus ?? 'Not Billed') === 'Not Billed'), 'jobValue') },
  { id: 'ops_open_tasks', label: 'All over open tasks', dept: 'operations', unit: 'count', kind: 'stock', better: 'lower', agg: 'avg',
    help: 'Open tasks (incl. subtasks) due this calendar month across active Zoho projects — same as the Zoho dashboard widget.', compute: (d) => sum(d.operations.filter(opsActive), 'openTasksThisMonth') },
  { id: 'ops_tasks_due_today', label: 'Open tasks due today', dept: 'operations', unit: 'count', kind: 'stock', better: 'lower', agg: 'avg',
    help: 'Open tasks whose due date is today (as of the last sync).', compute: (d) => sum(d.operations.filter(opsActive), 'tasksDueToday') },
  { id: 'ops_posting_not_done', label: 'Posts pending today', dept: 'operations', unit: 'count', kind: 'stock', better: 'lower', agg: 'avg',
    help: 'Open posts in the "Calendar Post" task list of the DM projects that are due today or earlier (Zoho Projects).', compute: () => null },
  { id: 'ops_tasks_overdue', label: 'Overdue open tasks', dept: 'operations', unit: 'count', kind: 'stock', better: 'lower', agg: 'avg',
    help: 'Open tasks past their due date.', compute: (d) => sum(d.operations.filter(opsActive), 'tasksOverdue') },
  { id: 'ops_tasks_overdue_30', label: 'Overdue more than 30 days', dept: 'operations', unit: 'count', kind: 'stock', better: 'lower', agg: 'avg',
    help: 'Open tasks more than 30 days past due.', compute: (d) => sum(d.operations.filter(opsActive), 'tasksOverdue30') },
  { id: 'ops_escalations', label: 'Ops escalations', dept: 'operations', unit: 'count', kind: 'stock', better: 'lower', agg: 'avg',
    help: 'Open jobs with Escalation Needed = Yes.', compute: (d) => d.operations.filter((r) => opsActive(r) && r.escalationNeeded === 'Yes').length },

  // ── Sales
  { id: 'sales_open_pipeline', label: 'Open pipeline value', dept: 'sales', unit: 'currency', kind: 'stock', better: 'higher', agg: 'avg',
    help: 'Expected value of all open opportunities.', compute: (d) => sum(d.sales.filter(salesOpen), 'expectedValue') },
  { id: 'sales_weighted_pipeline', label: 'Weighted pipeline value', dept: 'sales', unit: 'currency', kind: 'stock', better: 'higher', agg: 'avg',
    help: 'Probability-adjusted forecast of open opportunities.', compute: (d) => sum(d.sales.filter(salesOpen), 'weightedValue') },
  { id: 'sales_new_leads', label: 'New leads', dept: 'sales', unit: 'count', kind: 'flow', better: 'higher', agg: 'sum',
    help: 'Opportunities with a lead date in the period.', compute: (d, p) => d.sales.filter((r) => inPeriod(r.leadDate, p)).length },
  { id: 'sales_proposals', label: 'Proposals sent', dept: 'sales', unit: 'count', kind: 'flow', better: 'higher', agg: 'sum',
    help: 'Proposal sent date in the period.', compute: (d, p) => d.sales.filter((r) => inPeriod(r.proposalSentDate, p)).length },
  { id: 'sales_deals_won', label: 'Deals won', dept: 'sales', unit: 'count', kind: 'flow', better: 'higher', agg: 'sum',
    help: 'Won deals with an actual closing date in the period.',
    compute: (d, p) => d.sales.filter((r) => r.dealStatus === 'Won' && inPeriod(r.actualCloseDate, p)).length },
  { id: 'sales_won_value', label: 'Won value', dept: 'sales', unit: 'currency', kind: 'flow', better: 'higher', agg: 'sum',
    help: 'Expected value of deals won in the period.',
    compute: (d, p) => sum(d.sales.filter((r) => r.dealStatus === 'Won' && inPeriod(r.actualCloseDate, p)), 'expectedValue') },
  { id: 'sales_win_rate', label: 'Win rate', dept: 'sales', unit: 'percent', kind: 'flow', better: 'higher', agg: 'avg',
    help: 'Won ÷ (won + lost) for deals closed in the period.',
    compute: (d, p) => {
      const closed = d.sales.filter((r) => ['Won', 'Lost'].includes(r.dealStatus) && inPeriod(r.actualCloseDate, p));
      return div(closed.filter((r) => r.dealStatus === 'Won').length, closed.length, true);
    } },
  { id: 'sales_overdue_followups', label: 'Overdue follow-ups', dept: 'sales', unit: 'count', kind: 'stock', better: 'lower', agg: 'avg',
    help: 'Open opportunities whose next follow-up date has passed.',
    compute: (d) => d.sales.filter((r) => salesOpen(r) && isPast(r.nextFollowUpDate)).length },
  { id: 'sales_cycle_days', label: 'Average sales cycle', dept: 'sales', unit: 'days', kind: 'flow', better: 'lower', agg: 'avg',
    help: 'Lead date → closing date, for deals won in the period.',
    compute: (d, p) => avg(d.sales.filter((r) => r.dealStatus === 'Won' && inPeriod(r.actualCloseDate, p)), 'salesCycleDays') },
  { id: 'sales_escalations', label: 'Sales escalations', dept: 'sales', unit: 'count', kind: 'stock', better: 'lower', agg: 'avg',
    help: 'Open opportunities with Escalation Required = Yes.', compute: (d) => d.sales.filter((r) => salesOpen(r) && r.escalationRequired === 'Yes').length },

  // ── Marketing
  { id: 'mkt_spend', label: 'Marketing spend', dept: 'marketing', unit: 'currency', kind: 'flow', better: 'lower', agg: 'sum',
    help: 'Actual spend of campaigns starting in the period.', compute: (d, p) => sum(d.marketing.filter((r) => inPeriod(r.startDate, p)), 'actualSpend') },
  { id: 'mkt_leads', label: 'Marketing leads', dept: 'marketing', unit: 'count', kind: 'flow', better: 'higher', agg: 'sum',
    help: 'Form fills / enquiries.', compute: (d, p) => sum(d.marketing.filter((r) => inPeriod(r.startDate, p)), 'leads') },
  { id: 'mkt_mql', label: 'MQLs', dept: 'marketing', unit: 'count', kind: 'flow', better: 'higher', agg: 'sum',
    help: 'Marketing-qualified leads.', compute: (d, p) => sum(d.marketing.filter((r) => inPeriod(r.startDate, p)), 'mql') },
  { id: 'mkt_sql', label: 'SQLs', dept: 'marketing', unit: 'count', kind: 'flow', better: 'higher', agg: 'sum',
    help: 'Sales-qualified leads.', compute: (d, p) => sum(d.marketing.filter((r) => inPeriod(r.startDate, p)), 'sql') },
  { id: 'mkt_cpl', label: 'Cost per lead (CPL)', dept: 'marketing', unit: 'currency', kind: 'flow', better: 'lower', agg: 'avg',
    help: 'Spend ÷ leads.', compute: (d, p) => {
      const rows = d.marketing.filter((r) => inPeriod(r.startDate, p));
      return div(sum(rows, 'actualSpend'), sum(rows, 'leads'));
    } },
  { id: 'mkt_cost_per_mql', label: 'Cost per MQL', dept: 'marketing', unit: 'currency', kind: 'flow', better: 'lower', agg: 'avg',
    help: 'Spend ÷ MQLs.', compute: (d, p) => {
      const rows = d.marketing.filter((r) => inPeriod(r.startDate, p));
      return div(sum(rows, 'actualSpend'), sum(rows, 'mql'));
    } },
  { id: 'mkt_lead_to_mql', label: 'Lead → MQL %', dept: 'marketing', unit: 'percent', kind: 'flow', better: 'higher', agg: 'avg',
    help: 'Lead quality.', compute: (d, p) => {
      const rows = d.marketing.filter((r) => inPeriod(r.startDate, p));
      return div(sum(rows, 'mql'), sum(rows, 'leads'), true);
    } },
  { id: 'mkt_mql_to_sql', label: 'MQL → SQL %', dept: 'marketing', unit: 'percent', kind: 'flow', better: 'higher', agg: 'avg',
    help: 'Sales acceptance of marketing leads.', compute: (d, p) => {
      const rows = d.marketing.filter((r) => inPeriod(r.startDate, p));
      return div(sum(rows, 'sql'), sum(rows, 'mql'), true);
    } },
  { id: 'mkt_latest_reach', label: 'Reach (latest month)', dept: 'marketing', unit: 'count', kind: 'stock', better: 'higher', agg: 'avg',
    help: 'Total FB + Instagram reach across brands, latest filled month of each client dashboard.', compute: (d) => sum(d.marketing.filter(mktLatest), 'reach') },
  { id: 'mkt_latest_eng_rate', label: 'Engagement rate (latest)', dept: 'marketing', unit: 'percent', kind: 'stock', better: 'higher', agg: 'avg',
    help: 'Total engagement ÷ total reach, latest month across brands.',
    compute: (d) => { const l = d.marketing.filter(mktLatest); const reach = sum(l, 'reach'); return reach ? Math.round((sum(l, 'engagements') / reach) * 1000) / 10 : null; } },
  { id: 'mkt_latest_followers', label: 'Follower growth (latest)', dept: 'marketing', unit: 'count', kind: 'stock', better: 'higher', agg: 'avg',
    help: 'New FB + Instagram followers across brands, latest month.', compute: (d) => d.marketing.filter(mktLatest).reduce((a, r) => a + (Number(r.followerGrowthFb) || 0) + (Number(r.followerGrowthIg) || 0), 0) },
  { id: 'mkt_latest_traffic', label: 'Organic traffic (latest)', dept: 'marketing', unit: 'count', kind: 'stock', better: 'higher', agg: 'avg',
    help: 'Organic website traffic across brands, latest month.', compute: (d) => sum(d.marketing.filter(mktLatest), 'organicTraffic') },
  { id: 'mkt_seo_top10', label: 'SEO keywords in top 10', dept: 'marketing', unit: 'count', kind: 'stock', better: 'higher', agg: 'avg',
    help: 'Tracked keywords ranking on Google page 1, latest month.', compute: (d) => sum(d.marketing.filter(mktLatest), 'seoTop10') },
  { id: 'mkt_watch', label: 'Brands needing attention', dept: 'marketing', unit: 'count', kind: 'stock', better: 'lower', agg: 'avg',
    help: 'Latest month: engagement down 30%+, below benchmark, followers lost, or SEO keywords dropped.', compute: (d) => d.marketing.filter((r) => mktLatest(r) && mktFlag(r)).length },
  { id: 'mkt_revenue_influenced', label: 'Revenue influenced', dept: 'marketing', unit: 'currency', kind: 'flow', better: 'higher', agg: 'sum',
    help: 'Revenue attributed to campaigns in the period.', compute: (d, p) => sum(d.marketing.filter((r) => inPeriod(r.startDate, p)), 'revenueInfluenced') },

  // ── HR
  { id: 'hr_mis_score', label: 'MIS score', dept: 'hr', unit: 'count', kind: 'stock', better: 'higher', agg: 'avg',
    help: 'Average Team MIS score of everyone scored in the latest month (from the Team MIS sheets).', compute: () => null },
  { id: 'ops_occupancy', label: 'Occupancy (this month)', dept: 'operations', unit: 'percent', kind: 'stock', better: 'higher', agg: 'avg',
    help: 'Assigned task hours ÷ available working hours, all teams (Zoho Projects task estimates).', compute: () => null },
  { id: 'ops_efficiency', label: 'Efficiency (this month)', dept: 'operations', unit: 'percent', kind: 'stock', better: 'higher', agg: 'avg',
    help: 'Estimated hours ÷ actual hours taken, on tasks completed this month that have a real estimate and logged time (Zoho 9 h/day fill-ins left out).', compute: () => null },
  { id: 'ops_utilization', label: 'Utilization (this month)', dept: 'operations', unit: 'percent', kind: 'stock', better: 'higher', agg: 'avg',
    help: 'Estimated hours of tasks completed this month ÷ available working hours.', compute: () => null },
  { id: 'hr_headcount', label: 'Headcount', dept: 'hr', unit: 'count', kind: 'stock', better: 'higher', agg: 'avg',
    help: 'Active, probation and notice-period employees.', compute: (d) => d.hr.filter(hrActive).length },
  { id: 'hr_on_leave_today', label: 'On leave today', dept: 'hr', unit: 'count', kind: 'stock', better: 'lower', agg: 'avg',
    help: 'Marked Leave or Half Day for today in the attendance sheet.', compute: (d) => d.hr.filter((r) => hrActive(r) && ['Leave', 'Half Day'].includes(r.todayStatus)).length },
  { id: 'hr_wfh_today', label: 'WFH / on duty today', dept: 'hr', unit: 'count', kind: 'stock', better: 'lower', agg: 'avg',
    help: 'Marked WFH or OD for today in the attendance sheet.', compute: (d) => d.hr.filter((r) => hrActive(r) && ['WFH', 'OD'].includes(r.todayStatus)).length },
  { id: 'hr_leaves_month', label: 'Leave days this month', dept: 'hr', unit: 'count', kind: 'stock', better: 'lower', agg: 'avg',
    help: 'Total leave days taken this month (half day = 0.5).', compute: (d) => sum(d.hr.filter(hrActive), 'leavesThisMonth') },
  { id: 'hr_low_leave', label: 'No leave balance left', dept: 'hr', unit: 'count', kind: 'stock', better: 'lower', agg: 'avg',
    help: 'Employees with 0 or less leave balance, or extra leave beyond their balance.',
    compute: (d) => d.hr.filter((r) => hrActive(r) && ((r.leaveBalance !== undefined && r.leaveBalance !== null && Number(r.leaveBalance) <= 0) || Number(r.extraLeave) > 0)).length },
  { id: 'hr_new_hires', label: 'New hires', dept: 'hr', unit: 'count', kind: 'stock', better: 'higher', agg: 'avg',
    help: 'People on the hiring sheet.', compute: (d) => d.hr.filter((r) => hrActive(r) && r.newHire === 'Yes').length },
  { id: 'hr_people_cost', label: 'Monthly people cost', dept: 'hr', unit: 'currency', kind: 'stock', better: 'lower', agg: 'avg',
    help: 'Sum of monthly CTC for current employees.', compute: (d) => sum(d.hr.filter(hrActive), 'monthlyCtc') },
  { id: 'hr_utilization', label: 'Average utilisation', dept: 'hr', unit: 'percent', kind: 'stock', better: 'higher', agg: 'avg',
    help: 'Hours logged in Zoho Projects ÷ available hours (working days so far minus leave, × 8), averaged over people who log time.',
    compute: (d) => avg(d.hr.filter((r) => hrActive(r) && r.timeLogged !== 'No'), 'utilizationPct') },
  { id: 'hr_billable_pct', label: 'Billable share of logged time', dept: 'hr', unit: 'percent', kind: 'stock', better: 'higher', agg: 'avg',
    help: 'Billable hours ÷ all hours logged in Zoho Projects this month.',
    compute: (d) => { const rows = d.hr.filter(hrActive); const logged = sum(rows, 'productiveHours'); return logged ? round((sum(rows, 'billableHours') / logged) * 100, 1) : null; } },
  { id: 'hr_no_time_logged', label: 'No time logged this month', dept: 'hr', unit: 'count', kind: 'stock', better: 'lower', agg: 'avg',
    help: 'Current employees with no hours logged in Zoho Projects this month.', compute: (d) => d.hr.filter((r) => hrActive(r) && r.timeLogged === 'No').length },
  { id: 'hr_attendance', label: 'Average attendance', dept: 'hr', unit: 'percent', kind: 'stock', better: 'higher', agg: 'avg',
    help: 'Average attendance %.', compute: (d) => avg(d.hr.filter(hrActive), 'attendancePct') },
  { id: 'hr_kpi_achievement', label: 'Average KPI achievement', dept: 'hr', unit: 'percent', kind: 'stock', better: 'higher', agg: 'avg',
    help: 'Average KPI achievement %.', compute: (d) => avg(d.hr.filter(hrActive), 'kpiAchievementPct') },
  { id: 'hr_attrition_risk', label: 'High / critical attrition risk', dept: 'hr', unit: 'count', kind: 'stock', better: 'lower', agg: 'avg',
    help: 'Talent risk: employees flagged High or Critical.', compute: (d) => d.hr.filter((r) => hrActive(r) && ['High', 'Critical'].includes(r.attritionRisk)).length },

  // ── Cashflow
  { id: 'cash_collections', label: 'Actual collections', dept: 'cashflow', unit: 'currency', kind: 'flow', better: 'higher', agg: 'sum',
    help: 'Cash received in the period (Payment Response tab).', compute: (d, p) => sum(d.cashflow.filter((r) => inPeriod(r.entryDate, p)), 'actualCollections') },
  { id: 'cash_payments', label: 'Actual payments', dept: 'cashflow', unit: 'currency', kind: 'flow', better: 'lower', agg: 'sum',
    help: 'Cash paid out in the period.', compute: (d, p) => sum(d.cashflow.filter((r) => inPeriod(r.entryDate, p)), 'actualPayment') },
  { id: 'cash_net', label: 'Net cashflow', dept: 'cashflow', unit: 'currency', kind: 'flow', better: 'higher', agg: 'sum',
    help: 'Collections − payments in the period.', compute: (d, p) => {
      const rows = d.cashflow.filter((r) => inPeriod(r.entryDate, p));
      return sum(rows, 'actualCollections') - sum(rows, 'actualPayment');
    } },
  { id: 'cash_collection_efficiency', label: 'Collection efficiency', dept: 'cashflow', unit: 'percent', kind: 'flow', better: 'higher', agg: 'avg',
    help: 'Collected ÷ (collected + dues) in the period — share of billed value actually received.', compute: (d, p) => {
      const rows = d.cashflow.filter((r) => inPeriod(r.entryDate, p));
      return div(sum(rows, 'actualCollections'), sum(rows, 'collectionsDue'), true);
    } },
  { id: 'cash_receivables', label: 'Total receivables', dept: 'cashflow', unit: 'currency', kind: 'stock', better: 'lower', agg: 'avg',
    help: 'All ageing buckets on open invoices (current-year dues + previous-year outstanding).', compute: (d) => ['rec0_30', 'rec31_60', 'rec61_90', 'rec90plus'].reduce((a, k) => a + sum(d.cashflow, k), 0) },
  { id: 'cash_receivables_90', label: 'Receivables above 90 days', dept: 'cashflow', unit: 'currency', kind: 'stock', better: 'lower', agg: 'avg',
    help: 'High-risk collection: dues older than 90 days plus all previous-year outstanding.', compute: (d) => sum(d.cashflow, 'rec90plus') },
  { id: 'cash_gap_30', label: 'Cash gap next 30 days', dept: 'cashflow', unit: 'currency', kind: 'stock', better: 'lower', agg: 'avg',
    help: 'Projected shortfall over the next 30 days.', compute: (d) => sum(d.cashflow, 'cashGap30') },
  { id: 'cash_ceo_decisions', label: 'Cash decisions for CEO', dept: 'cashflow', unit: 'count', kind: 'stock', better: 'lower', agg: 'avg',
    help: 'Entries flagged CEO Decision Needed = Yes.', compute: (d) => d.cashflow.filter((r) => r.ceoDecision === 'Yes').length },

  // ── R&D
  { id: 'rnd_active', label: 'Active innovation initiatives', dept: 'rnd', unit: 'count', kind: 'stock', better: 'higher', agg: 'avg',
    help: 'Initiatives not launched or paused.', compute: (d) => d.rnd.filter(rndActive).length },
  { id: 'rnd_revenue_potential', label: 'Innovation revenue potential', dept: 'rnd', unit: 'currency', kind: 'stock', better: 'higher', agg: 'avg',
    help: 'Revenue potential of active initiatives.', compute: (d) => sum(d.rnd.filter(rndActive), 'revenuePotential') },
  { id: 'rnd_investment', label: 'Innovation investment', dept: 'rnd', unit: 'currency', kind: 'stock', better: 'lower', agg: 'avg',
    help: 'Actual investment to date across initiatives.', compute: (d) => sum(d.rnd, 'actualInvestment') },
  { id: 'rnd_pilots', label: 'Client pilots identified', dept: 'rnd', unit: 'count', kind: 'stock', better: 'higher', agg: 'avg',
    help: 'Active initiatives with a client pilot.', compute: (d) => d.rnd.filter((r) => rndActive(r) && r.clientPilot === 'Yes').length },
  { id: 'rnd_launched', label: 'Initiatives launched', dept: 'rnd', unit: 'count', kind: 'stock', better: 'higher', agg: 'avg',
    help: 'Initiatives at Launch stage.', compute: (d) => d.rnd.filter((r) => r.stage === 'Launch').length },
  { id: 'rnd_blocked', label: 'Blocked initiatives', dept: 'rnd', unit: 'count', kind: 'stock', better: 'lower', agg: 'avg',
    help: 'Active initiatives with a blocker recorded.', compute: (d) => d.rnd.filter((r) => rndActive(r) && String(r.blocker ?? '').trim()).length },
];

export const METRIC_BY_ID = Object.fromEntries(METRICS.map((m) => [m.id, m])) as Record<string, Metric>;

/** The board view — which metrics appear on the Executive Summary, in order. */
export const EXECUTIVE_METRICS = [
  'ops_active_jobs', 'ops_delayed_jobs', 'ops_gross_contribution', 'ops_unbilled_delivered',
  'sales_open_pipeline', 'sales_weighted_pipeline', 'sales_won_value', 'sales_overdue_followups',
  'mkt_latest_reach', 'mkt_latest_eng_rate', 'mkt_latest_traffic', 'mkt_seo_top10',
  'hr_headcount', 'hr_mis_score', 'ops_utilization', 'hr_attrition_risk',
  'cash_collections', 'cash_net', 'cash_receivables_90', 'cash_gap_30',
  'rnd_active', 'rnd_revenue_potential', 'rnd_pilots', 'rnd_blocked',
];

/** KPI strip at the top of each department's data page. */
export const DEPT_PAGE_KPIS: Partial<Record<DeptKey, string[]>> = {
  marketing: ['mkt_latest_reach', 'mkt_latest_eng_rate', 'mkt_latest_followers', 'mkt_latest_traffic', 'mkt_seo_top10', 'mkt_watch'],
  hr: ['hr_headcount', 'hr_mis_score', 'hr_on_leave_today', 'hr_attendance', 'hr_leaves_month', 'hr_low_leave'],
  operations: ['ops_occupancy', 'ops_efficiency', 'ops_utilization', 'ops_tasks_overdue', 'ops_posting_not_done', 'ops_delayed_jobs'],
  cashflow: ['cash_collections', 'cash_receivables', 'cash_receivables_90', 'cash_collection_efficiency'],
};

/** Where a KPI tile on a department page leads when clicked (drill-down list). */
export const KPI_LINKS: Record<string, string> = {
  hr_mis_score: '/mis',
  ops_occupancy: '/d/operations?prod=mtd',
  ops_efficiency: '/d/operations?prod=mtd',
  ops_utilization: '/d/operations?prod=mtd',
  hr_utilization: '/d/hr?where=timeLogged:Yes',
  hr_no_time_logged: '/d/hr?where=timeLogged:No',
  mkt_latest_reach: '/d/marketing?brand=all',
  mkt_latest_eng_rate: '/d/marketing?brand=all',
  mkt_latest_followers: '/d/marketing?brand=all',
  mkt_latest_traffic: '/d/marketing?brand=all',
  mkt_seo_top10: '/d/marketing?brand=all',
  mkt_watch: '/d/marketing?brand=all',
  hr_headcount: '/d/hr',
  hr_on_leave_today: '/d/hr?where=todayStatus:Leave|Half Day',
  hr_wfh_today: '/d/hr?where=todayStatus:WFH|OD',
  hr_leaves_month: '/d/hr?where=leavesThisMonth:>0',
  hr_low_leave: '/d/hr?where=leaveBalance:<=0',
  hr_new_hires: '/d/hr?where=newHire:Yes',
  ops_open_tasks: '/d/operations/tasks?kind=month',
  ops_tasks_due_today: '/d/operations/tasks?kind=today',
  ops_posting_not_done: '/d/operations#postings',
  ops_tasks_overdue: '/d/operations/tasks?kind=overdue',
  ops_tasks_overdue_30: '/d/operations/tasks?kind=overdue30',
  ops_active_jobs: '/d/operations',
  ops_delayed_jobs: '/d/operations?status=Delayed',
  ops_stale_jobs: '/d/operations?status=Stale',
};

/** Three key KPIs per department (Department Summary). */
export const DEPT_KEY_KPIS: Record<DeptKey, string[]> = {
  operations: ['ops_delayed_jobs', 'ops_utilization', 'ops_occupancy'],
  sales: ['sales_weighted_pipeline', 'sales_deals_won', 'sales_overdue_followups'],
  marketing: ['mkt_latest_reach', 'mkt_latest_eng_rate', 'mkt_watch'],
  hr: ['hr_headcount', 'hr_mis_score'],
  cashflow: ['cash_net', 'cash_receivables_90', 'cash_gap_30'],
  rnd: ['rnd_active', 'rnd_revenue_potential', 'rnd_pilots'],
};
