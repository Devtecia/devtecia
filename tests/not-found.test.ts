import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import NotFoundPage, { notFoundMetadata as metadata } from '../app/components/not-found-page';

const html = () => renderToStaticMarkup(createElement(NotFoundPage));

test('global 404 is a full branded document in spanish with an english way out', () => {
  const markup = html();
  assert.match(markup, /^<html lang="es"/);
  assert.match(markup, /<body/);
  assert.match(markup, /devtecia-logo-grafito\.svg/);
  assert.match(markup, /404/);
  assert.match(markup, /<a[^>]*class="button"[^>]*href="\/"/);
  // Its second way out is the same offer as the rest of the site, on the page that leads with it.
  assert.match(markup, /<a class="text-link" href="\/hablemos">Pide tu diagnóstico sin costo /);
  assert.doesNotMatch(markup, /Hablemos de tu proyecto/);
  assert.match(markup, /<a[^>]*href="\/en"[^>]*hrefLang="en"/);
  assert.match(markup, /aria-hidden="true"[^>]*class="not-found-route"|class="not-found-route"[^>]*aria-hidden="true"/);
});

test('global 404 exposes its own metadata', () => {
  assert.equal(typeof metadata.title, 'string');
  assert.match(String(metadata.title), /404/);
});
