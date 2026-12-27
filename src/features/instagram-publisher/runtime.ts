/**
 * The VPS side: config, state files, the read-only D1 query, Slack, R2, the Instagram token, alerts, and rendering.
 * Nothing here writes D1. Secrets are read from files and never printed.
 */
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import {
  basename,
  delimiter,
  dirname,
  extname,
  join,
  resolve,
} from "node:path";

import { Schema } from "effect";

import { isPayWhatYouCan } from "#shared/domain/admission.ts";
import { baDayStartIso } from "#shared/domain/ba-time.ts";
import { EVENT_KIND_SQL } from "#shared/lib/db/event-columns.ts";
import {
  sqlPublicLocation,
  sqlScheduledInScope,
} from "#shared/lib/db/event-visibility.ts";
import {
  intakePriceAdvance,
  intakePriceNote,
} from "#shared/lib/db/intake-admission.ts";
import { fetchViaHttpLayer } from "#shared/lib/effect/http.ts";
import { isEventKind } from "#shared/lib/event-kind.ts";

import { readArtworkBody, type Artwork } from "./artwork.ts";
import { addDays } from "./format.ts";
import type { FormatKey, RunWindow } from "./formats.ts";
import { writeExcerpt, type ReadyTrack } from "./reel/music.ts";
import { REEL_FAILURE, reelProject, type ReelTiming } from "./reel/project.ts";
import { loadReviewResources, loadReviewSources } from "./review-evidence.ts";
import type { ReviewPartReceipt } from "./review-reply.ts";
import {
  resolveReviewQuestionsWithOpenAI,
  type QuestionResolver,
} from "./review-resolution.ts";
import {
  readReviewKey,
  reviewWithOpenAI,
  type ReviewConfig,
  type Reviewer,
} from "./review.ts";
import type { CatalogCounts, CatalogEvent, PostEvent } from "./select.ts";
import type { ThreadsFormat } from "./threads-copy.ts";

const HOME = homedir();
export const REPO = resolve(
  dirname(new URL(import.meta.url).pathname),
  "../../.."
);
export const STATE_DIR =
  process.env.BA_INSTAGRAM_STATE_DIR ??
  join(HOME, ".local/state/ba-events-instagram");
export const CONFIG_FILE =
  process.env.BA_INSTAGRAM_CONFIG ??
  join(HOME, ".config/ba-events/instagram-publisher.json");
export const TOKEN_FILE =
  process.env.BA_INSTAGRAM_TOKEN_FILE ??
  join(HOME, ".config/ba-events/instagram-token.json");
const CF_TOKEN_FILE =
  process.env.BA_D1_TOKEN_FILE ??
  join(HOME, ".config/ba-events/cloudflare-deploy-token");
const CF_ACCOUNT = "38d9d25d890a220fb7cf6dd92f8a322a";
const SLACK_API =
  process.env.BA_INSTAGRAM_SLACK_API ??
  join(
    HOME,
    ".hermes/skills/productivity/slack-workspace/scripts/slack_api.py"
  );
const ALERT = process.env.BA_INSTAGRAM_ALERT ?? join(HOME, ".local/bin/alert");
export const SLACK_ALERTS_CHANNEL = "C0CG3EGKKP1";
/** Previews already sent or handed off before the channel was saved. */
export const LEGACY_SLACK_CHANNEL = "C0CHBCSEV3R";

export const sleep = (ms: number) =>
  new Promise<void>((done) => setTimeout(done, ms));

