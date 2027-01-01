'use client';

import { useEffect, useState } from 'react';

const PACKAGE = 'in.co.hnproperties.app';

/**
 * "Open in the app", for someone on an Android phone who tapped a property link and
 * landed here. Android opens such links in the app by itself once it has checked the
 * two belong together, but not on every phone. This always works: it names the app,
 * and goes to the Play Store when the app is not installed.
 */
export default function OpenInApp({ path }: { path: string }) {
  const [show, setShow] = useState(false);
  useEffect(() => {
    // Not inside another app's own small browser window, where such a link does nothing.
    setShow(/Android/i.test(navigator.userAgent) && !/; wv\)/.test(navigator.userAgent) && !window.matchMedia('(display-mode: standalone)').matches);
  }, []);
  if (!show) return null;
  const store = encodeURIComponent(`https://play.google.com/store/apps/details?id=${PACKAGE}`);
  return (
    <a
      href={`intent://www.hnproperties.co.in${path}#Intent;scheme=https;package=${PACKAGE};S.browser_fallback_url=${store};end`}
      className="plate mb-5 flex items-center justify-between gap-3 px-4 py-3 lg:hidden"
    >
      <span className="min-w-0">
        <span className="block font-semibold text-[var(--navy)]">See it in the HN Properties app</span>
        <span className="block text-sm text-[var(--muted)]">Larger photos, and quicker to call us</span>
      </span>
      <span className="btn btn-primary shrink-0 py-2 text-sm">Open app</span>
    </a>
  );
}
