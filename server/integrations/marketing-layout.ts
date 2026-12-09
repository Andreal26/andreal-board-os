/**
 * Keeps the exact layout of every Standard Client Dashboard sheet (sections, row labels, month columns, cell text as
 * the sheet displays it) so the Marketing page can show the same thing the client sees in the sheet.
 * Shared by the sync (server) and the Marketing board (client) — no server-only imports here.
 */

export interface MktRow { label: string; cells: string[]; sub?: boolean }
export interface MktTable { header: string; rows: MktRow[] }
export type MktSectionKey = 'organic' | 'seo' | 'paid';
export interface MktSection { key: MktSectionKey; title: string; tables: MktTable[] }
export interface MktDashboard {
  key: string;            // sheetId:tab
  sheetId: string;
  brand: string;          // "Baldwin"
  tab: string;            // "Patna"
  name: string;           // "Baldwin — Patna" (or just the brand when the sheet has one tab)
  title: string;          // "BALDWIN ACADEMY, PATNA"
  months: string[];       // FY columns, "2026-04" … "2027-03"
  sections: MktSection[];
  settings: [string, string][];
  benchmark: number | null; // engagement benchmark, %
  /** Parsed numbers per month for the summary cards: month → field → value. */
  metrics: Record<string, Record<string, number>>;
  seo: Record<string, { keywords: number; top10: number; avgRank: number | null; improved: number; dropped: number; lostTop10: number; dropList: string[] }>;
}

const str = (v: unknown) => String(v ?? '').trim();
const MONTHS: Record<string, string> = { jan: '01', feb: '02', mar: '03', apr: '04', may: '05', jun: '06', jul: '07', aug: '08', sep: '09', oct: '10', nov: '11', dec: '12' };
/** "Apr-26" → "2026-04" */
export function monthKey(v: string): string | null {
  const m = str(v).match(/^([A-Za-z]{3})[a-z]*[-\s'](\d{2})$/);
  return m && MONTHS[m[1].toLowerCase()] ? `20${m[2]}-${MONTHS[m[1].toLowerCase()]}` : null;
}

const DEFAULT_TITLES: Record<MktSectionKey, string> = {
  organic: '1 · ORGANIC — SOCIAL MEDIA (SMO)',
  seo: '2 · SEO',
  paid: '3 · PERFORMANCE — PAID CAMPAIGNS',
};
const sectionOf = (title: string): MktSectionKey | null => {
  if (/organic|smo|social/i.test(title) && !/seo/i.test(title)) return 'organic';
  if (/seo/i.test(title)) return 'seo';
  if (/performance|paid/i.test(title)) return 'paid';
  const n = title.match(/^(\d)/)?.[1];
  return n === '1' ? 'organic' : n === '2' ? 'seo' : n === '3' ? 'paid' : null;
};
const isHeader = (row: string[]) => row.slice(1).filter((c) => monthKey(str(c))).length >= 3;

/** One dashboard tab (+ the brand's SEO and Settings tabs) → the sheet's layout. */
export function buildLayout(dash: string[][], seoTab: string[][], settingsTab: string[][]) {
  const title = str(dash[0]?.[0]).replace(/\s*[—–-]\s*Monthly Performance Dashboard.*$/i, '').trim();
  const headerRow = dash.find(isHeader) ?? seoTab.find(isHeader) ?? [];
  const months = headerRow.slice(1).map((c) => monthKey(str(c))).filter((m): m is string => !!m);
  const width = months.length;
  const titles: Partial<Record<MktSectionKey, string>> = {};
  const tables: Record<MktSectionKey, MktTable[]> = { organic: [], seo: [], paid: [] };

  let pending: MktSectionKey | null = null;
  let current: MktTable | null = null;
  let lastSection: MktSectionKey | null = null;
  for (const row of dash.slice(1)) {
    const label = str(row[0]);
    const sec = label.match(/^\d\s*[·.)]\s*(.+)$/);
    if (sec) {
      const k = sectionOf(label);
      if (k) { pending = k; titles[k] = label.replace(/\s+/g, ' '); }
      current = null;
      continue;
    }
    if (isHeader(row)) {
      const header = label || 'Metric';
      const k: MktSectionKey = pending
        ?? (/^source/i.test(header) ? 'seo'
          : !lastSection ? 'organic'
          : lastSection === 'organic' && !tables.organic.length ? 'organic'
          : 'paid');
      pending = null;
      lastSection = k;
      current = { header, rows: [] };
      tables[k].push(current);
      continue;
    }
    if (!current || !label) continue;
    const cells = Array.from({ length: width }, (_, i) => str(row[i + 1]));
    current.rows.push({ label: label.replace(/^[—–-]\s*/, ''), cells, sub: /^[—–-]/.test(label) || undefined });
  }

  // SEO tab: keyword ranking table (+ backlinks), placed before the organic-traffic table.
  const hi = seoTab.findIndex((r) => /^keyword/i.test(str(r[0])) && isHeader(r));
  if (hi >= 0) {
    const cols = seoTab[hi].map((c, i) => (i ? monthKey(str(c)) : null));
    const idx = months.map((m) => cols.indexOf(m));
    const kw: MktTable = { header: 'Keyword ranking (Google position — lower is better)', rows: [] };
    const bl: MktTable = { header: 'Backlinks', rows: [] };
    for (const r of seoTab.slice(hi + 1)) {
      const label = str(r[0]);
      if (!label) continue;
      const cells = idx.map((i) => (i > 0 ? str(r[i]) : ''));
      if (/^backlinks/i.test(label)) bl.rows.push({ label: label.replace(/\s*\(.*\)\s*$/, ''), cells });
      else kw.rows.push({ label, cells });
    }
    const sTitle = seoTab.find((r) => /^\d\s*[·.)]\s*seo/i.test(str(r[0])));
    if (sTitle) titles.seo = str(sTitle[0]).replace(/\s+/g, ' ');
    tables.seo.unshift(...[kw, bl].filter((t) => t.rows.length));
  }

  const sections: MktSection[] = (['organic', 'seo', 'paid'] as MktSectionKey[])
    .filter((k) => tables[k].length)
    .map((k) => ({ key: k, title: titles[k] ?? DEFAULT_TITLES[k], tables: tables[k] }));

  const sh = settingsTab.findIndex((r) => /^setting$/i.test(str(r[0])));
  const settings: [string, string][] = sh >= 0
    ? settingsTab.slice(sh + 1).filter((r) => str(r[0])).map((r) => [str(r[0]), str(r[1])])
    : [];
  return { title, months, sections, settings };
}
