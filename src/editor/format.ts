import { emphasisChange } from '../lib/emphasis'
import { boardPattern } from '../lib/board'
import { syntaxTree } from '@codemirror/language'
import { Prec, StateField, type Text, type Range } from '@codemirror/state'
import { Decoration, EditorView, keymap, WidgetType, ViewPlugin, type DecorationSet, type ViewUpdate } from '@codemirror/view'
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

function render(view: EditorView) {
  const { state } = view
  const ranges: Range<Decoration>[] = []
  function hide(from: number, to: number, widget?: WidgetType) {
    if (to > from) ranges.push(Decoration.replace({ widget }).range(from, to))
  }
  const tree = syntaxTree(state)
  for (const visible of view.visibleRanges) tree.iterate({
    ...visible,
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
          const last = state.doc.lineAt(Math.min(to, visible.to)).number
          for (let i = state.doc.lineAt(Math.max(from, visible.from)).number; i <= last; i++) {
            ranges.push(Decoration.line({ class: 'zp-code' }).range(state.doc.line(i).from))
          }
          break
        case 'HorizontalRule':
          ranges.push(Decoration.line({ class: 'zp-rule' }).range(line.from))
          hide(from, to)
          break
        case 'Link': {
          const url = node.getChild('URL')
          let close = node.firstChild?.nextSibling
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
  return {
    decorations: Decoration.set(ranges, true),
    atomic: Decoration.set(ranges.filter(r => r.from < r.to && !r.value.spec.class), true),
  }
}

const formatted = ViewPlugin.define(view => ({
  ...render(view),
  update(update: ViewUpdate) {
    if (update.docChanged || update.viewportChanged || syntaxTree(update.startState) !== syntaxTree(update.state)) {
      Object.assign(this, render(update.view))
    }
  },
}), {
  decorations: plugin => plugin.decorations,
  provide: plugin => EditorView.atomicRanges.of(view => view.plugin(plugin)?.atomic ?? Decoration.none),
})

// Keep tall board widgets in the state so CodeMirror can measure the viewport.
// Map untouched ranges through edits without decoding or hashing their images.
function scanBoards(doc: Text, first: number, last: number) {
  const ranges: Range<Decoration>[] = []
  let offset = doc.line(first).from
  for (const line of doc.iterLines(first, last + 1)) {
    if (line.includes('<!--zenboard:')) {
      for (const match of line.matchAll(boardPattern)) {
        const widget = boardDecoration(match[1], match[0].length)
        const from = offset + match.index
        if (widget) ranges.push(Decoration.replace({ widget }).range(from, from + match[0].length))
      }
    }
    offset += line.length + 1
  }
  return ranges
}

const boards = StateField.define<DecorationSet>({
  create: ({ doc }) => Decoration.set(scanBoards(doc, 1, doc.lines)),
  update(value, tr) {
    if (!tr.docChanged) return value
    let mapped = value.map(tr.changes)
    const doc = tr.newDoc
    tr.changes.iterChangedRanges((_a, _b, from, to) => {
      const first = doc.lineAt(from)
      const last = doc.lineAt(to)
      mapped = mapped.update({
        filterFrom: first.from, filterTo: last.to,
        filter: () => false,
        add: scanBoards(doc, first.number, last.number),
      })
    })
    return mapped
  },
  provide: field => [EditorView.decorations.from(field), EditorView.atomicRanges.of(view => view.state.field(field))],
})

const converter = new TurndownService({ headingStyle: 'atx', bulletListMarker: '-', codeBlockStyle: 'fenced', emDelimiter: '*' })
converter.escape = text => text
converter.addRule('image', { filter: 'img', replacement: () => '' })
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
  const change = emphasisChange(view.state, mark)
  if (!change) return false
  view.dispatch(change)
  view.focus()
  return true
}

export const formatting = [
  boards,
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
