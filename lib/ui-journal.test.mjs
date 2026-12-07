import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { Script } from 'node:vm'
import { createSomnia } from '../packages/core/src/somnia.js'
import { describeEnvProvider } from '../packages/mcp/llm.js'
import { privacyNotice } from './setup.js'
import { startUiServer } from './ui-server.js'

const generate = async ({ user }) => {
  const { episodes } = JSON.parse(user)
  return {
    text: JSON.stringify({
      ops: episodes.filter((episode) => !episode.replayed).map((episode) => ({
        op: 'add', section: 'procedures', text: episode.text, scope: { object: 'demo project', situation: 'when installing' },
        episodes: [episode.id], quote: episode.text,
      })),
    }),
  }
}

async function start(t, options = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'somnia-ui-journal-'))
  const ui = await startUiServer({ dir, port: 0, openBrowser: false, ...options })
  t.after(() => { ui.server.close(); fs.rmSync(dir, { recursive: true, force: true }) })
  const headers = { 'Content-Type': 'application/json', 'X-Somnia-Token': ui.token }
  const post = (route, body) => fetch(`${ui.url}${route}`, { method: 'POST', headers, body: JSON.stringify(body) })
  const overview = async () => (await fetch(`${ui.url}/api/overview`, { headers })).json()
  return { dir, ui, post, overview }
}

test('the page script compiles in both languages and shows localized labels', async (t) => {
  for (const [locale, expected] of [['en', 'Select all shown'], ['zh-CN', '清除选择']]) {
    const { ui } = await start(t, { locale })
    const html = await (await fetch(ui.url)).text()
    assert.doesNotThrow(() => new Script(html.match(/<script nonce="[^"]+">([\s\S]*?)<\/script>/)[1]))
    assert.ok(html.includes(expected))
    assert.doesNotMatch(html, /已睡 42 分钟|42 min/, 'the sleep preview must not hard-code a duration')
  }
})

test('the Consolidate button keeps each memory\'s origin host and writes one run report', async (t) => {
  const { dir, ui, post, overview } = await start(t, { generate, providerLabel: 'demo model', locale: 'en' })
  for (const host of ['claude', 'codex', 'gemini', 'dsh']) {
    createSomnia({ dir, access: { host } }).capture(host, `From now on, always run the ${host} checks.`)
  }
  const res = await post('/api/dream', {})
  assert.equal(res.status, 200)
  const state = await overview()
  assert.deepEqual(state.entries.map((entry) => entry.originHost).sort(), ['claude', 'codex', 'dsh', 'gemini'])
  assert.match(state.report, /- Scope: all clients/)
  assert.match(state.report, /- Batches: 4/)
  assert.deepEqual(state.provider, { enabled: true, label: 'demo model' })
  assert.ok(state.snapshotInfo.every((item) => Number.isFinite(item.at) && Number.isInteger(item.entries)))
})

test('the Consolidate button is labelled by whether a model is configured', async (t) => {
  for (const [locale, local, model] of [['en', 'Consolidate locally', 'Consolidate with model'], ['zh-CN', '整理本地记忆', '用模型整理']]) {
    const { ui } = await start(t, { locale })
    const html = await (await fetch(ui.url)).text()
    // Initial markup is the local label; the page script switches it when the overview reports a provider.
    assert.match(html, new RegExp(`id="dream-now-btn">${local}<`))
    assert.match(html, /provider\.enabled \? t\('用模型整理', 'Consolidate with model'\)/)
    assert.ok(html.includes(model))
  }
})

test('without a provider the page says nothing is sent and consolidation adds no memories', async (t) => {
  const { dir, post, overview } = await start(t)
  createSomnia({ dir, access: { host: 'claude' } }).capture('s', 'From now on, always run the claude checks.')
  await post('/api/dream', {})
  const state = await overview()
  assert.equal(state.provider.enabled, false)
  assert.equal(state.entries.length, 0)
})

test('the batch endpoint needs the page token, validates ids, and applies one change at once', async (t) => {
  const { dir, ui, post, overview } = await start(t)
  const local = createSomnia({ dir })
  const ids = []
  for (const text of ['one', 'two', 'three']) ids.push((await local.action({ action: 'save', text })).id)

  const noToken = await fetch(`${ui.url}/api/batch`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ op: 'forget', ids }) })
  assert.equal(noToken.status, 403)
  assert.equal((await overview()).entries.length, 3)

  assert.equal((await post('/api/batch', { op: 'forget', ids: [] })).status, 400)
  assert.equal((await post('/api/batch', { op: 'nope', ids })).status, 400)
  assert.equal((await post('/api/batch', { op: 'forget', ids: [{ $ne: 1 }] })).status, 400)
  assert.equal((await overview()).entries.length, 3)

  const pinned = await (await post('/api/batch', { op: 'pin', ids: ids.slice(0, 2) })).json()
  assert.equal(pinned.changed, 2)
  assert.equal((await overview()).entries.filter((entry) => entry.pinned).length, 2)

  const before = (await overview()).snapshotInfo.length
  const forgot = await (await post('/api/batch', { op: 'forget', ids: [ids[0], ids[1], 'unknown'] })).json()
  assert.deepEqual(forgot, { changed: 2, missing: ['unknown'] })
  const after = await overview()
  assert.equal(after.entries.length, 1)
  assert.equal(after.snapshotInfo.length - before, 1, 'one snapshot for the whole batch')
  assert.equal(after.snapshotInfo[0].entries, 3, 'the snapshot holds the memories before removal')

  assert.equal((await post('/api/restore', { name: after.snapshotInfo[0].name })).status, 200)
  assert.equal((await overview()).entries.length, 3)
})

test('the install notice says nothing is sent by default and names the Harness exception', () => {
  const plain = privacyNotice(['claude'], 'en').join('\n')
  assert.match(plain, /nothing is sent to any model/)
  assert.match(plain, /--provider env/)
  assert.doesNotMatch(plain, /DeepSeek Harness/)
  assert.match(privacyNotice(['dsh'], 'en').join('\n'), /DeepSeek Harness consolidates with the model you selected/)
  assert.match(privacyNotice(['claude'], 'zh-CN').join('\n'), /默认不会向任何模型发送数据/)
})

test('the provider description names the host that would receive excerpts', () => {
  assert.equal(describeEnvProvider({}), null)
  assert.equal(describeEnvProvider({ OPENAI_API_KEY: 'x' }), 'api.openai.com')
  assert.equal(describeEnvProvider({ SOMNIA_API_KEY: 'x' }), 'api.deepseek.com')
  assert.equal(describeEnvProvider({ SOMNIA_API_KEY: 'x', SOMNIA_BASE_URL: 'https://models.example.test/v1' }), 'models.example.test')
  assert.equal(describeEnvProvider({ ANTHROPIC_API_KEY: 'x' }), 'api.anthropic.com')
})
