import type { EditorState } from '@codemirror/state'

export function emphasisChange(state: EditorState, mark: string) {
  const range = state.selection.main
  const raw = state.sliceDoc(range.from, range.to)
  const text = raw.trim()
  if (!text) return null
  const from = range.from + raw.indexOf(text)
  const to = from + text.length
  // In a run of three stars, one denotes italic and two denote bold.
  let stars = 0
  while (stars < 3 && from > stars && to + stars < state.doc.length &&
    state.sliceDoc(from - stars - 1, from - stars) === '*' &&
    state.sliceDoc(to + stars, to + stars + 1) === '*') stars++
  const n = mark.length
  const remove = n === 1 ? stars % 2 === 1 : stars >= 2
  const anchor = from + (remove ? -n : n)
  return {
    changes: remove ? { from: from - n, to: to + n, insert: text } : { from, to, insert: mark + text + mark },
    selection: { anchor, head: anchor + text.length },
  }
}
