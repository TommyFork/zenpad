import { Drawing, Canvas } from './Canvas'
import { bounds, colors, label, encode, decode, type Shape } from '../lib/board'
import { createRoot, type Root } from 'react-dom/client'
import { WidgetType, type EditorView } from '@codemirror/view'

function open(view: EditorView, from: number, initial: Shape[], length: number) {
  const dialog = document.createElement('dialog')
  dialog.className = 'zp-board-dialog'
  dialog.setAttribute('aria-label', 'Whiteboard')
  document.body.append(dialog)
  const root = createRoot(dialog)
  let doc = view.state.doc
  function save(items: Shape[]) {
    if (view.state.doc !== doc || !view.dom.isConnected) return false
    const to = from + length
    const insert = encode(items)
    length = insert.length
    view.dispatch({ changes: { from, to, insert }, selection: { anchor: from + insert.length } })
    doc = view.state.doc
    return true
  }
  root.render(<Canvas initial={initial} save={save} close={outline => {
    if (outline && view.state.doc === doc) view.dispatch({ changes: { from: doc.lineAt(from).to, insert: '\n' + outline } })
    dialog.close()
  }} />)
  dialog.onclose = () => {
    root.unmount()
    dialog.remove()
    if (view.state.doc === doc) {
      const line = doc.lineAt(from)
      const anchor = line.number < doc.lines ? line.to + 1 : line.to
      view.dispatch({ selection: { anchor }, scrollIntoView: true })
    }
    view.focus()
  }
  dialog.showModal()
}

class Board extends WidgetType {
  items: Shape[]
  roots = new WeakMap<HTMLElement, Root>()
  length: number
  constructor(items: Shape[], length: number) {
    super()
    this.length = length
    this.items = items
  }
  toDOM(view: EditorView) {
    const button = document.createElement('button')
    button.className = 'zp-preview'
    button.disabled = view.state.readOnly
    button.onclick = () => open(view, view.posAtDOM(button), this.items, this.length)
    const root = createRoot(button)
    this.roots.set(button, root)
    root.render(<><span>Whiteboard {view.state.readOnly ? '' : ' ↗'}</span>
      <svg viewBox={bounds(this.items).join(' ')}><Drawing items={this.items} /></svg></>)
    return button
  }
  destroy(dom: HTMLElement) {
    const root = this.roots.get(dom)
    queueMicrotask(() => root?.unmount())
  }
}

export function boardDecoration(encoded: string, length: number) {
  const items = decode(encoded)
  if (items) return new Board(items, length)
}

export function insertBoard(view: EditorView, from?: number, to?: number) {
  const { doc, selection: { main } } = view.state
  const line = doc.lineAt(main.to)
  const selected = from === undefined ? view.state.sliceDoc(main.from, main.to) : ''
  const items: Shape[] = selected.split('\n').filter(s => s.trim() && !s.startsWith('<!--zenboard:')).map((s,i) => ({
    tool: 'Sticky', color: colors[i % colors.length], x: i%3*222, y: Math.floor(i/3)*155, ...label(s.replace(/^\s*(?:[-*+] |\d+\. |#+ )/, '')),
  }))
  const start = from ?? line.to
  const prefix = from === undefined && line.length ? '\n' : ''
  const insert = prefix + encode(items) + '\n'
  view.dispatch({ changes: { from: start, to: to ?? start, insert }, selection: { anchor: start + insert.length }, scrollIntoView: true })
  open(view, start + prefix.length, items, insert.length - prefix.length - 1)
}
