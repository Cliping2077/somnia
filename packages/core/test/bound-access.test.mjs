import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { once } from 'node:events'
import { createSomnia } from '../src/somnia.js'

const execFileAsync = promisify(execFile)

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'somnia-bound-access-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  return dir
}

test('a bound host sees its workspace and preserves a separate entry for another workspace', async (t) => {
  const dir = fixture(t)
  const first = createSomnia({ dir, access: { host: 'codex', scope: 'project-a' } })
  const second = createSomnia({ dir, access: { host: 'codex', scope: 'project-b' } })
  const otherHost = createSomnia({ dir, access: { host: 'claude', scope: 'project-a' } })
  const text = 'Verify synthetic deployment plans each morning.'
  const a = await first.action({ action: 'save', text, scope: { object: 'project-a', situation: 'before release' } })
  const b = await second.action({ action: 'save', text })
  assert.notEqual(a.id, b.id)
  assert.equal(a.scope.object, 'project-a')
  assert.equal(a.visibility, 'host-only')
  const reloaded = createSomnia({ dir, access: { host: 'codex', scope: 'project-b' } })
  assert.equal((await reloaded.action({ action: 'save', text })).id, b.id)
  assert.deepEqual((await second.action({ action: 'list' })).map(entry => entry.id), [b.id])
  assert.deepEqual(await otherHost.action({ action: 'list' }), [])
  assert.deepEqual(await otherHost.action({ action: 'source', id: a.id }), { found: false })
  assert.deepEqual(await otherHost.action({ action: 'edit', id: a.id, text: 'Updated fixture' }), { changed: false })
  assert.deepEqual(await otherHost.action({ action: 'forget', id: a.id }), { removed: false })
  assert.equal(otherHost.injectText('Verify deployment plans', { host: 'codex' }), '')
  for (const action of ['config', 'export', 'snapshots', 'restore']) {
    await assert.rejects(otherHost.action({ action }), /local administration/)
  }
})

test('cross-host sharing requires a trusted local approval and permits reading only', async (t) => {
  const dir = fixture(t)
  const admin = createSomnia({ dir })
  const writer = createSomnia({ dir, access: { host: 'codex' } })
  const otherHost = createSomnia({ dir, access: { host: 'claude' } })
  const a = await writer.action({ action: 'save', text: 'Review synthetic checklists weekly.', visibility: 'shared' })
  assert.equal(a.visibility, 'host-only')
  assert.deepEqual(await otherHost.action({ action: 'list' }), [])
  await admin.action({ action: 'edit', id: a.id, visibility: 'shared' })
  assert.equal((await otherHost.action({ action: 'list' }))[0].id, a.id)
  assert.deepEqual(await otherHost.action({ action: 'pin', id: a.id }), { changed: false })
})

test('each bound dream uses only its own captured inputs and advances its own queue', async (t) => {
  const dir = fixture(t)
  const inputs = []
  const generate = async ({ user }) => {
    inputs.push(JSON.parse(user))
    return { text: '{"ops":[]}' }
  }
  const a = createSomnia({ dir, generate, access: { host: 'codex', scope: 'project-a' } })
  const b = createSomnia({ dir, generate, access: { host: 'claude', scope: 'project-b' } })
  const aNote = await a.action({ action: 'save', text: 'Synthetic note from project A.' })
  const bNote = await b.action({ action: 'save', text: 'Synthetic note from project B.' })
  a.capture('one', 'Remember: always verify synthetic fixture A.')
  b.capture('two', 'Remember: always verify synthetic fixture B.')
  assert.equal((await a.dream()).engine, 'model')
  assert.equal((await b.dream()).engine, 'model')
  // Memory ids may be sent as short aliases; the texts identify which store each dream saw.
  assert.deepEqual(inputs.map(input => input.existing.map(entry => entry.text)), [[aNote.text], [bNote.text]])
  assert.deepEqual(inputs.map(input => input.episodes.map(episode => episode.host)), [['codex'], ['claude']])
})


