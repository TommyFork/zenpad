import { useEffect, useImperativeHandle, useMemo, useRef, useState, type Ref } from 'react'
import { CaptureUpdateAction, Excalidraw, exportToBlob, exportToCanvas, MainMenu } from '@excalidraw/excalidraw'
import type { AppState, BinaryFiles, ExcalidrawImperativeAPI } from '@excalidraw/excalidraw/types'
import type { ExcalidrawElement } from '@excalidraw/excalidraw/element/types'
import '@excalidraw/excalidraw/index.css'
import { useMediaQuery } from '../app/useMediaQuery'
import type { Theme } from '../lib/settings'
import { readScene, sceneFrom, writeScene, type Scene } from './scene'

declare global {
  interface Window {
    EXCALIDRAW_ASSET_PATH?: string
  }
}

// Fonts are served by Zenpad itself. See excalidrawAssets() in vite.config.ts.
window.EXCALIDRAW_ASSET_PATH = '/excalidraw/'

// Drawing reports every pointer move, so the board is only written out this often.
const CHANGE_DELAY_MS = 200
const PREVIEW_DELAY_MS = 1200
const PREVIEW_SIZE = 1000
const PREVIEW_PADDING = 12
const PREVIEW_QUALITY = 0.8
const EXPORT_SCALE = 2
const EXPORT_PADDING = 24

// The families in the font picker. Text is measured as it's typed, so they have to be ready before that.
const FONTS = ['Excalifont', 'Nunito', 'Comic Shanns']

const UI_OPTIONS = {
  canvasActions: { export: false, loadScene: false, saveToActiveFile: false, saveAsImage: false, toggleTheme: false },
} as const

export interface BoardHandle {
  // Hands over any drawing that hasn't been reported yet.
  flush: () => void
  // Shows a version of the board saved in another window.
  syncText: (key: string, body: string) => void
  // Null when there is nothing to export.
  exportPng: () => Promise<Blob | null>
}

interface BoardCanvasProps {
  ref?: Ref<BoardHandle>
  documentKey: string
  initialBody: string
  theme: Theme
  onChange: (key: string, body: string) => void
  onPreview: (key: string, preview: string | undefined) => void
}

// Excalidraw registers its fonts while it loads the drawing, so this only finds them after that.
function loadFonts() {
  Promise.all(FONTS.map((family) => document.fonts.load(`20px "${family}"`))).catch((error: unknown) => {
    console.warn('Zenpad: could not load the whiteboard fonts.', error)
  })
}

async function renderPreview({ elements, files }: Scene): Promise<string | undefined> {
  if (elements.length === 0) return undefined
  const canvas = await exportToCanvas({
    elements: elements as Parameters<typeof exportToCanvas>[0]['elements'],
    files,
    appState: { exportBackground: false, exportWithDarkMode: false },
    maxWidthOrHeight: PREVIEW_SIZE,
    exportPadding: PREVIEW_PADDING,
  })
  return canvas.toDataURL('image/webp', PREVIEW_QUALITY)
}

