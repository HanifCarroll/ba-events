import { NEIGHBORHOODS } from "#shared/lib/types.ts";

import type { FixReceipt } from "./catalog-fix.ts";
import { cardDay } from "./copy.ts";
import { englishDates } from "./format.ts";
import type { FormatKey } from "./formats.ts";
import type { ReviewResources } from "./review-evidence.ts";
import type {
  QuestionEvidence,
  ReviewCitation,
  ReviewSelection,
  VenueAddress,
} from "./review-resolution.ts";
import type { ReviewEvidenceFlag } from "./review.ts";
import type { PostEvent } from "./select.ts";

export interface ReviewPartReceipt {
  id: string;
  since: number;
}
export interface ReviewReplyDelivery {
  channel: string;
  threadTs: string | null;
  parts: string[];
  /** An uncertain first notice can be reconciled, but never sent again. */
  firstDecision?: {
    text: string;
    receipt: ReviewPartReceipt;
    broadcast: boolean;
  };
  parent?: ReviewPartReceipt;
  inFlight?: ReviewPartReceipt;
}

// Keep the rendered destination intact, but do not republish credentials or private signed links.
export function publicReviewUrl(value: string) {
  if (value.length > 2048 || /[<>|\s]/u.test(value)) return false;
  const url = URL.parse(value);
  return (
    !!url &&
    ["https:", "http:"].includes(url.protocol) &&
    !url.username &&
    !url.password &&
    !/(?:^|[?&#])[^=&?#]*(?:token|secret|password|signature|credential|api[_-]?key)[^=&?#]*=/iu.test(
      decodeURIQuery(url)
    )
  );
}

function slackLink(value: string, label?: string) {
  return publicReviewUrl(value)
    ? `<${value.replaceAll("&", "&amp;")}${label ? `|${label}` : ""}>`
    : null;
}

function decodeURIQuery(url: URL) {
  try {
    return decodeURIComponent(`${url.search}${url.hash}`);
  } catch {
    return `${url.search}${url.hash}`;
  }
}

/** Findings are prose. Render only individually validated public URLs as links, not Slack markup from the investigator. */
export function withReviewLinks(value: string) {
  return value
    .split(/(https?:\/\/[^\s<>|"“”]+)/giu)
    .map((part, index) => {
      if (index % 2 === 0) return slackLiteral(part);
      const url = part.replace(/[),.;!?]+$/u, "");
      return `${slackLink(url) ?? "[link omitted]"}${slackLiteral(part.slice(url.length))}`;
    })
    .join("");
}

/** Quote model and catalog text without allowing Slack mentions or markup. */
export function slackLiteral(
  value: string,
  format: "plain" | "quote" = "plain"
) {
  const escaped = value
    .replace(/[\r\n]+/g, " ")
    .replaceAll("`", "'")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
  return format === "quote" && /[*_~]/u.test(escaped)
    ? `\`${escaped}\``
    : escaped.replace(/[*_~]/g, "");
}

const INLINE_SOURCE = /\s*\(?(https?:\/\/[^\s<>|"“”]+)(?:\s+—\s+“([^”]+)”)?/giu;

/** Keep citations out of the verdict; put them in the labeled links instead. */
export function reviewProse(value: string) {
  return value
    .replace(INLINE_SOURCE, "")
    .replace(/\b[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}\b/giu, "the event")
    .replace(/[:;–—-]\s*$/u, "")
    .trim();
}

export function reviewField(field: string | null) {
  const normalized = field
    ?.trim()
    .toLowerCase()
    .replace(/[_\s-]+/gu, " ");
  if (!normalized) return "content";
  switch (normalized) {
    case "barrio":
    case "neighborhood":
      return "neighborhood";
    case "name":
    case "title":
      return "title";
    case "starts at":
    case "time":
    case "start time":
      return "start time";
    case "ends at":
    case "end time":
      return "end time";
    case "render":
    case "rendering":
      return "rendering";
    case "ticket":
    case "ticket url":
    case "ticket link":
      return "ticket link";
    case "is free":
      return "free admission";
    case "description display es":
      return "Spanish description";
    case "description display en":
      return "English description";
    case "description summary es":
      return "Spanish summary";
    case "description summary en":
      return "English summary";
    default:
      return normalized || "content";
  }
}

const reviewFields = new Set([
  "title",
  "start time",
  "end time",
  "neighborhood",
  "rendering",
  "ticket link",
  "price",
  "free admission",
  "venue",
  "address",
  "summary",
  "Spanish summary",
  "English summary",
  "Spanish description",
  "English description",
  "description",
  "date",
  "artwork",
  "scope",
  "status",
  "category",
  "handle",
  "catalog correction",
]);
export function knownReviewField(field: string | null) {
  const label = reviewField(field);
  return reviewFields.has(label) ? label : undefined;
}

function cardText(
  card: Partial<PostEvent> | undefined,
  field: string,
  format?: FormatKey
) {
  if (!card) return undefined;
  const values: Record<string, string | null | undefined> = {
    title: card.title,
    "start time": card.time,
    "end time": card.time,
    neighborhood: card.barrio,
    venue: card.venue,
    summary: card.description,
    "Spanish summary": card.description,
    description: card.description,
    price: card.price,
    "free admission": card.price,
    date:
      card.date &&
      (format
        ? cardDay(format, card.date)
        : englishDates(card.date, card.date, "compact")),
    handle: card.handle && `@${card.handle}`,
  };
  return Object.hasOwn(values, field) ? values[field] : undefined;
}

export function reviewCardClaim(
  card: Partial<PostEvent> | undefined,
  field: string,
  format?: FormatKey
) {
  const value = cardText(card, field, format);
  if ((field === "price" || field === "free admission") && value)
    return `The card shows “${value}”`;
  return value ? `The card shows “${value}” as the ${field}` : undefined;
}

/** Older records have no language contract. Describe their saved outcome and displayed fact in English;
 * the original prose stays in private state and the evidence excerpts remain verbatim. */
export function operatorReviewProse(
  value: string,
  field: string | null,
  outcome: "question" | "wrong" | "exclude" | "ok",
  language?: "en",
  card?: Partial<PostEvent>,
  format?: FormatKey
) {
  if (language === "en") return reviewProse(value);
  const label = knownReviewField(field) ?? "content";
  const claim = reviewCardClaim(card, label, format);
  if (outcome === "question") {
    const name = label === "price" ? "admission price" : label;
    return claim
      ? `${claim}. Is the ${name} correct?`
      : `Can you confirm the ${name} shown on the preview?`;
  }
  if (outcome === "exclude")
    return claim
      ? `${claim}. The source contradicts it.`
      : "The source contradicts a detail on this card.";
  if (outcome === "ok")
    return `The sources support the ${label} on the preview.`;
  if (label === "catalog correction")
    return "Hermes should verify the saved catalog correction in the details.";
  return `The review found a problem with the ${label}.`;
}

export function inlineReviewSources(
  ...values: Array<string | undefined | null>
): ReviewCitation[] {
  return values.flatMap((value) =>
    [...(value ?? "").matchAll(INLINE_SOURCE)].flatMap(([, raw, quote]) => {
      const url = raw!.replace(/[),.;!?]+$/u, "");
      return publicReviewUrl(url) ? [{ url, quote: quote ?? "" }] : [];
    })
  );
}

const fold = (text: string) =>
  text
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toUpperCase()
    .replace(/\s+/gu, " ");
export const streetForUsig = (street: string) =>
  fold(street)
    .replace(/^CALLE /u, "")
    .replace(/^(?:AV\.?|AVDA\.?|AVENIDA) (.+)$/u, "$1 AV.")
    .replace(/ AV$/u, " AV.");

export interface ReviewBarrioLookup {
  url: string;
  address: string;
  barrio: string | null;
  status: "checked" | "unavailable";
}

export async function lookupReviewBarrio(
  address: VenueAddress,
  fetchImpl: typeof fetch = fetch
): Promise<ReviewBarrioLookup> {
  const street = streetForUsig(address.street);
  const url = `https://ws.usig.buenosaires.gob.ar/datos_utiles?calle=${encodeURIComponent(street)}&altura=${address.number}`;
  const lookup: ReviewBarrioLookup = {
    url,
    address: `${street} ${address.number}`,
    barrio: null,
    status: "unavailable",
  };
  try {
    const response = await fetchImpl(url, {
      redirect: "error",
      signal: AbortSignal.timeout(4_000),
    });
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined);
      return lookup;
    }
    const result: unknown = await response.json();
    if (
      result &&
      typeof result === "object" &&
      "barrio" in result &&
      (typeof result.barrio === "string" || result.barrio === null)
    ) {
      lookup.status = "checked";
      const barrio = result.barrio?.trim();
      if (barrio && NEIGHBORHOODS.some((name) => fold(name) === fold(barrio)))
        lookup.barrio = barrio;
    }
  } catch {
    /* Show the link even if the official service is unavailable. */
  }
  return lookup;
}

export interface ReviewEventReply {
  id: string;
  title: string;
  detail: string;
  flag: ReviewEvidenceFlag;
  citations?: ReviewCitation[] | undefined;
  record?: QuestionEvidence | undefined;
  card?: PostEvent | undefined;
}

export function sourceReadings(
  evidence: ReviewResources | undefined,
  selection?: ReviewSelection,
  research: Array<{ url: string; excerpt: string }> = []
) {
  const sources = new Map<
    string,
    {
      label: string;
      caption?: string | undefined;
      excerpt?: string | undefined;
    }
  >();
  for (const observation of evidence?.observations ?? []) {
    if (!publicReviewUrl(observation.postUrl)) continue;
    const source = sources.get(observation.postUrl) ?? { label: "Source post" };
    source.caption ||= observation.caption.trim();
    source.excerpt ||= observation.excerpts.find((entry) =>
      entry.excerpt.trim()
    )?.excerpt;
    sources.set(observation.postUrl, source);
  }
  for (const page of evidence?.officialPages ?? []) {
    if (!publicReviewUrl(page.url)) continue;
    const source = sources.get(page.url) ?? { label: "Official page" };
    source.excerpt ||= page.excerpt.trim();
    sources.set(page.url, source);
  }
  for (const { url, excerpt } of research) {
    if (publicReviewUrl(url) && !sources.has(url))
      sources.set(url, { label: "Investigation source", excerpt });
  }
  return [...sources].map(([url, { label, caption, excerpt }]) => ({
    url,
    label,
    quote:
      selection?.quotes.find((item) => item.url === url)?.quote ??
      (caption || excerpt)?.trim().slice(0, 400) ??
      null,
  }));
}

function sourceLabel(label: string) {
  // Persisted audit records may still have Spanish labels.
  if (label === "Official page" || label === "Página oficial")
    return "Official page";
  if (label === "Source post" || label === "Fuente") return "Source post";
  return "Investigation source";
}

export const reviewLinkState = () => ({
  urls: new Set<string>(),
  quotes: new Set<string>(),
});

export function reviewLinkLines(
  id: string | null,
  detail: string,
  evidence?: ReviewResources,
  record?: QuestionEvidence,
  citations: ReviewCitation[] = [],
  seen = reviewLinkState(),
  maxLineLength = 3_000
) {
  // Stored research sources can come from earlier rounds. Show only catalog sources and
  // citations selected for this finding; keep the rest in the private evidence.
  const sources = (record?.sources ?? sourceReadings(evidence, record)).filter(
    (source) => sourceLabel(source.label) !== "Investigation source"
  );
  const links: string[] = [];
  const add = (url: string, label: string, excerpt?: string | null) => {
    const link = slackLink(url, label);
    if (!link || seen.urls.has(url)) return;
    seen.urls.add(url);
    const chars = Array.from(
      (excerpt ?? "")
        .trim()
        .replace(/\s+/gu, " ")
        .replace(/https?:\/\/[^\s<>|"“”]+/giu, "[link omitted]")
    );
    const short =
      chars.length > 120
        ? `${chars.slice(0, 119).join("").trimEnd()}…`
        : chars.join("");
    if (short && !seen.quotes.has(short) && !detail.includes(short)) {
      seen.quotes.add(short);
      links.push(`${link} — “${slackLiteral(short, "quote")}”`);
    } else links.push(link);
  };
  if (id)
    add(
      `https://baeventos.com/events/${encodeURIComponent(id)}`,
      "BA Eventos event"
    );
  for (const source of sources) {
    add(
      source.url,
      sourceLabel(source.label),
      citations.find((item) => item.url === source.url && item.quote)?.quote ||
        source.quote
    );
  }
  if (record?.lookup) add(record.lookup.url, "USIG address lookup");
  for (const { url, quote } of [
    ...(record?.conclusion?.citations ?? []),
    ...citations,
    ...(record?.quotes ?? []),
  ])
    add(url, "Investigation source", quote);
  // Many linked sources can overflow a Slack part. Keep each link and its quote together.
  const lines: string[] = [];
  let line = "";
  for (const link of links) {
    if (line && line.length + link.length > maxLineLength) {
      lines.push(line);
      line = "";
    }
    line += line ? ` · ${link}` : `Links: ${link}`;
  }
  return line ? [...lines, line] : lines;
}

function openQuestionContext(record?: QuestionEvidence) {
  if (!record || record.conclusion) return "";
  if (record.conflictingAddresses)
    return " The sources disagree on the venue address.";
  if (record.lookup?.status === "unavailable")
    return " The USIG address lookup failed.";
  if (record.state !== "complete") return "";
  if (!record.sources.length) return " No public sources are linked.";
  if (record.topic !== "other" && !record.lookup)
    return " No source confirmed the street and number of the performance venue.";
  if (record.topic === "barrio" && record.lookup?.barrio)
    return ` USIG lists ${record.lookup.address} in ${record.lookup.barrio}.`;
  return " The available sources do not confirm this for the event.";
}

function siteName(value: string) {
  const url = new URL(value);
  const host = url.hostname.replace(/^www\./u, "");
  if (host === "baeventos.com") return "BA Eventos event";
  if (host === "passline.com" || host.endsWith(".passline.com"))
    return "Passline";
  if (host === "instagram.com") {
    const account = /^\/([\w.]+)\/(?:p|reel)\//u.exec(url.pathname)?.[1];
    return account ? `Instagram @${account}` : "Instagram";
  }
  if (host === "ws.usig.buenosaires.gob.ar") return "USIG";
  return host;
}

function shortSource(id: string, sources: ReviewCitation[]) {
  const publicSources = sources.filter((source) => publicReviewUrl(source.url));
  const { url, quote } = publicSources.find((source) => source.quote.trim()) ??
    publicSources[0] ?? {
      url: `https://baeventos.com/events/${encodeURIComponent(id)}`,
      quote: "",
    };
  const chars = Array.from(
    quote
      .trim()
      .replace(/\s+/gu, " ")
      .replace(/https?:\/\/[^\s<>|"“”]+/giu, "[link omitted]")
  );
  const excerpt =
    chars.length > 120
      ? `${chars.slice(0, 119).join("").trimEnd()}…`
      : chars.join("");
  return `${slackLink(url, siteName(url))}${excerpt ? ` — “${slackLiteral(excerpt, "quote")}”` : ""}`;
}

export function eventReplyLines(
  item: ReviewEventReply,
  evidence: ReviewResources | undefined,
  choice: string,
  format: FormatKey
) {
  const field = reviewField(item.flag.field);
  const text = cardText(item.card, field, format);
  const context = openQuestionContext(item.record);
  const question = reviewProse(item.detail);
  const unconfirmedEnd =
    field === "end time" &&
    text &&
    item.record?.state === "complete" &&
    !item.record.conclusion;
  const detail = unconfirmedEnd
    ? `the card says “${text}”, but no source confirms the end time.`
    : `${text && !question.includes(`“${text}”`) ? `The card says “${text}”. ` : ""}${question}${context}`;
  const sources = [
    ...(item.record?.quotes ?? []),
    ...(item.citations ?? []),
    ...inlineReviewSources(item.detail),
    ...(item.record?.sources ?? sourceReadings(evidence)).map((source) => ({
      url: source.url,
      quote: source.quote ?? "",
    })),
  ];
  if (item.record?.lookup?.barrio)
    sources.unshift({
      url: item.record.lookup.url,
      quote: item.record.lookup.barrio,
    });
  return [
    `${slackLiteral(item.title, "quote")}: ${slackLiteral(detail, "quote")} ${choice}\n${shortSource(item.id, sources)}`,
  ];
}

export interface PendingCardChange {
  id: string;
  field: string;
  before: string | null;
  after: string | null;
  receiptSources: ReviewCitation[];
  sources: ReviewCitation[];
}

/** Only record what actually changed on a rebuilt card, not a catalog-only change. */
export function visibleCardChange(
  format: FormatKey,
  before: PostEvent,
  after: PostEvent,
  fix: FixReceipt,
  sources: ReviewCitation[]
): PendingCardChange | null {
  const field = reviewField(fix.field);
  if (format === "reel" && field === "Spanish summary") return null;
  const old = cardText(before, field, format) || null,
    next = cardText(after, field, format) || null;
  if (old === next) return null;
  return {
    id: after.id,
    field,
    before: old,
    after: next,
    receiptSources: inlineReviewSources(fix.evidence),
    sources,
  };
}

export function cardChangeStillVisible(
  format: FormatKey,
  card: PostEvent | undefined,
  change: PendingCardChange
) {
  return Boolean(
    card && (cardText(card, change.field, format) || null) === change.after
  );
}

export function changedCardReply(
  card: PostEvent,
  changes: PendingCardChange[]
) {
  const claims = new Set(
    changes.map(({ field, before, after }) =>
      field === "end time" && after
        ? `now shows only ${after} (no source confirms the end time)`
        : after
          ? `now shows “${after}” (the source supports the corrected ${field})`
          : `no longer shows “${before}” (the source does not support the old ${field})`
    )
  );
  // Promote a saved quote only when it belongs to the receipt's exact URL.
  const receipts = changes.flatMap((change) =>
    change.receiptSources.map((receipt) =>
      receipt.quote.trim()
        ? receipt
        : (change.sources.find(
            (source) => source.url === receipt.url && source.quote.trim()
          ) ?? receipt)
    )
  );
  const sources = [...receipts, ...changes.flatMap((change) => change.sources)];
  return `Changed: ${slackLiteral(card.title, "quote")}: ${slackLiteral([...claims].join("; "), "quote")}.\n${shortSource(card.id, sources)}`;
}

/** Keep each item and its source together, continuing in the same thread when Slack's budget runs out. */
export function splitReviewReply(
  lines: string[],
  prefix = "",
  quoteNotice = false
) {
  const parts: string[] = [];
  let current = prefix;
  for (const line of lines) {
    const formatted = quoteNotice
      ? line
          .split("\n")
          .map((item) => `> ${item}`)
          .join("\n")
      : line;
    if (current && current.length + 1 + formatted.length > 4_000) {
      parts.push(current);
      current = "";
    }
    current += `${current ? "\n" : ""}${formatted}`;
  }
  if (current) parts.push(current);
  return parts;
}
