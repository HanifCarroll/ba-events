# Copy for the BA Eventos Instagram formats

Hermes wrote this text and Hanif's rules apply to it. Commit it word for word. Change a line only when the code shows it's untrue, and say which line in the PR. Placeholders are in `{braces}`.

## Shared pieces

- **Weekday and month names** are Spanish. A weekday is capitalized at the start of a kicker or a caption line ("Viernes 20"). Month names are always lowercase ("20 al 22 de noviembre").
- **Number words** for counts at the start of a sentence: Dos, Tres, Cuatro, Cinco, Seis, Siete, Ocho. In English: Two, Three, Four, Five, Six, Seven, Eight. For headlines that begin with a count, use the digit ("6 planes independientes para este finde"), since a digit reads faster on a cover.
- **Kicker on event cards and frames:** "{Weekday} {d} · {time}" (carousels and the Reel) and "Hoy · {time}" (Hoy), followed by " · {Tipo}" when the catalog has an event kind (e.g. "Viernes 20 · 21:00 · Teatro", "Hoy · 21:00 · Música"). Kickers are set in caps by CSS, not typed in caps.
- **Date range:**
  - Same month: "{d1} al {d2} de {mes}" ("20 al 22 de noviembre").
  - Across two months: "{d1} de {mes1} al {d2} de {mes2}" ("28 de noviembre al 4 de diciembre").
- **Time:**
  - 24-hour "HH:MM" ("21:00").
  - When the catalog has an end time on the same day: "{HH:MM} a {HH:MM}" ("11:00 a 16:30").
- **Price pill:**
  - "Gratis" when the event is free.
  - The recorded price, formatted "$15.000" (dot thousands, no decimals). If intake identified it as advance purchase only, write "Anticipada $15.000".
  - "A la gorra" when the catalog says pay what you want.
  - No pill when the price is unknown.
  - Never print a price range or a guess.
- **Card description:** the first sentence of the catalog's Spanish summary when that sentence is 90 characters or fewer. Otherwise there's no description line.
- **Tag line on a card:** "@{handle}" in the footer, plus a real Instagram tag on the image, using the same handle.
- **When the handle is the posting account, not the venue's own:** don't present it as the venue.
  - Caption line: "{Weekday} {d}, {time}. {Title} en {Venue}, {Barrio}. {Price}. Vía @{handle}." For Gratis, drop the price part: "{Weekday} {d}, {time}. {Title} en {Venue}, {Barrio}. Vía @{handle}."
  - Card and frame footer: "Vía @{handle}" instead of "@{handle}".
- **Closing slide** (carousels):
  - Headline: "¿A cuál vas?"
  - Body (Este finde): "Comentá tu barrio y te pasamos más planes, o guardá este post para el finde."
  - Body (Gratis): "Comentá tu barrio y te pasamos más planes gratis, o guardá este post."
  - Line above the button: "Filtrá por barrio, día o precio, gratis y sin registrarte:"
  - Button (Este finde): "baeventos.com/agenda/fin-de-semana"
  - Button (Gratis): "baeventos.com/agenda/gratis"
  - Footer: "Link en la bio"
  When the catalog window has at least 3 more qualifying events (`{extra}`), the line above the button becomes `"Hay {extra} planes más para este finde. Filtrá por barrio o precio:"` (or `"Hay {extra} planes más gratis esta semana. Filtrá por barrio o precio:"` for Gratis).
- **The English caption line is removed** from every format. Instagram is Spanish only.

## 1. Hoy (a story every day, 1080 × 1920 frames)

**Cover frame**
- Kicker: "Hoy · {Weekday} {d} de {mes}"
- Headline: "{N} planes para esta noche"
- Footer: "baeventos.com"

**One frame per event**
- Counter: "{i}/{N}"
- Kicker: "Hoy · {time}"
- Title
- Description line (the shared rule; none when the first sentence is over 90 characters)
- Venue name
- Barrio
- Price pill
- Footer: "@{handle}" (or "Vía @{handle}") on the left and "baeventos.com" on the right

**Closing frame**
- Headline: "Más planes para hoy"
- Body: "Respondé con tu barrio y te pasamos más planes, o entrá gratis y sin registrarte."
- Footer: "baeventos.com/agenda/hoy"

When the catalog window has at least 2 more qualifying events (`{extra}`), the headline becomes `"Hay {extra} planes más para hoy"`.

Stories have no caption.

## 2. Este finde (a carousel every Thursday, 1080 × 1350)

**Cover**
- Kicker: "{date range Friday to Sunday}"
- Headline: "{N} planes independientes para este finde"
- Footer: "Deslizá →"

**Event cards:** counter, kicker, title, description line, venue, barrio, price pill, footer "@{handle}" (or "Vía @{handle}").

**Closing slide:** the shared closing slide, Este finde body.

**Caption**

