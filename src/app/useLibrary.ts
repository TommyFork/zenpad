import { liveQuery } from 'dexie'
import { useObservable } from 'dexie-react-hooks'
import { useEffect, useMemo, useState } from 'react'
import { db, type Board, type DeletedItem, type Note, type Snippet } from '../lib/db'
import { countSnippetReferences, snippetParents } from '../lib/snippets'

const NO_TRASH: DeletedItem[] = []
const NO_NOTES: Note[] = []
const NO_SNIPPETS: Snippet[] = []
const NO_BOARDS: Board[] = []
const HIDDEN_SYNC_GRACE_MS = 5 * 60 * 1000

// While paused, keep the last snapshot without listening for database changes.
const pausedQuery = { subscribe: () => () => {} }
const queryNotes = () => db.notes.orderBy('updatedAt').reverse().toArray()
const queryBoards = () => db.boards.orderBy('updatedAt').reverse().toArray()
const querySnippets = () => db.snippets.orderBy('name').toArray()

function useLibrarySyncPaused() {
  const [paused, setPaused] = useState(false)

  useEffect(() => {
    let timer: number | undefined
    function updateVisibility() {
      window.clearTimeout(timer)
      if (document.hidden) {
        timer = window.setTimeout(() => setPaused(document.hidden), HIDDEN_SYNC_GRACE_MS)
      } else {
        setPaused(false)
      }
    }
    updateVisibility()
    document.addEventListener('visibilitychange', updateVisibility)
    return () => {
      window.clearTimeout(timer)
      document.removeEventListener('visibilitychange', updateVisibility)
    }
  }, [])

  return paused
}

export function useLibrary() {
  const paused = useLibrarySyncPaused()
  const notes = useObservable<Note[]>(() => paused ? pausedQuery : liveQuery(queryNotes), [paused])
  const snippets = useObservable<Snippet[]>(() => paused ? pausedQuery : liveQuery(querySnippets), [paused])
  const boards = useObservable<Board[]>(() => paused ? pausedQuery : liveQuery(queryBoards), [paused])

  const trash = useObservable<DeletedItem[]>(
    () => paused ? pausedQuery : liveQuery(() => db.deleted.orderBy('deletedAt').reverse().toArray()), [paused],
  ) ?? NO_TRASH
  const snippetBodies = useMemo(
    () => new Map((snippets ?? NO_SNIPPETS).map((snippet) => [snippet.name, snippet.body])),
    [snippets],
  )
  const referenceCounts = useMemo(() => countSnippetReferences(notes ?? NO_NOTES, snippets ?? NO_SNIPPETS), [notes, snippets])
  const parents = useMemo(() => snippetParents(notes ?? NO_NOTES, snippets ?? NO_SNIPPETS), [notes, snippets])

  return {
    trash,
    loaded: notes !== undefined && snippets !== undefined && boards !== undefined,
    notes: notes ?? NO_NOTES,
    snippets: snippets ?? NO_SNIPPETS,
    boards: boards ?? NO_BOARDS,
    snippetBodies,
    referenceCounts,
    snippetParents: parents,
  }
}
