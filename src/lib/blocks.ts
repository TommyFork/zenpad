import { syntaxTree } from '@codemirror/language'
import type { EditorState } from '@codemirror/state'

function headingLevel(state: EditorState, number: number) {
  const line = state.doc.line(number)
  const marker = syntaxTree(state).resolveInner(line.from, 1)
  return marker.name === 'HeaderMark' ? marker.to - marker.from : 0
}

export function block(state: EditorState, number: number) {
  const { doc, selection: { main } } = state
  const first = doc.lineAt(main.from).number
  const last = doc.lineAt(Math.max(main.from, main.to - 1)).number
  if (first !== last && first <= number && number <= last) return { start: first, end: last }
  const tree = syntaxTree(state)
  let node = tree.resolveInner(doc.line(number).from, 1)
  while (node.parent && node.name !== 'FencedCode') node = node.parent
  if (node.name === 'FencedCode') return { start: doc.lineAt(node.from).number, end: doc.lineAt(node.to).number }
  const level = headingLevel(state, number)
  let end = number
  if (level) {
    while (end < doc.lines) {
      const next = headingLevel(state, end + 1)
      if (next && next <= level) break
      end++
    }
  }
  return { start: number, end }
}

// Destination is the gap immediately before a line (lines + 1 means append).
export function move(state: EditorState, start: number, end: number, gap: number) {
  const { doc } = state
  if (gap < 1 || gap > doc.lines + 1 || (gap >= start && gap <= end + 1)) return null
  const a = doc.line(start).from
  const b = doc.line(end).to
  const text = doc.sliceString(a, b)
  const up = gap < start
  const from = up ? doc.line(gap).from : a
  const to = up ? b : doc.line(gap - 1).to
  const insert = up ? text + '\n' + doc.sliceString(from, a - 1) : doc.sliceString(b + 1, to) + '\n' + text
  const anchor = up ? from : to - text.length
  return { changes: { from, to, insert }, selection: { anchor, head: anchor + text.length }, scrollIntoView: true }
}

export function shift(state: EditorState, direction: number) {
  const { doc } = state
  const { start, end } = block(state, doc.lineAt(state.selection.main.from).number)
  const level = headingLevel(state, start)
  if (!level) return move(state, start, end, direction < 0 ? start - 1 : end + 2)

  // Only exchange sibling sections. Stop at a parent in either direction.
  for (let n = direction < 0 ? start - 1 : end + 1; n > 0 && n <= doc.lines; n += direction) {
    const other = headingLevel(state, n)
    if (!other || other > level) continue
    if (other < level) break
    return move(state, start, end, direction < 0 ? n : block(state, n).end + 1)
  }
  return null
}
