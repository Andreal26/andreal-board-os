import { NextResponse } from 'next/server';
import { withUser, json, fail } from '@/server/route-helpers';
import { canManageTargets } from '@/server/auth';
import { audit } from '@/db/client';
import { getSalesTargets, saveSalesTargets, type SalesTargets } from '@/server/sales-snapshot';

const num = (v: unknown) => (v === '' || v === null || v === undefined ? null : Number.isFinite(Number(v)) && Number(v) >= 0 ? Number(v) : null);

/** Sales snapshot targets: effort per person per day, RFQs / closures per company per month, weighted pipeline per company. */
export async function PUT(req: Request) {
  const user = await withUser(); if (user instanceof NextResponse) return user;
  if (!canManageTargets(user)) return fail('Only admin / CEO can set targets', 403);
  const b = (await req.json().catch(() => null)) as Partial<SalesTargets> | null;
  if (!b) return fail('Bad request');
  const cur = await getSalesTargets();
  const effort: SalesTargets['effort'] = {};
  for (const [person, t] of Object.entries(b.effort ?? {})) {
    const name = String(person).trim().slice(0, 80);
    const calls = num(t?.calls), meetings = num(t?.meetings);
    if (name && (calls || meetings)) effort[name] = { ...(calls ? { calls } : {}), ...(meetings ? { meetings } : {}) };
  }
  const per = (o: Record<string, unknown> | undefined, fallback: Record<string, number | null>) =>
    Object.fromEntries(['Andreal', 'Anderson'].map((c) => [c, o && c in o ? num(o[c]) : fallback[c] ?? null]));
  const next: SalesTargets = {
    effort,
    rfqPerMonth: per(b.rfqPerMonth, cur.rfqPerMonth),
    wonPerMonth: per(b.wonPerMonth, cur.wonPerMonth),
    pipeline: per(b.pipeline, cur.pipeline),
  };
  await saveSalesTargets(next);
  await audit(user.id, 'sales_targets', 'sales', null, next);
  return json({ ok: true, targets: next });
}
