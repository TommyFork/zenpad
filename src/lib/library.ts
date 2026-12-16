import { cleanupAt, validDays } from './expiration'
import { db, type Note, type Snippet } from './db'
import { createBackup, parseBackup, planMerge, type Backup } from './backup'
import { buildSampleLibrary, SAMPLE_DATA_ON_FIRST_LAUNCH } from './sampleData'
import { renameSnippetReferences } from './snippets'
import { WELCOME_NOTE, WELCOME_SNIPPETS } from './welcome'

export async function createNote(body = '', ttlDays = 30): Promise<Note> {
  const now = Date.now()
  const note: Note = { id: crypto.randomUUID(), body, createdAt: now, updatedAt: now, ttlDays }
  await db.notes.add(note)
  return note
}

export interface BodySaveConflict {
  storedBody: string | undefined
}

export function readDocumentBody(kind: 'note' | 'snippet', id: string): Promise<string | undefined> {
  const table = kind === 'note' ? db.notes : db.snippets
  return table.get(id).then((record) => record && 'trashedAt' in record && record.trashedAt !== undefined ? undefined : record?.body)
}

export function saveDocumentBody(
  kind: 'note' | 'snippet', id: string, base: string, body: string,
): Promise<BodySaveConflict | null> {
  const table = kind === 'note' ? db.notes : db.snippets
  return db.transaction('rw', table, async () => {
    const stored = await table.get(id)
    if (!stored || ('trashedAt' in stored && stored.trashedAt !== undefined)) return { storedBody: undefined }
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

export async function deleteNote(id: string): Promise<Note | undefined> {
  const note = await db.notes.get(id)
  await db.notes.delete(id)
  return note
}

export async function deleteSnippet(id: string): Promise<Snippet | undefined> {
  const snippet = await db.snippets.get(id)
  await db.snippets.delete(id)
  return snippet
}

export async function restoreNote(note: Note): Promise<void> {
  await db.notes.put(note)
}

export async function restoreSnippet(snippet: Snippet): Promise<void> {
  await db.snippets.put(snippet)
}

export async function exportLibrary(): Promise<Backup> {
  const [notes, snippets] = await Promise.all([db.notes.toArray(), db.snippets.toArray()])
  return createBackup(notes.filter((note) => note.trashedAt === undefined), snippets)
}

export interface ImportResult {
  notes: number
  snippets: number
}

export async function importLibrary(json: string): Promise<ImportResult> {
  const incoming = parseBackup(json)
  return db.transaction('rw', db.notes, db.snippets, async () => {
    const [notes, snippets] = await Promise.all([db.notes.toArray(), db.snippets.toArray()])
    const plan = planMerge({ notes, snippets }, incoming)
    await db.snippets.bulkDelete(plan.replacedSnippetIds)
    // Give imported notes a full lifespan, even when restoring an old backup.
    await db.notes.bulkPut(plan.notes.map((note) => note.ttlDays ? { ...note, ttlStart: Date.now() } : note))
    await db.snippets.bulkPut(plan.snippets)
    return { notes: plan.notes.length, snippets: plan.snippets.length }
  })
}

const SEEDED_KEY = 'seeded'

// Seeds a welcome note on the very first launch only, so clearing the library stays cleared.
export async function seedOnFirstLaunch(): Promise<void> {
  await db.transaction('rw', db.notes, db.snippets, db.meta, async () => {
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
  return db.transaction('rw', db.notes, db.snippets, async () => {
    const taken = new Set((await db.snippets.toArray()).map((snippet) => snippet.name))
    const snippets = sample.snippets.filter((snippet) => !taken.has(snippet.name))
    await db.snippets.bulkAdd(snippets)
    await db.notes.bulkAdd(sample.notes)
    return { notes: sample.notes.length, snippets: snippets.length }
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
    if (note.trashedAt !== undefined || (mode !== 'single' && note.ttlDays !== undefined)) return false
    note.ttlDays = days
    note.ttlStart = mode === 'edited' ? note.updatedAt : now
  })
}

// Recheck inside the write transaction in case another tab edited or restored a note.
export async function cleanExpiredNotes() {
  await db.transaction('rw', db.notes, async () => {
    const now = Date.now()
    const due = await db.notes.filter((note) => cleanupAt(note) <= now).toArray()
    for (const note of due) {
      if (note.trashedAt === undefined) await db.notes.update(note.id, { trashedAt: now })
      else await db.notes.delete(note.id)
    }
  })
}

export async function recoverNote(id: string) {
  await db.transaction('rw', db.notes, async () => {
    const note = await db.notes.get(id)
    const now = Date.now()
    if (note?.trashedAt === undefined || cleanupAt(note) <= now) throw new Error('Note unavailable')
    await db.notes.update(id, { trashedAt: undefined, ttlStart: now })
  })
}
