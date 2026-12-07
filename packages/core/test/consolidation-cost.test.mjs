import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { EXISTING_PROMPT_BUDGET, MAX_OPS_PER_DREAM, OPS_SYSTEM, applyOps, buildOpsRequest, opsPrompt, promptText, resolveOpIds } from '../src/consolidate.js'
import { IDLE_MAX_WAIT_MS, IDLE_MIN_BATCH, createSomnia, isLowValueEpisode } from '../src/somnia.js'
import { consolidationModel } from '../../mcp/llm.js'
import { parseConsolidationModel } from '../../dsh-memory/index.js'

const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const now = Date.UTC(2026, 11, 6, 12)

test('long ids are sent as short aliases and model ops are mapped back to the real ids', () => {
  const entries = [{ id: uuid(1), section: 'notes', text: 'The deploy script lives in ops/deploy.sh.' }]
  const episodes = [{ id: uuid(2), t: now, text: 'Remember: the deploy script moved to ops/release.sh.' }]
  const { user, aliases } = buildOpsRequest({ entries }, episodes, now)
  const payload = JSON.parse(user)
  assert.equal(payload.existing[0].id, 'M1')
  assert.equal(payload.episodes[0].id, 'E1')
  assert.equal(user.includes(uuid(1)), false)
  const ops = resolveOpIds([{ op: 'update', id: 'M1', episodes: ['E1', 'unknown'] }, { op: 'noop' }], aliases)
  assert.deepEqual(ops[0], { op: 'update', id: uuid(1), episodes: [uuid(2), 'unknown'] })
  assert.deepEqual(ops[1], { op: 'noop' })
})

test('short ids are kept, and aliasing turns off when a real id already looks like an alias', () => {
  const short = buildOpsRequest({ entries: [] }, [{ id: 'D1:3', t: now, text: 'I adopted a dog.' }], now)
  assert.equal(JSON.parse(short.user).episodes[0].id, 'D1:3')
  assert.equal(short.aliases.size, 0)
  const clash = buildOpsRequest({ entries: [{ id: 'M1', section: 'notes', text: 'x' }] }, [{ id: uuid(3), t: now, text: 'I adopted a dog.' }], now)
  assert.equal(JSON.parse(clash.user).episodes[0].id, uuid(3))
  assert.equal(clash.aliases.size, 0)
})

test('the same date stamp and capture minute are sent once; verbatim repeats merge only at the same date', () => {
  const episodes = [
    { id: 'a', t: now, text: '1:56 pm on 8 May, 2023 · Caroline: I went to a support group today.' },
    { id: 'b', t: now, text: '1:56 pm on 8 May, 2023 · Melanie: That sounds great.' },
    { id: 'c', t: now, text: '1:56 pm on 8 May, 2023 · Melanie: That sounds great.' },
    { id: 'd', t: now, text: '2:10 pm on 9 May, 2023 · Melanie: That sounds great.' },
    { id: 'e', t: now, text: 'Plain capture without a stamp.' },
    { id: 'f', t: now + 1000, text: 'Second plain capture in the same minute.' },
    { id: 'g', t: now + 120_000, text: 'Third plain capture, later.' },
  ]
  const sent = JSON.parse(opsPrompt({ entries: [] }, episodes, now)).episodes
  assert.deepEqual(sent.map((episode) => episode.id), ['a', 'b', 'd', 'e', 'f', 'g'])
  assert.match(sent[0].text, /^1:56 pm on 8 May, 2023 · Caroline/)
  assert.equal(sent[1].text, 'Melanie: That sounds great.')
  assert.match(sent[2].text, /^2:10 pm on 9 May, 2023 · /, 'a new date keeps its stamp')
  assert.equal('t' in sent[0], false, 'stamped excerpts carry their date in the text')
  assert.equal(sent[3].t, '2026-12-06T12:00Z')
  assert.equal('t' in sent[4], false, 'same minute as the excerpt before it')
  assert.equal(sent[5].t, '2026-12-06T12:02Z')
  assert.match(OPS_SYSTEM, /without "t" has the time of the one before it/)
})

test('pasted tool output is shortened in the prompt only', () => {
  const log = ['Build failed:', ...Array.from({ length: 12 }, (_, i) => `    at step${i} (build.js:${i}:1)`), 'The fix was to pin node 20.'].join('\n')
  const short = promptText(log)
  assert.ok(short.length < log.length)
  assert.match(short, /\[…\]/)
  assert.match(short, /pin node 20/)
  assert.equal(promptText('one line'), 'one line')
})

test('captured (single-line) stack traces are shortened and, when they are most of a message, left out', () => {
  const trace = 'Build log: ' + Array.from({ length: 8 }, (_, i) => `at compile (a.js:${i}:1)`).join(' ') + ' ERROR 500 build failed'
  assert.equal(promptText(trace), 'Build log: at compile (a.js:0:1) at compile (a.js:1:1) […] ERROR 500 build failed')
  assert.equal(isLowValueEpisode(trace), true)
  const python = 'Traceback (most recent call last): ' + Array.from({ length: 7 }, (_, i) => `File "/app/x${i}.py", line ${i + 3}, in run`).join(' ') + ' ValueError: bad'
  assert.equal(isLowValueEpisode(python), true)
  const decision = 'We decided to move auth into a separate service next sprint. The current error is: at login (auth.js:10:2) at handler (srv.js:4:9) at run (x.js:1:1) at main (y.js:2:2), which shows the token check fails.'
  assert.equal(isLowValueEpisode(decision), false)
  assert.match(promptText(decision), /^We decided to move auth.*\[…\]/)
  const question = 'Why does compile fail at a.js:3:1 when I run npm test? I changed the config yesterday.'
  assert.equal(promptText(question), question)
  assert.equal(isLowValueEpisode(question), false)
})

