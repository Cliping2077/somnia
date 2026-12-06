import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { createSomnia, semanticScorer } from '../src/somnia.js'
import {
  SEMANTIC_MODEL, bertPieces, createSemanticProvider, createWordPiece, downloadModel, modelInstalled,
  semanticEnabled, semanticFor, setSemanticEnabled,
} from '../src/semantic.js'

const tmp = (name) => fs.mkdtempSync(path.join(os.tmpdir(), `somnia-semantic-${name}-`))

test('BERT pre-tokenization lowercases, strips accents, splits punctuation and CJK', () => {
  assert.deepEqual(bertPieces('Café, naïve!'), ['cafe', ',', 'naive', '!'])
  assert.deepEqual(bertPieces('用pnpm代替'), ['用', 'pnpm', '代', '替'])
  // Zero-width and NUL characters are removed, not turned into spaces (matches the reference tokenizer).
  assert.deepEqual(bertPieces("don't\u200b\u0000stop"), ['don', "'", 'tstop'])
})

test('WordPiece is greedy longest-match with ## continuations and [UNK] fallback', () => {
  const vocab = new Map([['[UNK]', 1], ['play', 2], ['##ing', 3], ['##s', 4], ['pottery', 5]])
  const encode = createWordPiece(vocab)
  assert.deepEqual(encode('Playing pottery plays'), [2, 3, 5, 2, 4])
  assert.deepEqual(encode('zzz'), [1])
  assert.deepEqual(encode('x'.repeat(101)), [1])
})

// A fake provider: two orthogonal topics so a lexically unrelated query can still match.
const topic = (text) => /pottery|ceramic|clay/i.test(text) ? [1, 0] : /tax|invoice/i.test(text) ? [0, 1] : null
const fakeProvider = (extra = {}) => ({ weight: 0.8, floor: 0.2, vectorOf: (text) => topic(text), ...extra })

function store(semantic) {
  const dir = tmp('store')
  let clock = Date.UTC(2024, 0, 1)
  const somnia = createSomnia({ dir, now: () => clock++, ...(semantic ? { semantic } : {}) })
  somnia.capture('s1', 'Melanie: I signed up for a ceramics class and made a clay bowl.')
  somnia.capture('s1', 'Caroline: The weather was rainy all week.')
  somnia.capture('s2', 'Melanie: My invoice for the tax filing is due Friday.')
  return { somnia, dir }
}

test('without a provider, or with a broken one, retrieval is exactly the keyword result', () => {
  const plain = store()
  const expected = plain.somnia.retrieve('what creative hobbies does Melanie have', 10)
  for (const semantic of [
    { vectorOf: () => null },
    { vectorOf: () => { throw new Error('boom') } },
    { vectorOf: (text, options) => (options?.query ? null : [1, 0]) },
    {},
  ]) {
    const other = store(semantic)
    const got = other.somnia.retrieve('what creative hobbies does Melanie have', 10)
    assert.deepEqual(got.episodes.map((e) => e.text), expected.episodes.map((e) => e.text))
    assert.deepEqual(got.episodes.map((e) => e.score), expected.episodes.map((e) => e.score))
    fs.rmSync(other.dir, { recursive: true, force: true })
  }
  fs.rmSync(plain.dir, { recursive: true, force: true })
  assert.equal(semanticScorer(undefined, 'q'), null)
})

test('a semantic provider surfaces a match that shares no keyword with the question', () => {
  const plain = store()
  // Not a list question, so the keyword category expansion does not apply either.
  const query = 'anything new about pottery'
  assert.ok(!plain.somnia.retrieve(query, 10).episodes.some((e) => /ceramics/.test(e.text)), 'keyword search alone misses it')
  const hybrid = store(fakeProvider())
  const top = hybrid.somnia.retrieve(query, 10).episodes
  assert.match(top[0]?.text || '', /ceramics/)
  assert.ok(!top.some((e) => /invoice/.test(e.text)), 'an unrelated topic is not pulled in')
  for (const s of [plain, hybrid]) fs.rmSync(s.dir, { recursive: true, force: true })
})

test('opt-in: off by default, saved setting, environment override', () => {
  const dir = tmp('optin')
  assert.equal(semanticEnabled(dir, {}), false)
  setSemanticEnabled(dir, true)
  assert.equal(semanticEnabled(dir, {}), true)
  assert.equal(semanticEnabled(dir, { SOMNIA_SEMANTIC: '0' }), false)
  setSemanticEnabled(dir, false)
  assert.equal(semanticEnabled(dir, { SOMNIA_SEMANTIC: '1' }), true)
  fs.rmSync(dir, { recursive: true, force: true })
})

test('opted in without the model: no provider, one notice, keyword search keeps working', () => {
  const dir = tmp('nomodel')
  const env = { SOMNIA_SEMANTIC: '1', SOMNIA_MODEL_DIR: path.join(dir, 'models') }
  const notices = []
  assert.equal(semanticFor(dir, { env, onError: (error) => notices.push(error.message) }), undefined)
  assert.equal(notices.length, 1)
  assert.match(notices[0], /keyword search/)
  fs.rmSync(dir, { recursive: true, force: true })
})

