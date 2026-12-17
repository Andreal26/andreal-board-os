import { getSetting, query } from '@/db/client';
import { upsertExternal } from '@/server/records';
import { fetchJson } from '@/server/integrations/shared';
import type { RecordData } from '@/types';

/**
 * Google Sheets "Andreal Accounts 26-27" → Cashflow / Accounts. Three tabs, each serving one purpose:
 *   • Payment Response        → collections (money actually received), one row per payment: date, amount, bank, account
 *   • Current Yr Payment Dues → this financial year's receivables still owed, one row per unpaid invoice (+ ageing)
 *   • Outstanding             → previous years' dues still owed (all treated as 90+), one row per old invoice
 * Company split is by Account: ATPL = Anderson Technology; AIPL / ANDREAL / GGPL / GCPL / OTHERS = Andreal.
 *
 * Transport: the "Board OS link" Apps Script web app inside the accounts sheet, called with feed=accounts
 * (see docs/apps-script/accounts-sheet.gs — returns each tab's header + every data row). Read-only.
 */
const SOURCE = 'sheets';
const SETTING = 'accounts_sheet_url';
const TABS = { pay: 'Payment Response', due: 'Current Yr Payment Dues', old: 'Outstanding' } as const;

export async function accountsSheetConnection() {
  const env = process.env.ACCOUNTS_SHEET_URL || null;
  const db = env ? null : await getSetting(SETTING);
  return {
    url: env || db,
    source: (env ? 'env' : db ? 'database' : 'none') as 'env' | 'database' | 'none',
    connectedAt: await getSetting('accounts_sheet_connected_at'),
  };
}

export function validAccountsUrl(url: string) {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' && u.hostname === 'script.google.com' && /^\/(a\/macros\/[^/]+|macros)\/s\/[^/]+\/exec$/.test(u.pathname) && !!u.searchParams.get('token');
  } catch {
    return false;
  }
}

export async function saveAccountsSheetUrl(url: string) {
  for (const [k, v] of [[SETTING, url], ['accounts_sheet_connected_at', new Date().toISOString()]])
    await query(`INSERT INTO app_settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`, [k, v]);
}

export async function disconnectAccountsSheet() {
  await query(`DELETE FROM app_settings WHERE key IN ($1, 'accounts_sheet_connected_at')`, [SETTING]);
}

// ── helpers ──────────────────────────────────────────────────
const num = (v: unknown): number | null => {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  const x = parseFloat(String(v ?? '').replace(/[,₹\s]/g, ''));
  return Number.isFinite(x) ? x : null;
};
const str = (v: unknown) => String(v ?? '').trim();

/** Accepts yyyy-mm-dd (from the script) or the sheet's M/D/YYYY display format. */
export function isoDate(v: unknown): string | undefined {
  const s = str(v);
  let m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  if (m) return `${m[3]}-${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}`;
  return undefined;
}

const todayIst = () => new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
const daysBetween = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000);

/** Billing accounts: ATPL = Anderson Technology; everything else (AIPL / ANDREAL / GGPL / GCPL / OTHERS) is Andreal. */
export function companyOf(acct: string): 'Andreal' | 'Anderson' {
  const anderson = (process.env.ACCOUNTS_ANDERSON_ACCOUNTS || 'ATPL,ANDERSON').split(',').map((s) => s.trim().toUpperCase());
  const a = acct.toUpperCase();
  return anderson.some((x) => x && a.includes(x)) ? 'Anderson' : 'Andreal';
}

const riskFor = (age: number) => (age > 90 ? 'High' : age > 60 ? 'Medium' : 'Low');
type Row = Record<string, unknown>;
const toObjects = (tab: { header?: string[]; rows?: unknown[][] } | undefined): Row[] =>
  (tab?.rows ?? []).map((r) => Object.fromEntries((tab!.header ?? []).map((h, i) => [h, r[i]])));

/** Payment Response → one Collection record per payment received. */
export function mapPayment(row: Row): RecordData | null {
  const amount = num(row['Total Payment Received']) ?? num(row['Payment Amount']) ?? 0;
  const date = isoDate(row['Date']) || isoDate(row['Timestamp']);
  if (!amount || !date) return null;
  const acct = str(row['Account']);
  return {
    company: companyOf(acct),
    entryDate: date,
    type: 'Collection',
    party: str(row['Client name']) || str(row["Client's Name (If Change)"]) || 'Unknown client',
    invoiceNo: str(row['Invoice No']) || undefined,
    category: 'Client receipt',
    actualCollections: amount,
    collectionsDue: amount, // collected also counts toward the denominator of collection efficiency
    bank: str(row['Payment Received In Bank']) || undefined,
    account: acct || undefined,
    actionOwner: str(row['Client Servicing']) || undefined,
    notes: `Payment received ${date}${acct ? ` · ${acct}` : ''}${str(row['Payment Type']) ? ` · ${str(row['Payment Type'])}` : ''}`,
  };
}

