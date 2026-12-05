import { syntaxTree } from '@codemirror/language'
import { Prec, StateEffect, StateField, type ChangeSpec, type EditorState, type Line, type Range } from '@codemirror/state'
import { Decoration, EditorView, keymap, ViewPlugin, type ViewUpdate } from '@codemirror/view'
import { emptyListMarker, firstListMarker, listItems, markerKind, nextListMarker, type ListItem } from '../lib/lists'
import { parseTaskLine } from '../lib/tasks'

const listFormatting = ViewPlugin.fromClass(class {
  items
  decorations

  constructor(view: EditorView) {
    this.items = listItems(view.state.doc.toString())
    this.decorations = this.buildDecorations(view.state)
  }

  update(update: ViewUpdate) {
    if (!update.docChanged) return
    this.items = listItems(update.state.doc.toString())
    this.decorations = this.buildDecorations(update.state)
  }

  buildDecorations(state: EditorState) {
    const ranges: Range<Decoration>[] = []
    for (const [index, item] of this.items) {
      const line = state.doc.line(index + 1)
      if (item.padding) {
        ranges.push(Decoration.line({
          class: 'cm-list-indent',
          attributes: { style: `--list-indent: ${item.padding}ch` },
        }).range(line.from))
      }
      if (!parseTaskLine(line.text)) {
        const from = line.from + item.markerFrom
        ranges.push(Decoration.mark({ class: 'cm-list-marker' }).range(from, from + item.marker.length))
      }
    }
    return Decoration.set(ranges)
  }
}, { decorations: (plugin) => plugin.decorations })

const setFreshListLine = StateEffect.define<number | null>()
const freshListLine = StateField.define<number | null>({
  create: () => null,
  update(from, transaction) {
    for (const effect of transaction.effects) {
      if (effect.is(setFreshListLine)) return effect.value
    }
    if (from === null) return null
    from = transaction.changes.mapPos(from, -1)
    return transaction.newDoc.lineAt(transaction.newSelection.main.head).from === from ? from : null
  },
})

function continueList(view: EditorView): boolean {
  const { state } = view
  const { main, ranges } = state.selection
  if (state.readOnly || !main.empty || ranges.length !== 1) return false
  const line = state.doc.lineAt(main.head)
  const item = view.plugin(listFormatting)?.items.get(line.number - 1)
  if (!item) return false
  const from = line.from + item.markerFrom
  const task = parseTaskLine(line.text)
  const textFrom = task?.textFrom ?? item.textFrom
  if (main.head < line.from + textFrom) return false
  const empty = !line.text.slice(textFrom).trim()
  if (empty && item.parent !== undefined) return changeListLevel(view, -1)
  // Let Markdown handle splitting existing items.
  if (!empty && main.head !== line.to && !item.padding && syntaxTree(state).resolveInner(from, 1).name === 'ListMark') return false
  const marker = nextListMarker(item.marker)
  const insert = empty ? '' : state.lineBreak + (marker ? `${item.indent}${marker} ${task ? '[ ] ' : ''}` : '')
  const start = empty ? line.from : main.head
  view.dispatch({
    changes: { from: start, to: empty ? line.to : main.head, insert },
    selection: { anchor: start + insert.length },
    effects: setFreshListLine.of(!empty && marker && main.head === line.to ? start + 1 : null),
    scrollIntoView: true,
    userEvent: 'input',
  })
  return true
}

function deleteFreshMarker(view: EditorView): boolean {
  const { state } = view
  const { main, ranges } = state.selection
  if (state.readOnly || !main.empty || ranges.length !== 1) return false
  const line = state.doc.lineAt(main.head)
  if (state.field(freshListLine) !== line.from || main.head !== line.to) return false
  const task = parseTaskLine(line.text)
  if (task ? line.text.slice(task.textFrom).trim() : !emptyListMarker(line.text)) return false
  const indent = /^[ \t]*/.exec(line.text)![0]
  const from = line.from + indent.length
  view.dispatch({
    changes: { from, to: line.to },
    selection: { anchor: from },
    userEvent: 'delete.backward',
  })
  return true
}

const nestWithNewMarker = EditorView.inputHandler.of((view, from, to, text, defaultInsert) => {
  const { state } = view
  if (state.readOnly || view.composing || state.selection.ranges.length !== 1) return false
  const line = state.doc.lineAt(from)
  if (state.field(freshListLine) !== line.from || line.number === 1 || to > line.to) return false
  const updated = line.text.slice(0, from - line.from) + text + line.text.slice(to - line.from)
  const marker = emptyListMarker(updated)
  if (!marker || !defaultInsert().isUserEvent('input.type')) return false
  const previous = view.plugin(listFormatting)?.items.get(line.number - 2)
  if (!previous || markerKind(previous.marker) === markerKind(marker)) return false

  const insert = childIndent(previous) + updated.trimStart()
  view.dispatch({
    changes: { from: line.from, to: line.to, insert },
    selection: { anchor: line.from + insert.length },
    effects: setFreshListLine.of(null),
    scrollIntoView: true,
    userEvent: 'input.type',
  })
  return true
})

