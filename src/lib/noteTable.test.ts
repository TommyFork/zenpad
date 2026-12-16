import { describe, expect, it } from 'vitest'
import type { Note } from './db'
import { filterRows, noteRows, pruneSelection, selectionState, sortRows, toggleAll, toggleRange } from './noteTable'

const DAY = 86_400_000

function note(id: string, body: string, updatedAt: number, ttlDays = 0): Note {
  return { id, body, createdAt: 0, updatedAt, ttlDays }
}

const notes = [
  note('a', '# Banana bread\nflour and sugar', 3 * DAY, 30),
  note('b', 'apple pie', 1 * DAY),
  note('c', 'Cherry tart with a long list of words', 2 * DAY, 7),
]

describe('noteRows', () => {
  it('derives title, word count, and expiry', () => {
    const [row] = noteRows([notes[0]])
    expect(row.title).toBe('Banana bread')
    expect(row.words).toBe(6)
    expect(row.expires).toBe(33 * DAY)
  })
})

describe('filterRows', () => {
  const rows = noteRows(notes)
  it('matches title or body, ignoring case', () => {
    expect(filterRows(rows, 'FLOUR').map((row) => row.note.id)).toEqual(['a'])
    expect(filterRows(rows, ' pie ').map((row) => row.note.id)).toEqual(['b'])
  })
  it('returns everything for an empty query', () => {
    expect(filterRows(rows, '  ')).toHaveLength(3)
  })
})

describe('sortRows', () => {
  const rows = noteRows(notes)
  const ids = (sorted: ReturnType<typeof noteRows>) => sorted.map((row) => row.note.id)
  it('sorts by title without regard to case', () => {
    expect(ids(sortRows(rows, 'title', 'asc'))).toEqual(['b', 'a', 'c'])
  })
  it('sorts by last edit', () => {
    expect(ids(sortRows(rows, 'updatedAt', 'desc'))).toEqual(['a', 'c', 'b'])
  })
  it('sorts by words', () => {
    expect(ids(sortRows(rows, 'words', 'asc'))).toEqual(['b', 'a', 'c'])
  })
  it('puts notes kept forever after expiring notes', () => {
    expect(ids(sortRows(rows, 'expires', 'asc'))).toEqual(['c', 'a', 'b'])
  })
  it('breaks ties by most recent edit', () => {
    const tied = noteRows([note('x', 'same', 1), note('y', 'same', 2)])
    expect(ids(sortRows(tied, 'title', 'asc'))).toEqual(['y', 'x'])
  })
})

describe('selection', () => {
  it('reports none, some, or all of the visible rows', () => {
    expect(selectionState(['a', 'b'], new Set())).toBe('none')
    expect(selectionState(['a', 'b'], new Set(['a', 'z']))).toBe('some')
    expect(selectionState(['a', 'b'], new Set(['a', 'b']))).toBe('all')
  })

  it('toggles all visible rows and keeps hidden selections', () => {
    expect([...toggleAll(['a', 'b'], new Set(['z']))].sort()).toEqual(['a', 'b', 'z'])
    expect([...toggleAll(['a', 'b'], new Set(['a', 'b', 'z']))]).toEqual(['z'])
  })

  it('toggles a single row', () => {
    expect([...toggleRange(['a', 'b'], new Set(), null, 'b', false)]).toEqual(['b'])
    expect([...toggleRange(['a', 'b'], new Set(['b']), 'a', 'b', false)]).toEqual([])
  })

  it('extends a range from the anchor in either direction', () => {
    const order = ['a', 'b', 'c', 'd']
    expect([...toggleRange(order, new Set(['a']), 'a', 'c', true)].sort()).toEqual(['a', 'b', 'c'])
    expect([...toggleRange(order, new Set(['a', 'b', 'c', 'd']), 'd', 'b', true)]).toEqual(['a'])
  })

  it('drops notes that no longer exist', () => {
    expect([...pruneSelection(new Set(['a', 'gone']), notes)]).toEqual(['a'])
  })
})
