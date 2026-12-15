/**
 * Zoho CRM → tables used by the Sales snapshot. Each reads the exact module and date field of Sir's CRM dashboards:
 *  - Calls   → crm_activity (kind call),    day = Call Start Time, person = "Caller"   (CRM "WTD MTD YTD" dashboard)
 *  - Events  → crm_activity (kind meeting), day = Start DateTime,  person = "MEETING_GENERATED_BY"
 *  - Leads   → crm_leads_summary: count by Lead Status, by Lead Stage (all leads), created per day (Created Time)
 *  - Estimate_to_Job → crm_jobs: Andreal closing = Closing Amount by Closing Date (CRM "26-27 Dashboard")
 * Like the CRM widgets, every call counts whatever its status (Completed, Scheduled, Overdue …); the status is kept.
 * Reads use page tokens, so modules above 2,000 / 20,000 records are read in full.
 */
import { query, one } from '@/db/client';
import { fetchJson } from '@/server/integrations/shared';
import { zohoAccessToken, zohoConnection } from '@/server/integrations/zoho-oauth';

const name = (v: any) => String((v && typeof v === 'object' ? v.name : v) ?? '').trim();
const CURSOR = 'crm_activity_cursor';
const ACTIVITY_VERSION = '3';

/** Financial year start (1 April) for a YYYY-MM-DD day. */
export function fyStart(day: string) {
  const y = Number(day.slice(0, 4)), m = Number(day.slice(5, 7));
  return `${m >= 4 ? y : y - 1}-04-01`;
}
const todayIst = () => new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);

/**
 * Every record of a module, newest change first. Zoho v6 returns at most 2,000 records with page numbers;
 * after that the next_page_token continues the list. `stop` ends the walk early (incremental reads).
 */
export async function crmEach(module: string, fields: string, onRow: (r: any) => boolean | void | Promise<boolean | void>, sort = 'Modified_Time') {
  const token = await zohoAccessToken('crm');
  const conn = await zohoConnection('crm');
  const auth = { headers: { Authorization: `Zoho-oauthtoken ${token}` } };
  let pageToken: string | null = null;
  // Moving from page numbers to page tokens can repeat a few records at the seam: each record is passed on once.
  const seen = new Set<string>();
  for (let page = 1; page <= 1000; page++) {
    const qs = new URLSearchParams({ fields, per_page: '200', sort_by: sort, sort_order: 'desc' });
    if (pageToken) qs.set('page_token', pageToken); else qs.set('page', String(page));
    const body = await fetchJson(`${conn.apiUrl}/crm/v6/${module}?${qs}`, auth);
    for (const r of body?.data ?? []) {
      const id = String(r.id ?? '');
      if (id && seen.has(id)) continue;
      if (id) seen.add(id);
      if ((await onRow(r)) === false) return;
    }
    if (!body?.info?.more_records) return;
    pageToken = body.info.next_page_token ?? null;
    if (!pageToken && page >= 10) return; // no token and past the 2,000-record page limit
  }
}

