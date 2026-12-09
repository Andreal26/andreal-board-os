import { query } from '@/db/client';
import { loadAll } from '@/server/records';
import { DEPARTMENTS } from '@/config/departments';
import { opsActive, opsStale, salesOpen, hrActive, rndActive, mktLatest } from '@/config/metrics';
import { daysFromToday, escapeHtml, fmtLakh, n0 } from '@/lib/utils';
import type { Alert, DeptKey, RecordData } from '@/types';
import { boardEmails, emailShell, sendMail, appUrl } from '@/server/mailer';

export type { Alert, Severity } from '@/types';

const overdueBy = (d: unknown) => {
  const n = daysFromToday(d);
  return n !== null && n < 0 ? -n : null;
};

type Rule = (r: RecordData) => Omit<Alert, 'dept' | 'company' | 'recordId' | 'title'> | null;

/** Alert rules per department. Each returns an alert for a row, or null. */
export const RULES: Record<DeptKey, Rule[]> = {
  operations: [
    (r) => opsActive(r) && !opsStale(r) && r.deliveryStatus === 'Delayed'
      ? { rule: 'ops_delayed', severity: n0(r.delayDays) > 7 ? 'high' : 'medium', message: `Delayed ${n0(r.delayDays)} day(s)${r.delayReason ? ` — ${r.delayReason}` : ''}`, owner: r.owner } : null,
    (r) => opsActive(r) && r.deliveryStatus === 'At Risk'
      ? { rule: 'ops_at_risk', severity: 'medium', message: `At risk — committed ${r.committedDate ?? 'no date'}`, owner: r.owner } : null,
    (r) => { const o = opsActive(r) && !opsStale(r) ? overdueBy(r.actionDueDate) : null;
      return o ? { rule: 'ops_action_overdue', severity: 'low', message: `Next action overdue by ${o} day(s): ${r.nextAction ?? '—'}`, owner: r.actionOwner } : null; },
    (r) => !opsActive(r) && (r.billingStatus ?? 'Not Billed') === 'Not Billed' && n0(r.jobValue) > 0
      ? { rule: 'ops_unbilled', severity: 'high', message: `Delivered but not billed — ₹${fmtLakh(n0(r.jobValue))}`, owner: r.owner } : null,
    (r) => opsActive(r) && r.escalationNeeded === 'Yes'
      ? { rule: 'ops_escalation', severity: 'high', message: 'Escalation requested', owner: r.owner } : null,
  ],
  sales: [
    (r) => { const o = salesOpen(r) ? overdueBy(r.nextFollowUpDate) : null;
      return o ? { rule: 'sales_followup_overdue', severity: o > 7 ? 'high' : 'medium', message: `Follow-up overdue by ${o} day(s) — ₹${fmtLakh(n0(r.expectedValue))} at ${r.stage ?? '—'}`, owner: r.salesOwner } : null; },
    (r) => salesOpen(r) && !r.nextFollowUpDate
      ? { rule: 'sales_no_followup', severity: 'low', message: 'Open opportunity with no next follow-up date', owner: r.salesOwner } : null,
    (r) => salesOpen(r) && n0(r.daysSinceContact) > 14
      ? { rule: 'sales_gone_quiet', severity: 'medium', message: `No contact for ${r.daysSinceContact} days`, owner: r.salesOwner } : null,
    (r) => salesOpen(r) && r.escalationRequired === 'Yes'
      ? { rule: 'sales_escalation', severity: 'high', message: `Escalation requested${r.keyObjection ? ` — objection: ${r.keyObjection}` : ''}`, owner: r.salesOwner } : null,
  ],
  marketing: [
    (r) => mktLatest(r) && Number(r.engagementChangePct) <= -30
      ? { rule: 'mkt_engagement_drop', severity: 'medium', message: `${r.month}: engagement down ${Math.abs(Number(r.engagementChangePct))}% vs previous month`, owner: r.actionOwner } : null,
    (r) => { const rate = r.sheetEngagementRate !== undefined ? Number(r.sheetEngagementRate) : Number(r.reach) ? (Number(r.engagements) / Number(r.reach)) * 100 : null;
      return mktLatest(r) && rate !== null && r.engagementBenchmark !== undefined && rate < Number(r.engagementBenchmark)
        ? { rule: 'mkt_below_benchmark', severity: 'low', message: `${r.month}: engagement rate ${rate.toFixed(1)}% below the ${r.engagementBenchmark}% benchmark`, owner: r.actionOwner } : null; },
    (r) => mktLatest(r) && (Number(r.followerGrowthFb) < 0 || Number(r.followerGrowthIg) < 0)
      ? { rule: 'mkt_follower_drop', severity: 'low', message: `${r.month}: followers fell (FB ${r.followerGrowthFb ?? '—'}, IG ${r.followerGrowthIg ?? '—'})`, owner: r.actionOwner } : null,
    (r) => mktLatest(r) && (Number(r.seoDropped) > 0 || Number(r.seoLostTop10) > 0)
      ? { rule: 'mkt_seo_drop', severity: Number(r.seoLostTop10) > 0 ? 'medium' : 'low', message: `${r.month}: ${r.seoDropped} keyword(s) dropped, ${r.seoLostTop10} lost from top 10${r.seoDropNotes ? ` — ${String(r.seoDropNotes).slice(0, 140)}` : ''}`, owner: r.actionOwner } : null,
    (r) => n0(r.leads) > 0 && r.cpl && r.cpl > 600
      ? { rule: 'mkt_high_cpl', severity: 'medium', message: `CPL ₹${r.cpl} on ${r.channel ?? 'campaign'}`, owner: r.actionOwner } : null,
    (r) => n0(r.actualSpend) > 5000 && n0(r.leads) === 0
      ? { rule: 'mkt_spend_no_leads', severity: 'high', message: `₹${fmtLakh(n0(r.actualSpend))} spent with zero leads`, owner: r.actionOwner } : null,
    (r) => n0(r.plannedBudget) > 0 && n0(r.actualSpend) > n0(r.plannedBudget) * 1.1
      ? { rule: 'mkt_over_budget', severity: 'medium', message: `Spend ₹${fmtLakh(n0(r.actualSpend))} vs budget ₹${fmtLakh(n0(r.plannedBudget))}`, owner: r.actionOwner } : null,
    (r) => { const o = overdueBy(r.nextReviewDate);
      return o ? { rule: 'mkt_review_overdue', severity: 'low', message: `Campaign review overdue by ${o} day(s)`, owner: r.actionOwner } : null; },
  ],
  hr: [
    (r) => hrActive(r) && ['High', 'Critical'].includes(r.attritionRisk)
      ? { rule: 'hr_attrition', severity: r.attritionRisk === 'Critical' ? 'high' : 'medium', message: `${r.attritionRisk} attrition risk — replacement criticality ${r.replacementCriticality ?? '—'}`, owner: r.actionOwner } : null,
    (r) => hrActive(r) && Number(r.extraLeave) > 0
      ? { rule: 'hr_extra_leave', severity: 'medium', message: `${r.extraLeave} day(s) leave beyond balance this month`, owner: r.manager } : null,
    (r) => hrActive(r) && r.leaveBalance !== undefined && r.leaveBalance !== null && Number(r.leaveBalance) <= 0 && !(Number(r.extraLeave) > 0)
      ? { rule: 'hr_no_leave_balance', severity: 'low', message: 'No leave balance left', owner: r.manager } : null,
    (r) => hrActive(r) && Number(r.lateThisMonth) >= 3
      ? { rule: 'hr_late', severity: 'low', message: `${r.lateThisMonth} late marks this month`, owner: r.manager } : null,
    (r) => hrActive(r) && r.utilizationPct !== null && r.utilizationPct !== undefined && r.utilizationPct < 50
      ? { rule: 'hr_low_util', severity: 'low', message: `Utilisation ${r.utilizationPct}%`, owner: r.manager } : null,
    (r) => { const o = hrActive(r) ? overdueBy(r.reviewDate) : null;
      return o ? { rule: 'hr_review_overdue', severity: 'low', message: `People review overdue by ${o} day(s)`, owner: r.actionOwner } : null; },
  ],
  cashflow: [
    (r) => n0(r.rec90plus) > 0
      ? { rule: 'cash_90_plus', severity: 'high', message: `₹${fmtLakh(n0(r.rec90plus))} receivable above 90 days`, owner: r.actionOwner } : null,
    (r) => n0(r.cashGap7) > 0
      ? { rule: 'cash_gap_7', severity: 'high', message: `Cash gap ₹${fmtLakh(n0(r.cashGap7))} in the next 7 days`, owner: r.actionOwner } : null,
    (r) => r.ceoDecision === 'Yes'
      ? { rule: 'cash_ceo_decision', severity: 'medium', message: `CEO decision needed${r.notes ? `: ${r.notes}` : ''}`, owner: r.actionOwner } : null,
    (r) => { const o = overdueBy(r.dueDate);
      return o && (n0(r.collectionShortfall) > 0 || n0(r.paymentDeferred) > 0)
        ? { rule: 'cash_due_overdue', severity: 'medium', message: `Due ${o} day(s) ago — shortfall ₹${fmtLakh(n0(r.collectionShortfall) + n0(r.paymentDeferred))}`, owner: r.actionOwner } : null; },
  ],
  rnd: [
    (r) => rndActive(r) && String(r.blocker ?? '').trim()
      ? { rule: 'rnd_blocked', severity: 'medium', message: `Blocked: ${r.blocker}`, owner: r.owner } : null,
    (r) => rndActive(r) && String(r.decisionNeeded ?? '').trim()
      ? { rule: 'rnd_decision', severity: 'medium', message: `Decision needed: ${r.decisionNeeded}`, owner: r.owner } : null,
    (r) => { const o = rndActive(r) ? overdueBy(r.targetDate) : null;
      return o ? { rule: 'rnd_late', severity: 'low', message: `Past target completion by ${o} day(s)`, owner: r.owner } : null; },
  ],
};

