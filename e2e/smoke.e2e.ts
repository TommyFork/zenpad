import { readFileSync } from 'node:fs'
import { expect, test, type Page } from '@playwright/test'

async function pressWithPlatformModifier(page: Page, keys: string) {
  const modifier = await page.evaluate(() => (/Mac|iPhone|iPad/.test(navigator.userAgent) ? 'Meta' : 'Control'))
  await page.keyboard.press(`${modifier}+${keys}`)
}

// Collects console errors and CSP violations, which only show up in the production build.
function watchForErrors(page: Page): string[] {
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text())
  })
  return errors
}

test('build output carries the security policy', () => {
  const html = readFileSync('dist/index.html', 'utf8').replaceAll('&#39;', "'")
  expect(html).toContain('http-equiv="Content-Security-Policy"')
  expect(html).toContain("connect-src 'none'")

  const headers = readFileSync('dist/_headers', 'utf8')
  expect(headers).toContain("connect-src 'none'")
  expect(headers).toContain("frame-ancestors 'none'")
})

test('loads the welcome note without errors or CSP violations', async ({ page }) => {
  const errors = watchForErrors(page)
  await page.goto('/')
  await expect(page.locator('.cm-content')).toContainText('Welcome to Zenpad')
  expect(errors).toEqual([])
})

test('keeps what you write after a reload', async ({ page }) => {
  await page.goto('/')
  const editor = page.locator('.cm-content')
  await expect(editor).toContainText('Welcome to Zenpad')

  await editor.click()
  await page.keyboard.press('ControlOrMeta+End')
  await page.keyboard.type('\nSaved by the smoke test')
  await expect(editor).toContainText('Saved by the smoke test')

  // Wait out the autosave delay before reloading.
  await page.waitForTimeout(1000)
  await page.reload()
  // The editor only renders lines near the viewport, so bring the end of the note into view.
  await page.locator('.cm-content').click()
  await page.keyboard.press('ControlOrMeta+End')
  await expect(page.locator('.cm-content')).toContainText('Saved by the smoke test')
})

test('syncs saved edits without switching notes or reviving a stale editor', async ({ page, context }) => {
  const editor = page.locator('.cm-content')
  const saved = page.locator('.save-status')
  await page.goto('/')
  await expect(editor).toContainText('Welcome to Zenpad')
  await page.getByRole('button', { name: 'New note' }).first().click()
  await expect(editor.locator('.cm-placeholder')).toHaveText('Start writing…')

  const other = await context.newPage()
  const otherEditor = other.locator('.cm-content')
  await other.goto('/')
  await expect(otherEditor.locator('.cm-placeholder')).toHaveText('Start writing…')

  await context.setOffline(true)
  await editor.focus()
  await page.keyboard.insertText('Shared note')
  await expect(saved).toHaveText('Saved')
  await expect(otherEditor).toHaveText('Shared note')

  await otherEditor.press('Home')
  await otherEditor.press('ArrowRight')
  await editor.press('End')
  await page.keyboard.insertText(' updated')
  await expect(otherEditor).toHaveText('Shared note updated')
  expect(await other.evaluate(() => getSelection()?.anchorOffset)).toBe(1)
  await otherEditor.press('ControlOrMeta+z')
  await expect(otherEditor).toHaveText('Shared note updated')

  const cursorLine = 'Return to this line'
  const tail = Array.from({ length: 80 }, (_, index) => `Trailing line ${index + 1}`).join('\n')
  const removedLines = 'Line to remove from the old document\n'.repeat(80)
  await editor.press('End')
  await page.keyboard.insertText(`\n${removedLines}${cursorLine}\n${tail}`)
  await expect(saved).toHaveText('Saved')
  await expect(otherEditor).toContainText('Line to remove from the old document')
  await other.locator('.cm-scroller').evaluate((scroller) => {
    scroller.scrollTop = (scroller.scrollHeight - scroller.clientHeight) / 2
  })
  const cursorTarget = otherEditor.getByText(cursorLine, { exact: true })
  await cursorTarget.click()

  await other.getByRole('button', { name: 'New note' }).first().click()
  await expect(otherEditor.locator('.cm-placeholder')).toHaveText('Start writing…')
  await other.keyboard.insertText('Separate note')
  await expect(other.locator('.save-status')).toHaveText('Saved')
  await editor.press('ControlOrMeta+a')
  await page.keyboard.insertText(`Shortened shared note\n${cursorLine}\n${tail}`)
  const sharedNote = other.locator('#sidebar-section-notes').getByRole('button', { name: /^Shortened shared note/ })
  await expect(sharedNote).toBeVisible()
  await expect(otherEditor).toHaveText('Separate note')
  await sharedNote.click()
  await expect(cursorTarget).toBeInViewport()
})

