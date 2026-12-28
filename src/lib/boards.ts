import { linesOutsideFences } from './lists'

export const UNTITLED_BOARD = 'Untitled board'

// A note embeds a whiteboard with a Markdown image on a line of its own: "![Roadmap](board:<id>)".
const EMBED = /^[ \t]*!\[([^\]\n]*)\]\(board:([\w-]+)\)[ \t]*$/

export interface BoardEmbed {
  title: string
  id: string
}

export function parseBoardEmbed(line: string): BoardEmbed | null {
  const match = EMBED.exec(line)
  return match && { title: match[1], id: match[2] }
}

export function boardEmbed({ id, title }: BoardEmbed): string {
  return `![${title.replace(/[[\]\n]/g, ' ').trim() || UNTITLED_BOARD}](board:${id})`
}

// The boards a text embeds, by line. Lines inside fenced code are only text.
export function boardEmbeds(text: string): Map<number, BoardEmbed> {
  const embeds = new Map<number, BoardEmbed>()
  if (!text.includes('](board:')) return embeds
  for (const { index, line } of linesOutsideFences(text)) {
    const embed = parseBoardEmbed(line)
    if (embed) embeds.set(index, embed)
  }
  return embeds
}

export function isPreviewImage(value: unknown): value is string {
  return typeof value === 'string' && /^data:image\/(png|webp);base64,/.test(value)
}

interface SceneElement {
  id: string
  type: string
  x: number
  y: number
  isDeleted?: boolean
  text?: string
  originalText?: string
  name?: string | null
  containerId?: string | null
  startBinding?: { elementId: string } | null
  endBinding?: { elementId: string } | null
}

function sceneElements(body: string): SceneElement[] {
  if (!body) return []
  try {
    const { elements } = JSON.parse(body) as { elements?: SceneElement[] }
    return Array.isArray(elements) ? elements.filter((element) => !element.isDeleted) : []
  } catch {
    return []
  }
}

// Words within this many pixels of each other vertically read as one row, left to right.
const ROW_HEIGHT = 24

// Everything written on a board, top to bottom, then its labeled connections as "A → B".
export function boardText(body: string): string[] {
  const elements = sceneElements(body)
  const byId = new Map(elements.map((element) => [element.id, element]))
  const labels = new Map<string, string>()
  const written: { element: SceneElement; text: string }[] = []
  for (const element of elements) {
    const text = (element.type === 'text' ? (element.originalText ?? element.text ?? '') : element.type === 'frame' ? (element.name ?? '') : '')
      .replace(/\s+/g, ' ')
      .trim()
    if (!text) continue
    const container = element.containerId ? byId.get(element.containerId) : undefined
    labels.set(container?.id ?? element.id, text)
    // An arrow's label is listed with its connection.
    if (container?.type !== 'arrow') written.push({ element: container ?? element, text })
  }
  const connections = elements.flatMap((element) => {
    if (element.type !== 'arrow') return []
    const from = labels.get(element.startBinding?.elementId ?? '')
    const to = labels.get(element.endBinding?.elementId ?? '')
    const label = labels.get(element.id)
    if (from && to) return [`${from} → ${to}${label ? ` (${label})` : ''}`]
    return label ? [label] : []
  })
  written.sort((a, b) => a.element.y - b.element.y)
  const rows: (typeof written)[] = []
  for (const item of written) {
    const row = rows.at(-1)
    if (row && item.element.y - row[0].element.y <= ROW_HEIGHT) row.push(item)
    else rows.push([item])
  }
  return [...rows.flatMap((row) => row.sort((a, b) => a.element.x - b.element.x)).map((item) => item.text), ...connections]
}

interface BoardContent {
  id: string
  title: string
  body: string
}

// What copying does with embedded whiteboards: leaves them out, or writes out the words on them.
export function resolveBoards(text: string, boards: readonly BoardContent[], includeText: boolean): string {
  const embeds = boardEmbeds(text)
  if (embeds.size === 0) return text
  const byId = new Map(boards.map((board) => [board.id, board]))
  const kept: string[] = []
  let removed = false
  for (const [index, line] of text.split('\n').entries()) {
    const embed = embeds.get(index)
    if (embed) {
      const board = byId.get(embed.id)
      const written = includeText && board ? boardText(board.body) : []
      if (board && written.length > 0) {
        kept.push(`${board.title}:`, ...written.map((item) => `- ${item}`))
        removed = false
      } else {
        removed = true
      }
      continue
    }
    const blank = line.trim() === ''
    // A blank line that only separated the board from the text goes with it.
    if (removed && blank && (kept.length === 0 || kept.at(-1)?.trim() === '')) continue
    if (!blank) removed = false
    kept.push(line)
  }
  while (removed && kept.length > 0 && kept.at(-1)?.trim() === '') kept.pop()
  return kept.join('\n')
}
