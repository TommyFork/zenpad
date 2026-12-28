import { CompletionContext } from '@codemirror/autocomplete'
import { EditorState } from '@codemirror/state'
import { expect, test } from 'vitest'
import { blockSource } from './blocks'
import { blockWrapping } from './noteVariables'

test('only offers whiteboards at the start of note lines', () => {
  function commands(doc: string, note: boolean) {
    const state = EditorState.create({ doc, extensions: [blockWrapping.of(note)] })
    return blockSource(new CompletionContext(state, doc.length, false))?.options.map(option => option.label)
  }
  expect(commands('/', true)).toContain('/whiteboard')
  expect(commands('/', false)).not.toContain('/whiteboard')
  expect(commands('/', false)).toContain('/heading')
  expect(commands('before /', true)).toBeUndefined()
})
