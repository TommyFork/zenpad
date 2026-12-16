import { describe, expect, it } from 'vitest'
import type { Note } from './db'
import { activeFilterCount, applyFilters, filterRows, matchesAge, NO_FILTERS, noteRows, pruneSelection, selectionState, sortRows, toggleAll, toggleRange, type NoteFilters } from './noteTable'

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

describe('applyFilters', () => {
  // Noon, so "today" and the rolling windows don't depend on when the test runs.
  const now = new Date(2026, 5, 15, 12).getTime()
  const make = (id: string, body: string, fields: Partial<Note> = {}): Note => ({ id, body, createdAt: now, updatedAt: now, ttlDays: 0, ...fields })
  const rows = noteRows([
    make('fav', 'Starred', { favorite: true, createdAt: now - 40 * DAY }),
    make('old', 'Old note', { createdAt: now - 60 * DAY, updatedAt: now - 45 * DAY }),
    make('week', 'Uses @tone', { createdAt: now - 3 * DAY, updatedAt: now - 3 * DAY, ttlDays: 7 }),
    make('soon', '- [ ] one\n- [x] two', { createdAt: now - 2 * DAY, updatedAt: now - 6.5 * DAY, ttlDays: 7 }),
    make('done', '- [x] all done', { createdAt: now - 20 * DAY, updatedAt: now - 20 * DAY, ttlDays: 30 }),
    make('blank', '  \n'),
  ])
  const ids = (filters: Partial<NoteFilters>) => applyFilters(rows, { ...NO_FILTERS, ...filters }, now).map((row) => row.note.id)

  it('keeps every note with no filters', () => {
    expect(ids({})).toHaveLength(6)
    expect(activeFilterCount(NO_FILTERS)).toBe(0)
    expect(activeFilterCount({ ...NO_FILTERS, favorite: 'favorites', content: 'empty' })).toBe(2)
  })

  it('filters by favorite', () => {
    expect(ids({ favorite: 'favorites' })).toEqual(['fav'])
    expect(ids({ favorite: 'others' })).not.toContain('fav')
  })

  it('filters by when a note was created or edited', () => {
    expect(ids({ created: 'today' })).toEqual(['blank'])
    expect(ids({ created: 'week' })).toEqual(['week', 'soon', 'blank'])
    expect(ids({ created: 'older' })).toEqual(['fav', 'old'])
    expect(ids({ edited: 'month' })).toEqual(['fav', 'week', 'soon', 'done', 'blank'])
    expect(ids({ edited: 'older' })).toEqual(['old'])
  })

  it('filters by expiry', () => {
    expect(ids({ expires: 'day' })).toEqual(['soon'])
    expect(ids({ expires: 'week' })).toEqual(['week', 'soon'])
    expect(ids({ expires: 'expiring' })).toEqual(['week', 'soon', 'done'])
    expect(ids({ expires: 'never' })).toEqual(['fav', 'old', 'blank'])
  })

  it('filters by what a note contains', () => {
    expect(ids({ content: 'snippets' })).toEqual(['week'])
    expect(ids({ content: 'checklist' })).toEqual(['soon', 'done'])
    expect(ids({ content: 'open-tasks' })).toEqual(['soon'])
    expect(ids({ content: 'done-tasks' })).toEqual(['done'])
    expect(ids({ content: 'empty' })).toEqual(['blank'])
  })

  it('combines filters', () => {
    expect(ids({ expires: 'expiring', content: 'checklist', edited: 'week' })).toEqual(['soon'])
  })
})

describe('matchesAge', () => {
  it('treats today as the calendar day', () => {
    const now = new Date(2026, 5, 15, 0, 30).getTime()
    expect(matchesAge(now - 20 * 60_000, 'today', now)).toBe(true)
    expect(matchesAge(now - 40 * 60_000, 'today', now)).toBe(false)
  })
})
