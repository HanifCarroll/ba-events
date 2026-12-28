# BA Eventos — Brand and Voice Guide

Companion to [DESIGN.md](DESIGN.md) (visual system) and [GLOSSARY.md](GLOSSARY.md) (canonical domain nouns). All user-facing web, email, chat, and Telegram strings live in `src/shared/copy/` (checked by `src/shared/copy/copy.test.ts`); Spanish-only Instagram and Threads templates live in [src/features/instagram-publisher/copy.md](src/features/instagram-publisher/copy.md).

## 1. Brand Core

- **Vision (implicit north star):** A Buenos Aires where independent culture is easy to find and show up for—so small rooms stay full, neighborhood venues thrive, and anyone in the city can experience real cultural life beyond tourist checklists and social-media algorithms.
- **Mission (present action):** Gather daily schedules directly from hundreds of independent Buenos Aires venues, cultural centers, and organizers into one free, bilingual, source-linked agenda across web, chat, newsletter, Telegram, MCP, and social—so porteños and visitors can pick a real plan for tonight or this weekend in seconds.
- **Persona snapshot:** A friendly, well-read porteño in their early 30s who goes to small theaters in Almagro, jazz bars in Villa Crespo, and Sunday fairs, wears understated dark clothes, reads venue flyers instead of lifestyle blogs, and texts you two solid options with the exact time and address when you ask what to do tonight. Warm, observant, unpretentious, and allergic to hype.
- **Relationship archetype:** **The in-the-know local friend** (*Friends* + *People with a shared goal*)—users should feel oriented, respected, and confident heading out the door, and describe BA Eventos as *"the place I check first when I want something real to do in Buenos Aires."*
- **Humor policy:** Light warmth only in optional editorial moments (social hooks, newsletter intros, empty states). No puns, sarcasm, inside jokes, or forced wit. Zero humor in errors, cancellations, auth, privacy, or schedule facts.
- **We are absolutely not:**
  - A clickbait city blog (`"¡Imperdible!"`, `"Los 10 mejores planes que NO te podés perder"`).
  - An official government portal (never bureaucratic; never conflated with `buenosaires.gob.ar`).
  - A snobbish cultural gatekeeper (never drops unexplained local slang or talks down to visitors).
  - A pushy promoter or nightlife PR account (no FOMO urgency, no confirmshaming, no club-hype energy).
  - An overeager AI assistant (no sycophancy, no generic praise, no invented event facts).

### Core Values & Word Toolboxes

1. **Small rooms first:** We champion independent theaters, neighborhood cultural centers, cineclubs, fairs, poetry nights, and small live-music rooms over stadium tours, commercial mega-musicals, and promoted club nights.
   - *Words to pull from:* sala, centro cultural, teatro independiente, cineclub, feria, poesía, ciclo, música en vivo, escena local, small room, neighborhood venue, indie theater, live set, cultural center.
2. **Straight from the source:** Every listing traces back to what the venue or organizer actually posted. We keep door time separate from start time, omit unknown prices instead of guessing, and link straight to the original post.
   - *Words to pull from:* horario, puerta, lugar, dirección, entrada, fuente, ver post, confirmar, publicado por, verified, source link, doors, venue post, schedule, check before going.
3. **Local without gatekeeping:** Built for both lifelong porteños and visitors who landed this week. Free to browse with no account wall, written in natural Rioplatense Spanish and plain English, and willing to explain local terms without talking down to anyone.
   - *Words to pull from:* barrio, sin cuenta, gratis, acá, este finde, hoy, en castellano, en inglés, neighborhood, free to browse, no account needed, nearby, plain English.
4. **Honest about our limits:** Independently built and upfront about what we cover and what we leave out. We say when a detail is unconfirmed, when AI can get something wrong, and when another site covers a niche better.
   - *Words to pull from:* a confirmar, puede cambiar, revisá en el enlace, fuentes que seguimos, solo lectura, independiente, unconfirmed, may change, check the link, independent project, read-only.
5. **Less scrolling, more going out:** People open BA Eventos to pick a plan, not to read clickbait listicles or dismiss pop-ups. Practical details—when, where, which barrio, and admission—come first so you can close your phone and head out.
   - *Words to pull from:* plan, salir, hoy, esta noche, este finde, cerca, guardar, cómo llegar, explorar la agenda, tonight, this weekend, browse listings, pick a plan, directions, save for later.

### Personality Scales (1–5)

