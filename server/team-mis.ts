/**
 * Team MIS: the private Hugging Face Space andreal26/andreal-team-mis is a static page (index.html) that reads the
 * team MIS Google Sheets live through its own Apps Script link. Board OS serves that page from the Space's files,
 * behind the Board OS login, so it shows here live and follows any change to the MIS app.
 * Needs a read-only Hugging Face token for that Space as the HF_TOKEN secret.
 */
const CACHE_MS = 60_000;
const cache = new Map<string, { at: number; body: ArrayBuffer; type: string }>();

export const misSpace = () => process.env.MIS_SPACE || 'andreal26/andreal-team-mis';
export const misConfigured = () => !!process.env.HF_TOKEN;

const TYPES: Record<string, string> = {
  html: 'text/html; charset=utf-8', css: 'text/css; charset=utf-8', js: 'text/javascript; charset=utf-8', json: 'application/json',
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', svg: 'image/svg+xml', ico: 'image/x-icon', webp: 'image/webp', woff2: 'font/woff2',
};

/** A file of the MIS Space by its path ("index.html", "style.css"); null when it doesn't exist. */
export async function misFile(path: string): Promise<{ body: ArrayBuffer; type: string } | null> {
  const hit = cache.get(path);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit;
  const res = await fetch(`https://huggingface.co/spaces/${misSpace()}/resolve/main/${path}`, {
    headers: { Authorization: `Bearer ${process.env.HF_TOKEN}` },
    cache: 'no-store',
  });
  if (res.status === 404) return null;
  if (res.status === 401 || res.status === 403) throw new Error('The HF_TOKEN secret cannot read the Team MIS Space (check the token has read access to it)');
  if (!res.ok) throw new Error(`Hugging Face answered ${res.status}`);
  const ext = (path.split('.').pop() || '').toLowerCase();
  const item = { at: Date.now(), body: await res.arrayBuffer(), type: TYPES[ext] || res.headers.get('content-type') || 'application/octet-stream' };
  cache.set(path, item);
  return item;
}
