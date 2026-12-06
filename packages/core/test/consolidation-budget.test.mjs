import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { EXISTING_PROMPT_BUDGET, compactEntry, opsPrompt, selectExisting } from '../src/consolidate.js'
import { EPISODE_PROMPT_CHARS, createSomnia } from '../src/somnia.js'

const entry = (i, extra = {}) => ({ id: `e${i}`, section: 'notes', text: `Filler fact number ${i} about the garden shed and paint colours.`,
  scope: { object: 'house', situation: 'chores', excludes: '' }, cues: ['shed'], status: 'foreground', pinned: false, firstSeen: i, ...extra })

test('a store that fits the budget is sent whole and in order', () => {
  const entries = Array.from({ length: 12 }, (_, i) => entry(i))
  assert.deepEqual(selectExisting(entries, [{ id: 'x', text: 'anything' }]).map((e) => e.id), entries.map((e) => e.id))
  const prompt = JSON.parse(opsPrompt({ entries }, [{ id: 'x', t: 1, text: 'anything' }], 1))
  assert.equal(prompt.existing.length, 12)
})

test('compact form drops defaults but keeps what the model needs', () => {
  assert.deepEqual(compactEntry(entry(1)), { id: 'e1', section: 'notes', text: entry(1).text, scope: { object: 'house', situation: 'chores' }, cues: ['shed'] })
  const special = compactEntry(entry(2, { status: 'background', pinned: true, validTo: 99, scope: null, cues: [] }))
  assert.equal(special.status, 'background')
  assert.equal(special.pinned, true)
  assert.equal(special.validTo, 99)
  assert.equal('scope' in special, false)
})

test('a large store sends the related entry even when the old first-80 cut would have dropped it', () => {
  const entries = Array.from({ length: 120 }, (_, i) => entry(i))
  entries[95] = entry(95, { text: 'Caroline adopted a beagle named Biscuit from the shelter.', cues: ['dog', 'pet'], subject: 'caroline_pet' })
  const batch = [{ id: 'b1', text: 'Caroline: Biscuit the beagle learned to sit today!' }]
  const chosen = selectExisting(entries, batch)
  assert.ok(chosen.some((e) => e.id === 'e95'), 'related entry is shown')
  assert.ok(chosen.length <= EXISTING_PROMPT_BUDGET.maxEntries)
  assert.ok(chosen.map(compactEntry).reduce((sum, e) => sum + JSON.stringify(e).length + 1, 0) <= EXISTING_PROMPT_BUDGET.maxChars)
  assert.ok(chosen.some((e) => e.id === 'e119'), 'most recently touched entries are shown')
  const legacyWindow = entries.slice(0, 80).map((e) => e.id)
  assert.ok(!legacyWindow.includes('e95'), 'fixture really exercises the old blind spot')
  assert.ok(!selectExisting(entries, [{ id: 'r', replayed: true, text: 'Biscuit beagle' }]).some((e) => e.id === 'e95'), 'replayed excerpts do not drive selection')
})

function fixture() { return fs.mkdtempSync(path.join(os.tmpdir(), 'somnia-budget-')) }

