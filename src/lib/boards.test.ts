import { describe, expect, it } from 'vitest'
import { boardEmbed, boardEmbeds, boardText, isPreviewImage, parseBoardEmbed, resolveBoards } from './boards'

const scene = JSON.stringify({
  type: 'excalidraw',
  elements: [
    { id: 'b', type: 'rectangle', x: 300, y: 5 },
    { id: 'bt', type: 'text', x: 310, y: 10, text: 'Ship', containerId: 'b' },
    { id: 'a', type: 'rectangle', x: 0, y: 0 },
    { id: 'at', type: 'text', x: 10, y: 10, text: 'Wrap\nped', originalText: 'Wrapped idea', containerId: 'a' },
    { id: 'n', type: 'text', x: 0, y: 200, text: 'Later' },
    { id: 'gone', type: 'text', x: 0, y: 0, text: 'Deleted', isDeleted: true },
    { id: 'ar', type: 'arrow', x: 0, y: 0, startBinding: { elementId: 'a' }, endBinding: { elementId: 'b' } },
    { id: 'l', type: 'text', x: 0, y: 0, text: 'then', containerId: 'ar' },
  ],
})
const board = { id: 'id-1', title: 'Roadmap', body: scene }

describe('board embeds', () => {
  it('round-trips, with brackets kept out of the title', () => {
    expect(parseBoardEmbed(boardEmbed({ id: 'id-1', title: 'Q1 [draft]' }))).toEqual({ id: 'id-1', title: 'Q1  draft' })
  })

  it('only counts whole lines outside code', () => {
    const line = '![x](board:id-1)'
    expect([...boardEmbeds(`${line}\ntext ${line}\n\`\`\`\n${line}\n\`\`\``).keys()]).toEqual([0])
  })
})

describe('boardText', () => {
  it('reads top to bottom and left to right, then lists connections', () => {
    expect(boardText(scene)).toEqual(['Wrapped idea', 'Ship', 'Later', 'Wrapped idea → Ship (then)'])
  })

  it('has nothing for blank or damaged boards', () => {
    expect(boardText('')).toEqual([])
    expect(boardText('{')).toEqual([])
  })
})

describe('resolveBoards', () => {
  const note = 'Before\n\n![Old name](board:id-1)\n\nAfter'

  it('leaves boards out along with the gap around them', () => {
    expect(resolveBoards(note, [board], false)).toBe('Before\n\nAfter')
    expect(resolveBoards('![x](board:id-1)', [board], false)).toBe('')
  })

  it('writes out the words when asked, under the current title', () => {
    expect(resolveBoards(note, [board], true)).toBe('Before\n\nRoadmap:\n- Wrapped idea\n- Ship\n- Later\n- Wrapped idea → Ship (then)\n\nAfter')
  })

  it('leaves out deleted and blank boards either way', () => {
    expect(resolveBoards(note, [], true)).toBe('Before\n\nAfter')
    expect(resolveBoards(note, [{ ...board, body: '' }], true)).toBe('Before\n\nAfter')
  })
})

it('only accepts image data as a preview', () => {
  expect(isPreviewImage('data:image/webp;base64,AA')).toBe(true)
  expect(isPreviewImage('https://a.com/x.png')).toBe(false)
  expect(isPreviewImage('data:image/svg+xml;base64,AA')).toBe(false)
})
