import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import HomePage from '../app/components/home-page';
import { Hero } from '../app/components/home-sections';
import SpanishAngle, { dynamicParams, generateStaticParams, metadata as spanishAngle } from '../app/(es)/a/[angle]/page';
import { metadata as spanishHome } from '../app/(es)/page';
import EnglishAngle, { generateStaticParams as englishParams, metadata as englishAngle } from '../app/en/a/[angle]/page';
import { metadata as englishHome } from '../app/en/page';
import { getDictionary } from '../app/i18n';
import sitemap from '../app/sitemap';
import { ANGLES, type Angle } from '../lib/campaign';

const hero = (locale: 'es' | 'en', angle?: Angle) => renderToStaticMarkup(createElement(Hero, { locale, angle }));
const responseTime = /\b\d+\s*(h|horas|hours|día|días|day|days)\b/i;
const text = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
const withNumber = (value: string | undefined, run: () => void) => {
  const previous = process.env.NEXT_PUBLIC_WHATSAPP_NUMBER;
  try {
    if (value === undefined) delete process.env.NEXT_PUBLIC_WHATSAPP_NUMBER; else process.env.NEXT_PUBLIC_WHATSAPP_NUMBER = value;
    run();
  } finally {
    if (previous === undefined) delete process.env.NEXT_PUBLIC_WHATSAPP_NUMBER; else process.env.NEXT_PUBLIC_WHATSAPP_NUMBER = previous;
  }
};

test('without an angle the hero keeps the default headline and description', () => {
  const html = hero('es');
  assert.match(html, /<h1 id="hero-title">Software a la medida<br\/>de tu operación\.<\/h1>/);
  assert.match(html, /<p class="hero-description">Tu negocio no funciona como una plantilla\./);
  assert.doesNotMatch(html, /data-hero-angle|de Excel|las mismas tareas|que se adapta/);
  assert.equal(hero('es', undefined), html);
  assert.equal(renderToStaticMarkup(createElement(HomePage, { locale: 'es' })), renderToStaticMarkup(createElement(HomePage, { locale: 'es', angle: undefined })));
});

test('each angle has its own headline and description in spanish', () => {
  const copy: Record<Angle, [string, string, string]> = {
    excel: ['Saca tu negocio', 'de Excel.', 'Si tus ventas, inventario o pedidos viven en hojas de cálculo que nunca coinciden, construimos el sistema que pone todo en un solo lugar, hecho a la medida de cómo trabajas.'],
    tareas: ['Deja de repetir', 'las mismas tareas.', 'Si tu equipo copia datos de un lado a otro todos los días, conectamos tus herramientas y automatizamos esos pasos para que el trabajo avance solo.'],
    medida: ['Software que se adapta', 'a tu negocio.', 'Si el programa que usas te obliga a trabajar a su manera, construimos uno alrededor de tu operación, que puedas seguir mejorando.'],
  };
  for (const angle of ANGLES) {
    const html = hero('es', angle);
    const [first, second, description] = copy[angle];
    assert.ok(html.includes(`<h1 id="hero-title">${first}<br/>${second}</h1>`), angle);
    assert.ok(html.includes(`<p class="hero-description">${description}</p>`), angle);
    assert.equal((html.match(/<h1/g) || []).length, 1);
    assert.match(html, new RegExp(`data-hero-angle="${angle}"`));
    assert.doesNotMatch(html, /Software a la medida<br\/>de tu operación|Tu negocio no funciona como una plantilla/);
    // Everything else in the hero stays: eyebrow, main button and proof link.
    assert.match(html, /href="#hablemos">Pide tu diagnóstico sin costo/);
    assert.match(html, /Software a medida · Productos SaaS/);
  }
});

test('english angles are translated and both dictionaries cover every angle', () => {
  assert.match(hero('en', 'excel'), /<h1 id="hero-title">Get your business<br\/>out of Excel\.<\/h1>/);
  assert.match(hero('en', 'tareas'), /<h1 id="hero-title">Stop repeating<br\/>the same tasks\.<\/h1>/);
  assert.match(hero('en', 'medida'), /<h1 id="hero-title">Software that adapts<br\/>to your business\.<\/h1>/);
  for (const locale of ['es', 'en'] as const) {
    const { angles } = getDictionary(locale).hero;
    assert.deepEqual(Object.keys(angles).sort(), [...ANGLES].sort());
    for (const angle of ANGLES) {
      assert.equal(angles[angle].title.length, 2);
      assert.ok(angles[angle].description.length > 40);
      assert.doesNotMatch(text(hero(locale, angle)), responseTime);
      if (locale === 'en') assert.doesNotMatch(hero(locale, angle), /Saca|Deja de|Software que|Pide tu/);
    }
  }
});