/** Current Yr Payment Dues → one Receivable record per unpaid current-year invoice, aged into buckets. */
export function mapCurrentDue(row: Row, today = todayIst()): RecordData | null {
  const pending = num(row['Total Payment Dues']) ?? ((num(row['Payment Dues']) ?? 0) + (num(row['GST Dues']) ?? 0));
  if (!pending || pending <= 0) return null;
  const date = isoDate(row['Invoice Date']) || isoDate(row['Order Date']);
  const acct = str(row['Account']);
  const age = date ? Math.max(0, daysBetween(date, today)) : 0;
  const b = (lo: number, hi: number) => (age >= lo && age <= hi ? pending : 0);
  return {
    company: companyOf(acct),
    entryDate: date,
    type: 'Receivable',
    party: str(row['Client']) || 'Unknown client',
    invoiceNo: str(row['Last Invoice No']) || undefined,
    category: 'Current-year due',
    invoiceRaised: pending,
    invoicePending: pending,
    collectionsDue: pending,
    rec0_30: b(0, 30),
    rec31_60: b(31, 60),
    rec61_90: b(61, 90),
    rec90plus: age > 90 ? pending : 0,
    collectionPriority: riskFor(age),
    riskLevel: riskFor(age),
    actionOwner: str(row['Client Servicing']) || undefined,
    notes: `Current-year due${date ? ` · invoice ${date} (${age} days)` : ''}${acct ? ` · ${acct}` : ''}`,
  };
}

/** Outstanding → one Receivable record per previous-year unpaid invoice (all treated as 90+). */
export function mapOldDue(row: Row): RecordData | null {
  const pending = num(row['Payment Dues']) ?? Math.max(0, (num(row['DR']) ?? 0) - (num(row['CR']) ?? 0) - (num(row['Payment Received']) ?? 0));
  if (!pending || pending <= 0) return null;
  const acct = str(row['Account']);
  return {
    company: companyOf(acct),
    type: 'Receivable (previous years)',
    party: str(row['Client']) || 'Unknown client',
    invoiceNo: str(row['Invoice  for']) || str(row['Invoice for']) || undefined,
    category: 'Previous-year due',
    invoiceRaised: pending,
    invoicePending: pending,
    collectionsDue: pending,
    rec90plus: pending,
    collectionPriority: 'High',
    riskLevel: 'High',
    actionOwner: str(row['Client Servicing']) || undefined,
    notes: `Previous-year outstanding${acct ? ` · ${acct}` : ''}${str(row['Job No']) ? ` · job ${str(row['Job No'])}` : ''}`,
  };
}

export async function syncAccountsSheet(): Promise<number> {
  const { url } = await accountsSheetConnection();
  if (!url) throw new Error('Accounts sheet link not set');
  const u = new URL(url);
  u.searchParams.set('feed', 'accounts');
  u.searchParams.set('tabs', JSON.stringify(Object.values(TABS)));
  const body: any = await fetchJson(u.toString(), { redirect: 'follow' });
  if (body?.error) throw new Error(`Apps Script: ${body.error}`);
  if (!body?.tabs) throw new Error('Update the accounts Apps Script to the latest docs/apps-script/accounts-sheet.gs and redeploy it (Manage deployments → Edit → New version). Board OS now reads the Payment Response, Current Yr Payment Dues and Outstanding tabs.');
  for (const [key, name] of Object.entries(TABS)) {
    const t = body.tabs[name];
    if (!t || t.error) throw new Error(`Tab "${name}": ${t?.error ?? 'missing'} — check it exists in the accounts sheet.`);
    void key;
  }

  const ids: string[] = [];
  const add = async (data: RecordData | null, base: string, seen: Map<string, number>) => {
    if (!data) return;
    const n = (seen.get(base) ?? 0) + 1;
    seen.set(base, n);
    const id = n === 1 ? base : `${base}#${n}`;
    ids.push(id);
    await upsertExternal('cashflow', SOURCE, id, Object.fromEntries(Object.entries(data).filter(([, v]) => v !== undefined)) as RecordData);
  };

  const today = todayIst();
  const seenPay = new Map<string, number>();
  for (const r of toObjects(body.tabs[TABS.pay]))
    await add(mapPayment(r), `pay:${str(r['Invoice No']) || 'none'}:${isoDate(r['Date']) || ''}`, seenPay);
  const seenDue = new Map<string, number>();
  for (const r of toObjects(body.tabs[TABS.due]))
    await add(mapCurrentDue(r, today), `due:${str(r['Last Invoice No']) || 'none'}:${str(r['Job Number']) || ''}`, seenDue);
  const seenOld = new Map<string, number>();
  for (const r of toObjects(body.tabs[TABS.old]))
    await add(mapOldDue(r), `old:${str(r['Job No']) || 'none'}:${str(r['Invoice  for'] ?? r['Invoice for']) || ''}`, seenOld);

  // Rows removed from the sheet are deleted here too (only when the sheet returned data).
  if (ids.length)
    await query(`DELETE FROM records WHERE dept = 'cashflow' AND source = $1 AND NOT (external_id IN (SELECT jsonb_array_elements_text($2::jsonb)))`, [SOURCE, JSON.stringify(ids)]);
  return ids.length;
}
