import { useCallback, useRef } from 'react'
import type { EditorHandle, EditorSelection } from './Editor'

// Lets the app read and replace the editor's selection from commands and dialogs.
export function useEditorHandle() {
  const ref = useRef<EditorHandle>(null)
  const selection = useCallback(() => ref.current?.selection() ?? null, [])
  const replace = useCallback((range: EditorSelection, insert: string) => ref.current?.replace(range, insert) ?? false, [])
  const insert = useCallback((text: string) => ref.current?.insert(text) ?? false, [])
  const insertLine = useCallback((text: string) => ref.current?.insertLine(text) ?? false, [])
  const syncText = useCallback((key: string, body: string) => ref.current?.syncText(key, body), [])
  const toggleChecklist = useCallback(() => ref.current?.toggleChecklist(), [])
  const toggleComment = useCallback(() => ref.current?.toggleComment(), [])
  return { ref, selection, replace, insert, insertLine, syncText, toggleChecklist, toggleComment }
}
