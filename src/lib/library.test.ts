import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it } from 'vitest'
import { db } from './db'
import { createNote, deleteNotes, recoverItems, setNotesFavorite } from './library'

beforeEach(async () => {
  await Promise.all([db.notes.clear(), db.deleted.clear()])
})

describe('bulk note actions', () => {
  it('favorites several notes at once', async () => {
    const [a, b, c] = await Promise.all([createNote('a'), createNote('b'), createNote('c')])
    await setNotesFavorite([a.id, b.id], true)
    expect((await db.notes.bulkGet([a.id, b.id, c.id])).map((note) => note?.favorite)).toEqual([true, true, undefined])
  })

  it('archives each deleted note separately and skips ids that are gone', async () => {
    const [a, b] = await Promise.all([createNote('a'), createNote('b')])
    const deleted = await deleteNotes([a.id, b.id, 'missing'])
    expect(deleted.map((note) => note.id).sort()).toEqual([a.id, b.id].sort())
    expect(await db.notes.count()).toBe(0)
    expect(await db.deleted.count()).toBe(2)
  })

  it('restores what it can and counts what was already gone', async () => {
    const note = await createNote('keep me')
    const [entry] = await deleteNotes([note.id])
    const result = await recoverItems([entry.key, 'no-such-key'])
    expect(result).toEqual({ ids: [note.id], failed: 1 })
    expect((await db.notes.get(note.id))?.body).toBe('keep me')
    expect(await db.deleted.count()).toBe(0)
  })
})
