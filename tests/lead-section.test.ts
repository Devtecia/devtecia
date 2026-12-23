import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import HomePage from '../app/components/home-page';
import LeadSection from '../app/components/lead-section';
import en from '../app/i18n/en';
import es from '../app/i18n/es';
import { angleInterest, ANGLES } from '../lib/campaign';
import { responseTime, strings, text } from './response-time';

const lead = (locale: 'es' | 'en') => renderToStaticMarkup(createElement(LeadSection, { locale }));
const home = (locale: 'es' | 'en') => renderToStaticMarkup(createElement(HomePage, { locale }));

test('the form sits in the page right after the three starting points and before the cases and the services', () => {
  for (const locale of ['es', 'en'] as const) {
    const html = home(locale);
    const at = (needle: string) => html.indexOf(needle);
    assert.ok(at('aria-labelledby="benefits-title"') > -1 && at('id="hablemos"') > -1 && at('id="servicios"') > -1);
    assert.ok(at('aria-labelledby="benefits-title"') < at('id="hablemos"'), `${locale}: form after benefits`);
    assert.ok(at('id="hablemos"') < at('id="casos"'), `${locale}: form before cases`);
    assert.ok(at('id="hablemos"') < at('id="servicios"'), `${locale}: form before services`);
    assert.equal((html.match(/id="hablemos"/g) || []).length, 1);
  }
});

