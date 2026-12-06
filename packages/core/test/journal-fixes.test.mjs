import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { createSomnia, reportLines } from '../src/somnia.js'

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'somnia-journal-fixes-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  return dir
}

// A stand-in model: turns every captured "From now on, ..." episode into one quote-backed preference.
const generate = async ({ user }) => {
  const { episodes } = JSON.parse(user)
  const ops = episodes.filter((episode) => !episode.replayed).map((episode) => ({
    op: 'add', section: 'procedures', text: episode.text,
    scope: { object: 'demo project' }, episodes: [episode.id], quote: episode.text,
  }))
  return { text: JSON.stringify({ ops }) }
}

const snapshotCount = (dir) => fs.existsSync(path.join(dir, 'snapshots'))
  ? fs.readdirSync(path.join(dir, 'snapshots')).filter((file) => file.endsWith('.json')).length : 0

test('a local consolidation keeps every memory\'s origin host and covers host-tagged episodes', async (t) => {
  const dir = fixture(t)
  const claude = createSomnia({ dir, access: { host: 'claude' } })
  const codex = createSomnia({ dir, access: { host: 'codex', scope: '/work/project-a' } })
  const local = createSomnia({ dir, generate })
  assert.equal(claude.capture('s1', 'From now on, always use pnpm, not npm.'), true)
  assert.equal(codex.capture('s2', 'From now on, always call the API at /v2.'), true)
  assert.equal(local.capture('s3', 'From now on, always branch from main.'), true)

  const result = await local.dream('manual')
  assert.equal(result.engine, 'model')
  assert.equal(result.entries, 3)

  const entries = await local.action({ action: 'list' })
  const byText = Object.fromEntries(entries.map((entry) => [entry.text, entry]))
  assert.equal(byText['From now on, always use pnpm, not npm.'].originHost, 'claude')
  assert.equal(byText['From now on, always call the API at /v2.'].originHost, 'codex')
  assert.equal(byText['From now on, always branch from main.'].originHost, undefined)
  for (const entry of entries) assert.equal(entry.source.quote, entry.text, 'each memory keeps its quote')
  // Host-owned memories stay private to their host until the user shares them.
  assert.equal(byText['From now on, always use pnpm, not npm.'].visibility, 'host-only')
  assert.equal(byText['From now on, always call the API at /v2.'].workspaceScope.length, 64)

  // A second run has nothing new and must not duplicate or change the origin hosts.
  await local.dream('manual')
  const again = await local.action({ action: 'list' })
  assert.equal(again.length, 3)
  assert.deepEqual(again.map((entry) => String(entry.originHost)).sort(), ['claude', 'codex', 'undefined'])
})

test('one local run writes one report for the whole run and one restore point', async (t) => {
  const dir = fixture(t)
  const local = createSomnia({ dir, generate })
  await local.action({ action: 'save', text: 'Existing memory before the run.' })
  const before = snapshotCount(dir)
  for (const host of ['claude', 'codex', 'gemini']) {
    createSomnia({ dir, access: { host } }).capture(host, `From now on, always follow the ${host} rule.`)
  }
  await local.dream('manual')
  assert.equal(snapshotCount(dir) - before, 1, 'one snapshot for the whole run')
  const report = fs.readFileSync(local.paths.report, 'utf8')
  assert.match(report, /- Scope: all clients/)
  assert.match(report, /- Batches: 3/)
  assert.match(report, /- Entries: 1 -> 4/)
  for (const host of ['claude', 'codex', 'gemini']) {
    assert.match(report, new RegExp(`## Batch: ${host}`))
    assert.match(report, new RegExp(`\\[procedures\\] From now on, always follow the ${host} rule\\.`))
  }
})

test('an unchanged store does not create duplicate snapshots', async (t) => {
  const dir = fixture(t)
  const local = createSomnia({ dir })
  const saved = await local.action({ action: 'save', text: 'A memory to protect.' })
  await local.action({ action: 'save', text: 'A second memory.' })
  const base = snapshotCount(dir)
  await local.action({ action: 'batch', op: 'forget', ids: ['missing-id'] })
  await local.action({ action: 'batch', op: 'forget', ids: [saved.id] })
  await local.action({ action: 'restore', name: (await local.action({ action: 'snapshots' }))[0] })
  assert.ok(snapshotCount(dir) - base <= 2)
  const names = fs.readdirSync(path.join(dir, 'snapshots')).sort()
  const contents = names.map((name) => fs.readFileSync(path.join(dir, 'snapshots', name), 'utf8'))
  for (let index = 1; index < contents.length; index += 1) assert.notEqual(contents[index], contents[index - 1], 'adjacent snapshots differ')
})

