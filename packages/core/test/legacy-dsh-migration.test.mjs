import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { createSomnia } from '../src/somnia.js'
import { migrateLegacyDsh } from '../../../lib/legacy-dsh-migration.js'

function fixture(t) {
  // macOS can report a temp path through /var, which aliases /private/var.
  const tempRoot = fs.realpathSync(os.tmpdir())
  const home = fs.mkdtempSync(path.join(tempRoot, 'somnia-v12-migrate-'))
  t.after(() => fs.rmSync(home, { recursive: true, force: true }))
  const source = path.join(home, '.dsh', 'memory')
  const destination = path.join(home, '.somnia', 'memory')
  fs.mkdirSync(path.join(source, 'snapshots'), { recursive: true })
  const now = Date.now()
  const archivedEpisode = { id: 'fixture-archived', t: now - 90 * 86_400_000, session: 'fixture', text: 'Original fixture architecture discussion.' }
  const currentEpisode = { id: 'fixture-current', t: now, session: 'fixture', text: 'Remember: review the synthetic architecture checklist.' }
  const entry = {
    id: 'fixture-memory', section: 'notes', text: 'Review the synthetic architecture checklist.', status: 'foreground',
    scope: { object: 'architecture' }, firstSeen: now, reviewedAt: now,
    source: { episodes: [currentEpisode.id, archivedEpisode.id], quote: currentEpisode.text, at: now },
  }
  const memory = { version: 5, updatedAt: now, entries: [entry] }
  fs.writeFileSync(path.join(source, 'memory.json'), JSON.stringify(memory))
  fs.writeFileSync(path.join(source, 'snapshots', '2026-10-11T11-29-00-000Z.json'), JSON.stringify(memory))
  fs.writeFileSync(path.join(source, 'episodes.jsonl'), JSON.stringify(currentEpisode) + '\n')
  fs.writeFileSync(path.join(source, 'episodes-archive.jsonl'), JSON.stringify(archivedEpisode) + '\n')
  return { home, source, destination, entry, currentEpisode, archivedEpisode }
}

test('discovery is read only, and adoption preserves DSH-private memory, evidence and restore points', async (t) => {
  const { home, source, destination, entry, currentEpisode, archivedEpisode } = fixture(t)
  const original = fs.readFileSync(path.join(source, 'memory.json'))
  const plan = migrateLegacyDsh({ home })
  assert.equal(plan.status, 'ready')
  assert.equal(plan.counts.entries, 1)
  assert.equal(plan.counts.snapshots, 1)
  assert.equal(plan.counts.episodes, 1)
  assert.equal(plan.counts.archivedEpisodes, 1)
  assert.equal(fs.existsSync(path.dirname(destination)), false)
  const adopted = migrateLegacyDsh({ home, mode: 'apply' })
  assert.equal(adopted.status, 'applied')
  assert.deepEqual(fs.readFileSync(path.join(adopted.backup, 'memory.json')), original)
  assert.deepEqual(fs.readFileSync(path.join(source, 'memory.json')), original)
  const dsh = createSomnia({ dir: destination, access: { host: 'dsh' } })
  const codex = createSomnia({ dir: destination, access: { host: 'codex' } })
  const [saved] = await dsh.action({ action: 'list' })
  assert.equal(saved.id, entry.id)
  assert.equal(saved.originHost, 'dsh')
  assert.equal(saved.visibility, 'host-only')
  assert.deepEqual(saved.source.episodes, [currentEpisode.id, archivedEpisode.id])
  assert.deepEqual(await codex.action({ action: 'list' }), [])
  const recalled = await dsh.action({ action: 'recall', query: 'fixture architecture discussion checklist' })
  assert.ok(recalled.episodes.some(episode => episode.id === archivedEpisode.id))
  const admin = createSomnia({ dir: destination })
  const [snapshot] = await admin.action({ action: 'snapshots' })
  await admin.action({ action: 'restore', name: snapshot })
  assert.equal((await dsh.action({ action: 'list' }))[0].originHost, 'dsh')
  assert.equal(migrateLegacyDsh({ home, mode: 'apply' }).status, 'already-applied')
})

test('competing provenance and unknown sibling data stop apply before creating output', (t) => {
  const { home, source, destination, entry } = fixture(t)
  fs.writeFileSync(path.join(source, 'memory.json'), JSON.stringify({ version: 5, entries: [{ ...entry, originHost: 'codex' }] }))
  assert.throws(() => migrateLegacyDsh({ home, mode: 'apply' }), /ownership|provenance/i)
  assert.equal(fs.existsSync(path.dirname(destination)), false)

  fs.writeFileSync(path.join(source, 'memory.json'), JSON.stringify({ version: 5, entries: [entry] }))
  fs.writeFileSync(path.join(source, 'credentials.json'), '{"unrelated":"synthetic"}')
  assert.throws(() => migrateLegacyDsh({ home, mode: 'apply' }), /unrecognized/i)
  assert.equal(fs.existsSync(path.dirname(destination)), false)
})

