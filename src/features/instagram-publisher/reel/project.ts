/**
 * The Este finde Reel as a HyperFrames 0.9.66 project, in the website's look (look.ts). Pure: it returns the files;
 * `runtime.ts` writes them next to the assets, the flyers, and the music and renders them.
 *
 * Timing: snappy 12–18 s total runtime. Cover and closing cards target 1.45 s holds and event cards target
 * clamp(1.25 s, 1.38 s, 1.0 + 0.03 × W) after a 0.25 s entrance and before a 0.15 s exit, rounded to whole beats
 * and budgeted across the Reel so every cut lands on a beat and 4–6 event Reels stay strictly within 12–18 s.
 * Full details and venue handles live in the caption.
 */
import type { Artwork } from "../artwork.ts";
import {
  REEL_CLOSING,
  cardKicker,
  cover,
  reelClosingHeadline,
} from "../copy.ts";
import type { RunWindow } from "../formats.ts";
import {
  CORAL,
  FIT_JS,
  INK,
  LIME,
  LOOK_CSS,
  PAPER,
  SOFT,
  artOf,
  backdrop,
  collage,
  esc,
  flyerZone,
  fontFaces,
  logoImg,
  mosaic,
} from "../look.ts";
import type { CatalogCounts, PostEvent } from "../select.ts";

export const FPS = 30;
/** A card prints this to the browser console when it can't be laid out (a font file didn't load). */
export const REEL_FAILURE = "BA_REEL_CARD_FAILED";
export const REEL_SIZE = { width: 1080, height: 1920 } as const;
const ENTER = 0.25;
const EXIT = 0.15;

/** Seconds rounded to a whole frame, then to the millisecond. */
const fr = (t: number) => Math.round((Math.round(t * FPS) / FPS) * 1000) / 1000;
const r3 = (x: number) => Math.round(x * 1000) / 1000;

export interface CardTiming {
  id: string;
  W: number;
  C: number;
  H: number;
  beats: number;
  start: number;
  end: number;
  length: number;
  holdMid: number;
}
export interface ReelTiming {
  bpm: number;
  total: number;
  cards: CardTiming[];
}

export type ReelCardRole = "cover" | "event" | "closing";

const ROLE_HOLD: Record<ReelCardRole, (words: number) => number> = {
  cover: () => 1.45,
  closing: () => 1.45,
  event: (words) => Math.min(1.38, Math.max(1.25, 1.0 + 0.03 * words)),
};

/** W counts words and numbers ("·" and "—" are not words), C counts characters with the texts joined by spaces. */
export function holdFor(
  texts: string[],
  beat: number,
  role: ReelCardRole = "event"
) {
  const s = texts.join(" ");
  const W = s.split(/\s+/).filter((word) => /[\p{L}\p{N}]/u.test(word)).length;
  const C = s.length;
  const H = ROLE_HOLD[role](W);
  const beats = Math.ceil((ENTER + H + EXIT) / beat - 1e-9);
  return { W, C, H, beats };
}

interface Card {
  id: string;
  role: ReelCardRole;
  texts: string[];
  event?: PostEvent;
}

function cards(
  window: RunWindow,
  events: PostEvent[],
  catalog?: number | CatalogCounts
): Card[] {
  const c = cover("reel", window, events.length);
  return [
    { id: "cover", role: "cover", texts: [c.kicker, ...c.headline] },
    ...events.map((event, i) => ({
      id: `e${i + 1}`,
      role: "event" as const,
      event,
      texts: [
        cardKicker("reel", event),
        event.title,
        event.venue,
        event.barrio,
        event.price,
      ].filter((t): t is string => Boolean(t)),
    })),
    {
      id: "closing",
      role: "closing",
      texts: [
        reelClosingHeadline(events.length, catalog),
        REEL_CLOSING.button,
        REEL_CLOSING.footer,
      ],
    },
  ];
}

