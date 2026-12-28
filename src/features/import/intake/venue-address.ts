import { Data, Effect, Schema } from "effect";

import {
  foldDiacritics,
  hasMarkedOrdinal,
  normalizeBarrioExact,
} from "#shared/domain/ba-geo.ts";
import { fetchViaHttpLayer } from "#shared/lib/effect/http.ts";
import { NEIGHBORHOODS } from "#shared/lib/types.ts";

import { addressKey as catalogAddressKey } from "../core/venue-identity.ts";

export const fold = foldDiacritics;
// Exact barrio names only: the importers' partial matching would turn "Villa" into Villa Crespo.
export const barrio = normalizeBarrioExact;

const AVENUE_SUFFIX = /\s+av\.(?=\s+\d)/i;

/** Keep the avenue type distinct from a plain street, except for the known Diagonal Norte alias. */
export function addressKey(address: string | null | undefined): string | null {
  if (!address) return null;
  const avenue =
    /^(?:\d+\s+)?(?:av(?:da)?\.|(?:av(?:da)?|avenida)\s)/i.test(
      address.trim()
    ) || AVENUE_SUFFIX.test(address);
  const key = catalogAddressKey(address.replace(AVENUE_SUFFIX, ""));
  if (!key) return null;
  if (
    /^diagonal norte \d+$/.test(key) ||
    (avenue &&
      /^(?:(?:presidente )?roque saenz pena|saenz pena roque pres diagonal norte) \d+$/.test(
        key
      ))
  ) {
    return `avenida diagonal norte ${key.split(" ").at(-1)}`;
  }
  return avenue
    ? `avenida ${key.replace(/^presidente sarmiento (?=\d+$)/, "sarmiento ")}`
    : key;
}

/** Catalog spellings often omit Av., but Sarmiento and Avenida Sarmiento are separate streets. */
export const duplicateAddressKey = (
  address: string | null,
  strictKey: string | null
) =>
  /^avenida sarmiento \d+$/.test(strictKey ?? "")
    ? strictKey
    : catalogAddressKey(address?.replace(AVENUE_SUFFIX, ""));

const words = (text: string) =>
  fold(text)
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
const cityLabel =
  "caba|c a b a|capital federal|(?:ciudad|cdad)(?: autonoma)? de buenos aires";
const citySuffix = new RegExp(`^(?:${cityLabel})$`);
const barrioLabel = `barrio (?:de(?:l)? )?(?:${NEIGHBORHOODS.map(words).join("|")})`;
// Require a locality label in prose, not a bare barrio word or a label followed by a house number.
const localityEvidence = new RegExp(
  `\\b(?:${cityLabel}|${barrioLabel})\\b(?! (?:(?:n|nro|num|numero) )?\\d)`
);

/** Keep unknown localities out of the municipal fallback; USIG expects the city suffix as ", CABA". */
export function municipalAddress(
  address: string,
  height: string,
  evidence: readonly { confirms: string }[]
) {
  const numbered = new RegExp(`^(.*?\\s${height})(?=$|[\\s,–—-])(.*)$`).exec(
    address
  );
  if (!numbered) return null;
  const qualifiers = numbered[2]
    .split(/[,–—-]/)
    .map(words)
    .filter(
      (label) => label && !/^(?:argentina|c\d{4}[a-z]{0,3})$/.test(label)
    );
  if (qualifiers.some((label) => !citySuffix.test(label) && !barrio(label)))
    return null;
  const explicit =
    qualifiers.length > 0 ||
    evidence.some((item) => localityEvidence.test(words(item.confirms)));
  return {
    explicit,
    query: explicit ? `${numbered[1]}, CABA` : numbered[1],
    neighborhood: qualifiers.map(barrio).find(Boolean) ?? null,
  };
}

const usigAddresses = Schema.Struct({
  direccionesNormalizadas: Schema.Array(
    Schema.Struct({
      cod_partido: Schema.String,
      cod_calle: Schema.Int,
      nombre_calle: Schema.String,
      altura: Schema.NullOr(Schema.Int),
    })
  ),
});
const usigArea = Schema.Struct({ barrio: Schema.String });
const MAX_USIG_BYTES = 256 * 1024;

async function readUsig(
  base: string,
  params: Record<string, string>
): Promise<unknown> {
  const response = await fetchViaHttpLayer(
    `${base}?${new URLSearchParams(params)}`,
    {
      redirect: "manual",
      signal: AbortSignal.timeout(5000),
    }
  );
  if (
    !response.ok ||
    !response.body ||
    Number(response.headers.get("content-length")) > MAX_USIG_BYTES
  ) {
    await response.body?.cancel();
    return null;
  }
  const reader = response.body.getReader();
  const bytes = new Uint8Array(MAX_USIG_BYTES);
  let length = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      if (length + value.length > MAX_USIG_BYTES) return null;
      bytes.set(value, length);
      length += value.length;
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
  return JSON.parse(new TextDecoder().decode(bytes.subarray(0, length)));
}