test('concurrent local writers keep both workspaces durable', async (t) => {
  const dir = fixture(t)
  const script = [
    'const { createSomnia } = await import(process.argv[1])',
    'const access = { host: process.argv[3], scope: process.argv[3] }',
    'const store = createSomnia({ dir: process.argv[2], access })',
    'for (let index = 0; index < 12; index++) {',
    '  await store.action({ action: "save", text: access.scope + " synthetic note " + index })',
    '}',
  ].join('\n')
  const coreUrl = new URL('../src/somnia.js', import.meta.url).href
  await Promise.all(['codex', 'claude'].map(host =>
    execFileAsync(process.execPath, ['--input-type=module', '--eval', script, coreUrl, dir, host])))
  for (const host of ['claude', 'codex']) {
    const store = createSomnia({ dir, access: { host, scope: host } })
    assert.equal((await store.action({ action: 'list' })).length, 12)
  }
})


test('a store can recover a write lock from a process that exited', async (t) => {
  const dir = fixture(t)
  const child = execFile(process.execPath, ['--eval', ''])
  assert.ok(child.pid)
  await once(child, 'exit')
  fs.writeFileSync(path.join(dir, '.store-write.lock'), String(child.pid), { flag: 'wx' })
  const store = createSomnia({ dir, access: { host: 'codex', scope: 'project-a' } })
  const saved = await store.action({ action: 'save', text: 'Verify the synthetic recovery fixture.' })
  assert.ok(saved.id)
  assert.equal(fs.existsSync(path.join(dir, '.store-write.lock')), false)
})


test('local sharing publishes a memory summary without its original conversation quote', async (t) => {
  const dir = fixture(t)
  const admin = createSomnia({ dir })
  const quote = 'Remember: the synthetic review meeting follows the test checklist.'
  const writer = createSomnia({
    dir,
    access: { host: 'codex', scope: 'project-a' },
    generate: async ({ user }) => {
      const [episode] = JSON.parse(user).episodes
      return { text: JSON.stringify({ ops: [{
        op: 'add', section: 'notes', text: 'Synthetic test checklist is the meeting standard.',
        scope: { object: 'test checklist' }, quote, episodes: [episode.id],
      }] }) }
    },
  })
  writer.capture('local-session', quote)
  assert.equal((await writer.dream()).engine, 'model')
  const [entry] = await writer.action({ action: 'list' })
  assert.equal((await writer.action({ action: 'source', id: entry.id })).quote, quote)
  await admin.action({ action: 'edit', id: entry.id, visibility: 'shared' })
  const reader = createSomnia({ dir, access: { host: 'claude', scope: 'project-a' } })
  const [shared] = await reader.action({ action: 'list' })
  assert.equal(shared.text, entry.text)
  assert.equal(shared.source, undefined)
  assert.equal((await reader.action({ action: 'source', id: entry.id })).quote, null)
})


test('Windows store locks retry a temporary permission error during acquisition and cleanup', {
  skip: process.platform !== 'win32',
}, async (t) => {
  const dir = fixture(t)
  const lock = path.join(dir, '.store-write.lock')
  const guard = lock + '.recovery'
  const open = fs.openSync
  const unlink = fs.unlinkSync
  const pathAttempts = new Map()
  const unlinkAttempts = new Map()
  const transient = Object.assign(new Error('Synthetic sharing violation'), { code: 'EPERM' })

  t.mock.method(fs, 'openSync', (file, flags, ...args) => {
    if (flags === 'wx' && (file === lock || file === guard)) {
      pathAttempts.set(file, (pathAttempts.get(file) || 0) + 1)
      if (pathAttempts.get(file) === 1) throw transient
    }
    return open(file, flags, ...args)
  })
  t.mock.method(fs, 'unlinkSync', (file, ...args) => {
    if (file === lock || file === guard) {
      unlinkAttempts.set(file, (unlinkAttempts.get(file) || 0) + 1)
      if (unlinkAttempts.get(file) === 1) throw transient
    }
    return unlink(file, ...args)
  })
  const store = createSomnia({ dir, access: { host: 'codex' } })
  const saved = await store.action({ action: 'save', text: 'Retain this synthetic note after contention.' })
  assert.ok(saved.id)
  assert.equal((await store.action({ action: 'list' })).length, 1)
  assert.equal(fs.existsSync(lock), false)
  assert.equal(fs.existsSync(guard), false)
  for (const file of [lock, guard]) {
    assert.equal(pathAttempts.get(file), 2)
    assert.equal(unlinkAttempts.get(file), 2)
  }
})

