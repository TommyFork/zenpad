import { boardSummary } from '../lib/board'
import { useCallback, useEffect, useRef, useState } from 'react'
import type { EditorDocument } from '../editor/Editor'
import { db, type Note, type Snippet } from '../lib/db'
import {
  createNote,
  createSnippet,
  deleteNote,
  deleteNotes,
  deleteSnippet,
  isSnippetNameTaken,
  readDocumentBody,
  renameSnippet,
  recoverItem,
  recoverItems,
  uniqueSnippetName,
} from '../lib/library'
import { readLastOpened, writeLastOpened } from '../lib/settings'
import { isValidSnippetName, toSnippetName } from '../lib/snippets'
import { describeFillIn, fillIn } from '../lib/variables'
import { documentKey, isSameDocument, parseDocumentKey, type DocumentRef } from './documents'
import { useAutosave } from './useAutosave'
import type { ShowToast } from './useToast'

const NEW_SNIPPET_NAME = 'snippet'

interface OpenOptions {
  reload?: boolean
  focusName?: boolean
  // False when the document opens behind a dialog, so typing stays in the dialog.
  focusEditor?: boolean
}

interface Library {
  notes: Note[]
  snippets: Snippet[]
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export function useWorkspace(
  { notes, snippets }: Library,
  showToast: ShowToast,
  noteDays: number,
  syncEditorText: (key: string, body: string) => void,
) {
  const [openDoc, setOpenDoc] = useState<DocumentRef | null>(null)
  const [editorDocument, setEditorDocument] = useState<EditorDocument | null>(null)
  const [returnToCandidate, setReturnTo] = useState<DocumentRef | null>(null)
  const [text, setText] = useState('')
  const [focusNameFor, setFocusNameFor] = useState<string | null>(null)
  const openDocRef = useRef<DocumentRef | null>(null)
  const returnTo = notes.some((note) => note.id === returnToCandidate?.id) ? returnToCandidate : null
  const textRef = useRef('')
  const creating = useRef(false)

  const autosave = useAutosave((error) => showToast(`Couldn't save: ${errorMessage(error)}`))
  const { flush, schedule, reset, refresh, isClean, conflict, status } = autosave
  const openDocRecord =
    openDoc?.kind === 'note'
      ? notes.find((note) => note.id === openDoc.id)
      : snippets.find((snippet) => snippet.id === openDoc?.id)
  const storedBody = openDocRecord?.body

  const applySavedBody = useCallback((doc: DocumentRef, body: string) => {
    syncEditorText(documentKey(doc), body)
    textRef.current = body
    setText(body)
  }, [syncEditorText])

  useEffect(() => {
    if (!openDoc || openDocRef.current !== openDoc) return
    const read = new AbortController()
    void refresh((body) => applySavedBody(openDoc, body), read.signal)
    return () => read.abort()
  }, [openDoc, storedBody, status, refresh, applySavedBody])

  const openDocument = useCallback(
    async (next: DocumentRef, { reload = false, focusName = false, focusEditor = true }: OpenOptions = {}) => {
      if (!(await flush())) return
      const body = await readDocumentBody(next.kind, next.id)
      if (body === undefined) {
        showToast(`That ${next.kind} no longer exists.`)
        return
      }
      if (!isClean()) return
      const leaving = openDocRef.current
      if (!isSameDocument(leaving, next)) {
        setReturnTo(leaving?.kind === 'note' && next.kind === 'snippet' ? leaving : null)
      }
      openDocRef.current = next
      reset(next, body)
      textRef.current = body
      setOpenDoc(next)
      setText(body)
      setFocusNameFor(focusName ? next.id : null)
      setEditorDocument({ key: documentKey(next), text: body, reload, focus: focusEditor && !focusName })
      writeLastOpened(documentKey(next))
    },
    [flush, isClean, reset, showToast],
  )

  const handleChange = useCallback(
    (key: string, body: string) => {
      const doc = openDocRef.current
      if (!doc || documentKey(doc) !== key) return
      textRef.current = body
      setText(body)
      schedule(body)
    },
    [schedule],
  )

  // Ignores repeat requests while one is in flight, so a double click can't create two documents.
  async function createOnce(create: () => Promise<void>) {
    if (creating.current) return
    creating.current = true
    try {
      await create()
    } finally {
      creating.current = false
    }
  }

  function newNote() {
    return createOnce(async () => {
      if (!(await flush())) return
      const leaving = openDocRef.current
      if (leaving?.kind === 'note' && textRef.current.trim() === '') {
        showToast('You already have a blank note open.')
        return
      }
      const note = await createNote('', noteDays)
      await openDocument({ kind: 'note', id: note.id })
    })
  }

  function newSnippet() {
    return createOnce(async () => {
      if (!(await flush())) return
      const snippet = await createSnippet(await uniqueSnippetName(NEW_SNIPPET_NAME))
      await openDocument({ kind: 'snippet', id: snippet.id }, { focusName: true })
    })
  }

  async function openSnippetByName(name: string) {
    if (!(await flush())) return
    const existing = await db.snippets.where('name').equals(name).first()
    const snippet = existing ?? (await createSnippet(name))
    await openDocument({ kind: 'snippet', id: snippet.id })
    if (!existing) showToast(`Created @${name}. Write it here and it fills in wherever you use it.`)
  }

  // Creates the snippet without leaving the note, so writing isn't interrupted.
  async function createSnippetInBackground(name: string) {
    if (await isSnippetNameTaken(name)) return
    const snippet = await createSnippet(name)
    showToast(`Created @${name}. Fill it in whenever you're ready.`, {
      label: 'Open',
      run: () => void openDocument({ kind: 'snippet', id: snippet.id }),
    })
  }

  const openMostRecentNote = useCallback(async (except?: string, options?: OpenOptions) => {
    const recent = (await db.notes.orderBy('updatedAt').reverse().toArray()).find((note) => note.id !== except)
    const note = recent ?? (await createNote('', noteDays))
    await openDocument({ kind: 'note', id: note.id }, options)
  }, [noteDays, openDocument])

  function useSavedVersion() {
    const doc = openDocRef.current
    if (!doc || !conflict) return
    const body = conflict.storedBody
    if (body !== undefined) {
      reset(doc, body)
      applySavedBody(doc, body)
      return
    }
    reset(doc, textRef.current)
    void openMostRecentNote(doc.id)
  }

  function saveDraftAsNote() {
    return createOnce(async () => {
      const doc = openDocRef.current
      if (!doc || !conflict || conflict.storedBody !== undefined) return
      const draft = textRef.current
      try {
        const note = await createNote(draft, noteDays)
        if (openDocRef.current !== doc || textRef.current !== draft) {
          showToast('Saved a copy of the draft as a new note.')
          return
        }
        reset(doc, draft)
        await openDocument({ kind: 'note', id: note.id })
      } catch (error) {
        showToast(`Couldn't save a copy: ${errorMessage(error)}`)
      }
    })
  }

  // Deleting the open document moves on to another one. Deleting any other document leaves the page as it is.
  async function deleteDocument(doc: DocumentRef) {
    if (!(await flush())) return
    const wasOpen = isSameDocument(openDocRef.current, doc)
    if (doc.kind === 'note') {
      const note = await deleteNote(doc.id)
      if (wasOpen) await openMostRecentNote(doc.id)
      if (!note || note.body.trim() === '') return
      showToast('Note deleted.', {
        label: 'Undo',
        run: () =>
          void recoverItem(note.key).then((id) => {
            if (wasOpen) return openDocument({ kind: 'note', id })
          }).catch((error) => showToast(errorMessage(error))),
      })
      return
    }
    const snippet = await deleteSnippet(doc.id)
    if (wasOpen) {
      if (returnTo) await openDocument(returnTo)
      else await openMostRecentNote()
    }
    if (!snippet) return
    showToast(`Deleted @${snippet.name}.`, {
      label: 'Undo',
      run: () =>
        void recoverItem(snippet.key).then((id) => {
          if (wasOpen) return openDocument({ kind: 'snippet', id })
        }).catch((error) => showToast(errorMessage(error))),
    })
  }

  // Deletes several notes with one undo. Restored notes don't reopen; the sidebar shows them again.
  async function deleteNotesInBulk(ids: string[]) {
    if (!ids.length || !(await flush())) return
    const open = openDocRef.current
    const wasOpen = open?.kind === 'note' && ids.includes(open.id)
    const deleted = await deleteNotes(ids)
    // The All notes dialog is still open, so leave focus in it.
    if (wasOpen) await openMostRecentNote(undefined, { focusEditor: false })
    if (!deleted.length) return
    showToast(deleted.length === 1 ? 'Note deleted.' : `${deleted.length} notes deleted.`, {
      label: 'Undo',
      run: () =>
        void recoverItems(deleted.map((note) => note.key)).then(({ failed }) => {
          if (failed) showToast(`Couldn't restore ${failed} ${failed === 1 ? 'note' : 'notes'}.`)
        }),
    })
  }

  // Returns the name that ended up saved, so the name field can show it.
  async function renameOpenSnippet(requested: string): Promise<string> {
    const doc = openDocRef.current
    const snippet = snippets.find((candidate) => candidate.id === doc?.id)
    if (!doc || doc.kind !== 'snippet' || !snippet) return requested
    const name = toSnippetName(requested)
    if (name === snippet.name) return name
    if (!isValidSnippetName(name)) {
      showToast('Snippet names use lowercase letters, numbers, dashes, and underscores.')
      return snippet.name
    }
    if (await isSnippetNameTaken(name, snippet.id)) {
      showToast(`@${name} already exists.`)
      return snippet.name
    }
    setFocusNameFor(null)
    if (!(await flush())) return snippet.name
    await renameSnippet(snippet.id, snippet.name, name)
    await openDocument(doc, { reload: true })
    return name
  }

  async function copyCurrent() {
    const doc = openDocRef.current
    if (!doc) return
    const bodies = new Map(snippets.map((snippet) => [snippet.name, snippet.body]))
    const openSnippet = doc.kind === 'snippet' ? snippets.find((snippet) => snippet.id === doc.id) : undefined
    if (openSnippet) bodies.set(openSnippet.name, textRef.current)

    const source = textRef.current
    const copied = boardSummary(fillIn(source, bodies))
    // A note of only comments has nothing to copy either.
    if (copied.trim() === '') {
      showToast('Nothing to copy yet.')
      return
    }
    try {
      await navigator.clipboard.writeText(copied)
    } catch (error) {
      showToast(`Couldn't copy: ${errorMessage(error)}`)
      return
    }
    showToast(describeFillIn(source, bodies))
  }

  async function openInitialDocument() {
    const lastOpened = parseDocumentKey(readLastOpened() ?? '')
    if (lastOpened && (await readDocumentBody(lastOpened.kind, lastOpened.id)) !== undefined) {
      await openDocument(lastOpened)
      return
    }
    await openMostRecentNote()
  }

  return {
    openDoc,
    editorDocument,
    returnTo,
    text,
    focusNameFor,
    saveStatus: status,
    conflict,
    useSavedVersion,
    replaceSavedVersion: autosave.replaceSaved,
    saveDraftAsNote,
    flush,
    openDocument,
    openInitialDocument,
    openMostRecentNote,
    handleChange,
    newNote,
    newSnippet,
    openSnippetByName,
    createSnippetInBackground,
    deleteDocument,
    deleteNotesInBulk,
    renameOpenSnippet,
    copyCurrent,
  }
}
