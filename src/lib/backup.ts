import { validDays } from './expiration'
import { isPreviewImage } from './boards'
import type { Board, Note, Snippet } from './db'
import { isValidSnippetName } from './snippets'

export const BACKUP_FORMAT = 'zenpad-backup'
export const BACKUP_VERSION = 1

export interface Backup {
  format: typeof BACKUP_FORMAT
  version: typeof BACKUP_VERSION
  exportedAt: number
  notes: Note[]
  snippets: Snippet[]
  boards: Board[]
}

export class BackupError extends Error {}

export function createBackup(notes: Note[], snippets: Snippet[], now = Date.now(), boards: Board[] = []): Backup {
  return { format: BACKUP_FORMAT, version: BACKUP_VERSION, exportedAt: now, notes, snippets, boards }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function hasDocumentFields(value: Record<string, unknown>): boolean {
  return (
    typeof value.id === 'string' &&
    typeof value.body === 'string' &&
    typeof value.createdAt === 'number' &&
    typeof value.updatedAt === 'number'
  )
}

function toNote(value: unknown, index: number): Note {
  if (!isRecord(value) || !hasDocumentFields(value)) {
    throw new BackupError(`Note #${index + 1} is malformed.`)
  }
  const { id, body, createdAt, updatedAt } = value as unknown as Note
  const note: Note = { id, body, createdAt, updatedAt }
  if (value.favorite === true) note.favorite = true
  if (validDays(value.ttlDays)) {
    note.ttlDays = value.ttlDays
    if (typeof value.ttlUpdatedAt === 'number' && Number.isFinite(value.ttlUpdatedAt)) {
      note.ttlUpdatedAt = value.ttlUpdatedAt
    }
    if (typeof value.ttlStart === 'number' && Number.isFinite(value.ttlStart)) note.ttlStart = value.ttlStart
  }
  return note
}

function toSnippet(value: unknown, index: number): Snippet {
  if (!isRecord(value) || !hasDocumentFields(value) || typeof value.name !== 'string') {
    throw new BackupError(`Snippet #${index + 1} is malformed.`)
  }
  const { id, name, body, createdAt, updatedAt } = value as unknown as Snippet
  if (!isValidSnippetName(name)) throw new BackupError(`Snippet name "@${name}" is not valid.`)
  return { id, name, body, createdAt, updatedAt }
}

function toBoard(value: unknown, index: number): Board {
  if (!isRecord(value) || !hasDocumentFields(value) || typeof value.title !== 'string') {
    throw new BackupError(`Whiteboard #${index + 1} is malformed.`)
  }
  const { id, title, body, createdAt, updatedAt } = value as unknown as Board
  const board: Board = { id, title, body, createdAt, updatedAt }
  if (value.favorite === true) board.favorite = true
  if (isPreviewImage(value.preview)) board.preview = value.preview
  return board
}

export function parseBackup(json: string): Backup {
  let parsed: unknown
  try {
    parsed = JSON.parse(json)
  } catch {
    throw new BackupError('This file is not valid JSON.')
  }
  if (!isRecord(parsed) || parsed.format !== BACKUP_FORMAT) {
    throw new BackupError('This file is not a Zenpad backup.')
  }
  if (parsed.version !== BACKUP_VERSION) {
    throw new BackupError(`Unsupported backup version: ${String(parsed.version)}.`)
  }
  if (!Array.isArray(parsed.notes) || !Array.isArray(parsed.snippets)) {
    throw new BackupError('This backup is missing its notes or snippets.')
  }
  // Backups made before whiteboards existed don't have any.
  const boards = parsed.boards ?? []
  if (!Array.isArray(boards)) throw new BackupError('This backup has malformed whiteboards.')
  return createBackup(
    parsed.notes.map(toNote),
    parsed.snippets.map(toSnippet),
    typeof parsed.exportedAt === 'number' ? parsed.exportedAt : Date.now(),
    boards.map(toBoard),
  )
}

export interface MergePlan {
  notes: Note[]
  snippets: Snippet[]
  boards: Board[]
  replacedSnippetIds: string[]
}

// Older backups can have a lifespan but no timestamp. A timer restart isn't a change of preference.
function lifespanVersion(note: Note): number {
  return note.ttlDays === undefined ? -Infinity : note.ttlUpdatedAt ?? note.createdAt
}

// Newer edits win. Notes and whiteboards match by id, snippets match by name since names are unique.
export function planMerge(current: { notes: Note[]; snippets: Snippet[]; boards?: Board[] }, incoming: Backup): MergePlan {
  const notesById = new Map(current.notes.map((note) => [note.id, note]))
  const notes: Note[] = []
  for (const note of incoming.notes) {
    const existing = notesById.get(note.id)
    if (!existing) {
      notes.push(note)
      continue
    }
    const newerText = note.updatedAt > existing.updatedAt
    const newerLifespan = lifespanVersion(note) > lifespanVersion(existing)
    if (!newerText && !newerLifespan) continue

    const content = newerText ? note : existing
    const lifespan = newerLifespan ? note : existing
    notes.push({
      ...content,
      ttlDays: lifespan.ttlDays,
      ttlUpdatedAt: lifespan.ttlUpdatedAt,
      ttlStart: lifespan.ttlStart,
    })
  }

  const snippetsByName = new Map(current.snippets.map((snippet) => [snippet.name, snippet]))
  const snippets: Snippet[] = []
  const replacedSnippetIds: string[] = []
  for (const snippet of incoming.snippets) {
    const existing = snippetsByName.get(snippet.name)
    if (existing && snippet.updatedAt <= existing.updatedAt) continue
    if (existing && existing.id !== snippet.id) replacedSnippetIds.push(existing.id)
    snippets.push(snippet)
  }

  const boardsById = new Map((current.boards ?? []).map((board) => [board.id, board]))
  const boards = incoming.boards.filter((board) => board.updatedAt > (boardsById.get(board.id)?.updatedAt ?? -Infinity))

  return { notes, snippets, boards, replacedSnippetIds }
}