/** Run a command with a time limit; resolves with its output and exit code (null when killed). */
export function run(
  argv: string[],
  timeoutMs: number,
  cwd?: string,
  env?: NodeJS.ProcessEnv
): Promise<{ out: string; err: string; code: number | null }> {
  return new Promise((done, fail) => {
    const child = spawn(argv[0]!, argv.slice(1), {
      cwd,
      env,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let out = "";
    let err = "";
    child.stdout.on("data", (chunk) => {
      out += chunk;
    });
    child.stderr.on("data", (chunk) => {
      err += chunk;
    });
    const timer = setTimeout(() => child.kill("SIGKILL"), timeoutMs);
    child.on("error", (error) => {
      clearTimeout(timer);
      fail(error);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      done({ out, err, code });
    });
  });
}

export function log(message: string) {
  console.log(`${new Date().toISOString()} ${message}`);
}

/** Write JSON atomically (temp file and rename), mode 600. */
export function writeJson(path: string, value: unknown) {
  mkdirSync(dirname(path), { recursive: true });
  const temp = `${path}.${process.pid}.tmp`;
  writeFileSync(temp, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
  chmodSync(temp, 0o600);
  renameSync(temp, path);
}

// Config

export interface Config {
  /** Per-format auto mode: publish at the slot unless Hanif reacted ❌. Off by default. */
  auto: Record<FormatKey, boolean>;
  /** Hoy can use Business Suite when enabled. Off by default. */
  linkStickers: { hoy: boolean };
  threads: { enabled: boolean; auto: Record<ThreadsFormat, boolean> };
  slack: { channel: string };
  /** R2 bucket and its public base URL (no trailing slash). Publishing is skipped until both are set. */
  r2: { bucket: string; publicBaseUrl: string } | null;
  /** The Reel's music directory (tracks.json and the audio files), outside the repo. */
  reel: { musicDir: string };
  review: ReviewConfig;
  newsletter?: {
    enabled: boolean;
    endpoint: string;
    tokenFile: string;
  };
}

export const DEFAULT_REVIEW: ReviewConfig = {
  model: "gpt-6.2-sol",
  keyFile: join(HOME, ".config/ba-events/openai-review-key"),
};

interface RawPublisherConfig {
  auto?: { hoy?: unknown; finde?: unknown; gratis?: unknown; reel?: unknown };
  r2?: { bucket?: unknown; publicBaseUrl?: unknown };
  reel?: { musicDir?: unknown };
  threads?: {
    enabled?: unknown;
    auto?: { hoy?: unknown; finde?: unknown; gratis?: unknown };
  };
  review?: { model?: unknown; keyFile?: unknown };
  slack?: { channel?: unknown };
  linkStickers?: { hoy?: unknown };
  newsletter?: { enabled?: unknown; endpoint?: unknown; tokenFile?: unknown };
}

export function readConfig(path = CONFIG_FILE): Config {
  const raw = (
    existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : {}
  ) as RawPublisherConfig;
  const auto = {
    hoy: raw.auto?.hoy === true,
    finde: raw.auto?.finde === true,
    gratis: raw.auto?.gratis === true,
    reel: raw.auto?.reel === true,
  };
  const bucket = typeof raw.r2?.bucket === "string" ? raw.r2.bucket.trim() : "";
  const publicBaseUrl =
    typeof raw.r2?.publicBaseUrl === "string"
      ? raw.r2.publicBaseUrl.trim().replace(/\/+$/, "")
      : "";
  const r2 = bucket && publicBaseUrl ? { bucket, publicBaseUrl } : null;
  const musicDir =
    typeof raw.reel?.musicDir === "string"
      ? raw.reel.musicDir.replace(/^~(?=\/)/, HOME)
      : join(HOME, ".local/share/ba-events/reel-music");
  const threads = {
    enabled: raw.threads?.enabled === true,
    auto: {
      hoy: raw.threads?.auto?.hoy === true,
      finde: raw.threads?.auto?.finde === true,
      gratis: raw.threads?.auto?.gratis === true,
    },
  };
  const review = {
    model:
      typeof raw.review?.model === "string" && raw.review.model.trim()
        ? raw.review.model.trim()
        : DEFAULT_REVIEW.model,
    keyFile:
      typeof raw.review?.keyFile === "string" && raw.review.keyFile.trim()
        ? raw.review.keyFile.trim().replace(/^~(?=\/)/, HOME)
        : DEFAULT_REVIEW.keyFile,
  };
  const channel =
    (typeof raw.slack?.channel === "string" && raw.slack.channel.trim()) ||
    SLACK_ALERTS_CHANNEL;
  const newsletter = {
    enabled: raw.newsletter?.enabled === true,
    endpoint:
      typeof raw.newsletter?.endpoint === "string" &&
      raw.newsletter.endpoint.trim()
        ? raw.newsletter.endpoint.trim()
        : "https://baeventos.com/api/newsletter/publish",
    tokenFile:
      typeof raw.newsletter?.tokenFile === "string" &&
      raw.newsletter.tokenFile.trim()
        ? raw.newsletter.tokenFile.trim().replace(/^~(?=\/)/, HOME)
        : join(HOME, ".config/ba-events/newsletter-publish-token"),
  };
  return {
    auto,
    linkStickers: { hoy: raw.linkStickers?.hoy === true },
    threads,
    slack: { channel },
    r2,
    reel: { musicDir },
    review,
    newsletter,
  };
}

// Lock: one tick or command at a time.

export function withLock<T>(
  fn: () => Promise<T>,
  stateDir = STATE_DIR
): Promise<T> {
  mkdirSync(stateDir, { recursive: true });
  const lock = join(stateDir, "lock");
  try {
    mkdirSync(lock);
  } catch {
    // A lock older than an hour belongs to a process that died (ticks finish in minutes).
    if (Date.now() - statSync(lock).mtimeMs < 3_600_000)
      throw new Error(`Another run holds ${lock}`);
    rmSync(lock, { recursive: true, force: true });
    mkdirSync(lock);
  }
  return fn().finally(() => rmSync(lock, { recursive: true, force: true }));
}

// Catalog (read-only, through bin/ba-d1-read.sh)

export function catalogSql(window: RunWindow): string {
  for (const date of [window.from, window.to])
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error(`bad date ${date}`);
  const start = baDayStartIso(window.from);
  const end = baDayStartIso(addDays(window.to, 1));
  return `SELECT e.id, e.name, e.starts_at, e.ends_at, e.price, e.is_free, e.status, e.time_tba, e.is_all_day, e.categories, ${EVENT_KIND_SQL} AS event_kind, e.image_url,
  e.description_summary_es AS summary, v.name AS venue, v.neighborhood AS barrio, v.instagram_handle AS venue_handle,
  (SELECT o.source_username FROM event_source_evidence x JOIN intake_observations o ON o.id = x.observation_id
    WHERE x.event_id = e.id ORDER BY o.observed_at LIMIT 1) AS source_account,
  ${intakePriceNote("e")} AS price_note,
  ${intakePriceAdvance("e")} AS price_advance,
  EXISTS (SELECT 1 FROM event_source_evidence x JOIN intake_candidates c ON c.id = x.candidate_id
    WHERE x.event_id = e.id AND json_extract(c.payload, '$.intent') <> 'link' AND json_extract(c.payload, '$.time') IS NULL) AS intake_time_unknown
FROM events e JOIN venues v ON v.id = e.venue_id
WHERE ${sqlScheduledInScope("e")} AND e.starts_at >= '${start}' AND e.starts_at < '${end}' AND ${sqlPublicLocation("e")}
  AND EXISTS (SELECT 1 FROM event_source_evidence x WHERE x.event_id = e.id)
ORDER BY e.starts_at`;
}

export function toCatalogEvent(row: Record<string, unknown>): CatalogEvent {
  const str = (key: string) =>
    typeof row[key] === "string" ? (row[key] as string) : null;
  return {
    id: String(row.id ?? ""),
    name: String(row.name ?? ""),
    startsAt: String(row.starts_at ?? ""),
    endsAt: str("ends_at"),
    price: typeof row.price === "number" ? row.price : null,
    isFree: row.is_free === 1,
    priceAdvance: row.price_advance === 1,
    payWhatYouWant: isPayWhatYouCan(
      String(row.name ?? ""),
      str("summary"),
      str("price_note")
    ),
    status: String(row.status ?? ""),
    timeTba: row.time_tba === 1,
    isAllDay: row.is_all_day === 1,
    categories: (() => {
      try {
        const parsed: unknown = JSON.parse(str("categories") ?? "[]");
        return Array.isArray(parsed)
          ? parsed.filter((item): item is string => typeof item === "string")
          : [];
      } catch {
        return [];
      }
    })(),
    eventKind: isEventKind(row.event_kind) ? row.event_kind : null,
    summary: str("summary"),
    imageUrl: str("image_url"),
    venue: str("venue"),
    barrio: str("barrio"),
    venueHandle: str("venue_handle"),
    sourceAccount: str("source_account"),
    intakeTimeUnknown: row.intake_time_unknown === 1,
  };
}

export async function d1Read(sql: string): Promise<unknown> {
  const { out, err, code } = await run(
    [join(REPO, "bin/ba-d1-read.sh"), sql],
    120_000
  );
  if (code !== 0)
    throw new Error(`D1 read failed: ${err.trim().slice(0, 300)}`);
  return JSON.parse(out);
}

export interface EventNow {
  status: string;
  startsAt: string | null;
  endsAt: string | null;
  inScope: boolean;
}

/** Each id's current status and times (status 'missing' when the row is gone). Ids are UUIDs; anything else is refused. */
export async function readEvents(
  ids: string[]
): Promise<Map<string, EventNow>> {
  if (ids.some((id) => !/^[0-9a-f-]{36}$/.test(id)))
    throw new Error("Refusing to query non-UUID event ids");
  const rows = await d1Read(
    `SELECT id, status, starts_at, ends_at, scope FROM events WHERE id IN (${ids.map((id) => `'${id}'`).join(", ")})`
  );
  const isEventRow = (
    row: unknown
  ): row is {
    id: string;
    status: string;
    starts_at: string;
    ends_at?: string | null;
    scope?: string;
  } =>
    typeof row === "object" &&
    row !== null &&
    typeof (row as Record<string, unknown>).id === "string" &&
    typeof (row as Record<string, unknown>).status === "string" &&
    typeof (row as Record<string, unknown>).starts_at === "string";
  if (!Array.isArray(rows) || !rows.every(isEventRow)) {
    throw new Error(
      `D1 read returned an error: ${JSON.stringify(rows).slice(0, 300)}`
    );
  }
  const events = new Map<string, EventNow>(
    ids.map((id) => [
      id,
      { status: "missing", startsAt: null, endsAt: null, inScope: false },
    ])
  );
  for (const row of rows)
    events.set(row.id, {
      status: row.status,
      startsAt: row.starts_at,
      endsAt: row.ends_at ?? null,
      inScope: row.scope === "in",
    });
  return events;
}

export async function readCatalog(window: RunWindow): Promise<CatalogEvent[]> {
  const rows = await d1Read(catalogSql(window));
  if (
    !Array.isArray(rows) ||
    rows.some(
      (row) =>
        typeof row !== "object" ||
        row === null ||
        typeof (row as Record<string, unknown>).id !== "string" ||
        typeof (row as Record<string, unknown>).starts_at !== "string"
    )
  ) {
    throw new Error(
      `D1 read returned an error: ${JSON.stringify(rows).slice(0, 300)}`
    );
  }
  return (rows as Record<string, unknown>[]).map(toCatalogEvent);
}

// Rendering: Playwright's Chromium, in a memory-capped scope.

function chromiumPath(): string {
  if (process.env.BA_INSTAGRAM_CHROMIUM)
    return process.env.BA_INSTAGRAM_CHROMIUM;
  const root = join(HOME, ".cache/ms-playwright");
  const shells = existsSync(root)
    ? readdirSync(root).filter((name) =>
        /^chromium_headless_shell-\d+$/.test(name)
      )
    : [];
  const newest = shells.sort(
    (a, b) => Number(b.split("-")[1]) - Number(a.split("-")[1])
  )[0];
  if (!newest) throw new Error(`No Chromium headless shell in ${root}`);
  return join(
    root,
    newest,
    "chrome-headless-shell-linux64/chrome-headless-shell"
  );
}

/** Runs in the child process: screenshot every `.s` element of the page to frame-N.jpg. */
export async function renderFramesInProcess(
  htmlFile: string,
  outDir: string,
  height: number
): Promise<number> {
  const { chromium } = await import("playwright");
  const browser = await chromium.launch({
    executablePath: chromiumPath(),
    args: ["--disable-gpu", "--font-render-hinting=none"],
  });
  try {
    const page = await browser.newPage({
      viewport: { width: 1080, height },
      deviceScaleFactor: 1,
    });
    await page.goto(`file://${htmlFile}`, { waitUntil: "load" });
    // The page sets data-ready once its fonts are loaded and its text is fitted; anything but "ok" is a failed render.
    await page.waitForFunction(
      () => document.documentElement.dataset.ready !== undefined,
      undefined,
      { timeout: 30_000 }
    );
    const ready = await page.evaluate(
      () => document.documentElement.dataset.ready
    );
    if (ready !== "ok")
      throw new Error(`The frames page did not get ready: ${ready}`);
    const broken = await page.evaluate(() =>
      Array.from(document.images)
        .filter((image) => !image.naturalWidth)
        .map((image) => image.getAttribute("src"))
    );
    if (broken.length)
      throw new Error(`Images did not load: ${broken.join(", ")}`);
    const frames = await page.locator(".s").all();
    for (const [index, frame] of frames.entries()) {
      await frame.screenshot({
        path: join(outDir, `frame-${index + 1}.jpg`),
        type: "jpeg",
        quality: 92,
      });
    }
    return frames.length;
  } finally {
    await browser.close();
  }
}

export type Runner = typeof run;

function availableMemoryMb() {
  try {
    const kb = readFileSync("/proc/meminfo", "utf8").match(
      /^MemAvailable:\s+(\d+) kB$/m
    )?.[1];
    return kb === undefined ? undefined : Math.floor(Number(kb) / 1024);
  } catch {
    return undefined;
  }
}

/**
 * Render in a child process inside a named transient scope (900 MB, no swap, RuntimeMaxSec), so a timeout or a crash
 * can stop the whole scope with every Chromium process in it, not just the direct child.
 */
export async function renderFrames(
  html: string,
  outDir: string,
  height: number,
  runner: Runner = run
): Promise<string[]> {
  rmSync(outDir, { recursive: true, force: true });
  mkdirSync(outDir, { recursive: true });
  const htmlFile = join(outDir, "frames.html");
  writeFileSync(htmlFile, html);
  const entry = join(REPO, "scripts/instagram-publisher.ts");
  const command = [
    process.execPath,
    ...process.execArgv,
    entry,
    "render-frames",
    htmlFile,
    outDir,
    String(height),
  ];
  const unit = `ba-events-instagram-render-${process.pid}-${Date.now()}`;
  const scoped =
    process.env.BA_INSTAGRAM_RENDER_NO_SCOPE === "1"
      ? command
      : [
          "systemd-run",
          "--user",
          "--scope",
          "--quiet",
          `--unit=${unit}`,
          "-p",
          "MemoryMax=900M",
          "-p",
          "MemorySwapMax=0",
          "-p",
          "RuntimeMaxSec=170",
          ...command,
        ];
  let result: Awaited<ReturnType<Runner>>;
  try {
    result = await runner(scoped, 180_000, REPO);
  } catch (error) {
    result = { out: "", err: (error as Error).message, code: -1 };
  }
  if (result.code !== 0) {
    const memory = availableMemoryMb();
    // Killed on timeout (code null) or failed: stop the scope so no Chromium process outlives the render.
    if (scoped !== command)
      await runner(
        ["systemctl", "--user", "stop", `${unit}.scope`],
        30_000
      ).catch(() => undefined);
    throw Object.assign(
      new Error(
        `Rendering failed (${result.code === null ? "timed out" : `exit ${result.code}`}): ${result.err.trim().slice(-500)}`
      ),
      { availableMemoryMb: memory }
    );
  }
  return readdirSync(outDir)
    .filter((name) => /^frame-\d+\.jpg$/.test(name))
    .sort((a, b) => Number(a.match(/\d+/)![0]) - Number(b.match(/\d+/)![0]))
    .map((name) => join(outDir, name));
}

// The Reel: HyperFrames 0.9.66 with its managed Chrome Headless Shell, in a memory-capped scope.

export const HYPERFRAMES = "hyperframes@0.9.66";

/** ffmpeg and ffprobe: BA_INSTAGRAM_FFMPEG_DIR, else PATH, else the newest ~/.hermes/tools/ffmpeg-*\/bin. */
export function mediaBin(name: "ffmpeg" | "ffprobe"): string {
  const dirs = [
    process.env.BA_INSTAGRAM_FFMPEG_DIR,
    ...(process.env.PATH ?? "").split(delimiter),
  ];
  const tools = join(HOME, ".hermes/tools");
  if (existsSync(tools))
    dirs.push(
      ...readdirSync(tools)
        .filter((dir) => dir.startsWith("ffmpeg-"))
        .sort()
        .reverse()
        .map((dir) => join(tools, dir, "bin"))
    );
  for (const dir of dirs)
    if (dir && existsSync(join(dir, name))) return join(dir, name);
  throw new Error(
    `No ${name} found; set BA_INSTAGRAM_FFMPEG_DIR to a directory with ffmpeg and ffprobe`
  );
}

const media = (argv: string[]) =>
  run([mediaBin(argv[0] as "ffmpeg" | "ffprobe"), ...argv.slice(1)], 300_000);

/** HyperFrames' own Chrome download. Rendering fails closed without it (Playwright's shell exits at once). */
export function managedChrome(
  root = join(HOME, ".cache/hyperframes/chrome/chrome-headless-shell")
): string {
  const builds = existsSync(root)
    ? readdirSync(root)
        .filter((name) => name.startsWith("linux-"))
        .sort()
        .reverse()
    : [];
  for (const build of builds) {
    const path = join(
      root,
      build,
      "chrome-headless-shell-linux64/chrome-headless-shell"
    );
    if (existsSync(path)) return path;
  }
  throw new Error(
    `HyperFrames' managed Chrome is missing from ${root}. Install it from ~/projects/ba-events with: npx --yes ${HYPERFRAMES} browser ensure (it needs an unzip on PATH; the VPS has none, so put a shim such as ~/.cache/hermes-handoffs/ba-reel-sample/shim first on PATH)`
  );
}

const mediaEnv = (): NodeJS.ProcessEnv => {
  const ffmpeg = mediaBin("ffmpeg");
  return {
    ...process.env,
    PATH: [dirname(ffmpeg), process.env.PATH].filter(Boolean).join(delimiter),
    HYPERFRAMES_FFMPEG_PATH: ffmpeg,
    HYPERFRAMES_FFPROBE_PATH: mediaBin("ffprobe"),
    HYPERFRAMES_TELEMETRY_DISABLED: "1",
    DO_NOT_TRACK: "1",
  };
};

/** Write the HyperFrames project for a Reel into `dir`: compositions, fonts, the logo, the flyers, GSAP, and the music. */
export async function writeReelProject(
  dir: string,
  window: RunWindow,
  events: PostEvent[],
  timing: ReelTiming,
  track: ReadyTrack,
  artwork: Artwork = {},
  catalog?: number | CatalogCounts
) {
  rmSync(dir, { recursive: true, force: true });
  // The project can only load its own files, so each flyer is copied in and referred to by its path inside the project.
  const local: Artwork = {};
  for (const [id, art] of Object.entries(artwork)) {
    local[id] = {
      ...art,
      file: `assets/art/${basename(art.file)}`,
      backdrop: `assets/art/${basename(art.backdrop)}`,
    };
  }
  for (const [path, text] of Object.entries(
    reelProject(window, events, timing, local, catalog)
  )) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), text);
  }
  const assets = join(dir, "assets");
  mkdirSync(join(assets, "fonts"), { recursive: true });
  const fonts = join(REPO, "src/features/instagram-publisher/assets/fonts");
  for (const font of readdirSync(fonts))
    copyFileSync(join(fonts, font), join(assets, "fonts", font));
  copyFileSync(join(REPO, "static/logo.svg"), join(assets, "logo.svg"));
  mkdirSync(join(assets, "art"), { recursive: true });
  for (const art of Object.values(artwork))
    for (const file of [art.file, art.backdrop])
      copyFileSync(file, join(assets, "art", basename(file)));
  copyFileSync(
    join(REPO, "node_modules/gsap/dist/gsap.min.js"),
    join(assets, "gsap.min.js")
  );
  await writeExcerpt(
    media,
    track.path,
    track.startSec,
    timing.total,
    join(assets, "music.wav")
  );
}

