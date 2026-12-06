import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { apply, buildRecallMessage, RECALL_MARKER } from './index.js'
import { createSomnia, EPISODE_SALIENT_MAX, toWellFormedString } from './core.js'

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'somnia-adapter-'))
const tool = { current: null }
const handlers = {}
const ctx = {
  on: (name, fn) => { handlers[name] = fn },
  get: () => null,
  effect: () => {},
  systemPrompt: { section: () => {} },
  tools: { register: (definition) => { tool.current = definition } },
}

apply(ctx, { idleMinutes: 10, dir, embed: () => [1, 0, 0] })
const state = await tool.current.execute({ action: 'state' })
if (!state.ok) throw new Error('adapter state failed')
if (state.result.idleMinutes !== 10) throw new Error('idleMinutes not applied')

const sessionEvent = handlers['session/event']
assert.equal(typeof sessionEvent, 'function', 'session/event handler must be registered')

// regression: no user-role message may be injected into agent/pre-step (it renders in the
// transcript). Retrieval is exposed through the system prompt and the memory tool only.
assert.equal(handlers['agent/pre-step'], undefined, 'agent/pre-step must not be registered (visible-injection bug)')

// knowledge update: newer subject value is current, superseded value is filtered
await tool.current.execute({ action: 'save', text: '出口用动态 IP', kind: 'fact', subject: '出口IP', confidence: 0.9 })
await new Promise((resolve) => setTimeout(resolve, 5))
await tool.current.execute({ action: 'save', text: '出口改用静态 IP', kind: 'fact', subject: '出口IP', confidence: 0.9 })

const userMessage = { role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: '出口现在用什么 IP' }] }
const injected = buildRecallMessage([userMessage], createSomnia({ dir }))
assert.ok(injected && injected.content[0].text.includes(RECALL_MARKER))
assert.ok(injected.content[0].text.includes('静态'))
assert.ok(!injected.content[0].text.includes('动态'), 'superseded value must be filtered out')

const guarded = buildRecallMessage([{ role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: RECALL_MARKER + ' 已注入' }] }], createSomnia({ dir }))
assert.equal(guarded, null, 'marker-bearing step must not re-inject')

// quality: raw chatter episodes must not enter the recall block; curated facts must
for (const chatter of ['发布到 GitHub 了吗？', '那么，你现在再看看这个余额功能怎么样']) {
  sessionEvent({ id: 'chatter' }, { type: 'user/message', data: { source: { kind: 'user' }, content: [{ type: 'text', text: chatter }] } })
}
await tool.current.execute({ action: 'save', text: 'Somnia v1.0.0 已发布到 GitHub', kind: 'fact', confidence: 0.9 })
const quality = buildRecallMessage([{ role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: '发布 GitHub' }] }], createSomnia({ dir }))
const qualityText = quality && quality.content[0].text ? quality.content[0].text : ''
assert.ok(qualityText.includes('Somnia v1.0.0'), 'curated fact must be recalled')
assert.ok(!qualityText.includes('余额功能怎么样'), 'chatter must not be injected')
assert.ok(!qualityText.includes('了吗'), 'question form must not be injected')

// session/event capture: a user message must be written to the episodic buffer
const beforeEpisodes = (await tool.current.execute({ action: 'state' })).result.episodes
sessionEvent({ id: 'sess-test' }, { type: 'user/message', data: { source: { kind: 'user' }, content: [{ type: 'text', text: '记住：出口现在用静态 IP' }] } })
const afterEpisodes = (await tool.current.execute({ action: 'state' })).result.episodes
assert.ok(afterEpisodes > beforeEpisodes, 'session/event must capture a user message as an episode')

fs.rmSync(dir, { recursive: true, force: true })
console.log('adapter ok', { entries: state.result.entries, episodes: state.result.episodes, visibleInjection: false, capture: true })

