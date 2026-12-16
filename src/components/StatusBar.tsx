import type { Note } from '../lib/db'
import { setLifespan } from '../lib/library'
import { Lifespan } from './Lifespan'
import type { SaveStatus } from '../app/useAutosave'
import { countWords, estimateTokens } from '../lib/notes'
import { progressLabel, progressPercent, taskProgress } from '../lib/tasks'
import { ProgressRing } from './ProgressRing'

const SAVE_LABELS: Record<SaveStatus, string> = {
  saved: 'Saved',
  saving: 'Saving',
  failed: 'Not saved',
  conflict: 'Autosave paused',
}

interface StatusBarProps {
  note?: Note
  now: number
  onError: () => void
  text: string
  expandedText: string
  saveStatus: SaveStatus
}

function formatCount(count: number): string {
  return count >= 1000 ? `${(count / 1000).toFixed(1).replace(/\.0$/, '')}k` : String(count)
}

export function StatusBar({ note, now, onError, text, expandedText, saveStatus }: StatusBarProps) {
  const words = countWords(text)
  const tokens = estimateTokens(expandedText)
  const tasks = taskProgress(text)
  return (
    <footer className="statusbar" aria-live="polite">
      {note && <Lifespan key={note.id} note={note} now={now} days={note.ttlDays ?? 0}
        onChange={(days) => void setLifespan([note.id], days, 'single').catch(onError)} />}
      {tasks && (
        <>
          <span className="task-progress" title={progressLabel(tasks)}>
            <ProgressRing progress={tasks} size={12} />
            {progressPercent(tasks)}% done
          </span>
          <span className="dot" aria-hidden="true" />
        </>
      )}
      <span>
        {formatCount(words)} {words === 1 ? 'word' : 'words'}
      </span>
      <span className="dot" aria-hidden="true" />
      <span title="Estimated tokens once snippets are filled in">~{formatCount(tokens)} tokens</span>
      <span className="dot" aria-hidden="true" />
      <span className={`save-status is-${saveStatus}`}>{SAVE_LABELS[saveStatus]}</span>
    </footer>
  )
}