test('pauses sync after five minutes hidden and catches up when visible again', async ({ page, context }) => {
  await page.goto('/')
  const editor = page.locator('.cm-content')
  await expect(editor).toContainText('Welcome to Zenpad')
  await editor.press('ControlOrMeta+a')
  await page.keyboard.insertText('Before hiding')
  await expect(page.locator('.save-status')).toHaveText('Saved')

  const observer = await context.newPage()
  const observingEditor = observer.locator('.cm-content')
  await observer.goto('/')
  await expect(observingEditor).toHaveText('Before hiding')
  const visible = await context.newPage()
  const visibleEditor = visible.locator('.cm-content')
  await visible.goto('/')
  await expect(visibleEditor).toHaveText('Before hiding')

  const now = new Date()
  await context.clock.install({ time: now })
  await context.clock.pauseAt(new Date(now.getTime() + 1000))
  const setHidden = (hidden: boolean) => observer.evaluate((value) => {
    Object.defineProperty(document, 'hidden', { configurable: true, value })
    document.dispatchEvent(new Event('visibilitychange'))
  }, hidden)
  const updateNote = async (body: string) => {
    await editor.press('ControlOrMeta+a')
    await page.keyboard.insertText(body)
    await expect(page.locator('.save-status')).toHaveText('Saving')
    await context.clock.runFor(150)
    await expect(visibleEditor).toHaveText(body)
  }

  await setHidden(true)
  await context.clock.fastForward(4 * 60 * 1000)
  await updateNote('During the grace period')
  await expect(observingEditor).toHaveText('During the grace period')

  await context.clock.fastForward(60 * 1000)
  await updateNote('Saved while paused')
  await updateNote('Latest saved text')
  await expect(observingEditor).toHaveText('During the grace period')
  await expect(observer.locator('#sidebar-section-notes')).not.toContainText('Latest saved text')

  await context.clock.resume()
  await setHidden(false)
  await expect(observingEditor).toHaveText('Latest saved text')
  await expect(observer.locator('#sidebar-section-notes')).toContainText('Latest saved text')
})

for (const resolution of ['Use saved version', 'Replace saved version with my draft'] as const) {
  test(`preserves concurrent drafts until the user chooses: ${resolution}`, async ({ page, context }) => {
    // Headless Chromium can hide tabs as Playwright moves focus. Let only the test clocks trigger autosave.
    await context.addInitScript(() => {
      document.addEventListener('visibilitychange', (event) => event.stopImmediatePropagation(), { capture: true })
    })
    await page.goto('/')
    const firstEditor = page.locator('.cm-content')
    await expect(firstEditor).toContainText('Welcome to Zenpad')
    const other = await context.newPage()
    await other.goto('/')
    const otherEditor = other.locator('.cm-content')
    await expect(otherEditor).toContainText('Welcome to Zenpad')

    // Pause both autosave timers so both writers start from the same saved text.
    const now = new Date()
    await context.clock.install({ time: now })
    await context.clock.pauseAt(new Date(now.getTime() + 1000))
    const writers = [
      { page, editor: firstEditor, draft: 'Draft from first tab' },
      { page: other, editor: otherEditor, draft: 'Draft from second tab' },
    ]
    for (const writer of writers) {
      await writer.editor.press('ControlOrMeta+a')
      await writer.page.keyboard.insertText(writer.draft)
      await expect(writer.editor).toHaveText(writer.draft)
    }

    const conflictAlert = (tab: Page) => tab.getByRole('alert').filter({ hasText: 'autosave is paused' })
    const unloadIsBlocked = (tab: Page) => tab.evaluate(() => {
      const event = new Event('beforeunload', { cancelable: true })
      return !window.dispatchEvent(event)
    })
    await expect(page.locator('.save-status')).toHaveText('Saving')
    expect(await unloadIsBlocked(page)).toBe(true)

    await context.clock.runFor(150)
    await expect.poll(async () => (await conflictAlert(page).count()) + (await conflictAlert(other).count())).toBe(1)
    const [paused, saved] = await conflictAlert(page).isVisible() ? writers : [...writers].reverse()
    await expect(saved.page.locator('.save-status')).toHaveText('Saved')
    expect(await unloadIsBlocked(saved.page)).toBe(false)
    expect(await unloadIsBlocked(paused.page)).toBe(true)
    await expect(saved.editor).toHaveText(saved.draft)
    await expect(paused.editor).toHaveText(paused.draft)

    await paused.page.getByRole('button', { name: 'New note' }).first().click()
    await expect(paused.editor).toHaveText(paused.draft)
    const resolve = paused.page.getByRole('button', { name: resolution })
    if (resolution === 'Replace saved version with my draft') {
      await saved.editor.press('End')
      await saved.page.keyboard.insertText(' got newer')
      await context.clock.runFor(500)
      await expect(saved.page.locator('.save-status')).toHaveText('Saved')
      await resolve.click()
      // The replacement must not overwrite a version newer than the one that caused the conflict.
      await expect(resolve).toBeVisible()
      await expect(saved.editor).toHaveText(`${saved.draft} got newer`)
    }
    await resolve.click()
    const expected = resolution === 'Use saved version' ? saved.draft : paused.draft
    await expect(conflictAlert(paused.page)).toBeHidden()
    await expect(paused.page.locator('.save-status')).toHaveText('Saved')
    expect(await unloadIsBlocked(paused.page)).toBe(false)
    await expect(paused.editor).toHaveText(expected)
    await expect(saved.editor).toHaveText(expected)
  })
}