function fixture(t, config = {}, services = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'somnia-adapter-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const handlers = new Map()
  const timers = new Set()
  let dispose
  let tool
  t.mock.method(globalThis, 'setTimeout', (callback, delay) => {
    const timer = { callback, delay, unref() {} }
    timers.add(timer)
    return timer
  })
  t.mock.method(globalThis, 'clearTimeout', (timer) => timers.delete(timer))
  const ctx = {
    on: (name, handler) => handlers.set(name, handler),
    get: (name) => services[name],
    effect: (setup) => { dispose = setup() },
    systemPrompt: { section: () => {} },
    tools: { register: (definition) => { tool = definition } },
  }
  apply(ctx, { dir, ...config })
  t.after(() => dispose?.())
  return { dir, handlers, timers, tool }
}

test('one idle agent cannot schedule a dream while another agent is active', (t) => {
  const { handlers, timers } = fixture(t)
  const status = handlers.get('agent/status')
  const background = { id: 'background', status: 'idle' }
  const foreground = { id: 'foreground', status: 'running' }
  status({ agent: foreground, status: 'running' })
  status({ agent: background, status: 'idle' })
  assert.equal(timers.size, 0)
  status({ agent: foreground, status: 'idle' })
  assert.equal(timers.size, 1)
})

test('user inbox activity immediately cancels the pending idle timer', async (t) => {
  const { handlers, timers, tool } = fixture(t)
  const agent = { id: 'agent', status: 'idle' }
  handlers.get('agent/status')({ agent, status: 'idle' })
  assert.equal(timers.size, 1)
  handlers.get('agent/inbox/inserted')({ agent, message: { source: { kind: 'user' } } })
  assert.equal(timers.size, 0)
  assert.equal((await tool.execute({ action: 'state' })).result.state, 'awake')
})

test('an explicit zero idle setting keeps automatic dreaming disabled', async (t) => {
  const { handlers, timers, tool } = fixture(t, { idleMinutes: 0 })
  const agent = { id: 'agent', status: 'idle' }
  handlers.get('agent/status')({ agent, status: 'idle' })
  assert.equal(timers.size, 0)
  assert.equal((await tool.execute({ action: 'state' })).result.idleMinutes, 0)
  await assert.rejects(tool.execute({ action: 'config', idleMinutes: 1 }), /Unknown memory action/)
  assert.equal(timers.size, 0)
})

test('an idle backlog resumes once the cooldown expires and stops when drained', async (t) => {
  let clock = Date.UTC(2026, 10, 21, 12)
  t.mock.method(Date, 'now', () => clock)
  const freshCounts = []
  const { handlers, timers } = fixture(t, { idleMinutes: 1 }, {
    llm: { async *stream({ messages }) {
      const user = messages[0].content[0].text
      freshCounts.push(JSON.parse(user).episodes.filter((episode) => !episode.replayed).length)
      yield { type: 'text-delta', text: '{"ops":[]}' }
    } },
    agentDefaultModel: { currentSelection: () => ({ provider: 'synthetic-provider', model: 'synthetic-model' }) },
  })
  for (let index = 0; index < EPISODE_SALIENT_MAX + 10; index += 1) {
    handlers.get('session/event')({ id: 'backlog' }, { type: 'user/message', data: {
      source: { kind: 'user' }, content: `Remember the synthetic production checklist item ${index} before deployment.`,
    } })
  }
  async function expireTimer(delay) {
    assert.equal(timers.size, 1)
    const timer = [...timers][0]
    assert.equal(timer.delay, delay)
    timers.delete(timer)
    clock += delay
    timer.callback()
    await new Promise((resolve) => setImmediate(resolve))
  }
  handlers.get('agent/status')({ agent: { id: 'backlog' }, status: 'idle' })
  await expireTimer(60_000)
  assert.deepEqual(freshCounts, [EPISODE_SALIENT_MAX])
  await expireTimer(6 * 60 * 60 * 1000)
  assert.deepEqual(freshCounts, [EPISODE_SALIENT_MAX, 10])
  assert.equal(timers.size, 0)
})

