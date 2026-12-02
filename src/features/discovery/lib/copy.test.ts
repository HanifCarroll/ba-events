import { describe, expect, it } from 'vitest'
import about from './about-copy.json'
import dates from './date-copy.json'
import english from './english-agenda-copy.json'
import places from './place-copy.json'
import topics from './topic-copy.json'

// AI answers quote one sentence at a time, so public copy names its dates and never points at page position.
const position = /\b(arriba|abajo|esta página|esta lista|this page|this list|above|below)\b/i
const count = /\{\{n_(eventos|lugares|salas|semana|gratis|proximos|events|venues|free)\}\}/
const date = /\{\{(hoy|ultimo_dia|viernes|domingo|proxima_fecha|last_day|friday|sunday|next_date)\}\}/

function strings(value: unknown, path: string): [string, string][] {
  if (typeof value === 'string') return [[path, value]]
  if (Array.isArray(value)) return value.flatMap((item, i) => strings(item, `${path}[${i}]`))
  if (value && typeof value === 'object') return Object.entries(value).flatMap(([key, item]) => strings(item, `${path}/${key}`))
  return []
}

const copy = strings({ about, dates, english, places, topics }, '')

describe('discovery copy read out of context', () => {
  it('never points at a position on the page', () => {
    expect(copy.filter(([, text]) => position.test(text)).map(([path]) => path)).toEqual([])
  })

  it('dates every sentence group that states a current count', () => {
    expect(copy.filter(([, text]) => count.test(text) && !date.test(text)).map(([path]) => path)).toEqual([])
  })
})
