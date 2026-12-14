import { query } from '@/db/client';
import { upsertExternal } from '@/server/records';
import { fetchJson } from '@/server/integrations/shared';
import { accountsSheetConnection } from '@/server/integrations/accounts-sheet';
import type { RecordData } from '@/types';
import { fetchTimeLogs, type PersonHours } from '@/server/integrations/zoho-timelogs';

/**
 * HR Google Sheets → HR tab. One row per employee, keyed by name.
 *  - Attendance (current month's "… Attendance …" tab): company, emp ID, today's status, month totals
 *  - Leave tracker: latest leave balance
 *  - Hiring: new joiners and position
 *  - Appraisal: summary of the employee's appraisal row (generic until the sheet is shared)
 * Read through the same Apps Script link as the Accounts sheet (feed=sheets); the sheets must be shared with the
 * Google account that deployed that script. IDs can be overridden with HR_*_SHEET_ID variables.
 */
const SOURCE = 'hrsheets';

export const HR_SHEETS = [
  { key: 'attendance', label: 'Attendance', id: process.env.HR_ATTENDANCE_SHEET_ID || '1WcLehfnsZzkiQfvDxG5Y4HinQBZk84CFjs0GKnPQImU', tab: 'month' },
  { key: 'leave', label: 'Leave tracker', id: process.env.HR_LEAVE_SHEET_ID || '1lKU1WguJmH8z8SiVMpVOyf9QzpglHIlw2wrygdiRUIM', tab: 'first' },
  { key: 'appraisal', label: 'Appraisal', id: process.env.HR_APPRAISAL_SHEET_ID || '15zgwI_AJjnHup33aXxdLP_fbm99LrWr35QtayQ9jNJU', tab: 'first' },
  { key: 'hiring', label: 'Hiring', id: process.env.HR_HIRING_SHEET_ID || '1SC6QZdyvJa6LaR0icFWEj4Dm4I0ZFi0a_6bEWP0trjc', tab: 'first' },
] as const;

type Feed = { sheets: Record<string, { error?: string; title?: string; picked?: { name: string; values: string[][] }[] }> };

const str = (v: unknown) => String(v ?? '').trim();
const num = (v: unknown) => { const x = parseFloat(str(v).replace(/,/g, '')); return Number.isFinite(x) ? x : 0; };
/** "AnshumanSarkar" / "Anshuman Sarkar" / "Rituparna Sinha Chowdhur(y)" all match the same person. */
export const nameKey = (v: unknown) => str(v).toLowerCase().replace(/[^a-z]/g, '');
const todayIst = () => new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);

/** "12-1-2026" (M-D-YYYY) → 2026-12-01 */
function mdy(v: string): string | null {
  const m = v.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/);
  return m ? `${m[3]}-${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}` : null;
}

/** Daily cell → status bucket. */
function dayStatus(v: string): 'Leave' | 'Half Day' | 'WFH' | 'OD' | 'Working' | '' {
  const s = v.toLowerCase();
  if (!s || /^info|evening info/.test(s)) return '';
  if (/half/.test(s) && /work from home|wfh/.test(s)) return 'WFH';
  if (/half/.test(s)) return 'Half Day';
  if (/leave|^a$|absent/.test(s)) return 'Leave';
  if (/wfh|work from home/.test(s)) return 'WFH';
  if (/^od$|on duty/.test(s)) return 'OD';
  if (/working|^fd$/.test(s)) return 'Working';
  return '';
}

interface Emp { key: string; data: RecordData }

