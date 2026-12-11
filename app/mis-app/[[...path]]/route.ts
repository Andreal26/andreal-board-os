import { NextResponse } from 'next/server';
import { currentUser, canViewDept } from '@/server/auth';
import { misFile, misConfigured } from '@/server/team-mis';

const page = (msg: string, status: number) =>
  new NextResponse(`<!doctype html><meta charset="utf-8"><body style="font-family:system-ui;background:#0f1216;color:#cfd5dc;padding:32px">${msg}</body>`, { status, headers: { 'Content-Type': 'text/html; charset=utf-8' } });

/** The Team MIS app's files, for signed-in users who can see HR. */
export async function GET(_req: Request, { params }: { params: Promise<{ path?: string[] }> }) {
  const user = await currentUser();
  if (!user) return page('Please sign in to Board OS.', 401);
  if (!canViewDept(user, 'hr')) return page('You don&#39;t have access to the Team MIS.', 403);
  if (!misConfigured()) return page('Team MIS is not connected yet: add the <b>HF_TOKEN</b> secret (a read-only Hugging Face token for the Team MIS Space) in the Board OS Space settings.', 503);
  const { path = [] } = await params;
  const file = path.length ? path.join('/') : 'index.html';
  if (!/^[A-Za-z0-9._-]+(\/[A-Za-z0-9._-]+)*$/.test(file) || file.includes('..') || /^\.|\/\./.test(file)) return page('Not found', 404);
  try {
    const f = await misFile(file);
    if (!f) return page('Not found', 404);
    let body: ArrayBuffer | string = f.body;
    if (file === 'index.html') {
      // Google's Apps Script link can take longer than the MIS's 15 s on its first call of the day:
      // allow 45 s, and retry once by itself if the first try still fails.
      body = new TextDecoder().decode(f.body)
        .replace('fin(false),15000)', 'fin(false),45000)')
        .replace('</body>', `<script>(function(){var tries=0;var t=setInterval(function(){var el=document.body.innerText||'';if(/gateway not reachable/i.test(el)&&tries<1&&typeof liveFetch==='function'){tries++;liveFetch();}if(tries>=1||/Live ·/.test(el))clearInterval(t);},3000);})();</script></body>`);
    }
    return new NextResponse(body, {
      headers: { 'Content-Type': f.type, 'Cache-Control': 'private, no-store', 'Content-Security-Policy': "frame-ancestors 'self' https://huggingface.co", 'X-Content-Type-Options': 'nosniff' },
    });
  } catch (e) {
    return page(`Could not load the Team MIS: ${e instanceof Error ? e.message : String(e)}`, 502);
  }
}
