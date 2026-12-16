import { expiresAt, TRASH_DURATION, validDays } from './expiration'
import { db, type Note, type Snippet, type DeletedItem } from './db'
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

export function readDocumentBody(kind: 'note' | 'snippet', id: string): Promise<string | undefined> {
  const table = kind === 'note' ? db.notes : db.snippets
  return table.get(id).then((record) => record?.body)
}

export function saveDocumentBody(
  kind: 'note' | 'snippet', id: string, base: string, body: string,
): Promise<BodySaveConflict | null> {
  const table = kind === 'note' ? db.notes : db.snippets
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
  return db.transaction('rw', db.notes, db.snippets, db.deleted, async () => {
    const entry = await db.deleted.get(key)
    const now = Date.now()
    if (!entry || entry.deletedAt + TRASH_DURATION <= now) throw new Error('This item is no longer available.')
    const table = entry.kind === 'note' ? db.notes : db.snippets
    const id = await table.get(entry.item.id) ? crypto.randomUUID() : entry.item.id
    if (entry.kind === 'note') {
      const note = entry.item
      await db.notes.add({ ...note, id, ttlStart: now })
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
  const [notes, snippets] = await Promise.all([db.notes.toArray(), db.snippets.toArray()])
  return createBackup(notes, snippets)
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