export async function evaluateAlerts(): Promise<Alert[]> {
  const data = await loadAll('All');
  const out: Alert[] = [];
  for (const dept of Object.keys(RULES) as DeptKey[]) {
    const cfg = DEPARTMENTS[dept];
    for (const r of data[dept]) {
      for (const rule of RULES[dept]) {
        const a = rule(r);
        if (a) out.push({ ...a, dept, company: r._company, recordId: r._id, title: String(r[cfg.titleField] ?? `#${r._id}`) });
      }
    }
  }
  const rank = { high: 0, medium: 1, low: 2 };
  return out.sort((a, b) => rank[a.severity] - rank[b.severity]);
}

const RULE_LABEL: Record<string, string> = {
  ops_delayed: 'Jobs delayed (up to 90 days)', ops_at_risk: 'Jobs at risk', ops_action_overdue: 'Job next-actions overdue', ops_escalation: 'Job escalations', ops_unbilled: 'Delivered but not billed',
  sales_no_followup: 'Open deals with no next follow-up date', sales_followup_overdue: 'Deal follow-ups overdue', sales_gone_quiet: 'Deals gone quiet', sales_escalation: 'Sales escalations',
  cash_90_plus: 'Receivables older than 90 days', cash_due_overdue: 'Payments past due', cash_gap_7: 'Cash gap in the next 7 days', cash_ceo_decision: 'Cash items waiting for CEO',
  mkt_below_benchmark: 'Brands below engagement benchmark', mkt_engagement_drop: 'Brands with engagement drop 30%+', mkt_follower_drop: 'Brands losing followers', mkt_seo_drop: 'Brands with SEO keyword drops',
  mkt_high_cpl: 'Campaigns with high CPL', mkt_over_budget: 'Campaigns over budget', mkt_spend_no_leads: 'Spend with no leads', mkt_review_overdue: 'Campaign reviews overdue',
  hr_no_leave_balance: 'Staff with no leave balance left', hr_extra_leave: 'Staff on extra leave', hr_late: 'Frequent late marks', hr_low_util: 'Low utilisation', hr_attrition: 'Attrition risk', hr_review_overdue: 'People reviews overdue',
  rnd_blocked: 'R&D blocked', rnd_decision: 'R&D decisions pending', rnd_late: 'R&D late',
};
const SEV_COLOR = { high: '#ff4e42', medium: '#f2a93b', low: '#8a929c' };
const TD = 'padding:6px 8px;border-bottom:1px solid #262c34;font-size:13px';

