import { createBackup, parseBackup } from './backup'
import { matchItem, queryTerms } from './search'
import { taskProgress } from './tasks'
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

test('round-trips boards in backups without indexing their payloads', () => {
  const token = encode([card])
  const body = ['Workshop', token, '- [x] Done', encode([])].join('\n')
  const backup = createBackup([{ id: 'note', body, createdAt: 1, updatedAt: 2 }], [], 3)
  const restored = parseBackup(JSON.stringify(backup)).notes[0].body
  expect(restored).toBe(body)
  expect(matchItem('Workshop', restored, queryTerms(token.slice(15, 31)))).toBeNull()
  expect(taskProgress(restored)).toEqual({ done: 1, total: 1 })
})
