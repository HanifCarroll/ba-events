import { createHash } from "node:crypto";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";

import type { D1Database } from "@cloudflare/workers-types";
import sharp from "sharp";

import type { WorkerBindingsEnv } from "../src/effect-ui/worker-env.ts";
import { homeWindow } from "../src/features/events/lib/home-feed.ts";
import {
  encodeArtworkRef,
  isStoredArtworkKey,
} from "../src/shared/lib/artwork-ref.ts";
import { applyAllD1Migrations, startD1Miniflare } from "../tests/support/d1.ts";

export const LOCAL_DEV_STATE_DIR = resolve(process.cwd(), ".wrangler/state");
export const LOCAL_DEV_FEATURED_EVENT_ID =
  "00000000-0000-4000-8000-000000000001";

const EVENT_NAMES = [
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
] as const;

const VENUES: ReadonlyArray<readonly [string, string, string]> = [
  ["Sala del Pasaje", "Almagro", "Guardia Vieja 4120"],
  ["Teatro de la Orilla", "Villa Crespo", "Malabia 980"],
  ["Patio de las Artes", "San Telmo", "México 560"],
  ["Espacio Naranjo", "Chacarita", "Fraga 620"],
];

const PALETTES: ReadonlyArray<readonly [string, string, string]> = [
  ["#351159", "#ffcd63", "#ff6493"],
  ["#e9f0df", "#20352b", "#608b74"],
  ["#f59f8c", "#491925", "#cb423c"],
  ["#141d37", "#bafaee", "#5181b8"],
  ["#ffce46", "#302730", "#e76132"],
  ["#174332", "#f0eeba", "#67ba87"],
];

const CATEGORIES = [
  "MÚSICA EN VIVO",
  "ARTES ESCÉNICAS",
  "CULTURA INDEPENDIENTE",
] as const;

