import test from 'node:test';
import assert from 'node:assert/strict';
import { handleContact } from '../lib/contact.mjs';
const env = { RESEND_API_KEY: 'test', CONTACT_FROM_EMAIL: 'Devtecia <contact@devtecia.com>' };
const lead = { name: 'Ana', email: 'ana@example.com', company: '', message: 'Necesitamos conectar nuestro inventario.', website: '' };
const request = (body = lead, headers = {}) => new Request('https://devtecia.com/api/contact', { method: 'POST', headers: { 'content-type': 'application/json', origin: 'https://devtecia.com', ...headers }, body: typeof body === 'string' ? body : JSON.stringify(body) });
const ok = async () => Response.json({ id: 'email-test' });
test('accepts only valid leads and fixes recipient', async () => {
  let payload;
  const response = await handleContact(request(), env, async (_, options) => { payload = JSON.parse(options.body); return ok(); });
  assert.equal(response.status, 202);
  assert.deepEqual(payload.to, ['info@devtecia.com']);
  assert.equal(payload.reply_to, lead.email);
});
test('rejects invalid input and header injection', async () => {
  for (const patch of [{ email: 'invalid' }, { name: 'Ana\r\nBcc: bad' }, { message: 'short' }, { website: 'bot' }, { company: 123 }]) {
    assert.equal((await handleContact(request({ ...lead, ...patch }), env, ok)).status, 400);
  }
});
test('missing or unsafe config never accepts', async () => {
  assert.equal((await handleContact(request(), {}, ok)).status, 503);
  assert.equal((await handleContact(request(), { ...env, CONTACT_FROM_EMAIL: 'x\r\ny' }, ok)).status, 503);
});
test('provider failure, malformed success and network failure never accept', async () => {
  for (const transport of [async () => new Response('', { status: 429 }), async () => Response.json({}), async () => { throw new Error('network'); }]) {
    assert.equal((await handleContact(request(), env, transport)).status, 502);
  }
});
test('timeout aborts the transport and returns failure', async () => {
  let signal;
  const response = await handleContact(request(), env, (_, options) => { signal = options.signal; return new Promise(() => {}); }, 5);
  assert.equal(response.status, 504);
  assert.equal(signal.aborted, true);
});
test('handler enforces content type, same origin and JSON boundaries', async () => {
  assert.equal((await handleContact(request(lead, { origin: 'https://evil.example' }), env, ok)).status, 403);
  const missingOrigin = request(); missingOrigin.headers.delete('origin');
  assert.equal((await handleContact(missingOrigin, env, ok)).status, 403);
  assert.equal((await handleContact(request(lead, { 'content-type': 'text/plain' }), env, ok)).status, 415);
  assert.equal((await handleContact(request('{'), env, ok)).status, 400);
  assert.equal((await handleContact(request('x'.repeat(17000)), env, ok)).status, 413);
  assert.equal((await handleContact(request(lead, { 'content-length': '17000' }), env, ok)).status, 413);
});
test('messages follow the requested locale and default to spanish', async () => {
  const english = new Request('https://devtecia.com/api/contact?lang=en', { method: 'POST', headers: { 'content-type': 'application/json', origin: 'https://devtecia.com' }, body: JSON.stringify({ ...lead, email: 'invalid' }) });
  assert.match((await (await handleContact(english, env, ok)).json()).message, /^Check the fields/);
  assert.match((await (await handleContact(request({ ...lead, email: 'invalid' }), env, ok)).json()).message, /^Revisa los campos/);
});
test('interest is optional, whitelisted and reaches the email', async () => {
  let payload;
  const capture = async (_, options) => { payload = JSON.parse(options.body); return ok(); };
  assert.equal((await handleContact(request({ ...lead, interest: 'integrations' }), env, capture)).status, 202);
  assert.match(payload.text, /Interés: Conectar mis herramientas/);
  await handleContact(request({ ...lead, interest: 'automation' }), env, capture);
  assert.match(payload.text, /Interés: Automatizar tareas repetidas/);
  assert.equal((await handleContact(request(lead), env, capture)).status, 202);
  assert.match(payload.text, /Interés: No indicado/);
  for (const interest of ['ventex', 'saas', 'crypto', 42, '']) {
    assert.equal((await handleContact(request({ ...lead, interest }), env, ok)).status, 400);
  }
});
const capture = () => { const seen = {}; return [seen, async (_, options) => { seen.payload = JSON.parse(options.body); return ok(); }]; };
test('message is optional, but a short one is still rejected', async () => {
  const [seen, transport] = capture();
  const { message: _drop, ...withoutMessage } = lead;
  for (const body of [withoutMessage, { ...lead, message: '' }, { ...lead, message: '   ' }]) {
    assert.equal((await handleContact(request(body), env, transport)).status, 202);
    assert.match(seen.payload.text, /\(sin mensaje\)/);
  }
  for (const message of ['short', 'corto', 123, null]) {
    assert.equal((await handleContact(request({ ...lead, message }), env, ok)).status, 400);
  }
  assert.equal((await handleContact(request({ ...lead, message: 'x'.repeat(4001) }), env, ok)).status, 400);
});
test('phone is optional, validated and reaches the email', async () => {
  const [seen, transport] = capture();
  assert.equal((await handleContact(request({ ...lead, phone: '+57 300 123 4567' }), env, transport)).status, 202);
  assert.match(seen.payload.text, /WhatsApp o teléfono: \+57 300 123 4567/);
  await handleContact(request(lead), env, transport);
  assert.match(seen.payload.text, /WhatsApp o teléfono: No indicado/);
  for (const phone of ['abc', '123', '+57 300\r\nBcc: x', 'x'.repeat(40), 5, '++++++++', '() - . -']) {
    assert.equal((await handleContact(request({ ...lead, phone }), env, ok)).status, 400, String(phone));
  }
});
test('campaign attribution reaches the email and is sanitized, never blocking the lead', async () => {
  const [seen, transport] = capture();
  const attribution = { utm_source: 'meta', utm_medium: 'paid_social', utm_campaign: 'excel-oct', angle: 'excel', fbclid: 'abc123', landing: '/', referrer: 'https://l.instagram.com/' };
  assert.equal((await handleContact(request({ ...lead, attribution }), env, transport)).status, 202);
  for (const line of ['utm_source: meta', 'utm_medium: paid_social', 'utm_campaign: excel-oct', 'angle: excel', 'fbclid: abc123']) assert.match(seen.payload.text, new RegExp(line));
  // Garbage must never cost a lead: wrong types are dropped, control characters stripped, long values cut, unknown keys ignored.
  const dirty = { utm_source: 'x\r\nBcc: bad@evil.test', utm_medium: 5, utm_campaign: 'y'.repeat(500), evil: 'z', angle: ['a'] };
  assert.equal((await handleContact(request({ ...lead, attribution: dirty }), env, transport)).status, 202);
  assert.doesNotMatch(seen.payload.text, /\n\s*Bcc/);   // no line break survives, so no header-like line can be forged
  assert.doesNotMatch(seen.payload.text, /^evil:/m);      // unknown key ignored
  assert.doesNotMatch(seen.payload.text, /utm_medium/);   // wrong type dropped
  assert.match(seen.payload.text, /utm_source: xBcc: bad@evil\.test/);
  assert.ok(seen.payload.text.match(/utm_campaign: (y+)/)[1].length <= 200);
  for (const attribution of ['texto', 42, null, ['a'], true]) {
    assert.equal((await handleContact(request({ ...lead, attribution }), env, transport)).status, 202);
  }
  await handleContact(request(lead), env, transport);
  assert.doesNotMatch(seen.payload.text, /Origen/);
  assert.equal(seen.payload.subject, 'Nueva consulta desde Devtecia'); // user data never reaches headers
});
// Meta Conversions API: a server Lead that mirrors the browser Pixel Lead, only with consent and only after the email.
const { createHash } = await import('node:crypto');
const sha = value => createHash('sha256').update(value).digest('hex');
const metaEnv = { ...env, NEXT_PUBLIC_META_PIXEL_ID: '123456789012345', META_CAPI_TOKEN: 'capi-token' };
const eventId = '0b6f1c2e-6c39-4c0e-9a51-2f6f8d1c9e10';
const tracked = { ...lead, email: 'Ana@Example.COM', phone: '+57 300 123 4567', interest: 'automation', attribution: { angle: 'tareas' }, eventId, consent: 'granted', fbp: 'fb.1.1700000000000.1234567890', fbc: 'fb.1.1700000000000.AbC123_x-Y', pageUrl: 'https://devtecia.com/?a=tareas#contacto' };
const metaRequest = (body = tracked) => request(body, { 'x-forwarded-for': '203.0.113.7, 10.0.0.1', 'user-agent': 'TestAgent/1.0' });
const router = () => {
  const calls = [];
  return [calls, async (url, options) => { calls.push({ url, body: options.body, payload: JSON.parse(options.body) }); return url.startsWith('https://graph.facebook.com/') ? Response.json({ events_received: 1 }) : ok(); }];
};
const capiCalls = calls => calls.filter(call => call.url.startsWith('https://graph.facebook.com/'));
test('no conversions api call without consent, token or pixel', async () => {
  for (const [body, config] of [[{ ...tracked, consent: 'denied' }, metaEnv], [{ ...tracked, consent: undefined }, metaEnv], [tracked, { ...metaEnv, META_CAPI_TOKEN: '' }], [tracked, { ...metaEnv, NEXT_PUBLIC_META_PIXEL_ID: 'abc' }], [tracked, env]]) {
    const [calls, transport] = router();
    assert.equal((await handleContact(metaRequest(body), config, transport)).status, 202);
    assert.equal(capiCalls(calls).length, 0);
    assert.equal(calls.length, 1);
  }
});
test('conversions api lead carries the shared event id, hashed contact data and the test code', async () => {
  const [calls, transport] = router();
  assert.equal((await handleContact(metaRequest(), { ...metaEnv, META_TEST_EVENT_CODE: 'TEST123' }, transport)).status, 202);
  const [capi] = capiCalls(calls);
  assert.ok(capi, 'a conversions api request was sent');
  assert.equal(calls[0].url, 'https://api.resend.com/emails', 'the email goes first');
  assert.match(capi.url, /^https:\/\/graph\.facebook\.com\/v\d+\.\d+\/123456789012345\/events$/);
  assert.equal(capi.payload.access_token, 'capi-token');
  assert.equal(capi.payload.test_event_code, 'TEST123');
  const [event] = capi.payload.data;
  assert.equal(event.event_name, 'Lead');
  assert.equal(event.event_id, eventId);
  assert.equal(event.action_source, 'website');
  assert.equal(event.event_source_url, 'https://devtecia.com/?a=tareas');
  assert.ok(Math.abs(event.event_time - Date.now() / 1000) < 60);
  assert.deepEqual(event.user_data, { em: [sha('ana@example.com')], ph: [sha('573001234567')], client_ip_address: '203.0.113.7', client_user_agent: 'TestAgent/1.0', fbp: tracked.fbp, fbc: tracked.fbc });
  assert.deepEqual(event.custom_data, { content_category: 'automation', content_name: 'tareas' });
});
test('the graph version is configurable and the phone and test code are optional', async () => {
  const [calls, transport] = router();
  const { phone: _phone, ...withoutPhone } = tracked;
  await handleContact(metaRequest(withoutPhone), { ...metaEnv, META_GRAPH_VERSION: 'v25.0' }, transport);
  const [capi] = capiCalls(calls);
  assert.match(capi.url, /\/v25\.0\/123456789012345\/events$/);
  assert.equal(capi.payload.test_event_code, undefined);
  assert.equal(capi.payload.data[0].user_data.ph, undefined);
  const [bad, badTransport] = router();
  await handleContact(metaRequest(), { ...metaEnv, META_GRAPH_VERSION: '../x' }, badTransport);
  assert.match(capiCalls(bad)[0].url, /^https:\/\/graph\.facebook\.com\/v\d+\.\d+\/123456789012345\/events$/);
});
test('raw email and phone never reach the conversions api body', async () => {
  const [calls, transport] = router();
  await handleContact(metaRequest(), metaEnv, transport);
  const [capi] = capiCalls(calls);
  assert.doesNotMatch(capi.body, /ana@example\.com|Ana@Example|300 123 4567|573001234567|Ana"/i);
});
test('invalid event id skips the conversions api; invalid fbc, fbp and foreign page urls are dropped', async () => {
  for (const bad of ['', 'x', 'a'.repeat(200), 'bad id<script>', 42]) {
    const [calls, transport] = router();
    assert.equal((await handleContact(metaRequest({ ...tracked, eventId: bad }), metaEnv, transport)).status, 202);
    assert.equal(capiCalls(calls).length, 0, String(bad));
  }
  const [calls, transport] = router();
  assert.equal((await handleContact(metaRequest({ ...tracked, fbc: 'fb.1.x.<script>', fbp: 'nope', pageUrl: 'https://evil.example/' }), metaEnv, transport)).status, 202);
  const [event] = capiCalls(calls)[0].payload.data;
  assert.equal(event.user_data.fbc, undefined);
  assert.equal(event.user_data.fbp, undefined);
  assert.equal(event.event_source_url, 'https://devtecia.com/');
});
test('tracking fields never reject a lead', async () => {
  for (const patch of [{ eventId: { x: 1 } }, { consent: 42 }, { fbc: ['x'] }, { pageUrl: null }]) {
    assert.equal((await handleContact(metaRequest({ ...tracked, ...patch }), metaEnv, ok)).status, 202);
  }
});
test('a failing or hanging conversions api never changes the accepted response', async () => {
  const originalWarn = console.warn;
  const warnings = [];
  console.warn = (...args) => warnings.push(args.join(' '));
  try {
    for (const fail of [async () => new Response('', { status: 400 }), async () => { throw new Error('network'); }]) {
      const transport = async (url, options) => url.startsWith('https://graph.facebook.com/') ? fail() : ok();
      assert.equal((await handleContact(metaRequest(), metaEnv, transport)).status, 202);
    }
    const started = Date.now();
    let signal;
    const hanging = async (url, options) => { if (!url.startsWith('https://graph.facebook.com/')) return ok(); signal = options.signal; return new Promise(() => {}); };
    assert.equal((await handleContact(metaRequest(), metaEnv, hanging)).status, 202);
    assert.ok(Date.now() - started < 4000, 'the wait is bounded');
    assert.equal(signal.aborted, true);
    assert.ok(warnings.length >= 3);
    for (const warning of warnings) assert.doesNotMatch(warning, /ana@example|capi-token|203\.0\.113\.7/i);
  } finally {
    console.warn = originalWarn;
  }
});
test('with a scheduler the conversions api runs after the response, never before the email is accepted', async () => {
  const jobs = [];
  const [calls, transport] = router();
  const response = await handleContact(metaRequest(), metaEnv, transport, 8000, job => jobs.push(job));
  assert.equal(response.status, 202);
  assert.equal(capiCalls(calls).length, 0);
  assert.equal(jobs.length, 1);
  await jobs[0]();
  assert.equal(capiCalls(calls).length, 1);
  const failedJobs = [];
  const failing = async () => new Response('', { status: 500 });
  assert.equal((await handleContact(metaRequest(), metaEnv, failing, 8000, job => failedJobs.push(job))).status, 502);
  assert.equal(failedJobs.length, 0);
});
// Lead storage: with Supabase configured every accepted contact is stored before the email, so a failed email never
// loses it. The database is the same mocked transport: no network, no real project.
const { leadStoreConfig, buildLeadRow } = await import('../lib/lead-store.mjs');
const storeEnv = { ...env, NEXT_PUBLIC_SUPABASE_URL: 'https://project.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'service-key' };
const leadId = '6f1d2c3b-4a5e-4f60-8a71-9b2c3d4e5f60';
const isStore = url => url.startsWith('https://project.supabase.co/rest/v1/leads');
const isEmail = url => url === 'https://api.resend.com/emails';
const isLimiter = url => url === 'https://project.supabase.co/rest/v1/rpc/contact_rate_limit_hit';
/**
 * Routes every outbound call. `db`, `mail` and `limit` replace the default successful answers. The rate limit check
 * (always allowed by default) is kept apart in `calls.limiter`, so `calls` stays the storage, email and Meta traffic.
 */
const world = ({ db, mail, limit } = {}) => {
  const calls = [];
  calls.limiter = [];
  const transport = async (url, options) => {
    if (isLimiter(url)) {
      calls.limiter.push({ url, method: options.method, headers: options.headers, body: options.body, payload: JSON.parse(options.body), signal: options.signal });
      return limit ? limit(url, options) : Response.json('ok');
    }
    calls.push({ url, method: options.method, headers: options.headers, payload: JSON.parse(options.body), signal: options.signal });
    if (isStore(url)) return db ? db(url, options) : options.method === 'POST' ? Response.json([{ id: leadId }], { status: 201 }) : new Response(null, { status: 204 });
    if (isEmail(url)) return mail ? mail(url, options) : ok();
    return Response.json({ events_received: 1 });
  };
  return [calls, transport];
};
const quiet = async run => {
  const originalWarn = console.warn;
  const warnings = [];
  console.warn = (...args) => warnings.push(args.join(' '));
  try { await run(warnings); } finally { console.warn = originalWarn; }
  return warnings;
};
const full = { ...lead, name: ' Ana Ruiz ', company: ' Acme ', phone: '+57 300 123 4567', interest: 'operations', attribution: { utm_source: 'meta', utm_medium: 'paid_social', utm_campaign: 'excel-oct', utm_content: 'ad-1', angle: 'excel', fbclid: 'abc123', landing: '/', referrer: 'https://l.instagram.com/', evil: 'x' } };
test('the lead is stored before the email, with the form fields and attribution and no ip or user agent', async () => {
  const [calls, transport] = world();
  const response = await handleContact(request(full, { 'x-forwarded-for': '203.0.113.7', 'user-agent': 'TestAgent/1.0' }), storeEnv, transport);
  assert.equal(response.status, 202);
  assert.deepEqual(calls.map(call => [call.method, call.url]), [
    ['POST', 'https://project.supabase.co/rest/v1/leads?select=id'],
    ['POST', 'https://api.resend.com/emails'],
    ['PATCH', `https://project.supabase.co/rest/v1/leads?id=eq.${leadId}`],
  ]);
  const [insert, , mark] = calls;
  assert.equal(insert.headers.apikey, 'service-key');
  assert.equal(insert.headers.Authorization, 'Bearer service-key');
  assert.equal(insert.headers.Prefer, 'return=representation');
  assert.deepEqual(insert.payload, {
    name: 'Ana Ruiz', email: 'ana@example.com', phone: '+57 300 123 4567', company: 'Acme', interest: 'operations',
    message: 'Necesitamos conectar nuestro inventario.', locale: 'es', email_status: 'pending',
    utm_source: 'meta', utm_medium: 'paid_social', utm_campaign: 'excel-oct', utm_content: 'ad-1', utm_term: '', fbclid: 'abc123', gclid: '',
    angle: 'excel', referrer: 'https://l.instagram.com/', landing: '/',
  });
  assert.doesNotMatch(JSON.stringify(insert.payload), /203\.0\.113\.7|TestAgent/);
  assert.deepEqual(mark.payload, { email_status: 'sent' });
});
test('stored and email accepted: success, and the row is marked sent after the response when a scheduler exists', async () => {
  const [calls, transport] = world();
  const jobs = [];
  assert.equal((await handleContact(request(), storeEnv, transport, 8000, job => jobs.push(job))).status, 202);
  assert.equal(calls.filter(call => call.method === 'PATCH').length, 0);
  assert.equal(jobs.length, 1);
  await jobs[0]();
  assert.deepEqual(calls.at(-1).payload, { email_status: 'sent' });
});
test('stored but the email fails: the visitor still gets success and the row is marked failed', async () => {
  await quiet(async () => {
    for (const mail of [async () => new Response('', { status: 429 }), async () => Response.json({}), async () => { throw new Error('network'); }]) {
      const [calls, transport] = world({ mail });
      const response = await handleContact(request(), storeEnv, transport);
      assert.equal(response.status, 202);
      assert.match((await response.json()).message, /^Tu consulta fue aceptada/);
      assert.deepEqual(calls.at(-1).payload, { email_status: 'failed' });
    }
    // An email that hangs past the limit is also a stored lead, not an error.
    const [calls, transport] = world({ mail: () => new Promise(() => {}) });
    assert.equal((await handleContact(request(), storeEnv, transport, 20)).status, 202);
    assert.deepEqual(calls.at(-1).payload, { email_status: 'failed' });
  });
});
test('not stored but the email is accepted: success as before, with nothing to mark', async () => {
  const warnings = await quiet(async () => {
    for (const db of [async () => new Response('{"message":"relation does not exist"}', { status: 404 }), async () => { throw new Error('network'); }, async () => Response.json([]), async () => Response.json([{ id: 'not-a-uuid' }])]) {
      const [calls, transport] = world({ db });
      assert.equal((await handleContact(request(), storeEnv, transport)).status, 202);
      assert.deepEqual(calls.map(call => call.method), ['POST', 'POST']);
      assert.ok(isEmail(calls[1].url));
    }
  });
  assert.equal(warnings.length, 4);
  for (const warning of warnings) assert.doesNotMatch(warning, /ana@example|service-key|Ana/);
});
test('neither stored nor emailed: the same errors as before', async () => {
  await quiet(async () => {
    const db = async () => new Response('', { status: 500 });
    const [, failing] = world({ db, mail: async () => new Response('', { status: 500 }) });
    const failed = await handleContact(request(), storeEnv, failing);
    assert.equal(failed.status, 502);
    assert.match((await failed.json()).message, /^No pudimos confirmar el envío\. Conservamos/);
    const [, hanging] = world({ db, mail: () => new Promise(() => {}) });
    assert.equal((await handleContact(request(), storeEnv, hanging, 20)).status, 504);
  });
});
test('a slow database never extends the wait: the save is cut short and the email still goes out within the limit', async () => {
  await quiet(async () => {
    let signal;
    const [calls, transport] = world({ db: (_, options) => { signal = options.signal; return new Promise(() => {}); } });
    const started = Date.now();
    assert.equal((await handleContact(request(), storeEnv, transport, 200)).status, 202);
    assert.ok(Date.now() - started < 190, 'the save took at most half of the limit');
    assert.equal(signal.aborted, true);
    assert.ok(isEmail(calls.at(-1).url));
    // Database and email both hanging: the total stays within the existing limit.
    const [, stuck] = world({ db: () => new Promise(() => {}), mail: () => new Promise(() => {}) });
    const again = Date.now();
    assert.equal((await handleContact(request(), storeEnv, stuck, 200)).status, 504);
    assert.ok(Date.now() - again < 290, 'bounded by the existing limit');
  });
});
test('without supabase configured nothing is stored and the behaviour is the current one', async () => {
  for (const config of [env, { ...env, NEXT_PUBLIC_SUPABASE_URL: 'https://project.supabase.co' }, { ...env, SUPABASE_SERVICE_ROLE_KEY: 'service-key' }, { ...storeEnv, NEXT_PUBLIC_SUPABASE_URL: 'not a url' }, { ...storeEnv, NEXT_PUBLIC_SUPABASE_URL: 'http://project.supabase.co' }, { ...storeEnv, SUPABASE_SERVICE_ROLE_KEY: 'a\nb' }]) {
    assert.equal(leadStoreConfig(config), null);
    const [calls, transport] = world();
    assert.equal((await handleContact(request(), config, transport)).status, 202);
    assert.equal(calls.length, 1);
    assert.ok(isEmail(calls[0].url));
    const [, failing] = world({ mail: async () => new Response('', { status: 500 }) });
    assert.equal((await handleContact(request(), config, failing)).status, 502);
  }
  assert.equal((await handleContact(request(), {}, ok)).status, 503);
  assert.deepEqual(leadStoreConfig(storeEnv), { endpoint: 'https://project.supabase.co/rest/v1/leads', key: 'service-key' });
});
test('without an email provider a stored lead is still accepted and marked as not configured', async () => {
  const { RESEND_API_KEY: _key, ...noEmail } = storeEnv;
  const [calls, transport] = world();
  assert.equal((await handleContact(request(), noEmail, transport)).status, 202);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].payload.email_status, 'not_configured');
  await quiet(async () => {
    const [, broken] = world({ db: async () => new Response('', { status: 500 }) });
    assert.equal((await handleContact(request(), noEmail, broken)).status, 503);
  });
});
test('invalid submissions are never stored', async () => {
  const [calls, transport] = world();
  for (const patch of [{ email: 'invalid' }, { website: 'bot' }, { message: 'short' }]) {
    assert.equal((await handleContact(request({ ...lead, ...patch }), storeEnv, transport)).status, 400);
  }
  assert.equal((await handleContact(request(lead, { origin: 'https://evil.example' }), storeEnv, transport)).status, 403);
  assert.equal(calls.length, 0);
});
test('the conversions api still runs only after an accepted email, stored lead or not', async () => {
  const trackedEnv = { ...metaEnv, ...storeEnv };
  const [calls, transport] = world();
  assert.equal((await handleContact(metaRequest(), trackedEnv, transport)).status, 202);
  assert.equal(capiCalls(calls).length, 1);
  assert.doesNotMatch(JSON.stringify(calls[0].payload), /203\.0\.113\.7|TestAgent|fb\.1\./);
  await quiet(async () => {
    const [failed, failing] = world({ mail: async () => new Response('', { status: 500 }) });
    assert.equal((await handleContact(metaRequest(), trackedEnv, failing)).status, 202);
    assert.equal(capiCalls(failed).length, 0);
  });
});
test('the lead row keeps optional fields empty and the english locale', () => {
  const row = buildLeadRow({ name: 'Ana', email: 'ana@example.com', locale: 'en' }, 'pending');
  assert.equal(row.interest, null);
  assert.equal(row.locale, 'en');
  assert.deepEqual([row.phone, row.company, row.message, row.utm_source, row.angle], ['', '', '', '', '']);
  assert.equal(buildLeadRow({ name: 'Ana', email: 'ana@example.com' }, 'whatever').email_status, 'pending');
});
test('the short form sends no company and the server still accepts and stores the lead', async () => {
  // The public form dropped the "Empresa" field; the API and the leads table keep it as an optional, empty value.
  const { company: _dropped, ...short } = lead;
  let payload;
  const response = await handleContact(request({ ...short, phone: '+57 300 123 4567', interest: 'operations' }), env, async (_, options) => { payload = JSON.parse(options.body); return ok(); });
  assert.equal(response.status, 202);
  assert.match(payload.text, /WhatsApp o teléfono: \+57 300 123 4567\nEmpresa: No indicada\n/);
  assert.equal(buildLeadRow({ name: 'Ana', email: 'ana@example.com', phone: '+57 300 123 4567' }, 'pending').company, '');
});

