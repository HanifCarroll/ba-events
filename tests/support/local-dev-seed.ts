import { createHash } from "node:crypto";
import { readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";

import type {
  D1Database,
  D1PreparedStatement,
} from "@cloudflare/workers-types";
import sharp from "sharp";

import { homeWindow } from "../../src/features/events/lib/home-feed.ts";
import { encodeArtworkRef } from "../../src/shared/lib/artwork-ref.ts";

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

const ALL_EVENT_NAMES = [
  ...EVENT_NAMES,
  "Taller a puertas cerradas",
  "Tarde de canciones",
] as const;

export function buenosAiresDateString(now: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Argentina/Buenos_Aires",
  }).format(now);
}

function startToday(now: Date, hour: number, minute = 0, day = 0): Date {
  const base = Date.parse(homeWindow(now).start);
  return new Date(base + ((day * 24 + hour) * 60 + minute) * 60_000);
}

async function writeFileAtomic(target: string, bytes: Buffer): Promise<void> {
  const temp = `${target}.${process.pid}.${Date.now()}.tmp`;
  try {
    await writeFile(temp, bytes);
    await rename(temp, target);
  } catch (error) {
    await rm(temp, { force: true }).catch(() => undefined);
    throw error;
  }
}

async function isValidStoredArtwork(
  target: string,
  expectedKey: string
): Promise<boolean> {
  try {
    const bytes = await readFile(target);
    const actualKey = `${createHash("sha256").update(bytes).digest("hex")}.png`;
    return actualKey === expectedKey;
  } catch {
    return false;
  }
}

async function ensureArtworkFile(
  artworkDir: string,
  png: Buffer,
  reset: boolean
): Promise<{ key: string; written: boolean }> {
  const key = `${createHash("sha256").update(png).digest("hex")}.png`;
  const target = join(artworkDir, key);
  if (reset || !(await isValidStoredArtwork(target, key))) {
    await writeFileAtomic(target, png);
    return { key, written: true };
  }
  return { key, written: false };
}

/** Repairs any missing or corrupted synthetic PNG posters without modifying D1 rows. */
export async function repairMissingLocalDevArtwork(
  artworkDir: string,
  expectedKeys: readonly string[]
): Promise<number> {
  let anyInvalid = false;
  for (const key of expectedKeys) {
    if (!(await isValidStoredArtwork(join(artworkDir, key), key))) {
      anyInvalid = true;
      break;
    }
  }
  if (!anyInvalid) return 0;

  let writtenCount = 0;
  for (let i = 0; i < ALL_EVENT_NAMES.length; i++) {
    if (i === 32) continue;
    const png = await renderPosterPng(ALL_EVENT_NAMES[i]!, i);
    const { written } = await ensureArtworkFile(artworkDir, png, false);
    if (written) writtenCount++;
  }
  return writtenCount;
}

export type SeedLocalDevOptions = {
  readonly reset?: boolean;
  readonly now?: Date;
};

/** Seeds synthetic Buenos Aires venues, events, and PNG artwork into a local dev D1 database. */
export async function seedLocalDevDatabase(
  db: D1Database,
  artworkDir: string,
  options: SeedLocalDevOptions = {}
): Promise<{
  events: number;
  venues: number;
  artworkFiles: number;
  artworkKeys: string[];
}> {
  const reset = options.reset ?? false;
  const now = options.now ?? new Date();
  const artworkKeys = new Set<string>();
  let artworkFiles = 0;

  // Render and persist all synthetic PNG posters before writing any D1 rows so an
  // interrupted poster render never leaves partial fixture rows behind.
  const posterKeys = new Map<number, string>();
  let lastPosterKey: string | null = null;
  for (let i = 0; i < ALL_EVENT_NAMES.length; i++) {
    if (i === 32) continue;
    const png = await renderPosterPng(ALL_EVENT_NAMES[i]!, i);
    const { key, written } = await ensureArtworkFile(artworkDir, png, reset);
    artworkKeys.add(key);
    posterKeys.set(i, key);
    if (written) artworkFiles++;
    if (i === 30) lastPosterKey = key;
  }

  const venueStatements: D1PreparedStatement[] = VENUES.map(
    ([name, neighborhood, address], index) =>
      db
        .prepare(
          "INSERT OR IGNORE INTO venues (id, name, neighborhood, address) VALUES (?, ?, ?, ?)"
        )
        .bind(`local-venue-${index}`, name, neighborhood, address)
  );

  const baHour = (now.getUTCHours() + 21) % 24;
  const firstHour = Math.min(Math.max(14, baHour + 1), 23);
  const eventStatements: D1PreparedStatement[] = [];

  for (let i = 0; i < ALL_EVENT_NAMES.length; i++) {
    const name = ALL_EVENT_NAMES[i]!;
    const music = [0, 3, 6, 9, 16, 18, 22, 28, 30, 33].includes(i);
    const guided = i === 2;
    const limited = i === 32;
    const past = i === 33;
    const venue = limited
      ? null
      : `local-venue-${past ? 0 : i % VENUES.length}`;
    const starts = (
      past
        ? startToday(now, 19, 0, -3)
        : limited
          ? startToday(now, 19, 0, 8)
          : i < 6
            ? startToday(now, firstHour, i * 5)
            : startToday(now, 16 + (i % 6), 0, Math.min(5, Math.floor(i / 6)))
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
    const key = posterKeys.get(i);
    const image = key
      ? encodeArtworkRef({
          kind: "stored",
          contentType: "image/png",
          key,
        })
      : null;
    const free = i % 4 === 2 && !limited;
    const status = past ? "past" : "scheduled";
    eventStatements.push(
      db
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
          limited
            ? null
            : i === 0
              ? 10_000
              : free
                ? 0
                : 9_000 + (i % 4) * 2_500,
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
    );
  }

  const laterImage = lastPosterKey
    ? encodeArtworkRef({
        kind: "stored",
        contentType: "image/png",
        key: lastPosterKey,
      })
    : null;
  eventStatements.push(
    db
      .prepare(`INSERT INTO events (id, name, starts_at, venue_id, description_es, description_display_es, description_en, description_display_en,
        price, is_free, image_url, image_width, image_height, source, scope, event_kind, extended_event_kind, status, facets, categories, location_hidden, time_tba, ticket_url, search_document)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'in', ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .bind(
        knownEventId(ALL_EVENT_NAMES.length),
        "Ciclo de música del mes próximo",
        startToday(now, 20, 0, 10).toISOString(),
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
  );

  await db.batch([...venueStatements, ...eventStatements]);

  return {
    events: ALL_EVENT_NAMES.length + 1,
    venues: VENUES.length,
    artworkFiles,
    artworkKeys: [...artworkKeys],
  };
}
