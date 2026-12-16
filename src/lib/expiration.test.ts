import { expect, it } from 'vitest'
import { cleanupAt, DAY, expiresAt } from './expiration'
import { createBackup, parseBackup } from './backup'

const note = { id: '1', body: 'Plan', createdAt: 0, updatedAt: DAY }

it('protects legacy notes, explicit keep and invalid lifespans', () => {
  for (const ttlDays of [undefined, 0, -1, 0.5, Infinity]) {
    expect(expiresAt({ ...note, ttlDays })).toBe(Infinity)
  }
})

it('starts at the later of applying a lifespan and editing', () => {
  const timed = { ...note, ttlDays: 14, ttlStart: DAY * 5 }
  expect(cleanupAt(timed)).toBe(19 * DAY)
  expect(cleanupAt({ ...timed, updatedAt: 6 * DAY })).toBe(20 * DAY)
  expect(cleanupAt({ ...timed, trashedAt: 24 * DAY })).toBe(54 * DAY)
})

it('preserves lifespans and legacy notes across backup parsing', () => {
  const notes = [note, { ...note, id: '2', ttlDays: 0 }, { ...note, id: '3', ttlDays: 14, ttlStart: DAY }]
  expect(parseBackup(JSON.stringify(createBackup(notes, []))).notes).toEqual(notes)
})