/**
 * Render a Reel to `<outDir>/reel.mp4` (+faststart) and `<outDir>/cover.jpg` (the cover card's hold frame). HyperFrames
 * runs in a named transient scope (1000 MB, no swap, RuntimeMaxSec 600); a timeout or error stops the whole scope.
 */
export async function renderReel(
  window: RunWindow,
  events: PostEvent[],
  timing: ReelTiming,
  track: ReadyTrack,
  outDir: string,
  artwork: Artwork = {},
  runner: Runner = run,
  chromeRoot?: string,
  catalog?: number | CatalogCounts
): Promise<string[]> {
  managedChrome(chromeRoot);
  rmSync(outDir, { recursive: true, force: true });
  const project = join(outDir, "project");
  try {
    await writeReelProject(
      project,
      window,
      events,
      timing,
      track,
      artwork,
      catalog
    );
    const raw = join(outDir, "render.mp4");
    const command = [
      "npx",
      "--yes",
      HYPERFRAMES,
      "render",
      "--quality",
      "delivery",
      "--workers",
      "1",
      "-o",
      raw,
    ];
    const unit = `ba-events-instagram-reel-${process.pid}-${Date.now()}`;
    const scoped =
      process.env.BA_INSTAGRAM_RENDER_NO_SCOPE === "1"
        ? command
        : [
            "systemd-run",
            "--user",
            "--scope",
            "--collect",
            "--quiet",
            `--unit=${unit}`,
            "-p",
            "MemoryMax=1000M",
            "-p",
            "MemorySwapMax=0",
            "-p",
            "RuntimeMaxSec=600",
            ...command,
          ];
    let result: Awaited<ReturnType<Runner>>;
    try {
      result = await runner(scoped, 620_000, project, mediaEnv());
    } catch (error) {
      result = { out: "", err: (error as Error).message, code: -1 };
    }
    if (result.code !== 0 || !existsSync(raw)) {
      const memory = availableMemoryMb();
      if (scoped !== command)
        await runner(
          ["systemctl", "--user", "stop", `${unit}.scope`],
          30_000
        ).catch(() => undefined);
      throw Object.assign(
        new Error(
          `Rendering the Reel failed (${result.code === null ? "timed out" : `exit ${result.code}`}): ${(result.err || result.out).trim().slice(-500)}`
        ),
        { availableMemoryMb: memory }
      );
    }
    // HyperFrames still writes a video when a card reported that it couldn't be laid out; that video must not go out.
    const failure = new RegExp(`${REEL_FAILURE}: [^\\n]*`).exec(
      `${result.out}\n${result.err}`
    );
    if (failure)
      throw new Error(
        `Rendering the Reel failed: ${failure[0].trim().slice(0, 300)}`
      );
    const video = join(outDir, "reel.mp4");
    const cover = join(outDir, "cover.jpg");
    const remux = await media([
      "ffmpeg",
      "-v",
      "error",
      "-y",
      "-i",
      raw,
      "-c",
      "copy",
      "-movflags",
      "+faststart",
      video,
    ]);
    if (remux.code !== 0)
      throw new Error(
        `Remuxing the Reel failed: ${remux.err.trim().slice(-300)}`
      );
    rmSync(raw, { force: true });
    await checkReel(video, timing.total);
    const holdMid = timing.cards[0]!.holdMid;
    const still = await media([
      "ffmpeg",
      "-v",
      "error",
      "-y",
      "-ss",
      String(holdMid),
      "-i",
      video,
      "-frames:v",
      "1",
      "-q:v",
      "2",
      cover,
    ]);
    if (still.code !== 0)
      throw new Error(
        `Extracting the Reel cover failed: ${still.err.trim().slice(-300)}`
      );
    return [video, cover];
  } finally {
    // The project holds the licensed audio excerpt and render.mp4 carries it too; neither outlives the render.
    rmSync(project, { recursive: true, force: true });
    rmSync(join(outDir, "render.mp4"), { force: true });
  }
}

