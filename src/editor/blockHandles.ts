import { isolateHistory } from '@codemirror/commands'
import { foldEffect } from '@codemirror/language'
import { EditorSelection, Prec, StateEffect, StateField, type Text } from '@codemirror/state'
import { Decoration, EditorView, keymap, ViewPlugin, type DecorationSet, type ViewUpdate } from '@codemirror/view'
import { blockAt, blocksBetween, dropTarget, moveBlock, stepTarget, unitAt, type DropTarget, type LineRange } from '../lib/blocks'
import { foldsWithin } from './noteVariables'

const DRAG_THRESHOLD = 4
const HANDLE_GAP = 6
const SCROLL_EDGE = 60
const SCROLL_STEP = 14

let cachedDoc: Text | null = null
let cachedLines: readonly string[] = []

function linesOf(doc: Text): readonly string[] {
  if (doc !== cachedDoc) {
    cachedDoc = doc
    cachedLines = doc.toJSON()
  }
  return cachedLines
}

function applyMove(view: EditorView, block: LineRange, target: DropTarget): boolean {
  const { state } = view
  const move = moveBlock(linesOf(state.doc), block, target)
  if (!move) return false
  const from = state.doc.line(block.from + 1).from
  const to = state.doc.line(block.to + 1).to
  const folds = foldsWithin(state, from, to)
  const changes = state.changes(move.changes)
  const newDoc = changes.apply(state.doc)
  const start = newDoc.line(move.lines.from + 1).from
  const end = newDoc.line(move.lines.to + 1).to
  // Changing list level changes the length of every line, so positions are only exact when it stays the same.
  const sameText = newDoc.sliceString(start, end) === state.sliceDoc(from, to)
  const follow = (pos: number) => {
    if (pos < from || pos > to) return changes.mapPos(pos, 1)
    const line = state.doc.lineAt(pos)
    const moved = newDoc.line(move.lines.from + line.number - block.from)
    return Math.max(moved.from, moved.to - (line.to - pos))
  }
  const { anchor, head } = state.selection.main
  view.dispatch({
    changes,
    selection: EditorSelection.single(follow(anchor), follow(head)),
    effects: sameText ? folds.map((fold) => foldEffect.of({ from: start + fold.from, to: start + fold.to })) : [],
    scrollIntoView: true,
    // Each move is undone on its own.
    annotations: isolateHistory.of('full'),
    userEvent: 'move.line',
  })
  return true
}

function stepBlock(view: EditorView, direction: -1 | 1): boolean {
  const { state } = view
  if (state.readOnly) return false
  const lines = linesOf(state.doc)
  const { from, to, empty } = state.selection.main
  const last = state.doc.lineAt(to)
  // A selection that ends at the start of a line doesn't take that line.
  const lastLine = !empty && to === last.from ? last.number - 2 : last.number - 1
  const block = blocksBetween(lines, state.doc.lineAt(from).number - 1, lastLine)
  const target = block && stepTarget(lines, block, direction)
  if (block && target) applyMove(view, block, target)
  return true
}

const setDragged = StateEffect.define<LineRange | null>()
const draggedLine = Decoration.line({ class: 'cm-dragged-line' })
const draggedField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(decorations, transaction) {
    if (transaction.docChanged) return Decoration.none
    for (const effect of transaction.effects) {
      if (!effect.is(setDragged)) continue
      if (!effect.value) return Decoration.none
      const { from, to } = effect.value
      const lines = Array.from({ length: to - from + 1 }, (_, index) => transaction.state.doc.line(from + index + 1).from)
      return Decoration.set(lines.map((pos) => draggedLine.range(pos)))
    }
    return decorations
  },
  provide: (field) => EditorView.decorations.from(field),
})

interface Drag {
  block: LineRange
  startX: number
  startY: number
  moving: boolean
  target: DropTarget | null
}

