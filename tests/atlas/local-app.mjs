import { createHash } from "node:crypto";
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import { createServer } from "node:https";
import { extname, join } from "node:path";

import { handler } from "../../dist/server/index.js";
import { homeWindow } from "../../src/features/events/lib/home-feed.ts";
import { adaptStoredMessageToCanonical } from "../../src/shared/contracts/canonical-chat.ts";
import { encodeArtworkRef } from "../../src/shared/lib/artwork-ref.ts";
import { eventByIdD1 } from "../../src/shared/lib/db/event-reads-d1.server.ts";
import { freshD1 } from "../support/d1.ts";

const names = [
  "Jam de la Esquina",
  "La casa de las mareas",
  "Recorrido por el patio de las artes",
  "Cuerdas del Sur",
  "Cine bajo el patio",
  "Club de poesía",
  "Peña del patio",
  "El río que fuimos",
  "Galería nocturna",
  "Cuarteto de bolsillo",
  "Una mesa para dos",
  "Micrófono abierto en el patio",
  "Cerámica y barrio",
  "La ciudad en viñetas",
  "Las formas del agua",
  "Sombras de verano",
  "Ronda de vinilos",
  "Retratos de barrio",
  "Sonidos del pasaje",
  "Teatro entre libros",
  "Luces de papel",
  "El patio de los cuentos",
  "Vereda sonora",
  "Manos al barro",
  "Café y grabados",
  "La noche de los títeres",
  "Bajo el puente",
  "Tinta fresca",
  "Voces del domingo",
  "Paisajes mínimos",
  "Un piano en el patio",
  "Sala abierta",
];
const venues = [
  ["Sala del Pasaje", "Almagro", "Guardia Vieja 4120"],
  ["Teatro de la Orilla", "Villa Crespo", "Malabia 980"],
  ["Patio de las Artes", "San Telmo", "México 560"],
  ["Espacio Naranjo", "Chacarita", "Fraga 620"],
];
const known = (i) =>
  `00000000-0000-4000-8000-${String(i + 1).padStart(12, "0")}`;
export const ids = {
  featured: known(0),
  limited: known(32),
  past: known(33),
  missing: known(99),
};

export async function posters(browser) {
  const labels = [...names, "Taller a puertas cerradas", "Tarde de canciones"];
  const page = await browser.newPage();
  try {
    return (
      await page.evaluate(
        (labels) =>
          labels.map((name, index) => {
            const palettes = [
              ["#351159", "#ffcd63", "#ff6493"],
              ["#e9f0df", "#20352b", "#608b74"],
              ["#f59f8c", "#491925", "#cb423c"],
              ["#141d37", "#bafaee", "#5181b8"],
              ["#ffce46", "#302730", "#e76132"],
              ["#174332", "#f0eeba", "#67ba87"],
            ];
            const [paper, ink, mid] = palettes[index % palettes.length];
            const c = document.createElement("canvas");
            c.width = 640;
            c.height = 800;
            const d = c.getContext("2d");
            d.fillStyle = paper;
            d.fillRect(0, 0, 640, 800);
            d.strokeStyle = mid;
            d.lineWidth = 9;
            d.strokeRect(26, 26, 588, 748);
            d.fillStyle = mid;
            d.strokeStyle = ink;
            d.lineWidth = 4;
            for (let j = 0; j < 7; j++) {
              d.beginPath();
              d.ellipse(
                320 + (j - 3) * 39,
                284,
                163,
                55 + j * 5,
                (j - 3) * (index % 2 ? -0.23 : 0.23),
                0,
                2 * Math.PI
              );
              if (j === 0) d.fill();
              else d.stroke();
            }
            d.fillStyle = ink;
            d.textAlign = "center";
            d.font = "bold 23px sans-serif";
            d.fillText(
              ["MÚSICA EN VIVO", "ARTES ESCÉNICAS", "CULTURA INDEPENDIENTE"][
                index % 3
              ],
              320,
              91
            );
            d.font = "bold 68px Georgia";
            const words = name.toUpperCase().split(" ");
            const lines = [""];
            for (const word of words) {
              const candidate = [lines.at(-1), word].filter(Boolean).join(" ");
              if (d.measureText(candidate).width <= 540 || lines.at(-1) === "")
                lines[lines.length - 1] = candidate;
              else lines.push(word);
            }
            lines.forEach((line, i) =>
              d.fillText(line, 320, 524 + i * 75, 540)
            );
            d.font = "20px sans-serif";
            d.fillText("BUENOS AIRES   ◆   AGENDA DE MUESTRA", 320, 735);
            return c.toDataURL("image/png").split(",")[1];
          }),
        labels
      )
    ).map((png) => Buffer.from(png, "base64"));
  } finally {
    await page.close();
  }
}

