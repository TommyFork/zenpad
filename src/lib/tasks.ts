import { boardPattern } from './board'
import { linesOutsideFences, LIST_MARKER, markerKind } from './lists'

// Task lists use Markdown checkboxes, including on Zenpad's lettered list items.

export interface TaskLine {
  // Index of the line in the text.
  line: number
  checked: boolean
  // Offsets within the line: the list marker and the `[ ]` box.
  markerFrom: number
  boxFrom: number
  // Where the item's text starts, after the box and one space.
  textFrom: number
  ordered: boolean
  // How deeply the task is nested under the tasks above it, starting at 0.
  depth: number
}

export interface TaskProgress {
  done: number
  total: number
}

const TASK_BOX = /^\[([ xX])\](?=\s|$)/

export function parseTaskLine(text: string, line = 0): TaskLine | null {
  const item = LIST_MARKER.exec(text)
  if (!item) return null
  const [prefix, indent, marker] = item
  const boxFrom = prefix.length
  const box = TASK_BOX.exec(text.slice(boxFrom))
  if (!box) return null
  return {
    line,
    checked: box[1] !== ' ',
    markerFrom: indent.length,
    boxFrom,
    textFrom: Math.min(text.length, boxFrom + box[0].length + 1),
    ordered: markerKind(marker) !== 'bullet',
    depth: 0,
  }
}

// Every task in the text, leaving out lines inside fenced code blocks.
export function parseTasks(text: string): TaskLine[] {
  const tasks: TaskLine[] = []
  const indents: number[] = []
  for (const { index, line } of linesOutsideFences(text)) {
    const task = parseTaskLine(line, index)
    if (!task) {
      // Prose between tasks starts a new list.
      if (line.trim() !== '') indents.length = 0
      continue
    }
    // Nesting follows indentation relative to the tasks above, so two-space and four-space lists both work.
    while (indents.length > 0 && indents[indents.length - 1] >= task.markerFrom) indents.pop()
    task.depth = indents.length
    indents.push(task.markerFrom)
    tasks.push(task)
  }
  return tasks
}

export function taskProgress(text: string): TaskProgress | null {
  const tasks = parseTasks(text.replace(boardPattern, ''))
  if (tasks.length === 0) return null
  return { done: tasks.filter((task) => task.checked).length, total: tasks.length }
}

export function progressLabel({ done, total }: TaskProgress): string {
  return `${done} of ${total} done`
}

export function progressPercent({ done, total }: TaskProgress): number {
  return total === 0 ? 0 : Math.round((done / total) * 100)
}

// Turns lines into a checklist, or back into plain lines when every one is already a task.
// Blank lines among others are left alone, and list items keep their marker.
export function toggleChecklist(lines: readonly string[]): string[] {
  const filled = lines.filter((line) => line.trim() !== '')
  // An empty line starts a new checklist.
  if (filled.length === 0) return lines.map((line) => `${line}- [ ] `)
  const allTasks = filled.every((line) => parseTaskLine(line))
  return lines.map((line) => {
    if (line.trim() === '') return line
    if (allTasks) {
      const task = parseTaskLine(line)!
      // Ordered items keep their marker. Bullets go too, since making a checklist adds them.
      return line.slice(0, task.ordered ? task.boxFrom : task.markerFrom) + line.slice(task.textFrom)
    }
    if (parseTaskLine(line)) return line
    const item = LIST_MARKER.exec(line)
    if (item) return `${item[0]}${item[3] ? '' : ' '}[ ] ${line.slice(item[0].length)}`
    const indent = /^\s*/.exec(line)![0]
    return `${indent}- [ ] ${line.slice(indent.length)}`
  })
}
