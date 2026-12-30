/** Reclassifies the 9th 7-day Music fixture event so the Music filter renders exactly 8 cards. */
export async function prepareHomePagingFixture(db) {
  await db
    .prepare(
      "UPDATE events SET event_kind = 'theater', categories = '[]', facets = '{}' WHERE id = '00000000-0000-4000-8000-000000000031'"
    )
    .run();
}

/** Inserts a free, in-scope ongoing event starting yesterday in Buenos Aires. */
export async function seedOngoingFreeEvent(db, featuredId) {
  const nowMs = Date.now();
  const baOffsetMs = 3 * 60 * 60 * 1000;
  const baNow = new Date(nowMs - baOffsetMs);
  const baYesterdayStartMs =
    Date.UTC(
      baNow.getUTCFullYear(),
      baNow.getUTCMonth(),
      baNow.getUTCDate() - 1,
      23,
      0,
      0
    ) + baOffsetMs;
  const startsAt = new Date(baYesterdayStartMs).toISOString();
  const endsAt = new Date(nowMs + 4 * 60 * 60 * 1000).toISOString();
  const ongoingId = "00000000-0000-4000-8000-000000000090";
  const sample = await db
    .prepare(
      "SELECT image_url, image_width, image_height FROM events WHERE id = ?"
    )
    .bind(featuredId)
    .first();
  await db
    .prepare(`INSERT INTO events (id, name, starts_at, ends_at, venue_id, description_es, description_display_es, description_en, description_display_en,
      price, is_free, image_url, image_width, image_height, source, scope, event_kind, extended_event_kind, status, facets, categories, location_hidden, time_tba, ticket_url, search_document)
      VALUES (?, ?, ?, ?, 'capture-venue-0', ?, ?, ?, ?, 0, 1, ?, ?, ?, 'ba_tourism', 'in', 'music', NULL, 'scheduled', '{}', '["music"]', 0, 0, NULL, ?)`)
    .bind(
      ongoingId,
      "Muestra nocturna en curso",
      startsAt,
      endsAt,
      "Un evento gratuito iniciado el día anterior y todavía en curso.",
      "Un evento gratuito iniciado el día anterior y todavía en curso.",
      "A free event that started yesterday and is still running.",
      "A free event that started yesterday and is still running.",
      sample?.image_url ?? null,
      sample?.image_width ?? null,
      sample?.image_height ?? null,
      "muestra nocturna en curso gratis"
    )
    .run();
  return { ongoingId, startsAt };
}
