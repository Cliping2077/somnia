/**
 * Optional local semantic recall (opt-in, off by default).
 *
 * Uses the static embedding model minishlab/potion-base-8M (MIT): a 29,528-token × 256 lookup table that is
 * averaged per text. There is no neural-network runtime, no native module and no npm dependency; the
 * tokenizer below is a plain-JavaScript BERT WordPiece implementation checked against the reference one.
 *
 * Nothing is downloaded unless the user runs `somnia semantic on`, which fetches two files (~31 MB) from
 * huggingface.co at a pinned revision, checks their SHA-256 digests, and stores them under
 * ~/.somnia/models/potion-base-8M (or $SOMNIA_MODEL_DIR). Text never leaves the machine: embedding is local.
 * If the files are missing, corrupt or unreadable, every caller falls back to plain BM25 retrieval.
 */
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

export const SEMANTIC_MODEL = Object.freeze({
  name: 'potion-base-8M',
  repo: 'minishlab/potion-base-8M',
  revision: 'bf8b056651a2c21b8d2565580b8569da283cab23',
  license: 'MIT',
  files: Object.freeze({
    'tokenizer.json': { sha256: 'e67e803f624fb4d67dea1c730d06e1067e1b14d830e2c2202569e3ef0f70bb50', bytes: 683666 },
    'model.safetensors': { sha256: 'f65d0f325faadc1e121c319e2faa41170d3fa07d8c89abd48ca5358d9a223de2', bytes: 30236760 },
  }),
  // Hybrid weights chosen on the LoCoMo dev split only (conv-26/43/50).
  weight: 0.8,
  floor: 0.2,
  maxTokens: 512,
})

export function modelRoot(env = process.env, homedir = os.homedir()) {
  const custom = typeof env.SOMNIA_MODEL_DIR === 'string' && env.SOMNIA_MODEL_DIR.trim()
  return custom ? path.resolve(custom) : path.join(homedir, '.somnia', 'models')
}

export function modelDir(env = process.env, homedir = os.homedir()) {
  return path.join(modelRoot(env, homedir), SEMANTIC_MODEL.name)
}

const settingsFile = (somniaDir) => path.join(somniaDir, 'semantic.json')

/** Reads the opt-in. SOMNIA_SEMANTIC=1/0 overrides the saved setting for one process. */
export function semanticEnabled(somniaDir, env = process.env) {
  const flag = String(env.SOMNIA_SEMANTIC ?? '').trim().toLowerCase()
  if (['1', 'true', 'on', 'yes'].includes(flag)) return true
  if (['0', 'false', 'off', 'no'].includes(flag)) return false
  try {
    return JSON.parse(fs.readFileSync(settingsFile(somniaDir), 'utf8')).enabled === true
  } catch {
    return false
  }
}

export function setSemanticEnabled(somniaDir, enabled) {
  fs.mkdirSync(somniaDir, { recursive: true, mode: 0o700 })
  const file = settingsFile(somniaDir)
  const temp = `${file}.${process.pid}.tmp`
  fs.writeFileSync(temp, JSON.stringify({ enabled: Boolean(enabled), model: SEMANTIC_MODEL.name }, null, 2) + '\n', { mode: 0o600 })
  fs.renameSync(temp, file)
}

function sha256File(file) {
  return createHash('sha256').update(fs.readFileSync(file)).digest('hex')
}

/** True when both model files exist with the pinned sizes. Digests are checked at download time. */
export function modelInstalled(dir = modelDir()) {
  return Object.entries(SEMANTIC_MODEL.files).every(([name, { bytes }]) => {
    try { return fs.statSync(path.join(dir, name)).size === bytes } catch { return false }
  })
}

/**
 * Downloads the pinned model files, verifies SHA-256, then moves them into place.
 * Only called by an explicit user command, never by the MCP server, hooks or the UI.
 */
