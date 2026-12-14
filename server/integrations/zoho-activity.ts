/**
 * Zoho CRM Calls + Events (meetings) → crm_activity, one row each, for the Sales effort snapshot.
 * First run backfills the financial year (from 1 April); later runs read only records changed since the last run.
 * Person = the CRM "Caller" (calls) / "MEETING_GENERATED_BY" (meetings) picklist, else the record owner.
 */
import { query, one } from '@/db/client';
import { fetchJson } from '@/server/integrations/shared';
import { zohoAccessToken, zohoConnection } from '@/server/integrations/zoho-oauth';

const name = (v: any) => String((v && typeof v === 'object' ? v.name : v) ?? '').trim();
const CURSOR = 'crm_activity_cursor';

/** Financial year start (1 April) for a YYYY-MM-DD day. */
export function fyStart(day: string) {
  const y = Number(day.slice(0, 4)), m = Number(day.slice(5, 7));
  return `${m >= 4 ? y : y - 1}-04-01`;
}
const todayIst = () => new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);

interface ModuleSpec { module: string; kind: 'call' | 'meeting'; fields: string; map: (r: any) => { day: string; person: string; nature?: string; detail?: string; skip?: boolean } }
const MODULES: ModuleSpec[] = [
  {
    module: 'Calls', kind: 'call',
    fields: 'Caller,Owner,Call_Start_Time,Created_Time,Call_Type,Call_Nature,Call_Result,Outgoing_Call_Status,Modified_Time',
    map: (r) => ({
      day: String(r.Call_Start_Time || r.Created_Time || '').slice(0, 10),
      person: name(r.Caller) || name(r.Owner),
      nature: name(r.Call_Nature) || name(r.Call_Type) || undefined,
      detail: name(r.Call_Result) || undefined,
      // Planned calls that were never made (Scheduled / Overdue / Cancelled) are not effort.
      skip: ['scheduled', 'overdue', 'cancelled'].includes(String(r.Outgoing_Call_Status ?? '').toLowerCase()),
    }),
  },
  {
    module: 'Events', kind: 'meeting',
    fields: 'MEETING_GENERATED_BY,Owner,Start_DateTime,Created_Time,Meeting_Nature,Meeting_Mode,Modified_Time',
    map: (r) => ({
      day: String(r.Start_DateTime || r.Created_Time || '').slice(0, 10),
      person: name(r.MEETING_GENERATED_BY) || name(r.Owner),
      nature: name(r.Meeting_Nature) || undefined,
      detail: name(r.Meeting_Mode) || undefined,
    }),
  },
];

export async function syncCrmActivity(): Promise<number> {
  const token = await zohoAccessToken('crm');
  const conn = await zohoConnection('crm');
  const from = fyStart(todayIst());
  // Version 2: re-read the whole year once so planned-but-unmade calls already stored get removed.
  const ver = await one<{ value: string }>(`SELECT value FROM app_settings WHERE key = 'crm_activity_version'`);
  const cursorRow = ver?.value === '2' ? await one<{ value: string }>(`SELECT value FROM app_settings WHERE key = $1`, [CURSOR]) : null;
  // Re-read two days before the last change seen, to catch late edits.
  const since = cursorRow ? new Date(Date.parse(cursorRow.value) - 2 * 86400_000).toISOString() : null;
  let newest = cursorRow?.value ?? '';
  let count = 0;
  for (const spec of MODULES) {
    for (let page = 1; page <= 200; page++) {
      const body = await fetchJson(
        `${conn.apiUrl}/crm/v2/${spec.module}?fields=${spec.fields}&page=${page}&per_page=200&sort_by=Modified_Time&sort_order=desc`,
        { headers: { Authorization: `Zoho-oauthtoken ${token}` } },
      );
      const rows: any[] = body?.data ?? [];
      let reachedOld = false;
      for (const r of rows) {
        const modified = String(r.Modified_Time ?? '');
        if (since && modified && Date.parse(modified) < Date.parse(since)) { reachedOld = true; break; }
        if (modified > newest) newest = modified;
        const m = spec.map(r);
        if (m.skip) { await query(`DELETE FROM crm_activity WHERE id = $1`, [`${spec.kind}:${r.id}`]); continue; }
        if (!m.day || m.day < from || !m.person) continue;
        await query(
          `INSERT INTO crm_activity (id, kind, day, person, nature, detail, modified, synced_at) VALUES ($1,$2,$3,$4,$5,$6,$7, now())
           ON CONFLICT (id) DO UPDATE SET day = EXCLUDED.day, person = EXCLUDED.person, nature = EXCLUDED.nature, detail = EXCLUDED.detail, modified = EXCLUDED.modified, synced_at = now()`,
          [`${spec.kind}:${r.id}`, spec.kind, m.day, m.person, m.nature ?? null, m.detail ?? null, modified],
        );
        count++;
      }
      if (reachedOld || !body?.info?.more_records) break;
    }
  }
  // Drop rows from earlier financial years.
  await query(`DELETE FROM crm_activity WHERE day < $1`, [from]);
  if (newest) await query(`INSERT INTO app_settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`, [CURSOR, newest]);
  await query(`INSERT INTO app_settings (key, value) VALUES ('crm_activity_version', '2') ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`);
  return count;
}

/** Zoho CRM Leads → counts by Lead Status, Lead Stage (Hot / Warm / Cold) of working leads, and leads created per day this FY. */
export async function syncCrmLeads(): Promise<number> {
  const token = await zohoAccessToken('crm');
  const conn = await zohoConnection('crm');
  const from = fyStart(todayIst());
  const working = new Set(['Active', 'Contacted', 'Pre-Qualified', 'MQL', 'SQL', 'Cadence']);
  const byStatus: Record<string, number> = {};
  const stageWorking: Record<string, number> = {};
  const createdByDay: Record<string, number> = {};
  let n = 0;
  for (let page = 1; page <= 100; page++) {
    const body = await fetchJson(`${conn.apiUrl}/crm/v2/Leads?fields=Lead_Status,Lead_Stage,Created_Time&page=${page}&per_page=200`,
      { headers: { Authorization: `Zoho-oauthtoken ${token}` } });
    for (const r of body?.data ?? []) {
      const st = name(r.Lead_Status) || 'No status';
      byStatus[st] = (byStatus[st] ?? 0) + 1;
      if (working.has(st)) { const sg = name(r.Lead_Stage) || 'Not set'; stageWorking[sg] = (stageWorking[sg] ?? 0) + 1; }
      const d = String(r.Created_Time ?? '').slice(0, 10);
      if (d >= from) createdByDay[d] = (createdByDay[d] ?? 0) + 1;
      n++;
    }
    if (!body?.info?.more_records) break;
  }
  await query(`INSERT INTO app_settings (key, value) VALUES ('crm_leads_summary', $1) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
    [JSON.stringify({ asOf: new Date().toISOString(), byStatus, stageWorking, createdByDay })]);
  return n;
}