test('Windows store lock keeps the original error if permission is persistently denied', {
  skip: process.platform !== 'win32',
}, async (t) => {
  const dir = fixture(t)
  const lock = path.join(dir, '.store-write.lock')
  const open = fs.openSync
  const denial = Object.assign(new Error('Synthetic permanent permission failure'), { code: 'EPERM' })
  let attempts = 0
  t.mock.method(fs, 'openSync', (file, flags, ...args) => {
    if (file === lock && flags === 'wx') {
      attempts += 1
      throw denial
    }
    return open(file, flags, ...args)
  })
  let clock = 0
  t.mock.method(performance, 'now', () => { clock += 500; return clock })
  const store = createSomnia({ dir, access: { host: 'codex' } })
  await assert.rejects(store.action({ action: 'save', text: 'Do not write without a lock.' }), error => error === denial)
  assert.ok(attempts > 1)
  assert.ok(attempts < 20)
  assert.equal(fs.existsSync(path.join(dir, 'memory.json')), false)
  assert.equal(fs.existsSync(lock), false)
})

test('a project hook can inject a memory the default MCP server saved without a workspace', async (t) => {
  const dir = fixture(t)
  // Default install: MCP is bound to the host only, hooks are bound to the project cwd.
  const mcp = createSomnia({ dir, access: { host: 'claude' } })
  const hook = createSomnia({ dir, access: { host: 'claude', scope: '/tmp/my-project' } })
  const other = createSomnia({ dir, access: { host: 'claude', scope: '/tmp/other-project' } })
  const saved = await mcp.action({
    action: 'save', kind: 'preference',
    text: 'Always format code with Prettier before committing.',
    scope: { object: 'formatting', situation: 'before git commit' },
  })
  assert.equal(saved.workspaceScope, undefined)
  assert.match(hook.injectText('Please commit the formatting changes'), /Prettier/)
  assert.match(other.injectText('Please commit the formatting changes'), /Prettier/)
  assert.equal(createSomnia({ dir, access: { host: 'codex', scope: '/tmp/my-project' } }).injectText('Please commit'), '')
})

test('a hook in one project injects that project\'s captured memories and not another project\'s', async (t) => {
  const dir = fixture(t)
  const projectA = '/tmp/my-project'
  const projectB = '/tmp/other-project'
  const hookA = createSomnia({ dir, access: { host: 'claude', scope: projectA } })
  const hookB = createSomnia({ dir, access: { host: 'claude', scope: projectB } })
  await hookA.action({ action: 'save', kind: 'preference', text: 'This project uses pnpm. Never run npm or npx.', scope: { object: 'package manager' } })
  await hookB.action({ action: 'save', kind: 'preference', text: 'This project uses yarn.', scope: { object: 'package manager' } })
  assert.match(hookA.injectText('install dependencies'), /pnpm/)
  assert.doesNotMatch(hookA.injectText('install dependencies'), /yarn/)
  assert.match(hookB.injectText('install dependencies'), /yarn/)
  assert.doesNotMatch(hookB.injectText('install dependencies'), /pnpm/)
  // The default MCP server, which has no workspace, can still read both of this host's project memories.
  const mcp = createSomnia({ dir, access: { host: 'claude' } })
  const listed = (await mcp.action({ action: 'list' })).map((entry) => entry.text).sort()
  assert.deepEqual(listed, ['This project uses pnpm. Never run npm or npx.', 'This project uses yarn.'].sort())
})
