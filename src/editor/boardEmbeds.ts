import { Prec, StateEffect, StateField, type EditorState } from '@codemirror/state'
import { Decoration, EditorView, keymap, WidgetType, type DecorationSet } from '@codemirror/view'
import { boardEmbeds as findEmbeds } from '../lib/boards'
import type { Board } from '../lib/db'

export type BoardSummary = Pick<Board, 'id' | 'title' | 'preview'>

export const setBoards = StateEffect.define<readonly BoardSummary[]>()

export const boardsField = StateField.define<readonly BoardSummary[]>({
  create: () => [],
  update(boards, transaction) {
    for (const effect of transaction.effects) if (effect.is(setBoards)) return effect.value
    return boards
  },
})

class BoardCard extends WidgetType {
  readonly title: string
  readonly board: BoardSummary | undefined
  readonly selected: boolean
  readonly onOpen: (id: string) => void

  constructor(title: string, board: BoardSummary | undefined, selected: boolean, onOpen: (id: string) => void) {
    super()
    this.title = title
    this.board = board
    this.selected = selected
    this.onOpen = onOpen
  }

  eq(other: BoardCard) {
    return (
      other.selected === this.selected &&
      other.title === this.title &&
      other.board?.id === this.board?.id &&
      other.board?.title === this.board?.title &&
      other.board?.preview === this.board?.preview
    )
  }

  get estimatedHeight() {
    return this.board?.preview ? 280 : 90
  }

  toDOM(view: EditorView) {
    const { board, onOpen } = this
    // The space around the card is padding on a wrapper, since the editor doesn't measure margins.
    const wrapper = document.createElement('div')
    wrapper.className = 'cm-board'
    const card = document.createElement('button')
    card.type = 'button'
    card.className = `cm-board-card${this.selected ? ' is-selected' : ''}`
    const title = document.createElement('span')
    title.className = 'cm-board-title'
    if (board) {
      title.textContent = board.title
      card.title = 'Open whiteboard'
      card.setAttribute('aria-label', `Open whiteboard ${board.title}`)
      card.addEventListener('click', () => onOpen(board.id))
      if (board.preview) {
        const image = document.createElement('img')
        image.src = board.preview
        image.alt = ''
        image.draggable = false
        image.addEventListener('load', () => view.requestMeasure())
        card.append(image)
      } else {
        card.classList.add('is-empty')
      }
    } else {
      card.classList.add('is-missing')
      card.disabled = true
      title.textContent = `“${this.title}” was deleted. Restore it from Recently Deleted.`
    }
    card.append(title)
    wrapper.append(card)
    return wrapper
  }

  ignoreEvent() {
    return true
  }
}

function buildDecorations(state: EditorState, onOpen: (id: string) => void): DecorationSet {
  const boards = new Map(state.field(boardsField).map((board) => [board.id, board]))
  const { from, to } = state.selection.main
  return Decoration.set(
    [...findEmbeds(state.doc.toString())].map(([index, { id, title }]) => {
      const line = state.doc.line(index + 1)
      const selected = from <= line.from && to >= line.to
      return Decoration.replace({ widget: new BoardCard(title, boards.get(id), selected, onOpen), block: true }).range(line.from, line.to)
    }),
  )
}

// Next to a card, Backspace and Delete select it first, so one stray key can't take a board out of the note.
function selectCard(view: EditorView, direction: -1 | 1): boolean {
  const { doc, selection } = view.state
  if (!selection.main.empty || selection.ranges.length > 1) return false
  const line = doc.lineAt(selection.main.head)
  if (selection.main.head !== (direction === -1 ? line.from : line.to)) return false
  const neighbor = line.number + direction
  const embeds = findEmbeds(doc.toString())
  // The cursor can also sit on the card itself.
  const target = embeds.has(line.number - 1) ? line : neighbor >= 1 && neighbor <= doc.lines && embeds.has(neighbor - 1) ? doc.line(neighbor) : null
  if (!target) return false
  view.dispatch({ selection: { anchor: target.from, head: target.to }, scrollIntoView: true, userEvent: 'select' })
  return true
}

// Shows each embedded whiteboard as a card with a picture of it.
export function boardEmbeds(onOpen: (id: string) => void) {
  const cards = StateField.define<DecorationSet>({
    create: (state) => buildDecorations(state, onOpen),
    update(decorations, transaction) {
      const changed = transaction.docChanged || transaction.selection || transaction.effects.some((effect) => effect.is(setBoards))
      return changed ? buildDecorations(transaction.state, onOpen) : decorations
    },
    provide: (field) => [
      EditorView.decorations.from(field),
      EditorView.atomicRanges.of((view) => view.state.field(field, false) ?? Decoration.none),
    ],
  })
  return [
    boardsField,
    cards,
    // Ahead of the list and Markdown keys, which also use Backspace.
    Prec.highest(
      keymap.of([
        { key: 'Backspace', run: (view) => selectCard(view, -1) },
        { key: 'Delete', run: (view) => selectCard(view, 1) },
      ]),
    ),
  ]
}