interface ModuleSpec { module: string; kind: 'call' | 'meeting'; fields: string; map: (r: any) => { day: string; person: string; nature?: string; detail?: string; status?: string } }
const MODULES: ModuleSpec[] = [
  {
    module: 'Calls', kind: 'call',
    fields: 'Caller,Owner,Call_Start_Time,Created_Time,Call_Type,Call_Nature,Call_Result,Outgoing_Call_Status,Modified_Time',
    map: (r) => ({
      day: String(r.Call_Start_Time || r.Created_Time || '').slice(0, 10),
      person: name(r.Caller) || name(r.Owner),
      nature: name(r.Call_Nature) || name(r.Call_Type) || undefined,
      detail: name(r.Call_Result) || undefined,
      status: name(r.Outgoing_Call_Status) || undefined,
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

/**
 * Daytime runs read only what changed since the last run. The morning run (full) re-reads the whole year and removes
 * calls / meetings that were deleted in the CRM, so totals keep matching the CRM's own counts.
 */
export async function syncCrmActivity(opts: { full?: boolean } = {}): Promise<number> {
  const from = fyStart(todayIst());
  const ver = await one<{ value: string }>(`SELECT value FROM app_settings WHERE key = 'crm_activity_version'`);
  const full = opts.full || ver?.value !== ACTIVITY_VERSION;
  const seenIds = new Set<string>();
  const cursorRow = full ? null : await one<{ value: string }>(`SELECT value FROM app_settings WHERE key = $1`, [CURSOR]);
  // Re-read two days before the last change seen, to catch late edits.
  const since = cursorRow ? Date.parse(cursorRow.value) - 2 * 86400_000 : null;
  let newest = cursorRow?.value ?? '';
  let count = 0;
  for (const spec of MODULES) {
    await crmEach(spec.module, spec.fields, async (r) => {
      const modified = String(r.Modified_Time ?? '');
      if (since && modified && Date.parse(modified) < since) return false;
      if (modified > newest) newest = modified;
      const m = spec.map(r);
      seenIds.add(`${spec.kind}:${r.id}`);
      if (!m.day || m.day < from || !m.person) return;
      await query(
        `INSERT INTO crm_activity (id, kind, day, person, nature, detail, status, modified, synced_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8, now())
         ON CONFLICT (id) DO UPDATE SET day = EXCLUDED.day, person = EXCLUDED.person, nature = EXCLUDED.nature, detail = EXCLUDED.detail,
           status = EXCLUDED.status, modified = EXCLUDED.modified, synced_at = now()`,
        [`${spec.kind}:${r.id}`, spec.kind, m.day, m.person, m.nature ?? null, m.detail ?? null, m.status ?? null, modified],
      );
      count++;
    });
  }
  await query(`DELETE FROM crm_activity WHERE day < $1`, [from]);
  if (full && seenIds.size > 0) {
    // Records no longer in the CRM (deleted) go too.
    const ids = (await query<{ id: string }>(`SELECT id FROM crm_activity`)).map((r) => r.id).filter((id) => !seenIds.has(id));
    for (const id of ids) await query(`DELETE FROM crm_activity WHERE id = $1`, [id]);
  }
  if (newest) await query(`INSERT INTO app_settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`, [CURSOR, newest]);
  await query(`INSERT INTO app_settings (key, value) VALUES ('crm_activity_version', $1) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`, [ACTIVITY_VERSION]);
  return count;
}

/** Zoho CRM Leads (all of them) → counts by Lead Status, by Lead Stage, Lead Stage of working leads, and leads created per day. */
export async function syncCrmLeads(): Promise<number> {
  const working = new Set(['Active', 'Contacted', 'Pre-Qualified', 'MQL', 'SQL', 'Cadence']);
  const byStatus: Record<string, number> = {};
  const stageAll: Record<string, number> = {};
  const stageWorking: Record<string, number> = {};
  const createdByDay: Record<string, number> = {};
  let n = 0;
  // Web-form leads still waiting for approval are left out, as Zoho's own counts and dashboards do.
  await crmEach('Leads', 'Lead_Status,Lead_Stage,Created_Time,$approval_state', (r) => {
    if (r.$approval_state && r.$approval_state !== 'approved') return;
    const st = name(r.Lead_Status) || 'No status';
    byStatus[st] = (byStatus[st] ?? 0) + 1;
    const sg = name(r.Lead_Stage) || 'None';
    stageAll[sg] = (stageAll[sg] ?? 0) + 1;
    if (working.has(st)) stageWorking[sg] = (stageWorking[sg] ?? 0) + 1;
    const d = String(r.Created_Time ?? '').slice(0, 10);
    if (d) createdByDay[d] = (createdByDay[d] ?? 0) + 1;
    n++;
  }, 'Created_Time');
  await query(`INSERT INTO app_settings (key, value) VALUES ('crm_leads_summary', $1) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
    [JSON.stringify({ asOf: new Date().toISOString(), total: n, byStatus, stageAll, stageWorking, createdByDay })]);
  return n;
}

/** Zoho CRM "Estimate to Job" (Andreal's confirmed jobs) → crm_jobs. Small module (hundreds of rows): read in full each time. */
export async function syncEstimateToJob(): Promise<number> {
  const rows: any[] = [];
  await crmEach('Estimate_to_Job',
    'Name,Closing_Date,Closing_Amount,Client_Type,Department,Prospector,Account_Name,Pipeline_Status,Owner,Created_Time,Modified_Time',
    (r) => { rows.push(r); });
  await query(`DELETE FROM crm_jobs`);
  for (const r of rows) {
    await query(
      `INSERT INTO crm_jobs (id, job_no, closing_date, amount, client_type, department, prospector, account, pipeline_status, owner, created)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) ON CONFLICT (id) DO NOTHING`,
      [String(r.id), name(r.Name) || null, String(r.Closing_Date ?? '').slice(0, 10) || null, Number(r.Closing_Amount) || 0,
        name(r.Client_Type) || null, name(r.Department) || null, name(r.Prospector) || null, name(r.Account_Name) || null,
        name(r.Pipeline_Status) || null, name(r.Owner) || null, String(r.Created_Time ?? '').slice(0, 10) || null],
    );
  }
  return rows.length;
}

/** Daytime refresh: only the leads created today (newest first), merged into the summary's per-day counts. */
export async function syncCrmLeadsToday(): Promise<number> {
  const row = await one<{ value: string }>(`SELECT value FROM app_settings WHERE key = 'crm_leads_summary'`);
  if (!row) return syncCrmLeads();
  const sum = JSON.parse(row.value) as { createdByDay: Record<string, number>; [k: string]: unknown };
  const today = todayIst();
  let n = 0;
  await crmEach('Leads', 'Created_Time,$approval_state', (r) => {
    // Zoho returns Created_Time in India time (+05:30), so the first 10 characters are the India day.
    if (String(r.Created_Time ?? '').slice(0, 10) < today) return false;
    if (r.$approval_state && r.$approval_state !== 'approved') return;
    n++;
  }, 'Created_Time');
  sum.createdByDay[today] = n;
  sum.asOf = new Date().toISOString();
  await query(`UPDATE app_settings SET value = $1 WHERE key = 'crm_leads_summary'`, [JSON.stringify(sum)]);
  return n;
}
