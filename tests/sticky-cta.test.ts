import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import HomePage from '../app/components/home-page';
import StickyCta from '../app/components/sticky-cta';
import { getDictionary } from '../app/i18n';
import { readFileSync } from 'node:fs';
import { CONSENT_OPEN_ATTR, CONSENT_OPEN_FULL } from '../lib/consent';
import { showStickyCta, STICKY_CTA_CLOSING, STICKY_CTA_TARGET } from '../lib/sticky-cta';

const bar = (html: string) => html.match(/<div class="sticky-cta"[\s\S]*?<\/div>/)?.[0] ?? '';

test('the bar shows only when the hero cta, the form and the closing button are out of view and the consent text is folded', () => {
  assert.equal(showStickyCta({ heroInView: false, formInView: false, closingInView: false, consentExpanded: false }), true);
  for (const heroInView of [true, false]) for (const formInView of [true, false]) for (const closingInView of [true, false]) for (const consentExpanded of [true, false]) {
    if (!heroInView && !formInView && !closingInView && !consentExpanded) continue;
    const state = { heroInView, formInView, closingInView, consentExpanded };
    assert.equal(showStickyCta(state), false, JSON.stringify(state));
  }
});

test('the closing button the bar steps aside for is on the home page, with the same wording', () => {
  assert.equal(STICKY_CTA_CLOSING, '.closing-section .button');
  for (const locale of ['es', 'en'] as const) {
    const html = renderToStaticMarkup(createElement(HomePage, { locale }));
    const closing = html.match(/<section class="closing-section"[\s\S]*?<\/section>/)?.[0] ?? '';
    assert.ok(closing.includes(`<a class="button button-light" href="#hablemos">${getDictionary(locale).hero.cta}`), locale);
  }
});

test('server html renders the bar hidden, as a real link to the form', () => {
  assert.equal(STICKY_CTA_TARGET, '#hablemos');
  const html = renderToStaticMarkup(createElement(StickyCta, { label: 'Pide tu diagnóstico sin costo' }));
  assert.match(html, /^<div class="sticky-cta" hidden="">/);
  assert.match(html, /<a class="button" href="#hablemos">Pide tu diagnóstico sin costo/);
  assert.doesNotMatch(html, /wa\.me|whatsapp/i);
});

test('both home pages carry the bar with the localized hero wording, once', () => {
  for (const locale of ['es', 'en'] as const) {
    const html = renderToStaticMarkup(createElement(HomePage, { locale }));
    assert.equal((html.match(/class="sticky-cta"/g) || []).length, 1, locale);
    const markup = bar(html);
    assert.match(markup, /hidden=""/);
    assert.ok(markup.includes(`href="#hablemos">${getDictionary(locale).hero.cta}`), `${locale}: ${markup}`);
  }
  assert.match(bar(renderToStaticMarkup(createElement(HomePage, { locale: 'en' }))), /Get your free assessment/);
});

test('the bar carries a compact whatsapp button only when a plausible number is configured', () => {
  const previous = process.env.NEXT_PUBLIC_WHATSAPP_NUMBER;
  const render = () => bar(renderToStaticMarkup(createElement(HomePage, { locale: 'es' })));
  try {
    for (const missing of [undefined, '', 'not a number']) {
      if (missing === undefined) delete process.env.NEXT_PUBLIC_WHATSAPP_NUMBER; else process.env.NEXT_PUBLIC_WHATSAPP_NUMBER = missing;
      assert.doesNotMatch(render(), /wa\.me|whatsapp/i, String(missing));
      assert.equal((render().match(/<a /g) || []).length, 1);
    }
    process.env.NEXT_PUBLIC_WHATSAPP_NUMBER = '+57 300 123 4567';
    const markup = render();
    assert.equal((markup.match(/<a /g) || []).length, 2);
    assert.match(markup, /<a class="button button-outline whatsapp-button whatsapp-button-icon" href="https:\/\/wa\.me\/573001234567\?text=[^"]+" target="_blank" rel="noopener noreferrer">/);
    // Icon only on screen, but named for screen readers.
    assert.match(markup, /<svg[^>]*aria-hidden="true"[\s\S]*<span class="sr-only">Escríbenos por WhatsApp<\/span><span class="sr-only"> \(abre en una pestaña nueva\)<\/span><\/a>/);
    assert.ok(markup.indexOf('href="#hablemos"') < markup.indexOf('wa.me'), 'the main button comes first');
  } finally {
    if (previous === undefined) delete process.env.NEXT_PUBLIC_WHATSAPP_NUMBER; else process.env.NEXT_PUBLIC_WHATSAPP_NUMBER = previous;
  }
});

test('the consent banner signals that it is open, and whether its text is unfolded, through one shared attribute', () => {
  assert.equal(CONSENT_OPEN_ATTR, 'data-consent-open');
  assert.equal(CONSENT_OPEN_FULL, 'full');
  const bar = readFileSync(new URL('../app/components/sticky-cta.tsx', import.meta.url), 'utf8');
  assert.match(bar, /getAttribute\(CONSENT_OPEN_ATTR\) === CONSENT_OPEN_FULL/);
});
