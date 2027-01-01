import { useEffect, useRef, useState } from 'react'
import type { DeletedItem, Note } from '../lib/db'
import { countdown, DAY, presets, expiresAt, timeLeft, TRASH_DURATION } from '../lib/expiration'
import { recoverItem, setLifespan } from '../lib/library'
import { noteTitle } from '../lib/notes'
import { Icon } from './Icon'

interface Props {
  days: number
  onChange: (days: number) => void
}

function Choices({ days, onChange }: Props) {
  const [custom, setCustom] = useState(!presets.has(days))
  const [value, setValue] = useState(String(days || 30))
  return (
    <>
      <div className="duration-grid">
        {[...presets].map(([value, name]) => (
          <button key={value} aria-pressed={value === days} onClick={() => {
            setCustom(false)
            onChange(value)
          }}>{name}</button>
        ))}
      </div>
      {custom ? (
        <form className="custom-days" onSubmit={(event) => {
          event.preventDefault()
          onChange(Number(value))
        }}>
          <input aria-label="Custom days" autoFocus type="number" required min="1" max="36500"
            value={value} onChange={(event) => setValue(event.target.value)} />
          days
          <button className="soft-button">Apply</button>
        </form>
      ) : (
        <button className="duration-custom" onClick={() => setCustom(true)}>Custom duration <Icon name="chevron" size={14} /></button>
      )}
    </>
  )
}

export function Lifespan({ days, now, note, onChange }: Props & { note: Note; now: number }) {
  const [open, setOpen] = useState(false)
  const container = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const left = timeLeft(note, now)
  function close() {
    setOpen(false)
    trigger.current?.focus()
  }
  useEffect(() => {
    if (!open) return
    function outside(event: PointerEvent) {
      if (!container.current?.contains(event.target as Node)) setOpen(false)
    }
    document.addEventListener('pointerdown', outside)
    return () => document.removeEventListener('pointerdown', outside)
  }, [open])

  return (
    <div ref={container} onKeyDown={(event) => {
      if (open && event.key === 'Escape') {
        event.stopPropagation()
        close()
      }
    }} onBlur={(event) => {
      if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) setOpen(false)
    }}>
      <button ref={trigger} className="lifespan" data-soon={days > 0 && left <= DAY}
        aria-expanded={open} aria-label="Note lifespan" onClick={() => setOpen(!open)}
        title={days ? 'Expires ' + new Date(expiresAt(note)).toLocaleString() : 'Keep forever'}>
        <Icon name="clock" size={14} />
        {days ? countdown(left) + ' left' : 'Keep forever'}
      </button>
      {open && (
        <div className="duration-popup" role="group" aria-label="Change lifespan">
          <strong>Note lifespan</strong>
          <p className="settings-note">{days ? 'Expires ' + new Date(expiresAt(note)).toLocaleString(undefined, {
            month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit',
          }) + ' unless edited' : 'This note won’t expire.'}</p>
          <Choices days={days} onChange={(value) => {
            onChange(value)
            close()
          }} />
        </div>
      )}
    </div>
  )
}

export function ExpirationSettings({ days, now, onChange, notes }: Props & { notes: Note[]; now: number }) {
  const [mode, setMode] = useState('keep')
  const [error, setError] = useState(false)
  const legacy = notes.filter((note) => note.ttlDays === undefined)
  const due = mode === 'edited' && days ? legacy.filter((note) => note.updatedAt + days * DAY <= now) : []

  return (
    <>
      <strong>Default for new notes</strong>
      <p className="settings-note">Edits restart the countdown. Use the clock on a note to change its lifespan.</p>
      <Choices days={days} onChange={(value) => {
        setMode('keep')
        onChange(value)
      }} />
      {legacy.length > 0 && (
        <div className="settings-section legacy-notes">
          <h3>Existing notes ({legacy.length})</h3>
          {['keep', 'today', 'edited'].slice(0, days ? 3 : 1).map((option) => (
            <button key={option} className="settings-link" aria-pressed={mode === option} onClick={() => setMode(option)}>
              {option === 'keep' ? 'Keep forever' : option === 'today' ? 'Start today' : 'From last edit'}
              {mode === option && <Icon name="check" size={16} />}
            </button>
          ))}
          {due.length > 0 && (
            <details open>
              <summary>{due.length} will move to Recently Deleted immediately</summary>
              <ul>{due.map((note) => <li key={note.id}>{noteTitle(note.body)}</li>)}</ul>
            </details>
          )}
          <button className="soft-button" onClick={() => void setLifespan(
            legacy.map((note) => note.id), mode === 'keep' ? 0 : days, mode === 'edited' ? 'edited' : 'today',
          ).catch(() => setError(true))}>Apply to existing notes</button>
          {error && <p role="alert">Couldn’t update notes. Please try again.</p>}
        </div>
      )}
    </>
  )
}

export function RecentlyDeleted({ trash, now }: { trash: DeletedItem[]; now: number }) {
  const [error, setError] = useState('')
  return (
    <div className="recently-deleted">
      <p className="settings-note">Deleted notes, whiteboards, snippets and expired notes stay here for 30 days. Restoring a note restarts its countdown.</p>
      {!trash.length && <p className="deleted-empty">Nothing recently deleted</p>}
      {error && <p role="alert">{error}</p>}
      {trash.map((entry) => (
        <div className="deleted-row" key={entry.key}>
          <Icon name={entry.kind === 'note' ? 'note' : entry.kind === 'board' ? 'board' : 'at'} size={16} />
          <div>
            <div className="deleted-title">{entry.kind === 'note' ? noteTitle(entry.item.body) : entry.kind === 'board' ? entry.item.title : '@' + entry.item.name}</div>
            <div className="settings-note">
              {entry.kind === 'note' && entry.expired ? 'Expired' : 'Deleted'} · {countdown(TRASH_DURATION - Math.max(0, now - entry.deletedAt))} left
            </div>
          </div>
          <button className="soft-button" onClick={() => {
            setError('')
            void recoverItem(entry.key).catch((reason: unknown) => setError(reason instanceof Error ? reason.message : 'Couldn’t restore item.'))
          }}>Restore</button>
        </div>
      ))}
    </div>
  )
}
