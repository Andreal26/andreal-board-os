import { NextResponse } from 'next/server';
import { withUser, json, fail } from '@/server/route-helpers';
import { isAdmin } from '@/server/auth';
import { refreshMisScores } from '@/server/mis-score';

/** Admin: recompute the MIS scores now and show them. */
export async function GET() {
  const user = await withUser(); if (user instanceof NextResponse) return user;
  if (!isAdmin(user)) return fail('Admins only', 403);
  try { return json(await refreshMisScores()); } catch (e) { return fail(e instanceof Error ? e.message : String(e), 502); }
}
