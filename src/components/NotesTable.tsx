import { useEffect, useMemo, useRef, useState } from 'react'
import type { Note } from '../lib/db'
import { countdown, presets, timeLeft } from '../lib/expiration'
import { setLifespan, setNotesFavorite } from '../lib/library'
import {
  activeFilterCount, applyFilters, filterRows, NO_FILTERS, noteRows, pruneSelection, selectionState, sortRows, toggleAll, toggleRange,
  type NoteFilters, type NoteSortKey, type SortDirection,
} from '../lib/noteTable'
import { formatRelativeTime } from '../lib/time'
import { Icon } from './Icon'

interface NotesTableProps {
  notes: Note[]
  now: number
  onOpen: (id: string) => void
  onDelete: (ids: string[]) => Promise<void>
}

const COLUMNS: { key: NoteSortKey; label: string; first: SortDirection }[] = [
  { key: 'title', label: 'Title', first: 'asc' },
  { key: 'words', label: 'Words', first: 'desc' },
  { key: 'createdAt', label: 'Created', first: 'desc' },
  { key: 'updatedAt', label: 'Edited', first: 'desc' },
  { key: 'expires', label: 'Expires', first: 'asc' },
]

const AGES = [
  ['any', 'Any time'], ['today', 'Today'], ['week', 'Past 7 days'], ['month', 'Past 30 days'], ['older', 'Over 30 days ago'],
] as const

// Each filter is a menu; the first option means "no filter" and doubles as the menu's label.
const FILTERS: { key: keyof NoteFilters; label: string; options: readonly (readonly [string, string])[] }[] = [
  { key: 'favorite', label: 'Favorite', options: [['any', 'Any'], ['favorites', 'Favorites'], ['others', 'Not favorites']] },
  { key: 'created', label: 'Created', options: AGES },
  { key: 'edited', label: 'Edited', options: AGES },
  {
    key: 'expires', label: 'Expires',
    options: [['any', 'Any'], ['day', 'Within 24 hours'], ['week', 'Within 7 days'], ['expiring', 'Has a lifespan'], ['never', 'Kept forever']],
  },
  {
    key: 'content', label: 'Contains',
    options: [['any', 'Anything'], ['snippets', '@snippets'], ['checklist', 'A checklist'], ['open-tasks', 'Unfinished tasks'], ['done-tasks', 'Finished checklist'], ['empty', 'Nothing (empty)']],
  },
]

function plural(count: number, word: string) {
  return `${count} ${count === 1 ? word : word + 's'}`
}

