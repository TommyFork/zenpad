import { markdownLanguage } from '@codemirror/lang-markdown'
import { EditorState } from '@codemirror/state'
import { expect, test } from 'vitest'
import { block, move, shift } from './blocks'
import { emphasisChange } from './emphasis'

function select(doc: string, selection: string) {
  const anchor = doc.indexOf(selection)
  return EditorState.create({
    doc,
    selection: { anchor, head: anchor + selection.length },
    extensions: [markdownLanguage],
  })
}

test('keeps subheadings within their parent', () => {
  const state = select('# A\n## B\nbody\n# C', 'B')
  expect(shift(state, -1)).toBeNull()
  expect(shift(state, 1)).toBeNull()
})

test('moves sibling sections with children and ignores headings in code', () => {
  const a = '## First\n### Child\n```\n## fake\n```'
  const b = '## Second\nBody'
  const state = select(['# Top', a, b].join('\n'), 'Second')
  expect(block(state, 5)).toEqual({ start: 4, end: 6 })
  const moved = state.update(shift(state, -1)!).state
  expect(moved.doc.toString()).toBe(['# Top', b, a].join('\n'))
  expect(moved.update(shift(moved, 1)!).state.doc.eq(state.doc)).toBe(true)
})

test('moves an explicit selection together and ignores drops inside it', () => {
  const state = select('one\ntwo\nthree', 'one\ntwo')
  expect(block(state, 2)).toEqual({ start: 1, end: 2 })
  expect(move(state, 1, 2, 2)).toBeNull()
  expect(state.update(move(state, 1, 2, 4)!).newDoc.toString()).toBe('three\none\ntwo')
})

test.each([
  ['**word**', 'word', '*', '***word***'],
  ['***word***', 'word', '**', '*word*'],
  ['***word***', 'word', '*', '**word**'],
  ['*word*', 'word', '**', '***word***'],
  [' word ', ' word ', '**', ' **word** '],
])('toggles emphasis in %s around %s with %s', (doc, selection, mark, expected) => {
  const state = select(doc, selection)
  const next = state.update(emphasisChange(state, mark)!).state
  expect(next.doc.toString()).toBe(expected)
  expect(next.sliceDoc(next.selection.main.from, next.selection.main.to)).toBe('word')
})
