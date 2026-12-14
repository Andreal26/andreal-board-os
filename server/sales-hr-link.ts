/**
 * Writes each salesperson's call target, progress and remaining count (from the Sales snapshot) onto their HR record,
 * matched by name ("Rupsa" ↔ "Rupsa Sinha"). Runs after the Zoho CRM sync.
 */
import { query } from '@/db/client';
import { upsertExternal } from '@/server/records';
import { salesSnapshot } from '@/server/sales-snapshot';

const words = (s: string) => s.toLowerCase().replace(/[^a-z\s]/g, ' ').split(/\s+/).filter(Boolean);

export async function linkSalesTargetsToHr(): Promise<number> {
  const snap = await salesSnapshot();
  const hr = await query<{ source: string; external_id: string; data: Record<string, unknown> }>(
    `SELECT source, external_id, data FROM records WHERE dept = 'hr' AND external_id IS NOT NULL AND COALESCE(data->>'employmentStatus', '') <> 'Exited'`);
  let n = 0;
  for (const row of snap.effort) {
    const w = words(row.person);
    if (!w.length) continue;
    // Full name first; else a unique first-name match.
    let hits = hr.filter((h) => words(String(h.data.employeeName ?? '')).join(' ') === w.join(' '));
    if (!hits.length) hits = hr.filter((h) => { const hw = words(String(h.data.employeeName ?? '')); return hw[0] === w[0] && (w.length === 1 || hw[hw.length - 1] === w[w.length - 1]); });
    if (hits.length !== 1) continue;
    const c = row.calls, m = row.meetings;
    await upsertExternal('hr', hits[0].source, hits[0].external_id, {
      salesCallsTargetDay: row.targets.calls ?? null,
      salesMeetingsTargetDay: row.targets.meetings ?? null,
      salesCallsMtd: c.mtd.actual, salesCallsTargetMtd: c.mtd.target, salesCallsRemainingMtd: c.mtd.remaining, salesCallsPctMtd: c.mtd.pct,
      salesCallsWtd: c.wtd.actual, salesCallsTargetWtd: c.wtd.target, salesCallsRemainingWtd: c.wtd.remaining,
      salesMeetingsMtd: m.mtd.actual, salesMeetingsTargetMtd: m.mtd.target, salesMeetingsRemainingMtd: m.mtd.remaining,
      salesEffortAsOf: snap.ranges.mtd.to,
    });
    n++;
  }
  return n;
}