test('batch actions change many entries in one write, validate ids, and stay local-only', async (t) => {
  const dir = fixture(t)
  const local = createSomnia({ dir })
  const ids = []
  for (const text of ['first fact', 'second fact', 'third fact']) ids.push((await local.action({ action: 'save', text })).id)
  const before = snapshotCount(dir)

  assert.deepEqual(await local.action({ action: 'batch', op: 'pin', ids: ids.slice(0, 2) }), { changed: 2, missing: [] })
  let entries = await local.action({ action: 'list' })
  assert.deepEqual(entries.filter((entry) => entry.pinned).map((entry) => entry.text).sort(), ['first fact', 'second fact'])
  await local.action({ action: 'batch', op: 'unpin', ids })
  assert.equal((await local.action({ action: 'list' })).filter((entry) => entry.pinned).length, 0)

  await local.action({ action: 'batch', op: 'share', ids: [ids[0]] })
  entries = await local.action({ action: 'list' })
  const shared = entries.find((entry) => entry.id === ids[0])
  assert.equal(shared.visibility, 'shared')
  assert.equal(shared.sharedByUser, true)
  await local.action({ action: 'batch', op: 'private', ids: [ids[0]] })
  const priv = (await local.action({ action: 'list' })).find((entry) => entry.id === ids[0])
  assert.equal(priv.visibility, 'host-only')
  assert.equal(priv.sharedByUser, undefined)

  for (const bad of [undefined, [], [''], [1], Array.from({ length: 201 }, (_, index) => `id-${index}`)]) {
    await assert.rejects(local.action({ action: 'batch', op: 'forget', ids: bad }), /batch requires/)
  }
  await assert.rejects(local.action({ action: 'batch', op: 'explode', ids }), /batch op must be/)
  assert.equal((await local.action({ action: 'list' })).length, 3, 'rejected requests change nothing')

  // Forget: one snapshot, restorable, unknown ids reported and ignored.
  const result = await local.action({ action: 'batch', op: 'forget', ids: [ids[0], ids[1], 'unknown-id', ids[0]] })
  assert.deepEqual(result, { changed: 2, missing: ['unknown-id'] })
  assert.equal(snapshotCount(dir) - before, 1)
  assert.deepEqual((await local.action({ action: 'list' })).map((entry) => entry.text), ['third fact'])
  const [latest] = await local.action({ action: 'snapshots' })
  await local.action({ action: 'restore', name: latest })
  assert.equal((await local.action({ action: 'list' })).length, 3)

  const bound = createSomnia({ dir, access: { host: 'codex' } })
  await assert.rejects(bound.action({ action: 'batch', op: 'forget', ids }), /local administration/)
})

test('an explicit workspace hash is validated and never combined with a workspace path', (t) => {
  const dir = fixture(t)
  assert.throws(() => createSomnia({ dir, access: { host: 'codex', scopeHash: 'nope' } }), /sha256/)
  assert.throws(() => createSomnia({ dir, access: { host: 'codex', scope: '/w', scopeHash: 'a'.repeat(64) } }), /sha256/)
  assert.doesNotThrow(() => createSomnia({ dir, access: { host: 'codex', scopeHash: 'a'.repeat(64) } }))
})

test('report lines list one batch plainly and several batches with run-wide totals', () => {
  const part = (client) => ({
    reason: 'manual', client, engine: 'model', maxSurprise: 0.5, buffer: 2, fresh: 2, salient: 2, replayed: 0, pending: 0,
    before: 0, after: 2, rehearsal: null, hypothesisCount: 0, usage: null, costCny: null,
    kept: [`[notes] a from ${client}`], background: [], hypotheses: [],
  })
  const single = reportLines([part(undefined)]).join('\n')
  assert.match(single, /^- Reason: manual\n- Engine: model/)
  assert.doesNotMatch(single, /Batch:/)
  const bound = reportLines([part('claude')]).join('\n')
  assert.match(bound, /- Client: claude/)
  const combined = reportLines([part('claude'), part('codex')], { reason: 'manual', totalBefore: 1, totalAfter: 5 }).join('\n')
  assert.match(combined, /- Batches: 2/)
  assert.match(combined, /- Entries: 1 -> 5/)
  assert.match(combined, /## Batch: claude[\s\S]*## Batch: codex[\s\S]*## Kept\n- \[notes\] a from claude\n- \[notes\] a from codex/)
})
