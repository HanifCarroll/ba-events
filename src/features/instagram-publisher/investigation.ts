import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { Schema } from "effect";

import { line, type FixReceipt } from "./catalog-fix.ts";
import type { Draft } from "./job.ts";
import {
  copyHash,
  type ReviewInput,
  type ReviewResult,
  type Verdict,
} from "./review.ts";

export const MAX_INVESTIGATIONS = 2;
export const flagged = (review: ReviewResult) =>
  review.events.filter((event) => event.verdict !== "ok");

export interface InvestigationRequest {
  id: string;
  revision: number;
  framesHash: string;
  copyHash: string;
  startsAt: number;
  endsAt: number;
  cutoff: string;
  slot: string;
  input: ReviewInput;
  events: Array<Verdict & { id: string; title: string }>;
}

const webUrl = Schema.String.check(
  Schema.isMaxLength(500),
  Schema.makeFilter((val) => {
    const u = URL.parse(val);
    return (
      (u !== null && (u.protocol === "http:" || u.protocol === "https:")) ||
      "Invalid URL"
    );
  })
);
const checked = line(500);
const repair = {
  hermes: Schema.optionalKey(line(300)),
  hermes_field: Schema.optionalKey(line(40)),
};
const prose = { proseLanguage: Schema.optionalKey(Schema.Literal("en")) };
const uuidPattern = Schema.String.check(
  Schema.isPattern(
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
  )
);
export const finding = Schema.Union([
  Schema.Struct({
    verdict: Schema.Literal("ok"),
    reason: line(300),
    url: webUrl,
    checked: Schema.optionalKey(checked),
    ...prose,
  }),
  Schema.Struct({
    verdict: Schema.Literal("fixed"),
    fixes: Schema.mutable(Schema.Array(uuidPattern)).check(
      Schema.isMinLength(1),
      Schema.isMaxLength(12)
    ),
    checked: Schema.optionalKey(checked),
    ...prose,
  }),
  Schema.Struct({
    verdict: Schema.Literal("exclude"),
    reason: line(300),
    checked: Schema.optionalKey(checked),
    ...prose,
    ...repair,
  }),
  Schema.Struct({
    verdict: Schema.Literal("ask"),
    question: line(300),
    field: Schema.optionalKey(line(40)),
    checked,
    ...prose,
    ...repair,
  }),
]);
// Saved results predate the repair field. Only new tool submissions require it.
export const submittedFinding = finding.check(
  Schema.makeFilter(
    (item) =>
      !("hermes" in item && item.hermes) ||
      Boolean(item.hermes_field) ||
      "hermes_field: Name the field Hermes needs to correct."
  )
);
export type Finding = typeof finding.Type;
export type Findings = Record<string, Finding>;
export interface Investigation {
  request: InvestigationRequest;
  round: number;
  missedUnitProbes?: number;
  findings?: Findings;
  /** Findings synthesized from the quick review, not questions returned by the investigator. */
  fallback?: boolean;
  repairAlertQueued?: boolean;
  failure?: string;
  /** This revision may no longer match the catalog after a submitted correction. */
  catalogWriteHold?: boolean;
  failureAlerted?: boolean;
  questionChecksApplied?: boolean;
  replied?: boolean;
}

export const location = (
  stateDir: string,
  { id, revision }: Pick<InvestigationRequest, "id" | "revision">
) => join(stateDir, "drafts", id, `investigation-${revision}`);
export const unitName = ({ id, revision, startsAt }: InvestigationRequest) =>
  `ba-events-instagram-investigator-${id}-r${revision}-${startsAt}`;
export const endTime = (now: number, cutoff: Date) =>
  Math.min(now + 30 * 60_000, cutoff.getTime() - 20 * 60_000);

export function requestMatches(
  request: InvestigationRequest,
  draft: Draft,
  input: ReviewInput
) {
  return (
    request.id === draft.id &&
    request.revision === draft.revision &&
    request.framesHash === draft.framesHash &&
    request.copyHash === copyHash(input)
  );
}

export function askAll(
  events: InvestigationRequest["events"],
  checked: string,
  proseLanguage?: "en"
): Findings {
  return Object.fromEntries(
    events.map((event) => [
      event.id,
      {
        verdict: "ask",
        ...(proseLanguage !== undefined ? { proseLanguage } : {}),
        question:
          event.question ??
          `Should we publish “${event.title}” as shown? ${event.reason ?? ""}`.trim(),
        checked,
      },
    ])
  );
}