const TITLE_EXPANSIONS: Record<string, string> = {
  tte: "teniente",
  gral: "general",
  dr: "doctor",
  dra: "doctora",
  pres: "presidente",
  pte: "presidente",
  cnel: "coronel",
  almte: "almirante",
  brig: "brigadier",
  ing: "ingeniero",
  prof: "profesor",
  gdor: "gobernador",
  cmdte: "comandante",
  cte: "comandante",
  cap: "capitan",
  sgto: "sargento",
  mons: "monsenor",
};
const TITLE_WORDS = new Set(Object.values(TITLE_EXPANSIONS));

const streetTokens = (value: string) =>
  words(value)
    .split(" ")
    .filter(Boolean)
    .map((token) => TITLE_EXPANSIONS[token] ?? token)
    .filter((token) => !TITLE_WORDS.has(token));

/** Match USIG's inverted/abbreviated street names ("FRIAS, EUSTOQUIO, TTE. GENERAL", "ARANGUREN, JUAN F., DR.") against `addressKey`. */
export function usigMatchesStreet(
  nombreCalle: string,
  requestedKey: string
): boolean {
  const height = requestedKey.split(" ").at(-1);
  if (!height) return false;
  const flipped = nombreCalle.replace(/^([^,]+), ([^,]+?)( AV\.)?$/, "$2 $1$3");
  if (addressKey(`${flipped} ${height}`) === requestedKey) return true;
  // Numbered street names need an exact match, not a title or initials approximation.
  if (hasMarkedOrdinal(requestedKey)) return false;

  const usigAvenue = /\bav\.?$/i.test(nombreCalle.trim());
  const reqAvenue = requestedKey.startsWith("avenida ");
  if (usigAvenue !== reqAvenue) return false;

  const rawStreet = nombreCalle.trim().replace(/\s+av\.?$/i, "");
  const reqStreet = requestedKey.replace(/^avenida /, "").replace(/ \d+$/, "");
  const parts = rawStreet
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean);
  if (!parts.length) return false;

  const usigSurname = streetTokens(parts[0]);
  const usigCore = parts.flatMap(streetTokens);
  const reqCore = streetTokens(reqStreet);
  if (!usigSurname.length || usigCore.length !== reqCore.length) return false;
  if (!usigSurname.every((token) => reqCore.includes(token))) return false;

  const used = new Set<number>();
  const remainingUsig: string[] = [];
  for (const token of usigCore) {
    const exactIndex = reqCore.findIndex(
      (candidate, idx) => !used.has(idx) && candidate === token
    );
    if (exactIndex >= 0) used.add(exactIndex);
    else remainingUsig.push(token);
  }
  for (const token of remainingUsig) {
    const initialIndex = reqCore.findIndex(
      (candidate, idx) =>
        !used.has(idx) &&
        ((token.length === 1 && candidate.startsWith(token)) ||
          (candidate.length === 1 && token.startsWith(candidate)))
    );
    if (initialIndex < 0) return false;
    used.add(initialIndex);
  }
  return true;
}

class UsigLookupError extends Data.TaggedError("UsigLookupError")<{
  readonly cause: unknown;
}> {}

/** USIG can suggest fuzzy matches. Confirm the exact CABA street and height before reading their barrio. */
export function lookupUsig(address: string, key: string, explicit: boolean) {
  const height = Number(key.split(" ").at(-1));
  return Effect.tryPromise({
    try: async () => {
      const candidates = Schema.decodeUnknownResult(usigAddresses)(
        await readUsig("https://servicios.usig.buenosaires.gob.ar/normalizar", {
          direccion: address,
        })
      );
      if (candidates._tag !== "Success") return null;
      const exact = candidates.success.direccionesNormalizadas.filter(
        (item) =>
          item.altura === height && usigMatchesStreet(item.nombre_calle, key)
      );
      const city = exact.filter((item) => item.cod_partido === "caba");
      if (!city.length) return null;
      if (!explicit && city.length !== exact.length)
        return "provincia-namesake" as const;
      if (new Set(city.map((item) => item.cod_calle)).size > 1)
        return "ambiguous" as const;
      const area = Schema.decodeUnknownResult(usigArea)(
        await readUsig("https://ws.usig.buenosaires.gob.ar/datos_utiles", {
          calle: city[0].nombre_calle,
          altura: String(height),
        })
      );
      return area._tag === "Success" ? barrio(area.success.barrio) : null;
    },
    catch: (cause) => new UsigLookupError({ cause }),
  }).pipe(Effect.orElseSucceed(() => null));
}
