import { syntaxTree } from '@codemirror/language'
import type { EditorState } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { markdownForPaste } from '../lib/htmlToMarkdown'
import { emptyListMarker, LIST_MARKER } from '../lib/lists'
import { parseBlocks } from '../lib/variables'

function inCode(state: EditorState, pos: number): boolean {
  for (let node = syntaxTree(state).resolveInner(pos, -1); node.parent; node = node.parent) {
    if (/^(FencedCode|CodeBlock|InlineCode)$/.test(node.name)) return true
  }
  return false
}

// A folded block ends at the first line of just """, so formatting inside it is left to the plain text.
function inVariableBlock(state: EditorState, pos: number): boolean {
  const line = state.doc.lineAt(pos).number - 1
  return parseBlocks(state.doc.toJSON()).some(({ open, close }) => open < line && line < close)
}

// Pasting a list into an empty item continues that item, rather than nesting a second marker inside it.
function listStart(state: EditorState, markdown: string): { from: number; text: string } | null {
  const { from } = state.selection.main
  const line = state.doc.lineAt(from)
  const before = line.text.slice(0, from - line.from)
  const marker = emptyListMarker(before.replace(/\[[ xX]\]\s*$/, ''))
  if (!marker || !LIST_MARKER.test(markdown)) return null
  const indent = /^[ \t]*/.exec(before)![0]
  return { from: line.from, text: markdown.split('\n').map((text) => (text ? indent + text : text)).join('\n') }
}

// Pasted formatting becomes Markdown. ⌘ ⇧ V pastes plain text, since browsers then leave the HTML out.
export const richPaste = EditorView.domEventHandlers({
  paste(event, view) {
    const { state } = view
    const data = event.clipboardData
    const html = data?.getData('text/html')
    // Code editors describe their syntax colors in HTML, which isn't formatting worth keeping.
    if (!data || !html || state.readOnly || data.types.includes('vscode-editor-data')) return false
    const { from, to } = state.selection.main
    if (inCode(state, from) || inVariableBlock(state, from)) return false
    const markdown = markdownForPaste(html, data.getData('text/plain'))
    if (!markdown) return false
    event.preventDefault()
    const list = state.selection.ranges.length === 1 ? listStart(state, markdown) : null
    view.dispatch(
      list
        ? { changes: { from: list.from, to, insert: list.text }, selection: { anchor: list.from + list.text.length } }
        : state.replaceSelection(markdown),
      { scrollIntoView: true, userEvent: 'input.paste' },
    )
    return true
  },
})
