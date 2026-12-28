import Dexie, { type Table, type EntityTable } from 'dexie'

export interface Note {
  id: string
  body: string
  createdAt: number
  updatedAt: number
  favorite?: boolean
  // Missing on legacy notes. Zero explicitly keeps a note forever.
  ttlDays?: number
  ttlStart?: number
  // Imports and restores restart the timer without changing the lifespan choice.
  ttlUpdatedAt?: number
}

export interface Snippet {
  id: string
  name: string
  body: string
  createdAt: number
  updatedAt: number
}

export interface Board {
  id: string
  title: string
  // The drawing in the .excalidraw file format, or an empty string for a blank board.
  body: string
  createdAt: number
  updatedAt: number
  favorite?: boolean
  // A small image of the board as a data URL, shown where a note embeds it.
  preview?: string
}

export type DeletedItem = { key: string; deletedAt: number } & (
  | { kind: 'note'; item: Note; expired: boolean }
  | { kind: 'snippet'; item: Snippet }
  | { kind: 'board'; item: Board }
)

export interface MetaEntry {
  key: string
  value: string
}

export const db = new Dexie('zenpad') as Dexie & {
  notes: EntityTable<Note, 'id'>
  snippets: EntityTable<Snippet, 'id'>
  boards: EntityTable<Board, 'id'>
  deleted: Table<DeletedItem, string>
  meta: EntityTable<MetaEntry, 'key'>
}

db.version(1).stores({
  notes: 'id, updatedAt',
  snippets: 'id, &name, updatedAt',
  meta: 'key',
})

// Preserve expired notes from the first expiration preview, including their recovery deadlines.
db.version(2).stores({ deleted: 'key, deletedAt' }).upgrade(async (tx) => {
  const notes = tx.table<Note & { trashedAt?: number }>('notes')
  const expired = await notes.filter((note) => note.trashedAt !== undefined).toArray()
  for (const { trashedAt, ...item } of expired) {
    await tx.table('deleted').add({ key: crypto.randomUUID(), deletedAt: trashedAt, kind: 'note', item, expired: true })
    await notes.delete(item.id)
  }
})

db.version(3).stores({ boards: 'id, updatedAt' })