function startToday(hour, minute = 0, day = 0) {
  const base = Date.parse(homeWindow(new Date()).start);
  return new Date(base + ((day * 24 + hour) * 60 + minute) * 60_000);
}

async function seed(db, postersByKey, artwork, fixture) {
  const all = [...names, "Taller a puertas cerradas", "Tarde de canciones"];
  await db.batch(
    venues.map(([name, neighborhood, address], i) =>
      db
        .prepare(
          "INSERT INTO venues (id, name, neighborhood, address) VALUES (?, ?, ?, ?)"
        )
        .bind(`capture-venue-${i}`, name, neighborhood, address)
    )
  );
  const baHour = (new Date().getUTCHours() + 21) % 24;
  const firstHour = Math.min(Math.max(14, baHour + 1), 23);
  for (let i = 0; i < all.length; i++) {
    const name = all[i];
    const music = [0, 3, 6, 9, 16, 18, 22, 28, 30, 33].includes(i);
    const guided = i === 2;
    const limited = i === 32;
    const past = i === 33;
    const venue = limited
      ? null
      : `capture-venue-${past ? 0 : i % venues.length}`;
    const starts = (
      past
        ? startToday(19, 0, -3)
        : limited
          ? startToday(19, 0, 8)
          : i < 6
            ? fixture === "event-funnel"
              ? startToday(14, i * 5, 1)
              : startToday(firstHour, i * 5)
            : startToday(16 + (i % 6), 0, Math.min(5, Math.floor(i / 6)))
    ).toISOString();
    const es =
      i === 0
        ? "Una noche de música en vivo en una sala chica de Almagro. Hay una primera ronda con el ensamble de la casa y una segunda abierta a quienes quieran sumarse."
        : guided
          ? "Un recorrido guiado por los talleres y la colección de grabados del patio."
          : limited
            ? null
            : "Una propuesta de cultura independiente en Buenos Aires. Consultá la programación y los detalles con la sala.";
    const en =
      i === 0
        ? "An evening of live music in a small Almagro venue. The house ensemble plays first, then the floor opens to anyone who wants to join."
        : guided
          ? "A guided visit through the courtyard workshops and print collection."
          : limited
            ? null
            : "An independent arts event in Buenos Aires. Ask the venue about the programme and further details.";
    const key = createHash("sha256").update(artwork[i]).digest("hex") + ".png";
    postersByKey.set(key, artwork[i]);
    const image = limited
      ? null
      : encodeArtworkRef({ kind: "stored", contentType: "image/png", key });
    const free = i % 4 === 2 && !limited && fixture !== "no-free";
    const status =
      past || (i < 6 && fixture === "no-today") ? "past" : "scheduled";
    await db
      .prepare(`INSERT INTO events (id, name, starts_at, venue_id, description_es, description_display_es, description_en, description_display_en,
      price, is_free, image_url, image_width, image_height, source, scope, event_kind, extended_event_kind, status, facets, categories, location_hidden, time_tba, ticket_url, search_document)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'in', ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .bind(
        known(i),
        name,
        starts,
        venue,
        es,
        es,
        en,
        en,
        limited ? null : i === 0 ? 10000 : free ? 0 : 9000 + (i % 4) * 2500,
        Number(free),
        image,
        image ? 640 : null,
        image ? 800 : null,
        limited ? "luma" : i === 0 ? "passline" : "ba_tourism",
        guided ? null : music ? "music" : "theater",
        guided ? "guided_visit" : null,
        status,
        JSON.stringify(music ? { eventType: ["concert"] } : {}),
        JSON.stringify(music ? ["music"] : []),
        Number(limited),
        Number(limited),
        i === 0
          ? "https://tickets.example.test/jam"
          : past
            ? "https://source.example.test/tarde"
            : null,
        `${name} ${es ?? ""}`
      )
      .run();
  }
  // Seed one event >7 days out at capture-venue-0 so /lugares/sala-del-pasaje
  // shows both "Esta semana" and "Próximas semanas" without changing 7d home counts.
  const laterKey =
    createHash("sha256").update(artwork[30]).digest("hex") + ".png";
  postersByKey.set(laterKey, artwork[30]);
  const laterImage = encodeArtworkRef({
    kind: "stored",
    contentType: "image/png",
    key: laterKey,
  });
  await db
    .prepare(`INSERT INTO events (id, name, starts_at, venue_id, description_es, description_display_es, description_en, description_display_en,
      price, is_free, image_url, image_width, image_height, source, scope, event_kind, extended_event_kind, status, facets, categories, location_hidden, time_tba, ticket_url, search_document)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'in', ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .bind(
      known(all.length),
      "Ciclo de música del mes próximo",
      startToday(20, 0, 10).toISOString(),
      "capture-venue-0",
      "Una fecha futura en Sala del Pasaje para las próximas semanas.",
      "Una fecha futura en Sala del Pasaje para las próximas semanas.",
      "An upcoming concert at Sala del Pasaje next week.",
      "An upcoming concert at Sala del Pasaje next week.",
      12000,
      0,
      laterImage,
      640,
      800,
      "ba_tourism",
      "music",
      null,
      "scheduled",
      JSON.stringify({ eventType: ["music"] }),
      JSON.stringify(["music"]),
      0,
      0,
      "https://example.test/tickets/later",
      "ciclo de musica del mes proximo sala del pasaje almagro"
    )
    .run();
  const priceEvidence = JSON.stringify({
    intent: "create",
    price_kind: "fixed",
    price_ars: 10000,
    price_advance: true,
  });
  await db.batch([
    db.prepare(
      "INSERT INTO instagram_sources (username, authority, qualification) VALUES ('atlas', 'venue', 'synthetic fixture')"
    ),
    db.prepare(
      "INSERT INTO intake_runs (id, local_date, reserved_usd, input) VALUES ('atlas', '2026-11-29', 1, '{}')"
    ),
    db
      .prepare(`INSERT INTO intake_observations (id, run_id, post_id, source_username, post_url, caption, content_hash)
      VALUES ('atlas-price', 'atlas', 'atlas-price', 'atlas', 'https://www.instagram.com/p/atlas-fixture/', 'Anticipada $10.000', ?)`)
      .bind("0".repeat(64)),
    db
      .prepare(
        "INSERT INTO intake_candidates (id, revision, payload) VALUES ('atlas-price', 1, ?)"
      )
      .bind(priceEvidence),
    db
      .prepare(
        "INSERT INTO intake_candidate_revisions (candidate_id, revision, payload) VALUES ('atlas-price', 1, ?)"
      )
      .bind(priceEvidence),
    db
      .prepare(`INSERT INTO intake_plans (id, candidate_id, revision, action, event_id, payload, evidence, reasons, receipt)
      VALUES ('atlas-price', 'atlas-price', 1, 'create', ?, '{}', '[]', '[]', '{"committed_at":"2026-11-29T12:00:00.000Z"}')`)
      .bind(known(0)),
    db
      .prepare(
        "INSERT INTO event_source_evidence VALUES (?, 'atlas-price', 'atlas-price', 1)"
      )
      .bind(known(0)),
    db.prepare("UPDATE events SET scope = 'in' WHERE id = ?").bind(known(0)),
  ]);
}

const assetTypes = new Map(
  Object.entries({
    ".css": "text/css",
    ".js": "text/javascript",
    ".json": "application/json",
    ".svg": "image/svg+xml",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".ico": "image/x-icon",
    ".xml": "application/xml",
    ".txt": "text/plain",
  })
);

async function closeServer(server) {
  if (!server) return;
  const closed = new Promise((resolve, reject) =>
    server.close((error) => {
      if (error && error.code !== "ERR_SERVER_NOT_RUNNING") reject(error);
      else resolve();
    })
  );
  server.closeAllConnections();
  await closed;
}

export async function withLocalApp(flyers, fixture, run, publicEnv = {}) {
  const { db, dispose } = await freshD1();
  const mail = [];
  const artwork = new Map();
  let server;
  // The browser and Effect UI server never talk to live APIs. The browser separately allows font GETs.
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.hostname !== "127.0.0.1")
      throw new Error("Atlas blocked non-loopback server fetch");
    return originalFetch(input, { ...init, redirect: "manual" });
  };
  const previousTestEnv = globalThis.__baEventosTestEnv;
  try {
    await seed(db, artwork, flyers, fixture);
    const env = {
      DB: db,
      CANONICAL_HOST: "127.0.0.1",
      AUTH_SECRET: "local-fixture-" + crypto.randomUUID(),
      GOOGLE_CLIENT_ID: "atlas-fixture",
      GOOGLE_CLIENT_SECRET: "atlas-local-fixture",
      EMAIL: {
        async send(message) {
          if (message.to === "undeliverable@example.test")
            throw new Error("Fixture delivery failure");
          mail.push(message);
        },
      },
      ARTWORK: {
        async get(key) {
          const png = artwork.get(key);
          return png
            ? {
                body: new Response(png).body,
                httpMetadata: { contentType: "image/png" },
              }
            : null;
        },
      },
    };
    let origin;
    const cert = await readFile(process.env.ATLAS_CERT);
    const key = await readFile(process.env.ATLAS_KEY);
    const readBody = (req) =>
      new Promise((resolve, reject) => {
        const chunks = [];
        req.on("data", (chunk) => chunks.push(chunk));
        req.on("end", () => resolve(Buffer.concat(chunks)));
        req.on("error", reject);
      });
    server = createServer({ cert, key }, async (req, res) => {
      try {
        const target = new URL(req.url ?? "/", origin);
        const headers = new Headers();
        for (const [k, v] of Object.entries(req.headers)) {
          if (Array.isArray(v)) {
            for (const item of v) headers.append(k, item);
          } else if (v !== undefined) {
            headers.set(k, v);
          }
        }
        const method = req.method ?? "GET";
        const body =
          method === "GET" || method === "HEAD"
            ? undefined
            : await readBody(req);
        const request = new Request(target.href, {
          method,
          headers,
          ...(body !== undefined ? { body } : {}),
        });
        const { pathname } = target;
        const type = assetTypes.get(extname(pathname));
        if (
          request.method === "GET" &&
          type &&
          pathname !== "/" &&
          pathname !== "/index.html" &&
          (pathname.startsWith("/assets/") || /^\/[^/]+$/.test(pathname))
        ) {
          const file = await readFile(
            join(process.cwd(), "dist/client", pathname)
          ).catch((error) => {
            if (error.code !== "ENOENT") throw error;
          });
          if (file) {
            res.writeHead(200, { "Content-Type": type });
            res.end(file);
            return;
          }
        }
        globalThis.__baEventosTestEnv = {
          ...env,
          DB: fixture === "agenda-error" ? null : db,
          PUBLIC_POSTHOG_KEY: "",
          PUBLIC_POSTHOG_HOST: "https://analytics.invalid",
          ...publicEnv,
        };
        const reply = await handler(request);
        const outHeaders = {};
        for (const [k, v] of reply.headers.entries()) {
          if (k.toLowerCase() !== "set-cookie") outHeaders[k] = v;
        }
        const setCookies = reply.headers.getSetCookie?.() ?? [];
        if (setCookies.length > 0) outHeaders["set-cookie"] = setCookies;
        res.writeHead(reply.status, outHeaders);
        const replyBytes = Buffer.from(await reply.arrayBuffer());
        res.end(replyBytes);
      } catch {
        if (!res.headersSent) res.writeHead(500);
        res.end();
      }
    });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    origin = `https://127.0.0.1:${server.address().port}`;
    await run({ origin, mail, db });
  } finally {
    try {
      await closeServer(server);
    } finally {
      globalThis.__baEventosTestEnv = previousTestEnv;
      globalThis.fetch = originalFetch;
      await dispose();
    }
  }
}

