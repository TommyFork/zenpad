import { expiresAt, TRASH_DURATION } from './lib/expiration'
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { documentKey, isSameDocument, type DocumentRef } from './app/documents'
import { hasModifier, MOD_LABEL } from './app/keys'
import { useLibrary } from './app/useLibrary'
import { useMediaQuery } from './app/useMediaQuery'
import { useToast } from './app/useToast'
import { useWorkspace } from './app/useWorkspace'
import { useWritingFocus } from './app/useWritingFocus'
import { BoardBoundary } from './board/BoardBoundary'
import type { BoardHandle } from './board/BoardCanvas'
import { BoardTitle } from './components/BoardTitle'
import { CommandPalette, type PaletteItem } from './components/CommandPalette'
import { DeleteDialog } from './components/DeleteDialog'
import { ExtractDialog } from './components/ExtractDialog'
import { NotePreview } from './components/NotePreview'
import type { IconName } from './components/Icon'
import { SettingsPanel, type SettingsPage } from './components/SettingsPanel'
import { SnippetHeader } from './components/SnippetHeader'
import { SnippetMap } from './components/SnippetMap'
import { Sidebar } from './components/Sidebar'
import { StatusBar } from './components/StatusBar'
import { ToastView } from './components/ToastView'
import { TopBar } from './components/TopBar'
import { Editor, type EditorSelection } from './editor/Editor'
import { useEditorHandle } from './editor/useEditorHandle'
import { BackupError } from './lib/backup'
import { boardEmbed, boardEmbeds, boardText, resolveBoards } from './lib/boards'
import { downloadBlob, downloadJson, pickFile } from './lib/files'
import type { Board, Note, Snippet } from './lib/db'
import {
  addSampleData,
  createSnippet,
  exportLibrary,
  importLibrary,
  isSnippetNameTaken,
  requestPersistentStorage,
  seedOnFirstLaunch,
  cleanExpiredNotes,
  setBoardFavorite,
  setBoardPreview,
  setNoteFavorite,
} from './lib/library'
import { notePreview, noteTitle } from './lib/notes'
import { SAMPLE_DATA_COMMAND } from './lib/sampleData'
import { useSettings, type Accent, type EditorFont, type NoteGrouping, type SidebarSection, type Theme } from './lib/settings'
import {
  describeUses,
  extractToSnippet,
  isValidSnippetName,
  suggestSnippetName,
  snippetUsers,
  toSnippetName,
  type SnippetSort,
} from './lib/snippets'
import { fillIn } from './lib/variables'

// Drawing tools are large, so they only load once a whiteboard is opened.
const BoardCanvas = lazy(() => import('./board/BoardCanvas'))

const NARROW_SCREEN = '(max-width: 760px)'
const NOTE_PLACEHOLDER = 'Start writing…'
const SNIPPET_PLACEHOLDER = 'Write the text this snippet stands for…'
const PEEK_CLOSE_DELAY_MS = 250

interface Command {
  id: string
  label: string
  icon: IconName
  shortcut?: string
  run: () => unknown
}

function focusEditor() {
  document.querySelector<HTMLElement>('.board-host .excalidraw, .page:not([data-kind=board]) .cm-content')?.focus()
}

interface SnippetUses {
  notes: number
  snippets: number
  // Snippets nested inside this one in the sidebar.
  nested: number
}

function deleteCopy(snippet: Snippet | undefined, uses: SnippetUses, text: string): { title: string; detail: string } {
  const undoHint = 'You can restore it from Recently Deleted for 30 days.'
  if (!snippet) return { title: `Delete “${noteTitle(text)}”?`, detail: undoHint }
  const users = describeUses(uses.notes, uses.snippets)
  const nested = uses.nested > 0 ? `The ${uses.nested === 1 ? 'snippet' : 'snippets'} inside it will stay. ` : ''
  if (!users) return { title: `Delete @${snippet.name}?`, detail: `${nested}${undoHint}` }
  const verb = uses.notes + uses.snippets === 1 ? 'uses' : 'use'
  return {
    title: `Delete @${snippet.name}?`,
    detail: `${users} ${verb} it. They'll keep @${snippet.name} as plain text. ${nested}${undoHint}`,
  }
}

function boardDeleteCopy(board: Board, notes: readonly Note[], snippets: readonly Snippet[]): { title: string; detail: string } {
  const embeds = (text: string) => [...boardEmbeds(text).values()].some((embed) => embed.id === board.id)
  const users = describeUses(notes.filter((note) => embeds(note.body)).length, snippets.filter((snippet) => embeds(snippet.body)).length)
  const undoHint = 'You can restore it from Recently Deleted for 30 days.'
  return { title: `Delete “${board.title}”?`, detail: users ? `It is embedded in ${users}. ${undoHint}` : undoHint }
}