export function NotesTable({ notes, now, onOpen, onDelete }: NotesTableProps) {
  const [query, setQuery] = useState('')
  const [filters, setFilters] = useState<NoteFilters>(NO_FILTERS)
  const [sort, setSort] = useState<{ key: NoteSortKey; direction: SortDirection }>({ key: 'updatedAt', direction: 'desc' })
  const [selected, setSelected] = useState<Set<string>>(() => new Set())
  const [anchor, setAnchor] = useState<string | null>(null)
  const [confirming, setConfirming] = useState(false)
  const [error, setError] = useState('')
  const headerBox = useRef<HTMLInputElement>(null)
  const search = useRef<HTMLInputElement>(null)

  const rows = useMemo(
    () => sortRows(applyFilters(filterRows(noteRows(notes), query), filters, now), sort.key, sort.direction),
    [notes, query, filters, now, sort],
  )
  const visibleIds = rows.map((row) => row.note.id)
  const state = selectionState(visibleIds, selected)
  // Actions only touch selected notes that are on screen, so a filter never hides what is about to be deleted.
  const chosen = rows.map((row) => row.note).filter((note) => selected.has(note.id))
  const hiddenSelected = selected.size - chosen.length
  const allFavorite = chosen.length > 0 && chosen.every((note) => note.favorite)
  const filterCount = activeFilterCount(filters) + (query.trim() ? 1 : 0)

  // Notes deleted elsewhere (another tab, expiry) drop out of the selection.
  const pruned = pruneSelection(selected, notes)
  if (pruned.size !== selected.size) setSelected(pruned)
  if (confirming && !chosen.length) setConfirming(false)

  useEffect(() => {
    if (headerBox.current) headerBox.current.indeterminate = state === 'some'
  }, [state])

  function run(action: Promise<unknown>, message: string) {
    setError('')
    action.catch(() => setError(message))
  }

  function sortBy(key: NoteSortKey, first: SortDirection) {
    setSort((current) => current.key === key
      ? { key, direction: current.direction === 'asc' ? 'desc' : 'asc' }
      : { key, direction: first })
  }

  return (
    <div className="notes-table-page">
      <label className="notes-search">
        <Icon name="search" size={16} />
        <input ref={search} type="search" placeholder={`Search ${plural(notes.length, 'note')}`} aria-label="Search notes"
          value={query} onChange={(event) => setQuery(event.target.value)} />
      </label>

      <div className="note-filters" role="group" aria-label="Filter notes">
        {FILTERS.map(({ key, label, options }) => (
          <label key={key} className="filter-chip" data-active={filters[key] !== 'any'}>
            <span>{label}</span>
            <select aria-label={`${label} filter`} value={filters[key]}
              onChange={(event) => setFilters({ ...filters, [key]: event.target.value })}>
              {options.map(([value, name]) => <option key={value} value={value}>{name}</option>)}
            </select>
          </label>
        ))}
        {filterCount > 0 && (
          <button className="filter-clear" onClick={() => {
            setFilters(NO_FILTERS)
            setQuery('')
          }}>Clear filters</button>
        )}
        <span className="filter-count" aria-live="polite">
          {filterCount > 0 ? `${rows.length} of ${plural(notes.length, 'note')}` : plural(notes.length, 'note')}
        </span>
      </div>

      <div className="bulk-bar" role="toolbar" aria-label="Selected notes" data-active={chosen.length > 0}>
        {confirming ? (
          <>
            <span className="bulk-count">Move {plural(chosen.length, 'note')} to Recently Deleted?</span>
            <button className="soft-button" onClick={() => setConfirming(false)}>Cancel</button>
            <button className="danger-button" autoFocus onClick={() => {
              setConfirming(false)
              setAnchor(null)
              // The confirm button is about to disappear, so keep keyboard focus in the dialog.
              search.current?.focus()
              run(onDelete(chosen.map((note) => note.id)), 'Couldn’t delete notes. Please try again.')
            }}>Delete</button>
          </>
        ) : chosen.length ? (
          <>
            <span className="bulk-count">
              {chosen.length} selected
              {hiddenSelected > 0 && <span className="bulk-hidden"> · {hiddenSelected} hidden by filters</span>}
            </span>
            <button className="soft-button" onClick={() => run(
              setNotesFavorite(chosen.map((note) => note.id), !allFavorite), 'Couldn’t update favorites.',
            )}>
              <Icon name="star" size={15} />
              {allFavorite ? 'Unfavorite' : 'Favorite'}
            </button>
            <select className="soft-button" aria-label="Set lifespan" value="" onChange={(event) => {
              const days = Number(event.target.value)
              run(setLifespan(chosen.map((note) => note.id), days, 'single'), 'Couldn’t update lifespans.')
            }}>
              <option value="" disabled>Lifespan…</option>
              {[...presets].map(([days, name]) => <option key={days} value={days}>{name}</option>)}
            </select>
            <button className="soft-button bulk-delete" onClick={() => setConfirming(true)}>
              <Icon name="trash" size={15} />
              Delete
            </button>
            <button className="icon-button bulk-clear" aria-label="Clear selection" title="Clear selection" onClick={() => setSelected(new Set())}>
              <Icon name="close" size={16} />
            </button>
          </>
        ) : (
          <span className="bulk-hint">
            {hiddenSelected > 0
              ? `${plural(hiddenSelected, 'selected note')} hidden by filters.`
              : 'Select notes to favorite, change lifespan, or delete. Shift-click selects a range.'}
          </span>
        )}
      </div>
      {error && <p role="alert" className="notes-table-error">{error}</p>}

      <div className="notes-table-scroll">
        <table className="notes-table">
          <thead>
            <tr>
              <th className="select-cell">
                <input ref={headerBox} type="checkbox" aria-label="Select all notes" disabled={!rows.length}
                  checked={state === 'all' && rows.length > 0} onChange={() => setSelected(toggleAll(visibleIds, selected))} />
              </th>
              {COLUMNS.map((column) => (
                <th key={column.key} className={`col-${column.key}`}
                  aria-sort={sort.key === column.key ? (sort.direction === 'asc' ? 'ascending' : 'descending') : undefined}>
                  <button onClick={() => sortBy(column.key, column.first)}>
                    {column.label}
                    {sort.key === column.key && <span className="sort-arrow" aria-hidden="true">{sort.direction === 'asc' ? '↑' : '↓'}</span>}
                  </button>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map(({ note, title, words, expires }) => {
              const isSelected = selected.has(note.id)
              return (
                <tr key={note.id} aria-selected={isSelected} onMouseDown={(event) => {
                  // Shift-click selects a range of rows, not a range of text.
                  if (event.shiftKey) event.preventDefault()
                }} onClick={(event) => {
                  if ((event.target as HTMLElement).closest('button, input')) return
                  // Dragging across a title to select its text shouldn't toggle the row.
                  if (!event.shiftKey && !window.getSelection()?.isCollapsed) return
                  setSelected(toggleRange(visibleIds, selected, anchor, note.id, event.shiftKey))
                  setAnchor(note.id)
                }}>
                  <td className="select-cell">
                    <input type="checkbox" aria-label={`Select ${title}`} checked={isSelected} onChange={(event) => {
                      // A checkbox's change comes from a click, so the click's shift key is on the native event.
                      setSelected(toggleRange(visibleIds, selected, anchor, note.id, (event.nativeEvent as MouseEvent).shiftKey))
                      setAnchor(note.id)
                    }} />
                  </td>
                  <td className="col-title">
                    <div className="title-cell">
                      <button className="note-link" onClick={() => onOpen(note.id)} title={`Open ${title}`}>
                        {title}
                      </button>
                      {note.favorite && <span className="row-star" aria-label="Favorite"><Icon name="star" size={13} /></span>}
                    </div>
                  </td>
                  <td className="col-words">{words.toLocaleString()}</td>
                  <td className="col-createdAt" title={new Date(note.createdAt).toLocaleString()}>{formatRelativeTime(note.createdAt, now)}</td>
                  <td className="col-updatedAt" title={new Date(note.updatedAt).toLocaleString()}>{formatRelativeTime(note.updatedAt, now)}</td>
                  <td className="col-expires" title={expires === Infinity ? undefined : new Date(expires).toLocaleString()}>
                    {expires === Infinity ? 'Never' : countdown(timeLeft(note, now))}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
        {!rows.length && <p className="deleted-empty">{notes.length ? 'No notes match these filters' : 'No notes yet'}</p>}
      </div>
    </div>
  )
}
