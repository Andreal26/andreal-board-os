import { query, one } from '@/db/client';
import { upsertExternal } from '@/server/records';
import { fetchJson } from '@/server/integrations/shared';
import { accountsSheetConnection } from '@/server/integrations/accounts-sheet';
import type { RecordData } from '@/types';
import { buildLayout, type MktDashboard } from '@/server/integrations/marketing-layout';

export const DASHBOARDS_SETTING = 'marketing_dashboards';

/** Saved sheet layouts for the Marketing board (written by every sync). */
export async function getMarketingDashboards(): Promise<MktDashboard[]> {
  const row = await one<{ value: string }>(`SELECT value FROM app_settings WHERE key = $1`, [DASHBOARDS_SETTING]);
  try { return row ? (JSON.parse(row.value) as MktDashboard[]) : []; } catch { return []; }
}

/**
 * Standard Client Dashboard sheets ("<Brand> — Monthly Dashboard (FY26-27)") → Marketing tab.
 * One record per brand dashboard tab (Baldwin: one per branch) per month, plus SEO keyword stats per brand.
 * Read through the same Apps Script link as the Accounts sheet (feed=sheets, tab=all); every sheet must be shared with
 * the Google account that deployed that script. Add brands with MARKETING_SHEET_IDS (comma-separated ids).
 */
const SOURCE = 'mktsheets';

const DEFAULT_SHEETS = [
  '18vwWKY7-zK8WRix5mjX2Ytr33tuxIvZg2ctX8kW38I8', // Baldwin
  '1QTuNinDVhLocVXMYIPHqESIsptXcbKbeQa8G8XAItGU',
  '1bmuX65Ja2AY9NUVKbKoU6UT10z4S1xAn73P6Y1EuxQM',
  '1jVRnSwQhP8T-jsUfdFbP3gpFcshkUMFV4K-Bd9QOCTw',
  '13J3_ieCRU63vE9sbNwFfck-HaMQ8qy82V8QTCe_jj4w',
  '1A8smvakYnu42bTwdQhCmYi_K8UM0o7xXbmRcSM1xARY',
  '1uyL6fd1TPAuZ8wvRbMnGRx9115HP0p5oD07RNl0nakM',
  // Added 17 Dec 2026: IGMHS Barasat, IGMHS Dumdum, Calcutta New School Society, Ziel Classes, Jalan Food Products,
  // Aurezza Living, Aureon Capital, Narula Public School, Andreal, Anderson Technology
  '1rxxqyxA2gyL70yRyb7VEiVv2pZHIog4ZY0XY-3m3ZTA',
  '1q2a14Y6jBjDc5qXFhtljj_Pv10-R5QSGuV-08wm42tQ',
  '1eIvffoZZ9eQyuPEw0bsCd_vnbkPBOOYKMQlBOtnqldg',
  '19lx9JtOwlZNlO1FudoWYRAZmVdIZFj04q4ITdZE5hjc',
  '16kruXvGwcTUx80V9k-bnjBP96TVjDblJH-_Vs8vw85U',
  '18AkVjCpVtXMMgjmBBITbGcaaQCpe-eTeX4mTwxuWobo',
  '1v8CQ7rCNOSptOet_Efmi1a54_AqsZFFP7EmatEl_3GI',
  '1O6lGg7I3ZwcsrxPr_gbFGCnXKiKVn3LGM4UWUKVOnqM',
  '18zX4gS7rMWEl1zR2ZF3lYuBuI9rR7h_Rb9TLeSHJnc4',
  '1_IeJU5mslvQBFA6lLObW3z_Q9QJPV0FQjLE-dCHo57Y',
  '1GuqKvsr98oHhZVRmMnWlDzlhjYs4DWBskw0WiBYIeqw', // Added 23 Dec 2026: Samarth Elder Care
  '1TwGR37TQpSxfc25a93Q4Wo0HMEUISUdrERgVi7rdvk0', // Added 23 Dec 2026: Mass Software Solutions (brand dashboard tab pending)
  '11HaO187i5VxAFZEf_QlRsAnOchulUkKLar6VMlpzppg', // Added 23 Dec 2026: Shivom Realty
];
export const marketingSheetIds = () =>
  [...new Set([...DEFAULT_SHEETS, ...(process.env.MARKETING_SHEET_IDS || '').split(',').map((s) => s.trim()).filter(Boolean)])];