export const readJson = (path: string): unknown => {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return null;
  }
};

/** A completion marker is published only after Pi exits cleanly. No partial batch can clear the review gate. */
export function readFindings(
  dir: string,
  request: InvestigationRequest,
  now: number
): Findings | null {
  const completed = Schema.decodeUnknownResult(
    Schema.Struct({ at: Schema.Finite })
  )(readJson(join(dir, "completed.json")));
  if (
    completed._tag !== "Success" ||
    completed.success.at < request.startsAt ||
    completed.success.at > Math.min(now, request.endsAt)
  )
    return null;
  const results: Findings = {};
  for (const { id } of request.events) {
    const result = Schema.decodeUnknownResult(
      Schema.Struct({ at: Schema.Finite, finding })
    )(readJson(join(dir, `${id}.result.json`)));
    if (
      result._tag !== "Success" ||
      result.success.at < request.startsAt ||
      result.success.at > completed.success.at
    )
      return null;
    results[id] = result.success.finding;
  }
  return results;
}

export const hasCompleted = (dir: string) =>
  existsSync(join(dir, "completed.json"));

const recordedRequest = Schema.Struct({
  id: Schema.String,
  revision: Schema.Finite,
  startsAt: Schema.Finite,
  endsAt: Schema.Finite,
  events: Schema.Array(Schema.Struct({ id: Schema.String })),
});
const recordedResult = Schema.Struct({ at: Schema.Finite, finding });
export type RecordedCheck = {
  revision: number;
  finding: Finding;
  fixEvidence?: string[] | undefined;
};

export function recordedEvidenceNotes(
  { finding, fixEvidence }: RecordedCheck,
  legacyFixes: readonly FixReceipt[] = []
) {
  if (finding.verdict === "exclude")
    return [finding.reason, finding.checked, finding.hermes];
  if (finding.verdict === "fixed")
    return [
      finding.checked,
      ...(fixEvidence ??
        legacyFixes
          .filter((fix) => finding.fixes.includes(fix.operation))
          .map((fix) => fix.evidence)),
    ];
  return [finding.checked];
}

/** On-time results can supply source excerpts even if the round didn't finish. Their verdicts never clear the gate by themselves. */
export function readRecordedChecks(
  stateDir: string,
  draft: Pick<Draft, "id" | "revision" | "catalogFixes">,
  ids: string[],
  now: number,
  includeCurrent: boolean
) {
  const root = join(stateDir, "drafts", draft.id);
  const checks = new Map<string, RecordedCheck[]>();
  if (!existsSync(root)) return checks;
  const revisions = readdirSync(root)
    .flatMap((name) => {
      const number = /^investigation-(\d+)$/u.exec(name)?.[1];
      return number ? [Number(number)] : [];
    })
    .filter(
      (revision) =>
        revision < draft.revision ||
        (includeCurrent && revision === draft.revision)
    )
    .sort((a, b) => a - b);
  for (const revision of revisions) {
    const dir = location(stateDir, { id: draft.id, revision });
    const request = Schema.decodeUnknownResult(recordedRequest)(
      readJson(join(dir, "request.json"))
    );
    if (
      request._tag !== "Success" ||
      request.success.id !== draft.id ||
      request.success.revision !== revision
    )
      continue;
    const { startsAt, endsAt, events } = request.success;
    for (const id of ids) {
      if (
        !/^[\da-f-]{36}$/u.test(id) ||
        !events.some((event) => event.id === id)
      )
        continue;
      const saved = Schema.decodeUnknownResult(recordedResult)(
        readJson(join(dir, `${id}.result.json`))
      );
      if (
        saved._tag !== "Success" ||
        saved.success.at < startsAt ||
        saved.success.at > Math.min(now, endsAt)
      )
        continue;
      const items = checks.get(id) ?? [];
      const { finding } = saved.success;
      const fixEvidence =
        finding.verdict === "fixed"
          ? (draft.catalogFixes ?? [])
              .filter(
                (fix) => fix.id === id && finding.fixes.includes(fix.operation)
              )
              .map((fix) => fix.evidence)
          : undefined;
      items.push({ revision, finding, fixEvidence });
      checks.set(id, items);
    }
  }
  return checks;
}