function knownEventId(index: number): string {
  return `00000000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`;
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function wrapTitle(name: string): string[] {
  const words = name.toUpperCase().split(/\s+/);
  const lines: string[] = [];
  for (const word of words) {
    const current = lines.at(-1);
    if (!current || `${current} ${word}`.length > 16) {
      lines.push(word);
    } else {
      lines[lines.length - 1] = `${current} ${word}`;
    }
  }
  return lines.slice(0, 4);
}

async function renderPosterPng(name: string, index: number): Promise<Buffer> {
  const [paper, ink, accent] = PALETTES[index % PALETTES.length]!;
  const label = CATEGORIES[index % CATEGORIES.length]!;
  const titleLines = wrapTitle(name);
  const ellipses = Array.from({ length: 7 }, (_, j) => {
    const cx = 320 + (j - 3) * 39;
    const ry = 55 + j * 5;
    const angle = (j - 3) * (index % 2 ? -13 : 13);
    const fill = j === 0 ? accent : "none";
    return `<ellipse cx="${cx}" cy="284" rx="163" ry="${ry}" transform="rotate(${angle} ${cx} 284)" fill="${fill}" stroke="${ink}" stroke-width="4" />`;
  }).join("");
  const tspans = titleLines
    .map(
      (line, lineIndex) =>
        `<tspan x="320" y="${524 + lineIndex * 66}">${escapeXml(line)}</tspan>`
    )
    .join("");
  const svg = [
    '<svg xmlns="http://www.w3.org/2000/svg" width="640" height="800" viewBox="0 0 640 800">',
    `<rect width="640" height="800" fill="${paper}" />`,
    `<rect x="26" y="26" width="588" height="748" fill="none" stroke="${accent}" stroke-width="9" />`,
    ellipses,
    `<text x="320" y="96" text-anchor="middle" font-family="sans-serif" font-size="23" font-weight="700" fill="${ink}">${escapeXml(label)}</text>`,
    `<text text-anchor="middle" font-family="serif" font-size="56" font-weight="700" fill="${ink}">${tspans}</text>`,
    `<text x="320" y="736" text-anchor="middle" font-family="sans-serif" font-size="20" fill="${ink}">BUENOS AIRES · AGENDA LOCAL</text>`,
    "</svg>",
  ].join("");
  return sharp(Buffer.from(svg)).png().toBuffer();
}

function startToday(hour: number, minute = 0, day = 0): Date {
  const base = Date.parse(homeWindow(new Date()).start);
  return new Date(base + ((day * 24 + hour) * 60 + minute) * 60_000);
}

async function hasEventsTable(db: D1Database): Promise<boolean> {
  const row = await db
    .prepare(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'events'"
    )
    .first<{ name: string }>();
  return row?.name === "events";
}

async function ensureArtworkFile(
  artworkDir: string,
  png: Buffer,
  reset: boolean
): Promise<string> {
  const key = `${createHash("sha256").update(png).digest("hex")}.png`;
  const target = join(artworkDir, key);
  if (reset) {
    await writeFile(target, png);
  } else {
    try {
      await readFile(target);
    } catch {
      await writeFile(target, png);
    }
  }
  return key;
}

async function seedDatabase(
  db: D1Database,
  artworkDir: string,
  reset: boolean
): Promise<{ events: number; venues: number; artworkFiles: number }> {
  const allNames = [
    ...EVENT_NAMES,
    "Taller a puertas cerradas",
    "Tarde de canciones",
  ];
  const artworkKeys = new Set<string>();
  const existingEventsRow = await db
    .prepare("SELECT count(*) AS n FROM events")
    .first<{ n: number }>();
  const existingEvents = Number(existingEventsRow?.n ?? 0);

  if (existingEvents > 0) {
    const existingVenuesRow = await db
      .prepare("SELECT count(*) AS n FROM venues")
      .first<{ n: number }>();
    return {
      events: existingEvents,
      venues: Number(existingVenuesRow?.n ?? 0),
      artworkFiles: 0,
    };
  }

  await db.batch(
    VENUES.map(([name, neighborhood, address], index) =>
      db
        .prepare(
          "INSERT OR IGNORE INTO venues (id, name, neighborhood, address) VALUES (?, ?, ?, ?)"
        )
        .bind(`local-venue-${index}`, name, neighborhood, address)
    )
  );

  const baHour = (new Date().getUTCHours() + 21) % 24;
  const firstHour = Math.min(Math.max(14, baHour + 1), 23);
  let lastPosterKey: string | null = null;

  for (let i = 0; i < allNames.length; i++) {
    const name = allNames[i]!;
    const music = [0, 3, 6, 9, 16, 18, 22, 28, 30, 33].includes(i);
    const guided = i === 2;
    const limited = i === 32;
    const past = i === 33;
    const venue = limited
      ? null
      : `local-venue-${past ? 0 : i % VENUES.length}`;
    const starts = (
      past
        ? startToday(19, 0, -3)
        : limited
          ? startToday(19, 0, 8)
          : i < 6
            ? startToday(firstHour, i * 5)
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
    let image: string | null = null;
    if (!limited) {
      const png = await renderPosterPng(name, i);
      const key = await ensureArtworkFile(artworkDir, png, reset);
      artworkKeys.add(key);
      if (i === 30) lastPosterKey = key;
      image = encodeArtworkRef({
        kind: "stored",
        contentType: "image/png",
        key,
      });
    }
    const free = i % 4 === 2 && !limited;
    const status = past ? "past" : "scheduled";
    await db
      .prepare(`INSERT INTO events (id, name, starts_at, venue_id, description_es, description_display_es, description_en, description_display_en,
        price, is_free, image_url, image_width, image_height, source, scope, event_kind, extended_event_kind, status, facets, categories, location_hidden, time_tba, ticket_url, search_document)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'in', ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .bind(
        knownEventId(i),
        name,
        starts,
        venue,
        es,
        es,
        en,
        en,
        limited ? null : i === 0 ? 10_000 : free ? 0 : 9_000 + (i % 4) * 2_500,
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

  const laterImage = lastPosterKey
    ? encodeArtworkRef({
        kind: "stored",
        contentType: "image/png",
        key: lastPosterKey,
      })
    : null;
  await db
    .prepare(`INSERT INTO events (id, name, starts_at, venue_id, description_es, description_display_es, description_en, description_display_en,
      price, is_free, image_url, image_width, image_height, source, scope, event_kind, extended_event_kind, status, facets, categories, location_hidden, time_tba, ticket_url, search_document)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'in', ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .bind(
      knownEventId(allNames.length),
      "Ciclo de música del mes próximo",
      startToday(20, 0, 10).toISOString(),
      "local-venue-0",
      "Una fecha futura en Sala del Pasaje para las próximas semanas.",
      "Una fecha futura en Sala del Pasaje para las próximas semanas.",
      "An upcoming concert at Sala del Pasaje next week.",
      "An upcoming concert at Sala del Pasaje next week.",
      12_000,
      0,
      laterImage,
      laterImage ? 640 : null,
      laterImage ? 800 : null,
      "ba_tourism",
      "music",
      null,
      "scheduled",
      JSON.stringify({ eventType: ["music"] }),
      JSON.stringify(["music"]),
      0,
      0,
      "https://tickets.example.test/later",
      "ciclo de musica del mes proximo sala del pasaje almagro"
    )
    .run();

  return {
    events: allNames.length + 1,
    venues: VENUES.length,
    artworkFiles: artworkKeys.size,
  };
}

export type LocalDevBindingsOptions = {
  readonly stateDir?: string;
  readonly reset?: boolean;
};

export type LocalDevBindings = {
  readonly env: WorkerBindingsEnv;
  readonly db: D1Database;
  readonly stats: {
    readonly events: number;
    readonly venues: number;
    readonly artworkFiles: number;
  };
  readonly dispose: () => Promise<void>;
};

export async function createLocalDevBindings(
  options: LocalDevBindingsOptions = {}
): Promise<LocalDevBindings> {
  const stateDir = options.stateDir ?? LOCAL_DEV_STATE_DIR;
  const reset = options.reset ?? false;
  const d1Dir = join(stateDir, "local-dev-d1");
  const artworkDir = join(stateDir, "local-dev-artwork");

  if (reset) {
    await rm(d1Dir, { recursive: true, force: true });
    await rm(artworkDir, { recursive: true, force: true });
  }
  await mkdir(d1Dir, { recursive: true });
  await mkdir(artworkDir, { recursive: true });

  const mf = await startD1Miniflare(d1Dir);
  let disposed = false;
  const dispose = async () => {
    if (disposed) return;
    disposed = true;
    await mf.dispose();
  };

  try {
    const db = (await mf.getD1Database("DB")) as unknown as D1Database;
    if (!(await hasEventsTable(db))) {
      await applyAllD1Migrations(db);
    }
    const stats = await seedDatabase(db, artworkDir, reset);
    const env: WorkerBindingsEnv = {
      DB: db,
      ARTWORK: {
        async get(key: string) {
          if (!isStoredArtworkKey(key)) return null;
          try {
            const bytes = await readFile(join(artworkDir, key));
            return {
              body: new Response(bytes).body!,
              httpMetadata: { contentType: "image/png" },
            };
          } catch (error) {
            if (
              error &&
              typeof error === "object" &&
              "code" in error &&
              error.code === "ENOENT"
            ) {
              return null;
            }
            throw error;
          }
        },
      },
      EMAIL: {
        async send(message) {
          console.info(
            `[local-dev email] to=${message.to} subject=${JSON.stringify(message.subject)}\n${message.text}`
          );
        },
      },
      AUTH_SECRET:
        process.env.AUTH_SECRET ||
        "ba-events-local-dev-secret-not-for-production",
      CANONICAL_HOST: "127.0.0.1",
      PUBLIC_POSTHOG_KEY: "",
      PUBLIC_POSTHOG_HOST: "https://analytics.invalid",
    };

    return { env, db, stats, dispose };
  } catch (error) {
    await dispose().catch(() => undefined);
    throw error;
  }
}