const MIN_REEL_SECONDS = 12;
const MAX_REEL_SECONDS = 18;

export function reelTiming(
  window: RunWindow,
  events: PostEvent[],
  bpm: number,
  catalog?: number | CatalogCounts
): ReelTiming {
  if (events.length < 4 || events.length > 6)
    throw new Error(`The Reel takes 4 to 6 events, got ${events.length}`);
  if (!(bpm >= 40 && bpm <= 220)) throw new Error(`Implausible BPM ${bpm}`);
  const beat = 60 / bpm;
  const minBeats = Math.ceil(MIN_REEL_SECONDS / beat - 1e-9);
  const maxBeats = Math.floor(MAX_REEL_SECONDS / beat + 1e-9);
  const draft = cards(window, events, catalog).map((card) => ({
    id: card.id,
    role: card.role,
    ...holdFor(card.texts, beat, card.role),
  }));
  let totalBeats = draft.reduce((sum, card) => sum + card.beats, 0);
  // Keep every cut on a whole beat while fitting the whole Reel inside [12 s, 18 s].
  while (
    (totalBeats > maxBeats || fr(totalBeats * beat) > MAX_REEL_SECONDS) &&
    draft.some((card) => card.beats > 2)
  ) {
    let pick = -1;
    for (let i = draft.length - 1; i >= 0; i -= 1) {
      const card = draft[i]!;
      if (card.beats <= 2) continue;
      if (pick === -1) {
        pick = i;
        continue;
      }
      const best = draft[pick]!;
      const cardIsEvent = card.role === "event";
      const bestIsEvent = best.role === "event";
      if (
        card.beats > best.beats ||
        (card.beats === best.beats && cardIsEvent && !bestIsEvent) ||
        (card.beats === best.beats &&
          cardIsEvent === bestIsEvent &&
          card.W < best.W)
      ) {
        pick = i;
      }
    }
    if (pick === -1) break;
    draft[pick]!.beats -= 1;
    totalBeats -= 1;
  }
  while (totalBeats < minBeats || fr(totalBeats * beat) < MIN_REEL_SECONDS) {
    let pick = -1;
    for (let i = 0; i < draft.length; i += 1) {
      const card = draft[i]!;
      if (pick === -1) {
        pick = i;
        continue;
      }
      const best = draft[pick]!;
      const cardIsBookend = card.role !== "event";
      const bestIsBookend = best.role !== "event";
      if (
        card.beats < best.beats ||
        (card.beats === best.beats && cardIsBookend && !bestIsBookend) ||
        (card.beats === best.beats &&
          cardIsBookend === bestIsBookend &&
          card.W > best.W)
      ) {
        pick = i;
      }
    }
    if (pick === -1) break;
    draft[pick]!.beats += 1;
    totalBeats += 1;
  }
  let at = 0;
  const list = draft.map((card) => {
    const startBeat = at;
    at += card.beats;
    return { ...card, startBeat };
  });
  // Each cut is rounded to a frame once, from its own beat index, so errors never accumulate.
  const cuts = [
    ...list.map((card) => fr(card.startBeat * beat)),
    fr(at * beat),
  ];
  return {
    bpm,
    total: cuts.at(-1)!,
    cards: list.map((card, i) => {
      const length = r3(cuts[i + 1]! - cuts[i]!);
      return {
        id: card.id,
        W: card.W,
        C: card.C,
        H: r3(card.H),
        beats: card.beats,
        start: cuts[i]!,
        end: cuts[i + 1]!,
        length,
        holdMid: r3(cuts[i]! + ENTER + (length - ENTER - EXIT) / 2),
      };
    }),
  };
}

/**
 * Instagram's Reel chrome covers the right edge and the lower third, so the words stay in x 80–916 and y 226–1330 (the
 * band the approved v3 used). A card's panel is only as tall as its words and ends just under the band; it never
 * starts above SEAM. The flyer takes the space above it, and its blur fills the frame, under and below the panel too.
 */
