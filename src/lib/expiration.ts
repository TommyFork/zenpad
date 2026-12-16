import type { Note } from './db'

export const DAY = 86_400_000
export const TRASH_DURATION = 30 * DAY

export function validDays(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 36500
}

export function expiresAt(note: Note): number {
  return note.ttlDays && validDays(note.ttlDays)
    ? Math.max(note.updatedAt, note.ttlStart ?? note.updatedAt) + note.ttlDays * DAY
    : Infinity
}

export function cleanupAt(note: Note): number {
  return note.trashedAt === undefined ? expiresAt(note) : note.trashedAt + TRASH_DURATION
}

export function remaining(ms: number): string {
  if (ms <= 0) return 'now'
  const [unit, size] = ms > DAY ? ['d', DAY] : ms > DAY / 24 ? ['h', DAY / 24] : ['m', 60000]
  return 'in ' + Math.ceil(ms / size) + unit
}