// Same deterministic Vercel UI-message stream shape as check-chat-lifecycle-browser.mjs.
// All event fields come from the fixture D1; the text and turn outcome are scripted.
export async function mockChat(context, db, origin) {
  const { promise: held, resolve: release } = Promise.withResolvers();
  let requests = 0;
  await context.route(`${origin}/api/chat`, async (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    const input = route.request().postDataJSON();
    const count = ++requests;
    const query = JSON.stringify(input).toLowerCase();
    const fail = query.includes("error de prueba") && count === 1;
    const empty = query.includes("ópera submarina");
    const text = empty
      ? "No encontré eventos de ópera submarina. Probá con otra actividad o ampliá las fechas."
      : "Encontré dos planes de música en vivo en salas chicas de Buenos Aires.";
    if (query.includes("música en vivo") && count === 1) await held;
    // The second card has no flyer so the capture also shows the card's no-image fallback.
    const events = empty
      ? []
      : await Promise.all(
          [known(0), known(3)].map(async (id, index) => ({
            ...(await eventByIdD1(db, id)),
            saved: null,
            ...(index === 1
              ? { image_url: null, image_width: null, image_height: null }
              : {}),
          }))
        );
    const canonical = {
      ...adaptStoredMessageToCanonical({
        id: input.assistantClientMessageId,
        content: text,
      }),
      kind: empty ? "no_results" : "recommendations",
      messageKey: empty ? "no_results" : "recommendations",
      text,
      events,
    };
    const chunks = [
      { type: "start", messageId: input.assistantClientMessageId },
      ...(fail
        ? [{ type: "error", errorText: "Fixture delivery failed" }]
        : [
            { type: "text-start", id: "text" },
            { type: "text-delta", id: "text", delta: text },
            { type: "text-end", id: "text" },
            { type: "data-response", data: canonical },
          ]),
      { type: "finish", finishReason: fail ? "error" : "stop" },
    ];
    await route.fulfill({
      contentType: "text/event-stream",
      headers: { "x-vercel-ai-ui-message-stream": "v1" },
      body:
        chunks.map((chunk) => `data: ${JSON.stringify(chunk)}\n\n`).join("") +
        "data: [DONE]\n\n",
    });
  });
  return release;
}
