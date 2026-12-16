import { NextResponse } from 'next/server';
import { withUser, json, fail } from '@/server/route-helpers';
import { canManageTargets } from '@/server/auth';
import { audit } from '@/db/client';
import { getSalesTargets, saveSalesTargets, TARGET_FIELDS, type SalesTargets, type EffortTarget } from '@/server/sales-snapshot';

const num = (v: unknown) => (v === '' || v === null || v === undefined ? null : Number.isFinite(Number(v)) && Number(v) >= 0 ? Number(v) : null);

/** Sales snapshot targets: calls / meetings per person (daily, monthly, annual), RFQs / closures per company per month, weighted pipeline per company. */
export async function PUT(req: Request) {
  const user = await withUser(); if (user instanceof NextResponse) return user;
  if (!canManageTargets(user)) return fail('Only admin / CEO can set targets', 403);
  const b = (await req.json().catch(() => null)) as Partial<SalesTargets> | null;
  if (!b) return fail('Bad request');
  const cur = await getSalesTargets();
  const effort: SalesTargets['effort'] = {};
  for (const [person, t] of Object.entries(b.effort ?? {})) {
    const name = String(person).trim().slice(0, 80);
    if (!name || name.startsWith('Earlier callers')) continue;
    const out: EffortTarget = {};
    for (const f of TARGET_FIELDS) { const v = num((t as Record<string, unknown> | undefined)?.[f]); if (v) out[f] = v; }
    if (Object.keys(out).length) effort[name] = out;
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
