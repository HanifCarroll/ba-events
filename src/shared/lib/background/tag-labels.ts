/**
 * Shared sanitization and ES/EN localization helpers for genre, vibe,
 * and language pills rendered on public BA Eventos pages.
 */

import {
  decodeHtmlEntities,
  domainOf,
  normalizeForMatch,
  parseSafePublicHttpsUrl,
} from "./http.ts";
import { BACKGROUND_VIBE_TAGS, type BackgroundVibeTag } from "./types.ts";

export interface PublicBackgroundSource {
  domain: string;
  title: string;
  url: string;
}

const GARBAGE_TAG_RE =
  /(?:hist[oó]rico de funciones|opiniones del p[uú]blico|tel[eé]fonos?\s*:|\(mapa\)|https?:\/\/|\bwww\b|&[a-z0-9#]+;|[…]$|\.\.\.$)/i;

const NOISE_GENRE_KEYS = new Set(["www", "presencial"]);

export const VIBE_TAG_LABELS: Record<
  BackgroundVibeTag,
  { es: string; en: string }
> = {
  intimate: { es: "Íntimo", en: "Intimate" },
  warm: { es: "Cálido", en: "Warm" },
  cozy: { es: "Acogedor", en: "Cozy" },
  relaxed: { es: "Relajado", en: "Relaxed" },
  festive: { es: "Festivo", en: "Festive" },
  vibrant: { es: "Vibrante", en: "Vibrant" },
  upbeat: { es: "Energético", en: "Upbeat" },
  intense: { es: "Intenso", en: "Intense" },
  danceable: { es: "Bailable", en: "Danceable" },
  nightlife: { es: "Nocturno", en: "Nightlife" },
  acoustic: { es: "Acústico", en: "Acoustic" },
  reflective: { es: "Reflexivo", en: "Reflective" },
  emotional: { es: "Emotivo", en: "Emotional" },
  nostalgic: { es: "Nostálgico", en: "Nostalgic" },
  poetic: { es: "Poético", en: "Poetic" },
  playful: { es: "Lúdico", en: "Playful" },
  humorous: { es: "Humorístico", en: "Humorous" },
  absurdist: { es: "Absurdo", en: "Absurdist" },
  dark: { es: "Oscuro", en: "Dark" },
  dreamy: { es: "Onírico", en: "Dreamy" },
  romantic: { es: "Romántico", en: "Romantic" },
  political: { es: "Político", en: "Political" },
  satirical: { es: "Satírico", en: "Satirical" },
  sensory: { es: "Sensorial", en: "Sensory" },
  experimental: { es: "Experimental", en: "Experimental" },
  avant_garde: { es: "Vanguardia", en: "Avant-garde" },
  alternative: { es: "Alternativo", en: "Alternative" },
  independent: { es: "Independiente", en: "Independent" },
  emerging: { es: "Emergente", en: "Emerging" },
  classic: { es: "Clásico", en: "Classic" },
  traditional: { es: "Tradicional", en: "Traditional" },
  historical: { es: "Histórico", en: "Historical" },
  iconic: { es: "Emblemático", en: "Iconic" },
  bohemian: { es: "Bohemio", en: "Bohemian" },
  neighborhood: { es: "Barrial", en: "Neighborhood" },
  family_friendly: { es: "Familiar", en: "Family-friendly" },
  community: { es: "Comunitario", en: "Community" },
  participatory: { es: "Participativo", en: "Participatory" },
  academic: { es: "Académico", en: "Academic" },
  outdoor: { es: "Al aire libre", en: "Outdoor" },
};

const VIBE_KEY_SET = new Set<string>(BACKGROUND_VIBE_TAGS);

const LEGACY_VIBE_SYNONYMS: ReadonlyArray<
  readonly [string, BackgroundVibeTag]
> = [
  ["intimista", "intimate"],
  ["tranquilo", "relaxed"],
  ["energia positiva", "upbeat"],
  ["introspectivo", "reflective"],
  ["humor", "humorous"],
  ["inquietante", "dark"],
  ["vanguardista", "avant_garde"],
  ["escena alternativa", "alternative"],
  ["clasica", "classic"],
  ["barrio", "neighborhood"],
  ["de barrio", "neighborhood"],
  ["comunidad", "community"],
  ["al aire libre", "outdoor"],
  ["aire libre", "outdoor"],
  ["satira", "satirical"],
  ["historia", "historical"],
  ["teatro del absurdo", "absurdist"],
];

const VIBE_ALIAS_TO_KEY = new Map<string, BackgroundVibeTag>();
for (const key of BACKGROUND_VIBE_TAGS) {
  VIBE_ALIAS_TO_KEY.set(key, key);
  VIBE_ALIAS_TO_KEY.set(normalizeForMatch(key.replace(/_/g, " ")), key);
  const labels = VIBE_TAG_LABELS[key];
  VIBE_ALIAS_TO_KEY.set(normalizeForMatch(labels.es), key);
  VIBE_ALIAS_TO_KEY.set(normalizeForMatch(labels.en), key);
}
for (const [alias, key] of LEGACY_VIBE_SYNONYMS) {
  VIBE_ALIAS_TO_KEY.set(normalizeForMatch(alias), key);
}

const TAG_TRANSLATIONS: ReadonlyArray<{
  keys: readonly string[];
  es: string;
  en: string;
}> = [
  { keys: ["aventura", "adventure"], es: "Aventura", en: "Adventure" },
  { keys: ["animacion", "animation"], es: "Animación", en: "Animation" },
  { keys: ["comedia", "comedy"], es: "Comedia", en: "Comedy" },
  { keys: ["drama"], es: "Drama", en: "Drama" },
  { keys: ["documental", "documentary"], es: "Documental", en: "Documentary" },
  { keys: ["biodrama"], es: "Biodrama", en: "Biodrama" },
  { keys: ["musical"], es: "Musical", en: "Musical" },
  {
    keys: ["suspenso", "suspense", "thriller"],
    es: "Suspenso",
    en: "Thriller",
  },
  { keys: ["terror", "horror"], es: "Terror", en: "Horror" },
  { keys: ["fantasia", "fantasy"], es: "Fantasía", en: "Fantasy" },
  {
    keys: ["ciencia ficcion", "sci fi", "science fiction"],
    es: "Ciencia ficción",
    en: "Sci-fi",
  },
  { keys: ["romance"], es: "Romance", en: "Romance" },
  { keys: ["romantico", "romantic"], es: "Romántico", en: "Romantic" },
  { keys: ["belica", "belico", "war"], es: "Bélica", en: "War" },
  {
    keys: ["biografico", "biografia", "biography"],
    es: "Biográfico",
    en: "Biography",
  },
  { keys: ["academico", "academic"], es: "Académico", en: "Academic" },
  {
    keys: ["acustico", "acustica", "acoustic"],
    es: "Acústico",
    en: "Acoustic",
  },
  { keys: ["electronica", "electronic"], es: "Electrónica", en: "Electronic" },
  {
    keys: ["alternativo", "alternative"],
    es: "Alternativo",
    en: "Alternative",
  },
  {
    keys: ["alternative rock", "rock alternativo"],
    es: "Rock alternativo",
    en: "Alternative rock",
  },
  {
    keys: ["rock nacional", "rock argentino"],
    es: "Rock argentino",
    en: "Argentine rock",
  },
  {
    keys: ["banda de rock", "rock band"],
    es: "Banda de rock",
    en: "Rock band",
  },
  {
    keys: ["musica contemporanea", "contemporary music"],
    es: "Música contemporánea",
    en: "Contemporary music",
  },
  {
    keys: ["guitarra clasica", "classical guitar"],
    es: "Guitarra clásica",
    en: "Classical guitar",
  },
  {
    keys: ["musica en vivo", "live music", "shows en vivo"],
    es: "Música en vivo",
    en: "Live music",
  },
  {
    keys: ["cantautores", "cancion de autor", "singer songwriter"],
    es: "Cantautores",
    en: "Singer-songwriter",
  },
  {
    keys: [
      "cancion argentina",
      "cancion popular",
      "cancion popular argentina",
      "canciones de autoras",
    ],
    es: "Canción argentina",
    en: "Argentine song",
  },
  {
    keys: ["artes escenicas", "performing arts"],
    es: "Artes escénicas",
    en: "Performing arts",
  },
  {
    keys: ["artes visuales", "visual arts"],
    es: "Artes visuales",
    en: "Visual arts",
  },
  {
    keys: ["arte contemporaneo", "contemporary art"],
    es: "Arte contemporáneo",
    en: "Contemporary art",
  },
  {
    keys: ["arte inmersivo", "immersive art"],
    es: "Arte inmersivo",
    en: "Immersive art",
  },
  {
    keys: ["arte latinoamericano", "latin american art"],
    es: "Arte latinoamericano",
    en: "Latin American art",
  },
  { keys: ["arte sonoro", "sound art"], es: "Arte sonoro", en: "Sound art" },
  { keys: ["arte en vivo", "live art"], es: "Arte en vivo", en: "Live art" },
  {
    keys: ["arte grafico", "graphic art"],
    es: "Arte gráfico",
    en: "Graphic art",
  },
  { keys: ["arte local", "local art"], es: "Arte local", en: "Local art" },
  { keys: ["teatro", "theater", "theatre"], es: "Teatro", en: "Theater" },
  {
    keys: ["teatro independiente", "independent theater"],
    es: "Teatro independiente",
    en: "Independent theater",
  },
  {
    keys: ["teatro fisico", "physical theater"],
    es: "Teatro físico",
    en: "Physical theater",
  },
  {
    keys: ["teatro musical", "musical theater"],
    es: "Teatro musical",
    en: "Musical theater",
  },
  {
    keys: ["teatro contemporaneo", "contemporary theater"],
    es: "Teatro contemporáneo",
    en: "Contemporary theater",
  },
  {
    keys: ["teatro documental", "documentary theater"],
    es: "Teatro documental",
    en: "Documentary theater",
  },
  {
    keys: ["teatro absurdo", "teatro del absurdo", "absurdo", "absurdist"],
    es: "Teatro del absurdo",
    en: "Absurdist theater",
  },
  {
    keys: ["teatro emergente", "emerging theater"],
    es: "Teatro emergente",
    en: "Emerging theater",
  },
  {
    keys: ["teatro experimental", "experimental theater"],
    es: "Teatro experimental",
    en: "Experimental theater",
  },
  {
    keys: ["teatro comunitario", "community theater"],
    es: "Teatro comunitario",
    en: "Community theater",
  },
  {
    keys: ["teatro infantil", "infantil", "kids"],
    es: "Infantil",
    en: "Kids & family",
  },
  {
    keys: ["adolescentes", "adolescencia", "youth"],
    es: "Jóvenes",
    en: "Youth",
  },
  { keys: ["adultos", "adults"], es: "Adultos", en: "Adults" },
  {
    keys: ["familiar", "family friendly"],
    es: "Familiar",
    en: "Family-friendly",
  },
  { keys: ["danza", "dance", "baile"], es: "Danza", en: "Dance" },
  { keys: ["bailable", "danceable"], es: "Bailable", en: "Danceable" },
  { keys: ["literatura", "literature"], es: "Literatura", en: "Literature" },
  { keys: ["poesia", "poetry"], es: "Poesía", en: "Poetry" },
  { keys: ["intimo", "intimate"], es: "Íntimo", en: "Intimate" },
  { keys: ["calido", "warm"], es: "Cálido", en: "Warm" },
  {
    keys: ["energia positiva", "upbeat"],
    es: "Energía positiva",
    en: "Upbeat",
  },
  { keys: ["emblematico", "iconic"], es: "Emblemático", en: "Iconic" },
  { keys: ["vibrante", "vibrant"], es: "Vibrante", en: "Vibrant" },
  {
    keys: ["vanguardia", "vanguardista", "avant garde"],
    es: "Vanguardia",
    en: "Avant-garde",
  },
  { keys: ["poetico", "poetic"], es: "Poético", en: "Poetic" },
  { keys: ["bohemio", "bohemian"], es: "Bohemio", en: "Bohemian" },
  { keys: ["acogedor", "cozy"], es: "Acogedor", en: "Cozy" },
  { keys: ["relajado", "relaxed"], es: "Relajado", en: "Relaxed" },
  { keys: ["nocturno", "nightlife"], es: "Nocturno", en: "Nightlife" },
  {
    keys: ["aire libre", "al aire libre", "outdoor"],
    es: "Al aire libre",
    en: "Outdoor",
  },
  {
    keys: ["a la gorra", "pay what you can"],
    es: "A la gorra",
    en: "Pay what you can",
  },
  {
    keys: ["talleres", "taller", "workshops", "workshop"],
    es: "Talleres",
    en: "Workshops",
  },
  {
    keys: ["tradicional", "traditional"],
    es: "Tradicional",
    en: "Traditional",
  },
  { keys: ["sensorial", "sensory"], es: "Sensorial", en: "Sensory" },
  { keys: ["unipersonal", "solo show"], es: "Unipersonal", en: "Solo show" },
  { keys: ["tributo", "tribute"], es: "Tributo", en: "Tribute" },
  { keys: ["stand up"], es: "Stand-up", en: "Stand-up" },
  { keys: ["sinfonica", "symphonic"], es: "Sinfónica", en: "Symphonic" },
  { keys: ["satira", "satirico", "satire"], es: "Sátira", en: "Satire" },
  { keys: ["autoral", "auteur"], es: "Autoral", en: "Auteur" },
  { keys: ["audiovisual"], es: "Audiovisual", en: "Audiovisual" },
  {
    keys: ["arquitectura", "architecture"],
    es: "Arquitectura",
    en: "Architecture",
  },
  {
    keys: ["independiente", "independent"],
    es: "Independiente",
    en: "Independent",
  },
  { keys: ["humoristico", "humor", "humorous"], es: "Humor", en: "Humor" },
  {
    keys: ["historico", "historic", "historia"],
    es: "Histórico",
    en: "Historical",
  },
];

const TAG_MAP = new Map<string, { es: string; en: string }>();
for (const entry of TAG_TRANSLATIONS) {
  for (const key of entry.keys) {
    TAG_MAP.set(key, { es: entry.es, en: entry.en });
  }
}

const INDETERMINATE_LANGUAGE_CODES = new Set([
  "und",
  "zxx",
  "mul",
  "xx",
  "mis",
  "qaa",
]);

const LANGUAGE_MAP: ReadonlyArray<{
  keys: readonly string[];
  code?: string;
  es: string;
  en: string;
}> = [
  {
    keys: ["es", "spa", "es ar", "es 419", "espanol", "spanish", "castellano"],
    code: "es",
    es: "Español",
    en: "Spanish",
  },
  {
    keys: ["en", "eng", "en us", "en gb", "ingles", "english"],
    code: "en",
    es: "Inglés",
    en: "English",
  },
  {
    keys: ["fr", "fre", "fra", "frances", "french"],
    code: "fr",
    es: "Francés",
    en: "French",
  },
  {
    keys: ["pt", "por", "pt br", "portugues", "portuguese"],
    code: "pt",
    es: "Portugués",
    en: "Portuguese",
  },
  {
    keys: ["it", "ita", "italiano", "italian"],
    code: "it",
    es: "Italiano",
    en: "Italian",
  },
  {
    keys: ["de", "deu", "ger", "aleman", "german"],
    code: "de",
    es: "Alemán",
    en: "German",
  },
  {
    keys: ["ja", "jp", "jpn", "japones", "japanese"],
    code: "ja",
    es: "Japonés",
    en: "Japanese",
  },
  {
    keys: ["ko", "kor", "coreano", "korean"],
    code: "ko",
    es: "Coreano",
    en: "Korean",
  },
  {
    keys: ["zh", "zho", "chi", "chino", "mandarin", "chinese"],
    code: "zh",
    es: "Chino",
    en: "Chinese",
  },
  {
    keys: ["ru", "rus", "ruso", "russian"],
    code: "ru",
    es: "Ruso",
    en: "Russian",
  },
  { keys: ["ca", "cat", "catalan"], code: "ca", es: "Catalán", en: "Catalan" },
  {
    keys: ["eu", "eus", "baq", "vasco", "euskera", "basque"],
    code: "eu",
    es: "Euskera",
    en: "Basque",
  },
  {
    keys: ["gl", "glg", "gallego", "galician"],
    code: "gl",
    es: "Gallego",
    en: "Galician",
  },
  { keys: ["instrumental"], es: "Instrumental", en: "Instrumental" },
];

const NORMALIZED_LANGUAGE_MAP = new Map<string, { es: string; en: string }>();
for (const entry of LANGUAGE_MAP) {
  for (const key of entry.keys) {
    NORMALIZED_LANGUAGE_MAP.set(key, { es: entry.es, en: entry.en });
  }
}

export function sanitizeDisplayTag(raw: string): string | null {
  const decoded = decodeHtmlEntities(raw).replace(/\s+/g, " ").trim();
  if (decoded.length < 2 || decoded.length > 34) return null;
  if (decoded.split(/\s+/).length > 4) return null;
  if (GARBAGE_TAG_RE.test(decoded)) return null;
  if (NOISE_GENRE_KEYS.has(normalizeForMatch(decoded))) return null;
  return decoded;
}

export function normalizeVibeTagKey(raw: string): BackgroundVibeTag | null {
  const trimmed = decodeHtmlEntities(raw).replace(/\s+/g, " ").trim();
  if (!trimmed) return null;
  const lower = trimmed.toLowerCase();
  if (VIBE_KEY_SET.has(lower)) {
    return lower as BackgroundVibeTag;
  }
  const normalized = normalizeForMatch(trimmed);
  if (!normalized) return null;
  return VIBE_ALIAS_TO_KEY.get(normalized) ?? null;
}

export function normalizeVibeTags(
  tags: readonly string[],
  max: number
): BackgroundVibeTag[] {
  const seen = new Set<BackgroundVibeTag>();
  const out: BackgroundVibeTag[] = [];
  for (const raw of tags) {
    const key = normalizeVibeTagKey(raw);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(key);
    if (out.length >= max) break;
  }
  return out;
}

export function localizeVibeTag(
  raw: string,
  locale: "es" | "en"
): string | null {
  const key = normalizeVibeTagKey(raw);
  return key ? VIBE_TAG_LABELS[key][locale] : null;
}

export function localizeDisplayTag(
  raw: string,
  locale: "es" | "en"
): string | null {
  const cleaned = sanitizeDisplayTag(raw);
  if (!cleaned) return null;
  const normalized = normalizeForMatch(cleaned);
  if (!normalized) return null;
  const translated = TAG_MAP.get(normalized);
  if (translated) return translated[locale];
  return cleaned.charAt(0).toUpperCase() + cleaned.slice(1);
}

export function formatLanguageLabel(
  raw: string,
  locale: "es" | "en"
): string | null {
  const cleaned = decodeHtmlEntities(raw).replace(/\s+/g, " ").trim();
  if (!cleaned) return null;
  const normalized = normalizeForMatch(cleaned);
  if (!normalized || INDETERMINATE_LANGUAGE_CODES.has(normalized)) return null;
  const mapped = NORMALIZED_LANGUAGE_MAP.get(normalized);
  if (mapped) return mapped[locale];

  // Try BCP-47 / ISO-639 code formatting via Intl.DisplayNames before falling back.
  if (/^[a-z]{2,3}(?:[-_][a-z0-9]{2,4})?$/i.test(cleaned)) {
    try {
      const displayNames = new Intl.DisplayNames([locale], {
        type: "language",
      });
      const resolved = displayNames.of(cleaned.replace("_", "-"));
      if (resolved && resolved.toLowerCase() !== cleaned.toLowerCase()) {
        return resolved.charAt(0).toUpperCase() + resolved.slice(1);
      }
      return null;
    } catch {
      return null;
    }
  }
  return cleaned.charAt(0).toUpperCase() + cleaned.slice(1);
}

export function sanitizePublicSources(
  rawSources: ReadonlyArray<{ title: string; domain?: string; url: string }>,
  options: { max?: number; excludedDomains?: readonly string[] } = {}
): PublicBackgroundSource[] {
  const max = options.max ?? 3;
  const excluded = options.excludedDomains ?? [];
  const seenDomains = new Set<string>();
  const out: PublicBackgroundSource[] = [];

  for (const src of rawSources) {
    const parsed = parseSafePublicHttpsUrl(src.url);
    if (!parsed) continue;
    const domain = domainOf(parsed);
    if (!domain || seenDomains.has(domain)) continue;
    if (excluded.some((ex) => domain === ex || domain.endsWith(`.${ex}`)))
      continue;
    seenDomains.add(domain);
    out.push({
      domain,
      title: src.title.trim() || domain,
      url: parsed.toString(),
    });
    if (out.length >= max) break;
  }

  return out;
}