export function parseAttendance(values: string[][], today = todayIst()): { month: string; emps: Emp[]; elapsed: number; lastFilled?: string | null } {
  const dateRow = values.findIndex((r) => r.some((c) => mdy(str(c))));
  const headRow = values.findIndex((r) => r.some((c) => /^total leave$/i.test(str(c))));
  if (dateRow < 0) return { month: '', emps: [], elapsed: 0 };
  const dates = values[dateRow].map((c) => mdy(str(c)));
  const head = (values[headRow] ?? []).map((c) => str(c).toLowerCase());
  const col = (re: RegExp) => head.findIndex((h) => re.test(h));
  const cTotalLeave = col(/^total leave$/), cWfh = col(/^total wfh/), cOd = col(/^total od/), cHalf = col(/^total half/),
    cLate = col(/^total late/), cMonth = col(/^total leave in month/), cExtra = col(/^extra leave/), cBal = col(/^leave balance/);
  const first = dates.find(Boolean)!;
  const month = new Date(`${first}T00:00:00Z`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });
  const todayCol = dates.indexOf(today);
  // Working days so far this month (Mon–Sat up to today)
  const elapsed = dates.filter((d) => d && d <= today && new Date(`${d}T00:00:00Z`).getUTCDay() !== 0).length;

  // Last date the HR team has marked anything for anyone (blank = not filled in yet).
  const body = values.slice(Math.max(dateRow, headRow) + 1).filter((r) => str(r[2]) && !/^\d+$/.test(str(r[2])));
  const lastFilled = dates.reduce<string | null>((acc, d, i) => (d && d <= today && body.some((r) => str(r[i]) !== '') && (!acc || d > acc) ? d : acc), null);

  const emps: Emp[] = [];
  for (const r of values.slice(Math.max(dateRow, headRow) + 1)) {
    const name = str(r[2]);
    if (!name || /^\d+$/.test(name)) continue;
    let leave = 0, half = 0;
    dates.forEach((d, i) => {
      if (!d || d > today) return;
      const st = dayStatus(str(r[i]));
      if (st === 'Leave') leave++;
      if (st === 'Half Day') half++;
    });
    const leaveDays = cMonth >= 0 && str(r[cMonth]) !== '' ? num(r[cMonth]) : leave + half / 2;
    const attendancePct = elapsed ? Math.max(0, Math.round(((elapsed - leaveDays) / elapsed) * 1000) / 10) : null;
    const todayStatus = todayCol >= 0 ? dayStatus(str(r[todayCol])) : '';
    emps.push({
      key: nameKey(name),
      data: {
        company: /anderson/i.test(str(r[1])) ? 'Anderson' : 'Andreal',
        employeeName: name,
        empId: str(r[0]) || undefined,
        employmentStatus: 'Active',
        attendanceMonth: month,
        todayStatus: todayStatus || (todayCol >= 0 && new Date(`${today}T00:00:00Z`).getUTCDay() === 0 ? 'Week off' : 'Present'),
        leavesThisMonth: leaveDays,
        wfhThisMonth: cWfh >= 0 ? num(r[cWfh]) : 0,
        odThisMonth: cOd >= 0 ? num(r[cOd]) : 0,
        halfDaysThisMonth: cHalf >= 0 ? num(r[cHalf]) : half,
        lateThisMonth: cLate >= 0 ? num(r[cLate]) : 0,
        extraLeave: cExtra >= 0 ? num(r[cExtra]) : 0,
        ...(cBal >= 0 && str(r[cBal]) !== '' ? { leaveBalance: num(r[cBal]), leaveBalanceAsOf: `start of ${month}` } : {}),
        ...(attendancePct !== null ? { attendancePct } : {}),
        totalLeaveDays: cTotalLeave >= 0 ? num(r[cTotalLeave]) : leave,
      },
    });
  }
  return { month, emps, elapsed, lastFilled };
}

/** Leave tracker: name + one column per month ("Leave Balance Left from November") → latest non-empty value. */
export function parseLeave(values: string[][]): Map<string, { balance: number; asOf: string }> {
  const out = new Map<string, { balance: number; asOf: string }>();
  const head = values[0] ?? [];
  for (const r of values.slice(1)) {
    const name = str(r[0]);
    if (!name) continue;
    for (let i = r.length - 1; i >= 1; i--) {
      if (str(r[i]) !== '') {
        out.set(nameKey(name), { balance: num(r[i]), asOf: str(head[i]).replace(/^leave balance left from\s*/i, 'end of ') || 'latest' });
        break;
      }
    }
  }
  return out;
}

/** Hiring: "Name of the employee", "Position" (+ any extra columns). */
export function parseHiring(values: string[][]): Map<string, { name: string; position: string }> {
  const out = new Map<string, { name: string; position: string }>();
  const head = (values[0] ?? []).map((h) => str(h).toLowerCase());
  const cName = Math.max(0, head.findIndex((h) => /name/.test(h)));
  const cPos = head.findIndex((h) => /position|role|designation/.test(h));
  for (const r of values.slice(1)) {
    const name = str(r[cName]);
    if (name) out.set(nameKey(name), { name, position: cPos >= 0 ? str(r[cPos]) : '' });
  }
  return out;
}

