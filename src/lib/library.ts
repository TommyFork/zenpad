import type { Table } from 'dexie'
import { expiresAt, TRASH_DURATION, validDays } from './expiration'
import { db, type Board, type Note, type Snippet, type DeletedItem } from './db'
import { UNTITLED_BOARD } from './boards'
import { createBackup, parseBackup, planMerge, type Backup } from './backup'
import { buildSampleLibrary, SAMPLE_DATA_ON_FIRST_LAUNCH } from './sampleData'
import { renameSnippetReferences } from './snippets'
import { WELCOME_NOTE, WELCOME_SNIPPETS } from './welcome'

export async function createNote(body = '', ttlDays = 30): Promise<Note> {
  const now = Date.now()
  const note: Note = { id: crypto.randomUUID(), body, createdAt: now, updatedAt: now, ttlDays, ttlUpdatedAt: now }
  await db.notes.add(note)
  return note
}

export interface BodySaveConflict {
  storedBody: string | undefined
}

type BodyKind = 'note' | 'snippet' | 'board'

// Saving and conflict checks only touch the fields every kind of document has.
function bodyTable(kind: BodyKind): Table<{ body: string; updatedAt: number }, string> {
  return kind === 'note' ? db.notes : kind === 'snippet' ? db.snippets : db.boards
}

export async function readDocumentBody(kind: BodyKind, id: string): Promise<string | undefined> {
  return (await bodyTable(kind).get(id))?.body
}

export function saveDocumentBody(
  kind: BodyKind, id: string, base: string, body: string,
): Promise<BodySaveConflict | null> {
  const table = bodyTable(kind)
  return db.transaction('rw', table, async () => {
    const stored = await table.get(id)
    if (!stored) return { storedBody: undefined }
    if (stored.body === body) return null
    if (stored.body !== base) return { storedBody: stored.body }
    await table.update(id, { body, updatedAt: Date.now() })
    return null
  })
}

// Favoriting leaves updatedAt alone so the note keeps its place in the list.
export async function setNoteFavorite(id: string, favorite: boolean): Promise<void> {
  await db.notes.update(id, { favorite })
}

export async function createSnippet(name: string, body = ''): Promise<Snippet> {
  const now = Date.now()
  const snippet: Snippet = { id: crypto.randomUUID(), name, body, createdAt: now, updatedAt: now }
  await db.snippets.add(snippet)
  return snippet
}

// Whiteboards have no lifespan: they stay until they're deleted.
export async function createBoard(title = UNTITLED_BOARD, body = ''): Promise<Board> {
  const now = Date.now()
  const board: Board = { id: crypto.randomUUID(), title, body, createdAt: now, updatedAt: now }
  await db.boards.add(board)
  return board
}

export async function renameBoard(id: string, title: string): Promise<void> {
  await db.boards.update(id, { title, updatedAt: Date.now() })
}

export async function setBoardFavorite(id: string, favorite: boolean): Promise<void> {
  await db.boards.update(id, { favorite })
}

// Leaves updatedAt alone, since the drawing itself hasn't changed.
export async function setBoardPreview(id: string, preview: string | undefined): Promise<void> {
  await db.transaction('rw', db.boards, async () => {
    const board = await db.boards.get(id)
    if (board && board.preview !== preview) await db.boards.update(id, { preview })
  })
}

export function deleteBoard(id: string) {
  return db.transaction('rw', db.boards, db.deleted, async () => {
    const item = await db.boards.get(id)
    if (!item) return
    const key = crypto.randomUUID()
    await db.deleted.add({ key, deletedAt: Date.now(), kind: 'board', item })
    await db.boards.delete(id)
    return { key, ...item }
  })
}

export async function isSnippetNameTaken(name: string, exceptId?: string): Promise<boolean> {
  const existing = await db.snippets.where('name').equals(name).first()
  return existing !== undefined && existing.id !== exceptId
}

export async function uniqueSnippetName(base: string): Promise<string> {
  let candidate = base
  for (let suffix = 2; await isSnippetNameTaken(candidate); suffix++) {
    candidate = `${base}-${suffix}`
  }
  return candidate
}

// Renaming rewrites every @reference so notes keep pointing at the same snippet.
export async function renameSnippet(id: string, from: string, to: string): Promise<void> {
  await db.transaction('rw', db.notes, db.snippets, async () => {
    await db.snippets.update(id, { name: to, updatedAt: Date.now() })
    await db.notes.toCollection().modify((note) => {
      note.body = renameSnippetReferences(note.body, from, to)
    })
    await db.snippets.toCollection().modify((snippet) => {
      snippet.body = renameSnippetReferences(snippet.body, from, to)
    })
  })
}

async function archiveNote(item: Note, expired: boolean, deletedAt: number) {
  const key = crypto.randomUUID()
  await db.deleted.add({ key, deletedAt, kind: 'note', item, expired })
  await db.notes.delete(item.id)
  return { key, ...item }
}

export function deleteNote(id: string) {
  return db.transaction('rw', db.notes, db.deleted, async () => {
    const note = await db.notes.get(id)
    if (note) return archiveNote(note, false, Date.now())
  })
}

// Bulk delete archives each note separately, so each can be restored on its own from Recently Deleted.
export function deleteNotes(ids: string[]) {
  return db.transaction('rw', db.notes, db.deleted, async () => {
    const now = Date.now()
    const notes = (await db.notes.bulkGet(ids)).filter((note) => note !== undefined)
    const archived = []
    for (const note of notes) archived.push(await archiveNote(note, false, now))
    return archived
  })
}

