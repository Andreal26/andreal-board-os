import { NextResponse } from 'next/server';
import { withUser, json, fail } from '@/server/route-helpers';
import { recordJob } from '@/server/scheduler';
import { syncMarketingSheets, marketingSheetIds } from '@/server/integrations/marketing-sheets';

/** Refresh button on the Marketing page: re-read every client dashboard sheet now. Any signed-in user may do it (read-only). */
export async function POST() {
  const user = await withUser(); if (user instanceof NextResponse) return user;
  try {
    const rows = await syncMarketingSheets();
    await recordJob('marketing_sheets', 'ok', `${rows} ok (manual refresh)`, false);
    return json({ ok: true, sheets: marketingSheetIds().length, rows });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    await recordJob('marketing_sheets', 'error', `${msg} (manual refresh)`, false);
    return fail(msg, 500);
  }
}