/** Summary: one line per rule with its count, worst first. */
function alertSummary(alerts: Alert[]) {
  const groups = new Map<string, { a: Alert; n: number }>();
  for (const a of alerts) { const g = groups.get(a.rule); if (g) g.n++; else groups.set(a.rule, { a, n: 1 }); }
  const rank = { high: 0, medium: 1, low: 2 };
  const rows = [...groups.values()].sort((x, y) => rank[x.a.severity] - rank[y.a.severity] || y.n - x.n).map(({ a, n }) => `<tr>
    <td style="${TD}"><span style="color:${SEV_COLOR[a.severity]};font-weight:600;text-transform:uppercase;font-size:11px">${a.severity}</span></td>
    <td style="${TD}">${DEPARTMENTS[a.dept].short}</td>
    <td style="${TD}"><a style="color:#fff" href="${appUrl()}/alerts">${escapeHtml(RULE_LABEL[a.rule] ?? a.rule.replace(/_/g, ' '))}</a></td>
    <td style="${TD};text-align:right;font-weight:700;color:#fff">${n}</td></tr>`).join('');
  return `<h2 style="font-size:14px;color:#3fd6c8;margin:0 0 6px">Summary</h2><table style="width:100%;border-collapse:collapse;background:#161a1f;border-radius:8px">${rows}</table>`;
}

