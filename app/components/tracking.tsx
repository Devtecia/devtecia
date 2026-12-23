'use client';

import { useEffect, useRef, useState } from 'react';
import { privacyUrl } from '../../lib/campaign';
import { CONSENT_OPEN_ATTR, CONSENT_OPEN_EVENT, CONSENT_OPEN_FULL, consentText, hasTracking, injectTracking, readConsent, shouldLoadTracking, trackingIds, writeConsent, type Consent, type TrackerWindow } from '../../lib/consent';
import type { Dictionary } from '../i18n';

// Meta Pixel, GA4 and Google Ads, switched on only by NEXT_PUBLIC_META_PIXEL_ID / NEXT_PUBLIC_GA_ID /
// NEXT_PUBLIC_GOOGLE_ADS_ID and loaded only after the
// visitor accepts. The server HTML never carries a tracking script or the banner: both appear after hydration, once the
// stored choice is known, so a returning visitor never sees the banner flash.
type Props = { copy: Dictionary['consent']; metaPixelId?: string; gaId?: string; googleAdsId?: string };

const storage = () => { try { return window.localStorage; } catch { return undefined; } };

export default function Tracking({
  copy: t, metaPixelId = process.env.NEXT_PUBLIC_META_PIXEL_ID, gaId = process.env.NEXT_PUBLIC_GA_ID, googleAdsId = process.env.NEXT_PUBLIC_GOOGLE_ADS_ID,
}: Props) {
  const ids = trackingIds(metaPixelId, gaId, googleAdsId);
  const [open, setOpen] = useState(false);
  // Presentation only: on phones the banner starts as a short bar (title, one line, both buttons) so it never hides the
  // hero buttons; "más" unfolds the whole text. Wider screens always show it whole and never see the toggle.
  const [expanded, setExpanded] = useState(false);
  const firstButton = useRef<HTMLButtonElement>(null);
  const returnFocus = useRef<HTMLElement | null>(null);
  const bannerRef = useRef<HTMLElement>(null);
  const enabled = hasTracking(ids);

  useEffect(() => {
    if (!enabled) return;
    const consent = readConsent(storage());
    if (shouldLoadTracking(consent, ids)) injectTracking(ids, window as TrackerWindow, document);
    else if (consent === null) setOpen(true);
    const reopen = () => {
      returnFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      setExpanded(false);
      setOpen(true);
      requestAnimationFrame(() => firstButton.current?.focus());
    };
    window.addEventListener(CONSENT_OPEN_EVENT, reopen);
    return () => window.removeEventListener(CONSENT_OPEN_EVENT, reopen);
    // ids come from build-time env vars and never change while the page is open.
  }, [enabled]);

  // While the banner is open, reserve its height at the bottom of the page so nothing it overlaps (the form's submit
  // button on phones) is out of reach: the page can scroll past it, and focus or anchor jumps stop above it.
  useEffect(() => {
    const banner = bannerRef.current;
    if (!open || !banner) return;
    const root = document.documentElement;
    // On phones the banner rests on top of the sticky CTA, which reserves its own room: count only the banner here.
    const reserve = () => {
      const sticky = parseFloat(root.style.getPropertyValue('--sticky-offset')) || 0;
      root.style.setProperty('--consent-offset', `${Math.ceil(window.innerHeight - banner.getBoundingClientRect().top - sticky) + 16}px`);
    };
    reserve();
    const observer = new ResizeObserver(reserve);
    observer.observe(banner);
    window.addEventListener('resize', reserve);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', reserve);
      root.style.removeProperty('--consent-offset');
    };
  }, [open]);

  // Other bottom-fixed UI (the mobile sticky CTA) reads this to know the banner is on screen, and whether it is unfolded.
  useEffect(() => {
    if (!open) return;
    const root = document.documentElement;
    root.setAttribute(CONSENT_OPEN_ATTR, expanded ? CONSENT_OPEN_FULL : '');
    return () => root.removeAttribute(CONSENT_OPEN_ATTR);
  }, [open, expanded]);

  if (!enabled || !open) return null;

  const privacy = privacyUrl(process.env.NEXT_PUBLIC_PRIVACY_URL);
  const choose = (consent: Consent) => {
    writeConsent(storage(), consent);
    // Rejecting after accepting only stops future loads; scripts already running stay until the next reload.
    if (shouldLoadTracking(consent, ids)) injectTracking(ids, window as TrackerWindow, document);
    setOpen(false);
    returnFocus.current?.focus();
    returnFocus.current = null;
  };

  return (
    <section ref={bannerRef} className="consent-banner" data-expanded={expanded} role="dialog" aria-labelledby="consent-title" aria-describedby="consent-text">
      <div className="consent-copy">
        <h2 id="consent-title" className="consent-title">{t.title}</h2>
        {/* The whole text is always in the page (and read by screen readers); phones only clip it to one line until asked. */}
        <p id="consent-text" className="consent-text">{consentText(t.text, ids, t.and)}{privacy && <> <a className="text-link" href={privacy}>{t.privacy}</a></>}</p>
        <button type="button" className="consent-more" aria-expanded={expanded} aria-controls="consent-text" onClick={() => setExpanded(!expanded)}>{expanded ? t.less : t.more}</button>
      </div>
      {/* Same weight on purpose: rejecting must be as easy as accepting. */}
      <div className="consent-actions">
        <button ref={firstButton} type="button" className="consent-button" onClick={() => choose('denied')}>{t.reject}</button>
        <button type="button" className="consent-button" onClick={() => choose('granted')}>{t.accept}</button>
      </div>
    </section>
  );
}

/** Footer control that shows the banner again so the visitor can change their choice. */
export function ConsentSettingsButton({ label }: { label: string }) {
  return <button type="button" className="footer-link-button" onClick={() => window.dispatchEvent(new Event(CONSENT_OPEN_EVENT))}>{label}</button>;
}
