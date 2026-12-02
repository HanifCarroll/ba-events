import { describe, expect, it } from 'vitest'
import english from '../../../../messages/en.json'
import spanish from '../../../../messages/es.json'
import about from './about-copy.json'
import dates from './date-copy.json'
import englishAgenda from './english-agenda-copy.json'
import places from './place-copy.json'
import topics from './topic-copy.json'

// AI answers quote one sentence at a time, so each sentence of public copy names its own date
// and never points at a position or a section on the page.
const position = /\b(arriba|abajo|esta página|esta lista|this page|this list|above|below)\b|«Más adelante»|«Hoy en/i
const count = /\{\{n_(eventos|lugares|salas|semana|gratis|gratis_hoy|proximos|events|venues|free|free_today)\}\}/
const date = /\{\{(hoy|ultimo_dia|viernes|domingo|last_day|friday|sunday|today)\}\}/
// Interface controls, not prose an answer would quote.
const controls = new Set(['/messages/es/home_back_to_top', '/messages/en/home_back_to_top'])

function strings(value: unknown, path: string): [string, string][] {
  if (typeof value === 'string') return [[path, value]]
  if (Array.isArray(value)) return value.flatMap((item, i) => strings(item, `${path}[${i}]`))
  if (value && typeof value === 'object') return Object.entries(value).flatMap(([key, item]) => strings(item, `${path}/${key}`))
  return []
}

// The same sentence split fillCopy uses.
const sentences = (text: string) => text.replace('{{frase_hoy}} ', '').split(/(?<=[.!?]) (?=[A-ZÁÉÍÓÚ¿¡])/u)

const copy = strings({ about, dates, english: englishAgenda, places, topics }, '')
const messages = strings({ messages: { es: spanish, en: english } }, '').filter(([path]) => !controls.has(path))

describe('discovery copy read out of context', () => {
  it('never points at a position or a section on the page', () => {
    expect([...copy, ...messages].filter(([, text]) => position.test(text)).map(([path]) => path)).toEqual([])
  })

  it('dates every sentence that states a current count', () => {
    const undated = copy.flatMap(([path, text]) => sentences(text)
      .filter(sentence => count.test(sentence) && !date.test(sentence)).map(sentence => `${path}: ${sentence}`))
    expect(undated).toEqual([])
  })

  it('names BA Eventos in every sentence that states a count or the next date', () => {
    const next = /\{\{(proxima_fecha|next_date)\}\}/
    const unnamed = copy.flatMap(([path, text]) => sentences(text)
      .filter(sentence => (count.test(sentence) || next.test(sentence)) && !sentence.includes('BA Eventos')).map(sentence => `${path}: ${sentence}`))
    expect(unnamed).toEqual([])
  })
})
