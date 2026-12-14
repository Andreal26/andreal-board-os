/**
 * MIS Score for the HR card: runs the Team MIS page's own scoring code (recompute) on each team's live Google feed,
 * so the numbers are exactly what the MIS shows. Saved daily with the HR sync.
 */
import vm from 'node:vm';
import { query, one } from '@/db/client';
import { misFile, misConfigured } from '@/server/team-mis';

export interface MisTeam { key: string; label: string; month: string | null; score: number | null; scored: number; people: { name: string; score: number | null }[] }
export interface MisScores { asOf: string; month: string | null; score: number | null; scored: number; teams: MisTeam[]; errors: string[] }

/** A do-nothing stand-in for the page's DOM, so its script can load outside a browser. */
function stub(): any {
  const f = function () {};
  return new Proxy(f, {
    get: (_t, p) => (p === Symbol.iterator ? function* () {} : p === Symbol.toPrimitive ? () => '' : p === 'length' ? 0 : p === 'then' ? undefined : stub()),
    apply: () => stub(), construct: () => stub(), set: () => true,
  });
}

const avg = (xs: number[]) => (xs.length ? Math.round((xs.reduce((a, b) => a + b, 0) / xs.length) * 10) / 10 : null);

export async function computeMisScores(): Promise<MisScores> {
  if (!misConfigured()) throw new Error('Team MIS not connected (HF_TOKEN)');
  const file = await misFile('index.html');
  if (!file) throw new Error('Team MIS page not found');
  const html = new TextDecoder().decode(file.body);
  const gateway = html.match(/GATEWAY\s*=\s*[^;]*?["'](https:\/\/script\.google\.com\/[^"']+)["']/)?.[1];
  if (!gateway) throw new Error('No gateway link in the Team MIS page');
  const scripts = [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)].map((m) => m[1]).sort((a, b) => b.length - a.length);
  const ctx = vm.createContext({
    document: stub(), window: stub(), navigator: stub(), location: { search: '', hash: '', href: '', pathname: '/' },
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} }, sessionStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    setTimeout: () => 0, clearTimeout() {}, setInterval: () => 0, clearInterval() {}, requestAnimationFrame: () => 0,
    fetch: () => new Promise(() => {}), console: { log() {}, warn() {}, error() {} }, alert() {},
  });
  try { vm.runInContext(scripts[0], ctx, { timeout: 5000 }); } catch { /* the page's DOM code fails here; its data and functions are defined first */ }
  let api: { TEAMS: Record<string, any>; recompute: (tabs: unknown, team: string) => void };
  try { api = vm.runInContext('({ TEAMS, recompute })', ctx) as typeof api; } catch { throw new Error('Could not read the Team MIS scoring code'); }

  const errors: string[] = [];
  const teams: MisTeam[] = [];
  for (const key of Object.keys(api.TEAMS)) {
    try {
      const url = `${gateway}${gateway.includes('?') ? '&' : '?'}sheet=${encodeURIComponent(key)}&callback=cb&t=${Date.now()}`;
      const res = await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(60_000) });
      const text = await res.text();
      const json = text.slice(text.indexOf('(') + 1, text.lastIndexOf(')'));
      const d = JSON.parse(json);
      if (d?.ok && d.tabs) api.recompute(d.tabs, key); else errors.push(`${key}: feed not ok`);
    } catch (e) { errors.push(`${key}: ${e instanceof Error ? e.message : String(e)}`.slice(0, 120)); }
    const t = api.TEAMS[key];
    const months: string[] = t?.months ?? [];
    const people: any[] = t?.people ?? [];
    const month = [...months].reverse().find((m) => people.some((p) => typeof p.scores?.[m] === 'number')) ?? null;
    const ps = people.map((p) => ({ name: String(p.name), score: month && typeof p.scores?.[month] === 'number' ? p.scores[month] : null }));
    const scored = ps.filter((p) => p.score !== null).map((p) => p.score as number);
    teams.push({ key, label: String(t?.label ?? key), month, score: avg(scored), scored: scored.length, people: ps });
  }
  // Overall: every scored person in the latest month any team has.
  const latest = teams.map((t) => t.month).filter(Boolean).sort((a, b) => Date.parse(`1 ${a}`) - Date.parse(`1 ${b}`)).pop() ?? null;
  const all = teams.filter((t) => t.month === latest).flatMap((t) => t.people.filter((p) => p.score !== null).map((p) => p.score as number));
  return { asOf: new Date().toISOString(), month: latest, score: avg(all), scored: all.length, teams, errors };
}

export async function refreshMisScores() {
  const s = await computeMisScores();
  await query(`INSERT INTO app_settings (key, value) VALUES ('mis_scores', $1) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`, [JSON.stringify(s)]);
  return s;
}
export async function getMisScores(): Promise<MisScores | null> {
  const r = await one<{ value: string }>(`SELECT value FROM app_settings WHERE key = 'mis_scores'`);
  try { return r ? (JSON.parse(r.value) as MisScores) : null; } catch { return null; }
}