test('rollback verifies untouched state and keeps source, backup and adopted contents', (t) => {
  const { home, source, destination } = fixture(t)
  const applied = migrateLegacyDsh({ home, mode: 'apply' })
  const result = migrateLegacyDsh({ home, mode: 'rollback' })
  assert.equal(result.status, 'rolled-back')
  assert.equal(fs.existsSync(destination), false)
  assert.equal(fs.existsSync(path.join(source, 'memory.json')), true)
  assert.equal(fs.existsSync(path.join(applied.backup, 'memory.json')), true)
  assert.equal(fs.existsSync(path.join(result.rollback, 'memory.json')), true)
  const reapplied = migrateLegacyDsh({ home, mode: 'apply' })
  assert.equal(reapplied.backup, applied.backup)
})

test('rollback does not replace a destination that has changed after adoption', async (t) => {
  const { home, destination } = fixture(t)
  migrateLegacyDsh({ home, mode: 'apply' })
  const dsh = createSomnia({ dir: destination, access: { host: 'dsh' } })
  await dsh.action({ action: 'save', text: 'New synthetic work after migration.' })
  assert.throws(() => migrateLegacyDsh({ home, mode: 'rollback' }), /changed/i)
  assert.equal(fs.existsSync(destination), true)
})


test('a redirected destination parent is refused before creating folders there', (t) => {
  const { home } = fixture(t)
  const redirected = path.join(home, 'separate-directory')
  const alias = path.join(home, 'alias')
  fs.mkdirSync(redirected)
  try {
    fs.symlinkSync(redirected, alias, process.platform === 'win32' ? 'junction' : 'dir')
  } catch (error) {
    if (!['EACCES', 'EPERM'].includes(error?.code)) throw error
    t.skip('directory link creation is unavailable')
    return
  }
  const destination = path.join(alias, 'new-parent', 'memory')
  assert.throws(() => migrateLegacyDsh({ home, destination, mode: 'apply' }), /symbolic link|ordinary store directory/)
  assert.equal(fs.existsSync(path.join(redirected, 'new-parent')), false)
})

test('unrecognized legacy metadata is refused before copying storage', (t) => {
  const { home, source, destination, entry } = fixture(t)
  fs.writeFileSync(path.join(source, 'memory.json'), JSON.stringify({
    version: 5, entries: [entry], settings: { provider: 'synthetic example' },
  }))
  assert.throws(() => migrateLegacyDsh({ home, mode: 'apply' }), /unrecognized/i)
  assert.equal(fs.existsSync(path.dirname(destination)), false)
})


test('v1.2 sequence checkpoints preserve unfinished DSH work and archival numbering', async (t) => {
  const { home, source, destination, entry, currentEpisode, archivedEpisode } = fixture(t)
  const pending = { id: 'fixture-pending', t: currentEpisode.t, session: 'fixture', text: 'Remember: finish the pending synthetic checklist.' }
  fs.writeFileSync(path.join(source, 'memory.json'), JSON.stringify({
    version: 5, updatedAt: entry.reviewedAt, entries: [entry], dreamProgress: { through: 12, washThrough: 10 },
  }))
  fs.writeFileSync(path.join(source, 'episodes.jsonl'), [JSON.stringify({ ...currentEpisode, sequence: 12 }), JSON.stringify(pending), ''].join('\n'))
  fs.writeFileSync(path.join(source, 'episodes-archive.jsonl'), JSON.stringify({ ...archivedEpisode, sequence: 7 }) + '\n')
  migrateLegacyDsh({ home, mode: 'apply' })
  const raw = JSON.parse(fs.readFileSync(path.join(destination, 'episodes-archive.jsonl'), 'utf8').trim())
  assert.equal(raw.sequence, 7)
  const batches = []
  const dsh = createSomnia({
    dir: destination,
    access: { host: 'dsh' },
    generate: async ({ user }) => {
      batches.push(JSON.parse(user).episodes)
      return { text: '{"ops":[]}' }
    },
  })
  assert.equal((await dsh.dream()).engine, 'model')
  assert.deepEqual(batches[0].filter(episode => !episode.replayed).map(episode => episode.id), [pending.id])
  assert.ok(batches[0].some(episode => episode.replayed && episode.id === currentEpisode.id))
})
