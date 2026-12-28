import { useCallback, useEffect, useState } from 'react'
import type { SnippetSort } from './snippets'

export type Theme = 'system' | 'light' | 'dark'
export type EditorFont = 'serif' | 'sans' | 'mono'
export type Accent = 'lake' | 'sage' | 'clay' | 'plum' | 'graphite'
export type SidebarSection = 'favorites' | 'notes' | 'boards' | 'snippets'
export type NoteGrouping = 'none' | 'date'

export interface Settings {
  noteDays: number
  reviewedExpiration: boolean
  theme: Theme
  accent: Accent
  font: EditorFont
  sidebarOpen: boolean
  // Tints the text each snippet filled in when previewing a note.
  previewHighlights: boolean
  // Writes out the words on embedded whiteboards when copying a note, rather than leaving the boards out.
  copyBoardText: boolean
  collapsedSections: SidebarSection[]
  // Splits the Notes list under headings like Today, Yesterday, and Previous 7 days.
  noteGrouping: NoteGrouping
  // Date groups hidden in the Notes list, by label (e.g. "Yesterday").
  collapsedNoteGroups: string[]
  snippetSort: SnippetSort
  // Snippets whose nested snippets are shown in the sidebar, by id.
  expandedSnippets: string[]
}

const STORAGE_KEY = 'zenpad.settings'

const DEFAULT_SETTINGS: Settings = {
  noteDays: 30,
  reviewedExpiration: false,
  theme: 'system',
  accent: 'lake',
  font: 'serif',
  sidebarOpen: true,
  previewHighlights: true,
  copyBoardText: false,
  collapsedSections: [],
  noteGrouping: 'date',
  collapsedNoteGroups: [],
  snippetSort: 'name',
  expandedSnippets: [],
}

function readSettings(): Settings {
  try {
    const stored = localStorage.getItem(STORAGE_KEY)
    return stored ? { ...DEFAULT_SETTINGS, ...(JSON.parse(stored) as Partial<Settings>) } : DEFAULT_SETTINGS
  } catch (error) {
    console.warn('Zenpad: could not read settings, using defaults.', error)
    return DEFAULT_SETTINGS
  }
}

function writeSettings(settings: Settings): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(settings))
  } catch (error) {
    console.warn('Zenpad: could not save settings.', error)
  }
}

export function useSettings() {
  const [settings, setSettings] = useState(readSettings)

  useEffect(() => writeSettings(settings), [settings])

  const updateSettings = useCallback((changes: Partial<Settings>) => {
    setSettings((current) => ({ ...current, ...changes }))
  }, [])

  return [settings, updateSettings] as const
}

const LAST_OPENED_KEY = 'zenpad.lastOpened'

export function readLastOpened(): string | null {
  try {
    return localStorage.getItem(LAST_OPENED_KEY)
  } catch (error) {
    console.warn('Zenpad: could not read the last opened note.', error)
    return null
  }
}

export function writeLastOpened(key: string): void {
  try {
    localStorage.setItem(LAST_OPENED_KEY, key)
  } catch (error) {
    console.warn('Zenpad: could not remember the last opened note.', error)
  }
}

const OPEN_BLOCKS_KEY = 'zenpad.openBlocks'

// The folded blocks left open in each document, by document key, so they open the same way next time.
let openBlocks: Record<string, string[]> | null = null

function readAllOpenBlocks(): Record<string, string[]> {
  if (openBlocks) return openBlocks
  try {
    const stored = localStorage.getItem(OPEN_BLOCKS_KEY)
    openBlocks = stored ? (JSON.parse(stored) as Record<string, string[]>) : {}
  } catch (error) {
    console.warn('Zenpad: could not read which blocks were left open.', error)
    openBlocks = {}
  }
  return openBlocks
}

export function readOpenBlocks(key: string): string[] {
  const names = readAllOpenBlocks()[key]
  return Array.isArray(names) ? names : []
}

export function writeOpenBlocks(key: string, names: string[]): void {
  const all = readAllOpenBlocks()
  if ((all[key] ?? []).join('\n') === names.join('\n')) return
  // Only documents with something open are kept, so the list stays small.
  if (names.length === 0) delete all[key]
  else all[key] = names
  try {
    localStorage.setItem(OPEN_BLOCKS_KEY, JSON.stringify(all))
  } catch (error) {
    console.warn('Zenpad: could not remember which blocks were left open.', error)
  }
}
