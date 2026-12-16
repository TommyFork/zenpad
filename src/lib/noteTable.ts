import type { Note } from './db'
import { DAY, expiresAt } from './expiration'
import { countWords, noteTitle } from './notes'
import { referencedSnippetNames } from './snippets'
import { taskProgress, type TaskProgress } from './tasks'

export type NoteSortKey = 'title' | 'words' | 'createdAt' | 'updatedAt' | 'expires'
export type SortDirection = 'asc' | 'desc'

export interface NoteRow {
  note: Note
  title: string
  words: number
  expires: number
  snippets: number
  tasks: TaskProgress | null
}

export function noteRows(notes: Note[]): NoteRow[] {
  return notes.map((note) => ({
    note,
    title: noteTitle(note.body),
    words: countWords(note.body),
    expires: expiresAt(note),
    snippets: referencedSnippetNames(note.body).length,
    tasks: taskProgress(note.body),
  }))
}

export type FavoriteFilter = 'any' | 'favorites' | 'others'
export type AgeFilter = 'any' | 'today' | 'week' | 'month' | 'older'
export type ExpiryFilter = 'any' | 'day' | 'week' | 'expiring' | 'never'
export type ContentFilter = 'any' | 'snippets' | 'checklist' | 'open-tasks' | 'done-tasks' | 'empty'

export interface NoteFilters {
  favorite: FavoriteFilter
  created: AgeFilter
  edited: AgeFilter
  expires: ExpiryFilter
  content: ContentFilter
}

export const NO_FILTERS: NoteFilters = { favorite: 'any', created: 'any', edited: 'any', expires: 'any', content: 'any' }

export function activeFilterCount(filters: NoteFilters): number {
  return (Object.keys(filters) as (keyof NoteFilters)[]).filter((key) => filters[key] !== 'any').length
}

function startOfDay(timestamp: number): number {
  const date = new Date(timestamp)
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime()
}

// "Today" is the calendar day; the others are rolling windows, so "Past 7 days" includes today.
export function matchesAge(timestamp: number, filter: AgeFilter, now: number): boolean {
  switch (filter) {
    case 'any': return true
    case 'today': return timestamp >= startOfDay(now)
    case 'week': return timestamp > now - 7 * DAY
    case 'month': return timestamp > now - 30 * DAY
    case 'older': return timestamp <= now - 30 * DAY
  }
}

function matchesExpiry(expires: number, filter: ExpiryFilter, now: number): boolean {
  switch (filter) {
    case 'any': return true
    case 'day': return expires <= now + DAY
    case 'week': return expires <= now + 7 * DAY
    case 'expiring': return expires !== Infinity
    case 'never': return expires === Infinity
  }
}

function matchesContent(row: NoteRow, filter: ContentFilter): boolean {
  switch (filter) {
    case 'any': return true
    case 'snippets': return row.snippets > 0
    case 'checklist': return row.tasks !== null
    case 'open-tasks': return row.tasks !== null && row.tasks.done < row.tasks.total
    case 'done-tasks': return row.tasks !== null && row.tasks.done === row.tasks.total
    case 'empty': return row.note.body.trim() === ''
  }
}

export function applyFilters(rows: NoteRow[], filters: NoteFilters, now: number): NoteRow[] {
  return rows.filter((row) =>
    (filters.favorite === 'any' || (filters.favorite === 'favorites') === (row.note.favorite === true))
    && matchesAge(row.note.createdAt, filters.created, now)
    && matchesAge(row.note.updatedAt, filters.edited, now)
    && matchesExpiry(row.expires, filters.expires, now)
    && matchesContent(row, filters.content))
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
  createdAt: (a, b) => a.note.createdAt - b.note.createdAt,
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