test('can save a draft as a new note when the original is deleted in another tab', async ({ page, context }) => {
  await page.goto('/')
  await expect(page.locator('.cm-content')).toContainText('Welcome to Zenpad')
  const other = await context.newPage()
  await other.goto('/')
  const editor = other.locator('.cm-content')
  await expect(editor).toContainText('Welcome to Zenpad')

  await page.getByRole('button', { name: 'Delete note', exact: true }).click()
  await page.getByRole('alertdialog').getByRole('button', { name: 'Delete', exact: true }).click()
  await expect(page.locator('.cm-placeholder')).toHaveText('Start writing…')

  await editor.press('ControlOrMeta+a')
  await other.keyboard.insertText('Recovered draft')
  await expect(other.getByRole('alert')).toContainText('deleted in another window')
  await expect(editor).toHaveText('Recovered draft')
  await other.getByRole('button', { name: 'Save draft as new note' }).click()
  await expect(other.locator('.save-status')).toHaveText('Saved')
  await expect(editor).toHaveText('Recovered draft')
  await expect(page.locator('.cm-placeholder')).toHaveText('Start writing…')
  await other.reload()
  await expect(editor).toHaveText('Recovered draft')
})

test('opens a snippet by clicking its hover preview in a note', async ({ page }) => {
  const errors = watchForErrors(page)
  await page.goto('/')
  await expect(page.locator('.cm-content')).toContainText('Welcome to Zenpad')

  await page.locator('.cm-snippet', { hasText: '@tone' }).first().hover()
  const card = page.locator('.cm-snippet-tooltip')
  await expect(card).toContainText('Click to open')
  await card.click()
  await expect(page.getByRole('list', { name: 'Used in' })).toContainText('Welcome to Zenpad')
  expect(errors).toEqual([])
})

test('loads offline once the service worker is installed', async ({ page, context }) => {
  await page.goto('/')
  await expect(page.locator('.cm-content')).toContainText('Welcome to Zenpad')
  await page.evaluate(() => navigator.serviceWorker.ready)

  await context.setOffline(true)
  await page.reload()
  await expect(page.locator('.cm-content')).toContainText('Welcome to Zenpad')
})

test('remembers the accent color picked in settings', async ({ page }) => {
  await page.goto('/')
  await expect(page.locator('.cm-content')).toContainText('Welcome to Zenpad')

  await page.getByRole('button', { name: 'Settings' }).click()
  await page.getByRole('radio', { name: 'Sage' }).click()
  await expect(page.locator('html')).toHaveAttribute('data-accent', 'sage')

  await page.reload()
  await expect(page.locator('html')).toHaveAttribute('data-accent', 'sage')
})

