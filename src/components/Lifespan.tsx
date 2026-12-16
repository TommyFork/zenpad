import { useState } from 'react'
import type { Note } from '../lib/db'
import { cleanupAt, TRASH_DURATION, DAY, expiresAt, remaining, validDays } from '../lib/expiration'
import { recoverNote, setLifespan } from '../lib/library'
import { noteTitle } from '../lib/notes'
import { Icon } from './Icon'

const presets = new Map([[1, '24 hours'], [7, '7 days'], [14, '2 weeks'], [30, '30 days'], [90, '90 days'], [0, 'Keep forever']])

interface Props {
  days: number
  now: number
  onChange: (days: number) => void
}

export function Lifespan({ days, now, note, onChange }: Props & { note?: Note }) {
  const left = note && days ? Math.min(days * DAY, expiresAt(note) - now) : Infinity
  const label = note ? 'Note lifespan' : 'Default note lifespan'
  function choose(value: string) {
    if (value !== 'custom') return onChange(Number(value))
    const input = window.prompt('Lifespan in days (1–36500)', String(days || 30))
    if (input === null) return
    const custom = Number(input)
    if (validDays(custom) && custom > 0) onChange(custom)
    else window.alert('Enter a whole number from 1 to 36500.')
  }

  return (
    <label className={note ? 'lifespan' : 'setting-row'} data-soon={left <= DAY}>
      {note ? (
        <>
          <Icon name="clock" size={14} />
          {days ? 'Expires ' + remaining(left) : 'Keep forever'}
        </>
      ) : <span className="setting-label">{label}</span>}
      <select aria-label={label} value={days} onChange={(event) => choose(event.target.value)}
        title={note && days ? 'Expires ' + new Date(expiresAt(note)).toLocaleString() + ' unless edited' : label}>
        {[...presets].map(([value, name]) => <option key={value} value={value}>{name}</option>)}
        {!presets.has(days) && <option value={days}>{days} days</option>}
        <option value="custom">Custom…</option>
      </select>
    </label>
  )
}

export function ExpirationSettings({ days, now, onChange, notes, trash }: Props & { notes: Note[]; trash: Note[] }) {
  const [mode, setMode] = useState('keep')
  const [error, setError] = useState(false)
  const legacy = notes.filter((note) => note.ttlDays === undefined)
  const due = mode === 'edited' && days ? legacy.filter((note) => note.updatedAt + days * DAY <= now) : []

  async function run(action: Promise<unknown>) {
    setError(false)
    try {
      await action
    } catch {
      setError(true)
    }
  }

  return (
    <div className="settings-section">
      <h3>Note expiration</h3>
      <Lifespan days={days} now={now} onChange={(value) => {
        setMode('keep')
        onChange(value)
      }} />
      <p className="settings-note">Applies to new notes. Edits restart the timer. Use the clock on a note to change its lifespan.</p>
      {legacy.length > 0 && (
        <div className="legacy-notes">
          <label className="setting-row">
            <span className="setting-label">Existing notes ({legacy.length})</span>
            <select value={mode} onChange={(event) => setMode(event.target.value)}>
              <option value="keep">Keep forever</option>
              {days > 0 && <option value="today">Start today</option>}
              {days > 0 && <option value="edited">From last edit</option>}
            </select>
          </label>
          {due.length > 0 && (
            <details open>
              <summary>{due.length} will move to Trash immediately</summary>
              <ul>{due.map((note) => <li key={note.id}>{noteTitle(note.body)}</li>)}</ul>
            </details>
          )}
          <button className="soft-button" onClick={() => void run(setLifespan(
            legacy.map((note) => note.id), mode === 'keep' ? 0 : days, mode === 'edited' ? 'edited' : 'today',
          ))}>Apply to existing notes</button>
        </div>
      )}
      <details className="note-trash" open={trash.length > 0}>
        <summary>Trash ({trash.length})</summary>
        <p className="settings-note">Expired notes stay here for 30 days. Restoring restarts the timer.</p>
        {trash.map((note) => (
          <div className="setting-row" key={note.id}>
            <div>
              {noteTitle(note.body)}
              <div className="settings-note">Deletes {remaining(Math.min(TRASH_DURATION, cleanupAt(note) - now))}</div>
            </div>
            <button className="soft-button" onClick={() => void run(recoverNote(note.id))}>Restore</button>
          </div>
        ))}
      </details>
      {error && <p role="alert">Couldn’t update notes. Please try again.</p>}
    </div>
  )
}
