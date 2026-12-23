# Devtecia website

Next.js website with a contact form at `/hablemos`.

## Local setup

1. Install the project dependencies with `npm install`.
2. Copy `.env.example` to `.env.local` and configure the server-only values.
3. Run `npm run dev` and visit `/hablemos`.

| Variable | Purpose |
| --- | --- |
| `RESEND_API_KEY` | Resend API credential; never expose it to the browser. |
| `CONTACT_FROM_EMAIL` | Sender address on a domain verified in Resend, optionally `Devtecia <address@domain>`. |
| `NEXT_PUBLIC_SUPABASE_URL` + `SUPABASE_SERVICE_ROLE_KEY` | With both set, every accepted contact is stored in the `leads` table before the email. The service role key is server-only. |

The recipient is fixed server-side to `info@devtecia.com`. The visitor's email is the reply-to address. Missing email configuration returns an unavailable error, not success, unless the contact was stored (see below). Restart the server after changing environment variables.

## Dónde quedan los contactos

Cada envío válido del formulario se **guarda primero** en la tabla `leads` de Supabase y **después** se envía el correo a `info@devtecia.com`. El equipo los ve y les hace seguimiento en el panel interno, en **Contactos** (`/admin/leads`): lista por fecha con origen (campaña y ángulo), estado (`nuevo`, `contactado`, `propuesta`, `ganado`, `descartado`), nota interna y estado del correo.

| Guardado | Correo | Qué ve el visitante | Qué queda |
| --- | --- | --- | --- |
| Sí | Aceptado | Éxito | Fila con correo **Enviado**. |
| Sí | Falla o no responde a tiempo | Éxito: el contacto está a salvo | Fila con correo **Falló** y un aviso en `/admin/leads`. Nadie recibió el correo: hay que responderle desde el panel. |
| No | Aceptado | Éxito, como antes | Solo el correo, y un aviso `[leads] lead not saved` en el log del servidor (sin datos personales). |
| No | Falla | El mismo error de antes (502 / 504) | Nada: el visitante conserva sus campos para reintentar. |

- **Sin Supabase configurado** (falta `NEXT_PUBLIC_SUPABASE_URL` o `SUPABASE_SERVICE_ROLE_KEY`) no se guarda nada y el formulario se comporta exactamente como antes. Lo mismo ocurre mientras la migración `0010_leads.sql` no esté aplicada: el guardado falla y solo queda el correo (ver `supabase/README.md`).
- **Sin Resend configurado** pero con el contacto guardado, el visitante ve éxito y la fila queda con correo **No configurado**.
- **Tiempo de espera.** El guardado tiene su propio límite corto (2,5 s) y sale del mismo límite total de 8 s, así que el visitante nunca espera más que antes; al correo siempre le queda al menos la mitad. Si el guardado se corta por tiempo se trata como no guardado, aunque la fila pudo haber quedado escrita. El estado del correo se anota después de responder al visitante (`after` de Next.js); si esa anotación falla, la fila queda como **Sin confirmar**. Un correo que no respondió a tiempo se marca **Falló** aunque Resend pudo haberlo entregado.
- **Qué se guarda.** Nombre, email, teléfono, empresa, interés, mensaje, idioma y el origen (UTM, `fbclid`/`gclid`, ángulo, referrer y página de llegada: lo mismo que ya llegaba en el correo). **No se guarda IP ni user agent.** Solo los usuarios activos del panel pueden leer los contactos, y solo pueden cambiar el estado y la nota; lo que escribió el visitante no se edita. El sitio escribe con la clave de servicio, que nunca llega al navegador.
- **Política de tratamiento de datos.** Antes de pautar, la política publicada (`NEXT_PUBLIC_PRIVACY_URL`) debe decir que los datos del formulario **se almacenan** (no solo que se envían por correo), con qué fin (responder y hacer seguimiento a la consulta), quién los ve y cómo pedir su corrección o eliminación. Hoy no hay borrado desde el panel ni plazo automático de retención: una solicitud de eliminación se atiende a mano en Supabase.
- La medición no cambió: el `Lead` de la Conversions API sigue saliendo solo cuando Resend acepta el correo. Si el contacto se guardó pero el correo falló, el visitante llega a `/gracias` y el Pixel del navegador sí cuenta el lead (con consentimiento); el servidor no lo envía.

La lógica vive en `lib/lead-store.mjs` (guardado) y `lib/contact.mjs` (orden y resultados).

## Campañas de redes sociales

La home incluye el formulario justo después de "El punto de partida" (`#hablemos`); `/hablemos` sigue existiendo para enlaces directos y también abre con el diagnóstico sin costo (en celular, el formulario va antes de la animación y los pasos). Todos los botones de la home suben a ese formulario.

**Orden de la home.** Hero, puntos de partida, formulario, casos, servicios, productos, proceso, preguntas y cierre: la prueba (casos) va antes de la lista de servicios. El menú y el pie siguen ese orden; un test lo vigila.

