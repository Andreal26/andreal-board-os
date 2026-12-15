'use client';
import { useEffect } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';

const KEY = 'boardos-pages';
const pages = () => { try { return Number(sessionStorage.getItem(KEY) ?? '0'); } catch { return 0; } };

/**
 * "← Back" on every page except the executive summary. Goes to the previous Board OS page in this tab;
 * when this is the first Board OS page opened in the tab (nothing to go back to), it goes up one level instead.
 */
export default function BackButton() {
  const router = useRouter();
  const path = usePathname();
  const params = useSearchParams();
  // Count Board OS pages opened in this tab, so Back never leaves Board OS.
  useEffect(() => { try { sessionStorage.setItem(KEY, String(pages() + 1)); } catch { /* storage off: Back goes up a level */ } }, [path, params]);
  if (path === '/') return null;
  const up = path.startsWith('/d/') && params.toString() ? path : path.startsWith('/d/') ? '/departments' : '/';
  const back = () => {
    if (pages() > 1) {
      try { sessionStorage.setItem(KEY, String(pages() - 2)); } catch { /* ignore */ }
      router.back();
    } else router.push(up);
  };
  return (
    <button
      type="button"
      onClick={back}
      className="no-print mb-3 inline-flex items-center gap-1.5 rounded-md border border-ink-700 bg-ink-900 px-3 py-1.5 text-xs font-medium text-gray-200 hover:border-teal-400 hover:text-teal-300"
    >
      <span aria-hidden>←</span> Back
    </button>
  );
}