// One whiteboard. It is remounted for each board, so it always starts from that board's saved drawing.
export default function BoardCanvas({ ref, documentKey, initialBody, theme, onChange, onPreview }: BoardCanvasProps) {
  const systemDark = useMediaQuery('(prefers-color-scheme: dark)')
  const [api, setApi] = useState<ExcalidrawImperativeAPI | null>(null)
  const callbacks = useRef({ onChange, onPreview })
  const [opened] = useState(() => readScene(initialBody))
  const scene = useRef<Scene>(opened)
  const reported = useRef(initialBody)
  const loaded = useRef(false)
  const reportTimer = useRef<number | undefined>(undefined)
  const previewTimer = useRef<number | undefined>(undefined)

  useEffect(() => {
    callbacks.current = { onChange, onPreview }
  })

  const actions = useMemo(() => {
    function drawPreview() {
      window.clearTimeout(previewTimer.current)
      previewTimer.current = undefined
      renderPreview(scene.current).then(
        (preview) => callbacks.current.onPreview(documentKey, preview),
        (error: unknown) => console.warn('Zenpad: could not draw a preview of the whiteboard.', error),
      )
    }

    function report() {
      window.clearTimeout(reportTimer.current)
      reportTimer.current = undefined
      const body = writeScene(scene.current)
      if (body === reported.current) return
      reported.current = body
      callbacks.current.onChange(documentKey, body)
      window.clearTimeout(previewTimer.current)
      previewTimer.current = window.setTimeout(drawPreview, PREVIEW_DELAY_MS)
    }

    return {
      drawPreview,
      flush() {
        if (reportTimer.current !== undefined) report()
      },
      handleChange(elements: readonly ExcalidrawElement[], appState: AppState, files: BinaryFiles) {
        // Excalidraw reports once before it has loaded the saved drawing, which must not be saved over it.
        if (appState.isLoading) return
        scene.current = sceneFrom(elements, appState, files)
        // Loading fills in defaults, which isn't an edit. What it settles on is what later changes are compared to.
        if (!loaded.current) {
          loaded.current = true
          reported.current = writeScene(scene.current)
          drawPreview()
          loadFonts()
          return
        }
        reportTimer.current ??= window.setTimeout(report, CHANGE_DELAY_MS)
      },
    }
  }, [documentKey])

  useEffect(() => {
    const flushWhenHidden = () => {
      if (document.visibilityState === 'hidden') actions.flush()
    }
    // Capturing on the window runs before autosave's own listeners, so it saves what was just handed over.
    window.addEventListener('visibilitychange', flushWhenHidden, true)
    window.addEventListener('pagehide', actions.flush, true)
    return () => {
      window.removeEventListener('visibilitychange', flushWhenHidden, true)
      window.removeEventListener('pagehide', actions.flush, true)
      window.clearTimeout(reportTimer.current)
      if (previewTimer.current !== undefined) actions.drawPreview()
    }
  }, [actions])

  useImperativeHandle(
    ref,
    () => ({
      flush: actions.flush,
      syncText(key, body) {
        if (!api || key !== documentKey || body === reported.current) return
        const saved = readScene(body)
        scene.current = saved
        reported.current = body
        api.addFiles(Object.values(saved.files))
        api.updateScene({
          elements: saved.elements,
          appState: { viewBackgroundColor: saved.background, gridModeEnabled: saved.grid },
          captureUpdate: CaptureUpdateAction.NEVER,
        })
      },
      async exportPng() {
        const { elements, background, files } = scene.current
        if (elements.length === 0) return null
        return exportToBlob({
          elements: elements as Parameters<typeof exportToBlob>[0]['elements'],
          files,
          appState: { exportBackground: true, viewBackgroundColor: background },
          mimeType: 'image/png',
          exportPadding: EXPORT_PADDING,
          getDimensions: (width: number, height: number) => ({ width: width * EXPORT_SCALE, height: height * EXPORT_SCALE, scale: EXPORT_SCALE }),
        })
      },
    }),
    [actions, api, documentKey],
  )

  return (
    <div className="board-host">
      <Excalidraw
        excalidrawAPI={setApi}
        initialData={{
          elements: opened.elements,
          appState: { viewBackgroundColor: opened.background, gridModeEnabled: opened.grid },
          files: opened.files,
          scrollToContent: true,
        }}
        theme={theme === 'dark' || (theme === 'system' && systemDark) ? 'dark' : 'light'}
        onChange={actions.handleChange}
        UIOptions={UI_OPTIONS}
        // Embedding other sites would need the network, which Zenpad never uses.
        validateEmbeddable={false}
        aiEnabled={false}
        autoFocus
      >
        <MainMenu>
          <MainMenu.DefaultItems.SearchMenu />
          <MainMenu.DefaultItems.Help />
          <MainMenu.DefaultItems.ClearCanvas />
          <MainMenu.Separator />
          <MainMenu.DefaultItems.ChangeCanvasBackground />
        </MainMenu>
      </Excalidraw>
    </div>
  )
}