test('consolidating a large store keeps every unshown entry unchanged, takes a snapshot, and respects host privacy', async () => {
  const dir = fixture()
  const prompts = []
  const generate = async ({ user }) => {
    const input = JSON.parse(user)
    prompts.push(input)
    const fresh = input.episodes.find((e) => !e.replayed)
    return { text: JSON.stringify({ ops: [{ op: 'add', section: 'notes', text: 'Caroline taught Biscuit to sit.', scope: { object: 'Caroline', situation: 'pet training' },
      episodes: [fresh.id], quote: 'Biscuit the beagle learned to sit', subject: 'biscuit_training' }] }) }
  }
  let clock = Date.UTC(2024, 0, 1)
  const local = createSomnia({ dir, now: () => clock++, generate })
  // Manual saves are capped at MEMORY_MAX per store, so seed a store that consolidation grew past it.
  const seed = await local.action({ action: 'save', text: 'Seed entry for the store format.', kind: 'note' })
  const file = path.join(dir, 'memory.json')
  const data = JSON.parse(fs.readFileSync(file, 'utf8'))
  const template = data.entries.find((e) => e.id === seed.id)
  const word = (i, k) => createHash('sha256').update(`${i}:${k}`).digest('hex').replace(/[0-9]/g, '').slice(0, 7)
  for (let i = 0; i < 119; i += 1) data.entries.push({ ...template, id: `seed-${i}`, text: `Note ${word(i, 1)} ${word(i, 2)} ${word(i, 3)} recorded for item ${i * 7919}.`, firstSeen: i, reviewedAt: i })
  data.entries[110] = { ...template, id: 'seed-related', text: 'Caroline adopted a beagle named Biscuit from the shelter.', firstSeen: 1, reviewedAt: 1 }
  fs.writeFileSync(file, JSON.stringify(data))
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).entries.length, 120)
  const codex = createSomnia({ dir, now: () => clock++, access: { host: 'codex' } })
  const secret = await codex.action({ action: 'save', text: 'Codex private: Caroline beagle Biscuit vet bill details.' })
  const before = JSON.parse(fs.readFileSync(path.join(dir, 'memory.json'), 'utf8')).entries
  local.capture('s', 'Remember: Caroline said Biscuit the beagle learned to sit today, and she wants to keep training him.')
  const result = await local.dream('manual')
  assert.equal(result.engine, 'model')
  const sent = prompts[0].existing.map((e) => e.id)
  assert.ok(sent.length <= EXISTING_PROMPT_BUDGET.maxEntries && sent.length < before.length - 1, `only part of the store was sent (${sent.length})`)
  assert.ok(sent.includes('seed-related'), 'the related entry beyond position 80 is shown')
  assert.ok(!sent.includes(secret.id), "another host's private entry never reaches this model")
  assert.ok(!JSON.stringify(prompts).includes('vet bill'))
  const after = JSON.parse(fs.readFileSync(path.join(dir, 'memory.json'), 'utf8')).entries
  for (const old of before) {
    const now = after.find((e) => e.id === old.id)
    assert.ok(now, `entry ${old.id} was kept`)
    assert.equal(now.text, old.text)
  }
  assert.equal(after.filter((e) => /taught Biscuit/.test(e.text)).length, 1)
  assert.ok(fs.readdirSync(path.join(dir, 'snapshots')).length >= 1, 'a restore point was written')
  fs.rmSync(dir, { recursive: true, force: true })
})

test('very long messages are deferred to the next consolidation, not dropped', async () => {
  const dir = fixture()
  const seen = []
  const generate = async ({ user }) => { const input = JSON.parse(user); seen.push(input.episodes.filter((e) => !e.replayed).map((e) => e.id)); return { text: '{"ops":[]}' } }
  let clock = Date.UTC(2024, 0, 1)
  const somnia = createSomnia({ dir, now: () => clock++, generate })
  const COUNT = 80 // enough near-600-character messages to exceed EPISODE_PROMPT_CHARS
  const long = (i) => `Remember: always keep release checklist item ${i} documented. ` + 'Details about the checklist step and why it matters. '.repeat(9)
  // Captures are limited to 600 characters, so use messages just under that.
  for (let i = 0; i < COUNT; i += 1) assert.equal(somnia.capture('s', long(i), { id: `long-${i}` }), true)
  const first = await somnia.dream('manual')
  assert.ok(first.backlogRemaining > 0, 'a backlog remains after the first batch')
  assert.ok(seen[0].length < COUNT && seen[0].length * long(0).length <= EPISODE_PROMPT_CHARS, `first batch held ${seen[0].length} messages`)
  let guard = 0
  while ((await somnia.dream('manual')).backlogRemaining > 0 && guard++ < 10) { /* drain */ }
  const all = new Set(seen.flat())
  for (let i = 0; i < COUNT; i += 1) assert.ok(all.has(`long-${i}`), `long-${i} reached a consolidation`)
  fs.rmSync(dir, { recursive: true, force: true })
})