test('shows where a snippet is used and maps it', async ({ page }) => {
  const errors = watchForErrors(page)
  await page.goto('/')
  await expect(page.locator('.cm-content')).toContainText('Welcome to Zenpad')

  await page.locator('.snippet-item', { hasText: '@tone' }).click()
  const usedIn = page.getByRole('list', { name: 'Used in' })
  await expect(usedIn).toContainText('Welcome to Zenpad')

  await usedIn.getByRole('button', { name: /Welcome to Zenpad/ }).hover()
  const peek = page.getByRole('tooltip')
  await expect(peek).toContainText('@tone')
  await expect(peek.locator('mark')).toHaveText('@tone')
  await page.mouse.move(0, 0)
  await expect(peek).toBeHidden()

  // The card stays open while the pointer is over it, and clicking it opens the note.
  await usedIn.getByRole('button', { name: /Welcome to Zenpad/ }).hover()
  await peek.hover()
  await page.waitForTimeout(400)
  await expect(peek).toBeVisible()
  await peek.click()
  await expect(peek).toBeHidden()
  await expect(page.locator('.cm-content')).toContainText('Welcome to Zenpad')
  await page.locator('.snippet-item', { hasText: '@tone' }).click()

  await page.getByRole('button', { name: 'Map', exact: true }).click()
  const map = page.getByRole('dialog', { name: 'Snippet map' })
  await expect(map.getByRole('button', { name: /^Open @tone/ })).toBeVisible()
  await map.getByRole('button', { name: /^Open note “Welcome to Zenpad”/ }).click()
  await expect(map).toBeHidden()
  await expect(page.locator('.cm-content')).toContainText('Welcome to Zenpad')
  expect(errors).toEqual([])
})

test('deletes a snippet from the sidebar without leaving the open note', async ({ page }) => {
  const errors = watchForErrors(page)
  await page.goto('/')
  const editor = page.locator('.cm-content')
  await expect(editor).toContainText('Welcome to Zenpad')

  const snippet = page.locator('.snippet-item', { hasText: '@tone' })
  await snippet.hover()
  await page.getByRole('button', { name: 'Delete snippet @tone' }).click()
  const dialog = page.getByRole('alertdialog', { name: 'Delete @tone?' })
  await expect(dialog).toContainText('uses it')
  await dialog.getByRole('button', { name: 'Delete' }).click()

  await expect(snippet).toHaveCount(0)
  await expect(editor).toContainText('Welcome to Zenpad')

  await page.getByRole('button', { name: 'Undo' }).click()
  await expect(snippet).toHaveCount(1)
  await expect(editor).toContainText('Welcome to Zenpad')
  expect(errors).toEqual([])
})

test('fills in note variables and jumps to where one is set', async ({ page }) => {
  const errors = watchForErrors(page)
  await page.goto('/')
  await expect(page.locator('.cm-content')).toContainText('Welcome to Zenpad')

  await pressWithPlatformModifier(page, 'Alt+KeyN')
  await expect(page.locator('.cm-content')).not.toContainText('Welcome to Zenpad')
  await page.locator('.cm-content').click()
  await page.keyboard.insertText('$branch = fix/login\n\nCheckout $branch, then rebase $branch.')
  await expect(page.locator('.cm-variable', { hasText: '$branch' })).toHaveCount(3)

  // ⌘ click selects the value, so typing replaces it everywhere.
  await page.locator('.cm-variable', { hasText: '$branch' }).last().click({ modifiers: ['ControlOrMeta'] })
  await page.keyboard.type('feat/signup')

  await page.keyboard.press('ControlOrMeta+KeyE')
  const preview = page.locator('.preview-host .cm-content')
  await expect(preview).toHaveText('Checkout feat/signup, then rebase feat/signup.')
  await expect(page.locator('.cm-preview-variable')).toHaveCount(2)
  expect(errors).toEqual([])
})

