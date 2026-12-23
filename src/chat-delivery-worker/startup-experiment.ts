import { Schema } from "effect";

import { UUID_RE } from "#shared/contracts/primitives.ts";

const campaign = Schema.fromJsonString(
  Schema.Struct({
    expiresAt: Schema.Finite,
    attemptIds: Schema.Array(Schema.String),
  })
);
const uuid = UUID_RE;

/** Server configuration selects a finite, expiring comparison cohort. Invalid
 * configuration fails closed; request bodies and headers cannot enable it.
 */
export function selectedForEarlyStartup(
  configuration: string | undefined,
  attemptId: string,
  now: number
): boolean {
  if (!configuration || configuration.length > 4096) return false;
  try {
    const parsed = Schema.decodeSync(campaign)(configuration);
    return (
      parsed.expiresAt > now &&
      parsed.expiresAt <= now + 2 * 60 * 60_000 &&
      parsed.attemptIds.length <= 64 &&
      parsed.attemptIds.every((id) => uuid.test(id)) &&
      parsed.attemptIds.includes(attemptId)
    );
  } catch {
    return false;
  }
}