test('angle pages are prerendered for the three angles only and keep the home metadata and canonical', async () => {
  assert.equal(dynamicParams, false);
  assert.deepEqual(generateStaticParams(), ANGLES.map(angle => ({ angle })));
  assert.deepEqual(englishParams(), generateStaticParams());
  assert.deepEqual(spanishAngle, spanishHome);
  assert.deepEqual(englishAngle, englishHome);
  assert.equal(spanishAngle.alternates?.canonical, '/');
  assert.equal(englishAngle.alternates?.canonical, '/en');
  assert.ok(sitemap().every(entry => !/\/a\//.test(entry.url)));
  const es = renderToStaticMarkup(await SpanishAngle({ params: Promise.resolve({ angle: 'excel' }) }));
  assert.match(es, /Saca tu negocio<br\/>de Excel\./);
  assert.equal(es, renderToStaticMarkup(createElement(HomePage, { locale: 'es', angle: 'excel' })));
  const en = renderToStaticMarkup(await EnglishAngle({ params: Promise.resolve({ angle: 'tareas' }) }));
  assert.match(en, /Stop repeating<br\/>the same tasks\./);
  await assert.rejects(async () => SpanishAngle({ params: Promise.resolve({ angle: 'hack' }) }));
});

test('?a=<angle> on either home is rewritten to its angle page, and nothing else is', async () => {
  type Rule = { source: string; destination: string; has: { type: string; key: string; value: string }[] };
  const configPath: string = '../next.config.mjs';
  const { default: nextConfig } = await import(configPath) as { default: { rewrites: () => Promise<{ beforeFiles: Rule[] }> } };
  const { beforeFiles } = await nextConfig.rewrites();
  assert.deepEqual(beforeFiles.map(rule => [rule.source, rule.destination]), [['/', '/a/:angle'], ['/en', '/en/a/:angle']]);
  for (const rule of beforeFiles) {
    assert.equal(rule.has.length, 1);
    const [{ type, key, value }] = rule.has;
    assert.deepEqual([type, key], ['query', 'a']);
    // Next matches the whole value, so mirror that here.
    const pattern = new RegExp(`^${value}$`);
    for (const angle of ANGLES) assert.equal(pattern.exec(angle)?.groups?.angle, angle);
    for (const bad of ['', 'hack', 'excel2', 'Excel', 'excel/../admin']) assert.equal(pattern.test(bad), false, bad);
    assert.equal(value, `(?<angle>${ANGLES.join('|')})`);
  }
});

test('hero whatsapp button replaces the secondary link only when a plausible number is configured', () => {
  for (const missing of [undefined, '', 'not a number', '123']) withNumber(missing, () => {
    for (const html of [hero('es'), hero('es', 'excel')]) {
      assert.doesNotMatch(html, /wa\.me|whatsapp/i, String(missing));
      assert.match(html, /<a class="text-link" href="#productos">Conoce nuestros productos/);
    }
    assert.match(hero('en'), /<a class="text-link" href="#productos">Explore our products/);
  });
  withNumber('+57 300 123 4567', () => {
    for (const html of [hero('es'), hero('es', 'excel')]) {
      assert.match(html, /<a class="button button-outline whatsapp-button" href="https:\/\/wa\.me\/573001234567\?text=Hola%2C%20quiero%20contarles%20mi%20caso\." target="_blank" rel="noopener noreferrer">/);
      assert.match(html, /Escríbenos por WhatsApp<span class="sr-only"> \(abre en una pestaña nueva\)<\/span><\/a>/);
      assert.doesNotMatch(html, /href="#productos"|Conoce nuestros productos/);
      const actions = html.match(/<div class="hero-actions">[\s\S]*?<\/div>/)?.[0] ?? '';
      assert.ok(actions.indexOf('href="#hablemos"') > -1 && actions.indexOf('href="#hablemos"') < actions.indexOf('wa.me'), 'main button first');
    }
    assert.match(hero('en'), /Message us on WhatsApp<span class="sr-only"> \(opens in a new tab\)/);
  });
});

test('with a number the home has three whatsapp links, all to the same chat; without it, none', () => {
  withNumber(undefined, () => assert.doesNotMatch(renderToStaticMarkup(createElement(HomePage, { locale: 'es' })), /wa\.me/));
  withNumber('573001234567', () => {
    const links = renderToStaticMarkup(createElement(HomePage, { locale: 'es' })).match(/href="https:\/\/wa\.me\/[^"]+"/g) || [];
    assert.equal(links.length, 3, 'hero, form section, sticky bar');
    assert.equal(new Set(links).size, 1);
  });
});
