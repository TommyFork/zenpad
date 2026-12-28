import { describe, expect, it } from 'vitest'
import { blockAt, blocksBetween, dropTarget, moveBlock, stepTarget, type BlockMove, type DropTarget } from './blocks'

function apply(text: string, move: BlockMove): string {
  let result = text
  for (const { from, to, insert } of move.changes.toReversed()) result = result.slice(0, from) + insert + result.slice(to)
  return result
}

function run(text: string, line: number, target: (lines: string[]) => DropTarget | null): string {
  const lines = text.split('\n')
  const block = blockAt(lines, line)!
  const goal = target(lines)
  const move = goal && moveBlock(lines, block, goal)
  if (!move) return text
  expect(apply(text, move)).toBe(move.text)
  return move.text
}

const drop = (text: string, line: number, onto: number, side: 'before' | 'after') =>
  run(text, line, (lines) => dropTarget(lines, onto, side, blockAt(lines, line)!))
const step = (text: string, line: number, direction: -1 | 1) => run(text, line, (lines) => stepTarget(lines, blockAt(lines, line)!, direction))

describe('blockAt', () => {
  it('treats each plain line as a block and blank lines as none', () => {
    const lines = ['one', 'two', '', 'three']
    expect(blockAt(lines, 1)).toEqual({ from: 1, to: 1 })
    expect(blockAt(lines, 2)).toBeNull()
  })

  it('keeps fences, folded blocks, quotes, and tables whole', () => {
    const lines = ['```js', 'a', '', '```', '$ctx = """', 'x', '', '"""', '> q', '> r', '| a |', '| - |', 'end']
    expect(blockAt(lines, 2)).toEqual({ from: 0, to: 3 })
    expect(blockAt(lines, 5)).toEqual({ from: 4, to: 7 })
    expect(blockAt(lines, 9)).toEqual({ from: 8, to: 9 })
    expect(blockAt(lines, 10)).toEqual({ from: 10, to: 11 })
  })

  it('separates fences that touch', () => {
    const lines = ['```', 'a', '```', '```', 'b', '```']
    expect(blockAt(lines, 0)).toEqual({ from: 0, to: 2 })
    expect(blockAt(lines, 4)).toEqual({ from: 3, to: 5 })
  })

  it('brings children along with a list item', () => {
    const lines = ['- a', '  - b', '    more', '', '    even more', '- c']
    expect(blockAt(lines, 0)).toEqual({ from: 0, to: 4 })
    expect(blockAt(lines, 1)).toEqual({ from: 1, to: 4 })
  })

  it('brings the section along with a heading', () => {
    const lines = ['# A', 'x', '## B', '', 'y', '', '# C', '```', '# not a heading', '```']
    expect(blockAt(lines, 0)).toEqual({ from: 0, to: 4 })
    expect(blockAt(lines, 2)).toEqual({ from: 2, to: 4 })
    expect(blockAt(lines, 6)).toEqual({ from: 6, to: 9 })
  })

  it('covers every block a selection touches', () => {
    expect(blocksBetween(['a', '', '- b', '  - c', 'd'], 0, 2)).toEqual({ from: 0, to: 3 })
    expect(blocksBetween(['', ''], 0, 1)).toBeNull()
  })
})

describe('moving blocks', () => {
  it('keeps paragraphs apart', () => {
    expect(drop('A\n\nB\n\nC', 4, 0, 'before')).toBe('C\n\nA\n\nB')
    expect(drop('A\n\nB\n\nC', 0, 4, 'after')).toBe('B\n\nC\n\nA')
    expect(drop('A\n\nB\n\nC', 0, 2, 'after')).toBe('B\n\nA\n\nC')
    expect(drop('A\n\nB\n', 0, 2, 'after')).toBe('B\n\nA\n')
  })

  it('keeps lines that touch together', () => {
    expect(drop('a\nb\nc', 2, 0, 'before')).toBe('c\na\nb')
    expect(drop('a\nb\nc', 0, 2, 'after')).toBe('b\nc\na')
    expect(drop('a\nb\n\nc', 0, 1, 'after')).toBe('b\na\n\nc')
    expect(drop('a\nb\n\nc', 0, 3, 'before')).toBe('b\n\na\n\nc')
  })

  it('does nothing when dropped where it already is', () => {
    expect(drop('A\n\nB', 2, 0, 'after')).toBe('A\n\nB')
    expect(drop('a\nb', 0, 1, 'before')).toBe('a\nb')
    expect(drop('- a\n  - b', 0, 1, 'after')).toBe('- a\n  - b')
  })

  it('takes on the list level it lands in', () => {
    expect(drop('- a\n  - b\n- c\n  - d', 2, 1, 'before')).toBe('- a\n  - c\n    - d\n  - b')
    expect(drop('- a\n  - b\n- c', 1, 2, 'after')).toBe('- a\n- c\n- b')
    expect(drop('- a\n  - b\n- c', 2, 0, 'after')).toBe('- a\n  - c\n  - b')
    expect(drop('- a\n  - b\n\ntext', 1, 3, 'before')).toBe('- a\n\n- b\n\ntext')
  })

  it('renumbers ordered lists on both sides', () => {
    expect(drop('1. a\n2. b\n3. c', 2, 0, 'before')).toBe('1. c\n2. a\n3. b')
    expect(drop('1. a\n2. b\n3. c\n\nx\n\n1. d\n2. e', 0, 7, 'after')).toBe('1. b\n2. c\n\nx\n\n1. d\n2. e\n3. a')
    expect(drop('1. a\n2. b\n\nx', 0, 3, 'after')).toBe('1. b\n\nx\n\n1. a')
    expect(drop('a. x\nb. y', 1, 0, 'before')).toBe('a. y\nb. x')
    expect(drop('1. a\n1. b\n1. c', 2, 0, 'before')).toBe('1. c\n1. a\n1. b')
  })

  it('steps past a neighbor with all its children', () => {
    expect(step('- a\n- b\n  - c\n- d', 0, 1)).toBe('- b\n  - c\n- a\n- d')
    expect(step('- a\n  - b\n- c', 2, -1)).toBe('- c\n- a\n  - b')
    expect(step('- a\n  - b\n  - c', 1, -1)).toBe('- b\n- a\n  - c')
  })

  it('steps past a whole section', () => {
    expect(step('# A\n\nx\n\n# B\n\ny', 0, 1)).toBe('# B\n\ny\n\n# A\n\nx')
    expect(step('# A\n\nx\n\n# B\n\ny', 4, -1)).toBe('# B\n\ny\n\n# A\n\nx')
  })

  it('stops at the ends', () => {
    expect(step('a\nb', 0, -1)).toBe('a\nb')
    expect(step('a\nb\n', 1, 1)).toBe('a\nb\n')
  })

  it('never loses a line, wherever a block is dropped', () => {
    const text = '# T\n\nintro\nmore\n\n1. a\n   - b\n2. c\n\n```\ncode\n\n```\n\n$x = """\nv\n"""\n> q\n> r\n\nend\n'
    const lines = text.split('\n')
    const words = (value: string) => value.replace(/\d\./g, '1.').split('\n').map((line) => line.trim()).filter(Boolean).sort()
    for (const line of lines.keys()) {
      if (!blockAt(lines, line)) continue
      for (const onto of lines.keys()) {
        for (const side of ['before', 'after'] as const) expect(words(drop(text, line, onto, side))).toEqual(words(text))
      }
      for (const direction of [-1, 1] as const) expect(words(step(text, line, direction))).toEqual(words(text))
    }
  })
})