/** Fail closed before anything is uploaded: 1080 × 1920 H.264 yuv420p at 30 fps with AAC audio, of the expected length. */
export async function checkReel(video: string, total: number) {
  const probe = await media([
    "ffprobe",
    "-v",
    "error",
    "-show_entries",
    "stream=codec_type,codec_name,width,height,pix_fmt,r_frame_rate:format=duration",
    "-of",
    "json",
    video,
  ]);
  const info = JSON.parse(probe.out || "{}") as {
    streams?: Array<{
      codec_type?: string;
      codec_name?: string;
      width?: number;
      height?: number;
      pix_fmt?: string;
      r_frame_rate?: string;
    }>;
    format?: { duration?: string | number };
  };
  const v = info.streams?.find((stream) => stream.codec_type === "video");
  const a = info.streams?.find((stream) => stream.codec_type === "audio");
  const duration = Number(info.format?.duration);
  const ok =
    v?.codec_name === "h264" &&
    v.width === 1080 &&
    v.height === 1920 &&
    v.pix_fmt === "yuv420p" &&
    v.r_frame_rate === "30/1" &&
    a?.codec_name === "aac" &&
    Math.abs(duration - total) < 0.2;
  if (!ok)
    throw new Error(
      `The rendered Reel isn't the expected 1080 × 1920 H.264/AAC at 30 fps, ${total} s: ${JSON.stringify(info).slice(0, 400)}`
    );
}