test('sets a variable inline and fills it in where it was set', async ({ page }) => {
  const errors = watchForErrors(page)
  await page.goto('/')
  await expect(page.locator('.cm-content')).toContainText('Welcome to Zenpad')
  await pressWithPlatformModifier(page, 'Alt+KeyN')
  await expect(page.locator('.cm-content')).not.toContainText('Welcome to Zenpad')

  await page.locator('.cm-content').click()
  await page.keyboard.insertText('Reviewing PR $PR{482} today. Link: pull/$PR')
  await page.locator('.cm-variable', { hasText: '$PR' }).last().click({ modifiers: ['ControlOrMeta'] })
  await page.keyboard.type('517')

  await page.keyboard.press('ControlOrMeta+KeyE')
  await expect(page.locator('.preview-host .cm-content')).toHaveText('Reviewing PR 517 today. Link: pull/517')
  expect(errors).toEqual([])
})

test('folds a block variable and fills it in where it sits and where it is used', async ({ page }) => {
  const errors = watchForErrors(page)
  await page.goto('/')
  await expect(page.locator('.cm-content')).toContainText('Welcome to Zenpad')
  await pressWithPlatformModifier(page, 'Alt+KeyN')
  await expect(page.locator('.cm-content')).not.toContainText('Welcome to Zenpad')

  await page.locator('.cm-content').click()
  await page.keyboard.insertText('$context = """\nLong context line one.\nLine two.\n"""\n\nAgain: $context')
  const editor = page.locator('.cm-content')
  await expect(editor).toContainText('Long context line one.')

  await page.getByRole('button', { name: 'Fold', exact: true }).click()
  await expect(editor).not.toContainText('Long context line one.')
  await expect(page.locator('.cm-variable-fold')).toHaveText('2 lines · 6 words')

  await page.keyboard.press('ControlOrMeta+KeyE')
  await expect(page.locator('.preview-host .cm-content')).toHaveText('Long context line one.Line two.Again: Long context line one.Line two.')
  await page.keyboard.press('ControlOrMeta+KeyE')

  await page.locator('.cm-variable-fold').click()
  await expect(editor).toContainText('Long context line one.')
  expect(errors).toEqual([])
})

test('folds selected text into a block in place and renames it', async ({ page }) => {
  const errors = watchForErrors(page)
  await page.goto('/')
  await expect(page.locator('.cm-content')).toContainText('Welcome to Zenpad')
  await pressWithPlatformModifier(page, 'Alt+KeyN')
  await expect(page.locator('.cm-content')).not.toContainText('Welcome to Zenpad')

  const editor = page.locator('.cm-content')
  await editor.click()
  await page.keyboard.insertText('Intro\nBig pasted context\nOutro')
  await page.keyboard.press('ArrowUp')
  await page.keyboard.press('Home')
  await page.keyboard.press('Shift+End')
  await page.getByRole('button', { name: 'Fold away' }).click()

  await expect(editor).not.toContainText('Big pasted context')
  await expect(page.locator('.cm-variable-fold')).toHaveText('1 line · 3 words')
  // The name is selected, so typing renames the block.
  await page.keyboard.type('background')
  await expect(page.locator('.cm-variable', { hasText: '$background' })).toHaveCount(1)

  await page.keyboard.press('ControlOrMeta+KeyE')
  await expect(page.locator('.preview-host .cm-content')).toHaveText('IntroBig pasted contextOutro')
  expect(errors).toEqual([])
})

test('remembers which blocks were left open', async ({ page }) => {
  const errors = watchForErrors(page)
  await page.goto('/')
  await expect(page.locator('.cm-content')).toContainText('Welcome to Zenpad')
  await pressWithPlatformModifier(page, 'Alt+KeyN')
  await expect(page.locator('.cm-content')).not.toContainText('Welcome to Zenpad')

  const editor = page.locator('.cm-content')
  await editor.click()
  await page.keyboard.insertText('$notes = """\nStill open after a reload.\n"""\n\nUse $notes')
  await expect(editor).toContainText('Still open after a reload.')

  // A block left open stays open.
  await page.waitForTimeout(1000)
  await page.reload()
  await expect(page.locator('.cm-content')).toContainText('Still open after a reload.')

  // A block folded again starts folded.
  await page.getByRole('button', { name: 'Fold', exact: true }).click()
  await expect(page.locator('.cm-variable-fold')).toBeVisible()
  await page.reload()
  await expect(page.locator('.cm-content')).toContainText('Use')
  await expect(page.locator('.cm-variable-fold')).toHaveText('1 line · 5 words')
  expect(errors).toEqual([])
})

