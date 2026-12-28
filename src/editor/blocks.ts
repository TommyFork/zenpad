import { block, move, shift } from '../lib/blocks'
import { blockWrapping } from './noteVariables'
import type { CompletionContext } from '@codemirror/autocomplete'
import { Prec } from '@codemirror/state'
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
    ].filter(([name]) => name !== 'whiteboard' || context.state.facet(blockWrapping)).map(([name, detail, insert]) => ({
      label: '/' + name, detail,
      apply(view: EditorView, _: unknown, from: number, to: number) {
        if (name === 'whiteboard') return insertBoard(view, from, to)
        view.dispatch({ changes: { from, to, insert }, selection: { anchor: from + (name === 'code' ? 4 : insert.length) } })
      },
    })),
  }
}

function applyMove(view: EditorView, change: ReturnType<typeof move>) {
  if (change) {
    view.dispatch(change)
    view.focus()
  }
  return true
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
      if (gap) applyMove(view, move(view.state, start, end, gap))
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
  function leave(event: PointerEvent) {
    if (event.pointerType !== 'touch') hide()
  }
  function tap(event: PointerEvent) {
    if (event.pointerType === 'touch' && event.target !== grip) hover(event)
  }
  view.dom.addEventListener('pointerup', tap)
  view.dom.addEventListener('pointermove', hover)
  view.dom.addEventListener('pointerleave', leave)
  view.scrollDOM.addEventListener('scroll', hide)
  return {
    update(update) { if (update.docChanged) hide() },
    destroy() {
      view.dom.removeEventListener('pointermove', hover)
      view.dom.removeEventListener('pointerleave', leave)
      view.dom.removeEventListener('pointerup', tap)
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
  { key: 'Alt-ArrowUp', run: view => applyMove(view, shift(view.state, -1)) },
  { key: 'Alt-ArrowDown', run: view => applyMove(view, shift(view.state, 1)) },
]))]