test('triage leaves out pure small talk and log dumps, never instructions or corrections', () => {
  for (const text of ['Bye!', 'You too, take care!', 'Thanks so much 😊', 'haha nice']) assert.equal(isLowValueEpisode(text), true, text)
  const dump = Array.from({ length: 10 }, (_, i) => `2026-12-06T10:0${i % 10}:00 GET /api/v1/items/${i} 200 12ms`).join('\n')
  assert.equal(isLowValueEpisode(dump), true)
  for (const text of ['Remember: bye means end the session.', 'That is wrong, the port is 8080.', 'Thanks! I moved to Lisbon last week.',
    'I adopted a third dog in 2020, her name is Panda.']) assert.equal(isLowValueEpisode(text), false, text)
})

test('model ops are capped per consolidation', () => {
  const episodes = Array.from({ length: MAX_OPS_PER_DREAM + 5 }, (_, i) => ({ id: `ep${i}`, t: now, text: `Remember: build server ${i} runs on port ${8000 + i}.` }))
  const ops = episodes.map((episode, i) => ({ op: 'add', section: 'notes', text: `Build server ${i} uses port ${8000 + i}`,
    scope: { object: `build server ${i}`, situation: 'ci' }, quote: episode.text, episodes: [episode.id], confidence: 0.9 }))
  const result = applyOps(ops, { entries: [] }, now, episodes)
  assert.equal(MAX_OPS_PER_DREAM, 20)
  assert.equal(result.results.length, MAX_OPS_PER_DREAM)
  assert.match(OPS_SYSTEM, new RegExp(`at most ${MAX_OPS_PER_DREAM} ops`))
})

test('the existing-memory budget is unchanged', () => {
  assert.deepEqual({ ...EXISTING_PROMPT_BUDGET }, { maxEntries: 80, maxChars: 24_000, perEpisode: 3, recent: 10 })
})

function store(t, clock) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'somnia-cost-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const calls = []
  const somnia = createSomnia({ dir, now: () => clock.t, generate: async ({ user }) => { calls.push(JSON.parse(user)); return '{"ops":[{"op":"noop"}]}' } })
  return { somnia, calls }
}

const chat = (i) => `I spent the afternoon repainting the garden shed, colour number ${i} looked best in the evening light.`

test('a small idle batch waits; a manual run does not', async (t) => {
  const clock = { t: now }
  const { somnia, calls } = store(t, clock)
  for (let i = 0; i < 5; i += 1) assert.ok(somnia.capture('s', chat(i)))
  clock.t += 60_000
  const idle = await somnia.dream('idle')
  assert.equal(idle.deferred, true)
  assert.equal(calls.length, 0)
  const manual = await somnia.dream('manual')
  assert.equal(manual.engine, 'model')
  assert.equal(calls.length, 1)
  assert.equal(calls[0].episodes.filter((episode) => !episode.replayed).length, 5)
})

test('an idle run goes ahead for an explicit instruction, a full batch, or excerpts that waited long enough', async (t) => {
  const explicit = { t: now }
  const a = store(t, explicit)
  a.somnia.capture('s', chat(1))
  a.somnia.capture('s', 'Remember: always run the release checklist before tagging.')
  explicit.t += 60_000
  assert.equal((await a.somnia.dream('idle')).engine, 'model')

  const full = { t: now }
  const b = store(t, full)
  for (let i = 0; i < IDLE_MIN_BATCH; i += 1) b.somnia.capture('s', chat(i))
  full.t += 60_000
  assert.equal((await b.somnia.dream('idle')).engine, 'model')

  const waited = { t: now }
  const c = store(t, waited)
  c.somnia.capture('s', chat(1))
  waited.t += 60_000
  assert.equal((await c.somnia.dream('idle')).deferred, true)
  waited.t += IDLE_MAX_WAIT_MS
  assert.equal((await c.somnia.dream('idle')).engine, 'model')
  assert.equal(c.calls.length, 1)
})

test('consolidation model settings default to the previous behavior', () => {
  assert.equal(consolidationModel({}, 'deepseek-chat'), 'deepseek-chat')
  assert.equal(consolidationModel({ SOMNIA_MODEL: 'a' }, 'deepseek-chat'), 'a')
  assert.equal(consolidationModel({ SOMNIA_MODEL: 'a', SOMNIA_CONSOLIDATION_MODEL: ' b ' }, 'deepseek-chat'), 'b')
  assert.equal(consolidationModel({ SOMNIA_CONSOLIDATION_MODEL: '  ' }, 'deepseek-chat'), 'deepseek-chat')
  assert.equal(parseConsolidationModel(undefined), undefined)
  assert.equal(parseConsolidationModel('no-slash'), undefined)
  assert.deepEqual(parseConsolidationModel('deepseek/deepseek-chat'), { provider: 'deepseek', model: 'deepseek-chat' })
  assert.deepEqual(parseConsolidationModel({ provider: 'p', model: 'm' }), { provider: 'p', model: 'm' })
})