type Tab = { name: string; values: string[][] };
type Feed = { error?: string; sheets?: Record<string, { error?: string; title?: string; picked?: Tab[] }> };

const str = (v: unknown) => String(v ?? '').trim();
/** "₹13,940.80" / "+285" / "8.7%" / "1,158,818" → number; "", "N/A", "-" → null */
export function cellNum(v: unknown): number | null {
  const s = str(v).replace(/[₹,+\s]/g, '').replace(/%$/, '');
  if (!s || /^(n\/?a|-|—)$/i.test(s)) return null;
  const x = Number(s);
  return Number.isFinite(x) ? x : null;
}
const MONTHS: Record<string, string> = { jan: '01', feb: '02', mar: '03', apr: '04', may: '05', jun: '06', jul: '07', aug: '08', sep: '09', oct: '10', nov: '11', dec: '12' };
/** "Apr-26" → "2026-04" */
function monthKey(v: string): string | null {
  const m = str(v).match(/^([A-Za-z]{3})[a-z]*[-\s'](\d{2})$/);
  return m && MONTHS[m[1].toLowerCase()] ? `20${m[2]}-${MONTHS[m[1].toLowerCase()]}` : null;
}
const monthEnd = (ym: string) => { const [y, m] = ym.split('-').map(Number); return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10); };
const monthLabel = (ym: string) => new Date(`${ym}-01T00:00:00Z`).toLocaleDateString('en-GB', { month: 'short', year: 'numeric', timeZone: 'UTC' });

/** Row label → field. Facebook/Instagram split rows of spend/leads are skipped in favour of their totals. */
const ROWS: [RegExp, string][] = [
  [/^followers.*(facebook|\bfb\b)/i, 'followersFb'],
  [/^followers.*(instagram|\big\b)/i, 'followersIg'],
  [/^follower growth.*(facebook|\bfb\b)/i, 'followerGrowthFb'],
  [/^follower growth.*(instagram|\big\b)/i, 'followerGrowthIg'],
  [/^reach/i, 'reach'],
  [/^impressions/i, 'impressions'],
  [/^engagement\s*\(total/i, 'engagements'],
  [/^engagement rate/i, 'sheetEngagementRate'],
  [/^[—–-]?\s*likes/i, 'likes'],
  [/^[—–-]?\s*shares/i, 'shares'],
  [/^[—–-]?\s*comments/i, 'comments'],
  [/^posts published/i, 'postsPublished'],
  [/^organic traffic/i, 'organicTraffic'],
  [/^(average|avg\.?)\b.*engagement time/i, 'avgEngagementTime'],
  [/^bounce rate/i, 'bounceRate'],
  [/^clicks/i, 'clicks'],
  [/^ad spend/i, 'actualSpend'],
  [/^(ad |paid |total )?leads/i, 'leads'],
  [/^qualified/i, 'mql'],
  [/^(forms taken|registrations)/i, 'formsTaken'],
  [/^admissions/i, 'admissions'],
  [/^business value/i, 'revenueInfluenced'],
  [/^roas/i, 'roas'],
];
/** ROAS like "17.59x", "254x", "0", "1.03×" → number. */
export function roasNum(v: unknown): number | null {
  return cellNum(str(v).replace(/[x×]\s*$/i, ''));
}
const SPLIT = /(facebook|instagram|\bfb\b|\big\b)/i;

export interface MonthRow { month: string; data: Record<string, number> }

/** Average engagement time → seconds. Accepts 83, "1m 23s", "1:23", "00:01:23", "47s", "2m". */
export function durationSeconds(v: unknown): number | null {
  const s = str(v).trim().toLowerCase();
  if (!s || /^(n\/?a|-|—)$/i.test(s)) return null;
  let m = s.match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?$/); // h:mm:ss or m:ss
  if (m) return m[3] !== undefined ? (+m[1]) * 3600 + (+m[2]) * 60 + (+m[3]) : (+m[1]) * 60 + (+m[2]);
  m = s.match(/(?:(\d+(?:\.\d+)?)\s*h)?\s*(?:(\d+(?:\.\d+)?)\s*m(?!s))?\s*(?:(\d+(?:\.\d+)?)\s*s)?/);
  if (m && (m[1] || m[2] || m[3])) return Math.round((+(m[1] || 0)) * 3600 + (+(m[2] || 0)) * 60 + (+(m[3] || 0)));
  const x = Number(s.replace(/[,\s]/g, '')); // plain seconds
  return Number.isFinite(x) ? x : null;
}

/** Parse one dashboard tab into month → metrics. */
export function parseDashboardTab(values: string[][]): { title: string; months: MonthRow[] } {
  const title = str(values[0]?.[0]).replace(/\s*[—–-]\s*Monthly Performance Dashboard.*$/i, '').trim();
  const byMonth = new Map<string, Record<string, number>>();
  let cols: (string | null)[] = [];
  for (const row of values) {
    const label = str(row[0]);
    const mk = row.slice(1).map((c) => monthKey(str(c)));
    if (mk.filter(Boolean).length >= 3) { cols = [null, ...mk]; continue; }
    if (!cols.length || !label) continue;
    const hit = ROWS.find(([re]) => re.test(label));
    if (!hit) continue;
    const field = hit[1];
    if (['actualSpend', 'leads'].includes(field) && SPLIT.test(label) && !/total/i.test(label)) continue;
    cols.forEach((m, i) => {
      if (!m) return;
      const v = field === 'avgEngagementTime' ? durationSeconds(row[i]) : field === 'roas' ? roasNum(row[i]) : cellNum(row[i]);
      if (v === null) return;
      const rec = byMonth.get(m) ?? {};
      if (rec[field] === undefined) rec[field] = v;
      byMonth.set(m, rec);
    });
  }
  const months = [...byMonth.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([month, data]) => {
    if (data.engagements === undefined && (data.likes ?? data.shares ?? data.comments) !== undefined)
      data.engagements = (data.likes ?? 0) + (data.shares ?? 0) + (data.comments ?? 0);
    return { month, data };
  });
  return { title, months };
}

export interface SeoMonth { keywords: number; top10: number; avgRank: number | null; improved: number; dropped: number; lostTop10: number; dropList: string[] }

/** SEO tab: "Keyword, Apr-26 … Mar-27" with Google positions (lower is better). */
export function parseSeo(values: string[][]): Map<string, SeoMonth> {
  const hi = values.findIndex((r) => /^keyword/i.test(str(r[0])) && r.slice(1).some((c) => monthKey(str(c))));
  const out = new Map<string, SeoMonth>();
  if (hi < 0) return out;
  const cols = values[hi].map((c, i) => (i ? monthKey(str(c)) : null));
  const rows = values.slice(hi + 1).filter((r) => str(r[0]) && !/^backlinks/i.test(str(r[0])));
  const end = rows.length;
  const kw = rows.slice(0, end).filter((r) => r.slice(1).some((c) => cellNum(c) !== null || /n\/a/i.test(str(c))));
  cols.forEach((m, i) => {
    if (!m) return;
    const ranks = kw.map((r) => cellNum(r[i]));
    if (!ranks.some((x) => x !== null)) return;
    const prev = i > 1 ? kw.map((r) => cellNum(r[i - 1])) : kw.map(() => null);
    const nums = ranks.filter((x): x is number => x !== null);
    let improved = 0, dropped = 0, lostTop10 = 0;
    const dropList: string[] = [];
    ranks.forEach((r, k) => {
      const p = prev[k];
      if (p === null) { if (r !== null && i > 1 && kw[k][i - 1] !== undefined && str(kw[k][i - 1])) improved++; return; }
      if (r === null) { dropped++; if (p <= 10) lostTop10++; dropList.push(`${str(kw[k][0])} (${p} → not ranked)`); return; }
      if (r < p) improved++;
      if (r - p >= 3) { dropped++; dropList.push(`${str(kw[k][0])} (${p} → ${r})`); }
      if (p <= 10 && r > 10) lostTop10++;
    });
    out.set(m, {
      keywords: nums.length,
      top10: nums.filter((x) => x <= 10).length,
      avgRank: nums.length ? Math.round((nums.reduce((a, b) => a + b, 0) / nums.length) * 10) / 10 : null,
      improved, dropped, lostTop10, dropList: dropList.slice(0, 6),
    });
  });
  return out;
}

const brandOf = (title: string) => title.replace(/\s*[—–-]?\s*Monthly Dashboard.*$/i, '').trim() || title;
const SKIP_TABS = /^(read ?me|seo|settings|data)$/i;

export async function marketingFeedUrl(ids = marketingSheetIds(), offset = 0) {
  const { url } = await accountsSheetConnection();
  if (!url) throw new Error('Connect the Accounts sheet link first (Settings) — Marketing uses the same Apps Script link');
  const specs = ids.map((id, i) => ({ key: `m${i + offset}`, id, tab: 'all', skip: '^(read ?me|data)$' }));
  return `${url}&feed=sheets&specs=${encodeURIComponent(JSON.stringify(specs))}`;
}

/** Google's own message from an Apps Script error page (HTML), for a readable sync error. */
const scriptError = (raw: string) =>
  raw.replace(/<style[\s\S]*?<\/style>|<script[\s\S]*?<\/script>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim().slice(0, 200);

export async function syncMarketingSheets(): Promise<number> {
  // Two sheets per request: all tabs of 7 dashboards in one call can exceed Apps Script's time / size limits.
  const all = marketingSheetIds();
  const sheets: NonNullable<Feed['sheets']> = {};
  const fetchPart = async (ids: string[], offset: number) => {
    const part = (await fetchJson(await marketingFeedUrl(ids, offset), { redirect: 'follow' })) as Feed & { raw?: string };
    if (part.error) throw new Error(`Apps Script: ${part.error}`);
    if (!part.sheets) throw new Error(part.raw ? `Apps Script: ${scriptError(part.raw)}` : 'The Apps Script link needs its latest version (tab=all support)');
    return part.sheets;
  };
  for (let i = 0; i < all.length; i += 2) {
    try {
      Object.assign(sheets, await fetchPart(all.slice(i, i + 2), i));
    } catch (e) {
      // One sheet without access fails the whole request: retry one by one so the others still update.
      for (let j = i; j < Math.min(i + 2, all.length); j++) {
        try { Object.assign(sheets, await fetchPart([all[j]], j)); }
        catch (err) { sheets[`m${j}`] = { error: /permission/i.test(String(err)) ? 'no access — share it with admin@andreal.in' : String(err instanceof Error ? err.message : err).slice(0, 160) }; }
      }
      if (!/permission|Apps Script: Error/i.test(String(e))) console.warn('[marketing-sheets]', e);
    }
  }
  const body = { sheets };
  const ids = marketingSheetIds();
  const seen: string[] = [];
  const problems: string[] = [];
  const layouts: MktDashboard[] = [];
  for (const [i, id] of ids.entries()) {
    const sheet = body.sheets[`m${i}`];
    if (!sheet || sheet.error || !sheet.picked) { problems.push(`${id}: ${sheet?.error ?? 'missing'}`); continue; }
    const brand = brandOf(str(sheet.title));
    const tabs = sheet.picked;
    const settings = tabs.find((t) => /^settings$/i.test(t.name))?.values ?? [];
    const benchRow = settings.find((r) => /engagement benchmark/i.test(str(r[0])));
    const benchmark = benchRow ? cellNum(benchRow[1]) : null;
    const seo = parseSeo(tabs.find((t) => /^seo$/i.test(t.name))?.values ?? []);
    const seoValues = tabs.find((t) => /^seo$/i.test(t.name))?.values ?? [];
    const dashTabs = tabs.filter((t) => !SKIP_TABS.test(t.name) && t.values.some((r) => r.slice(1).filter((c) => /^[A-Za-z]{3}[-\s']\d{2}$/.test(str(c))).length >= 3));
    for (const t of dashTabs) {
      const lay = buildLayout(t.values, seoValues, settings);
      const parsed = parseDashboardTab(t.values);
      layouts.push({
        key: `${id}:${t.name}`, sheetId: id, brand, tab: t.name,
        name: dashTabs.length > 1 ? `${brand} — ${t.name}` : brand,
        title: lay.title || brand, months: lay.months, sections: lay.sections, settings: lay.settings,
        benchmark, metrics: Object.fromEntries(parsed.months.map((m) => [m.month, m.data])), seo: Object.fromEntries(seo),
      });
    }
    if (!dashTabs.length) {
      // SEO-only brand (e.g. Mass Software Solutions): no full dashboard tab — surface just the SEO section.
      const lay = buildLayout([], seoValues, settings);
      if (lay.sections.some((s) => s.key === 'seo'))
        layouts.push({
          key: `${id}:SEO`, sheetId: id, brand, tab: 'SEO', name: brand,
          title: lay.title || brand, months: lay.months, sections: lay.sections, settings: lay.settings,
          benchmark, metrics: {}, seo: Object.fromEntries(seo),
        });
    }
    const dash = tabs.filter((t) => !SKIP_TABS.test(t.name)).map((t) => ({ tab: t.name, ...parseDashboardTab(t.values) })).filter((d) => d.months.length);
    for (const [di, d] of dash.entries()) {
      const name = dash.length > 1 ? `${brand} — ${d.tab}` : brand;
      const withActivity = d.months.filter((m) => ['reach', 'engagements', 'followersFb', 'followersIg', 'organicTraffic', 'leads'].some((k) => m.data[k] !== undefined));
      const latest = withActivity.at(-1)?.month;
      for (const [mi, m] of d.months.entries()) {
        const prev = mi > 0 ? d.months[mi - 1].data : undefined;
        const s = di === 0 ? seo.get(m.month) : undefined;
        const engChange = prev?.engagements && m.data.engagements !== undefined ? Math.round(((m.data.engagements - prev.engagements) / prev.engagements) * 1000) / 10 : undefined;
        const data: RecordData = {
          company: 'Andreal',
          campaignName: name,
          client: brand,
          branch: dash.length > 1 ? d.tab : undefined,
          channel: 'Multi-channel',
          objective: 'Lead Generation',
          startDate: `${m.month}-01`,
          endDate: monthEnd(m.month),
          month: monthLabel(m.month),
          ...m.data,
          ...(benchmark !== null ? { engagementBenchmark: benchmark } : {}),
          ...(engChange !== undefined ? { engagementChangePct: engChange } : {}),
          ...(s ? { seoKeywords: s.keywords, seoTop10: s.top10, seoAvgRank: s.avgRank ?? undefined, seoImproved: s.improved, seoDropped: s.dropped, seoLostTop10: s.lostTop10, seoDropNotes: s.dropList.join('; ') || undefined } : {}),
          isLatestMonth: m.month === latest ? 'Yes' : 'No',
          notes: `From "${str(sheet.title)}" → ${d.tab} tab`,
        };
        const extId = `${id}:${d.tab}:${m.month}`;
        seen.push(extId);
        await upsertExternal('marketing', SOURCE, extId, Object.fromEntries(Object.entries(data).filter(([, v]) => v !== undefined)) as RecordData);
      }
    }
  }
  if (seen.length)
    await query(`DELETE FROM records WHERE dept = 'marketing' AND source = $1 AND NOT (external_id IN (SELECT jsonb_array_elements_text($2::jsonb)))`, [SOURCE, JSON.stringify(seen)]);
  if (layouts.length)
    await query(`INSERT INTO app_settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`, [DASHBOARDS_SETTING, JSON.stringify(layouts)]);
  if (problems.length) console.warn('[marketing-sheets]', problems.join(' | '));
  if (!seen.length) throw new Error(`No dashboard data read. ${problems.join(' | ')}`.slice(0, 400));
  return seen.length;
}