test('groups notes by date in the sidebar', async ({ page }) => {
  const errors = watchForErrors(page)
  await page.goto('/')
  await expect(page.locator('.cm-content')).toContainText('Welcome to Zenpad')

  await page.getByRole('button', { name: 'New note' }).first().click()
  await page.locator('.cm-content').click()
  await page.keyboard.type('Grouped note')

  // Grouping by date is the default.
  const notes = page.locator('#sidebar-section-notes')
  await expect(notes.getByRole('group', { name: 'Today' })).toContainText('Grouped note')

  // A date group collapses and stays collapsed across reloads.
  await notes.getByRole('button', { name: 'Today' }).click()
  await expect(notes.getByRole('button', { name: /^Grouped note/ })).toBeHidden()
  await page.reload()
  await expect(notes.getByRole('button', { name: /^Today/ })).toHaveAttribute('aria-expanded', 'false')
  await notes.getByRole('button', { name: /^Today/ }).click()
  await expect(notes.getByRole('group', { name: 'Today' })).toContainText('Grouped note')

  // Switching to one list is remembered across reloads.
  await page.getByRole('button', { name: /Notes shown grouped by date/ }).click()
  await expect(notes.getByRole('group')).toHaveCount(0)
  await page.reload()
  await expect(notes.getByRole('button', { name: /^Grouped note/ })).toBeVisible()
  await expect(notes.getByRole('group')).toHaveCount(0)
  expect(errors).toEqual([])
})

test('checks off a checklist and shows its progress', async ({ page }) => {
  const errors = watchForErrors(page)
  await page.goto('/')
  await expect(page.locator('.cm-content')).toContainText('Welcome to Zenpad')
  await pressWithPlatformModifier(page, 'Alt+KeyN')
  await expect(page.locator('.cm-content')).not.toContainText('Welcome to Zenpad')

  // ⌘ ⇧ L starts a checklist, and Enter carries it on to the next line.
  await page.locator('.cm-content').click()
  await page.keyboard.type('Trip\n')
  await page.keyboard.press('ControlOrMeta+Shift+KeyL')
  await page.keyboard.type('Book flights\nPack\nWater the plants')
  const boxes = page.locator('.cm-task-box')
  await expect(boxes).toHaveCount(3)
  const status = page.locator('.task-progress')
  await expect(status).toHaveText('0% done')

  await boxes.nth(0).click()
  await expect(boxes.nth(0)).toHaveAttribute('aria-checked', 'true')
  await expect(page.locator('.cm-task-line.is-done')).toHaveText('Book flights')
  await expect(status).toHaveText('33% done')

  // ⌘ ⇧ Enter checks off the task the cursor is on.
  await page.keyboard.press('ControlOrMeta+Shift+Enter')
  await expect(status).toHaveText('67% done')

  const row = page.locator('#sidebar-section-notes .doc-entry', { hasText: 'Trip' })
  await expect(row.getByRole('img', { name: '2 of 3 done' })).toBeVisible()
  await boxes.nth(1).click()
  await expect(status).toHaveText('100% done')
  await expect(row.getByRole('img', { name: '3 of 3 done' })).toBeVisible()

  // The note keeps plain Markdown, so it copies and reloads as written.
  await page.reload()
  await expect(page.locator('.cm-task-box[aria-checked="true"]')).toHaveCount(3)
  await page.keyboard.press('ControlOrMeta+KeyE')
  await expect(page.locator('.preview-host .cm-task-box')).toHaveCount(3)
  expect(errors).toEqual([])
})

test('pastes a snippet as text from the @ list and the command palette', async ({ page }) => {
  const errors = watchForErrors(page)
  await page.goto('/')
  await expect(page.locator('.cm-content')).toContainText('Welcome to Zenpad')
  await pressWithPlatformModifier(page, 'Alt+KeyN')
  const editor = page.locator('.cm-content')
  await expect(editor).not.toContainText('Welcome to Zenpad')

  await editor.click()
  await page.keyboard.type('@ton')
  await expect(page.locator('.cm-tooltip-autocomplete')).toContainText('paste text')
  await page.keyboard.press('Shift+Enter')
  await expect(editor).toHaveText('Be direct and concise. Lead with the answer, then only the detail that matters.')
  await expect(page.locator('.cm-snippet')).toHaveCount(0)

  await page.keyboard.press('Enter')
  await page.keyboard.press('ControlOrMeta+KeyK')
  await page.keyboard.type('paste snippet')
  await page.keyboard.press('Enter')
  await expect(page.getByPlaceholder('Paste the text of a snippet')).toBeVisible()
  await page.keyboard.type('tone')
  await page.keyboard.press('Enter')
  await expect(editor.locator('.cm-line')).toHaveText([
    'Be direct and concise. Lead with the answer, then only the detail that matters.',
    'Be direct and concise. Lead with the answer, then only the detail that matters.',
  ])
  expect(errors).toEqual([])
})

