/** Whether the current catalog amount is an advance price, as declared by intake.
 * Both readers alias the event as `e`. Do not read the mutable candidate: an uncommitted
 * edit or a link-only proposal must not change how the current price is presented.
 */
export const INTAKE_PRICE_ADVANCE = `COALESCE((SELECT
    json_extract(r.payload, '$.price_kind') = 'fixed'
    AND json_type(r.payload, '$.price_advance') = 'true'
    AND json_extract(r.payload, '$.price_ars') = e.price
  FROM event_source_evidence x
  JOIN intake_candidate_revisions r ON r.candidate_id = x.candidate_id AND r.revision = x.revision
  WHERE x.event_id = e.id AND json_extract(r.payload, '$.intent') <> 'link'
    AND json_extract(r.payload, '$.price_kind') IN ('fixed', 'free', 'conditional')
  ORDER BY r.created_at DESC, r.candidate_id, r.revision DESC LIMIT 1), 0)`