**Hero en celular.** Hasta 600 px de ancho no se descarga el video: el hero muestra un fotograma fijo y apaisado (`/videos/devtecia-hero-poster.jpg`). El elemento de video solo se crea en pantallas más anchas y sin movimiento reducido (`app/components/hero-media.tsx`).

**Un anuncio por ángulo.** Las tres tarjetas de "El punto de partida" son tres ángulos. Cada anuncio apunta a su URL y la página llega con esa opción elegida y esa tarjeta resaltada:

| Ángulo | Opción preseleccionada | URL del anuncio |
| --- | --- | --- |
| `excel` (si todo vive en Excel) | Salir de Excel (`operations`) | `https://www.devtecia.com/?a=excel&utm_source=meta&utm_medium=paid_social&utm_campaign=NOMBRE&utm_content=ANUNCIO` |
| `tareas` (si repites tareas cada día) | Automatizar tareas repetidas (`automation`) | `...?a=tareas&...` |
| `medida` (si el software te obliga a adaptarte) | Un software a mi medida u otra cosa (`other`) | `...?a=medida&...` |

Las opciones del formulario repiten las palabras del anuncio; los valores que se guardan (`operations`, `automation`, `integrations`, `other`) no cambiaron, así que los informes por interés siguen siendo comparables. El correo interno y `/admin/leads` todavía muestran los nombres anteriores de esas opciones (`lib/contact.mjs`, `lib/admin/leads-input.ts`).

**Titular por ángulo.** Con `?a=excel|tareas|medida` el hero muestra el titular y la descripción de ese ángulo (`hero.angles` en `app/i18n/es.ts` y `en.ts`); sin ángulo, o con uno que no existe, queda el de siempre. No se cambia en el navegador: `next.config.mjs` reescribe `/?a=<ángulo>` (y `/en?a=<ángulo>`) a la página estática `/a/<ángulo>`, así el titular del anuncio ya viene en el HTML y no hay salto al cargar. Esas páginas declaran como canónica la home, que sigue siendo estática y no cambia. Si agregas un ángulo, va en `ANGLES` (`lib/campaign.ts`), en `hero.angles` de ambos idiomas y en la regla de `next.config.mjs` (un test avisa si no coinciden).

**Llamada a la acción.** El botón principal (menú, hero, cierre y barra fija del celular) ofrece el diagnóstico sin costo. No se muestran precios. Con `NEXT_PUBLIC_WHATSAPP_NUMBER` configurado aparece además un botón de WhatsApp en el hero (en lugar del enlace a productos) y uno compacto en la barra fija; sin número no aparece ninguno.

Convención de UTM: `utm_source` = `meta` / `google` / `linkedin`; `utm_medium` = `paid_social` / `cpc`; `utm_campaign` = nombre de la campaña; `utm_content` = identificador del anuncio. El origen (UTM, `fbclid`/`gclid`, ángulo, referrer y página de llegada) se guarda en la pestaña del visitante y llega en el email de cada consulta, bajo "Origen".

**Medición.** Meta Pixel, GA4 y Google Ads solo se instalan si configuras `NEXT_PUBLIC_META_PIXEL_ID` / `NEXT_PUBLIC_GA_ID` / `NEXT_PUBLIC_GOOGLE_ADS_ID` (ver `.env.example`; hay que volver a desplegar). El evento `Lead` (Meta) y `generate_lead` (GA4) se dispara **solo cuando el servidor acepta el envío**, nunca al hacer clic: el formulario deja una marca de un solo uso en `sessionStorage` (`devtecia_lead_pending`) y lleva al visitante a `/gracias` (`/en/thanks`) conservando los parámetros UTM; esa página cuenta el lead una vez, solo con consentimiento. Recargarla o visitarla directamente no cuenta otro lead. Para objetivos por URL, usa esa ruta. El botón de WhatsApp (`NEXT_PUBLIC_WHATSAPP_NUMBER`) dispara `Contact` y `whatsapp_click`. Antes de pautar: publicar la política de tratamiento de datos y poner su URL en `NEXT_PUBLIC_PRIVACY_URL`.

**Meta Conversions API.** Si además configuras `META_CAPI_TOKEN` (solo servidor, nunca con `NEXT_PUBLIC_`), el servidor envía a Meta el mismo `Lead` justo después de que Resend acepta el correo, para recuperar los leads que el Pixel pierde por bloqueadores o iOS. Se envía **solo si el visitante aceptó las cookies de medición**; quien rechazó no se mide por ningún lado. El formulario genera un `event_id` por envío que comparten el Pixel (en `/gracias`) y el servidor, así Meta los deduplica y cuenta un solo lead. El email y el teléfono viajan solo como hash SHA-256; también se envían `_fbp`/`_fbc` (o `fbc` armado desde `fbclid`), IP y user agent. El envío ocurre después de responder al visitante (`after` de Next.js) con un límite de 2 s, y si falla solo deja un aviso en el log del servidor. Para probar, pon el código de **Test events** en `META_TEST_EVENT_CODE` y quítalo después; `META_GRAPH_VERSION` cambia la versión de la Graph API (por defecto `v26.0`). La lógica vive en `lib/meta-capi.mjs`.