test('foreground activity aborts the DeepSeek model stream', async (t) => {
  let request
  let close
  const services = {
    llm: {
      async *stream(options) {
        request = options
        await new Promise((resolve) => { close = resolve })
      },
    },
    agentDefaultModel: {
      currentSelection: () => ({ provider: 'synthetic-provider', model: 'synthetic-model' }),
    },
  }
  const { handlers, tool } = fixture(t, {}, services)
  handlers.get('session/event')({ id: 'session' }, { type: 'user/message', data: {
    source: { kind: 'user' }, content: 'Remember the synthetic checklist needed before a release is complete.',
  } })
  const dream = tool.execute({ action: 'dream' })
  try {
    assert.ok(request?.signal)
    handlers.get('agent/inbox/inserted')({ message: { source: { kind: 'user' } } })
    assert.equal(request.signal.aborted, true)
  } finally {
    close?.()
    await dream
  }
})

test('capture accepts text-form user content and ignores host messages', async (t) => {
  const { handlers, tool } = fixture(t)
  const event = handlers.get('session/event')
  event({ id: 'session' }, { type: 'user/message', data: { source: { kind: 'tool' }, content: 'Internal message' } })
  for (const prefix of ['/', '<', '[']) {
    event({ id: 'session' }, { type: 'user/message', data: { source: { kind: 'user' }, content: `${prefix}${'protocol payload '.repeat(90)}` } })
  }
  event({ id: 'session' }, { type: 'user/message', data: { source: { kind: 'user' }, content: 'Remember the synthetic workspace preference' } })
  assert.equal((await tool.execute({ action: 'state' })).result.episodes, 1)
})

test('long messages redact credentials before chunking or truncation', (t) => {
  const { dir, handlers } = fixture(t, { idleMinutes: 0 })
  const token = `sk-${'fixture'.repeat(5)}`
  const first = `${'a'.repeat(545)} ${token} ${'b'.repeat(2705)} `
  assert.ok(first.length < 3300 && first.length + token.length > 3300)
  handlers.get('session/event')({ id: 'credentials' }, {
    type: 'user/message',
    data: { source: { kind: 'user' }, content: `${first}${token} closing sentence.` },
  })
  const episodes = fs.readFileSync(path.join(dir, 'episodes.jsonl'), 'utf8')
  assert.ok(!episodes.includes('sk-') && !episodes.includes('fixture'), 'no part of either credential is stored')
  assert.equal((episodes.match(/\[secret\]/g) ?? []).length, 2)
  assert.ok(episodes.includes('closing sentence.'))
})

test('capture preserves Unicode code points and complete redaction markers at chunk boundaries', (t) => {
  const { dir, handlers } = fixture(t, { idleMinutes: 0 })
  const truncated = `${'a'.repeat(549)}🧪${'界'.repeat(48)}🧪${'界'.repeat(2698)}🧪${'tail'.repeat(20)}`
  const marker = `${'b'.repeat(545)} sk-${'fixture'.repeat(5)} ${'c'.repeat(70)}`
  const event = handlers.get('session/event')
  for (const [id, message] of [['unicode', truncated], ['marker', marker]]) {
    event({ id }, { type: 'user/message', data: { source: { kind: 'user' }, content: message } })
  }
  const episodes = fs.readFileSync(path.join(dir, 'episodes.jsonl'), 'utf8').trim().split('\n').map((line) => JSON.parse(line))
  assert.ok(episodes.every(({ text }) => text.length <= 600 && (typeof text.isWellFormed === 'function' ? text.isWellFormed() : toWellFormedString(text) === text)))
  assert.ok(episodes.some(({ session, text }) => session === 'marker' && text.includes('[secret]')))
  const unicode = episodes.filter(({ session }) => session === 'unicode').map(({ text }) => text).join('')
  assert.equal(unicode.length, 3299)
  assert.equal(unicode.slice(547, 553), 'aa🧪界界')
  assert.equal(unicode.slice(597, 603), '界界🧪界界')
})