function uniqueName(base: string, taken: ReadonlySet<string>): string {
  let candidate = base
  for (let suffix = 2; taken.has(candidate); suffix++) candidate = `${base}-${suffix}`
  return candidate
}

function applyTheme(theme: Theme) {
  if (theme === 'system') delete document.documentElement.dataset.theme
  else document.documentElement.dataset.theme = theme
}

function applyAccent(accent: Accent) {
  if (accent === 'lake') delete document.documentElement.dataset.accent
  else document.documentElement.dataset.accent = accent
}

export default function App() {
  const [settings, updateSettings] = useSettings()
  const library = useLibrary()
  const { notes, snippets, boards, snippetBodies, referenceCounts, snippetParents } = library
  const { toast, showToast, dismissToast } = useToast()
  const isNarrow = useMediaQuery(NARROW_SCREEN)
  const isWriting = useWritingFocus()
  const [drawerOpen, setDrawerOpen] = useState(false)
  const [peeking, setPeeking] = useState(false)
  const peekTimer = useRef<number | undefined>(undefined)
  // Set after the sidebar is hidden with a click, so the show button appearing under the pointer doesn't slide it straight back in.
  const peekHeld = useRef(false)
  const [paletteOpen, setPaletteOpen] = useState(false)
  // The palette can also open as a picker: of snippets to paste into the page as text, or whiteboards to embed.
  const [picking, setPicking] = useState<'paste' | 'board' | null>(null)
  const [settingsOpen, setSettingsOpen] = useState<SettingsPage | false>(false)
  const [mapOpen, setMapOpen] = useState(false)
  const [deleteTarget, setDeleteTarget] = useState<DocumentRef | null>(null)
  const [extracting, setExtracting] = useState<EditorSelection | null>(null)
  const {
    ref: editorRef,
    selection: editorSelection,
    replace: replaceInEditor,
    insert: insertInEditor,
    insertLine: insertLineInEditor,
    syncText: syncEditorText,
    toggleChecklist,
    toggleComment,
  } = useEditorHandle()
  const boardRef = useRef<BoardHandle>(null)
  const syncText = useCallback((key: string, body: string) => {
    syncEditorText(key, body)
    boardRef.current?.syncText(key, body)
  }, [syncEditorText])
  const flushBoard = useCallback(() => boardRef.current?.flush(), [])
  const workspace = useWorkspace(library, showToast, settings.noteDays, syncText, flushBoard)
  const [previewKey, setPreviewKey] = useState<string | null>(null)
  const [storagePersisted, setStoragePersisted] = useState<boolean | null>(null)
  const started = useRef(false)

  const sidebarVisible = isNarrow ? drawerOpen : settings.sidebarOpen
  const { openDoc, text, conflict } = workspace
  const documentWasDeleted = conflict?.storedBody === undefined
  const openSnippet = openDoc?.kind === 'snippet' ? snippets.find((snippet) => snippet.id === openDoc.id) : undefined
  const openBoard = openDoc?.kind === 'board' ? boards.find((board) => board.id === openDoc.id) : undefined
  const isBoard = openDoc?.kind === 'board'
  const returnToNote = notes.find((note) => note.id === workspace.returnTo?.id)
  const openKey = openDoc ? documentKey(openDoc) : null
  const previewing = openKey !== null && openKey === previewKey

  // Opening a different note leaves preview. Visiting a snippet and coming back keeps it.
  if (previewKey && openDoc?.kind === 'note' && openKey !== previewKey) setPreviewKey(null)

  const openNote = openDoc?.kind === 'note' ? notes.find((note) => note.id === openDoc.id) : undefined

  useEffect(() => {
    if (started.current) return
    started.current = true
    seedOnFirstLaunch()
      .then(cleanExpiredNotes)
      .then(workspace.openInitialDocument)
      .catch((error: unknown) => showToast(`Zenpad couldn't open your library: ${String(error)}`))
    requestPersistentStorage().then(setStoragePersisted, (error: unknown) => {
      console.warn('Zenpad: persistent storage request failed.', error)
      setStoragePersisted(false)
    })
  }, [workspace.openInitialDocument, showToast])

  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const tick = () => setNow(Date.now())
    const timer = window.setInterval(tick, 60000)
    document.addEventListener('visibilitychange', tick)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', tick)
    }
  }, [])

  const { trash } = library
  const { openMostRecentNote, saveStatus } = workspace
  useEffect(() => {
    if (notes.some((note) => expiresAt(note) <= now) || trash.some((entry) => entry.deletedAt + TRASH_DURATION <= now)) {
      void cleanExpiredNotes().catch(() => showToast('Could not clean up expired notes.'))
    }
  }, [notes, trash, now, showToast])

  useEffect(() => {
    if (openDoc?.kind !== 'note' || openNote || saveStatus !== 'saved') return
    if (!trash.some((entry) => entry.kind === 'note' && entry.expired && entry.item.id === openDoc.id)) return
    showToast('Note moved to Recently Deleted.', { label: 'View', run: () => setSettingsOpen('Recently Deleted') })
    void openMostRecentNote().catch(() => showToast('Could not open the next note.'))
  }, [openDoc, openNote, trash, saveStatus, openMostRecentNote, showToast])

  useEffect(() => {
    if (settings.reviewedExpiration || !notes.some((note) => note.ttlDays === undefined)) return
    updateSettings({ reviewedExpiration: true })
    showToast('Existing notes stay forever. Set a lifespan?', { label: 'Review', run: () => setSettingsOpen('Note expiration') })
  }, [settings.reviewedExpiration, notes, showToast, updateSettings])

  useEffect(() => applyTheme(settings.theme), [settings.theme])
  useEffect(() => applyAccent(settings.accent), [settings.accent])

  const stopPeek = useCallback(() => {
    window.clearTimeout(peekTimer.current)
    setPeeking(false)
  }, [])

  const setSidebar = useCallback(
    (open: boolean) => {
      setPeeking(false)
      if (isNarrow) setDrawerOpen(open)
      else updateSettings({ sidebarOpen: open })
    },
    [isNarrow, updateSettings],
  )

  // Hovering the show-sidebar button slides the sidebar in; it slides away shortly after the pointer leaves both.
  const startPeek = useCallback(() => {
    if (peekHeld.current) return
    window.clearTimeout(peekTimer.current)
    setPeeking(true)
  }, [])

  const endPeek = useCallback(() => {
    window.clearTimeout(peekTimer.current)
    peekTimer.current = window.setTimeout(() => setPeeking(false), PEEK_CLOSE_DELAY_MS)
  }, [])

  useEffect(() => () => window.clearTimeout(peekTimer.current), [])

  useEffect(() => {
    if (sidebarVisible) peekHeld.current = false
  }, [sidebarVisible])

  const closePalette = useCallback(() => {
    setPaletteOpen(false)
    setPicking(null)
    focusEditor()
  }, [])

  const cancelDelete = useCallback(() => {
    setDeleteTarget(null)
    focusEditor()
  }, [])

  function documentText(doc: DocumentRef): string {
    if (isSameDocument(openDoc, doc)) return text
    const records: (Note | Snippet | Board)[] = doc.kind === 'note' ? notes : doc.kind === 'board' ? boards : snippets
    return records.find((record) => record.id === doc.id)?.body ?? ''
  }

  // Blank documents have nothing to lose, so they skip the confirmation.
  function requestDelete(doc: DocumentRef | null = openDoc) {
    if (!doc) return
    if (documentText(doc).trim() === '') void workspace.deleteDocument(doc)
    else setDeleteTarget(doc)
  }

  function confirmDelete() {
    if (!deleteTarget) return
    setDeleteTarget(null)
    void workspace.deleteDocument(deleteTarget)
  }

  const togglePreview = useCallback(() => {
    if (isBoard) return
    if (previewing) {
      setPreviewKey(null)
      requestAnimationFrame(focusEditor)
    } else {
      setPreviewKey(openKey)
    }
  }, [previewing, openKey, isBoard])

  const exitPreview = useCallback(() => {
    if (paletteOpen || settingsOpen || deleteTarget || mapOpen) return
    setPreviewKey(null)
    requestAnimationFrame(focusEditor)
  }, [paletteOpen, settingsOpen, deleteTarget, mapOpen])

  function toggleFavorite() {
    const record = openNote ?? openBoard
    if (!record) return
    const favorite = !record.favorite
    const save = openNote ? setNoteFavorite : setBoardFavorite
    save(record.id, favorite).then(
      () => showToast(favorite ? 'Added to favorites.' : 'Removed from favorites.'),
      (error: unknown) => showToast(`Couldn't update favorites: ${String(error)}`),
    )
  }

  function toggleSection(section: SidebarSection) {
    const collapsed = settings.collapsedSections
    updateSettings({
      collapsedSections: collapsed.includes(section) ? collapsed.filter((name) => name !== section) : [...collapsed, section],
    })
  }

  function toggleNoteGroup(label: string) {
    const collapsed = settings.collapsedNoteGroups
    updateSettings({
      collapsedNoteGroups: collapsed.includes(label) ? collapsed.filter((name) => name !== label) : [...collapsed, label],
    })
  }

  const closeMap = useCallback(() => {
    setMapOpen(false)
    focusEditor()
  }, [])

  const closeSettings = useCallback(() => {
    setSettingsOpen(false)
    focusEditor()
  }, [])

  // What copying and previewing make of embedded whiteboards.
  const resolveEmbeds = useCallback(
    (source: string) => resolveBoards(source, boards, settings.copyBoardText),
    [boards, settings.copyBoardText],
  )
  const copyText = useMemo(() => (isBoard ? '' : resolveEmbeds(text)), [isBoard, resolveEmbeds, text])
  const copyBodies = useMemo(() => new Map([...snippetBodies].map(([name, body]) => [name, resolveEmbeds(body)])), [snippetBodies, resolveEmbeds])
  const expandedText = useMemo(() => fillIn(copyText, copyBodies), [copyText, copyBodies])
  const copyCurrent = () => workspace.copyCurrent(resolveEmbeds, !settings.copyBoardText)

  const openSnippetUsers = useMemo(
    () => snippetUsers(openSnippet?.name ?? '', openSnippet ? notes : [], openSnippet ? snippets : []),
    [notes, snippets, openSnippet],
  )

  const deleteBoardTarget = deleteTarget?.kind === 'board' ? boards.find((board) => board.id === deleteTarget.id) : undefined
  const deleteSnippetTarget = deleteTarget?.kind === 'snippet' ? snippets.find((snippet) => snippet.id === deleteTarget.id) : undefined

  function snippetUses(snippet: Snippet | undefined): SnippetUses {
    if (!snippet) return { notes: 0, snippets: 0, nested: 0 }
    const users = snippetUsers(snippet.name, notes, snippets)
    return {
      notes: users.notes.length,
      snippets: users.snippets.length,
      nested: [...snippetParents.values()].filter((parent) => parent === snippet.name).length,
    }
  }

  function toggleSnippetExpanded(id: string) {
    const expanded = settings.expandedSnippets.filter((candidate) => snippets.some((snippet) => snippet.id === candidate))
    updateSettings({
      expandedSnippets: expanded.includes(id) ? expanded.filter((candidate) => candidate !== id) : [...expanded, id],
    })
  }

  const startExtract = useCallback(() => {
    const selection = previewing ? null : editorSelection()
    if (!selection || selection.text.trim() === '') {
      showToast('Select some text first, then make it a snippet.')
      return
    }
    setExtracting(selection)
  }, [previewing, showToast, editorSelection])

  const cancelExtract = useCallback(() => {
    setExtracting(null)
    focusEditor()
  }, [])

  async function confirmExtract(requested: string): Promise<string | null> {
    if (!extracting) return null
    const name = toSnippetName(requested)
    if (!isValidSnippetName(name)) return 'Snippet names use lowercase letters, numbers, dashes, and underscores.'
    if (await isSnippetNameTaken(name)) return `@${name} already exists. Pick another name.`
    const extraction = extractToSnippet(extracting.text, name, extracting.before, extracting.after)
    const snippet = await createSnippet(name, extraction.body)
    setExtracting(null)
    if (!replaceInEditor(extracting, extraction.insert)) {
      showToast(`Created @${name}, but the text changed, so it wasn't swapped in.`)
      return null
    }
    showToast(`Moved into @${name}.`, { label: 'Open', run: () => open({ kind: 'snippet', id: snippet.id }) })
    return null
  }

  function startPaste() {
    if (previewing || !openDoc) {
      showToast('Switch back to editing, then paste a snippet.')
      return
    }
    if (snippets.length === 0) {
      showToast('There are no snippets to paste yet.')
      return
    }
    setPicking('paste')
    setPaletteOpen(true)
  }

  function startEmbed() {
    if (boards.length === 0) return embedNewBoard()
    setPicking('board')
    setPaletteOpen(true)
  }

  // Draws a new whiteboard, leaving a card for it in the open note.
  function embedNewBoard() {
    void workspace.newBoard((board) => insertLineInEditor(boardEmbed(board)))
  }

  function embedBoard(board: Board) {
    if (insertLineInEditor(boardEmbed(board))) focusEditor()
    else showToast(`Couldn't embed “${board.title}”.`)
  }

  const saveBoardPreview = useCallback((key: string, preview: string | undefined) => {
    setBoardPreview(key.slice('board:'.length), preview).catch((error: unknown) => {
      console.warn('Zenpad: could not save the preview of a whiteboard.', error)
    })
  }, [])

  async function downloadBoard() {
    if (!openBoard) return
    try {
      const image = await boardRef.current?.exportPng()
      if (image) downloadBlob(`${openBoard.title.replace(/[\\/:*?"<>|]+/g, '-')}.png`, image)
      else showToast('Nothing to download yet.')
    } catch (error) {
      showToast(`Couldn't make an image: ${String(error)}`)
    }
  }

  // Pastes a copy of the snippet's text, which won't change when the snippet does.
  function pasteSnippet(snippet: Snippet) {
    if (!insertInEditor(snippet.body)) showToast(`Couldn't paste @${snippet.name}.`)
  }

  function open(doc: DocumentRef) {
    if (isNarrow) setDrawerOpen(false)
    setMapOpen(false)
    void workspace.openDocument(doc)
  }

  async function exportBackup() {
    if (!(await workspace.flush())) return
    const backup = await exportLibrary()
    downloadJson(`zenpad-backup-${new Date().toISOString().slice(0, 10)}.json`, backup)
    showToast(`Exported ${backup.notes.length} notes, ${backup.boards.length} whiteboards, and ${backup.snippets.length} snippets.`)
  }

  async function importBackup() {
    const file = await pickFile('application/json,.json')
    if (!file) return
    if (!(await workspace.flush())) return
    try {
      const result = await importLibrary(await file.text())
      showToast(`Imported ${result.notes} notes, ${result.boards} whiteboards, and ${result.snippets} snippets.`)
    } catch (error) {
      showToast(error instanceof BackupError ? error.message : `Import failed: ${String(error)}`)
      return
    }
    if (openDoc) await workspace.openDocument(openDoc, { reload: true })
  }

  async function addSamples() {
    try {
      const result = await addSampleData()
      showToast(`Added ${result.notes} sample notes, ${result.boards} whiteboards, and ${result.snippets} snippets.`)
    } catch (error) {
      showToast(`Couldn't add sample data: ${String(error)}`)
    }
  }

  const shortcuts = useRef<(event: KeyboardEvent) => void>(() => {})
  useEffect(() => {
    shortcuts.current = (event) => {
      if (!hasModifier(event)) return
      // ⌘ ⇧ Enter checks off a task in the editor, rather than copying.
      if (event.shiftKey && event.code === 'Enter') return
      const handlers: Record<string, () => void> = {
        KeyK: () => {
          setPaletteOpen((isOpen) => !isOpen)
          setPicking(null)
        },
        Backslash: () => setSidebar(!sidebarVisible),
        'Alt+KeyN': () => void workspace.newNote(),
        // On a whiteboard these keys belong to the drawing tools.
        ...(isBoard ? {} : { Enter: () => void copyCurrent(), KeyE: togglePreview, 'Alt+KeyS': startExtract }),
      }
      const run = handlers[event.altKey ? `Alt+${event.code}` : event.code]
      if (!run) return
      event.preventDefault()
      event.stopPropagation()
      run()
    }
  })

  useEffect(() => {
    const listener = (event: KeyboardEvent) => shortcuts.current(event)
    window.addEventListener('keydown', listener, { capture: true })
    return () => window.removeEventListener('keydown', listener, { capture: true })
  }, [])

  const setTheme = (theme: Theme) => updateSettings({ theme })
  const setFont = (font: EditorFont) => updateSettings({ font })

  const commands: Command[] = [
    { id: 'new-note', label: 'New note', icon: 'plus', shortcut: `${MOD_LABEL} ⌥ N`, run: workspace.newNote },
    { id: 'new-snippet', label: 'New snippet', icon: 'at', run: workspace.newSnippet },
    { id: 'new-board', label: 'New whiteboard', icon: 'board', run: () => workspace.newBoard() },
    ...(isBoard
      ? [{ id: 'download-board', label: 'Download whiteboard as PNG', icon: 'download' as const, run: downloadBoard }]
      : [
          { id: 'paste-snippet', label: 'Paste snippet text…', icon: 'at' as const, run: startPaste },
          { id: 'extract', label: 'Make a snippet from the selection', icon: 'at' as const, shortcut: `${MOD_LABEL} ⌥ S`, run: startExtract },
        ]),
    ...(openDoc && !previewing && !isBoard
      ? [
          { id: 'checklist', label: 'Make a checklist', icon: 'checklist' as const, shortcut: `${MOD_LABEL} ⇧ L`, run: toggleChecklist },
          { id: 'comment', label: 'Comment out lines (left out when copying)', icon: 'comment' as const, shortcut: `${MOD_LABEL} /`, run: toggleComment },
          { id: 'embed-board', label: 'Embed a whiteboard…', icon: 'board' as const, run: startEmbed },
        ]
      : []),
    ...(isBoard
      ? []
      : [
          { id: 'copy', label: 'Copy with snippets filled in', icon: 'copy' as const, shortcut: `${MOD_LABEL} ↵`, run: copyCurrent },
          {
            id: 'preview',
            label: previewing ? 'Back to editing' : 'Preview with snippets filled in',
            icon: previewing ? ('pencil' as const) : ('eye' as const),
            shortcut: `${MOD_LABEL} E`,
            run: togglePreview,
          },
        ]),
    {
      id: 'preview-highlights',
      label: settings.previewHighlights ? 'Preview: Hide snippet highlights' : 'Preview: Highlight snippets',
      icon: 'eye',
      run: () => updateSettings({ previewHighlights: !settings.previewHighlights }),
    },
    {
      id: 'note-grouping',
      label: settings.noteGrouping === 'date' ? 'Notes: Show as one list' : 'Notes: Group by date',
      icon: 'note',
      run: () => updateSettings({ noteGrouping: settings.noteGrouping === 'date' ? 'none' : 'date' }),
    },
    ...(openNote ?? openBoard
      ? [{ id: 'favorite', label: (openNote ?? openBoard)?.favorite ? 'Remove from favorites' : 'Add to favorites', icon: 'star' as const, run: toggleFavorite }]
      : []),
    { id: 'map', label: 'Snippet map', icon: 'map', run: () => setMapOpen(true) },
    { id: 'sidebar', label: sidebarVisible ? 'Hide sidebar' : 'Show sidebar', icon: 'sidebar', shortcut: `${MOD_LABEL} \\`, run: () => setSidebar(!sidebarVisible) },
    { id: 'theme-light', label: 'Theme: Light', icon: 'sun', run: () => setTheme('light') },
    { id: 'theme-dark', label: 'Theme: Dark', icon: 'moon', run: () => setTheme('dark') },
    { id: 'theme-system', label: 'Theme: Match system', icon: 'settings', run: () => setTheme('system') },
    { id: 'font-serif', label: 'Font: Serif', icon: 'type', run: () => setFont('serif') },
    { id: 'font-sans', label: 'Font: Sans', icon: 'type', run: () => setFont('sans') },
    { id: 'font-mono', label: 'Font: Mono', icon: 'type', run: () => setFont('mono') },
    { id: 'export', label: 'Export backup', icon: 'download', run: exportBackup },
    { id: 'import', label: 'Import backup', icon: 'upload', run: importBackup },
    { id: 'settings', label: 'Settings', icon: 'settings', run: () => setSettingsOpen('Settings') },
    { id: 'all-notes', label: 'Manage all notes', icon: 'note', run: () => setSettingsOpen('All notes') },
    ...(SAMPLE_DATA_COMMAND ? [{ id: 'sample-data', label: 'Add sample data', icon: 'plus' as const, run: addSamples }] : []),
    { id: 'delete', label: `Delete this ${isBoard ? 'whiteboard' : (openDoc?.kind ?? 'note')}`, icon: 'trash', run: () => requestDelete() },
  ]

  const searchItems: PaletteItem[] = paletteOpen && !picking
    ? [
        ...notes.map((note) => ({
          id: documentKey({ kind: 'note', id: note.id }),
          group: 'Notes' as const,
          label: noteTitle(note.body),
          detail: notePreview(note.body),
          icon: 'note' as const,
          searchText: note.body,
          run: () => open({ kind: 'note', id: note.id }),
        })),
        ...boards.map((board) => {
          const written = boardText(board.body).join(' ')
          return {
            id: documentKey({ kind: 'board', id: board.id }),
            group: 'Whiteboards' as const,
            label: board.title,
            detail: written.slice(0, 120),
            icon: 'board' as const,
            searchText: `${board.title} ${written}`,
            run: () => open({ kind: 'board', id: board.id }),
          }
        }),
        ...snippets.map((snippet) => ({
          id: documentKey({ kind: 'snippet', id: snippet.id }),
          group: 'Snippets' as const,
          label: `@${snippet.name}`,
          detail: snippet.body.split('\n')[0],
          icon: 'at' as const,
          searchText: `${snippet.name} ${snippet.body}`,
          run: () => open({ kind: 'snippet', id: snippet.id }),
        })),
        ...commands.map((command) => ({
          id: `command:${command.id}`,
          label: command.label,
          icon: command.icon,
          shortcut: command.shortcut,
          group: 'Commands' as const,
          searchText: command.label,
          run: () => void command.run(),
        })),
      ]
    : []

  const boardItems: PaletteItem[] =
    paletteOpen && picking === 'board'
      ? [
          { id: 'embed:new', group: 'Whiteboards', label: 'New whiteboard', icon: 'plus', searchText: 'New whiteboard', run: embedNewBoard },
          ...boards.map((board) => ({
            id: `embed:${board.id}`,
            group: 'Whiteboards' as const,
            label: board.title,
            icon: 'board' as const,
            searchText: board.title,
            run: () => embedBoard(board),
          })),
        ]
      : []

  const pasteItems: PaletteItem[] =
    paletteOpen && picking === 'paste'
      ? snippets.map((snippet) => ({
          id: `paste:${snippet.id}`,
          group: 'Snippets' as const,
          label: `@${snippet.name}`,
          detail: snippet.body.split('\n')[0],
          icon: 'at' as const,
          searchText: `${snippet.name} ${snippet.body}`,
          run: () => pasteSnippet(snippet),
        }))
      : []

  const classes = [
    'app',
    `font-${settings.font}`,
    sidebarVisible ? 'has-sidebar' : 'no-sidebar',
    isNarrow ? 'is-narrow' : '',
    isWriting && !previewing && !paletteOpen && !settingsOpen && !deleteTarget && !extracting && !mapOpen ? 'is-writing' : '',
  ]

  const sidebarProps = {
    notes,
    boards,
    snippets,
    openDoc,
    collapsedSections: settings.collapsedSections,
    onToggleSection: toggleSection,
    referenceCounts,
    snippetParents,
    noteGrouping: settings.noteGrouping,
    onNoteGroupingChange: (noteGrouping: NoteGrouping) => updateSettings({ noteGrouping }),
    collapsedNoteGroups: settings.collapsedNoteGroups,
    onToggleNoteGroup: toggleNoteGroup,
    snippetSort: settings.snippetSort,
    onSnippetSortChange: (snippetSort: SnippetSort) => updateSettings({ snippetSort }),
    expandedSnippets: settings.expandedSnippets,
    onToggleSnippet: toggleSnippetExpanded,
    onOpen: open,
    onDelete: (doc: DocumentRef) => requestDelete(doc),
    onNewNote: () => {
      if (isNarrow) setDrawerOpen(false)
      void workspace.newNote()
    },
    onNewSnippet: () => {
      if (isNarrow) setDrawerOpen(false)
      void workspace.newSnippet()
    },
    onNewBoard: () => {
      if (isNarrow) setDrawerOpen(false)
      void workspace.newBoard()
    },
    onShowMap: () => {
      if (isNarrow) setDrawerOpen(false)
      setMapOpen(true)
    },
    onSearch: () => setPaletteOpen(true),
    onSettings: () => setSettingsOpen('Settings'),
  }

  return (
    <div className={classes.filter(Boolean).join(' ')}>
      {sidebarVisible && isNarrow && <div className="drawer-backdrop" onClick={() => setDrawerOpen(false)} />}
      {sidebarVisible ? (
        <Sidebar
          {...sidebarProps}
          onClose={(byPointer) => {
            setSidebar(false)
            peekHeld.current = byPointer === true
          }}
        />
      ) : (
        !isNarrow && (
          <Sidebar
            {...sidebarProps}
            onSearch={() => {
              stopPeek()
              setPaletteOpen(true)
            }}
            onSettings={() => {
              stopPeek()
              setSettingsOpen('Settings')
            }}
            onShowMap={() => {
              stopPeek()
              setMapOpen(true)
            }}
            onClose={stopPeek}
            peek={{ open: peeking, onPin: () => setSidebar(true), onPointerEnter: startPeek, onPointerLeave: endPeek }}
          />
        )
      )}

      <main className="stage">
        <TopBar
          sidebarOpen={sidebarVisible}
          kind={openDoc?.kind ?? 'note'}
          boardTitle={
            openBoard && <BoardTitle key={openBoard.id + openBoard.title} title={openBoard.title} onRename={workspace.renameOpenBoard} onDone={focusEditor} />
          }
          returnTo={returnToNote}
          previewing={previewing}
          favorite={openNote || openBoard ? (openNote ?? openBoard)?.favorite === true : undefined}
          onShowSidebar={() => setSidebar(true)}
          onPeekSidebar={startPeek}
          onEndPeek={() => {
            peekHeld.current = false
            endPeek()
          }}
          onNewNote={() => void workspace.newNote()}
          onReturn={() => workspace.returnTo && open(workspace.returnTo)}
          onTogglePreview={togglePreview}
          onCopy={() => void copyCurrent()}
          onDownload={() => void downloadBoard()}
          onDelete={() => requestDelete()}
          onToggleFavorite={toggleFavorite}
        />
        {conflict && (
          <div className="save-conflict">
            <p role="alert">
              {documentWasDeleted
                ? 'This document was deleted in another window. Your draft is still here.'
                : 'This document changed in another window. Your draft is still here, and autosave is paused.'}
            </p>
            <button className="soft-button" onClick={workspace.useSavedVersion}>
              {documentWasDeleted ? 'Discard draft' : 'Use saved version'}
            </button>
            <button className="soft-button" onClick={documentWasDeleted ? workspace.saveDraftAsNote : workspace.replaceSavedVersion}>
              {documentWasDeleted ? `Save draft as new ${isBoard ? 'whiteboard' : 'note'}` : 'Replace saved version with my draft'}
            </button>
          </div>
        )}
        <div className={`page${previewing ? ' is-previewing' : ''}`} data-kind={openDoc?.kind}>
          {openSnippet && (
            <SnippetHeader
              snippet={openSnippet}
              users={openSnippetUsers}
              parentName={snippetParents.get(openSnippet.name)}
              focusName={workspace.focusNameFor === openSnippet.id}
              onRename={workspace.renameOpenSnippet}
              onNameDone={focusEditor}
              onOpenSnippet={(name) => void workspace.openSnippetByName(name)}
              onOpen={open}
              onShowMap={() => setMapOpen(true)}
            />
          )}
          {workspace.editorDocument && (
            <Editor
              ref={editorRef}
              document={workspace.editorDocument}
              snippets={snippetBodies}
              boards={boards}
              placeholderText={openDoc?.kind === 'snippet' ? SNIPPET_PLACEHOLDER : NOTE_PLACEHOLDER}
              onChange={workspace.handleChange}
              onOpenSnippet={(name) => void workspace.openSnippetByName(name)}
              onCreateSnippet={(name) => void workspace.createSnippetInBackground(name)}
              onOpenBoard={(id) => open({ kind: 'board', id })}
              onNewBoard={embedNewBoard}
              onExtract={startExtract}
              onFolded={(name) => showToast(`Folded into $${name}. Type to rename it, or use $${name} again elsewhere.`)}
            />
          )}
          {workspace.boardDocument && (
            <BoardBoundary key={workspace.boardDocument.load}>
              <Suspense fallback={<div className="board-host" aria-busy="true" />}>
                <BoardCanvas
                  ref={boardRef}
                  documentKey={workspace.boardDocument.key}
                  initialBody={workspace.boardDocument.body}
                  theme={settings.theme}
                  onChange={workspace.handleChange}
                  onPreview={saveBoardPreview}
                />
              </Suspense>
            </BoardBoundary>
          )}
          {previewing && (
            <NotePreview
              text={copyText}
              snippets={copyBodies}
              highlights={settings.previewHighlights}
              onOpenSnippet={(name) => void workspace.openSnippetByName(name)}
              onExit={exitPreview}
            />
          )}
        </div>
        {openDoc && !isBoard && <StatusBar note={openNote} now={now} onError={() => showToast('Couldn’t change note lifespan.')} text={previewing ? expandedText : text} expandedText={expandedText} saveStatus={workspace.saveStatus} />}
      </main>

      {mapOpen && <SnippetMap notes={notes} snippets={snippets} openDoc={openDoc} onOpen={open} onClose={closeMap} />}
      {paletteOpen && (
        <CommandPalette
          // Picking something to insert starts a fresh palette, with an empty search.
          key={picking ?? 'search'}
          items={picking === 'paste' ? pasteItems : picking === 'board' ? boardItems : searchItems}
          placeholder={picking === 'paste' ? 'Paste the text of a snippet' : picking === 'board' ? 'Embed a whiteboard' : undefined}
          onClose={closePalette}
        />
      )}
      {settingsOpen && (
        <SettingsPanel
          key={settingsOpen}
          initialPage={settingsOpen}
          settings={settings}
          storagePersisted={storagePersisted}
          notes={notes}
          trash={trash}
          now={now}
          snippetCount={snippets.length}
          boardCount={boards.length}
          onChange={updateSettings}
          onExport={() => void exportBackup()}
          onImport={() => void importBackup()}
          onOpenNote={(id) => {
            closeSettings()
            void workspace.openDocument({ kind: 'note', id })
          }}
          onDeleteNotes={workspace.deleteNotesInBulk}
          onClose={closeSettings}
        />
      )}
      {deleteTarget && (
        <DeleteDialog
          {...(deleteBoardTarget
            ? boardDeleteCopy(deleteBoardTarget, notes, snippets)
            : deleteCopy(deleteSnippetTarget, snippetUses(deleteSnippetTarget), documentText(deleteTarget)))}
          onConfirm={confirmDelete}
          onCancel={cancelDelete}
        />
      )}
      {extracting && (
        <ExtractDialog
          text={extracting.text}
          suggestedName={uniqueName(suggestSnippetName(extracting.text), new Set(snippetBodies.keys()))}
          onConfirm={confirmExtract}
          onCancel={cancelExtract}
        />
      )}
      <ToastView toast={toast} onDismiss={dismissToast} />
    </div>
  )
}