const blockHandle = ViewPlugin.fromClass(
  class {
    readonly view: EditorView
    readonly handle: HTMLButtonElement
    readonly indicator: HTMLDivElement
    block: LineRange | null = null
    drag: Drag | null = null
    pointerY = 0
    scrollFrame = 0

    constructor(view: EditorView) {
      this.view = view
      this.handle = document.createElement('button')
      this.handle.type = 'button'
      this.handle.className = 'cm-block-handle'
      this.handle.tabIndex = -1
      this.handle.title = 'Drag to move. Click to select.'
      this.handle.setAttribute('aria-label', 'Move block')
      this.indicator = document.createElement('div')
      this.indicator.className = 'cm-drop-indicator'
      view.scrollDOM.append(this.handle, this.indicator)

      this.handle.addEventListener('pointerdown', this.startDrag)
      this.handle.addEventListener('pointermove', this.continueDrag)
      this.handle.addEventListener('pointerup', this.finishDrag)
      this.handle.addEventListener('pointercancel', this.cancelDrag)
      view.scrollDOM.addEventListener('pointermove', this.follow)
      view.scrollDOM.addEventListener('pointerleave', this.leave)
      view.contentDOM.addEventListener('keydown', this.hide)
      window.addEventListener('keydown', this.cancelOnEscape, true)
    }

    update(update: ViewUpdate) {
      if (update.docChanged) {
        this.cancelDrag()
        this.hide()
      }
      // Touch screens have nothing to hover with, so the handle sits beside the cursor instead.
      if ((update.selectionSet || update.focusChanged) && !this.drag && window.matchMedia('(hover: none)').matches) {
        const { state } = update
        const line = state.doc.lineAt(state.selection.main.head).number - 1
        this.show(update.view.hasFocus ? blockAt(linesOf(state.doc), line) : null)
      }
    }

    destroy() {
      this.stopScrolling()
      this.handle.remove()
      this.indicator.remove()
      this.view.scrollDOM.removeEventListener('pointermove', this.follow)
      this.view.scrollDOM.removeEventListener('pointerleave', this.leave)
      this.view.contentDOM.removeEventListener('keydown', this.hide)
      window.removeEventListener('keydown', this.cancelOnEscape, true)
    }

    hide = () => {
      if (this.drag) return
      this.block = null
      this.handle.classList.remove('is-visible')
    }

    leave = (event: PointerEvent) => {
      if (event.pointerType === 'mouse') this.hide()
    }

    // The line under a height on the page, counting a folded block as its first line.
    lineAtHeight(clientY: number) {
      const block = this.view.lineBlockAtHeight(clientY - this.view.documentTop)
      return { index: this.view.state.doc.lineAt(block.from).number - 1, top: block.top, bottom: block.bottom }
    }

    follow = (event: PointerEvent) => {
      if (this.drag || event.pointerType !== 'mouse' || event.target === this.handle) return
      // Dragging out a text selection isn't the time to offer a handle.
      if (event.buttons) return this.hide()
      const { index, bottom } = this.lineAtHeight(event.clientY)
      const below = event.clientY - this.view.documentTop > bottom
      const block = below ? null : blockAt(linesOf(this.view.state.doc), index)
      if (block?.from === this.block?.from && block?.to === this.block?.to) return
      this.show(block)
    }

    show(block: LineRange | null) {
      if (!block) return this.hide()
      this.block = block
      this.view.requestMeasure({
        key: this.handle,
        read: (view) => {
          if (block.to >= view.state.doc.lines) return null
          const line = view.state.doc.line(block.from + 1)
          const box = view.scrollDOM.getBoundingClientRect()
          const lineBox = view.lineBlockAt(line.from)
          const text = view.coordsAtPos(line.from, 1)
          const top = lineBox.top + view.documentTop
          // Centered on the first row of text. Cards and other widgets have none, so it goes near their top.
          const middle = text && text.bottom - text.top < 80 ? (text.top + text.bottom) / 2 : top + 22
          return {
            top: middle - box.top + view.scrollDOM.scrollTop,
            left: view.contentDOM.getBoundingClientRect().left - box.left + view.scrollDOM.scrollLeft,
          }
        },
        write: (place) => {
          if (!place || this.block !== block) return
          this.handle.style.top = `${place.top}px`
          this.handle.style.left = `${Math.max(0, place.left - this.handle.offsetWidth - HANDLE_GAP)}px`
          this.handle.classList.add('is-visible')
        },
      })
    }

    startDrag = (event: PointerEvent) => {
      if (event.button !== 0 || !this.block) return
      event.preventDefault()
      this.handle.setPointerCapture(event.pointerId)
      this.drag = { block: this.block, startX: event.clientX, startY: event.clientY, moving: false, target: null }
    }

    continueDrag = (event: PointerEvent) => {
      const { drag, view } = this
      if (!drag) return
      this.pointerY = event.clientY
      if (!drag.moving) {
        if (Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) < DRAG_THRESHOLD) return
        drag.moving = true
        view.dom.classList.add('cm-dragging-block')
        view.dispatch({ effects: setDragged.of(drag.block) })
        this.scrollFrame = requestAnimationFrame(this.scrollAtEdges)
      }
      this.aim()
    }

    // Finds where the block would land and draws the line there.
    aim() {
      const { drag, view } = this
      if (!drag) return
      const lines = linesOf(view.state.doc)
      const { index, top, bottom } = this.lineAtHeight(this.pointerY)
      const unit = unitAt(lines, index)
      const whole = unit.to > unit.from
      const unitTop = whole ? view.lineBlockAt(view.state.doc.line(unit.from + 1).from).top : top
      const unitBottom = whole ? view.lineBlockAt(view.state.doc.line(unit.to + 1).from).bottom : bottom
      const side = this.pointerY - view.documentTop < (unitTop + unitBottom) / 2 ? 'before' : 'after'
      const target = dropTarget(lines, index, side, drag.block)
      drag.target = target && moveBlock(lines, drag.block, target) ? target : null
      this.indicator.classList.toggle('is-visible', drag.target !== null)
      if (!drag.target) return

      const { at, levelOf } = drag.target
      const edge =
        drag.target.side === 'before'
          ? view.lineBlockAt(view.state.doc.line(at + 1).from).top
          : view.lineBlockAt(view.state.doc.line(at).from).bottom
      const box = view.scrollDOM.getBoundingClientRect()
      const content = view.contentDOM.getBoundingClientRect()
      const level = view.state.doc.line(levelOf + 1)
      const indent = /^[ \t]*/.exec(level.text)![0].length
      const left = (indent ? view.coordsAtPos(level.from + indent, 1)?.left : undefined) ?? content.left
      this.indicator.style.top = `${edge + view.documentTop - box.top + view.scrollDOM.scrollTop}px`
      this.indicator.style.left = `${left - box.left + view.scrollDOM.scrollLeft}px`
      this.indicator.style.width = `${content.right - left}px`
    }

    scrollAtEdges = () => {
      const { top, bottom } = this.view.scrollDOM.getBoundingClientRect()
      const step = this.pointerY < top + SCROLL_EDGE ? -SCROLL_STEP : this.pointerY > bottom - SCROLL_EDGE ? SCROLL_STEP : 0
      if (step) {
        this.view.scrollDOM.scrollTop += step
        this.aim()
      }
      this.scrollFrame = requestAnimationFrame(this.scrollAtEdges)
    }

    stopScrolling() {
      cancelAnimationFrame(this.scrollFrame)
      this.scrollFrame = 0
    }

    endDrag(): Drag | null {
      const { drag } = this
      this.drag = null
      this.stopScrolling()
      this.indicator.classList.remove('is-visible')
      this.view.dom.classList.remove('cm-dragging-block')
      return drag
    }

    finishDrag = () => {
      const { view } = this
      const drag = this.endDrag()
      if (!drag) return
      if (drag.moving) {
        view.dispatch({ effects: setDragged.of(null) })
        if (drag.target) applyMove(view, drag.block, drag.target)
      } else {
        const { doc } = view.state
        view.dispatch({ selection: { anchor: doc.line(drag.block.from + 1).from, head: doc.line(drag.block.to + 1).to } })
      }
      view.focus()
    }

    cancelDrag = () => {
      if (!this.endDrag()?.moving) return
      // An edit can cancel a drag, and the view can't be dispatched to in the middle of one.
      queueMicrotask(() => this.view.dispatch({ effects: setDragged.of(null) }))
    }

    cancelOnEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || !this.drag) return
      event.preventDefault()
      event.stopPropagation()
      this.cancelDrag()
    }
  },
)

// A handle in the margin that drags the block beside it, and ⌥ ↑ / ⌥ ↓ to do the same from the keyboard.
export const blockHandles = [
  draggedField,
  blockHandle,
  Prec.high(
    keymap.of([
      { key: 'Alt-ArrowUp', run: (view) => stepBlock(view, -1) },
      { key: 'Alt-ArrowDown', run: (view) => stepBlock(view, 1) },
    ]),
  ),
]
