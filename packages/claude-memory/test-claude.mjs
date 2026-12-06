import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { runInNewContext } from 'node:vm'
import { test } from 'node:test'
import { register as registerClaudeMod } from './hooks/register.js'
import { renderGeminiCliSleepLine } from '../gemini-memory/statusline.js'
import { createSomnia } from '../core/src/somnia.js'
import { writeHostActivity } from '../mcp/index.js'

test('Claude Code Mod yields AbovePrompt while working and renders Nightcap Clawd SVG / Raster after 10m idle', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'somnia-claude-mod-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))

  const hooks = new Map()
  registerClaudeMod((event, filterOrFn, maybeFn) => {
    const fn = typeof filterOrFn === 'function' ? filterOrFn : maybeFn
    hooks.set(event, fn)
  }, { dir })

  const $ = {
    clock: { every: () => {} },
    ui: {
      invalidate: () => {},
      resolve: () => ({
        Box: (p) => ({ type: 'Box', ...p }),
        Text: (p) => ({ type: 'Text', ...p }),
        Svg: (p) => ({ type: 'Svg', ...p }),
        Raster: (p) => ({ type: 'Raster', ...p }),
      }),
    },
  }

  await hooks.get('session.start')($, {}, async (e) => e)

  // Immediately after start (< 10m idle): passes through untouched
  const passThrough = Symbol('empty')
  const early = await hooks.get('ui.render')($, { component: 'AbovePrompt', surface: 'desktop' }, async () => passThrough)
  assert.equal(early, passThrough)

  // Simulate 11 minutes elapsed by mocking Date.now
  const realNow = Date.now
  t.after(() => { Date.now = realNow })
  const base = realNow()
  Date.now = () => base + 11 * 60_000

  const desktopTree = await hooks.get('ui.render')($, { component: 'AbovePrompt', surface: 'desktop' }, async () => passThrough)
  assert.equal(desktopTree.type, 'Svg')
  assert.match(desktopTree.source, /Anthropic Sans/)
  assert.match(desktopTree.source, /#9e91cb/) // Lavender starry nightcap
  assert.match(desktopTree.source, /#d97757/) // Terracotta Clawd

  const terminalTree = await hooks.get('ui.render')($, { component: 'AbovePrompt', surface: 'terminal' }, async () => passThrough)
  assert.equal(terminalTree.type, 'Box')
  assert.equal(terminalTree.children[0].type, 'Raster')
  assert.equal(terminalTree.children[0].columns, 7)

  // Submitting a new prompt immediately wakes Claude & hides AbovePrompt!
  await hooks.get('prompt.submit')($, { sessionId: 'c1', prompt: '帮我检查一下登录鉴权逻辑' }, async (e) => e)
  const awakeAgain = await hooks.get('ui.render')($, { component: 'AbovePrompt', surface: 'desktop' }, async () => passThrough)
  assert.equal(awakeAgain, passThrough)
})

test('Gemini CLI statusline and Web Sleep extension load cleanly and respect 10m idle threshold', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'somnia-gemini-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const somnia = createSomnia({ dir })

  writeHostActivity(dir, 'gemini', { running: false, idleSince: 1_000 })
  assert.equal(renderGeminiCliSleepLine({ somnia, dir, now: 5 * 60_000, locale: 'zh-CN' }), '')
  const line = renderGeminiCliSleepLine({ somnia, dir, now: 12 * 60_000, locale: 'zh-CN' })
  assert.match(line, /Gemini 正在睡眠/)

  // Verify web-sleep content script parses & initializes cleanly in a mocked browser DOM
  const webScript = fs.readFileSync(new URL('../web-sleep/content.js', import.meta.url), 'utf8')
  let scheduled = false
  runInNewContext(webScript, {
    location: { hostname: 'gemini.google.com' },
    navigator: { language: 'zh-CN' },
    document: {
      documentElement: { lang: 'zh-CN' },
      head: { appendChild: () => {} },
      body: { innerText: '' },
      querySelector: () => null,
      querySelectorAll: () => [],
      createElement: () => ({ setAttribute: () => {}, dataset: {}, style: {} }),
    },
    MutationObserver: class { observe() {} },
    window: { addEventListener: () => {} },
    setTimeout: () => { scheduled = true; return 1 },
    clearTimeout: () => {},
    setInterval: () => 1,
    clearInterval: () => {},
  })
  assert.equal(scheduled, true)
})

test('Gemini statusline CLI entrypoint runs cleanly via child_process and --help/--version exit 0', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'somnia-cli-check-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  createSomnia({ dir })
  writeHostActivity(dir, 'gemini', { running: false, idleSince: 1_000 })

  const geminiCli = fileURLToPath(new URL('../gemini-memory/statusline.js', import.meta.url))
  const res = spawnSync(process.execPath, [geminiCli, '--dir', dir], { input: '{}', encoding: 'utf8' })
  assert.equal(res.status, 0)
  assert.match(res.stdout, /Gemini/)

  const mainCli = fileURLToPath(new URL('../../bin/somnia.mjs', import.meta.url))
  const ver = spawnSync(process.execPath, [mainCli, '--version'], { encoding: 'utf8' })
  assert.equal(ver.status, 0)
  assert.equal(ver.stdout.trim(), '1.3.3')

  const help = spawnSync(process.execPath, [mainCli, '--help'], { encoding: 'utf8' })
  assert.equal(help.status, 0)
  assert.match(help.stdout, /somnia install/)
})
