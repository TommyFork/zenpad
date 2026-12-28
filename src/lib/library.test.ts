import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it } from 'vitest'
import { db } from './db'
import {
  createBoard,
  createNote,
  deleteBoard,
  deleteNotes,
  exportLibrary,
  importLibrary,
  recoverItem,
  recoverItems,
  saveDocumentBody,
  setBoardPreview,
  setNotesFavorite,
} from './library'

beforeEach(async () => {
  await Promise.all([db.notes.clear(), db.boards.clear(), db.deleted.clear()])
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

describe('whiteboards', () => {
  it('saves drawings and reports edits made elsewhere', async () => {
    const board = await createBoard('Plan')
    expect(await saveDocumentBody('board', board.id, '', 'one')).toBeNull()
    expect(await saveDocumentBody('board', board.id, '', 'two')).toEqual({ storedBody: 'one' })
  })

  it('updates the preview without counting it as an edit', async () => {
    const board = await createBoard('Plan')
    await setBoardPreview(board.id, 'data:image/webp;base64,AA')
    expect(await db.boards.get(board.id)).toEqual({ ...board, preview: 'data:image/webp;base64,AA' })
  })

  it('comes back from Recently Deleted and from a backup', async () => {
    const board = await createBoard('Plan', 'drawing')
    const backup = JSON.stringify(await exportLibrary())
    const deleted = await deleteBoard(board.id)
    expect(await db.boards.count()).toBe(0)
    expect(await recoverItem(deleted!.key)).toBe(board.id)
    await db.boards.clear()
    expect((await importLibrary(backup)).boards).toBe(1)
    expect(await db.boards.get(board.id)).toEqual(board)
  })
})
