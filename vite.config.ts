import { createReadStream, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vite'
import { VitePWA } from 'vite-plugin-pwa'

// connect-src 'none' blocks fetch, XHR, and WebSockets, so the page has no way to call a server.
// img-src allows blob: so whiteboards can shrink pasted images. Those only ever point at data already in the page.
// style-src needs 'unsafe-inline' because CodeMirror injects its styles at runtime.
const CONTENT_SECURITY_POLICY = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "font-src 'self'",
  "img-src 'self' data: blob:",
  "manifest-src 'self'",
  "worker-src 'self'",
  "connect-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join('; ')

const EXCALIDRAW_FONTS = 'node_modules/@excalidraw/excalidraw/dist/prod/fonts'
const EXCALIDRAW_FONT_ROUTE = 'excalidraw/fonts/'
// The Chinese handwriting font alone is 13 MB. Whiteboards use the system font for those characters instead.
const SKIPPED_FONTS = ['Xiaolai']
const EXCALIDRAW_CDN = 'https://esm.sh/'

// Parts of Excalidraw that Zenpad never loads: its other languages, and the font tools behind SVG export.
const EXCALIDRAW_UNUSED = /@excalidraw\/excalidraw\/dist\/prod\/(locales\/(?!en-|percentages)|subset-|chunk-EIO257PC)/
const UNUSED_CHUNKS = 'assets/unused'

// Serves the whiteboard fonts from Zenpad itself, and drops Excalidraw's fallback to a public CDN.
function excalidrawAssets(): Plugin {
  const fonts = readdirSync(EXCALIDRAW_FONTS, { recursive: true, encoding: 'utf8' })
    .map((file) => file.replaceAll('\\', '/'))
    .filter((file) => file.endsWith('.woff2') && !SKIPPED_FONTS.includes(file.split('/')[0]))
  let removedFallback = false
  return {
    name: 'zenpad-excalidraw-assets',
    configureServer(server) {
      server.middlewares.use(`/${EXCALIDRAW_FONT_ROUTE}`, (request, response, next) => {
        const file = request.url?.slice(1).split('?')[0] ?? ''
        if (!fonts.includes(file)) return next()
        response.setHeader('Content-Type', 'font/woff2')
        createReadStream(join(EXCALIDRAW_FONTS, file)).pipe(response)
      })
    },
    transform(code, id) {
      if (!id.includes('@excalidraw/excalidraw/dist/') || !code.includes(`\`${EXCALIDRAW_CDN}`)) return
      removedFallback = true
      return { code: code.replaceAll(`\`${EXCALIDRAW_CDN}`, '`${location.origin}/excalidraw/'), map: null }
    },
    generateBundle() {
      if (!removedFallback) this.error('Could not find the CDN fallback in Excalidraw. Check excalidrawAssets() in vite.config.ts.')
      for (const file of fonts) {
        this.emitFile({ type: 'asset', fileName: EXCALIDRAW_FONT_ROUTE + file, source: readFileSync(join(EXCALIDRAW_FONTS, file)) })
      }
    },
  }
}

// frame-ancestors only works as an HTTP header, so it is added there and not to the meta tag.
const RESPONSE_HEADERS = `/*
  Content-Security-Policy: ${CONTENT_SECURITY_POLICY}; frame-ancestors 'none'
  X-Content-Type-Options: nosniff
  Referrer-Policy: no-referrer
  Permissions-Policy: camera=(), microphone=(), geolocation=()

/sw.js
  Cache-Control: no-cache

/assets/*
  Cache-Control: public, max-age=31536000, immutable
`

// Dev mode relies on inline scripts for hot reload, so the policy is only added to production builds.
// The meta tag protects any static host; the _headers file is read by Cloudflare.
function contentSecurityPolicy(): Plugin {
  return {
    name: 'zenpad-content-security-policy',
    apply: 'build',
    transformIndexHtml: () => [
      {
        tag: 'meta',
        attrs: { 'http-equiv': 'Content-Security-Policy', content: CONTENT_SECURITY_POLICY },
        injectTo: 'head-prepend',
      },
    ],
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: '_headers', source: RESPONSE_HEADERS })
    },
  }
}

export default defineConfig({
  build: {
    // Vite inlines small files as data: URLs, which font-src 'self' blocks, so fonts are always emitted as files.
    assetsInlineLimit: (file) => (file.endsWith('.woff2') ? false : undefined),
    // Whiteboards load on demand, so their size doesn't slow down opening a note.
    chunkSizeWarningLimit: 2000,
    rolldownOptions: {
      output: {
        chunkFileNames: (chunk) =>
          chunk.moduleIds.some((id) => EXCALIDRAW_UNUSED.test(id)) ? `${UNUSED_CHUNKS}/[name]-[hash].js` : 'assets/[name]-[hash].js',
      },
    },
  },
  plugins: [
    react(),
    excalidrawAssets(),
    contentSecurityPolicy(),
    VitePWA({
      registerType: 'autoUpdate',
      injectRegister: 'script',
      includeAssets: ['favicon.svg', 'apple-touch-icon.png'],
      manifest: {
        name: 'Zenpad',
        short_name: 'Zenpad',
        description: 'A calm, beautiful place to write. Save reusable text as @snippets. Everything stays in your browser.',
        theme_color: '#2b4470',
        background_color: '#f7f5f0',
        display: 'standalone',
        start_url: '/',
        icons: [
          { src: 'pwa-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'pwa-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg,png,woff2}'],
        globIgnores: [`${UNUSED_CHUNKS}/**`],
      },
    }),
  ],
})
