/**
 * Phase 3 audit script for cultural background enrichment and venue profiles.
 *
 * Usage:
 *   bun scripts/audit-background-enrichment.ts [--staging] [--limit=50]
 *   bun scripts/audit-background-enrichment.ts --dry-run [--staging] [--limit=50]
 */

import { selectBackgroundTarget } from "../src/shared/lib/background/enrich-event.ts";
import { retrieveBackground } from "../src/shared/lib/background/retrieve.ts";
import { EVENT_KIND_SQL } from "../src/shared/lib/db/event-columns.ts";
import { sqlScheduledInScope } from "../src/shared/lib/db/event-visibility.ts";
import { readD1, type ReadD1 } from "./read-d1.ts";

interface DbSummaryRow {
  event_kind: string | null;
  status: string | null;
  match_confidence: string | null;
  n: number;
}

interface SampleRow {
  id: string;
  name: string;
  event_kind: string | null;
  match_confidence: string | null;
  context_es: string | null;
  context_en: string | null;
  structured_facts: string;
  sources: string;
}

interface DryRunCandidate {
  id: string;
  name: string;
  event_kind: string | null;
  venue_name: string | null;
  location_hidden: number | null;
  location_tba: number;
  ticket_url: string | null;
  organizer_name: string | null;
  performers: string | null;
}

function parseLimit(argv: readonly string[], fallback = 50): number {
  const flag = argv.find((arg) => arg.startsWith("--limit="));
  if (!flag) return fallback;
  const n = Number(flag.slice("--limit=".length));
  return Number.isFinite(n) && n > 0 ? Math.min(Math.floor(n), 200) : fallback;
}

export async function renderStoredAuditReport(
  read: ReadD1,
  sampleLimit = 50,
  nowIso = new Date().toISOString()
): Promise<string> {
  const breakdown = await read<DbSummaryRow>(
    `SELECT ${EVENT_KIND_SQL} AS event_kind, coalesce(eb.status, 'pending') AS status, eb.match_confidence, COUNT(*) AS n
     FROM events e
     LEFT JOIN event_background eb ON eb.event_id = e.id
     WHERE ${sqlScheduledInScope("e")} AND e.starts_at >= ?
     GROUP BY ${EVENT_KIND_SQL}, coalesce(eb.status, 'pending'), eb.match_confidence
     ORDER BY event_kind, n DESC`,
    [nowIso]
  );

  const samples = await read<SampleRow>(
    `SELECT e.id, e.name, ${EVENT_KIND_SQL} AS event_kind, eb.match_confidence, eb.context_es, eb.context_en, eb.structured_facts, eb.sources
     FROM event_background eb
     JOIN events e ON e.id = eb.event_id
     WHERE eb.status = 'completed' AND ${sqlScheduledInScope("e")} AND e.starts_at >= ?
     ORDER BY (eb.match_confidence = 'confirmed') DESC, eb.enriched_at DESC
     LIMIT ?`,
    [nowIso, sampleLimit]
  );

  const venueCounts = await read<{ status: string; n: number }>(
    `SELECT status, COUNT(*) AS n FROM venue_profiles GROUP BY status ORDER BY n DESC`
  );

  const lines: string[] = [
    "# Background Enrichment Audit Report",
    "",
    "## Scheduled In-Scope Coverage by Kind",
    "| Event Kind | Status | Confidence | Count |",
    "| --- | --- | --- | ---: |",
    ...breakdown.map(
      (r) =>
        `| ${r.event_kind ?? "unknown"} | ${r.status ?? "pending"} | ${r.match_confidence ?? "-"} | ${r.n} |`
    ),
    "",
    "## Venue Profiles",
    ...venueCounts.map((v) => `- ${v.status}: ${v.n}`),
    "",
    `## Sample Enriched Events (up to ${sampleLimit})`,
  ];

  for (const row of samples) {
    const sources = JSON.parse(row.sources || "[]") as Array<{
      domain: string;
    }>;
    const facts = JSON.parse(row.structured_facts || "{}") as {
      durationMinutes?: number;
      originalLanguage?: string;
      previewLinks?: Record<string, string>;
    };
    const domains = sources.map((s) => s.domain).join(", ") || "none";
    const links = facts.previewLinks
      ? Object.keys(facts.previewLinks).join(", ")
      : "none";
    lines.push(
      `### ${row.name} (\`${row.event_kind ?? "other"}\`, ${row.match_confidence ?? "n/a"})`,
      `- Domains: ${domains} | Links: ${links}${facts.durationMinutes ? ` | Duration: ${facts.durationMinutes}m` : ""}${facts.originalLanguage ? ` | Lang: ${facts.originalLanguage}` : ""}`,
      `- ES: ${row.context_es ?? "(none)"}`,
      `- EN: ${row.context_en ?? "(none)"}`,
      ""
    );
  }

  return lines.join("\n");
}

export async function renderDryRunRetrievalReport(
  read: ReadD1,
  limit = 50,
  nowIso = new Date().toISOString()
): Promise<string> {
  const candidates = await read<DryRunCandidate>(
    `SELECT e.id, e.name, ${EVENT_KIND_SQL} AS event_kind, v.name AS venue_name, e.location_hidden, e.location_tba,
            e.ticket_url, e.organizer_name, e.performers
     FROM events e
     LEFT JOIN venues v ON v.id = e.venue_id
     WHERE ${sqlScheduledInScope("e")} AND e.starts_at >= ?
     ORDER BY e.starts_at ASC, e.id ASC
     LIMIT ?`,
    [nowIso, limit]
  );

  const lines: string[] = [
    `# Dry-Run Retrieval Audit (${candidates.length} upcoming events)`,
    "",
    "| Event | Kind | Confidence | Domains | Preview Links |",
    "| --- | --- | --- | --- | --- |",
  ];

  for (const row of candidates) {
    const target = selectBackgroundTarget(row);
    const hideVenue = row.location_hidden === 1 || row.location_tba === 1;
    const retrieved = await retrieveBackground(
      {
        subject: target.subject,
        kind: target.kind,
        workType: target.workType,
        creator: target.creator,
        locale: "es",
        venueName: hideVenue ? null : row.venue_name,
        ticketUrl: row.ticket_url,
        websiteUrl: null,
      },
      {
        serperApiKey: process.env.SERPER_API_KEY,
        exaApiKey: process.env.EXA_API_KEY,
        tmdbApiKey: process.env.TMDB_API_KEY,
        googleBooksApiKey: process.env.GOOGLE_BOOKS_API_KEY,
      }
    );

    const domains =
      retrieved.snippets.map((s) => s.sourceDomain).join(", ") || "no_match";
    const links = retrieved.metadata.previewLinks
      ? Object.keys(retrieved.metadata.previewLinks).join(", ")
      : "-";
    const conf =
      retrieved.snippets.length === 0 ? "none" : retrieved.matchConfidence;
    lines.push(
      `| ${row.name.replace(/\|/g, "/")} | ${target.workType} | ${conf} | ${domains} | ${links} |`
    );
  }

  return lines.join("\n");
}

if (import.meta.main) {
  const staging = process.argv.includes("--staging");
  const dryRun = process.argv.includes("--dry-run");
  const limit = parseLimit(process.argv, 50);
  const read = readD1(staging);
  const report = dryRun
    ? await renderDryRunRetrievalReport(read, limit)
    : await renderStoredAuditReport(read, limit);
  console.log(report);
}
