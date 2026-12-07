/**
 * Bounded model-context + response-language helpers (v5 replacement).
 *
 * Natural-language interpretation lives in the bounded ToolLoopAgent. This
 * module keeps only the
 * deterministic response-language detection and the user-text bound.
 */

import { sanitizeText } from './follow-up.ts'

/** Cap on a single user message's retained text. */
export const MAX_USER_TEXT = 2000

// ============================================================================
// RESPONSE LANGUAGE DETECTION (deterministic; UI locale is only a fallback)
// ============================================================================

const ES_LANGUAGE_WORDS = [
  'que', 'como', 'donde', 'cuando', 'cual', 'quien', 'quienes', 'cuanto', 'cuanta',
  'quiero', 'quisiera', 'busco', 'busca', 'buscame', 'encontra', 'dame', 'mostrame',
  'contame', 'decime', 'evento', 'eventos', 'guardar', 'guarda', 'guardalo',
  'saca', 'quita', 'para', 'gratis', 'hoy', 'manana', 'noche', 'tarde', 'mas', 'menos',
  'opciones', 'recomendame', 'recomendar', 'tenes', 'tienen', 'queres', 'puedo', 'podes',
  'alguna', 'algun', 'alguno', 'algo', 'este', 'esta', 'ese', 'esa', 'hay',
  'lugares', 'lugar', 'barrio', 'barrios', 'fin', 'finde', 'semana', 'cerca',
  'parecidos', 'similares', 'llego', 'llegar', 'desde', 'hasta', 'sale', 'cuesta',
  'entradas', 'entrada', 'horario', 'hora', 'direccion', 'gracias', 'hola', 'buenas',
  'planes', 'plan', 'salir', 'sorprendeme', 'tambien', 'otros', 'otras', 'otro', 'otra',
  'aqui', 'aca', 'pero', 'muy',
]

const EN_LANGUAGE_WORDS = [
  'the', 'find', 'search', 'show', 'what', 'where', 'when', 'which', 'who', 'why', 'how',
  'events', 'event', 'save', 'for', 'with', 'this', 'that', 'tonight', 'today', 'tomorrow',
  'weekend', 'week', 'free', 'options', 'recommend', 'looking', 'anything', 'happening',
  'some', 'night', 'you', 'want', 'tell', 'me', 'about', 'do', 'does', 'did', 'can',
  'could', 'would', 'should', 'is', 'are', 'get', 'there', 'here', 'from', 'to', 'near',
  'nearby', 'similar', 'around', 'more', 'details', 'tickets', 'price', 'cost', 'time',
  'start', 'starts', 'open', 'please', 'thanks', 'thank', 'good', 'great', 'best',
  'music', 'theater', 'theatre', 'live', 'venue', 'place', 'places', 'directions',
  'transit', 'worth', 'going', 'like', 'any', 'other', 'another', 'something', 'surprise',
  'pick', 'choose', 'help', 'know', 'play', 'playing', 'style', 'vibe', 'kind', 'it',
  'my', 'our', 'your',
]

const LEADING_EN_FRAME =
  /^(?:tell me about|how do i get|show me\b|find me\b|give me\b|surprise me\b|what(?:'s| is| are)\b|where(?:'s| is| are)\b|when(?:'s| is| are)\b|who(?:'s| is| are)\b|how (?:do|can|to|much|late|long)\b|can i\b|could you\b|do you\b|does (?:it|this|that)\b|is (?:it|this|that|there)\b|are there\b|looking for\b|recommend\b|any (?:good|free|live|similar|other)\b)/i

const LEADING_ES_FRAME =
  /^(?:[¿¡]|contame\b|decime\b|mostrame\b|buscame\b|busco\b|quiero\b|que hay\b|como llego\b|donde hay\b|cuando es\b|quien toca\b|cuanto sale\b|hay algun|hay algo\b|sorprendeme\b|recomendame\b)/i

function stripIgnoredPhrases(text: string, ignorePhrases?: ReadonlyArray<string | null | undefined>): string {
  if (!ignorePhrases?.length) return text
  const phrases = ignorePhrases
    .map((phrase) => phrase?.trim().toLowerCase())
    .filter((phrase): phrase is string => Boolean(phrase && phrase.length >= 3))
    .sort((a, b) => b.length - a.length)
  let stripped = text
  for (const phrase of phrases) {
    stripped = stripped.split(phrase).join(' ')
  }
  return stripped.replace(/\s+/g, ' ').trim()
}

/**
 * Derive the response language from the latest user message; the UI locale is
 * only a fallback when the message is empty or language-neutral. Deterministic
 * and cheap (no model call): strips known catalog entity names (like a pinned
 * event title), checks unambiguous leading request frames, and scores
 * distinctive EN vs ES words without letting accented Buenos Aires proper nouns
 * override an English query.
 */
export function detectResponseLanguage(
  text: string,
  fallback: 'en' | 'es',
  ignorePhrases?: ReadonlyArray<string | null | undefined>
): 'en' | 'es' {
  const sanitized = sanitizeText(text, MAX_USER_TEXT).toLowerCase()
  if (!sanitized) return fallback

  const raw = stripIgnoredPhrases(sanitized, ignorePhrases)
  if (!raw) return fallback

  const normalized = raw.normalize('NFD').replace(/[\u0300-\u036f]/g, '')

  // Unambiguous leading phrasing determines the user's language even when the
  // rest of the prompt quotes a long event or venue title in the other language.
  if (/[¿¡]/.test(raw) || LEADING_ES_FRAME.test(normalized)) return 'es'
  if (LEADING_EN_FRAME.test(normalized)) return 'en'

  let es = 0
  let en = 0

  for (const w of ES_LANGUAGE_WORDS) if (new RegExp(`\\b${w}\\b`).test(normalized)) es += 1
  for (const w of EN_LANGUAGE_WORDS) if (new RegExp(`\\b${w}\\b`).test(normalized)) en += 1

  // Accented characters (e.g. Núñez, Peña, Batería) only reinforce Spanish when
  // Spanish vocabulary is already present, preventing BA proper nouns from
  // flipping an English query or bare neighborhood search to Spanish.
  if (es > 0 && /[áéíóúñü]/.test(raw)) es += 1

  if (es > en) return 'es'
  if (en > es) return 'en'
  return fallback
}
