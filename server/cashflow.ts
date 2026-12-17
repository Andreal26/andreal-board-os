import { listRecords } from '@/server/records';
import type { CompanyFilter } from '@/types';

/**
 * Cashflow / Accounts summary for the department page, from the three accounts tabs (see accounts-sheet.ts):
 *   Payment Response (collections), Current Yr Payment Dues (this-year receivables), Outstanding (previous-year dues).
 * Shows money in (collections, by month), money owed (receivables + ageing), the old/doubtful pile, and a collection rate.
 */
const todayIst = () => new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
const fyStart = (day: string) => { const y = +day.slice(0, 4), m = +day.slice(5, 7); return `${m >= 4 ? y : y - 1}-04-01`; };
const n0 = (v: unknown) => (Number.isFinite(Number(v)) ? Number(v) : 0);

export interface CashflowSummary {
  today: string;
  collections: { fy: number; thisMonth: number; lastMonth: number; byMonth: { month: string; value: number }[] };
  receivables: { total: number; currentYear: number; previousYears: number; ageing: { bucket: string; value: number }[] };
  byCompany: { company: string; collectedFy: number; outstanding: number }[];
  collectionRate: number | null; // collected FY ÷ (collected FY + current-year receivables)
  topOutstanding: { party: string; amount: number; company: string; oldest: string }[];
  counts: { payments: number; currentDues: number; oldDues: number };
}

export async function cashflowSummary(company: CompanyFilter = 'All'): Promise<CashflowSummary> {
  const today = todayIst();
  const fy = fyStart(today);
  const rows = (await listRecords('cashflow', company)).map((r) => r.data);
  const month = today.slice(0, 7);
  const prevMonth = new Date(`${month}-01T00:00:00Z`);
  prevMonth.setUTCMonth(prevMonth.getUTCMonth() - 1);
  const lastMonth = prevMonth.toISOString().slice(0, 7);

  const payments = rows.filter((r) => r.type === 'Collection');
  const currentDues = rows.filter((r) => r.category === 'Current-year due');
  const oldDues = rows.filter((r) => r.category === 'Previous-year due');

  // Collections
  const byMonthMap = new Map<string, number>();
  let collectedFy = 0;
  for (const p of payments) {
    const d = String(p.entryDate ?? '');
    if (!d) continue;
    const m = d.slice(0, 7);
    byMonthMap.set(m, (byMonthMap.get(m) ?? 0) + n0(p.actualCollections));
    if (d >= fy && d <= today) collectedFy += n0(p.actualCollections);
  }
  const byMonth = [...byMonthMap.entries()].filter(([m]) => m >= fy.slice(0, 7)).sort(([a], [b]) => a.localeCompare(b)).map(([m, v]) => ({ month: m, value: Math.round(v) }));

  // Receivables + ageing
  const sum = (list: typeof rows, k: string) => list.reduce((a, r) => a + n0(r[k]), 0);
  const currentYear = sum(currentDues, 'invoicePending');
  const previousYears = sum(oldDues, 'invoicePending');
  const ageing = [
    { bucket: '0–30 days', value: Math.round(sum(rows, 'rec0_30')) },
    { bucket: '31–60 days', value: Math.round(sum(rows, 'rec31_60')) },
    { bucket: '61–90 days', value: Math.round(sum(rows, 'rec61_90')) },
    { bucket: '90+ days', value: Math.round(sum(rows, 'rec90plus')) },
  ];

  // By company
  const companies = ['Andreal', 'Anderson'];
  const byCompany = companies.map((c) => ({
    company: c,
    collectedFy: Math.round(payments.filter((p) => p.company === c && String(p.entryDate ?? '') >= fy).reduce((a, p) => a + n0(p.actualCollections), 0)),
    outstanding: Math.round([...currentDues, ...oldDues].filter((r) => r.company === c).reduce((a, r) => a + n0(r.invoicePending), 0)),
  })).filter((x) => x.collectedFy || x.outstanding);

  // Top clients by outstanding (current + old)
  const byParty = new Map<string, { amount: number; company: string; oldest: string }>();
  for (const r of [...currentDues, ...oldDues]) {
    const key = String(r.party ?? 'Unknown client');
    const cur = byParty.get(key) ?? { amount: 0, company: String(r.company ?? ''), oldest: '' };
    cur.amount += n0(r.invoicePending);
    const d = String(r.entryDate ?? '');
    if (r.category === 'Previous-year due') cur.oldest = 'Previous years';
    else if (d && (!cur.oldest || (cur.oldest !== 'Previous years' && d < cur.oldest))) cur.oldest = d;
    byParty.set(key, cur);
  }
  const topOutstanding = [...byParty.entries()].map(([party, v]) => ({ party, amount: Math.round(v.amount), company: v.company, oldest: v.oldest }))
    .filter((x) => x.amount > 0).sort((a, b) => b.amount - a.amount).slice(0, 12);

  const totalRec = currentYear + previousYears;
  const collectionRate = collectedFy + currentYear > 0 ? Math.round((collectedFy / (collectedFy + currentYear)) * 1000) / 10 : null;

  return {
    today,
    collections: { fy: Math.round(collectedFy), thisMonth: Math.round(byMonthMap.get(month) ?? 0), lastMonth: Math.round(byMonthMap.get(lastMonth) ?? 0), byMonth },
    receivables: { total: Math.round(totalRec), currentYear: Math.round(currentYear), previousYears: Math.round(previousYears), ageing },
    byCompany,
    collectionRate,
    topOutstanding,
    counts: { payments: payments.length, currentDues: currentDues.length, oldDues: oldDues.length },
  };
}