const BAND = { left: 80, width: 836, top: 226, bottom: 1330 } as const;
const SEAM = 960;
const PANEL_PAD = 24;
const GAP = 26;
const ZOOM = 1.04;

const CSS = `
${fontFaces("assets/fonts")}
#root{position:absolute;inset:0;overflow:hidden;color:${PAPER};font-family:'DM Sans',sans-serif;background:${INK}}
:where(#root *){box-sizing:border-box;margin:0;padding:0}
${LOOK_CSS}
.bg{position:absolute;inset:0;background:${INK}}
.stage{position:absolute;inset:0}
.out{position:absolute;inset:0}
.panel{position:absolute;left:40px;right:40px;bottom:${1920 - BAND.bottom - PANEL_PAD}px;background:${INK};border-radius:24px;padding:22px 40px ${PANEL_PAD}px}
.panel>div{width:${BAND.width}px}
.text{position:absolute;left:${BAND.left}px;width:${BAND.width}px}
.kicker{color:${LIME};font-size:44px;font-weight:700;line-height:1.1;letter-spacing:.06em;text-transform:uppercase}
.title{line-height:1.06;overflow-wrap:anywhere;margin-top:8px}
.venue-name{font-weight:600;line-height:1.15;margin-top:18px;overflow-wrap:anywhere}
/* Keep the panel below the flyer seam when both the title and venue take two lines. */
.panel:has(.title[data-fit-lines="2"]):has(.venue-name[data-fit-lines="2"]){
  padding-top:10px;
  & .title{line-height:1;margin-top:4px}
  & .venue-name{line-height:1.1;margin-top:6px}
}
.meta{display:flex;align-items:center;gap:24px;margin-top:6px;min-height:62px}
.barrio{color:${SOFT};font-size:42px;line-height:1.2;min-width:0}
.pill{font-size:40px;padding:9px 24px}
.stack{position:absolute;left:${BAND.left - 20}px;width:${BAND.width + 20}px;display:flex;flex-direction:column;align-items:flex-start}
.stack .chip{font-size:44px;padding:12px 20px;margin-bottom:10px}
.stack .hbox{padding:22px 30px 28px}
.btn{font-size:38px;padding:22px 34px}
.link{font-size:44px;font-weight:600;line-height:1.2;margin-top:44px}
.rule{width:120px;height:6px;background:${CORAL}}
`;

// In-page helpers: the text is fitted once, after the fonts load, before the timeline is built.
const HELPERS = `${FIT_JS}
  var IN = { opacity: 0, y: 14, filter: "blur(6px)" };
  var LAND = { opacity: 1, y: 0, filter: "blur(0px)", duration: 0.15, ease: "expo.out" };
  var OUT = { opacity: 0, filter: "blur(6px)", duration: ${EXIT}, ease: "power3.in" };`;

const scene = (id: string, body: string, script: string) => `<template>
  <style>${CSS}</style>
  <div id="root" data-composition-id="${id}" data-width="1080" data-height="1920">
${body}
  </div>
  <script>
  (function () {${HELPERS}
    var root = document.querySelector('[data-composition-id="${id}"]');
    fontsLoaded(root).then(function () {
      layout(root);
      var tl = gsap.timeline({ paused: true });
${script}
      window.__timelines["${id}"] = tl;
    }).catch(function (error) {
      // Without a timeline the render would wait for this card until it times out. Register an empty one, and say why:
      // runtime.ts fails the render when it sees this line.
      window.__timelines["${id}"] = gsap.timeline({ paused: true });
      console.error("${REEL_FAILURE}: ${id}: " + (error && error.message || error));
    });
  })();
  </script>
</template>
`;

const LOGO = logoImg("assets/logo.svg", BAND.left - 8, BAND.top, 56);
/** Smaller on an event card, so the flyer starts sooner under it and a tall flyer fits beside it. */
const CARD_LOGO = logoImg("assets/logo.svg", 64, BAND.top, 44);