/** A listening copy of exactly the excerpt a Reel uses (MP3). */
export const writeExcerptMp3 = (
  track: ReadyTrack,
  total: number,
  out: string
) =>
  writeExcerpt(media, track.path, track.startSec, total, out, [
    "-c:a",
    "libmp3lame",
    "-b:a",
    "192k",
  ]);

export const fileHash = (paths: string[]) => {
  const hash = createHash("sha256");
  for (const path of paths) hash.update(readFileSync(path));
  return hash.digest("hex").slice(0, 16);
};

// Draft review

async function readIntakeFlyer(key: string) {
  const url = `https://api.cloudflare.com/client/v4/accounts/${CF_ACCOUNT}/r2/buckets/baeventos-intake-evidence/objects/${encodeURIComponent(key)}`;
  let response: Response;
  try {
    const token = readFileSync(CF_TOKEN_FILE, "utf8").trim();
    response = await fetchViaHttpLayer(url, {
      headers: { Authorization: `Bearer ${token}` },
      redirect: "error",
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    throw new Error(
      "Could not read retained intake evidence from R2. Check the Cloudflare token and connection."
    );
  }
  if (response.status === 404) {
    await response.body?.cancel().catch(() => undefined);
    return null;
  }
  return readArtworkBody(response).catch(() => {
    throw new Error(
      `Could not read retained intake evidence from R2 (HTTP ${response.status}).`
    );
  });
}

export const reviewResources = (ids: string[]) =>
  loadReviewResources(ids, d1Read);
export const reviewSources = (ids: string[]) =>
  loadReviewSources(ids, d1Read, readIntakeFlyer);

export async function reviewStills(
  input: Parameters<Reviewer>[0],
  dir: string
) {
  if (input.format !== "reel") return input.frames;
  const [video, cover] = input.frames;
  const mids = input.reelHoldMids;
  if (
    !video ||
    !cover ||
    mids?.length !== input.events.length + 1 ||
    mids.some((at) => !Number.isFinite(at) || at <= 0)
  ) {
    throw new Error(
      "The saved Reel has no event card sample times. Regenerate it before reviewing."
    );
  }
  const stills = [cover];
  for (const [index, at] of mids.entries()) {
    const path = join(dir, `card-${index + 1}.jpg`);
    const result = await media([
      "ffmpeg",
      "-v",
      "error",
      "-ss",
      String(at),
      "-i",
      video,
      "-frames:v",
      "1",
      "-q:v",
      "2",
      path,
    ]);
    if (result.code !== 0 || !existsSync(path))
      throw new Error(`Could not extract Reel still ${index + 1} for review.`);
    stills.push(path);
  }
  return stills;
}

export const reviewDraft: Reviewer = async (input) => {
  const config = readConfig().review;
  const key = readReviewKey(config.keyFile);
  const prompt = readFileSync(
    join(REPO, "src/features/instagram-publisher/review-prompt.md"),
    "utf8"
  );
  const sources = await reviewSources(input.events.map((event) => event.id));
  const dir = mkdtempSync(join(tmpdir(), "ba-reel-review-"));
  try {
    return await reviewWithOpenAI(
      config,
      key,
      prompt,
      input,
      await reviewStills(input, dir),
      sources
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
};

export const resolveQuestions: QuestionResolver = (input, questions) => {
  const config = readConfig().review;
  const prompt = readFileSync(
    join(REPO, "src/features/instagram-publisher/review-resolution-prompt.md"),
    "utf8"
  );
  return resolveReviewQuestionsWithOpenAI(
    config,
    readReviewKey(config.keyFile),
    prompt,
    input,
    questions
  );
};

// Slack, through Hermes' slack_api.py (it reads the bot token itself).

/** Slack explicitly rejected the request. A lost response is not a rejection. */
export class SlackRejected extends Error {}

export async function slack(
  method: string,
  args: Record<string, string>,
  api = SLACK_API
): Promise<Record<string, unknown>> {
  // The args file holds only message text and ids; the bot token stays inside slack_api.py.
  const dir = join(STATE_DIR, "tmp");
  mkdirSync(dir, { recursive: true });
  const argsFile = join(dir, `slack-${process.pid}-${Date.now()}.json`);
  writeFileSync(argsFile, JSON.stringify(args), { mode: 0o600 });
  try {
    const { out, err } = await run(
      ["python3", "-I", api, "--form", method, `@file=${argsFile}`],
      60_000
    );
    const body = (() => {
      try {
        return JSON.parse(out) as { ok?: boolean; error?: string } & Record<
          string,
          unknown
        >;
      } catch {
        return null;
      }
    })();
    if (!body?.ok) {
      const message = `Slack ${method} failed: ${body?.error ?? err.trim().slice(0, 200)}`;
      // A timeout or an internal Slack error does not prove a write failed.
      if (
        body?.ok === false &&
        typeof body.error === "string" &&
        ![
          "internal_error",
          "fatal_error",
          "request_timeout",
          "service_unavailable",
        ].includes(body.error)
      )
        throw new SlackRejected(message);
      throw new Error(message);
    }
    return body;
  } finally {
    rmSync(argsFile, { force: true });
  }
}

/** Upload the frames or the Reel's MP4 (not yet shared); the bytes go straight to Slack's upload URL. Returns file ids and titles. */
export async function slackUploadFiles(
  frames: string[],
  draftId: string
): Promise<Array<{ id: string; title: string }>> {
  const files: Array<{ id: string; title: string }> = [];
  for (const [index, path] of frames.entries()) {
    const bytes = readFileSync(path);
    const filename = `${draftId}-${index + 1}${extname(path)}`;
    const uploaded = (await slack("files.getUploadURLExternal", {
      filename,
      length: String(bytes.length),
    })) as { upload_url?: string; file_id?: string };
    const uploadUrl = uploaded.upload_url;
    const id = uploaded.file_id;
    if (!uploadUrl || !id) {
      throw new Error(
        "Slack files.getUploadURLExternal returned incomplete response"
      );
    }
    const response = await fetchViaHttpLayer(uploadUrl, {
      method: "POST",
      body: bytes,
      signal: AbortSignal.timeout(180_000),
    });
    if (!response.ok)
      throw new Error(`Slack file upload failed: HTTP ${response.status}`);
    files.push({ id, title: filename });
  }
  return files;
}

/** Share uploaded files as one approval preview. */
export const slackShareFiles = (
  files: Array<{ id: string; title: string }>,
  text: string,
  channel: string
) =>
  slack("files.completeUploadExternal", {
    files: JSON.stringify(files),
    channel_id: channel,
    initial_comment: text,
  });

/** The ts of the message a shared file landed in. Slack fills `shares` a moment after the upload completes. */
export async function slackShareTs(
  fileId: string,
  channel: string
): Promise<string | null> {
  for (let attempt = 0; attempt < 10; attempt++) {
    const info = (await slack("files.info", { file: fileId })) as {
      file?: {
        shares?: {
          public?: Record<string, Array<{ ts?: string }>>;
          private?: Record<string, Array<{ ts?: string }>>;
        };
      };
    };
    const ts =
      info.file?.shares?.public?.[channel]?.[0]?.ts ??
      info.file?.shares?.private?.[channel]?.[0]?.ts;
    if (ts) return ts;
    await sleep(3_000);
  }
  return null;
}

const REVIEW_PART_EVENT = "ba_eventos_review_part";
export const slackPost = (
  text: string,
  threadTs: string | null,
  channel: string,
  broadcast = false,
  call: typeof slack = slack,
  receipt?: ReviewPartReceipt
) =>
  call("chat.postMessage", {
    channel,
    text,
    unfurl_links: "false",
    ...(threadTs ? { thread_ts: threadTs } : {}),
    ...(threadTs && broadcast ? { reply_broadcast: "true" } : {}),
    ...(receipt
      ? {
          metadata: JSON.stringify({
            event_type: REVIEW_PART_EVENT,
            event_payload: { id: receipt.id },
          }),
        }
      : {}),
  });

const reviewReceiptPage = Schema.Struct({
  messages: Schema.Array(
    Schema.Struct({
      ts: Schema.String,
      metadata: Schema.optionalKey(Schema.Unknown),
    })
  ),
  has_more: Schema.optionalKey(Schema.Boolean),
  response_metadata: Schema.optionalKey(
    Schema.Struct({ next_cursor: Schema.optionalKey(Schema.String) })
  ),
});
const reviewReceiptMetadata = Schema.Struct({
  event_type: Schema.Literal(REVIEW_PART_EVENT),
  event_payload: Schema.Struct({ id: Schema.String }),
});

/** Read the exact receipt before retrying an unclear write; an incomplete scan is not an absent message. */
export async function slackReviewReceipt(
  channel: string,
  threadTs: string | null,
  receipt: ReviewPartReceipt,
  call: typeof slack = slack
) {
  let cursor: string | undefined;
  for (let page = 0; page < 5; page++) {
    const result = Schema.decodeUnknownSync(reviewReceiptPage)(
      await call(
        threadTs ? "conversations.replies" : "conversations.history",
        {
          channel,
          ...(threadTs ? { ts: threadTs } : {}),
          oldest: String((receipt.since - 60_000) / 1000),
          include_all_metadata: "true",
          limit: "100",
          ...(cursor ? { cursor } : {}),
        },
        process.env.BA_INSTAGRAM_SLACK_READ_API ?? SLACK_API
      )
    );
    const match = result.messages.find((message) =>
      (() => {
        const parsed = Schema.decodeUnknownResult(reviewReceiptMetadata)(
          message.metadata
        );
        return (
          parsed._tag === "Success" &&
          parsed.success.event_payload.id === receipt.id
        );
      })()
    );
    if (match?.ts) return match.ts;
    cursor = result.response_metadata?.next_cursor || undefined;
    if (!cursor && !result.has_more) return null;
    if (!cursor) break;
  }
  throw new Error("Slack did not finish reading the review receipt.");
}

export async function slackPermalink(
  ts: string,
  channel: string,
  call: typeof slack = slack
): Promise<string> {
  const { permalink } = await call("chat.getPermalink", {
    channel,
    message_ts: ts,
  });
  if (typeof permalink !== "string" || !permalink)
    throw new Error("Slack chat.getPermalink returned no permalink");
  return permalink;
}

export async function slackReactions(ts: string, channel: string) {
  const { message } = (await slack("reactions.get", {
    channel,
    timestamp: ts,
    full: "true",
  })) as {
    message?: { reactions?: Array<{ name: string; users?: string[] }> };
  };
  if (!message)
    throw new Error("Slack reactions.get returned no preview message");
  return message.reactions;
}

// R2, through the Cloudflare API with the same token file bin/ba-d1-read.sh reads.

const CONTENT_TYPES: Record<string, string> = {
  ".jpg": "image/jpeg",
  ".mp4": "video/mp4",
};

export async function r2Put(bucket: string, key: string, path: string) {
  const token = readFileSync(CF_TOKEN_FILE, "utf8").trim();
  const url = `https://api.cloudflare.com/client/v4/accounts/${CF_ACCOUNT}/r2/buckets/${bucket}/objects/${key.split("/").map(encodeURIComponent).join("/")}`;
  const response = await fetchViaHttpLayer(url, {
    method: "PUT",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": CONTENT_TYPES[extname(key)] ?? "application/octet-stream",
    },
    body: readFileSync(path),
    signal: AbortSignal.timeout(180_000),
  });
  if (!response.ok)
    throw new Error(`R2 upload of ${key} failed: HTTP ${response.status}`);
}

// The Instagram token

/** `expires_at` is an ISO date, or "never" for a system-user token, which has no expiry and no refresh. */
export interface InstagramToken {
  access_token: string;
  ig_user_id: string;
  expires_at: string;
  refreshed_at?: string;
}

export type TokenCheck =
  | { state: "missing" }
  | { state: "ok"; token: InstagramToken; warning: string | null };

const DAY = 86_400_000;

/** Read the token, refresh it when it's more than 7 days old, and say whether it needs Hermes. Never prints it. */
export async function loadToken(
  now: Date,
  fetchImpl: typeof fetch = fetch,
  file = TOKEN_FILE
): Promise<TokenCheck> {
  if (!existsSync(file)) return { state: "missing" };
  const json = readFileSync(file, "utf8");
  let token: InstagramToken;
  // JSON parse errors can include a snippet of the secret-bearing file.
  try {
    token = JSON.parse(json) as InstagramToken;
  } catch {
    throw new Error("The Instagram token file contains invalid JSON.");
  }
  if (!token?.access_token || !token.ig_user_id || !token.expires_at)
    throw new Error("The Instagram token file is missing required fields.");
  if (token.expires_at === "never")
    return { state: "ok", token, warning: null };
  const issued = Date.parse(token.refreshed_at ?? "") || statSync(file).mtimeMs;
  let warning: string | null = null;
  if (
    now.getTime() - issued > 7 * DAY &&
    Date.parse(token.expires_at) > now.getTime()
  ) {
    try {
      const url = `https://graph.instagram.com/refresh_access_token?grant_type=ig_refresh_token&access_token=${encodeURIComponent(token.access_token)}`;
      const response = await fetchImpl(url, {
        signal: AbortSignal.timeout(30_000),
      });
      const body = (await response.json().catch(() => null)) as {
        access_token?: unknown;
        expires_in?: unknown;
        error?: { message?: string };
      } | null;
      if (
        !response.ok ||
        typeof body?.access_token !== "string" ||
        typeof body?.expires_in !== "number"
      ) {
        throw new Error(body?.error?.message ?? `HTTP ${response.status}`);
      }
      token.access_token = body.access_token;
      token.expires_at = new Date(
        now.getTime() + body.expires_in * 1000
      ).toISOString();
      token.refreshed_at = now.toISOString();
      writeJson(file, token);
    } catch (error) {
      warning = `The Instagram token refresh failed: ${(error as Error).message}`;
    }
  }
  const daysLeft = (Date.parse(token.expires_at) - now.getTime()) / DAY;
  if (daysLeft < 10)
    warning = [
      warning,
      `The Instagram token expires in ${Math.max(0, Math.floor(daysLeft))} days (${token.expires_at}).`,
    ]
      .filter(Boolean)
      .join(" ");
  return { state: "ok", token, warning };
}

// Alerts

const ALERT_TIMEOUT_MS = 180_000;
const alertKey = (key: string) => `ba-events/instagram/${key}`;

/** Read only the open record; a closed finding must not lend its old fingerprint to a new alert. */
export function openAlertFingerprint(
  key: string,
  state = process.env.ALERT_STATE || join(HOME, ".local/state/alerts")
) {
  const namespaced = alertKey(key);
  const dir = join(state, "open");
  if (!/^[\w-]+(?:\/[\w-]+)*$/u.test(key) || !existsSync(dir)) return;
  const read = (path: string, matchKey: boolean) => {
    try {
      const item: unknown = JSON.parse(readFileSync(path, "utf8"));
      if (
        item &&
        typeof item === "object" &&
        "fingerprint" in item &&
        typeof item.fingerprint === "string" &&
        (!matchKey || ("key" in item && item.key === namespaced))
      )
        return item.fingerprint;
    } catch {
      /* A record can move to closed while we look for it. */
    }
  };
  const direct = read(join(dir, `${namespaced}.json`), false);
  if (direct !== undefined) return direct;
  // Some installs store the open records under flat filenames; match the stored key rather than guessing a slug.
  for (const file of readdirSync(dir, { withFileTypes: true })) {
    if (!file.isFile() || !file.name.endsWith(".json")) continue;
    const fingerprint = read(join(dir, file.name), true);
    if (fingerprint !== undefined) return fingerprint;
  }
}

export async function alert(
  key: string,
  title: string,
  text: string,
  fingerprint?: string,
  runner: Runner = run,
  timeoutMs = ALERT_TIMEOUT_MS
) {
  const { err, code } = await runner(
    [
      ALERT,
      "raise",
      alertKey(key),
      "--title",
      title,
      "--text",
      text,
      ...(fingerprint === undefined ? [] : ["--fingerprint", fingerprint]),
    ],
    timeoutMs
  );
  if (code !== 0) log(`alert raise failed: ${err.trim()}`);
  return code === 0;
}

export async function resolveAlert(key: string, text?: string) {
  const { err, code } = await run(
    [
      ALERT,
      "resolve",
      alertKey(key),
      ...(text === undefined ? ["--quiet"] : ["--text", text]),
    ],
    ALERT_TIMEOUT_MS
  );
  if (code !== 0) log(`alert resolve failed: ${err.trim()}`);
  return code === 0;
}