test('leaves comments out of the preview and the copy', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  await page.goto('/')
  const editor = page.locator('.cm-content')
  await expect(editor).toContainText('Welcome to Zenpad')
  await expect(page.locator('.cm-comment-line')).toContainText('notes to yourself')

  await editor.click()
  await page.keyboard.press('ControlOrMeta+End')
  await page.keyboard.type('\nA private reminder')
  await page.keyboard.press('ControlOrMeta+Slash')
  await expect(page.locator('.cm-comment-line', { hasText: '// A private reminder' })).toBeVisible()

  await pressWithPlatformModifier(page, 'Enter')
  const copied = await page.evaluate(() => navigator.clipboard.readText())
  expect(copied).toContain('Welcome to Zenpad')
  expect(copied).not.toContain('notes to yourself')
  expect(copied).not.toContain('A private reminder')

  await page.keyboard.press('ControlOrMeta+KeyE')
  await expect(page.locator('.preview-host')).toContainText('Welcome to Zenpad')
  await expect(page.locator('.preview-host')).not.toContainText('notes to yourself')
})

test('selects notes in settings and deletes them together with one undo', async ({ page }) => {
  const errors = watchForErrors(page)
  await page.goto('/')
  await expect(page.locator('.cm-content')).toContainText('Welcome to Zenpad')

  for (const title of ['Bulk one', 'Bulk two']) {
    await page.getByRole('button', { name: 'New note' }).first().click()
    await page.locator('.cm-content').click()
    await page.keyboard.type(title)
    await expect(page.locator('.save-status')).toHaveText('Saved')
  }

  await page.getByRole('button', { name: 'Settings' }).click()
  await page.getByRole('button', { name: /^All notes/ }).click()
  const table = page.getByRole('table')
  await expect(table.getByRole('row')).toHaveCount(4)

  await page.getByRole('searchbox', { name: 'Search notes' }).fill('bulk')
  await expect(table.getByRole('row')).toHaveCount(3)
  await table.getByRole('checkbox', { name: 'Select all notes' }).check()
  await expect(page.getByRole('toolbar', { name: 'Selected notes' })).toContainText('2 selected')

  await page.getByRole('button', { name: 'Delete', exact: true }).click()
  await page.getByRole('button', { name: 'Delete', exact: true }).click()
  await expect(page.getByText('2 notes deleted.')).toBeVisible()
  await expect(table.getByRole('row')).toHaveCount(1)
  // The open note was one of them, so the editor moves on to the welcome note.
  await expect(page.locator('.cm-content')).toContainText('Welcome to Zenpad')
  // The dialog is still open, so focus stays in it rather than jumping to the editor behind it.
  await expect(page.getByRole('searchbox', { name: 'Search notes' })).toBeFocused()

  await page.getByRole('button', { name: 'Undo' }).click()
  await expect(table.getByRole('row')).toHaveCount(3)

  // Filters narrow the table, and clearing them also clears the search.
  await page.getByRole('combobox', { name: 'Favorite filter' }).selectOption('favorites')
  await expect(page.getByText('No notes match these filters')).toBeVisible()
  await page.getByRole('button', { name: 'Clear filters' }).click()
  await expect(table.getByRole('row')).toHaveCount(4)
  expect(errors).toEqual([])
})