export async function setNotesFavorite(ids: string[], favorite: boolean): Promise<void> {
  await db.notes.where('id').anyOf(ids).modify({ favorite })
}

export function deleteSnippet(id: string) {
  return db.transaction('rw', db.snippets, db.deleted, async () => {
    const item = await db.snippets.get(id)
    if (!item) return
    const key = crypto.randomUUID()
    await db.deleted.add({ key, deletedAt: Date.now(), kind: 'snippet', item })
    await db.snippets.delete(id)
    return { key, ...item }
  })
}

// Undo and Recently Deleted both restore the same snapshot, without replacing newer work.
export function recoverItem(key: DeletedItem['key']) {
  return db.transaction('rw', db.notes, db.snippets, db.boards, db.deleted, async () => {
    const entry = await db.deleted.get(key)
    const now = Date.now()
    if (!entry || entry.deletedAt + TRASH_DURATION <= now) throw new Error('This item is no longer available.')
    const id = await bodyTable(entry.kind).get(entry.item.id) ? crypto.randomUUID() : entry.item.id
    if (entry.kind === 'note') {
      const note = entry.item
      await db.notes.add({ ...note, id, ttlStart: now })
    } else if (entry.kind === 'board') {
      await db.boards.add({ ...entry.item, id })
    } else {
      const snippet = entry.item
      if (await isSnippetNameTaken(snippet.name)) throw new Error(`Rename the existing @${snippet.name} before restoring this snippet.`)
      await db.snippets.add({ ...snippet, id })
    }
    await db.deleted.delete(key)
    return id
  })
}

// Restores what it can and reports how many items were already gone.
export async function recoverItems(keys: DeletedItem['key'][]): Promise<{ ids: string[]; failed: number }> {
  const ids: string[] = []
  let failed = 0
  for (const key of keys) {
    try {
      ids.push(await recoverItem(key))
    } catch {
      failed++
    }
  }
  return { ids, failed }
}

export async function exportLibrary(): Promise<Backup> {
  const [notes, snippets, boards] = await Promise.all([db.notes.toArray(), db.snippets.toArray(), db.boards.toArray()])
  return createBackup(notes, snippets, Date.now(), boards)
}

export interface ImportResult {
  notes: number
  snippets: number
  boards: number
}

export async function importLibrary(json: string): Promise<ImportResult> {
  const incoming = parseBackup(json)
  return db.transaction('rw', db.notes, db.snippets, db.boards, async () => {
    const [notes, snippets, boards] = await Promise.all([db.notes.toArray(), db.snippets.toArray(), db.boards.toArray()])
    const plan = planMerge({ notes, snippets, boards }, incoming)
    await db.snippets.bulkDelete(plan.replacedSnippetIds)
    // Give imported notes a full lifespan, even when restoring an old backup.
    await db.notes.bulkPut(plan.notes.map((note) => note.ttlDays ? { ...note, ttlStart: Date.now() } : note))
    await db.snippets.bulkPut(plan.snippets)
    await db.boards.bulkPut(plan.boards)
    return { notes: plan.notes.length, snippets: plan.snippets.length, boards: plan.boards.length }
  })
}

const SEEDED_KEY = 'seeded'

// Seeds a welcome note on the very first launch only, so clearing the library stays cleared.
export async function seedOnFirstLaunch(): Promise<void> {
  await db.transaction('rw', db.notes, db.snippets, db.boards, db.meta, async () => {
    if (await db.meta.get(SEEDED_KEY)) return
    await db.meta.put({ key: SEEDED_KEY, value: new Date().toISOString() })
    for (const snippet of WELCOME_SNIPPETS) await createSnippet(snippet.name, snippet.body)
    await createNote(WELCOME_NOTE)
    if (SAMPLE_DATA_ON_FIRST_LAUNCH) await addSampleData()
  })
}

// Adds a spread of notes and snippets for testing. Snippets whose names are already taken are left alone.
export async function addSampleData(): Promise<ImportResult> {
  const sample = buildSampleLibrary(Date.now())
  return db.transaction('rw', db.notes, db.snippets, db.boards, async () => {
    const taken = new Set((await db.snippets.toArray()).map((snippet) => snippet.name))
    const snippets = sample.snippets.filter((snippet) => !taken.has(snippet.name))
    await db.snippets.bulkAdd(snippets)
    await db.notes.bulkAdd(sample.notes)
    await db.boards.bulkAdd(sample.boards)
    return { notes: sample.notes.length, snippets: snippets.length, boards: sample.boards.length }
  })
}

export async function requestPersistentStorage(): Promise<boolean> {
  if (!navigator.storage?.persist) return false
  if (await navigator.storage.persisted()) return true
  return navigator.storage.persist()
}

export async function setLifespan(ids: string[], days: number, mode: 'single' | 'today' | 'edited') {
  if (!validDays(days)) throw new Error('Invalid lifespan')
  const now = Date.now()
  await db.notes.where('id').anyOf(ids).modify((note) => {
    if (mode !== 'single' && note.ttlDays !== undefined) return false
    note.ttlDays = days
    note.ttlUpdatedAt = now
    note.ttlStart = mode === 'edited' ? note.updatedAt : now
  })
}

// Recheck inside the write transaction in case another tab edited or restored a note.
export async function cleanExpiredNotes() {
  await db.transaction('rw', db.notes, db.deleted, async () => {
    const now = Date.now()
    await db.deleted.where('deletedAt').belowOrEqual(now - TRASH_DURATION).delete()
    const due = await db.notes.filter((note) => expiresAt(note) <= now).toArray()
    for (const note of due) await archiveNote(note, true, now)
  })
}