// Rate limit: with Supabase configured, one call to the SQL function counts the submission and decides. `counter` is an
// in-memory copy of that function (supabase/migrations/0011_contact_rate_limit.sql) with a clock the test moves.
const { rateLimitConfig, senderAddress, senderKey, checkRateLimit, RATE_LIMIT_DEFAULTS } = await import('../lib/rate-limit.mjs');
const { readFileSync } = await import('node:fs');
const counter = () => {
  const rows = new Map();
  const state = { now: Date.UTC(2026, 11, 23, 15, 0, 0), rows };
  const hit = (key, seconds) => {
    const id = `${key}|${Math.floor(state.now / 1000 / seconds) * seconds}`;
    rows.set(id, (rows.get(id) ?? 0) + 1);
    return rows.get(id);
  };
  state.limit = async (_, options) => {
    const { p_key: key, p_limit: max, p_window_seconds: seconds, p_global_limit: globalMax, p_global_window_seconds: globalSeconds } = JSON.parse(options.body);
    if (key !== null && !/^[0-9a-f]{64}$/.test(key)) return new Response('{"code":"22023"}', { status: 400 });
    if (key !== null && max > 0 && hit(`ip:${key}`, seconds) > max) return Response.json('origin');
    if (globalMax > 0 && hit('global', globalSeconds) > globalMax) return Response.json('global');
    return Response.json('ok');
  };
  return state;
};
const from = (ip, body = lead, headers = {}) => request(body, { 'x-forwarded-for': ip, ...headers });
const statuses = async (count, makeRequest, config, transport) => {
  const seen = [];
  for (let index = 0; index < count; index += 1) seen.push((await handleContact(makeRequest(index), config, transport)).status);
  return seen;
};
test('under and at the limit every submission goes through; the next one gets 429 and nothing is stored, emailed or sent to meta', async () => {
  const limiter = counter();
  const [calls, transport] = world({ limit: limiter.limit });
  const trackedEnv = { ...metaEnv, ...storeEnv };
  assert.deepEqual(await statuses(5, () => metaRequest(), trackedEnv, transport), [202, 202, 202, 202, 202]);
  assert.equal(calls.filter(call => isEmail(call.url)).length, 5);
  assert.equal(capiCalls(calls).length, 5);
  const before = calls.length;
  for (const lang of ['', '?lang=en']) {
    const blocked = await handleContact(new Request(`https://devtecia.com/api/contact${lang}`, { method: 'POST', headers: { 'content-type': 'application/json', origin: 'https://devtecia.com', 'x-forwarded-for': '203.0.113.7' }, body: JSON.stringify(tracked) }), trackedEnv, transport);
    assert.equal(blocked.status, 429);
    assert.equal(blocked.headers.get('cache-control'), 'no-store');
    const { message } = await blocked.json();
    assert.match(message, lang ? /^We received too many submissions/ : /^Recibimos demasiados envíos/);
    assert.match(message, /info@devtecia\.com/);
    // Same rule as tests/response-time.ts: the alternative is offered without promising when anyone will answer.
    assert.doesNotMatch(message, /\b\d+\s*(h|horas|hours|día|días|day|days|min|minutos|minutes)\b|muy pronto|very soon|en breve|a la brevedad|lo antes posible|as soon as possible|shortly|right away|de inmediato/i);
  }
  assert.equal(calls.length, before, 'no lead row, no email, no conversions api event');
  assert.equal(calls.limiter.length, 7);
});
test('the limit is per sender: another address is not blocked, and a blocked sender does not use up the global allowance', async () => {
  const limiter = counter();
  const [, transport] = world({ limit: limiter.limit });
  assert.deepEqual(await statuses(8, () => from('203.0.113.7'), storeEnv, transport), [202, 202, 202, 202, 202, 429, 429, 429]);
  assert.equal((await handleContact(from('198.51.100.20'), storeEnv, transport)).status, 202);
  assert.equal([...limiter.rows].find(([id]) => id.startsWith('global|'))[1], 6);
});
test('when the window expires the sender can submit again', async () => {
  const limiter = counter();
  const [, transport] = world({ limit: limiter.limit });
  assert.deepEqual(await statuses(6, () => from('203.0.113.7'), storeEnv, transport), [202, 202, 202, 202, 202, 429]);
  limiter.now += 9 * 60 * 1000;
  assert.equal((await handleContact(from('203.0.113.7'), storeEnv, transport)).status, 429, 'still inside the same window');
  limiter.now += 60 * 1000;
  assert.equal((await handleContact(from('203.0.113.7'), storeEnv, transport)).status, 202);
});
test('the global limit stops a flood that comes from many addresses, and it also resets', async () => {
  const limiter = counter();
  const [calls, transport] = world({ limit: limiter.limit });
  const seen = await statuses(RATE_LIMIT_DEFAULTS.globalMax + 2, index => from(`198.51.100.${index}`), storeEnv, transport);
  assert.deepEqual(seen.slice(-3), [202, 429, 429]);
  assert.equal(calls.filter(call => isEmail(call.url)).length, RATE_LIMIT_DEFAULTS.globalMax);
  limiter.now += 60 * 60 * 1000;
  assert.equal((await handleContact(from('198.51.100.1'), storeEnv, transport)).status, 202);
});
test('thresholds come from the environment, fall back to the defaults when invalid, and 0 turns a limit off', async () => {
  assert.deepEqual(RATE_LIMIT_DEFAULTS, { max: 5, windowSeconds: 600, globalMax: 60, globalWindowSeconds: 3600 });
  const tuned = { ...storeEnv, CONTACT_RATE_LIMIT_MAX: '2', CONTACT_RATE_LIMIT_WINDOW_SECONDS: '120', CONTACT_RATE_LIMIT_GLOBAL_MAX: '3', CONTACT_RATE_LIMIT_GLOBAL_WINDOW_SECONDS: '300' };
  const { max, windowSeconds, globalMax, globalWindowSeconds } = rateLimitConfig(tuned);
  assert.deepEqual({ max, windowSeconds, globalMax, globalWindowSeconds }, { max: 2, windowSeconds: 120, globalMax: 3, globalWindowSeconds: 300 });
  const limiter = counter();
  const [calls, transport] = world({ limit: limiter.limit });
  assert.deepEqual(await statuses(3, () => from('203.0.113.7'), tuned, transport), [202, 202, 429]);
  assert.deepEqual(calls.limiter[0].payload, { p_key: senderKey(new Headers({ 'x-forwarded-for': '203.0.113.7' }), 'service-key'), p_limit: 2, p_window_seconds: 120, p_global_limit: 3, p_global_window_seconds: 300 });
  assert.deepEqual(await statuses(2, index => from(`198.51.100.${index}`), tuned, transport), [202, 429], 'the global limit of 3');
  for (const bad of ['', 'abc', '-1', '1.5', '1e3', '9999999', ' ']) {
    const config = rateLimitConfig({ ...storeEnv, CONTACT_RATE_LIMIT_MAX: bad, CONTACT_RATE_LIMIT_WINDOW_SECONDS: bad, CONTACT_RATE_LIMIT_GLOBAL_MAX: bad, CONTACT_RATE_LIMIT_GLOBAL_WINDOW_SECONDS: bad });
    assert.deepEqual([config.max, config.windowSeconds, config.globalMax, config.globalWindowSeconds], [5, 600, 60, 3600], bad);
  }
  assert.equal(rateLimitConfig({ ...storeEnv, CONTACT_RATE_LIMIT_WINDOW_SECONDS: '5' }).windowSeconds, 600, 'a window under a minute is not accepted');
  // Both limits off: the counter is not even called.
  const [off, offTransport] = world({ limit: limiter.limit });
  assert.deepEqual(await statuses(8, () => from('203.0.113.7'), { ...storeEnv, CONTACT_RATE_LIMIT_MAX: '0', CONTACT_RATE_LIMIT_GLOBAL_MAX: '0' }, offTransport), Array(8).fill(202));
  assert.equal(off.limiter.length, 0);
});
test('the counter fails open: errors, a missing migration, odd answers and a network failure never block a contact', async () => {
  const warnings = await quiet(async () => {
    for (const limit of [async () => new Response('{"message":"Could not find the function"}', { status: 404 }), async () => new Response('', { status: 500 }), async () => { throw new Error('network'); }, async () => Response.json('blocked'), async () => Response.json({ verdict: 'origin' }), async () => Response.json(null), async () => new Response('not json')]) {
      const [calls, transport] = world({ limit });
      assert.equal((await handleContact(from('203.0.113.7'), storeEnv, transport)).status, 202);
      assert.deepEqual(calls.map(call => call.method), ['POST', 'POST', 'PATCH'], 'stored, emailed and marked as usual');
    }
  });
  assert.equal(warnings.length, 7);
  for (const warning of warnings) {
    assert.match(warning, /^\[rate-limit\] not checked, submission allowed: (status \d{3}|network|unexpected)$/);
    assert.doesNotMatch(warning, /203\.0\.113\.7|service-key|ana@example/);
  }
});
test('a hanging counter is cut short, the contact goes on and the total wait stays within the existing limit', async () => {
  await quiet(async warnings => {
    let signal;
    const [calls, transport] = world({ limit: (_, options) => { signal = options.signal; return new Promise(() => {}); } });
    const started = Date.now();
    assert.equal((await handleContact(from('203.0.113.7'), storeEnv, transport, 200)).status, 202);
    assert.ok(Date.now() - started < 150, 'the check took at most a quarter of the limit');
    assert.equal(signal.aborted, true);
    assert.ok(isEmail(calls[1].url));
    assert.deepEqual(warnings, ['[rate-limit] not checked, submission allowed: timeout']);
    // Counter, database and email all hanging: still bounded by the same total.
    const [, stuck] = world({ limit: () => new Promise(() => {}), db: () => new Promise(() => {}), mail: () => new Promise(() => {}) });
    const again = Date.now();
    assert.equal((await handleContact(from('203.0.113.7'), storeEnv, stuck, 200)).status, 504);
    assert.ok(Date.now() - again < 290, 'bounded by the existing limit');
  });
});
test('without supabase configured there is no limit and no call to the counter', async () => {
  for (const config of [env, { ...env, NEXT_PUBLIC_SUPABASE_URL: 'https://project.supabase.co' }, { ...env, SUPABASE_SERVICE_ROLE_KEY: 'service-key' }, { ...storeEnv, NEXT_PUBLIC_SUPABASE_URL: 'http://project.supabase.co' }, { ...storeEnv, SUPABASE_SERVICE_ROLE_KEY: 'a\nb' }]) {
    assert.equal(rateLimitConfig(config), null);
    let outbound = 0;
    assert.deepEqual(await statuses(8, () => from('203.0.113.7'), config, async url => { outbound += 1; assert.ok(isEmail(url)); return ok(); }), Array(8).fill(202));
    assert.equal(outbound, 8);
  }
  assert.equal(await checkRateLimit(null, new Headers(), () => { throw new Error('never called'); }), 'ok');
});
test('the honeypot, invalid input and foreign origins return as before and never reach the counter', async () => {
  const limiter = counter();
  const [calls, transport] = world({ limit: limiter.limit });
  for (let index = 0; index < 20; index += 1) {
    const trapped = await handleContact(from('203.0.113.7', { ...lead, website: 'https://spam.example' }), storeEnv, transport);
    assert.equal(trapped.status, 400);
    assert.match((await trapped.json()).message, /^Revisa los campos/);
  }
  assert.equal((await handleContact(from('203.0.113.7', { ...lead, email: 'invalid' }), storeEnv, transport)).status, 400);
  assert.equal((await handleContact(from('203.0.113.7', lead, { origin: 'https://evil.example' }), storeEnv, transport)).status, 403);
  assert.equal((await handleContact(from('203.0.113.7', '{'), storeEnv, transport)).status, 400);
  assert.equal(calls.limiter.length, 0);
  assert.equal(limiter.rows.size, 0);
  // The visitor behind that same address still has the whole allowance.
  assert.deepEqual(await statuses(6, () => from('203.0.113.7'), storeEnv, transport), [202, 202, 202, 202, 202, 429]);
});
test('a missing or odd address is never guessed: the submission counts only against the global limit', async () => {
  const cases = [{}, { 'x-forwarded-for': '' }, { 'x-forwarded-for': 'unknown' }, { 'x-forwarded-for': '999.1.1.1' }, { 'x-forwarded-for': '203.0.113.7:4711' }, { 'x-forwarded-for': '<script>' }, { 'x-forwarded-for': 'a'.repeat(500) }, { 'x-real-ip': 'localhost' }, { 'x-forwarded-for': ', 203.0.113.7' }];
  const limiter = counter();
  const [calls, transport] = world({ limit: limiter.limit });
  for (const headers of cases) {
    assert.equal(senderAddress(new Headers(headers)), undefined, JSON.stringify(headers));
    assert.equal((await handleContact(request(lead, headers), storeEnv, transport)).status, 202);
    assert.equal(calls.limiter.at(-1).payload.p_key, null);
  }
  assert.deepEqual([...limiter.rows], [[[...limiter.rows][0][0], cases.length]]);
  assert.match([...limiter.rows][0][0], /^global\|/);
  // Unknown senders share no bucket of their own, so only the global limit can stop them.
  const [, capped] = world({ limit: counter().limit });
  assert.deepEqual(await statuses(3, () => request(), { ...storeEnv, CONTACT_RATE_LIMIT_GLOBAL_MAX: '2' }, capped), [202, 202, 429]);
});
test('the address is read from the proxy headers in one canonical form', () => {
  const address = headers => senderAddress(new Headers(headers));
  assert.equal(address({ 'x-forwarded-for': '203.0.113.7, 10.0.0.1' }), '203.0.113.7');
  assert.equal(address({ 'x-forwarded-for': ' 203.0.113.7 ' }), '203.0.113.7');
  assert.equal(address({ 'x-real-ip': '198.51.100.9', 'x-forwarded-for': '203.0.113.7' }), '198.51.100.9', 'x-real-ip goes first');
  assert.equal(address({ 'x-real-ip': 'garbage', 'x-forwarded-for': '203.0.113.7' }), '203.0.113.7');
  assert.equal(address({ 'x-forwarded-for': '::ffff:203.0.113.7' }), '203.0.113.7');
  // One IPv6 customer owns a whole /64: every address in it is the same sender.
  for (const value of ['2001:db8:12:3400::1', '2001:0DB8:0012:3400:ffff:ffff:ffff:ffff', '2001:db8:12:3400:1:2:3:4']) {
    assert.equal(address({ 'x-forwarded-for': value }), '2001:db8:12:3400::/64', value);
  }
  assert.equal(address({ 'x-forwarded-for': '2001:db8::1' }), '2001:db8:0:0::/64');
  assert.equal(address({ 'x-forwarded-for': '::1' }), '0:0:0:0::/64');
  assert.notEqual(address({ 'x-forwarded-for': '2001:db8:12:3401::1' }), '2001:db8:12:3400::/64');
});
test('the address never reaches the database in the clear: only a keyed hash that the salt changes', async () => {
  const limiter = counter();
  const [calls, transport] = world({ limit: limiter.limit });
  const v6 = '2001:db8:12:3400::1';
  for (const ip of ['203.0.113.7', v6]) {
    assert.equal((await handleContact(from(ip, full, { 'user-agent': 'TestAgent/1.0' }), storeEnv, transport)).status, 202);
  }
  for (const call of [...calls.limiter, ...calls]) {
    assert.doesNotMatch(`${call.url} ${JSON.stringify(call.payload)}`, /203\.0\.113\.7|2001:db8|TestAgent/i);
  }
  for (const id of limiter.rows.keys()) assert.match(id, /^(global|ip:[0-9a-f]{64})\|\d+$/);
  const [first, second] = calls.limiter;
  assert.match(first.payload.p_key, /^[0-9a-f]{64}$/);
  assert.notEqual(first.payload.p_key, second.payload.p_key);
  assert.deepEqual(Object.keys(first.payload), ['p_key', 'p_limit', 'p_window_seconds', 'p_global_limit', 'p_global_window_seconds']);
  assert.equal(first.method, 'POST');
  assert.equal(first.headers.apikey, 'service-key');
  assert.equal(first.headers.Authorization, 'Bearer service-key');
  // Keyed, not a bare hash: without the secret the 2^32 IPv4 addresses cannot be tried against a stored key.
  const headers = new Headers({ 'x-forwarded-for': '203.0.113.7' });
  assert.notEqual(first.payload.p_key, sha('203.0.113.7'));
  assert.equal(first.payload.p_key, senderKey(headers, 'service-key'), 'without a salt the service role key is the secret');
  const salted = rateLimitConfig({ ...storeEnv, CONTACT_RATE_LIMIT_SALT: 'a-long-random-server-secret' });
  assert.equal(salted.secret, 'a-long-random-server-secret');
  assert.notEqual(senderKey(headers, salted.secret), first.payload.p_key);
  assert.equal(rateLimitConfig({ ...storeEnv, CONTACT_RATE_LIMIT_SALT: 'short' }).secret, 'service-key', 'a salt under 16 characters is ignored');
});
test('the conversions api, the thanks flow and the stored lead are untouched by an allowed submission', async () => {
  const limiter = counter();
  const [calls, transport] = world({ limit: limiter.limit });
  const response = await handleContact(metaRequest(), { ...metaEnv, ...storeEnv }, transport);
  assert.equal(response.status, 202);
  assert.match((await response.json()).message, /^Tu consulta fue aceptada/);
  assert.deepEqual(calls.map(call => call.url.split('?')[0]), ['https://project.supabase.co/rest/v1/leads', 'https://api.resend.com/emails', 'https://project.supabase.co/rest/v1/leads', 'https://graph.facebook.com/v26.0/123456789012345/events']);
  assert.equal(calls.at(-1).payload.data[0].user_data.client_ip_address, '203.0.113.7');
});
test('migration 0011 keeps the counter private: row level security, no policy, no grant to anon or authenticated', () => {
  const sql = readFileSync(new URL('../supabase/migrations/0011_contact_rate_limit.sql', import.meta.url), 'utf8').toLowerCase();
  assert.match(sql, /alter table public\.contact_rate_limits enable row level security/);
  assert.doesNotMatch(sql, /create policy/);
  assert.match(sql, /revoke all on public\.contact_rate_limits from public, anon, authenticated/);
  assert.match(sql, /revoke all on function public\.contact_rate_limit_hit\(text, integer, integer, integer, integer\) from public, anon, authenticated/);
  assert.doesNotMatch(sql.replace(/--.*$/gm, ''), /grant[^;]*\bto\b[^;]*\b(anon|authenticated|public)\b/);
  assert.match(sql, /security invoker\s+set search_path = ''/);
  assert.match(sql, /check \(key ~ '\^\(global\|ip:\[0-9a-f\]\{64\}\)\$'\)/);
  assert.match(sql, /delete from public\.contact_rate_limits where window_start </);
  assert.doesNotMatch(sql, /\binet\b|ip_address|user_agent/);
});
