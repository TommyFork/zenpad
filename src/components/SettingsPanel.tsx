import { useState } from 'react'
import type { DeletedItem, Note } from '../lib/db'
import { duration } from '../lib/expiration'
import { ExpirationSettings, RecentlyDeleted } from './Lifespan'
import type { Accent, EditorFont, NoteGrouping, Settings, Theme } from '../lib/settings'
import { useEscape } from '../app/useEscape'
import { Icon } from './Icon'
import { NotesTable } from './NotesTable'

interface Choice<T extends string> {
  value: T
  label: string
}

const THEMES: Choice<Theme>[] = [
  { value: 'system', label: 'System' },
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
]

const FONTS: Choice<EditorFont>[] = [
  { value: 'serif', label: 'Serif' },
  { value: 'sans', label: 'Sans' },
  { value: 'mono', label: 'Mono' },
]

const PREVIEW_HIGHLIGHTS: Choice<'tinted' | 'plain'>[] = [
  { value: 'tinted', label: 'Tinted' },
  { value: 'plain', label: 'Plain' },
]

const BOARD_COPY: Choice<'omit' | 'text'>[] = [
  { value: 'omit', label: 'Leave out' },
  { value: 'text', label: 'Copy words' },
]

const NOTE_GROUPINGS: Choice<NoteGrouping>[] = [
  { value: 'none', label: 'One list' },
  { value: 'date', label: 'By date' },
]

const ACCENTS: Choice<Accent>[] = [
  { value: 'lake', label: 'Lake' },
  { value: 'sage', label: 'Sage' },
  { value: 'clay', label: 'Clay' },
  { value: 'plum', label: 'Plum' },
  { value: 'graphite', label: 'Graphite' },
]

function Swatches({ value, onChange }: { value: Accent; onChange: (value: Accent) => void }) {
  return (
    <div className="setting-row">
      <span className="setting-label">Accent</span>
      <div className="swatches" role="radiogroup" aria-label="Accent">
        {ACCENTS.map((choice) => (
          <button
            key={choice.value}
            role="radio"
            aria-checked={choice.value === value}
            aria-label={choice.label}
            title={choice.label}
            className={`swatch swatch-${choice.value}`}
            onClick={() => onChange(choice.value)}
          />
        ))}
      </div>
    </div>
  )
}

function Segmented<T extends string>({ label, choices, value, onChange }: { label: string; choices: Choice<T>[]; value: T; onChange: (value: T) => void }) {
  return (
    <div className="setting-row">
      <span className="setting-label">{label}</span>
      <div className="segmented" role="radiogroup" aria-label={label}>
        {choices.map((choice) => (
          <button
            key={choice.value}
            role="radio"
            aria-checked={choice.value === value}
            className={`font-${choice.value}`}
            onClick={() => onChange(choice.value)}
          >
            {choice.label}
          </button>
        ))}
      </div>
    </div>
  )
}

export type SettingsPage = 'Settings' | 'All notes' | 'Note expiration' | 'Recently Deleted' | 'Your library'

interface SettingsPanelProps {
  initialPage: SettingsPage
  settings: Settings
  storagePersisted: boolean | null
  notes: Note[]
  trash: DeletedItem[]
  now: number
  snippetCount: number
  boardCount: number
  onChange: (changes: Partial<Settings>) => void
  onExport: () => void
  onImport: () => void
  onOpenNote: (id: string) => void
  onDeleteNotes: (ids: string[]) => Promise<void>
  onClose: () => void
}