test('formats pasted blocks and moves lines without exposing Markdown', async ({ page }) => {
  const errors = watchForErrors(page)
  await page.goto('/')
  const editor = page.locator('.cm-content')
  await expect(editor).toContainText('Welcome to Zenpad')
  await pressWithPlatformModifier(page, 'Alt+KeyN')
  await expect(editor.locator('.cm-placeholder')).toBeVisible()
  await editor.click()
  await editor.evaluate(el => {
    const clipboardData = new DataTransfer()
    clipboardData.setData('text/html', '<h1>Ideas</h1><p><strong>Bold</strong> and <em>italic</em></p>')
    el.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }))
  })
  await expect(editor).toHaveText('IdeasBold and italic')
  await page.keyboard.insertText('\nLast')
  await page.keyboard.press('Alt+ArrowUp')
  await expect(editor).toHaveText('IdeasLastBold and italic')
  await editor.locator('.cm-line').nth(2).hover()
  const grip = page.locator('.zp-grip')
  await expect(grip).toBeVisible()
  await grip.dragTo(editor.locator('.cm-line').first(), { targetPosition: { x: 20, y: 1 } })
  await expect(editor).toHaveText('LastIdeasBold and italic')
  expect(errors).toEqual([])
})

test('draws on a whiteboard and reopens the saved block', async ({ page }) => {
  const errors = watchForErrors(page)
  await page.goto('/')
  const editor = page.locator('.cm-content')
  await expect(editor).toContainText('Welcome to Zenpad')
  await pressWithPlatformModifier(page, 'Alt+KeyN')
  await expect(editor.locator('.cm-placeholder')).toBeVisible()
  await editor.click()
  await page.keyboard.type('/whiteboard')
  await page.locator('.cm-tooltip-autocomplete li').first().click()
  const board = page.locator('.zp-canvas')
  await board.getByText('Pen', { exact: true }).click()
  await page.mouse.click(300, 300)
  await expect(board.locator('polyline')).toHaveCount(0)
  await expect(board.getByText('Undo')).toBeDisabled()
  await page.mouse.move(300,300)
  await page.mouse.down()
  await page.mouse.move(450,420, { steps: 15 })
  await page.mouse.up()
  await expect(board.locator('polyline')).toHaveCount(1)
  await board.getByText('Undo').click()
  await expect(board.locator('polyline')).toHaveCount(0)
  await board.getByText('Redo').click()
  await board.getByText('Done').click()
  await expect(editor.locator('.zp-preview polyline')).toHaveCount(1)
  await expect(page.locator('.save-status')).toHaveText('Saved')
  await page.reload()
  await page.locator('.zp-preview').click()
  await expect(board.locator('polyline')).toHaveCount(1)
  await board.getByText('Sticky', { exact: true }).click()
  await page.mouse.click(550, 300)
  await board.getByRole('textbox').fill('Prototype tomorrow')
  await page.keyboard.press('Enter')
  await board.getByText('Move', { exact: true }).click()
  await board.getByText('Prototype tomorrow').dblclick()
  await board.getByRole('textbox').fill('Discard this')
  await page.keyboard.press('Escape')
  await board.getByText('Prototype tomorrow').dblclick()
  await board.getByRole('textbox').fill('')
  await page.keyboard.press('Enter')
  await expect(board.getByText('Prototype tomorrow')).toHaveCount(0)
  await board.getByText('Undo').click()
  await board.getByText('Add outline').click()
  await expect(editor.locator('.zp-preview')).toHaveCount(1)
  await expect(editor.locator('.zp-preview polyline')).toHaveCount(1)
  await expect(editor.locator('.cm-line').nth(1)).toContainText('Prototype tomorrow')
  await expect(editor).not.toContainText('zenboard:')
  expect(errors).toEqual([])
})

test('keeps snippet names and prose intact and omits pasted image payloads', async ({ page }) => {
  const errors = watchForErrors(page)
  await page.goto('/')
  const editor = page.locator('.cm-content')
  await expect(editor).toContainText('Welcome to Zenpad')
  await pressWithPlatformModifier(page, 'Alt+KeyN')
  await expect(editor.locator('.cm-placeholder')).toBeVisible()
  await editor.click()
  await editor.evaluate(el => {
    const clipboardData = new DataTransfer()
    clipboardData.setData('text/html', '<p>use @my_snippet for snake_case<img src="data:image/png;base64,AAAA"></p>')
    el.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }))
  })
  await expect(editor).toHaveText('use @my_snippet for snake_case')
  await expect(editor.locator('.cm-snippet')).toHaveText('@my_snippet')
  expect(errors).toEqual([])
})
