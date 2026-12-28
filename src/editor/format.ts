import { boardPattern } from '../lib/board'
import { syntaxTree } from '@codemirror/language'
import { Prec, StateField, type EditorState, type Range } from '@codemirror/state'
import { Decoration, EditorView, keymap, WidgetType } from '@codemirror/view'
import TurndownService from 'turndown'
import { parseTaskLine } from '../lib/tasks'
import { boardDecoration } from './whiteboard'

class Bullet extends WidgetType {
  toDOM() {
    const dot = document.createElement('span')
    dot.textContent = '•'
    dot.className = 'cm-list-marker'
    return dot
  }
}

function render(state: EditorState, previous?: Map<string, WidgetType>) {
  const boards = new Map<string, WidgetType>()
  const ranges: Range<Decoration>[] = []
  function hide(from: number, to: number, widget?: WidgetType) {
    if (to > from) ranges.push(Decoration.replace({ widget }).range(from, to))
  }
  const tree = syntaxTree(state)
  tree.iterate({
    enter({ name, from, to, node }) {
      const line = state.doc.lineAt(from)
      const afterSpace = to + Number(state.sliceDoc(to, to + 1) === ' ')
      switch (name) {
        case 'HeaderMark':
        case 'QuoteMark':
          hide(from, afterSpace)
          if (name === 'QuoteMark') ranges.push(Decoration.line({ class: 'zp-quote' }).range(line.from))
          break
        case 'ListMark':
          if (!parseTaskLine(line.text) && /^[-+*]$/.test(state.sliceDoc(from, to))) hide(from, to, new Bullet())
          break
        case 'EmphasisMark':
        case 'StrikethroughMark':
        case 'CodeMark':
        case 'CodeInfo':
          hide(from, to)
          break
        case 'FencedCode':
          for (let i = line.number; i <= state.doc.lineAt(to).number; i++) {
            ranges.push(Decoration.line({ class: 'zp-code' }).range(state.doc.line(i).from))
          }
          break
        case 'HorizontalRule':
          ranges.push(Decoration.line({ class: 'zp-rule' }).range(line.from))
          hide(from, to)
          break
        case 'Link': {
          const url = node.getChild('URL')
          const end = node.firstChild?.nextSibling
          let close = end
          while (close && close.name !== 'LinkMark') close = close.nextSibling
          if (url && close && line.to >= to && close.from > from + 1) {
            hide(from, from + 1)
            hide(close.from, to)
            ranges.push(Decoration.mark({ class: 'zp-link', attributes: { title: state.sliceDoc(url.from, url.to) } }).range(from + 1, close.from))
          }
        }
      }
    },
  })
  for (const match of state.doc.toString().matchAll(boardPattern)) {
    // Reuse decoded drawings while typing elsewhere in the note.
    const widget = previous?.get(match[0]) ?? boardDecoration(match[1], match[0].length)
    if (widget) {
      boards.set(match[0], widget)
      hide(match.index, match.index + match[0].length, widget)
    }
  }
  return {
    boards,
    decorations: Decoration.set(ranges, true),
    atomic: Decoration.set(ranges.filter(r => r.from < r.to && !r.value.spec.class), true),
  }
}

const formatted = StateField.define({
  create: render,
  update(value, tr) {
    return tr.docChanged || syntaxTree(tr.startState) !== syntaxTree(tr.state) ? render(tr.state, value.boards) : value
  },
  provide: field => [EditorView.decorations.from(field, value => value.decorations), EditorView.atomicRanges.of(view => view.state.field(field).atomic)],
})

const converter = new TurndownService({ headingStyle: 'atx', bulletListMarker: '-', codeBlockStyle: 'fenced', emDelimiter: '*' })
converter.remove(['script', 'style', 'iframe', 'object'])
converter.addRule('strike', { filter: node => ['S','DEL','STRIKE'].includes(node.nodeName), replacement: text => '~~' + text + '~~' })
converter.addRule('styled', {
  filter: ['span', 'b'],
  replacement(text, node) {
    const style = (node as HTMLElement).style
    if (!text.trim()) return text
    if (style.fontStyle === 'italic') text = '*' + text + '*'
    if (style.fontWeight === 'bold' || Number(style.fontWeight) >= 600 || (node.nodeName === 'B' && !style.fontWeight)) text = '**' + text + '**'
    return text
  },
})

export function wrap(view: EditorView, mark: string) {
  const { from, to, empty } = view.state.selection.main
  if (empty) return false
  const text = view.state.sliceDoc(from, to)
  const n = mark.length
  const remove = from >= n && view.state.sliceDoc(from - n, from) === mark && view.state.sliceDoc(to, to + n) === mark
  const anchor = from + (remove ? -n : n)
  view.dispatch({
    changes: remove ? { from: from - n, to: to + n, insert: text } : { from, to, insert: mark + text + mark },
    selection: { anchor, head: anchor + text.length },
  })
  view.focus()
  return true
}

export const formatting = [
  formatted,
  EditorView.domEventHandlers({
    click(event) {
      const link = (event.target as Element).closest<HTMLElement>('.zp-link')
      if (link && (event.metaKey || event.ctrlKey) && /^https?:\/\//i.test(link.title)) window.open(link.title, '_blank', 'noopener,noreferrer')
    },
  }),
]

export const editing = [
  Prec.high(keymap.of([
    { key: 'Mod-b', run: view => wrap(view, '**') },
    { key: 'Mod-i', run: view => wrap(view, '*') },
  ])),
  Prec.high(EditorView.domEventHandlers({
    paste(event, view) {
      const html = event.clipboardData?.getData('text/html')
      if (!html || !/<(h[1-6]|p|li|b|strong|i|em|del|s|strike|code|pre|a|blockquote|span|br)\b/i.test(html)) return false
      const template = document.createElement('template')
      template.innerHTML = html
      if (template.content.querySelector('pre') && !template.content.querySelector('pre code') && template.content.children.length === 1) {
        // Code editors often supply a pre with one styled span per token.
        return false
      }
      const root = document.createElement('div')
      root.append(template.content)
      const text = converter.turndown(root)
      if (!text) return false
      view.dispatch(view.state.replaceSelection(text), { userEvent: 'input.paste', scrollIntoView: true })
      return true
    },
  })),
]