export function SettingsPanel({ initialPage, settings, storagePersisted, notes, trash, now, snippetCount, boardCount, onChange, onExport, onImport, onOpenNote, onDeleteNotes, onClose }: SettingsPanelProps) {
  const [page, setPage] = useState(initialPage)
  const back = () => setPage('Settings')
  useEscape(page === 'Settings' ? onClose : back)
  const noteCount = notes.length

  return (
    <div className="overlay" onMouseDown={onClose}>
      <div className={page === 'All notes' ? 'settings settings-wide' : 'settings'} role="dialog" aria-modal="true" aria-label={page} onMouseDown={(event) => event.stopPropagation()}>
        <div className="settings-head">
          {page !== 'Settings' && <button className="icon-button" onClick={back} aria-label="Back to settings" autoFocus><Icon name="back" /></button>}
          <h2>{page}</h2>
          <button className="icon-button" onClick={onClose} aria-label="Close settings" autoFocus={page === 'Settings'}>
            <Icon name="close" />
          </button>
        </div>

        {page === 'All notes' ? (
          <NotesTable notes={notes} now={now} onOpen={onOpenNote} onDelete={onDeleteNotes} />
        ) : page === 'Note expiration' ? (
          <ExpirationSettings days={settings.noteDays} onChange={(noteDays) => onChange({ noteDays })} notes={notes} now={now} />
        ) : page === 'Recently Deleted' ? (
          <RecentlyDeleted trash={trash} now={now} />
        ) : page === 'Your library' ? (
          <div className="library-info">
            <p className="settings-note">
              {noteCount} {noteCount === 1 ? 'note' : 'notes'}, {boardCount} {boardCount === 1 ? 'whiteboard' : 'whiteboards'}, and {snippetCount} {snippetCount === 1 ? 'snippet' : 'snippets'}, stored only in this browser. Zenpad has
              no server and never sends your writing anywhere.
            </p>
            <p className="settings-note">
              {storagePersisted
                ? 'This browser has agreed to keep your library safe from automatic cleanup.'
                : 'This browser may clear site data when space runs low. Export a backup now and then to be safe.'}
            </p>
            <div className="settings-actions">
              <button className="soft-button" onClick={onExport}>
                <Icon name="download" size={16} />
                Export backup
              </button>
              <button className="soft-button" onClick={onImport}>
                <Icon name="upload" size={16} />
                Import backup
              </button>
            </div>
          </div>
        ) : (
          <>
            <Segmented label="Theme" choices={THEMES} value={settings.theme} onChange={(theme) => onChange({ theme })} />
            <Swatches value={settings.accent} onChange={(accent) => onChange({ accent })} />
            <Segmented label="Writing font" choices={FONTS} value={settings.font} onChange={(font) => onChange({ font })} />
            <Segmented
              label="Preview snippets"
              choices={PREVIEW_HIGHLIGHTS}
              value={settings.previewHighlights ? 'tinted' : 'plain'}
              onChange={(value) => onChange({ previewHighlights: value === 'tinted' })}
            />
            <Segmented
              label="Whiteboards in copies"
              choices={BOARD_COPY}
              value={settings.copyBoardText ? 'text' : 'omit'}
              onChange={(value) => onChange({ copyBoardText: value === 'text' })}
            />
            <Segmented label="Sidebar notes" choices={NOTE_GROUPINGS} value={settings.noteGrouping} onChange={(noteGrouping) => onChange({ noteGrouping })} />

            <div className="settings-links">
              <button className="settings-link" onClick={() => setPage('All notes')}>
                <Icon name="note" size={16} /> All notes <span>{noteCount}</span><Icon name="chevron" size={16} />
              </button>
              <button className="settings-link" onClick={() => setPage('Note expiration')}>
                <Icon name="clock" size={16} /> Note expiration <span>{duration(settings.noteDays)}</span><Icon name="chevron" size={16} />
              </button>
              <button className="settings-link" onClick={() => setPage('Recently Deleted')}>
                <Icon name="trash" size={16} /> Recently Deleted <span>{trash.length}</span><Icon name="chevron" size={16} />
              </button>
              <button className="settings-link" onClick={() => setPage('Your library')}>
                <Icon name="download" size={16} /> Your library <span>Backups</span><Icon name="chevron" size={16} />
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  )
}
