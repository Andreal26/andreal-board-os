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
    return new NextResponse(f.body, {
      headers: { 'Content-Type': f.type, 'Cache-Control': 'private, no-store', 'Content-Security-Policy': "frame-ancestors 'self' https://huggingface.co", 'X-Content-Type-Options': 'nosniff' },
    });
  } catch (e) {
    return page(`Could not load the Team MIS: ${e instanceof Error ? e.message : String(e)}`, 502);
  }
}
