import { blockWrapping } from './noteVariables'
import { Drawing, Canvas } from './Canvas'
import { bounds, colors, label, encode, decode, type Shape } from '../lib/board'
import { createRoot, type Root } from 'react-dom/client'
import { WidgetType, type EditorView } from '@codemirror/view'

function open(view: EditorView, from: number, initial: Shape[], length: number) {
  const dialog = document.createElement('dialog')
  dialog.className = 'zp-board-dialog'
  dialog.setAttribute('aria-label', 'Whiteboard')
  document.body.append(dialog)
  const host = document.createElement('div')
  host.style.height = '100%'
  dialog.append(host)
  const root = createRoot(host)
  let doc = view.state.doc
  let pending: Shape[] | undefined
  let timer: number | undefined
  const warning = document.createElement('p')
  warning.setAttribute('role', 'alert')
  warning.className = 'zp-board-warning'
  function flush() {
    window.clearTimeout(timer)
    if (!pending) return true
    if (view.state.doc !== doc || !view.dom.isConnected) {
      warning.textContent = 'The note changed. Save your drawing as SVG before closing.'
      dialog.append(warning)
      return false
    }
    const insert = encode(pending)
    pending = undefined
    view.dispatch({ changes: { from, to: from + length, insert }, selection: { anchor: from + insert.length } })
    length = insert.length
    doc = view.state.doc
    return true
  }
  // Batch strokes into one note edit. Flush before the app's autosave listeners.
  function save(items: Shape[]) {
    pending = items
    window.clearTimeout(timer)
    timer = window.setTimeout(flush, 800)
  }
  function close(outline?: string) {
    if (!flush() && !window.confirm('Close without saving the latest drawing changes?')) return
    if (outline && view.state.doc === doc) view.dispatch({ changes: { from: doc.lineAt(from).to, insert: '\n' + outline } })
    dialog.close()
  }
  window.addEventListener('pagehide', flush, true)
  document.addEventListener('visibilitychange', flush, true)
  root.render(<Canvas initial={initial} save={save} close={close} />)
  dialog.oncancel = event => {
    event.preventDefault()
    close()
  }
  dialog.onclose = () => {
    window.removeEventListener('pagehide', flush, true)
    document.removeEventListener('visibilitychange', flush, true)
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
  if (!view.state.facet(blockWrapping)) return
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