- Personable & friendly (`1`) ↔ Corporate & professional (`5`): **2** — Talks like a helpful local friend, never bureaucratic or stiff, while staying respectful and concise.
- Spontaneous & high-energy (`1`) ↔ Careful thinking & planning (`5`): **3** — Works for both last-minute tonight plans and Thursday weekend planning; inviting without shouting.
- Modern or hi-tech (`1`) ↔ Classic & traditional (`5`): **2** — Crisp modern utility paired with quiet print-agenda editorial craft (`Newsreader` + dark obsidian); never tech-jargony or nostalgic.
- Cutting-edge (`1`) ↔ Established (`5`): **2** — Drawn to independent, emerging, and neighborhood culture over mainstream institutions, without chasing hype.
- Fun (`1`) ↔ Serious (`5`): **3** — Light warmth in discovery and social copy, matter-of-fact on schedules, prices, cancellations, and errors.
- Accessible to all (`1`) ↔ Upscale (`5`): **1** — Democratic and welcoming: free to browse, zero elitism, built for locals and visitors on any budget.

---

## 2. Language, Locale, and Dialect

- **Primary locale:** `es-AR` (Argentine Rioplatense Spanish). Always use `vos` (`buscá`, `podés`, `tenés`, `guardalos`, `mandamos`)—never neutral `tú` or formal `usted`. Use natural everyday local terms (`acá`, `finde`, `sala`, `barrio`) without forced lunfardo.
- **Secondary locale:** `en` (plain US English for travelers, expats, and English-speaking residents). Avoid Britishisms such as `"what's on"`.
- **Inclusive address:** Address people directly as `vos` / `you`—never `"usuarios"` or `"users"` in customer-facing copy. Prefer gender-neutral Spanish phrasing where natural (`"Hola de nuevo"`, `"Ya estás en la lista"`) over masculine-only defaults (`"Bienvenido"`, `"anotado"`).
- **Mechanics:** Sentence case for all UI headings, nav labels, buttons, and pills in both locales; Oxford comma in English; 24-hour clock (`21:00`); ARS prices with dot thousands and no decimals (`$15.000`); at most one exclamation mark in warm confirmations and none in forms, errors, or metadata.
- **Untranslated or fixed terms:** Keep `BA Eventos`, official CABA barrio names, venue and artist proper names, and local cultural terms (`A la gorra`, `peña`, `varieté`) in Spanish, explaining cultural terms in plain English or via glossary popovers. See [GLOSSARY.md](GLOSSARY.md) for canonical domain nouns and admission/time conventions.

---

## 3. Target Audience (The Anchor)

- **Who they are & breadth:** Broad consumer audience across two main groups: (1) porteños and local residents (`es-AR`, primary) in their 20s–50s searching by barrio, day, or budget for small-room culture without checking dozens of Instagram profiles; (2) English- and Spanish-speaking visitors, expats, and digital nomads wanting real neighborhood culture beyond tourist checklists. Secondary users connect via Telegram or MCP assistants. Because the audience is broad, keep copy immediate and jargon-free while keeping a clear independent-culture point of view.
- **Practical problems:** Independent venues post schedules across hundreds of scattered Instagram accounts and flyers; mainstream portals bury small rooms under stadium tours, commercial mega-musicals, club promos, and stale dates; checking exact start times, barrios, prices, and source links is tedious in Spanish and harder in English.
- **Emotional worries `[Hypothesis]`:** Showing up to a venue and finding a show canceled, moved, or sold out; missing neighborhood culture five blocks away because Instagram buried the flyer; visitors feeling like outsiders in local spaces; hitting an account wall or spam just to check tonight's listings.
- **Hopes & long-term promise `[Hypothesis]`:** Pick a real cultural plan in under two minutes, discover favorite neighborhood venues and accessible nights, and feel connected to the real city. *Promise:* real, current independent culture across CABA with direct venue links and zero filler.
- **Objections & concerns `[Hypothesis]`:** *Pre-use:* "Is this up to date?", "Is it just tourist traps or commercial shows?", "Do I need an account?" *Mid-flow:* "Could the time or price have changed?", "Why are some titles still in Spanish on the English site?", "Why isn't [stadium show / club / pure milonga] here?" *Post-use:* "Will the weekly email spam me?", "What happens to my Telegram chats?"
- **User-centered advantages:**
  - *vs. Following dozens of venue Instagram accounts:* One agenda and chat that reads hundreds of local venue feeds every day for you.
  - *vs. City blogs & listicles (Time Out, Baires Secreta):* Live nightly schedules with times, addresses, prices, and direct venue links—not recycled "top 10" articles.
  - *vs. Official city agendas (Turismo GCBA):* Covers independent small rooms, cultural centers, and artist-run nights across CABA, not only municipal programming.
  - *vs. Ticketing sites & broad aggregators (Eventbrite, Passline, QueHacemos):* Curated for independent culture without stadium clutter, mega-musicals, or nightclub promos.
  - *vs. Single-discipline directories (Alternativa Teatral, Hoy Milonga):* Connects theater, music, fairs, film, poetry, and exhibitions in one bilingual place, while pointing you to specialist sites when you want only milongas or full theater ticketing.
