import { NextResponse } from 'next/server';
import { withUser, json, fail } from '@/server/route-helpers';
import { isAdmin } from '@/server/auth';
import { syncOpsProductivity } from '@/server/ops-productivity';
import { one } from '@/db/client';

/** Admin: run the productivity sync now (task estimates + time logs) and report what it stored. */
export async function GET() {
  const user = await withUser(); if (user instanceof NextResponse) return user;
  if (!isAdmin(user)) return fail('Admins only', 403);
  try {
    const r = await syncOpsProductivity();
    const t = await one<{ n: number; h: number }>(`SELECT COUNT(*)::int AS n, COALESCE(SUM(hours),0)::float AS h FROM ops_timelog`);
    const w = await one<{ n: number }>(`SELECT COUNT(*)::int AS n FROM ops_task_work`);
    return json({ ...r, timelogRows: t?.n, timelogHours: t?.h, taskRows: w?.n });
  } catch (e) {
    return fail(e instanceof Error ? `${e.message}\n${(e.stack ?? '').split('\n').slice(1, 4).join(' | ')}` : String(e), 500);
  }
}
