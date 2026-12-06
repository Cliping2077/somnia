import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { createSomnia, EPISODE_MAX, EPISODE_SALIENT_MAX } from '../src/somnia.js'

const now = Date.UTC(2026, 11, 4, 12)
const noop = '{"ops":[{"op":"noop"}]}'
// Batch size under test: one full batch plus a remainder of 10.
const N = EPISODE_SALIENT_MAX

function fixture(t, generate) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'somnia-continuation-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const open = (model = generate) => createSomnia({ dir, now: () => now, generate: model })
  return open
}

function captureRange(store, start, end) {
  for (let i = start; i < end; i += 1) {
    assert.ok(store.capture('test', `Remember deployment rule number ${i}`, { id: `ep-${i}` }))
  }
}

function fresh(episodes) {
  return episodes.filter((episode) => !episode.replayed).map((episode) => episode.id)
}

test('same-clock batches survive restart and cap fresh episodes plus replay', async (t) => {
  const batches = []
  const open = fixture(t, async ({ user }) => {
    batches.push(JSON.parse(user).episodes)
    return noop
  })
  const first = open()
  captureRange(first, 0, N + 10)
  assert.equal((await first.dream()).backlogRemaining, 10)

  // Simulate a restart before the compatibility timestamps have been written to state.json.
  fs.writeFileSync(first.paths.state, JSON.stringify({ lastDreamAt: now }))
  const second = open()
  assert.equal((await second.dream()).backlogRemaining, 0)
  assert.equal((await open().dream()).engine, 'maintenance')
  assert.deepEqual(batches.map((batch) => fresh(batch).length), [N, 10])
  assert.deepEqual(batches.flatMap(fresh), Array.from({ length: N + 10 }, (_, i) => `ep-${i}`))
  assert.ok(batches.every((batch) => batch.length <= EPISODE_SALIENT_MAX))
  assert.ok(batches[1].some((ep) => ep.replayed))
  assert.ok(batches[1].filter((ep) => ep.replayed).every((ep) => fresh(batches[0]).includes(ep.id)))

  captureRange(second, N + 10, N + 11)
  assert.equal((await open().dream()).engine, 'model')
  assert.deepEqual(fresh(batches[2]), [`ep-${N + 10}`])
})

test('legacy timestamp migration conservatively retains equal-time episodes', async (t) => {
  let sent
  const open = fixture(t, async ({ user }) => {
    sent = JSON.parse(user).episodes
    return noop
  })
  const store = open()
  fs.writeFileSync(store.paths.state, JSON.stringify({ lastDreamAt: now }))
  fs.writeFileSync(store.paths.episodes, JSON.stringify({ id: 'older', t: now - 1, text: 'Remember an older rule' }) + '\n')
  captureRange(store, 0, 1)

  assert.equal((await store.dream()).engine, 'model')
  assert.deepEqual(fresh(sent), ['ep-0'])
  assert.ok(sent.some((episode) => episode.id === 'older' && episode.replayed))
  assert.equal((await open().dream()).engine, 'maintenance')
})

test('a retired continuation anchor does not lose same-clock pending episodes', async (t) => {
  const batches = []
  const open = fixture(t, async ({ user }) => {
    batches.push(JSON.parse(user).episodes)
    return noop
  })
  const store = open()
  captureRange(store, 0, N + 10)
  assert.equal((await store.dream()).backlogRemaining, 10)
  const filler = Array.from({ length: EPISODE_MAX - 10 }, (_, i) => JSON.stringify({
    id: `filler-${i}`, t: now, text: 'ok',
  })).join('\n')
  fs.appendFileSync(store.paths.episodes, filler + '\n')

  assert.equal((await open().dream()).backlogRemaining, 0)
  assert.deepEqual(fresh(batches[1]), Array.from({ length: 10 }, (_, i) => `ep-${i + N}`))
  assert.ok(fs.existsSync(store.paths.archive))
})

test('caller-supplied duplicate IDs cannot alias fresh and replayed evidence', async (t) => {
  const batches = []
  const open = fixture(t, async ({ user }) => {
    batches.push(JSON.parse(user).episodes)
    return noop
  })
  const store = open()
  captureRange(store, 0, N)
  assert.equal((await store.dream()).backlogRemaining, 0)
  assert.ok(store.capture('test', 'Remember a different rule with a reused ID', { id: 'ep-0' }))

  assert.equal((await open().dream()).engine, 'model')
  assert.equal(fresh(batches[1]).length, 1)
  assert.equal(new Set(batches[1].map((ep) => ep.id)).size, batches[1].length)
  assert.equal((await open().dream()).engine, 'maintenance')
})

test('a failed memory commit retries the same batch on the same instance', async (t) => {
  const batches = []
  const open = fixture(t, async ({ user }) => {
    batches.push(fresh(JSON.parse(user).episodes))
    return noop
  })
  const store = open()
  captureRange(store, 0, 1)

  const rename = fs.renameSync
  let failCommit = true
  t.mock.method(fs, 'renameSync', (source, target) => {
    if (failCommit && target === store.paths.memory) {
      failCommit = false
      throw new Error('Synthetic write failure')
    }
    return rename(source, target)
  })
  assert.ok((await store.dream()).error)
  assert.equal((await store.dream()).engine, 'model')
  assert.deepEqual(batches, [['ep-0'], ['ep-0']])
})

test('an explicit wash retries its unfinished batch after failure and pause', async (t) => {
  const batches = []
  let finishGeneration
  const open = fixture(t, async ({ user }) => {
    batches.push(fresh(JSON.parse(user).episodes))
    if (batches.length === 2) return 'invalid output'
    if (batches.length === 3) return new Promise((resolve) => { finishGeneration = resolve })
    return noop
  })
  const store = open()
  captureRange(store, 0, N + 10)
  assert.equal((await store.dream('wash')).backlogRemaining, 10)
  assert.equal(store.state().lastWashAt, 0)
  assert.equal((await open().dream('wash')).engine, 'fallback')

  const interruptedStore = open()
  const interrupted = interruptedStore.dream('wash')
  await open().action({ action: 'pause' })
  assert.equal((await interrupted).interrupted, true)
  finishGeneration(noop)
  assert.equal((await open().dream('wash')).skipped, true)

  const resumed = open()
  await resumed.action({ action: 'resume' })
  assert.equal((await resumed.dream('wash')).backlogRemaining, 0)
  assert.equal(resumed.state().lastWashAt, now)
  assert.equal((await open().dream()).engine, 'maintenance')
  assert.deepEqual(batches.map((batch) => batch.length), [N, 10, 10, 10])
  assert.deepEqual(batches[1], batches[2])
  assert.deepEqual(batches[2], batches[3])
  assert.equal((await open().dream('wash')).backlogRemaining, 10)
})
