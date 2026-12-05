import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { createSomnia, resolveSomniaDir } from '../src/somnia.js'

test('ecological niche smart mode keeps personal venting inside origin AI while sharing engineering rules', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'somnia-niche-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const somnia = createSomnia({ dir })

  // 1. Personal venting captured and saved in DeepSeek (dsh)
  somnia.capture('s-dsh', '今天跟室友吵架了心里特别烦心难过，跟你说说心里话', { host: 'dsh' })
  const ventEntry = await somnia.action(
    { action: 'save', kind: 'note', text: '最近因为室友矛盾心情烦心失眠' },
    { host: 'dsh' },
  )
  assert.equal(ventEntry.originHost, 'dsh')
  assert.equal(ventEntry.visibility, 'host-only')

  // 2. Engineering rule saved in Claude
  const ruleEntry = await somnia.action(
    { action: 'save', kind: 'preference', text: '以后所有脚本默认保持零第三方运行时依赖', pinned: true },
    { host: 'claude' },
  )
  assert.equal(ruleEntry.originHost, 'claude')
  assert.notEqual(ruleEntry.visibility, 'host-only')

  // DeepSeek sees both its own private vent AND Claude's shared engineering rule
  const dshPrompt = somnia.injectText('写个脚本', { host: 'dsh' })
  assert.match(dshPrompt, /零第三方运行时依赖/)
  const dshRecall = await somnia.action({ action: 'recall', query: '室友 烦心 矛盾' }, { host: 'dsh' })
  assert.equal(dshRecall.entries.length, 1)
  assert.ok(dshRecall.episodes.length >= 1)

  // Codex sees Claude's engineering rule, but NEVER sees DeepSeek's personal vent (entry or episode!)
  const codexPrompt = somnia.injectText('室友 烦心 写个脚本', { host: 'codex' })
  assert.match(codexPrompt, /零第三方运行时依赖/)
  assert.doesNotMatch(codexPrompt, /烦心|室友/)

  const codexRecall = await somnia.action({ action: 'recall', query: '室友 烦心 吵架' }, { host: 'codex' })
  assert.equal(codexRecall.entries.length, 0)
  assert.equal(codexRecall.episodes.length, 0)
})

test('isolated sharing mode walls off a host in both directions and file mirror preserves visibility', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'somnia-isolated-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const somnia = createSomnia({ dir })

  await somnia.action({ action: 'save', kind: 'fact', text: '全局共享架构规范 v2' }, { host: 'claude' })
  await somnia.action({ action: 'config', host: 'gemini', sharing: 'isolated' })
  const priv = await somnia.action({ action: 'save', kind: 'fact', text: 'Gemini 独立包间专属草稿' }, { host: 'gemini' })
  assert.equal(priv.visibility, 'host-only')

  // Isolated Gemini sees only its own memories, not Claude's
  const geminiList = await somnia.action({ action: 'list' }, { host: 'gemini' })
  assert.equal(geminiList.length, 1)
  assert.match(geminiList[0].text, /Gemini 独立包间/)

  // Claude does not see isolated Gemini's memory
  const claudeList = await somnia.action({ action: 'list' }, { host: 'claude' })
  assert.equal(claudeList.length, 1)
  assert.match(claudeList[0].text, /全局共享架构规范/)

  // Reload from disk + file mirror round-trip keeps originHost & visibility intact
  const reloaded = createSomnia({ dir })
  const adminAll = await reloaded.action({ action: 'list' })
  const reloadedPriv = adminAll.find((e) => e.id === priv.id)
  assert.equal(reloadedPriv.originHost, 'gemini')
  assert.equal(reloadedPriv.visibility, 'host-only')
})

test('per-host soft disable stops capture/recall and resolveSomniaDir honors legacy .dsh/memory', async (t) => {
  const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), 'somnia-home-'))
  t.after(() => fs.rmSync(fakeHome, { recursive: true, force: true }))

  // Fresh home -> ~/.somnia/memory
  assert.equal(resolveSomniaDir(undefined, {}, fakeHome), path.join(fakeHome, '.somnia', 'memory'))

  // Existing DSH user with ~/.dsh/memory -> seamlessly reuses ~/.dsh/memory
  const legacyDir = path.join(fakeHome, '.dsh', 'memory')
  fs.mkdirSync(legacyDir, { recursive: true })
  assert.equal(resolveSomniaDir(undefined, {}, fakeHome), legacyDir)

  const somnia = createSomnia({ dir: legacyDir })
  const cfg = await somnia.action({ action: 'config', host: 'codex', enabled: false })
  assert.equal(cfg.hostConfig.enabled, false)
  assert.equal(cfg.uninstallCommand, 'somnia uninstall codex')
  assert.equal(somnia.capture('s1', '记住：这条不应该被禁用的宿主捕获', { host: 'codex' }), false)
})
