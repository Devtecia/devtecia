'use client';

import { useEffect, useRef, useState } from 'react';
import { CONSENT_OPEN_ATTR, CONSENT_OPEN_FULL } from '../../lib/consent';
import WhatsAppLink from './whatsapp-link';
import { showStickyCta, STICKY_CTA_CLOSING, STICKY_CTA_HERO, STICKY_CTA_TARGET, STICKY_OFFSET_VAR, type StickyCtaState } from '../../lib/sticky-cta';

// The server HTML ships the bar hidden, so nothing flashes before hydration; without IntersectionObserver it stays
// hidden. CSS only lets it appear at phone widths, and while it is on screen it reserves its own height at the bottom
// of the page (through --sticky-offset) so the last content and the form's submit are never covered.
// With a WhatsApp number configured the bar also carries a compact WhatsApp button next to the main one.
export default function StickyCta({ label, whatsapp }: { label: string; whatsapp?: { href: string; label: string; newTab: string } }) {
  const [visible, setVisible] = useState(false);
  const barRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const hero = document.querySelector(STICKY_CTA_HERO);
    const form = document.querySelector(STICKY_CTA_TARGET);
    if (!('IntersectionObserver' in window) || !hero || !form) return;
    const root = document.documentElement;
    const closing = document.querySelector(STICKY_CTA_CLOSING);
    const expanded = () => root.getAttribute(CONSENT_OPEN_ATTR) === CONSENT_OPEN_FULL;
    const state: StickyCtaState = { heroInView: true, formInView: false, closingInView: false, consentExpanded: expanded() };
    const update = () => setVisible(showStickyCta(state));
    const watch = (target: Element, key: 'heroInView' | 'formInView' | 'closingInView') => {
      const observer = new IntersectionObserver(([entry]) => { state[key] = entry.isIntersecting; update(); });
      observer.observe(target);
      return observer;
    };
    const observers = [watch(hero, 'heroInView'), watch(form, 'formInView')];
    if (closing) observers.push(watch(closing, 'closingInView'));
    const consent = new MutationObserver(() => { state.consentExpanded = expanded(); update(); });
    consent.observe(root, { attributes: true, attributeFilter: [CONSENT_OPEN_ATTR] });
    return () => {
      observers.forEach(observer => observer.disconnect());
      consent.disconnect();
    };
  }, []);

  // offsetHeight is 0 when CSS keeps the bar off (wider screens), so only phones get the extra room.
  useEffect(() => {
    const bar = barRef.current;
    if (!visible || !bar) return;
    const root = document.documentElement;
    const reserve = () => {
      if (bar.offsetHeight) root.style.setProperty(STICKY_OFFSET_VAR, `${bar.offsetHeight}px`);
      else root.style.removeProperty(STICKY_OFFSET_VAR);
    };
    reserve();
    const observer = new ResizeObserver(reserve);
    observer.observe(bar);
    return () => {
      observer.disconnect();
      root.style.removeProperty(STICKY_OFFSET_VAR);
    };
  }, [visible]);

  return (
    <div className="sticky-cta" hidden={!visible} ref={barRef}>
      <a className="button" href={STICKY_CTA_TARGET}>{label} <span aria-hidden="true">↗</span></a>
      {whatsapp && <WhatsAppLink {...whatsapp} variant="icon" />}
    </div>
  );
}