/**
 * index.html and compositions/<id>.html. The project also needs assets/ (fonts, the logo, gsap, the flyers `artwork`
 * points at, as paths relative to the project) and assets/music.wav.
 */
export function reelProject(
  window: RunWindow,
  events: PostEvent[],
  timing: ReelTiming,
  artwork: Artwork = {},
  catalog?: number | CatalogCounts
): Record<string, string> {
  const files: Record<string, string> = {};
  const dur = (id: string) =>
    timing.cards.find((card) => card.id === id)!.length;
  const arts = artOf(events, artwork);
  const c = cover("reel", window, events.length);

  {
    // Cover: on screen from frame 0 with no entrance (the thumbnail). Its words sit inside the profile grid's centre 3:4 crop (y 240–1680).
    const D = dur("cover");
    files["compositions/cover.html"] = scene(
      "cover",
      `
    <div class="bg"></div>
    <div id="cover-stage" class="stage clip" data-start="0" data-duration="${D}">
      <div id="cover-out" class="out">
        ${backdrop(arts)}
        ${collage(arts, { x: 40, y: 300, w: 1000, h: 650 }, 0.52)}
        ${LOGO}
        <div class="stack" style="bottom:${1920 - BAND.bottom}px" data-hold>
          <span id="cover-kicker" class="chip" data-role="kicker">${esc(c.kicker)}</span>
          <div class="hbox"><div id="cover-title" class="display" data-role="headline" data-fit="124,88,3" data-shrink style="max-width:${BAND.width - 40}px">${esc(c.headline[0])}</div></div>
        </div>
      </div>
    </div>`,
      `      tl.fromTo("#cover-out", { opacity: 1, filter: "blur(0px)" }, OUT, ${r3(D - EXIT)});`
    );
  }

  events.forEach((event, i) => {
    const id = `e${i + 1}`;
    const D = dur(id);
    const art = artwork[event.id];
    const pill = event.price
      ? `<span id="${id}-pill" class="pill${event.price === "Gratis" ? " free" : ""}" data-role="pill">${esc(event.price)}</span>`
      : "";
    // Just under the logo at full width, or beside it from higher up (a tall flyer is larger there).
    const boxes = [
      { x: 60, y: BAND.top + 58, w: 960, h: SEAM - GAP - BAND.top - 58 },
      { x: 284, y: 130, w: 512, h: SEAM - GAP - 130 },
    ];
    files[`compositions/${id}.html`] = scene(
      id,
      `
    <div class="bg"></div>
    <div id="${id}-stage" class="stage clip" data-start="0" data-duration="${D}">
      <div id="${id}-out" class="out">
        ${flyerZone(id, event, art, 1920, boxes, [84, 52], { panel: `${id}-panel`, gap: GAP })}
        ${CARD_LOGO}
        <div id="${id}-panel" class="panel" data-hold>
          <div id="${id}-kicker" class="kicker" data-role="kicker">${esc(cardKicker("reel", event))}</div>
          <div id="${id}-title" class="display title" data-role="title" data-fit="68,50,2">${esc(event.title)}</div>
          <div id="${id}-venue" class="venue-name" data-role="venue" data-fit="50,40,1,2">${esc(event.venue)}</div>
          <div id="${id}-meta" class="meta"><span id="${id}-barrio" class="barrio one" data-role="barrio">${esc(event.barrio)}</span>${pill}</div>
        </div>
      </div>
    </div>`,
      `      tl.fromTo("#${id}-zone", { opacity: 0 }, { opacity: 1, duration: 0.2, ease: "power2.out" }, 0);
      tl.fromTo("#${id}-panel", { opacity: 0 }, { opacity: 1, duration: 0.16, ease: "power2.out" }, 0);${
        art
          ? `
      tl.fromTo("#${id}-fly", { scale: 1 }, { scale: ${ZOOM}, duration: ${r3(D)}, ease: "none" }, 0);`
          : ""
      }
      tl.fromTo("#${id}-kicker", IN, LAND, 0);
      tl.fromTo("#${id}-title", IN, LAND, 0.03);
      tl.fromTo("#${id}-venue", IN, LAND, 0.06);
      tl.fromTo("#${id}-meta", IN, LAND, 0.09);${
        pill
          ? `
      tl.fromTo("#${id}-pill", { scale: 0.85 }, { scale: 1, duration: 0.15, ease: "expo.out" }, 0.09);`
          : ""
      }
      tl.fromTo("#${id}-out", { opacity: 1, filter: "blur(0px)" }, OUT, ${r3(D - EXIT)});`
    );
  });

  {
    // Closing: the post's flyers, dimmed, behind the last words; holds to the end.
    const D = dur("closing");
    files["compositions/closing.html"] = scene(
      "closing",
      `
    <div class="bg"></div>
    <div id="closing-mosaic" class="stage">${mosaic(arts, 1080, 1920)}</div>
    <div id="closing-stage" class="stage clip" data-start="0" data-duration="${D}">
      ${LOGO}
      <div class="text" style="bottom:${1920 - BAND.bottom}px" data-hold>
        <div id="closing-rule" class="rule"></div>
        <div id="closing-title" class="display" data-role="headline" data-fit="124,92,2" style="line-height:1.02;margin-top:36px;text-wrap:balance">${esc(reelClosingHeadline(events.length, catalog))}</div>
        <div id="closing-cta" style="margin-top:56px"><span class="btn" data-role="button">${esc(REEL_CLOSING.button)}</span></div>
        <div id="closing-link" class="link" data-role="foot">${esc(REEL_CLOSING.footer)}</div>
      </div>
    </div>`,
      `      tl.fromTo("#closing-mosaic", { opacity: 0 }, { opacity: 1, duration: 0.25, ease: "power2.out" }, 0);
      tl.fromTo("#closing-rule", IN, LAND, 0);
      tl.fromTo("#closing-title", IN, LAND, 0.03);
      tl.fromTo("#closing-cta", IN, LAND, 0.06);
      tl.fromTo("#closing-link", IN, LAND, 0.1);`
    );
  }

  const hosts = timing.cards
    .map(
      (card) =>
        `      <div id="${card.id}" data-composition-id="${card.id}" data-composition-src="compositions/${card.id}.html" data-start="${card.start}" data-duration="${card.length}" data-track-index="1" data-track-kind="graphics" data-width="1080" data-height="1920"></div>`
    )
    .join("\n");
  files["index.html"] = `<!doctype html>
<html lang="es">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=1080, height=1920" />
    <script src="assets/gsap.min.js"></script>
    <style>
      * { margin: 0; padding: 0; box-sizing: border-box; }
      html, body { margin: 0; width: 1080px; height: 1920px; overflow: hidden; background: ${INK}; }
      #root { position: relative; width: 1080px; height: 1920px; }
    </style>
  </head>
  <body>
    <div id="root" data-composition-id="main" data-start="0" data-duration="${timing.total}" data-fps="${FPS}" data-width="1080" data-height="1920">
${hosts}
      <audio id="music" src="assets/music.wav" data-start="0" data-duration="${timing.total}" data-track-index="2" data-volume="1"></audio>
    </div>
    <script>
      window.__timelines["main"] = gsap.timeline({ paused: true });
    </script>
  </body>
</html>
`;
  files["hyperframes.json"] =
    `${JSON.stringify({ paths: { blocks: "compositions", components: "compositions/components", assets: "assets" }, media: { autoProxy: true } }, null, 2)}\n`;
  files["meta.json"] = `${JSON.stringify({ id: "reel", name: "reel" })}\n`;
  return files;
}
