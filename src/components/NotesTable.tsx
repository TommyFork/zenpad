import { useEffect, useMemo, useRef, useState } from 'react'
import type { Note } from '../lib/db'
import { countdown, presets, timeLeft } from '../lib/expiration'
import { setLifespan, setNotesFavorite } from '../lib/library'
import { filterRows, noteRows, pruneSelection, selectionState, sortRows, toggleAll, toggleRange, type NoteSortKey, type SortDirection } from '../lib/noteTable'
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
  { key: 'updatedAt', label: 'Edited', first: 'desc' },
  { key: 'expires', label: 'Expires', first: 'asc' },
]

function plural(count: number, word: string) {
  return `${count} ${count === 1 ? word : word + 's'}`
}

export function NotesTable({ notes, now, onOpen, onDelete }: NotesTableProps) {
  const [query, setQuery] = useState('')
  const [sort, setSort] = useState<{ key: NoteSortKey; direction: SortDirection }>({ key: 'updatedAt', direction: 'desc' })
  const [selected, setSelected] = useState<Set<string>>(() => new Set())
  const [anchor, setAnchor] = useState<string | null>(null)
  const [confirming, setConfirming] = useState(false)
  const [error, setError] = useState('')
  const headerBox = useRef<HTMLInputElement>(null)

  const rows = useMemo(() => sortRows(filterRows(noteRows(notes), query), sort.key, sort.direction), [notes, query, sort])
  const visibleIds = rows.map((row) => row.note.id)
  const state = selectionState(visibleIds, selected)
  // Act on every selected note, including ones the search currently hides.
  const chosen = notes.filter((note) => selected.has(note.id))
  const allFavorite = chosen.length > 0 && chosen.every((note) => note.favorite)

  // Notes deleted elsewhere (another tab, expiry) drop out of the selection.
  if (chosen.length !== selected.size) setSelected(pruneSelection(selected, notes))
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
        <input type="search" placeholder={`Search ${plural(notes.length, 'note')}`} aria-label="Search notes"
          value={query} onChange={(event) => setQuery(event.target.value)} />
      </label>

      <div className="bulk-bar" role="toolbar" aria-label="Selected notes" data-active={chosen.length > 0}>
        {confirming ? (
          <>
            <span className="bulk-count">Move {plural(chosen.length, 'note')} to Recently Deleted?</span>
            <button className="soft-button" onClick={() => setConfirming(false)}>Cancel</button>
            <button className="danger-button" autoFocus onClick={() => {
              setConfirming(false)
              setAnchor(null)
              run(onDelete(chosen.map((note) => note.id)), 'Couldn’t delete notes. Please try again.')
            }}>Delete</button>
          </>
        ) : chosen.length ? (
          <>
            <span className="bulk-count">{chosen.length} selected</span>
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
          <span className="bulk-hint">Select notes to favorite, change lifespan, or delete. Shift-click selects a range.</span>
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
                <tr key={note.id} aria-selected={isSelected} onClick={(event) => {
                  if ((event.target as HTMLElement).closest('button, input')) return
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
                  <td className="col-updatedAt" title={new Date(note.updatedAt).toLocaleString()}>{formatRelativeTime(note.updatedAt, now)}</td>
                  <td className="col-expires" title={expires === Infinity ? undefined : new Date(expires).toLocaleString()}>
                    {expires === Infinity ? 'Never' : countdown(timeLeft(note, now))}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
        {!rows.length && <p className="deleted-empty">{notes.length ? 'No notes match your search' : 'No notes yet'}</p>}
      </div>
    </div>
  )
}
