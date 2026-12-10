import { NextResponse } from 'next/server';
import { withUser, json, fail } from '@/server/route-helpers';
import { isAdmin } from '@/server/auth';
import { zohoAccessToken, zohoConnection } from '@/server/integrations/zoho-oauth';

/** Admin-only, read-only: GET a Zoho CRM API path (e.g. /crm/v2/settings/modules) to check field names and data. */
export async function GET(req: Request) {
  const user = await withUser(); if (user instanceof NextResponse) return user;
  if (!isAdmin(user)) return fail('Admins only', 403);
  const path = new URL(req.url).searchParams.get('path') || '';
  if (!/^\/crm\/v\d+(\.\d+)?\//.test(path) || path.includes('..')) return fail('path must start with /crm/v2/…', 400);
  try {
    const [token, conn] = await Promise.all([zohoAccessToken('crm'), zohoConnection('crm')]);
    const res = await fetch(`${conn.apiUrl}${path}`, { headers: { Authorization: `Zoho-oauthtoken ${token}` } });
    const text = await res.text();
    let body: unknown = text;
    try { body = JSON.parse(text); } catch { /* not JSON */ }
    return json({ status: res.status, body });
  } catch (e) {
    return fail(e instanceof Error ? e.message : String(e), 502);
  }
}