test('home order: hero, starting points, form, cases, services, products, process, questions, closing', () => {
  const marks = ['id="hero-title"', 'id="benefits-title"', 'id="hablemos"', 'id="casos"', 'id="servicios"', 'id="productos"', 'id="proceso"', 'id="faq-title"', 'id="closing-title"'];
  for (const locale of ['es', 'en'] as const) {
    const html = home(locale);
    const positions = marks.map(mark => html.indexOf(mark));
    assert.ok(positions.every(position => position > -1), `${locale}: ${positions}`);
    assert.deepEqual(positions, [...positions].sort((a, b) => a - b), locale);
    // The header menu and the footer list the sections in the order they are on the page.
    const anchors = (block: string) => [...block.matchAll(/href="(#(?:casos|servicios|productos|proceso))"/g)].map(match => match[1]);
    assert.deepEqual(anchors(html.match(/<div class="site-menu[\s\S]*?<\/div>/)?.[0] ?? ''), ['#casos', '#servicios', '#productos', '#proceso'], locale);
    assert.deepEqual(anchors(html.match(/<footer[\s\S]*<\/footer>/)?.[0] ?? ''), ['#casos', '#servicios', '#productos'], locale);
  }
});

test('every contact button on the home page jumps to that form', () => {
  for (const locale of ['es', 'en'] as const) {
    const html = home(locale);
    assert.ok((html.match(/href="#hablemos"/g) || []).length >= 5, 'header, hero, ai example, faq, closing');
    assert.doesNotMatch(html.replace(/<footer[\s\S]*<\/footer>/, ''), /href="\/(en\/)?hablemos"/);
  }
});

test('the form asks for little: name and email are the only required fields', () => {
  const html = lead('es');
  const required = (html.match(/<(?:input|textarea)[^>]*\srequired[^>]*>/g) || []).map(tag => tag.match(/name="(\w+)"/)?.[1]);
  assert.deepEqual(required.sort(), ['email', 'name']);
  assert.match(html, /<textarea[^>]*id="message"/);
  assert.doesNotMatch(html.match(/<textarea[^>]*>/)?.[0] ?? '', /required|minLength/);
  assert.match(html, /<input[^>]*id="phone"[^>]*type="tel"|<input[^>]*type="tel"[^>]*id="phone"/);
  assert.match(html, /WhatsApp o teléfono <span>\(opcional\)<\/span>/);
  assert.equal((html.match(/<input[^>]*type="radio"/g) || []).length, 4);
  assert.match(html, />Pedir mi diagnóstico<\/button>/);
});

test('the form is short: name, WhatsApp or phone, email and a three line message, with no company field', () => {
  for (const locale of ['es', 'en'] as const) {
    const html = lead(locale);
    const typed = [...html.matchAll(/<(?:input|textarea)[^>]*\sid="(\w+)"/g)].map(match => match[1]);
    assert.deepEqual(typed, ['name', 'phone', 'email', 'message', 'website'], locale);
    assert.doesNotMatch(html, /name="company"|Empresa|>Company/);
    assert.match(html.match(/<textarea[^>]*>/)?.[0] ?? '', /rows="3"/);
    // The trap stays, out of sight and out of the tab order.
    const trap = html.match(/<div class="contact-trap" aria-hidden="true">[\s\S]*?<\/div>/)?.[0] ?? '';
    assert.match(trap, /<input[^>]*id="website"/);
    assert.match(trap, /name="website"/);
    assert.match(trap, /tabindex="-1"/i);
  }
  assert.equal('company' in es.form, false);
  assert.equal('company' in en.form, false);
});

test('each angle lands on the interest that repeats its headline, without changing the stored values', () => {
  // Values are what the server whitelists and the reports group by; only the wording moved.
  assert.deepEqual(es.form.interests.map(([value]) => value), ['operations', 'automation', 'integrations', 'other']);
  assert.deepEqual(en.form.interests.map(([value]) => value), ['operations', 'automation', 'integrations', 'other']);
  const label = (dictionary: typeof es, angle: string) => dictionary.form.interests.find(([value]) => value === angleInterest(angle))?.[1];
  assert.deepEqual(ANGLES.map(angle => label(es, angle)), ['Salir de Excel', 'Automatizar tareas repetidas', 'Un software a mi medida u otra cosa']);
  assert.deepEqual(ANGLES.map(angle => label(en, angle)), ['Get out of Excel', 'Automate repeated tasks', 'Custom software or something else']);
  assert.deepEqual(es.form.interests.map(([, text]) => text), ['Salir de Excel', 'Automatizar tareas repetidas', 'Conectar mis herramientas', 'Un software a mi medida u otra cosa']);
});

test('a failed send offers WhatsApp too, only when a number is configured', () => {
  // The link is rendered by the form after an error; here we only pin that it depends on the number and has copy.
  const source = readFileSync(new URL('../app/components/contact-form.tsx', import.meta.url), 'utf8');
  assert.match(source, /state === 'error' && whatsapp && /);
  assert.match(source, /whatsappUrl\(process\.env\.NEXT_PUBLIC_WHATSAPP_NUMBER/);
  assert.equal(es.form.errorWhatsapp, 'O escríbenos por WhatsApp');
  assert.ok(en.form.errorWhatsapp.length > 0);
  assert.doesNotMatch(lead('es'), /contact-notice-alt/);
});

test('copy is localized and promises no response time', () => {
  for (const locale of ['es', 'en'] as const) {
    assert.doesNotMatch(text(lead(locale)), responseTime);
    assert.doesNotMatch(text(home(locale)), responseTime);
  }
  assert.match(lead('es'), /Cuéntanos dónde se te<br\/>enreda la operación\./);
  assert.match(lead('en'), /Tell us where your<br\/>operation gets tangled\./);
  assert.doesNotMatch(lead('en'), /Cuéntanos|Hablemos|Enviar|opcional/);
  // The rule covers every string of both dictionaries, rendered by a test or not.
  for (const dictionary of [es, en]) for (const value of strings(dictionary)) assert.doesNotMatch(value, responseTime, value);
  for (const promise of ['Te contactamos muy pronto', 'We get in touch very soon', 'Respondemos en 24 horas', 'We reply within 2 days']) assert.match(promise, responseTime, promise);
  assert.match(lead('en'), /Request my assessment/);
});

test('the call to action is the free assessment: header, hero, closing and sticky bar share it, with no price', () => {
  for (const [locale, cta, intro] of [
    ['es', 'Pide tu diagnóstico sin costo', 'Cuéntanos tu proceso y te decimos qué se puede mejorar y por dónde empezar. Sin costo y sin compromiso.'],
    ['en', 'Get your free assessment', 'Tell us about your process and we will tell you what can be improved and where to start. Free and with no commitment.'],
  ] as const) {
    const html = home(locale);
    assert.equal((html.match(new RegExp(`href="#hablemos">${cta}`, 'g')) || []).length, 4, `${locale}: header, hero, closing, sticky bar`);
    assert.ok(text(html).includes(intro), locale);
    assert.doesNotMatch(text(html), /Hablemos de tu proyecto|Let’s talk about your project|Cuéntanos tu caso|Tell us your case/);
    // The site shows no prices: no currency amounts anywhere outside the illustrative receipt.
    assert.doesNotMatch(text(html.replace(/<aside class="ai-example"[\s\S]*?<\/aside>/, '')), /[$€]\s?\d|\d\s?(COP|USD|EUR)\b|\bdesde \$|\bfrom \$/i);
  }
});

test('whatsapp button exists only with a plausible number and carries a prefilled message', () => {
  const previous = process.env.NEXT_PUBLIC_WHATSAPP_NUMBER;
  try {
    delete process.env.NEXT_PUBLIC_WHATSAPP_NUMBER;
    assert.doesNotMatch(lead('es'), /wa\.me|WhatsApp<\/a>|lead-whatsapp/);
    process.env.NEXT_PUBLIC_WHATSAPP_NUMBER = 'not a number';
    assert.doesNotMatch(lead('es'), /wa\.me/);
    process.env.NEXT_PUBLIC_WHATSAPP_NUMBER = '+57 300 123 4567';
    const html = lead('es');
    assert.match(html, /href="https:\/\/wa\.me\/573001234567\?text=Hola%2C%20quiero%20contarles%20mi%20caso\."/);
    assert.match(html, /rel="noopener noreferrer"/);
    assert.match(html, /Prefiero escribir por WhatsApp/);
    assert.match(html, /abre en una pestaña nueva/);
    assert.match(lead('en'), /I prefer to write on WhatsApp/);
  } finally {
    if (previous === undefined) delete process.env.NEXT_PUBLIC_WHATSAPP_NUMBER; else process.env.NEXT_PUBLIC_WHATSAPP_NUMBER = previous;
  }
});

test('privacy link shows only for a safe url', () => {
  const previous = process.env.NEXT_PUBLIC_PRIVACY_URL;
  try {
    delete process.env.NEXT_PUBLIC_PRIVACY_URL;
    assert.doesNotMatch(lead('es'), /Política de tratamiento de datos/);
    process.env.NEXT_PUBLIC_PRIVACY_URL = 'javascript:alert(1)';
    assert.doesNotMatch(lead('es'), /Política de tratamiento de datos|javascript:/);
    process.env.NEXT_PUBLIC_PRIVACY_URL = 'https://www.devtecia.com/privacidad';
    assert.match(lead('es'), /<a class="text-link" href="https:\/\/www\.devtecia\.com\/privacidad">Política de tratamiento de datos<\/a>/);
  } finally {
    if (previous === undefined) delete process.env.NEXT_PUBLIC_PRIVACY_URL; else process.env.NEXT_PUBLIC_PRIVACY_URL = previous;
  }
});

test('each starting point carries its campaign angle', () => {
  const html = home('es');
  for (const angle of ['excel', 'tareas', 'medida']) assert.match(html, new RegExp(`class="benefit-card"[^>]*data-angle="${angle}"`));
});