function childIndent(item: ListItem) {
  const width = Math.max(item.marker.length + 1, item.textFrom - item.markerFrom)
  return ' '.repeat(item.visualColumn + width)
}

function changeListLevel(view: EditorView, direction: -1 | 1): boolean {
  const { state } = view
  const { main, ranges } = state.selection
  if (state.readOnly || ranges.length !== 1) return false
  const line = state.doc.lineAt(main.head)
  if (state.doc.lineAt(main.anchor).number !== line.number) return false
  const items = view.plugin(listFormatting)?.items
  const index = line.number - 1
  const current = items?.get(index)
  const fresh = state.field(freshListLine) === line.from
  const item = current ?? (fresh && !line.text.trim() ? items?.get(index - 1) : undefined)
  if (!items || !item) return false

  let targetIndex: number | undefined = item.parent
  let indent: string
  let column: number
  let marker: string | null
  if (direction === -1) {
    if (targetIndex === undefined) return true
    const parent = items.get(targetIndex)!
    indent = parent.indent
    column = parent.visualColumn
    marker = nextListMarker(parent.marker)
  } else {
    let siblingIndex: number | undefined = index - 1
    let childIndex: number | undefined
    // The preceding line may be deep inside the previous sibling's children.
    while (siblingIndex !== undefined && items.has(siblingIndex) && items.get(siblingIndex)!.parent !== item.parent) {
      childIndex = siblingIndex
      siblingIndex = items.get(siblingIndex)!.parent
    }
    if (siblingIndex === undefined || siblingIndex === item.parent) return true
    const sibling = items.get(siblingIndex)
    if (!sibling) return true
    const child = childIndex === undefined ? undefined : items.get(childIndex)
    targetIndex = childIndex ?? siblingIndex
    indent = child?.indent ?? childIndent(sibling)
    column = child?.visualColumn ?? indent.length
    marker = child ? nextListMarker(child.marker) : firstListMarker(sibling.marker)
  }
  if (!marker) return true

  const task = parseTaskLine(line.text)
  const textFrom = current ? task?.textFrom ?? current.textFrom : line.length
  const targetTask = parseTaskLine(state.doc.line(targetIndex + 1).text)
  const box = task?.checked ? '[x] ' : task || targetTask ? '[ ] ' : ''
  const descendants = current ? moveDescendants(state, items, index, column, marker) : []
  return replaceListPrefix(view, line, textFrom, `${indent}${marker} ${box}`, fresh, descendants)
}

function moveDescendants(state: EditorState, items: Map<number, ListItem>, root: number, column: number, marker: string): ChangeSpec[] {
  const changes: ChangeSpec[] = []
  const childColumns = new Map([[root, column + marker.length + 1]])
  const shift = column - items.get(root)!.visualColumn
  for (let index = root + 1; ; index++) {
    const item = items.get(index)
    if (item?.parent === undefined) break
    const parentChildColumn = childColumns.get(item.parent)
    if (parentChildColumn === undefined) break
    const nextColumn = Math.max(parentChildColumn, item.visualColumn + shift)
    childColumns.set(index, nextColumn + item.marker.length + 1)
    const line = state.doc.line(index + 1)
    const indent = ' '.repeat(nextColumn)
    if (indent !== line.text.slice(0, item.markerFrom)) {
      changes.push({ from: line.from, to: line.from + item.markerFrom, insert: indent })
    }
  }
  return changes
}

function replaceListPrefix(view: EditorView, line: Line, width: number, insert: string, fresh: boolean, descendants: ChangeSpec[]) {
  const { anchor, head } = view.state.selection.main
  const map = (pos: number) => line.from + insert.length + Math.max(0, pos - line.from - width)
  view.dispatch({
    changes: [{ from: line.from, to: line.from + width, insert }, ...descendants],
    selection: { anchor: map(anchor), head: map(head) },
    effects: setFreshListLine.of(fresh ? line.from : null),
    scrollIntoView: true,
    userEvent: 'input',
  })
  return true
}

export const listEditing = [listFormatting, freshListLine, nestWithNewMarker, Prec.highest(keymap.of([
  { key: 'Enter', run: continueList },
  { key: 'Backspace', run: deleteFreshMarker },
  { key: 'Tab', run: (view) => changeListLevel(view, 1) },
  { key: 'Shift-Tab', run: (view) => changeListLevel(view, -1) },
]))]
export const listPreview = listFormatting
