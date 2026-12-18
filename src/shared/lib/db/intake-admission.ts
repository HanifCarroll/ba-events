/** Latest evidence-backed intake price note for one event (deterministic revision order). */
export const intakePriceNote = (
  event: "e" | "events"
) => `(SELECT json_extract(r.payload, '$.price_note') FROM event_source_evidence x
  JOIN intake_candidate_revisions r ON r.candidate_id = x.candidate_id AND r.revision = x.revision
  WHERE x.event_id = ${event}.id AND json_extract(r.payload, '$.intent') IN ('create', 'update', 'link')
    AND (json_extract(r.payload, '$.price_kind') <> 'unknown' OR json_extract(r.payload, '$.price_note') IS NOT NULL)
  ORDER BY r.created_at DESC, r.candidate_id, r.revision DESC LIMIT 1)`;

/** The committed plan supplies the action and revision. A later source attachment can
 * move an evidence link to a newer revision without changing which price was accepted.
 */
export const intakePriceAdvance = (
  event: "e" | "events"
) => `CASE WHEN ${event}.price > 0 AND NOT ${event}.is_free THEN COALESCE((SELECT
    json_extract(r.payload, '$.price_kind') = 'fixed'
    AND json_type(r.payload, '$.price_advance') = 'true'
    AND json_extract(r.payload, '$.price_ars') = ${event}.price
  FROM intake_plans p
  JOIN intake_candidate_revisions r ON r.candidate_id = p.candidate_id AND r.revision = p.revision
  WHERE p.event_id = ${event}.id AND p.receipt IS NOT NULL AND p.action NOT IN ('link', 'held')
    AND EXISTS (SELECT 1 FROM event_source_evidence x WHERE x.event_id = p.event_id AND x.candidate_id = p.candidate_id)
    AND NOT EXISTS (SELECT 1 FROM json_each(p.receipt, '$.kept') WHERE value IN ('price', 'is_free'))
    AND json_extract(r.payload, '$.price_kind') IN ('fixed', 'free', 'conditional')
  ORDER BY json_extract(p.receipt, '$.committed_at') DESC, r.created_at DESC, r.candidate_id, r.revision DESC LIMIT 1), 0) ELSE 0 END`;