/** Appraisal: header row with a name column; every other filled column becomes part of a summary. */
export function parseAppraisal(values: string[][]): Map<string, { summary: string; date?: string; rating?: number }> {
  const out = new Map<string, { summary: string; date?: string; rating?: number }>();
  const hi = values.findIndex((r) => r.some((c) => /name/i.test(str(c))));
  if (hi < 0) return out;
  const head = values[hi].map((h) => str(h));
  const cName = head.findIndex((h) => /name/i.test(h));
  const cDate = head.findIndex((h) => /date|due/i.test(h));
  const cRate = head.findIndex((h) => /rating|score/i.test(h));
  for (const r of values.slice(hi + 1)) {
    const name = str(r[cName]);
    if (!name) continue;
    const parts = head.map((h, i) => (i !== cName && h && str(r[i]) ? `${h}: ${str(r[i])}` : '')).filter(Boolean);
    const d = cDate >= 0 ? str(r[cDate]) : '';
    const iso = mdy(d) ?? (/^\d{4}-\d{2}-\d{2}/.test(d) ? d.slice(0, 10) : undefined);
    out.set(nameKey(name), { summary: parts.join(' · ').slice(0, 900), date: iso ?? undefined, rating: cRate >= 0 && str(r[cRate]) ? num(r[cRate]) : undefined });
  }
  return out;
}

/** Find an existing key that is the same person ("rituparnasinhachowdhur" ≈ "rituparnasinhachowdhury"). */
/** Edit distance (small strings only). */
function lev(a: string, b: string) {
  const d = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let prev = d[0]; d[0] = i;
    for (let j = 1; j <= b.length; j++) { const t = d[j]; d[j] = Math.min(d[j] + 1, d[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1)); prev = t; }
  }
  return d[b.length];
}
/**
 * Same person, different spelling: first and last words equal ("Mounojit Kumar Das" ↔ "Mounojit Das"), or each within
 * a small spelling difference ("Prithiwish Halder" ↔ "Prithwish Haldar"). Only a single unambiguous hit counts.
 */
function matchFirstLast(map: Map<string, PersonHours>, name: string): PersonHours | undefined {
  const fl = (n: string) => { const w = n.toLowerCase().replace(/[^a-z\s]/g, ' ').split(/\s+/).filter(Boolean); return w.length >= 2 ? [w[0], w[w.length - 1]] : null; };
  const want = fl(name);
  if (!want) return undefined;
  const people = [...map.values()].map((p) => ({ p, w: fl(p.name) })).filter((x) => x.w);
  const exact = people.filter((x) => x.w![0] === want[0] && x.w![1] === want[1]);
  if (exact.length === 1) return exact[0].p;
  const close = (a: string, b: string) => lev(a, b) <= (Math.min(a.length, b.length) >= 6 ? 2 : 1);
  const near = people.filter((x) => close(x.w![0], want[0]) && close(x.w![1], want[1]));
  return near.length === 1 ? near[0].p : undefined;
}

function matchKey<T>(map: Map<string, T>, key: string): T | undefined {
  if (map.has(key)) return map.get(key);
  for (const [k, v] of map) if (k.length >= 8 && key.length >= 8 && (k.startsWith(key) || key.startsWith(k))) return v;
  return undefined;
}

export async function hrFeedUrl() {
  const { url } = await accountsSheetConnection();
  if (!url) throw new Error('Connect the Accounts sheet link first (Settings) — HR uses the same Apps Script link');
  const specs = HR_SHEETS.map(({ key, id, tab }) => ({ key, id, tab }));
  return `${url}&feed=sheets&specs=${encodeURIComponent(JSON.stringify(specs))}`;
}

