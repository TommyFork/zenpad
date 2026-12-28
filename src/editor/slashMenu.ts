import type { Completion, CompletionContext, CompletionResult } from '@codemirror/autocomplete'
import type { EditorView } from '@codemirror/view'
import { boardEmbed } from '../lib/boards'
import { boardsField } from './boardEmbeds'

// Only at the start of a line, so paths, dates, and fractions never open it.
const TYPED_COMMAND = /^[ \t]*\/([\w -]*)$/

const BLOCKS_SECTION = { name: 'Blocks', rank: 0 }
const BOARDS_SECTION = { name: 'Whiteboards', rank: 1 }

interface BlockCommand {
  label: string
  insert: string
  // Where the cursor goes, from the start of the inserted text. Defaults to its end.
  cursor?: number
  hint: string
}

const BLOCK_COMMANDS: BlockCommand[] = [
  { label: 'Heading 1', insert: '# ', hint: '#' },
  { label: 'Heading 2', insert: '## ', hint: '##' },
  { label: 'Heading 3', insert: '### ', hint: '###' },
  { label: 'Checklist', insert: '- [ ] ', hint: '- [ ]' },
  { label: 'Bulleted list', insert: '- ', hint: '-' },
  { label: 'Numbered list', insert: '1. ', hint: '1.' },
  { label: 'Quote', insert: '> ', hint: '>' },
  { label: 'Code block', insert: '```\n\n```', cursor: 4, hint: '```' },
  { label: 'Divider', insert: '---\n', hint: '---' },
  { label: 'Comment', insert: '// ', hint: '//' },
]

// A new whiteboard is listed among the blocks, near the top.
const NEW_BOARD_POSITION = 4

// The menu matches on the words after the slash, and choosing something replaces the slash too.
function replaceCommand(view: EditorView, from: number, to: number, insert: string, cursor = insert.length) {
  const start = from - 1
  view.dispatch({ changes: { from: start, to, insert }, selection: { anchor: start + cursor }, scrollIntoView: true, userEvent: 'input.complete' })
}

export function slashMenu(onNewBoard: () => void) {
  return (context: CompletionContext): CompletionResult | null => {
    const line = context.state.doc.lineAt(context.pos)
    const typed = TYPED_COMMAND.exec(line.text.slice(0, context.pos - line.from))
    if (!typed) return null
    const blocks: Completion[] = BLOCK_COMMANDS.map(({ label, insert, cursor, hint }, index) => ({
      label,
      detail: hint,
      type: 'block',
      section: BLOCKS_SECTION,
      boost: index < NEW_BOARD_POSITION ? 1 - index : -index,
      apply: (view, _completion, from, to) => replaceCommand(view, from, to, insert, cursor),
    }))
    const newBoard: Completion = {
      label: 'Whiteboard',
      detail: 'draw something new',
      type: 'block',
      section: BLOCKS_SECTION,
      boost: 1 - NEW_BOARD_POSITION,
      apply(view, _completion, from, to) {
        replaceCommand(view, from, to, '')
        onNewBoard()
      },
    }
    const boards: Completion[] = context.state.field(boardsField).map((board) => ({
      label: board.title,
      detail: 'whiteboard',
      type: 'block',
      section: BOARDS_SECTION,
      apply: (view, _completion, from, to) => replaceCommand(view, from, to, `${boardEmbed(board)}\n`),
    }))
    return { from: context.pos - typed[1].length, options: [...blocks, newBoard, ...boards], validFor: /^[\w -]*$/ }
  }
}