```
Qué hacer este finde en Buenos Aires: {N} planes de cultura independiente, {date range}.

{one line per event, with a blank line between events}

Guardá este post para el finde, mandáselo a quien te acompañe o comentá tu barrio para más planes.

Mirá la agenda completa en baeventos.com/agenda/fin-de-semana (link en la bio).

#BuenosAires #CulturaIndependiente #AgendaCultural
```

When the catalog window has at least 3 more Agenda-visible qualifying events (`{extra}` out of `{M}`), the link line becomes `"Elegimos {N} de los {M} planes de este finde. Mirá los otros {extra} en baeventos.com/agenda/fin-de-semana (link en la bio)."` (or `"Hay {extra} planes más para este finde en baeventos.com/agenda/fin-de-semana (link en la bio)."` when a featured pick has no image).

Event lines keep today's form, with " · {Tipo}" right after the time when the catalog has an event kind: "{Weekday} {d}, {time} · {Tipo}. {Title} en @{handle}, {Barrio}. {Price}." (or "{Weekday} {d}, {time}. ..." when unset). End it at the barrio when there's no price pill. When there's no handle, write the venue name instead of "@{handle}". Prices in the caption read like the pill ("Gratis.", "$15.000.", "Anticipada $15.000.", "A la gorra.").

## 3. Gratis esta semana (a carousel every Monday, 1080 × 1350)

**Cover**
- Kicker: "{date range Monday to Sunday}"
- Headline, on two lines, the first much larger: "Gratis" and "{N} planes esta semana"
- Footer: "Deslizá →"

**Event cards:** the same as Este finde; the pill always reads "Gratis".

**Closing slide:** the shared closing slide, Gratis body.

**Caption**

```
Qué hacer gratis en Buenos Aires esta semana: {N} planes de cultura independiente, {date range}.

{one line per event, with a blank line between events}

Guardá este post para la semana, mandáselo a quien te acompañe o comentá tu barrio para más planes gratis.

Mirá la agenda gratis completa en baeventos.com/agenda/gratis (link en la bio).

#BuenosAires #CulturaIndependiente #EntradaGratis
```

When the catalog window has at least 3 more Agenda-visible qualifying events (`{extra}` out of `{M}`), the link line becomes `"Elegimos {N} de los {M} planes gratis de esta semana. Mirá los otros {extra} en baeventos.com/agenda/gratis (link en la bio)."` (or `"Hay {extra} planes gratis más esta semana en baeventos.com/agenda/gratis (link en la bio)."` when a featured pick has no image).

Each event line reads "{Weekday} {d}, {time}. {Title} en @{handle}, {Barrio}." The price is left out, because every event in the post is free.

## 4. Este finde Reel (a Reel every Friday, 1080 × 1920 video)

The Reel shows the same events as that weekend's Este finde carousel.

**Cover card**
- Kicker: "{date range Friday to Sunday}"
- Headline: "{N} planes para este finde en CABA"

**One card per event**
- Kicker: "{Weekday} {d} · {time}"
- Title
- Venue name
- Barrio and price pill on one line

**Closing card**
- Headline: "Encontrá más planes"
- Button: "baeventos.com/agenda/fin-de-semana"
- Footer: "Comentá tu barrio · Link en la bio"

When the catalog window has at least 3 more qualifying events (`{extra}`), the closing headline becomes `"{extra} planes más este finde"`.

The event cards have no description line, no handle, and no "baeventos.com" footer. The caption carries the handles.

**Caption:** the Este finde caption, word for word, with the track's credit line (when it has one) on its own line after the link line, before the hashtags, with a blank line on each side. Of the current tracks, only "Intención" by Sapajou (CC BY 3.0) needs a credit.

## Publisher Review in Slack

A fix alert opens with `⚠️ *{Field} on “{event title}” ({weekday month day}) looks wrong*. {triage}`. It gives the current finding and suggested fix, says what the publisher did with the post, and shows the Event Listing and Source Links with at most one short quote per source. Its last line points Hermes to the private details file. Post-wide issues name the Social Format instead of an event. Review replies show only open questions for Hanif and Catalog Corrections visible on rebuilt cards. An open question gives the card text and the outcome of ✅ or ❌. A correction starts `Changed: {event}: {what changed} ({why}).` Each item has at most one source link labeled by site, with a short quote if available. Use the BA Eventos Event Listing only when no public source exists. Correct findings stay private.

## Slack preview message (in English, for Hanif)

When a revision needs approval, the preview goes to #alerts by default as a new top-level message, with every frame or slide attached in order:

```
📸 *Hoy story for today*: react ✅ by 17:00 to publish it, or ❌ to skip it.
```

Use these format names in the message: "Hoy story", "Este finde carousel", "Gratis esta semana carousel", and "Este finde Reel". Use `today` for Hoy and weekday and date ranges for other formats. For auto mode say `it goes out at {time} unless you react ❌.` For a review hold keep the approval instruction and add one line about what the review still needs. Keep the caption for formats that have one.

