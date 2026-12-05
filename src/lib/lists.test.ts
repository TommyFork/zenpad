import { describe, expect, it } from 'vitest'
import { listItems, nextListMarker } from './lists'

function padding(...lines: string[]) {
  return [...listItems(lines.join('\n')).values()].map((item) => item.padding)
}

describe('listItems', () => {
  it('resumes numbered and lettered parents after nested items', () => {
    expect(padding('3. Parent', 'a. Child', '- Detail', 'b. Child', '4. Parent')).toEqual([0, 3, 6, 3, 0])
  })

  it('distinguishes a nested numbered list from the outer numbering', () => {
    expect(padding('3. Parent', 'a. Child', '1. Detail', '2. Detail', 'b. Child', '4. Parent')).toEqual([0, 3, 6, 6, 3, 0])
  })

  it('resumes a lettered list despite spaces left from deleting a bullet', () => {
    const items = listItems('1. Parent\na. Child\n- Detail\n  b.\nc. Child\n2. Parent')
    expect(items.get(3)).toMatchObject({ parent: 0, padding: 1, markerFrom: 2, indent: '' })
    expect(items.get(4)).toMatchObject({ parent: 0, padding: 3 })
  })

  it('keeps a deliberately indented numbered item below its parent', () => {
    const items = listItems('1. Parent\n   2. Child\n2. Parent')
    expect([...items.values()].map((item) => item.parent)).toEqual([undefined, 0, undefined])
  })

  it('does not add visual padding to siblings already aligned with spaces', () => {
    expect(padding('1. Parent', '   a. Child', '   - Sibling', '2. Parent')).toEqual([0, 0, 0, 0])
  })

  it('starts fresh after blank lines, prose, and fenced code', () => {
    const items = listItems('1. First\n\na. New list\nProse\n2. Another list\n```\na. Code\n```\na. Last list')
    expect([...items].map(([line, item]) => [line, item.padding])).toEqual([[0, 0], [2, 0], [4, 0], [8, 0]])
    expect(listItems('    a. Indented code').size).toBe(0)
  })
})

it('continues markers with their original case and punctuation', () => {
  expect(['9.', 'b)', 'A.', '-', 'Z.'].map(nextListMarker)).toEqual(['10.', 'c)', 'B.', '-', null])
})