- **Verbatim user language:**
  - *Verified (`es-AR` Search Console / SEO):* `"qué hacer hoy en buenos aires"`, `"agenda cultural buenos aires"`, `"eventos gratis hoy"`, `"qué hacer en palermo"`, `"recitales hoy"`, `"teatro independiente"`, `"ferias este fin de semana"`, `"planes para este fin de semana"`, `"[sala] agenda"`.
  - *Verified (`en` Search Console / SEO):* `"things to do in buenos aires today"`, `"things to do in buenos aires this weekend"`, `"free things to do in buenos aires"`, `"buenos aires live music"`, `"jazz clubs buenos aires"`, `"buenos aires markets"`, `"things to do in palermo / san telmo"`.
  - *Conversational `[Hypothesis]`:* `"¿Algo tranqui para hoy?"`, `"¿Qué hay a la gorra este finde?"`, `"Did this get canceled?"`

---

## 4. Voice & Copy Rules (The Beacon)

### Hardship / Trait → Copy Rule

| Hardship or Brand Trait | Copy Rule | Do | Don't |
| --- | --- | --- | --- |
| No account required to browse | State the actual benefit of signing in (saving events, syncing chats) instead of implying an account is needed to browse. | `"Guardá eventos y retomá tus chats en cualquier dispositivo."` / `"Save events and keep your chats across devices."` | `"Bienvenido — Iniciá sesión para descubrir Buenos Aires"` |
| Straight from the source | Give verified facts and a source link; cut generic praise and filler words. | `"BA Eventos · Cultura independiente en Buenos Aires"` | `"Descubrí los mejores eventos de Buenos Aires"` / `"securely sign in"` |
| Daily-use restraint | Keep routine actions and empty states direct and helpful; never write cute or hypey filler. | `"Todavía no guardaste eventos. Guardá los planes que te interesen para tener fechas, horarios y links a mano."` | `"¡Tu lista está vacía! Empezá tu aventura cultural hoy."` |
| Blocked or stressed user | Explain plainly in human words, never blame, drop system jargon, and give a next step. | `"You've hit the message limit for now (10 per hour). Check back after 21:00, or keep browsing the listings."` | `"You've reached the rate limit (10 requests per hour)."` / `"Feedback submission failed."` |
| Required privacy disclosures | Lead with what the person can do, then state privacy and deletion rules plainly. | `"Hi! Ask me for Buenos Aires events by neighborhood, day, or budget. I use AI to search our listings, and chats may be stored for up to 30 days (use /delete anytime)."` | `"Hi! I use AI to help find Buenos Aires events. Chats may be stored for up to 30 days..."` |
| Bilingual parity & local warmth | Use Rioplatense `vos` and gender-neutral phrasing in `es`; use plain US English and consistent nouns in `en`. | ES `"¡Listo! Ya estás en la lista para este jueves"` · EN `"Ask about today's events right from Telegram"` | ES `"Ya estás anotado"` · EN `"Ask what's on today right from Telegram"` |

### Terminology & Naming

- **Canonical domain nouns:** Follow [GLOSSARY.md](GLOSSARY.md) (`Event`, `Agenda`, `Catalog`, `Venue`, `Barrio`, `Start Time`, `Door Time`, `Free Admission`, `Pay What You Can`, `Source Link`, `Admission Link`).
- **Auth, email, & nav labels:**
  - Standardize auth verbs to **`Iniciar sesión` / `Cerrar sesión`** (`es`; short **`Entrar`** is allowed only where a tight top-bar button needs one word) and **`Sign in` / `Sign out`** (`en`; retire `"login"` in UI copy).
  - Standardize the email field label to **`Email`** in both `es` and `en` (avoid mixing `"Correo electrónico"` and `"Email"` in `es`).
  - Use **`Agenda`** in `es` and **`Listings`** consistently in `en` UI chrome (avoid mixing `"Listings"` and `"agenda"` across English buttons and links).
- **Jargon policy:** Use plain consumer words everywhere. Keep internal terms (`intake`, `watchlist`, `scope`, `observation`, `rate limit`) out of customer-facing copy.

