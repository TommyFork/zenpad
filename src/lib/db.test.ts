import 'fake-indexeddb/auto'
import Dexie from 'dexie'
import { expect, it } from 'vitest'
import { db } from './db'

it('keeps notes and snippets from before whiteboards', async () => {
  const older = new Dexie('zenpad')
  older.version(2).stores({ notes: 'id, updatedAt', snippets: 'id, &name, updatedAt', meta: 'key', deleted: 'key, deletedAt' })
  const note = { id: 'n', body: 'hello', createdAt: 1, updatedAt: 1 }
  const snippet = { id: 's', name: 'tone', body: 'calm', createdAt: 1, updatedAt: 1 }
  await older.table('notes').add(note)
  await older.table('snippets').add(snippet)
  older.close()

  expect(await db.notes.toArray()).toEqual([note])
  expect(await db.snippets.toArray()).toEqual([snippet])
  expect(await db.boards.count()).toBe(0)
})