export async function syncHrSheets(): Promise<number> {
  const body = (await fetchJson(await hrFeedUrl(), { redirect: 'follow' })) as Feed & { error?: string };
  if (body.error) throw new Error(`Apps Script: ${body.error}${body.error === 'unauthorized' ? '' : ''}`);
  if (!body.sheets) throw new Error('The Apps Script link is an older version without the HR feed — update its deployment (see docs/INTEGRATIONS.md)');
  const s = body.sheets;
  const att = s.attendance?.picked?.[0];
  if (!att) throw new Error(`Attendance sheet: ${s.attendance?.error ?? 'no month tab found'}`);
  const today = todayIst();
  const { emps, elapsed, month: attMonth, lastFilled } = parseAttendance(att.values, today);
  await query(`INSERT INTO app_settings (key, value) VALUES ('hr_attendance_filled', $1) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
    [JSON.stringify({ month: attMonth, lastFilled: lastFilled ?? null, checked: today })]);
  // Hours logged in Zoho Projects this month → utilisation (optional: skipped if Zoho Projects isn't connected with timesheet access)
  let logs: Map<string, PersonHours> | null = null;
  try { logs = await fetchTimeLogs(`${today.slice(0, 8)}01`, today); } catch (e) { console.warn('[hr-sheets] time logs:', e instanceof Error ? e.message : e); }
  const perDay = Number(process.env.HOURS_PER_DAY || 8);
  const leave = parseLeave(s.leave?.picked?.[0]?.values ?? []);
  const hiring = parseHiring(s.hiring?.picked?.[0]?.values ?? []);
  const appraisal = parseAppraisal(s.appraisal?.picked?.[0]?.values ?? []);
  const problems = (['leave', 'hiring', 'appraisal'] as const).filter((k) => s[k]?.error).map((k) => `${k}: ${s[k]!.error}`);

  const seen = new Set<string>();
  for (const e of emps) {
    const l = matchKey(leave, e.key);
    const h = matchKey(hiring, e.key);
    const a = matchKey(appraisal, e.key);
    const data: RecordData = {
      ...e.data,
      ...(e.data.leaveBalance === undefined && l ? { leaveBalance: l.balance, leaveBalanceAsOf: l.asOf } : {}),
      newHire: h ? 'Yes' : 'No',
      ...(h?.position ? { role: h.position, hiredAs: h.position } : {}),
      ...(a ? { appraisalSummary: a.summary, ...(a.date ? { reviewDate: a.date } : {}), ...(a.rating !== undefined ? { appraisalRating: a.rating } : {}) } : {}),
    };
    if (logs) {
      const t = matchKey(logs, e.key) ?? matchFirstLast(logs, String(e.data.employeeName ?? ''));
      const available = Math.max(0, (elapsed - Number(e.data.leavesThisMonth || 0)) * perDay);
      Object.assign(data, {
        availableHours: Math.round(available * 10) / 10,
        productiveHours: t ? t.logged : 0,
        billableHours: t ? t.billable : 0,
        daysLogged: t ? t.days : 0,
        timeLogged: t && t.logged > 0 ? 'Yes' : 'No',
        hoursAsOf: today,
      });
    }
    await upsertExternal('hr', SOURCE, e.key, data);
    seen.add(e.key);
  }
  // New joiners not yet on the attendance roster
  for (const [key, h] of hiring) {
    if (seen.has(key) || [...seen].some((k) => k.length >= 8 && (k.startsWith(key) || key.startsWith(k)))) continue;
    await upsertExternal('hr', SOURCE, key, { company: 'Andreal', employeeName: h.name, role: h.position, hiredAs: h.position, newHire: 'Yes', employmentStatus: 'Probation' });
    seen.add(key);
  }
  // People who left the roster are marked Exited (their record and manual notes stay)
  if (seen.size)
    await query(
      `UPDATE records SET data = data || '{"employmentStatus":"Exited","todayStatus":""}'::jsonb, updated_at = now()
       WHERE dept = 'hr' AND source = $1 AND NOT (external_id IN (SELECT jsonb_array_elements_text($2::jsonb))) AND data->>'employmentStatus' <> 'Exited'`,
      [SOURCE, JSON.stringify([...seen])],
    );
  if (problems.length) console.warn('[hr-sheets]', problems.join(' | '));
  // Team MIS scores for the HR card (optional)
  try { const { refreshMisScores } = await import('@/server/mis-score'); await refreshMisScores(); }
  catch (e) { console.warn('[hr-sheets] MIS scores:', e instanceof Error ? e.message : e); }
  return seen.size;
}

/** Which HR sheets the script could read (Settings). */
export async function hrSheetsCheck() {
  const body = (await fetchJson(await hrFeedUrl(), { redirect: 'follow' })) as Feed & { error?: string };
  if (body.error) return HR_SHEETS.map((h) => ({ label: h.label, ok: false, detail: body.error! }));
  if (!body.sheets) return HR_SHEETS.map((h) => ({ label: h.label, ok: false, detail: 'script needs the new version' }));
  return HR_SHEETS.map((h) => {
    const r = body.sheets[h.key];
    return r?.error ? { label: h.label, ok: false, detail: r.error } : { label: h.label, ok: true, detail: r?.picked?.map((p) => p.name).join(', ') || 'no tab' };
  });
}