export async function downloadModel({ dir = modelDir(), fetchImpl = globalThis.fetch, log = () => {} } = {}) {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
  for (const [name, { sha256, bytes }] of Object.entries(SEMANTIC_MODEL.files)) {
    const target = path.join(dir, name)
    if (fs.existsSync(target) && fs.statSync(target).size === bytes && sha256File(target) === sha256) {
      log(`${name}: already present`)
      continue
    }
    const url = `https://huggingface.co/${SEMANTIC_MODEL.repo}/resolve/${SEMANTIC_MODEL.revision}/${name}`
    log(`${name}: downloading ${(bytes / 1e6).toFixed(1)} MB from huggingface.co`)
    let response
    try {
      response = await fetchImpl(url, { redirect: 'follow' })
    } catch (error) {
      throw new Error(`Could not reach huggingface.co to download ${name} (${error?.cause?.code || error?.message || error}). Check the internet connection; behind a proxy, set HTTPS_PROXY and NODE_USE_ENV_PROXY=1 (Node 22.21+ or 24+). Semantic recall stays off.`)
    }
    if (!response.ok) throw new Error(`Download failed for ${name}: HTTP ${response.status}`)
    const body = Buffer.from(await response.arrayBuffer())
    const digest = createHash('sha256').update(body).digest('hex')
    if (body.length !== bytes || digest !== sha256) throw new Error(`${name} did not match the pinned SHA-256; nothing was installed.`)
    const temp = `${target}.${process.pid}.tmp`
    fs.writeFileSync(temp, body, { mode: 0o600 })
    fs.renameSync(temp, target)
  }
  return dir
}

// ---------- BERT WordPiece tokenizer (BertNormalizer + BertPreTokenizer + WordPiece) ----------
const CJK = [[0x4e00, 0x9fff], [0x3400, 0x4dbf], [0x20000, 0x2a6df], [0x2a700, 0x2b73f], [0x2b740, 0x2b81f],
  [0x2b820, 0x2ceaf], [0xf900, 0xfaff], [0x2f800, 0x2fa1f]]
const isCjk = (cp) => CJK.some(([lo, hi]) => cp >= lo && cp <= hi)
const CONTROL = /[\p{Cc}\p{Cf}]/u
const WHITESPACE = /\s/u
const PUNCT = /\p{P}/u
const isAsciiPunct = (cp) => (cp >= 33 && cp <= 47) || (cp >= 58 && cp <= 64) || (cp >= 91 && cp <= 96) || (cp >= 123 && cp <= 126)

export function bertPieces(input) {
  let cleaned = ''
  for (const ch of String(input)) {
    const cp = ch.codePointAt(0)
    if (cp === 0 || cp === 0xfffd) continue
    if (ch === '\t' || ch === '\n' || ch === '\r' || WHITESPACE.test(ch)) { cleaned += ' '; continue }
    if (CONTROL.test(ch)) continue
    cleaned += isCjk(cp) ? ` ${ch} ` : ch
  }
  // strip_accents follows lowercase when unset
  const normalized = cleaned.toLowerCase().normalize('NFD').replace(/\p{Mn}/gu, '')
  const words = []
  let current = ''
  for (const ch of normalized) {
    const cp = ch.codePointAt(0)
    if (WHITESPACE.test(ch)) { if (current) words.push(current); current = ''; continue }
    if (isAsciiPunct(cp) || PUNCT.test(ch)) { if (current) words.push(current); words.push(ch); current = ''; continue }
    current += ch
  }
  if (current) words.push(current)
  return words
}

export function createWordPiece(vocab, { unk = '[UNK]', prefix = '##', maxChars = 100 } = {}) {
  const unkId = vocab.get(unk)
  return function encode(text) {
    const ids = []
    for (const word of bertPieces(text)) {
      const chars = [...word]
      if (chars.length > maxChars) { if (unkId !== undefined) ids.push(unkId); continue }
      const pieces = []
      let start = 0
      let bad = false
      while (start < chars.length) {
        let end = chars.length
        let found
        while (start < end) {
          const sub = (start > 0 ? prefix : '') + chars.slice(start, end).join('')
          if (vocab.has(sub)) { found = vocab.get(sub); break }
          end -= 1
        }
        if (found === undefined) { bad = true; break }
        pieces.push(found)
        start = end
      }
      if (bad) { if (unkId !== undefined) ids.push(unkId) } else ids.push(...pieces)
    }
    return ids
  }
}

