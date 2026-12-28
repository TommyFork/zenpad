import { describe, expect, it } from 'vitest'
import { BackupError, createBackup, parseBackup, planMerge } from './backup'
import type { Note, Snippet } from './db'

function note(id: string, updatedAt: number): Note {
  return { id, body: `note ${id}`, createdAt: 0, updatedAt }
}

function snippet(id: string, name: string, updatedAt: number): Snippet {
  return { id, name, body: `snippet ${name}`, createdAt: 0, updatedAt }
}

describe('parseBackup', () => {
  it('round-trips an exported backup', () => {
    const backup = createBackup([note('n1', 1)], [snippet('s1', 'tone', 1)], 42)
    expect(parseBackup(JSON.stringify(backup))).toEqual(backup)
  })

  it('keeps favorites', () => {
    const backup = createBackup([{ ...note('n1', 1), favorite: true }, note('n2', 1)], [], 42)
    expect(parseBackup(JSON.stringify(backup)).notes).toEqual(backup.notes)
  })

  it('keeps whiteboards, but not previews that are not images', () => {
    const board = { id: 'b1', title: 'Plan', body: '', createdAt: 0, updatedAt: 1, favorite: true, preview: 'data:image/webp;base64,AA' }
    const backup = createBackup([], [], 42, [board, { ...board, id: 'b2', preview: 'https://example.com/track.png' }])
    const { preview: _, ...withoutPreview } = board
    expect(parseBackup(JSON.stringify(backup)).boards).toEqual([board, { ...withoutPreview, id: 'b2' }])
  })

  it('reads backups made before whiteboards', () => {
    const { boards: _, ...older } = createBackup([note('n1', 1)], [], 42)
    expect(parseBackup(JSON.stringify(older))).toEqual({ ...older, boards: [] })
  })

  it('merges whiteboards by newest edit', () => {
    const board = (id: string, updatedAt: number) => ({ id, title: id, body: '', createdAt: 0, updatedAt })
    const incoming = createBackup([], [], 42, [board('same', 1), board('newer', 5), board('added', 1)])
    const plan = planMerge({ notes: [], snippets: [], boards: [board('same', 1), board('newer', 2)] }, incoming)
    expect(plan.boards.map(({ id }) => id)).toEqual(['newer', 'added'])
  })

  it('rejects files that are not JSON', () => {
    expect(() => parseBackup('not json')).toThrow(BackupError)
  })

  it('rejects JSON that is not a Zenpad backup', () => {
    expect(() => parseBackup('{"notes": []}')).toThrow('not a Zenpad backup')
  })

  it('rejects malformed records', () => {
    const backup = { ...createBackup([], []), notes: [{ id: 1 }] }
    expect(() => parseBackup(JSON.stringify(backup))).toThrow('Note #1 is malformed')
  })

  it('rejects invalid snippet names', () => {
    const backup = createBackup([], [snippet('s1', 'Bad Name', 1)])
    expect(() => parseBackup(JSON.stringify(backup))).toThrow('not valid')
  })
})

describe('planMerge', () => {
  it('keeps the newer version of each note', () => {
    const current = { notes: [note('a', 5), note('b', 5)], snippets: [] }
    const incoming = createBackup([note('a', 9), note('b', 1), note('c', 1)], [])
    expect(planMerge(current, incoming).notes.map((n) => n.id)).toEqual(['a', 'c'])
  })

  it('matches snippets by name and replaces the older one', () => {
    const current = { notes: [], snippets: [snippet('old', 'tone', 1), snippet('keep', 'voice', 9)] }
    const incoming = createBackup([], [snippet('new', 'tone', 5), snippet('other', 'voice', 2)])
    const plan = planMerge(current, incoming)
    expect(plan.snippets.map((s) => s.id)).toEqual(['new'])
    expect(plan.replacedSnippetIds).toEqual(['old'])
  })
})

describe('merging note lifespans', () => {
  const timed = { ...note('a', 10), ttlDays: 14, ttlUpdatedAt: 5, ttlStart: 50 }
  const kept = { ...note('a', 10), ttlDays: 0, ttlUpdatedAt: 20, ttlStart: 20 }

  function merge(local: Note, incoming: Note) {
    const backup = parseBackup(JSON.stringify(createBackup([incoming], [])))
    return planMerge({ notes: [local], snippets: [] }, backup).notes
  }

  it('imports Keep forever without a text edit even after a local timer restart', () => {
    expect(merge(timed, kept)).toEqual([kept])
    expect(merge(kept, timed)).toEqual([])
    expect(merge(kept, kept)).toEqual([])
  })

  it('combines newer text with a newer lifespan from the other copy in either direction', () => {
    const edited = { ...timed, body: 'new text', updatedAt: 30, favorite: true }
    const expected = { ...kept, body: edited.body, updatedAt: 30, favorite: true }
    expect(merge(edited, kept)).toEqual([expected])
    expect(merge(kept, edited)).toEqual([expected])
  })

  it('accepts a later switch back to expiration and protects it from legacy backups', () => {
    const changed = { ...timed, ttlUpdatedAt: 40, ttlStart: 10 }
    expect(merge(kept, changed)).toEqual([changed])
    expect(merge(changed, note('a', 60))).toEqual([{ ...changed, updatedAt: 60 }])
    expect(merge(note('a', 10), { ...changed, ttlUpdatedAt: undefined })).toHaveLength(1)
  })
})