A Reel's preview attaches the video instead of frames, and its message ends with a line naming the track:

```
Music: "{title}" by {artist}.
```

Once the post is published, reply in that message's thread with "Posted: {permalink}". If a draft is skipped, reply with "Skipped: {reason}". Use one of these reasons:
- "you reacted ❌"
- "no ✅ by {HH:MM}"
- "only {n} events qualified"
- "not published by {HH:MM}" (approved, but nothing could go out before the deadline: 19:00 for Hoy, the cutoff for a carousel)

When Hermes records a decision at Hanif's request, reply once in the current preview thread:
- Approval: "Aprobado por Hermes a pedido de Hanif."
- Veto: "Descartado por Hermes a pedido de Hanif." (instead of "Skipped: you reacted ❌")

If an event in an approved draft is cancelled before the post goes out, the draft is held, not published, and the thread gets "Held: {title} was cancelled. Ask Hermes to regenerate it."

If an event in the draft is no longer marked in scope, the thread gets "Held: {title} is no longer marked in scope. Ask Hermes to regenerate it."

If an event in the draft has already happened by the time the post would go out (it has ended, or it has started and has no end time), the draft is held the same way, and the thread gets "Held: {title} has already happened. Ask Hermes to regenerate it."

## Threads

Threads posts use a short conversational hook, 2–3 highlight lines (without an external link in the root post), and an open question to invite replies. When R2 is configured, the publisher attaches Slide 1's rendered event card (`IMAGE` post). Immediately after publishing the root post, it publishes a self-reply carrying the matching `baeventos.com/agenda/*` link card so links don't limit root distribution. Topic tags rotate using the lead event's kind (`Música en Vivo`, `Teatro Independiente`, `Cine Independiente`, `Arte Buenos Aires`, `Ferias Buenos Aires`, `Literatura`, `Danza`, `Cultura Buenos Aires`, or `Buenos Aires`).

Hoy (rotates across 3 daily hooks by calendar day, 2 highlights):
```
¿Sin plan para hoy en Buenos Aires?

• {HH:MM} · {tipo} · {título} — {venue} ({barrio}, {precio})

¿Por qué barrio salís hoy? Comentá y te pasamos más planes.
```

Este finde (`{día}` is Vie, Sáb, or Dom, up to 3 highlights across distinct days):
```
Planes independientes para este finde en Buenos Aires:

• {día} {HH:MM} · {tipo} · {título} — {venue} ({barrio}, {precio})

¿A cuál vas? Comentá tu barrio si buscás algo más cerca.
```

Gratis esta semana (`{día}` is Lun–Dom; no price label; up to 3 highlights):
```
Para salir sin gastar esta semana en Buenos Aires (entrada gratis):

• {día} {HH:MM} · {tipo} · {título} — {venue} ({barrio})

¿Conocés otro plan gratis esta semana? Sumalo abajo.
```

Use `Visita guiada` for a scheduled guided visit. When the catalog has no `event_kind`, omit ` · {tipo}`. Self-reply link text:
- Hoy: `Toda la agenda de hoy filtrada por barrio y precio: baeventos.com/agenda/hoy` (or `Hay {extra} planes más para hoy filtrados por barrio y precio: baeventos.com/agenda/hoy`).
- Este finde: `Toda la agenda del finde filtrada por barrio y precio: baeventos.com/agenda/fin-de-semana` (or `Hay {extra} planes más para este finde filtrados por barrio y precio: baeventos.com/agenda/fin-de-semana`).
- Gratis: `Lista completa de planes gratis de esta semana: baeventos.com/agenda/gratis` (or `Hay {extra} planes gratis más esta semana: baeventos.com/agenda/gratis`).

In Slack show the exact Threads text once under `*Threads post*`. Use one verdict naming both destinations when they share a gate. Keep both deadlines if they differ. If only one destination needs approval, name it and its deadline first. Give the other destination's instruction separately in English. Keep the Instagram caption, labeled when Threads leads. If Instagram already has a preview, direct Hanif to the earlier preview to approve it. A ❌ on either preview still stops any unsent publication.

On an Instagram rebuild after Threads has published, say `The earlier version already went out on Threads.` instead of showing that text again. If the send is still unclear, Threads was skipped or failed, or the Threads cutoff has passed without a publish, omit the Threads section.

Outcome replies in the original preview's thread:
- `Threads: publicado {permalink}`
- `Threads: omitido, no se publicó antes de las {HH:MM}.`
- `Threads: omitido, reaccionaste ❌.`
- `Threads: retenido, {title} cambió (se canceló, ya pasó o salió de la agenda).`
- `Threads: falló ({short reason}). Hermes lo revisa.`
