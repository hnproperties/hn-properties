'use client';

import { useCallback, useEffect, useState } from 'react';
import { currentPushState, enablePush, type VisitorCategory } from '@/lib/push-client';

/**
 * The "turn on notifications" popup, shown to anyone who opens the marketplace —
 * signed in or not — shortly after the first open, as a centred card over a dimmed
 * page so it cannot be missed. Tapping the button triggers the phone's own
 * "Allow notifications?" question; Android never lets an app skip that tap.
 *
 * - Already on, or the browser cannot do Web Push: never shown.
 * - "Not now" / ✕: hidden, and asked again after SNOOZE_DAYS (not forever).
 * - Blocked earlier (denied): inside the installed app only, a short card explains
 *   where to switch it back on, since the page itself cannot re-open the question.
 */

const SNOOZE_KEY = 'hn-visitor-push-snoozed-at';
const SNOOZE_DAYS = 3;
const SHOW_DELAY_MS = 1200;

function snoozed(): boolean {
  try {
    const at = Number(window.localStorage.getItem(SNOOZE_KEY) || 0);
    return at > 0 && Date.now() - at < SNOOZE_DAYS * 24 * 60 * 60 * 1000;
  } catch {
    return false;
  }
}

function inInstalledApp(): boolean {
  return window.matchMedia('(display-mode: standalone)').matches;
}

type Mode = 'ask' | 'blocked';

export default function VisitorNotificationsPrompt() {
  const [mode, setMode] = useState<Mode | null>(null);
  const [listings, setListings] = useState(true);
  const [hotDeals, setHotDeals] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (snoozed()) return;

    let alive = true;
    const timer = window.setTimeout(() => {
      currentPushState().then((state) => {
        if (!alive) return;
        if (state === 'off') setMode('ask');
        else if (state === 'denied' && inInstalledApp()) setMode('blocked');
      });
    }, SHOW_DELAY_MS);

    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
  }, []);

  const dismiss = useCallback(() => {
    setMode(null);
    try {
      window.localStorage.setItem(SNOOZE_KEY, String(Date.now()));
    } catch {
      /* storage disabled — it simply hides for this visit */
    }
  }, []);

  const enable = useCallback(async () => {
    const categories: VisitorCategory[] = [
      ...(listings ? (['LISTINGS'] as const) : []),
      ...(hotDeals ? (['HOT_DEALS'] as const) : []),
    ];
    if (!categories.length) {
      setError('Pick at least one to turn on.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const state = await enablePush('VISITOR', categories);
      if (state === 'on') {
        setDone(true);
        window.setTimeout(() => setMode(null), 1800);
      } else if (state === 'denied') {
        setMode('blocked');
      } else {
        setError('Could not turn this on. Please try again.');
      }
    } catch {
      setError('Could not turn this on. Please try again.');
    } finally {
      setBusy(false);
    }
  }, [listings, hotDeals]);

  if (!mode) return null;

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/40 px-5 backdrop-blur-sm" role="dialog" aria-modal="true" aria-label="Turn on notifications">
      <div className="w-full max-w-sm rounded-3xl border border-white/80 bg-white/90 p-5 shadow-[0_24px_60px_-12px_rgba(16,35,60,0.5),inset_0_1px_0_rgba(255,255,255,0.9)] backdrop-blur-xl backdrop-saturate-150">
        {done ? (
          <p className="py-4 text-center font-medium text-[var(--navy)]">🔔 You're all set — you'll get alerts on this phone.</p>
        ) : mode === 'blocked' ? (
          <>
            <div className="flex items-center gap-3">
              <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-[var(--brand-soft)] text-2xl">🔕</span>
              <p className="text-lg font-semibold text-[var(--navy)]">Notifications are turned off</p>
            </div>
            <p className="mt-3 text-sm text-[var(--muted)]">To get alerts for new listings and Hot Deals, open your phone's:</p>
            <p className="mt-2 rounded-xl bg-black/5 px-3 py-2 text-sm font-medium text-[var(--navy)]">Settings → Apps → HN Properties → Notifications → Allow</p>
            <button type="button" onClick={dismiss} className="btn btn-primary mt-4 w-full py-2.5 text-sm">OK, got it</button>
          </>
        ) : (
          <>
            <div className="flex items-center gap-3">
              <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-[var(--brand-soft)] text-2xl">🔔</span>
              <div className="min-w-0 flex-1">
                <p className="text-lg font-semibold text-[var(--navy)]">Never miss a property</p>
                <p className="text-sm text-[var(--muted)]">Get an alert on this phone the moment something new is listed.</p>
              </div>
              <button type="button" onClick={dismiss} aria-label="Close" className="shrink-0 self-start rounded-lg px-2 py-1 text-[var(--muted)] hover:bg-black/5">✕</button>
            </div>

            <div className="mt-4 flex flex-wrap gap-x-5 gap-y-2 text-sm text-[var(--navy)]">
              <label className="flex items-center gap-2">
                <input type="checkbox" checked={listings} onChange={(e) => setListings(e.target.checked)} />
                New listings
              </label>
              <label className="flex items-center gap-2">
                <input type="checkbox" checked={hotDeals} onChange={(e) => setHotDeals(e.target.checked)} />
                Hot Deals
              </label>
            </div>

            {error && <p className="mt-2 text-sm text-[var(--danger)]">{error}</p>}

            <div className="mt-4 flex gap-2">
              <button type="button" onClick={enable} disabled={busy} className="btn btn-primary flex-1 py-2.5 text-sm disabled:opacity-50">
                {busy ? 'Working…' : 'Allow notifications'}
              </button>
              <button type="button" onClick={dismiss} className="btn btn-ghost py-2.5 text-sm">Not now</button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