// ---------- static embedding model ----------
function readSafetensorsMatrix(file) {
  const buf = fs.readFileSync(file)
  const headerLength = Number(buf.readBigUInt64LE(0))
  const header = JSON.parse(buf.subarray(8, 8 + headerLength).toString('utf8'))
  const key = Object.keys(header).find((name) => name !== '__metadata__')
  const { dtype, shape, data_offsets: [from, to] } = header[key]
  if (dtype !== 'F32' || shape.length !== 2 || (to - from) !== shape[0] * shape[1] * 4) throw new Error('Unexpected model layout')
  const start = 8 + headerLength + from
  const table = new Float32Array(to - from >> 2)
  for (let index = 0; index < table.length; index += 1) table[index] = buf.readFloatLE(start + index * 4)
  return { table, rows: shape[0], dims: shape[1] }
}

/** Loads the model synchronously (~0.2 s). Throws when files are missing or malformed. */
export function loadStaticModel(dir = modelDir()) {
  const tokenizer = JSON.parse(fs.readFileSync(path.join(dir, 'tokenizer.json'), 'utf8'))
  if (tokenizer?.model?.type !== 'WordPiece') throw new Error('Unexpected tokenizer type')
  const vocab = new Map(Object.entries(tokenizer.model.vocab))
  const encode = createWordPiece(vocab, {
    unk: tokenizer.model.unk_token, prefix: tokenizer.model.continuing_subword_prefix, maxChars: tokenizer.model.max_input_chars_per_word,
  })
  const unkId = vocab.get(tokenizer.model.unk_token)
  const { table, rows, dims } = readSafetensorsMatrix(path.join(dir, 'model.safetensors'))
  return {
    dims,
    embed(text) {
      const ids = encode(text).filter((id) => id !== unkId && id < rows).slice(0, SEMANTIC_MODEL.maxTokens)
      if (ids.length === 0) return null
      const vector = new Float32Array(dims)
      for (const id of ids) {
        const offset = id * dims
        for (let d = 0; d < dims; d += 1) vector[d] += table[offset + d]
      }
      let norm = 0
      for (let d = 0; d < dims; d += 1) norm += vector[d] * vector[d]
      norm = Math.sqrt(norm)
      if (!(norm > 0)) return null
      for (let d = 0; d < dims; d += 1) vector[d] /= norm
      return vector
    },
  }
}

/**
 * A provider for createSomnia({ semantic }). Loads lazily on the first lookup and memoizes vectors.
 * Any failure disables it for the rest of the process, so retrieval falls back to BM25.
 */
export function createSemanticProvider({ dir = modelDir(), onError, cacheLimit = 50_000 } = {}) {
  let model
  let failed = false
  const cache = new Map()
  const provider = {
    weight: SEMANTIC_MODEL.weight,
    floor: SEMANTIC_MODEL.floor,
    get ready() { return Boolean(model) },
    get failed() { return failed },
    vectorOf(text) {
      if (failed) return null
      if (!model) {
        try {
          model = loadStaticModel(dir)
        } catch (error) {
          failed = true
          const reason = String(error?.message || error).slice(0, 160)
          if (typeof onError === 'function') onError(new Error(`Semantic recall model could not be loaded (${reason}); using keyword search. Run "somnia semantic on" to repair it.`))
          return null
        }
      }
      const key = String(text)
      let vector = cache.get(key)
      if (vector === undefined) {
        vector = model.embed(key)
        if (cache.size >= cacheLimit) cache.delete(cache.keys().next().value)
        cache.set(key, vector)
      }
      return vector
    },
  }
  return provider
}

/** The provider when the user opted in and the model is installed; otherwise undefined (plain BM25). */
export function semanticFor(somniaDir, { env = process.env, onError } = {}) {
  if (!semanticEnabled(somniaDir, env)) return undefined
  const dir = modelDir(env)
  if (!modelInstalled(dir)) {
    if (typeof onError === 'function') onError(new Error('Semantic recall is on but the model is not installed; using keyword search. Run: somnia semantic on'))
    return undefined
  }
  return createSemanticProvider({ dir, onError })
}
