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

interface ModuleSpec { module: string; kind: 'call' | 'meeting'; fields: string; map: (r: any) => { day: string; person: string; nature?: string; detail?: string } }
const MODULES: ModuleSpec[] = [
  {
    module: 'Calls', kind: 'call',
    fields: 'Caller,Owner,Call_Start_Time,Created_Time,Call_Type,Call_Nature,Call_Result,Modified_Time',
    map: (r) => ({
      day: String(r.Call_Start_Time || r.Created_Time || '').slice(0, 10),
      person: name(r.Caller) || name(r.Owner),
      nature: name(r.Call_Nature) || name(r.Call_Type) || undefined,
      detail: name(r.Call_Result) || undefined,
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
  const cursorRow = await one<{ value: string }>(`SELECT value FROM app_settings WHERE key = $1`, [CURSOR]);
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
  return count;
}
