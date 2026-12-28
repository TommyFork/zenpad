import { syntaxTree } from '@codemirror/language'
import type { CompletionContext } from '@codemirror/autocomplete'
import { Prec, type EditorState } from '@codemirror/state'
import { EditorView, keymap, ViewPlugin } from '@codemirror/view'
import { insertBoard } from './whiteboard'

export function blockSource(context: CompletionContext) {
  const typed = context.matchBefore(/\/[a-z0-9]*/i)
  if (!typed || typed.from !== context.state.doc.lineAt(typed.from).from) return null
  return {
    from: typed.from,
    options: [
      ['whiteboard', 'Sketch ideas', ''],
      ['heading', 'Heading 1', '# '],
      ['h2', 'Heading 2', '## '],
      ['h3', 'Heading 3', '### '],
      ['bullet', 'Bulleted list', '- '],
      ['number', 'Numbered list', '1. '],
      ['task', 'Checklist', '- [ ] '],
      ['quote', 'Quotation', '> '],
      ['divider', 'Horizontal rule', '---\n'],
      ['code', 'Code block', '```\n\n```'],
    ].map(([name, detail, insert]) => ({
      label: '/' + name, detail,
      apply(view: EditorView, _: unknown, from: number, to: number) {
        if (name === 'whiteboard') return insertBoard(view, from, to)
        view.dispatch({ changes: { from, to, insert }, selection: { anchor: from + (name === 'code' ? 4 : insert.length) } })
      },
    })),
  }
}

function block(state: EditorState, number: number) {
  const { doc, selection: { main } } = state
  const first = doc.lineAt(main.from).number
  const last = doc.lineAt(Math.max(main.from, main.to - 1)).number
  if (first !== last && first <= number && number <= last) return { start: first, end: last }
  const tree = syntaxTree(state)
  let node = tree.resolveInner(doc.line(number).from, 1)
  while (node.parent && node.name !== 'FencedCode') node = node.parent
  if (node.name === 'FencedCode') return { start: doc.lineAt(node.from).number, end: doc.lineAt(node.to).number }
  const level = /^(#{1,6}) /.exec(doc.line(number).text)?.[1].length
  let end = number
  if (level) {
    while (end < doc.lines) {
      const next = /^(#{1,6}) /.exec(doc.line(end + 1).text)
      if (next && next[1].length <= level && tree.resolveInner(doc.line(end + 1).from, 1).name === 'HeaderMark') break
      end++
    }
  }
  return { start: number, end }
}

// Destination is the gap immediately before a line (lines + 1 means append).
function move(view: EditorView, start: number, end: number, gap: number) {
  const { doc } = view.state
  if (gap < 1 || gap > doc.lines + 1 || (gap >= start && gap <= end + 1)) return true
  const a = doc.line(start).from
  const b = doc.line(end).to
  const text = doc.sliceString(a, b)
  const up = gap < start
  const from = up ? doc.line(gap).from : a
  const to = up ? b : doc.line(gap - 1).to
  const insert = up ? text + '\n' + doc.sliceString(from, a - 1) : doc.sliceString(b + 1, to) + '\n' + text
  const anchor = up ? from : to - text.length
  view.dispatch({ changes: { from, to, insert }, selection: { anchor, head: anchor + text.length }, scrollIntoView: true })
  view.focus()
  return true
}

function shift(view: EditorView, direction: number) {
  const { state } = view
  const { start, end } = block(state, state.doc.lineAt(state.selection.main.from).number)
  let gap = direction < 0 ? start - 1 : end + 2
  const heading = /^(#{1,6}) /.exec(state.doc.line(start).text)
  if (heading && direction > 0 && end < state.doc.lines) gap = block(state, end + 1).end + 1
  if (heading && direction < 0) {
    while (gap > 1 && !state.doc.line(gap).text.startsWith(heading[0])) gap--
  }
  return move(view, start, end, gap)
}

const handles = ViewPlugin.define(view => {
  const grip = document.createElement('button')
  grip.className = 'zp-grip'
  grip.title = 'Drag to move · Click to select block'
  grip.setAttribute('aria-label', 'Move block')
  grip.tabIndex = -1
  grip.hidden = true
  const rule = document.createElement('div')
  rule.className = 'zp-drop'
  rule.hidden = true
  view.dom.append(grip, rule)
  let number = 1
  function hover(event: PointerEvent) {
    if (event.target === grip || grip.hasPointerCapture(event.pointerId)) return
    const line = (event.target as Element).closest('.cm-line')
    grip.hidden = !line
    if (!line) return
    number = view.state.doc.lineAt(view.posAtDOM(line)).number
    const rect = line.getBoundingClientRect()
    const parent = view.dom.getBoundingClientRect()
    grip.style.left = rect.left - parent.left - 30 + 'px'
    grip.style.top = rect.top - parent.top + 'px'
  }
  grip.onpointerdown = event => {
    event.preventDefault()
    grip.setPointerCapture(event.pointerId)
    const { doc } = view.state
    const { start, end } = block(view.state, number)
    let gap = 0
    grip.onpointermove = e => {
      if (Math.abs(e.clientY - event.clientY) < 4 && !gap) return
      const rect = view.contentDOM.getBoundingClientRect()
      const line = view.lineBlockAtHeight(e.clientY - view.documentTop)
      const after = e.clientY > view.documentTop + line.top + line.height / 2
      gap = doc.lineAt(line.from).number + Number(after)
      rule.hidden = false
      rule.style.cssText = 'left:' + rect.left + 'px;width:' + rect.width + 'px;top:' + (view.documentTop + (after ? line.bottom : line.top)) + 'px'
    }
    grip.onpointerup = () => {
      if (doc !== view.state.doc) return
      if (gap) move(view, start, end, gap)
      else {
        view.dispatch({ selection: { anchor: doc.line(start).from, head: doc.line(end).to } })
        view.focus()
      }
    }
    grip.onlostpointercapture = () => {
      grip.onpointermove = null
      rule.hidden = grip.hidden = true
    }
  }
  const hide = () => { grip.hidden = true }
  view.dom.addEventListener('pointermove', hover)
  view.dom.addEventListener('pointerleave', hide)
  view.scrollDOM.addEventListener('scroll', hide)
  return {
    update(update) { if (update.docChanged) hide() },
    destroy() {
      view.dom.removeEventListener('pointermove', hover)
      view.dom.removeEventListener('pointerleave', hide)
      view.scrollDOM.removeEventListener('scroll', hide)
      grip.remove()
      rule.remove()
    },
  }
})

export const blocks = [handles, Prec.highest(keymap.of([
  { key: 'Mod-Shift-d', run(view) {
    const { state } = view
    const { start, end } = block(state, state.doc.lineAt(state.selection.main.from).number)
    const from = state.doc.line(start).from
    const to = state.doc.line(end).to
    const insert = '\n' + state.sliceDoc(from, to)
    view.dispatch({ changes: { from: to, insert }, selection: { anchor: to + 1, head: to + insert.length }, scrollIntoView: true })
    return true
  } },
  { key: 'Alt-ArrowUp', run: view => shift(view, -1) },
  { key: 'Alt-ArrowDown', run: view => shift(view, 1) },
]))]