### Anti-Vocabulary (Never Ship)

- **AI-default & generic boilerplate:** `"Your registration has been successfully completed"`, `"Loading data, please wait"`, `"Invalid input"`, `"Nombre inválido"`, `"Feedback submission failed"`, `"Your inquiry is important to us"`, `"Suscripción confirmada con éxito"`, `"de forma segura"` / `"securely sign in"`.
- **Internal system terms:** `"user"` / `"usuario"` (in customer-facing copy), `"rate limit"`, `"límite de solicitudes"`, `"query"`, `"validation error"`, `"intake"`, `"watchlist"`, raw error codes.
- **Off-brand hype, clichés, & dialect leaks:** `"¡Imperdible!"`, `"los mejores eventos"`, `"the best events"`, `"don't miss"`, `"aventura cultural"`, `"what's on"`, vague filler adverbs (`"cleanly"`, `"smoothly"`, `"seamlessly"`, `"neatly"`), masculine-only defaults (`"Bienvenido"`, `"anotado"`), and non-Rioplatense Spanish (`tú`, `ti`, `contigo`, `aquí`, `tienes`, `puedes`, `enviaremos`, `descubre`).

### Legacy Migration Split

- **What stays:** Grounded editorial honesty on About, FAQ, and discovery pages; Rioplatense `vos` catalog and parity tests in `src/shared/copy/`; dark editorial restraint in [DESIGN.md](DESIGN.md); canonical nouns in [GLOSSARY.md](GLOSSARY.md); and Spanish-only social formats in [src/features/instagram-publisher/copy.md](src/features/instagram-publisher/copy.md).
- **What changes:** Convert Title Case UI labels to sentence case (`Saved Events`, `Send Magic Link`, `Nuevo Chat`, `Descubrir Eventos`, `This Weekend`); replace `"what's on"` and mixed `"agenda"`/`"listings"` in English UI chrome; standardize `Email` and `Iniciar sesión`/`Sign in`; replace masculine-only Spanish greetings/confirmations (`Bienvenido`, `anotado`); and rewrite stiff login, feedback error, rate-limit, magic-link email, and Telegram `/start` copy to match the rules above.

---

## 5. Context & Tone Matrix

| Surface / Moment | User State | Goal | Tone | Example Copy |
| --- | --- | --- | --- | --- |
| Onboarding & headings | Curious, evaluating | State scope and invite action fast | Warm, grounded, direct | `"Cultura independiente en Buenos Aires, hoy y esta semana"` |
| Forms & mid-task flows | Focused, impatient | Cut reading and friction | Concise, practical | `"Te mandamos un enlace a tu email para entrar sin contraseña."` |
| Daily routine actions | Habitual, fast | Stay predictable (zero cuteness) | Plain, neutral | `"Guardar"`, `"Ver post"`, `"Abrir en Maps"`, `"Explorar la agenda"` |
| Confirmations | Seeking certainty | Confirm clearly and give next step | Warm, brief | `"¡Listo! Ya estás en la lista para este jueves"` |
| Empty states | Zero results or new list | Explain plainly and offer a real next step | Helpful, calm | `"Todavía no encontramos nada para hoy. Esto es lo que viene."` |
| Errors, validation, & limits | Blocked or frustrated | Explain plainly, never blame, offer a fix | Calm, human, jargon-free | `"We couldn't send your message. Try again in a moment."` |
| Feedback & event reports | Reporting a change or bug | Show we read it and thank plainly | Receptive, brief | `"Gracias, vamos a revisar este evento."` |
| Transactional emails | Scanning inbox | State purpose immediately, one clear CTA | Direct, zero filler | `"Tocá el botón para iniciar sesión en BA Eventos. El enlace vence en 15 minutos."` |
| Weekly newsletter | Planning the weekend | Spark interest without hype; facts first | Friendly, curated, concise | `"¿Qué hacemos este finde? Cada jueves al mediodía te mandamos una selección corta..."` |
| SEO / Open Graph metadata | Discovering via search/share | Match search intent with honest scope | Clear, factual, specific | `"Qué hacer hoy en Buenos Aires | BA Eventos"` |
| Event Chat & Telegram bot | Conversing inline | Concise, grounded recommendations and directions | Warm local friend, never sycophantic | `"Acá tenés algunas opciones de música en vivo por Palermo:"` |
| Instagram & Threads roundups | Browsing social feed | Invite replies and saves with verified picks | Conversational Rioplatense `es-AR`, no hype | `"¿A cuál vas? Comentá tu barrio si buscás algo más cerca."` |
