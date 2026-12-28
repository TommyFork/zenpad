import { expect, test } from 'vitest'
import { boardPattern, boardSummary, bounds, colors, decode, encode, label, type Shape } from './board'
import { noteTitle } from './notes'

const card: Shape = { tool: 'Sticky', color: colors[0], x: 0, y: 0, ...label('Plan 🌱\nNext steps') }

test('preserves editable boards and Unicode in Markdown while keeping payloads out of copy and titles', () => {
  const token = encode([card])
  const payload = [...token.matchAll(boardPattern)][0][1]
  expect(decode(payload)).toEqual([card])
  expect(noteTitle(token)).toBe('Whiteboard')
  expect(boardSummary(token)).toBe('[Whiteboard]\nPlan 🌱 Next steps')
  expect(boardSummary(encode([]))).toBe('[Whiteboard]')
})

test('rejects remote board images and preserves malformed imports', () => {
  const invalid = encode([{ ...card, image: 'https://example.org/tracker' }])
  expect(boardSummary(invalid)).toBe(invalid)
  expect(decode('bad')).toBeUndefined()
})

test('fits negative dimensions and the full extent of pen strokes', () => {
  expect(bounds([{ ...card, w: -50, h: -20 }])).toEqual([-82, -52, 114, 84])
  expect(bounds([{ ...card, tool: 'Pen', points: [{ x: -90, y: 20 }, { x: 40, y: -15 }] }]))
    .toEqual([-122, -47, 194, 99])
})