test('a corrupt model disables the provider for the process instead of failing retrieval', () => {
  const dir = tmp('corrupt')
  fs.writeFileSync(path.join(dir, 'tokenizer.json'), '{not json')
  fs.writeFileSync(path.join(dir, 'model.safetensors'), 'garbage')
  const errors = []
  const provider = createSemanticProvider({ dir, onError: (error) => errors.push(error) })
  assert.equal(provider.vectorOf('anything'), null)
  assert.equal(provider.failed, true)
  assert.equal(provider.vectorOf('again'), null)
  assert.equal(errors.length, 1)
  const { somnia, dir: storeDir } = store(provider)
  assert.ok(somnia.retrieve('ceramics class', 5).episodes.length > 0)
  fs.rmSync(dir, { recursive: true, force: true })
  fs.rmSync(storeDir, { recursive: true, force: true })
})

test('download refuses bytes that do not match the pinned SHA-256 and installs nothing', async () => {
  const dir = tmp('download')
  const fetchImpl = async () => ({ ok: true, status: 200, arrayBuffer: async () => new TextEncoder().encode('tampered').buffer })
  await assert.rejects(downloadModel({ dir, fetchImpl }), /SHA-256/)
  assert.equal(modelInstalled(dir), false)
  assert.deepEqual(fs.readdirSync(dir), [])
  const failing = async () => ({ ok: false, status: 503 })
  await assert.rejects(downloadModel({ dir, fetchImpl: failing }), /HTTP 503/)
  await assert.rejects(downloadModel({ dir, fetchImpl: async () => { throw new TypeError('fetch failed') } }), /Could not reach huggingface\.co/)
  assert.deepEqual(fs.readdirSync(dir), [])
  fs.rmSync(dir, { recursive: true, force: true })
})

test('pinned model metadata is consistent', () => {
  assert.match(SEMANTIC_MODEL.revision, /^[0-9a-f]{40}$/)
  for (const { sha256, bytes } of Object.values(SEMANTIC_MODEL.files)) {
    assert.match(sha256, /^[0-9a-f]{64}$/)
    assert.ok(bytes > 0)
  }
  assert.equal(createHash('sha256').update('').digest('hex').length, 64)
})

// Runs only where a verified model copy exists (set SOMNIA_TEST_MODEL_DIR); CI stays offline.
const realModel = process.env.SOMNIA_TEST_MODEL_DIR
test('real model: verified install and a paraphrase match', { skip: !realModel && 'set SOMNIA_TEST_MODEL_DIR to run' }, async () => {
  const dir = tmp('real')
  const files = Object.fromEntries(Object.keys(SEMANTIC_MODEL.files).map((name) => [name, fs.readFileSync(path.join(realModel, name))]))
  const fetchImpl = async (url) => ({ ok: true, status: 200, arrayBuffer: async () => { const b = files[url.split('/').pop()]; return b.buffer.slice(b.byteOffset, b.byteOffset + b.length) } })
  await downloadModel({ dir, fetchImpl })
  assert.equal(modelInstalled(dir), true)
  const provider = createSemanticProvider({ dir })
  const dot = (a, b) => a.reduce((sum, x, i) => sum + x * b[i], 0)
  const q = provider.vectorOf('what creative hobbies does she have')
  assert.ok(dot(q, provider.vectorOf('I painted a sunset and went to a pottery class')) > dot(q, provider.vectorOf('My tax invoice is due on Friday')))
  // End to end with the real model: related words are found, vague intent is not (documented limitation).
  const make = (semantic) => {
    let clock = Date.UTC(2024, 0, 1)
    const storeDir = tmp('real-store')
    const somnia = createSomnia({ dir: storeDir, now: () => clock++, ...(semantic ? { semantic } : {}) })
    somnia.capture('s1', 'Last month I signed up for a ceramics class and made my first clay bowl.')
    somnia.capture('s1', 'My dentist appointment got moved to next Tuesday at 3pm.')
    somnia.capture('s1', 'The mechanic said my vehicle needs new brakes.')
    return { somnia, storeDir }
  }
  const plain = make()
  const hybrid = make(provider)
  for (const [query, expected] of [['pottery', /ceramics/], ['car trouble', /mechanic/]]) {
    assert.equal(plain.somnia.retrieve(query, 5).episodes.length, 0, `keyword search misses "${query}"`)
    assert.match(hybrid.somnia.retrieve(query, 5).episodes[0]?.text || '', expected)
  }
  assert.equal(hybrid.somnia.retrieve('what do I do for fun', 5).episodes.length, 0, 'vague intent stays unmatched')
  for (const s of [plain, hybrid]) fs.rmSync(s.storeDir, { recursive: true, force: true })
  fs.rmSync(dir, { recursive: true, force: true })
})

test('the MCP package CLI reports and toggles the opt-in without touching the network', () => {
  const home = tmp('cli')
  const bin = fileURLToPath(new URL('../../mcp/bin.js', import.meta.url))
  // Keep the inherited environment (Windows needs SystemRoot etc.) but point home at a temp folder.
  const env = { ...process.env, HOME: home, USERPROFILE: home }
  delete env.SOMNIA_SEMANTIC
  delete env.SOMNIA_MODEL_DIR
  const status = (dir) => JSON.parse(spawnSync(process.execPath, [bin, 'semantic', 'status', '--dir', dir], { env, encoding: 'utf8' }).stdout)
  const dir = path.join(home, 'store')
  assert.equal(status(dir).enabled, false)
  assert.equal(status(dir).modelInstalled, false)
  const off = spawnSync(process.execPath, [bin, 'semantic', 'off', '--dir', dir], { env, encoding: 'utf8' })
  assert.equal(off.status, 0)
  assert.equal(status(dir).enabled, false)
  assert.equal(spawnSync(process.execPath, [bin, 'semantic', 'bogus'], { env, encoding: 'utf8' }).status, 1)
  fs.rmSync(home, { recursive: true, force: true })
})
