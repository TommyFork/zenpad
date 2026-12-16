import type { Note } from './db'
import { expiresAt } from './expiration'
import { countWords, noteTitle } from './notes'

export type NoteSortKey = 'title' | 'words' | 'updatedAt' | 'expires'
export type SortDirection = 'asc' | 'desc'

export interface NoteRow {
  note: Note
  title: string
  words: number
  expires: number
}

export function noteRows(notes: Note[]): NoteRow[] {
  return notes.map((note) => ({ note, title: noteTitle(note.body), words: countWords(note.body), expires: expiresAt(note) }))
}

// Matches the title or anywhere in the body, ignoring case.
export function filterRows(rows: NoteRow[], query: string): NoteRow[] {
  const needle = query.trim().toLowerCase()
  if (!needle) return rows
  return rows.filter((row) => row.title.toLowerCase().includes(needle) || row.note.body.toLowerCase().includes(needle))
}

const compare: Record<NoteSortKey, (a: NoteRow, b: NoteRow) => number> = {
  title: (a, b) => a.title.localeCompare(b.title, undefined, { sensitivity: 'base', numeric: true }),
  words: (a, b) => a.words - b.words,
  updatedAt: (a, b) => a.note.updatedAt - b.note.updatedAt,
  // Notes kept forever sort after every expiring note.
  expires: (a, b) => (a.expires === b.expires ? 0 : a.expires < b.expires ? -1 : 1),
}

// Ties fall back to the most recently edited first, so the order stays stable.
export function sortRows(rows: NoteRow[], key: NoteSortKey, direction: SortDirection): NoteRow[] {
  const sign = direction === 'asc' ? 1 : -1
  return [...rows].sort((a, b) => sign * compare[key](a, b) || b.note.updatedAt - a.note.updatedAt)
}

export type SelectionState = 'none' | 'some' | 'all'

export function selectionState(visibleIds: string[], selected: ReadonlySet<string>): SelectionState {
  const count = visibleIds.filter((id) => selected.has(id)).length
  return count === 0 ? 'none' : count === visibleIds.length ? 'all' : 'some'
}

// The header checkbox selects every visible row, or clears them when all are already selected.
export function toggleAll(visibleIds: string[], selected: ReadonlySet<string>): Set<string> {
  const next = new Set(selected)
  if (selectionState(visibleIds, selected) === 'all') for (const id of visibleIds) next.delete(id)
  else for (const id of visibleIds) next.add(id)
  return next
}

// Shift-click selects or clears the whole range from the last clicked row, matching the clicked row's new state.
export function toggleRange(orderedIds: string[], selected: ReadonlySet<string>, anchor: string | null, id: string, extend: boolean): Set<string> {
  const next = new Set(selected)
  const select = !selected.has(id)
  const from = anchor === null ? -1 : orderedIds.indexOf(anchor)
  const to = orderedIds.indexOf(id)
  if (!extend || from < 0 || to < 0) {
    if (select) next.add(id)
    else next.delete(id)
    return next
  }
  for (const rangeId of orderedIds.slice(Math.min(from, to), Math.max(from, to) + 1)) {
    if (select) next.add(rangeId)
    else next.delete(rangeId)
  }
  return next
}

// Drops ids for notes that no longer exist, such as ones deleted in another tab.
export function pruneSelection(selected: ReadonlySet<string>, notes: Note[]): Set<string> {
  const existing = new Set(notes.map((note) => note.id))
  return new Set([...selected].filter((id) => existing.has(id)))
}