**Google Ads.** Con `NEXT_PUBLIC_GOOGLE_ADS_ID` (`AW-…`) y `NEXT_PUBLIC_GOOGLE_ADS_LEAD_LABEL`, `/gracias` dispara la conversión de Google Ads (`gtag('event', 'conversion', { send_to: 'AW-…/etiqueta', transaction_id })`) una sola vez, con el mismo `event_id` del Pixel y la CAPI como `transaction_id` para que Google no cuente duplicados. Ambos valores salen de Google Ads: **Objetivos > Conversiones > Resumen >** la acción de conversión **> Configuración de la etiqueta > Usar la etiqueta de Google**; en el fragmento del evento, `send_to: 'AW-123456789/AbC…'` trae el ID antes de la barra y la etiqueta después. Opcional: `NEXT_PUBLIC_GOOGLE_ADS_WHATSAPP_LABEL` para una acción secundaria por clic en WhatsApp. Google Ads cuenta como medición: activa el aviso de cookies y solo carga tras aceptar; comparte `gtag.js` con GA4 si ambos están configurados. **Conversiones avanzadas:** si el visitante ya había aceptado al enviar el formulario, el navegador calcula el SHA-256 del email (minúsculas, sin espacios; sin puntos en Gmail) y del teléfono (solo si viene con `+` e indicativo, formato E.164) y guarda **solo esos hashes** en la marca de un solo uso; `/gracias` los pasa con `gtag('set', 'user_data', …)` antes de la conversión. Para que Google los use hay que activar **Conversiones avanzadas** en Google Ads (Objetivos > Configuración, método “Etiqueta de Google”) y aceptar los términos de datos del cliente. Si GA4 está vinculado a Ads, no importes también `generate_lead` como conversión principal: contaría el mismo lead dos veces.

**Consentimiento.** Con algún ID configurado, el sitio muestra un aviso de cookies de medición con **Aceptar** y **Rechazar** al mismo nivel. Los scripts de Meta y GA4 se cargan en el navegador solo después de aceptar; el HTML del servidor no los incluye. La elección se guarda en `localStorage` (`devtecia_tracking_consent`: `granted` / `denied`); si no se puede leer, no se mide nada. El botón **Cookies** del pie de página reabre el aviso; rechazar después de aceptar detiene la carga desde la siguiente visita o recarga. En celular el aviso es una barra corta al pie (título, una línea del texto y los dos botones) para no tapar los botones del hero; «más» despliega el texto completo, que siempre está en la página. Plegado convive con la barra fija del botón; desplegado, la barra se aparta. Es solo presentación: plegar o desplegar no guarda ninguna elección. La lógica vive en `lib/consent.ts` y el aviso en `app/components/tracking.tsx`.

El formulario es corto: nombre, WhatsApp o teléfono, email y un mensaje de tres renglones. Ya no pide la empresa; el servidor y la tabla `leads` la siguen aceptando como dato opcional y queda vacía. El mensaje es opcional (nombre y email bastan); si se escribe, mínimo 10 caracteres. Si el envío falla y hay número de WhatsApp configurado, el error ofrece también ese canal. No se muestran precios ni plazos y no se promete tiempo de respuesta en ninguna parte, tampoco con fórmulas como "muy pronto": un test lo vigila sobre todos los textos de ambos idiomas (`tests/response-time.ts`).

## Verification

```sh
node --test tests/contact.test.mjs
npx tsx --test tests/*.test.ts
./node_modules/.bin/tsc --noEmit
npm run build
```

Tests use a mocked transport: they do not contact Resend, Supabase or Meta, send no email and store nothing. The `.mjs` server module has a colocated `.d.mts` declaration for TypeScript callers without enabling JavaScript project-wide.

## Before production

- Configure Resend account credentials and a verified sending domain outside this repository; DNS and deployment changes require authorization.
- Put `/api/contact` behind a production rate-limiting/abuse-control gate at the hosting edge. This implementation does not claim distributed rate limiting. Origin checks and a honeypot are defense-in-depth, not authentication or bot protection.
- Verify the hosting proxy preserves the public request URL origin. The endpoint rejects absent or mismatched Origin headers.
- Apply migration `0010_leads.sql` (see `supabase/README.md`) and confirm `NEXT_PUBLIC_SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` are set in hosting; then send one real test contact and check it appears in `/admin/leads`. Lead storage has only been tested with a mocked database.
- Run an authorized end-to-end email check and browser accessibility/mobile QA. No live email delivery has been verified locally.

An accepted response means the contact was stored in `leads`, or Resend returned an email ID, or both; it does not guarantee inbox delivery. Timeouts have an uncertain delivery outcome, and manually retrying may create duplicates (also duplicate rows in `leads`). There is no automatic email retry. Contacts are stored in Supabase once migration `0010_leads.sql` is applied (see "Dónde quedan los contactos"); no sensitive application logging is added. Supabase, Resend and hosting retention must be reviewed for production data handling, and the published data policy must state that contacts are stored. Submitted details are used to respond to the inquiry, not to enroll visitors in marketing.

API reference: https://resend.com/docs/api-reference/emails/send-email