function alertTable(alerts: Alert[], limit = 25) {
  const top = alerts.filter((a) => a.severity !== 'low').slice(0, limit);
  if (!top.length) return '';
  const rows = top.map((a) => `<tr>
    <td style="${TD}"><span style="color:${SEV_COLOR[a.severity]};font-weight:600;text-transform:uppercase;font-size:11px">${a.severity}</span></td>
    <td style="${TD}">${DEPARTMENTS[a.dept].short} · ${a.company}</td>
    <td style="${TD}"><a style="color:#fff" href="${appUrl()}/d/${a.dept}/${a.recordId}">${escapeHtml(a.title)}</a><br><span style="color:#aab1ba">${escapeHtml(a.message)}</span></td>
    <td style="${TD};font-size:12px;color:#aab1ba">${escapeHtml(a.owner ?? '')}</td></tr>`).join('');
  const rest = alerts.length - top.length;
  const more = rest > 0 ? `<p style="color:#aab1ba;font-size:12px">${rest} more (incl. low priority) — <a style="color:#3fd6c8" href="${appUrl()}/alerts">see all in Board OS</a>.</p>` : '';
  return `<h2 style="font-size:14px;color:#3fd6c8;margin:18px 0 6px">Top items to act on</h2><table style="width:100%;border-collapse:collapse;background:#161a1f;border-radius:8px">${rows}</table>${more}`;
}
const digestBody = (alerts: Alert[]) => alertSummary(alerts) + alertTable(alerts);


/** Evaluate, log and email the daily digest (board gets everything, owners get their departments). */
export async function runAlerts(opts: { email?: boolean } = {}) {
  const alerts = await evaluateAlerts();
  for (const a of alerts) {
    await query(
      `INSERT INTO alert_log (rule, severity, dept, company, record_id, message) VALUES ($1,$2,$3,$4,$5,$6)`,
      [a.rule, a.severity, a.dept, a.company, a.recordId, `${a.title}: ${a.message}`],
    );
  }
  const results: string[] = [];
  if (opts.email !== false && alerts.length) {
    const high = alerts.filter((a) => a.severity === 'high').length;
    const subject = `Board OS daily digest — ${alerts.length} alerts (${high} high)`;
    const r = await sendMail(boardEmails(), subject, emailShell('Daily control digest', digestBody(alerts)));
    results.push(`board: ${r.info}`);
    const owners = await query<{ email: string; departments: DeptKey[] }>(`SELECT email, departments FROM users WHERE active AND role = 'owner'`);
    for (const o of owners) {
      const mine = alerts.filter((a) => (o.departments ?? []).includes(a.dept));
      if (!mine.length) continue;
      const res = await sendMail([o.email], `Your department alerts — ${mine.length} open`, emailShell('Your department alerts', digestBody(mine)));
      results.push(`${o.email}: ${res.info}`);
    }
  }
  return { count: alerts.length, results };
}
