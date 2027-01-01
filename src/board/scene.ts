import type { ExcalidrawElement } from '@excalidraw/excalidraw/element/types'
import type { AppState, BinaryFileData, BinaryFiles } from '@excalidraw/excalidraw/types'

export interface Scene {
  elements: readonly ExcalidrawElement[]
  background: string
  grid: boolean
  files: BinaryFiles
}

export const EMPTY_SCENE: Scene = { elements: [], background: '#ffffff', grid: false, files: {} }

export function readScene(body: string): Scene {
  if (!body) return EMPTY_SCENE
  try {
    const { elements, appState, files } = JSON.parse(body) as {
      elements?: ExcalidrawElement[]
      appState?: { viewBackgroundColor?: string; gridModeEnabled?: boolean }
      files?: BinaryFiles
    }
    return {
      elements: elements ?? [],
      background: appState?.viewBackgroundColor ?? EMPTY_SCENE.background,
      grid: appState?.gridModeEnabled ?? false,
      files: files ?? {},
    }
  } catch (error) {
    throw new Error('This whiteboard is damaged and could not be read.', { cause: error })
  }
}

export function sceneFrom(elements: readonly ExcalidrawElement[], appState: AppState, files: BinaryFiles): Scene {
  const drawn = elements.filter((element) => !element.isDeleted)
  const used: Record<string, BinaryFileData> = {}
  for (const element of drawn) {
    if (element.type === 'image' && element.fileId && files[element.fileId]) used[element.fileId] = files[element.fileId]
  }
  return { elements: drawn, background: appState.viewBackgroundColor, grid: appState.gridModeEnabled, files: used }
}

// The .excalidraw file format, so a board from a backup opens in Excalidraw too. A blank board is an empty string.
export function writeScene({ elements, background, grid, files }: Scene): string {
  if (elements.length === 0 && background === EMPTY_SCENE.background && !grid) return ''
  return JSON.stringify({
    type: 'excalidraw',
    version: 2,
    source: 'zenpad',
    elements,
    appState: { viewBackgroundColor: background, gridModeEnabled: grid },
    files,
  })
}