test('the model-facing memory tool cannot sync rules to files', async (t) => {
  const { tool } = fixture(t, { idleMinutes: 0 })
  assert.ok(!tool.parameters.properties.action.enum.includes('sync-rules'))
  assert.ok(!Object.hasOwn(tool.parameters.properties, 'file'))
  await assert.rejects(tool.execute({ action: 'sync-rules' }), /unknown memory action/i)
})

test('the memory tool recalls both current facts for a subject in distinct scopes', async (t) => {
  const { tool } = fixture(t, { idleMinutes: 0 })
  for (const [project, format] of [['Alpha', 'CSV'], ['Beta', 'Markdown']]) {
    const saved = await tool.execute({
      action: 'save',
      text: `${project} workspace report format is ${format}`,
      kind: 'fact',
      subject: 'workspace report format',
    })
    const edited = await tool.execute({
      action: 'edit',
      id: saved.result.id,
      scope: { object: project, situation: 'reporting' },
    })
    assert.equal(edited.result.changed, true)
  }

  const recalled = await tool.execute({ action: 'recall', query: 'Alpha Beta workspace report format' })
  assert.equal(recalled.ok, true)
  const currentProjects = recalled.result.entries
    .filter((entry) => !entry.superseded)
    .map((entry) => entry.scope.object)
    .sort()
  assert.deepEqual(currentProjects, ['Alpha', 'Beta'])
})

test('long user messages over 600 chars are chunked rather than dropped, and systemPrompt fuses workspace + live query', async (t) => {
  let promptFn
  const dir2 = fs.mkdtempSync(path.join(os.tmpdir(), 'somnia-adapter-live-'))
  t.after(() => fs.rmSync(dir2, { recursive: true, force: true }))
  const localHandlers = new Map()
  let registeredTool
  const mockCtx = {
    on: (name, fn) => localHandlers.set(name, fn),
    get: () => null,
    effect: () => {},
    agents: { currentInitiator: () => ({ session: { id: 's-live' } }) },
    workingDirectory: { get: () => '/workspace/somnia' },
    systemPrompt: { section: (def) => { promptFn = def.text } },
    tools: { register: (def) => { registeredTool = def } },
  }
  apply(mockCtx, { idleMinutes: 0, dir: dir2 })
  const longMsg = 'PowerShell troubleshooting detail: ' + 'curl.exe -L resolves Invoke-WebRequest alias issues cleanly. '.repeat(14)
  assert.ok(longMsg.length > 750)
  localHandlers.get('session/event')({ id: 's-live' }, { type: 'user/message', data: { source: { kind: 'user' }, content: longMsg } })
  const st = await registeredTool.execute({ action: 'state' })
  assert.ok(st.result.episodes >= 2, 'messages >600 chars must be split into chunks instead of dropped')

  // Save a background scoped note that ONLY enters injectText when context matches (>= 1.8 relevance)
  const saved = await registeredTool.execute({ action: 'save', text: 'Use curl.exe -L for PowerShell downloads', kind: 'note', cues: ['troubleshooting', 'Invoke-WebRequest'] })
  await registeredTool.execute({ action: 'edit', id: saved.result.id, scope: { object: 'PowerShell', situation: 'CLI' } })
  await registeredTool.execute({ action: 'hide', id: saved.result.id })
  assert.match(promptFn(), /curl\.exe -L/, 'systemPrompt must fuse live session query so relevant background scoped notes surface')
})

test('memory tools return lossless JSON without undefined optional fields', async (t) => {
  const { tool } = fixture(t)
  const note = 'Use violet charts for the paper-lantern benchmark.'
  const saved = await tool.execute({ action: 'save', text: note, kind: 'preference', pinned: true })
  assert.deepEqual(saved, JSON.parse(JSON.stringify(saved)))
  assert.equal(saved.result.text, note)
  const found = await tool.execute({ action: 'search', query: 'paper-lantern charts' })
  assert.deepEqual(found, JSON.parse(JSON.stringify(found)))
  assert.ok(found.result.some((entry) => entry.text === note))
})
