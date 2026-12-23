import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import ContactPage from '../app/components/contact-page';
import { Closing } from '../app/components/home-sections';
import { metadata as spanishContact } from '../app/(es)/hablemos/page';
import { metadata as englishContact } from '../app/en/hablemos/page';
import { responseTime, text } from './response-time';

const render = (locale: 'es' | 'en') => renderToStaticMarkup(createElement(ContactPage, { locale }));

test('contact page header only offers the way back and the language', () => {
  for (const [locale, home, other, label] of [['es', '/', '/en/hablemos', 'Volver al inicio'], ['en', '/en', '/hablemos', 'Back to home']] as const) {
    const html = render(locale);
    const header = html.match(/<header class="site-header[^"]*">[\s\S]*?<\/header>/)?.[0] ?? '';
    assert.match(header, new RegExp(`<a class="contact-back" href="${home}">[\\s\\S]*?${label}</a>`));
    assert.match(header, new RegExp(`<a[^>]*href="${other}"[^>]*hrefLang`));
    assert.doesNotMatch(header, /#servicios|#proceso|#productos|#casos|menu-toggle|button-small|devtecia-logo/);
    assert.equal((html.match(/class="contact-back"/g) || []).length, 1);
  }
  const html = render('es');
  assert.match(html, /<main id="contenido"/);
  assert.match(html, /<footer class="site-footer site-footer-compact container"/);
  assert.doesNotMatch(html, /Inter/);
});

test('left column explains what happens next without a response time', () => {
  const html = render('es');
  assert.match(html, /Qué pasa después/);
  assert.equal((html.match(/data-contact-step=/g) || []).length, 3);
  for (const step of ['Nos cuentas qué necesitas', 'Te contactamos para conversar', 'Recibes una propuesta clara']) assert.match(html, new RegExp(step));
  assert.match(html, /href="mailto:info@devtecia\.com"/);
  for (const locale of ['es', 'en'] as const) assert.doesNotMatch(text(render(locale)), responseTime);
  assert.match(render('en'), /We get in touch to talk/);
});

test('the page leads with the free assessment, and the form comes before the animation and the steps', () => {
  for (const [locale, title, intro, metadata] of [
    ['es', 'Cuéntanos tu proceso.', 'Te decimos qué se puede mejorar y por dónde empezar. Sin costo y sin compromiso.', spanishContact],
    ['en', 'Tell us about your process.', 'We will tell you what can be improved and where to start. Free and with no commitment.', englishContact],
  ] as const) {
    const html = render(locale);
    assert.ok(html.includes(`<h1 id="contact-title">${title}</h1>`), locale);
    assert.ok(html.includes(`<p class="contact-lead">${intro}</p>`), locale);
    assert.match(String(metadata.description), locale === 'es' ? /Sin costo y sin compromiso\.$/ : /Free and with no commitment\.$/);
    assert.doesNotMatch(String(metadata.description), /propuesta clara|clear proposal/);
    // Source order is the phone order: heading, form, then everything else.
    const at = (needle: string) => html.indexOf(needle);
    assert.ok(at('id="contact-title"') > -1 && at('<form') > -1 && at('class="platform-build"') > -1);
    assert.ok(at('id="contact-title"') < at('<form'), `${locale}: heading before the form`);
    assert.ok(at('<form') < at('class="platform-build"'), `${locale}: form before the animation`);
    assert.ok(at('<form') < at('data-contact-step="1"'), `${locale}: form before the steps`);
  }
});

test('interest is an accessible radio group with four options', () => {
  const html = render('es');
  assert.match(html, /<fieldset[^>]*>\s*<legend[^>]*>¿En qué te ayudamos\?/);
  const radios = html.match(/<input[^>]*type="radio"[^>]*>/g) || [];
  assert.equal(radios.length, 4);
  for (const radio of radios) assert.match(radio, /name="interest"/);
  for (const value of ['operations', 'automation', 'integrations', 'other']) assert.match(html, new RegExp(`value="${value}"`));
  for (const label of ['Salir de Excel', 'Automatizar tareas repetidas', 'Conectar mis herramientas', 'Un software a mi medida u otra cosa']) assert.match(html, new RegExp(`>${label}<`));
});

test('english contact page is fully in english and links to english routes', () => {
  const html = render('en');
  assert.match(html, /What happens next/);
  assert.match(html, /What do you need help with\?/);
  for (const label of ['Get out of Excel', 'Automate repeated tasks', 'Connect my tools', 'Custom software or something else']) assert.match(html, new RegExp(`>${label}<`));
  assert.match(html, /<a class="contact-back" href="\/en">/);
  assert.match(html, /<a[^>]*href="\/hablemos"[^>]*hrefLang="es"[^>]*>ES<\/a>/);
  assert.match(html, /<footer class="site-footer site-footer-compact container"/);
  assert.doesNotMatch(html, /Qué pasa después|Nos cuentas|Enviar consulta|Navegación principal/);
});

test('contact page never names Ventex or ENSAMA', () => {
  for (const locale of ['es', 'en'] as const) {
    const html = render(locale);
    assert.doesNotMatch(html, /Ventex|ENSAMA/i);
    // The compact footer drops the portfolio links (products, cases) the home footer keeps.
    assert.doesNotMatch(html.slice(html.indexOf('<footer')), /#(productos|casos)"|Productos|Products|Casos|Work</);
  }
});

test('home footer keeps in page anchors', () => {
  const html = renderToStaticMarkup(createElement(Closing));
  assert.match(html, /<a href="#servicios">Servicios<\/a>/);
  assert.match(html, /<a href="#contenido">/);
});


test('platform build animation shows its phases in each locale', () => {
  const es = render('es');
  assert.match(es, /class="platform-build"/);
  for (const phase of ['Diseñar', 'Construir', 'Conectar', 'Lanzar']) assert.match(es, new RegExp(`</span>${phase}</li>`));
  assert.match(es, /app\.tuempresa\.co/);
  const en = render('en');
  for (const phase of ['Design', 'Build', 'Connect', 'Launch']) assert.match(en, new RegExp(`</span>${phase}</li>`));
  assert.match(en, /app\.yourcompany\.com/);
  assert.doesNotMatch(en, /Diseñar|Publicado/);
});
