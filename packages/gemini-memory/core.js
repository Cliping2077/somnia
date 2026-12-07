// SPDX-License-Identifier: MPL-2.0
// Copyright (c) 2026 Cliping2077 — https://github.com/Cliping2077/somnia
/**
 * Somnia core — sleep-stage memory, host-agnostic.
 *
 * No Cordis, no DSH, no network. The host supplies:
 *   dir       where episodes.jsonl, memory.json, snapshots/, dreams/ live
 *   generate  ({ system, user, maxTokens }) => Promise<string>
 *
 * Everything else (buffer, salience, surprise gating, consolidation ops,
 * rehearsal verification, downscale, snapshots, injection, tool actions) is here.
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createHash, randomUUID } from 'node:crypto'
export { referenceDateOf, resolveRelativeTimes, whenLine } from './consolidate.js'
import { OPS_SYSTEM, STACK_FRAME, applyOps, buildOpsRequest, resolveOpIds, isPersonalNiche, migrateEntries, normalizeCues, normalizeHostId, normalizeScope, normalizeVisibility, opsPrompt, referenceDateOf, rehearseConsolidation, resolveRelativeTimes, scopeLine, whenLine } from './consolidate.js'

export { isPersonalNiche, normalizeHostId, normalizeVisibility }

export const KNOWN_HOSTS = ['dsh', 'claude', 'codex', 'gemini', 'cursor', 'windsurf', 'web', 'mcp', 'cli']
export const SHARING_MODES = ['smart', 'isolated', 'open']

/** Node 18+ safe lone-surrogate sanitization matching String.prototype.toWellFormed(). */
export function toWellFormedString(value) {
  const s = String(value ?? '')
  return typeof s.toWellFormed === 'function'
    ? s.toWellFormed()
    : s.replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, '\uFFFD')
}

/** Split detailed user turns (>600 chars, up to 3,300 chars) without breaking surrogate pairs or redaction tokens. */
export function captureChunks(text) {
  const clean = String(text ?? '')
  if (clean.length <= 600) return [clean]
  const chunks = []
  let chunk = ''
  let length = 0
  for (const [part] of clean.matchAll(/\[(?:secret|email|number)\]|./gsu)) {
    if (length + part.length > 3300) break
    if (chunk.length + part.length > 550) {
      chunks.push(chunk)
      chunk = ''
    }
    chunk += part
    length += part.length
  }
  if (chunk.trim().length < 3 && chunks.length > 0) chunks[chunks.length - 1] += chunk
  else if (chunk.trim().length >= 3) chunks.push(chunk)
  return chunks
}

/**
 * Resolve the shared Somnia store directory.
 * Honors explicit dir -> SOMNIA_DIR -> ~/.somnia/memory -> existing ~/.dsh/memory (seamless legacy compatibility).
 */
export function resolveSomniaDir(explicitDir, env = process.env, homedir = os.homedir()) {
  if (typeof explicitDir === 'string' && explicitDir.trim().length > 0) return path.resolve(explicitDir.trim())
  if (env && typeof env.SOMNIA_DIR === 'string' && env.SOMNIA_DIR.trim().length > 0) return path.resolve(env.SOMNIA_DIR.trim())
  const neutralDir = path.join(homedir, '.somnia', 'memory')
  if (fs.existsSync(neutralDir)) return neutralDir
  const legacyDshDir = path.join(homedir, '.dsh', 'memory')
  if (fs.existsSync(legacyDshDir)) return legacyDshDir
  return neutralDir
}
import { listEntryFiles, readFileEntries, readIndex, slugOf, writeFileMemory } from './file-memory.js'

export const SECTIONS = ['identity', 'preferences', 'feedback', 'projects', 'procedures', 'plans', 'lessons', 'hypotheses', 'notes']
export const EPISODE_TTL_MS = 30 * 86400000
export const EPISODE_MAX = 5000
export const EPISODE_SALIENT_MAX = 60
export const MEMORY_MAX = 40
export const SNAPSHOT_KEEP = 20
export const INJECT_LIMIT = 20
export const INJECT_MAX_CHARS = 2400
export const REPLAY_OLD_MAX = 8
/** Upper bound on new excerpt characters sent in one consolidation request (about 5k tokens). */
export const EPISODE_PROMPT_CHARS = 18_000
/**
 * Idle batching: an idle consolidation with only a few new excerpts waits for more, so the fixed part of a
 * request (instructions and existing memories) is shared by more excerpts. Explicit "remember"/correction
 * messages, a manual run, or excerpts older than IDLE_MAX_WAIT_MS are consolidated right away.
 */
export const IDLE_MIN_BATCH = 30
export const IDLE_MIN_CHARS = 6_000
export const IDLE_MAX_WAIT_MS = 6 * 3_600_000
export const IDLE_SURPRISE_THRESHOLD = 0.45

const EXPLICIT = /(记住|记一下|记下来|别忘|以后都|以后要|每次|下次都|永远|始终|我的偏好|我更喜欢|我要你|remember|from now on|always use|never use|i prefer)/i
const HYPOTHETICAL = /(万一|如果|假如|假设|要是|比如|例如|可能|也许|或许|假装|角色扮演|hypothetical|suppose|what if|for example)/i
const PREFERENCE = /(偏好|喜欢|不要|别用|必须|统一|风格|习惯|用中文|用英文|prefer|always|never)/i
const DECISION = /(决定|采用|方案|改成|修正|不对|错误|重做|换成|选|定下来)/i
const CORRECTION = /(不对|错了|别再|不要再|说了多少遍|重做|停下|禁止|stop doing|never again|wrong|mistake)/i
const PROCEDURAL = /(报错|失败|解决|绕过|命令|参数|配置|error|failed|exception|solved|workaround|command|flag|timeout|permission)/i
const FACTUAL = /(\b(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?|yesterday|last week|last month|last year|two weekends ago|years? ago|adopted|moved|started|graduated|visited|joined|bought|signed|pursue|goal|goals|dream|favorite|named|called|lives? in|works? at|home country|mansion|trip|travel|tour|camping|counseling|mental health|mentorship|single parent|career|edu|education)\b|\b20\d{2}\b|\d{1,2}月\d{1,2}日|领养|搬到|毕业|签约|目标)/i
const PROJECT = /(项目|文件|路径|版本|框架|仓库|部署|测试|插件|界面|面板)/i
const ENGINEERING = /(发布|重构|修复|提交|上线|仓库|版本|测试|commit|release|repo|repository|version|test|bug|fix|deploy|publish|ship)/i

export const REWRITE_SYSTEM = [
  "You maintain a user's long-term memory as a rewritten summary, not a log.",
  'Input: the current memory entries and new salient episodes.',
  'Output: the complete rewritten memory. Rules:',
  '- Keep only durable, specific, evidence-backed items; merge duplicates.',
  '- Resolve contradictions in favor of newer evidence.',
  '- Time-shift: a future plan whose date has passed becomes a past fact (e.g. "will visit Singapore in July" -> "visited Singapore in July 2026").',
  '- Track active projects: include project-state entries under section "projects" (name, what shipped, current state).',
  '- Prefer recent engineering decisions (repo, release, tests, fixes, versions) over cosmetic preferences.',
  '- For each entry include "source": the ISO timestamp of the episode that supports it, when known.',
  '- For factual entries, include "subject": a short normalized key naming the entity the fact is about (e.g. "出口IP", "常驻城市"); omit it for preferences and notes. Two entries with the same subject and a newer value supersede the older one.',
  '- Test-only or temporary preferences must be status "background".',
  '- Demote stale or rarely relevant items to status "background"; drop what no longer matters.',
  '- Never drop or paraphrase an entry marked pinned: reproduce it verbatim, keep pinned true.',
  '- User identity and working preferences outrank project details; keep them explicit and concrete.',
  '- Every preference must carry its scope in the text: name the object and the situation (e.g. "在即梦演示视频里用暗金主色，不用红色" rather than "偏好暗金").',
  '- A decision made for one artifact, screen, document, or video is not a global taste. Record such one-off choices as a "notes" or "projects" entry naming the artifact; promote to "preferences" only when the user states a general rule or repeats it across contexts.',
  '- Never generalize a single occurrence into a standing preference. If the user did not state the scope, write the entry so the scope is explicit or mark it status "background" and say the scope is unconfirmed.',
  '- Keep the situation with the fact: an entry that loses where or when it applied is worse than no entry, because it will be misapplied elsewhere.',
  '- Replay is interleaved (recent plus older episodes); integrate them, do not replace older memories wholesale.',
  '- Never store secrets, tokens, personal identifiers, hypotheticals, or one-off chatter.',
  '- Hypotheses: at most 3 tentative connections, clearly tentative, confidence <= 0.4.',
  'Reply with a single JSON object only: no markdown fences, no reasoning, no commentary.',
  'Return strict JSON and nothing else:',
  '{"entries":[{"section":"identity|preferences|projects|plans|lessons|notes","text":"...","confidence":0.6,"status":"foreground|background","subject":"entity key","source":"2026-11-17T21:00:00Z"}],"hypotheses":[{"text":"...","confidence":0.3}]}',
].join('\n')

const SECTION_OF_KIND = { preference: 'preferences', feedback: 'feedback', fact: 'projects', procedure: 'procedures', lesson: 'lessons', note: 'notes' }
const KIND_OF_SECTION = { identity: 'fact', preferences: 'preference', feedback: 'feedback', projects: 'fact', procedures: 'procedure', plans: 'fact', lessons: 'lesson', hypotheses: 'note', notes: 'note' }

export function normalizeText(text) {
  return String(text ?? '').trim().replace(/\s+/g, ' ')
}

/** Strip leading `[turn_id]`, `timestamp ·`, and `Speaker:` prefixes when evaluating utterance salience. */
export function stripTurnHeader(text) {
  let body = normalizeText(text)
  body = body.replace(/^\[[A-Za-z0-9_.:-]{1,32}\]\s*/, '')
  body = body.replace(/^[^·\n]{1,56}·\s*/, '')
  body = body.replace(/^[A-Za-z0-9_\u4e00-\u9fff -]{1,24}:\s*/, '')
  return body.length >= 2 ? body : normalizeText(text)
}

export function normalizeSubject(text) {
  const value = normalizeText(text)
  if (value.length === 0) return undefined
  return value.slice(0, 80)
}

/** Strip secrets and personal identifiers before anything is stored. */
export function redactSecrets(text) {
  return String(text ?? '')
    .replace(/\b(?:sk-|gh[pousr]_|github_pat_|xox[baprs]-|AKIA|ASIA|AIza)[A-Za-z0-9_-]{8,}/gi, '[secret]')
    .replace(/\b(Bearer\s+)[A-Za-z0-9._~+/-]{10,}={0,2}/gi, '$1…')
    .replace(/-----BEGIN (?:[A-Z0-9 ]* )?PRIVATE KEY-----[\s\S]*?(?:-----END (?:[A-Z0-9 ]* )?PRIVATE KEY-----|$)/g, '[secret]')
    .replace(/(https?:\/\/)[^/\s:@]+:[^/\s@]+@/gi, '$1[secret]@')
    .replace(/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g, '[email]')
    .replace(/\b(?:\d[ -]?){13,19}\b/g, '[number]')
}

// Identifier fields are generated by Somnia (UUIDs, hashes) or by the host. A random UUID can contain a
// run of 13+ digits between hyphens, which the card-number rule used to rewrite to "[number]", silently
// changing the record's id on load. Such values are kept as long as they look like identifiers and carry
// no secret prefix; everything else is still redacted.
const ID_KEYS = new Set(['id', 'supersededBy', 'workspaceScope', 'session', 'episodes'])
const ID_VALUE = /^[A-Za-z0-9_.:-]{1,128}$/
const SECRET_PREFIX = /^(?:sk-|gh[pousr]_|github_pat_|xox[baprs]-|AKIA|ASIA|AIza)/i
const keepId = (child) => typeof child === 'string' && ID_VALUE.test(child) && !SECRET_PREFIX.test(child)

function sanitizeMemory(value, key) {
  if (typeof value === 'string') return ID_KEYS.has(key) && keepId(value) ? value : redactSecrets(value)
  if (Array.isArray(value)) return value.map((item) => sanitizeMemory(item, key === 'episodes' ? key : undefined))
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([childKey, child]) => [redactSecrets(childKey), sanitizeMemory(child, childKey)]))
  }
  return value
}

function normalizeUsage(usage) {
  if (!usage || typeof usage !== 'object') return null
  const out = {}
  for (const field of [
    'inputTokens', 'outputTokens', 'cacheReadTokens',
    'prompt_tokens', 'completion_tokens', 'prompt_cache_hit_tokens',
  ]) {
    if (Number.isSafeInteger(usage[field]) && usage[field] >= 0) out[field] = usage[field]
  }
  return Object.keys(out).length === 0 ? null : out
}

function loadEntries(entries) {
  return migrateEntries(entries.filter((entry) => entry && typeof entry.text === 'string').map((entry) => sanitizeMemory(entry)))
}

const activeDreams = new Map()

function bigramsOf(text) {
  const value = String(text).toLowerCase().replace(/\s+/g, ' ')
  const grams = new Map()
  for (let index = 0; index + 1 < value.length; index += 1) {
    const gram = value.slice(index, index + 2)
    grams.set(gram, (grams.get(gram) || 0) + 1)
  }
  return grams
}

function cosine(left, right) {
  let dot = 0
  let leftNorm = 0
  let rightNorm = 0
  for (const [gram, count] of left) {
    leftNorm += count * count
    const other = right.get(gram)
    if (other) dot += count * other
  }
  for (const count of right.values()) rightNorm += count * count
  if (leftNorm === 0 || rightNorm === 0) return 0
  return dot / Math.sqrt(leftNorm * rightNorm)
}

/**
 * Hybrid lexical + semantic scoring for an optional local embedding provider.
 * `semantic.vectorOf(text)` must be synchronous and return a unit-length vector (array or typed array)
 * or null when that text has no cached vector yet. Returns null — i.e. plain BM25 behaviour — when the
 * provider is missing, throws, or has no vector for the query.
 * Defaults were tuned on the LoCoMo dev split only (see eval/locomo-evidence.mjs --semantic).
 */
export const SEMANTIC_DEFAULTS = Object.freeze({ weight: 0.5, floor: 0.3 })
export function semanticScorer(semantic, query) {
  if (!semantic || typeof semantic.vectorOf !== 'function') return null
  let queryVec = null
  try { queryVec = semantic.vectorOf(query, { query: true }) } catch { return null }
  if (!queryVec || typeof queryVec.length !== 'number' || queryVec.length === 0) return null
  const weight = Number.isFinite(semantic.weight) ? semantic.weight : SEMANTIC_DEFAULTS.weight
  const floor = Number.isFinite(semantic.floor) ? semantic.floor : SEMANTIC_DEFAULTS.floor
  return {
    bonus(text) {
      let vec = null
      try { vec = semantic.vectorOf(text) } catch { return 0 }
      if (!vec || vec.length !== queryVec.length) return 0
      let dot = 0
      for (let index = 0; index < vec.length; index += 1) dot += vec[index] * queryVec[index]
      if (!(dot > floor)) return 0
      return weight * Math.min(1, (dot - floor) / (1 - floor))
    },
  }
}

/** Cosine similarity between two equal-length numeric vectors; 0 on any mismatch. */
export function vecCos(left, right) {
  if (!Array.isArray(left) || !Array.isArray(right) || left.length === 0 || left.length !== right.length) return 0
  let dot = 0
  let leftNorm = 0
  let rightNorm = 0
  for (let index = 0; index < left.length; index += 1) {
    dot += left[index] * right[index]
    leftNorm += left[index] * left[index]
    rightNorm += right[index] * right[index]
  }
  if (leftNorm === 0 || rightNorm === 0) return 0
  return dot / Math.sqrt(leftNorm * rightNorm)
}

const EN_STOPWORDS = new Set([
  'a', 'an', 'the', 'and', 'or', 'but', 'if', 'in', 'on', 'at', 'to', 'for', 'of', 'with', 'by',
  'from', 'up', 'about', 'into', 'over', 'after', 'before', 'between', 'under', 'again', 'there',
  'here', 'when', 'where', 'why', 'how', 'what', 'which', 'who', 'whom', 'whose', 'all', 'any',
  'both', 'each', 'few', 'more', 'most', 'other', 'some', 'such', 'no', 'nor', 'not', 'only',
  'own', 'same', 'so', 'than', 'too', 'very', 'can', 'will', 'just', 'should', 'could', 'would',
  'might', 'must', 'shall', 'may', 'do', 'does', 'did', 'done', 'doing', 'is', 'am', 'are', 'was',
  'were', 'be', 'been', 'being', 'have', 'has', 'had', 'having', 'he', 'him', 'his', 'she', 'her',
  'hers', 'it', 'its', 'they', 'them', 'their', 'theirs', 'we', 'us', 'our', 'you', 'your', 'yours',
  'me', 'my', 'mine', 'this', 'that', 'these', 'those', 'yeah', 'yes', 'wow', 'hey', 'hi', 'hello',
  'cool', 'okay', 'ok', 'well', 'really', 'quite', 'much', 'many', 'also', 'even', 'still', 'back',
  'like', 'look', 'looks', 'looked', 'sound', 'sounds', 'thanks', 'thank', 'thing', 'things', 'way',
  'regard', 'regards', 'regarding', 'likely', 'consider', 'considered', 'kind', 'type', 'types',
])

const CJK_STOP_CHARS = new Set(['的', '了', '吗', '呢', '吧', '啊', '呀', '哦', '哈', '是', '在', '有', '和', '与', '或', '就', '都', '而', '及', '着', '过'])
const CJK_STOP_BIGRAMS = new Set(['什么', '怎么', '怎样', '如何', '为什么', '哪里', '哪个', '哪些', '是否', '多少', '我们', '你们', '他们'])

const IRREGULAR_STEMS = new Map([
  ['went', 'go'], ['goes', 'go'], ['going', 'go'], ['gone', 'go'],
  ['bought', 'buy'], ['buying', 'buy'], ['buys', 'buy'],
  ['ran', 'run'], ['running', 'run'], ['runs', 'run'],
  ['swam', 'swim'], ['swimming', 'swim'], ['swims', 'swim'],
  ['took', 'take'], ['taking', 'take'], ['takes', 'take'], ['taken', 'take'],
  ['made', 'make'], ['making', 'make'], ['makes', 'make'],
  ['taught', 'teach'], ['teaching', 'teach'], ['teaches', 'teach'],
  ['children', 'child'], ['kids', 'kid'],
  ['edu', 'educat'], ['educaton', 'educat'], ['education', 'educat'], ['educational', 'educat'],
  ['fam', 'family'], ['families', 'family'],
  ['fest', 'festiv'], ['festival', 'festiv'], ['festivals', 'festiv'], ['fesetival', 'festiv'],
  ['campfire', 'camp'], ['campfires', 'camp'], ['campsite', 'camp'], ['camping', 'camp'],
  ['mentorship', 'mentor'], ['mentorships', 'mentor'], ['mentoring', 'mentor'],
  ['counselor', 'counsel'], ['counselors', 'counsel'], ['counseling', 'counsel'], ['counselling', 'counsel'],
  ['transgender', 'trans'],
])

/** Lightweight deterministic English morphological stemmer (Porter-lite + irregular/clipping normalization). */
export function stemWord(word) {
  if (/^\d+$/.test(word)) return word
  if (IRREGULAR_STEMS.has(word)) return IRREGULAR_STEMS.get(word)
  if (word.length <= 3) return word
  let w = word
  if (w.endsWith('ies') && w.length > 4) return w.slice(0, -3) + 'y'
  if (w.endsWith('ves') && w.length > 4) return w.slice(0, -3) + 'f'
  if (w.endsWith('ship') && w.length > 6) return w.slice(0, -4)
  if (w.endsWith('hood') && w.length > 6) return w.slice(0, -4)
  if (w.endsWith('ational') && w.length > 8) return w.slice(0, -7) + 'ate'
  if (w.endsWith('ization') && w.length > 8) return w.slice(0, -7) + 'ize'
  if (w.endsWith('ation') && w.length > 7) return w.slice(0, -5)
  if (w.endsWith('ition') && w.length > 7) return w.slice(0, -5) + 'it'
  if (w.endsWith('tion') && w.length > 6) return w.slice(0, -3)
  if (w.endsWith('ment') && w.length > 6) return w.slice(0, -4)
  if (w.endsWith('ness') && w.length > 6) return w.slice(0, -4)
  if (w.endsWith('ingly') && w.length > 7) w = w.slice(0, -5)
  else if (w.endsWith('edly') && w.length > 6) w = w.slice(0, -4)
  else if (w.endsWith('ing') && w.length > 5) w = w.slice(0, -3)
  else if (w.endsWith('ed') && w.length > 4) w = w.slice(0, -2)
  else if (w.endsWith('es') && w.length > 4 && /(?:sh|ch|x|z|s)es$/.test(w)) w = w.slice(0, -2)
  else if (w.endsWith('s') && w.length > 3 && !w.endsWith('ss') && !w.endsWith('us') && !w.endsWith('is')) w = w.slice(0, -1)
  if (w.length > 3 && /([bcdfghjklmnpqrstvwxyz])\1$/.test(w) && !/[lsz]$/.test(w)) w = w.slice(0, -1)
  if (w.endsWith('at') || w.endsWith('bl') || w.endsWith('iz')) w += 'e'
  if (IRREGULAR_STEMS.has(w)) return IRREGULAR_STEMS.get(w)
  return w
}

/** Stopword-filtered, morphologically stemmed word + number + hyphen-compound + CJK token extractor. */
export function tokensOf(text, { keepStopwords = false } = {}) {
  const value = String(text).toLowerCase()
  const compounds = []
  for (const match of value.matchAll(/\b([a-z]{2,})-([a-z]{2,})\b/g)) {
    compounds.push(match[1] + match[2])
  }
  const rawWords = [...(value.match(/(?:[a-z_]{2,}|\d+)/g) ?? []), ...compounds]
  const filteredWords = keepStopwords ? rawWords : rawWords.filter((w) => !EN_STOPWORDS.has(w))
  const effectiveWords = filteredWords.length > 0 ? filteredWords : rawWords
  const stems = []
  for (const w of effectiveWords) {
    const st = stemWord(w)
    stems.push(st)
    if (st !== w && w.length >= 4) stems.push(w)
    if (st === 'child') stems.push('kid')
    else if (st === 'kid') stems.push('child')
  }
  const rawCjk = value.match(/[\u4e00-\u9fff]/g) ?? []
  const cjk = keepStopwords ? rawCjk : rawCjk.filter((ch) => !CJK_STOP_CHARS.has(ch))
  const bigrams = []
  for (let index = 0; index + 1 < rawCjk.length; index += 1) {
    const bg = rawCjk[index] + rawCjk[index + 1]
    if (keepStopwords || !CJK_STOP_BIGRAMS.has(bg)) bigrams.push(bg)
  }
  return [...stems, ...cjk, ...bigrams]
}

/** BM25+ over a fixed corpus (gentle length norm b=0.45 so informative multi-clause turns aren't crushed). */
export function bm25Scores(query, documents, k1 = 1.2, b = 0.45) {
  const qValue = String(query).toLowerCase()
  const qCompounds = [...qValue.matchAll(/\b([a-z]{2,})-([a-z]{2,})\b/g)].map((m) => m[1] + m[2])
  const rawQueryWords = [...(qValue.match(/(?:[a-z_]{2,}|\d+)/g) ?? []), ...qCompounds].filter((w) => !EN_STOPWORDS.has(w))
  const queryStems = new Set(rawQueryWords.map(stemWord))
  const cjkTokens = tokensOf(query).filter((t) => /[^a-z0-9_]/.test(t))
  const terms = [...queryStems, ...new Set(cjkTokens)]
  if (terms.length === 0 || documents.length === 0) return documents.map(() => 0)
  const tokenized = documents.map((document) => tokensOf(document))
  const lengths = tokenized.map((tokens) => tokens.length)
  const average = lengths.reduce((sum, length) => sum + length, 0) / Math.max(1, lengths.length)
  const idf = new Map()
  for (const term of terms) {
    const frequency = tokenized.filter((tokens) => tokens.includes(term)).length
    idf.set(term, Math.log(1 + (documents.length - frequency + 0.5) / (frequency + 0.5)))
  }
  return tokenized.map((tokens, index) => {
    const counts = new Map()
    for (const token of tokens) counts.set(token, (counts.get(token) || 0) + 1)
    let score = 0
    let matchedDistinct = 0
    for (const term of terms) {
      const tf = counts.get(term) || 0
      if (tf === 0) continue
      matchedDistinct += 1
      score += (idf.get(term) || 0) * ((tf * (k1 + 1)) / (tf + k1 * (1 - b + b * (lengths[index] / Math.max(1, average)))))
    }
    // Multi-constraint coordination bonus when a turn satisfies >=2 distinct query stems
    if (matchedDistinct >= 2) score *= 1 + 0.14 * Math.min(4, matchedDistinct - 1)
    return score
  })
}

/** IDF-weighted query coverage over a corpus so rare query nouns outweigh ubiquitous speaker names. */
function idfCoverageScores(query, documents) {
  const qValue = String(query).toLowerCase()
  const qCompounds = [...qValue.matchAll(/\b([a-z]{2,})-([a-z]{2,})\b/g)].map((m) => m[1] + m[2])
  const rawQueryWords = [...(qValue.match(/(?:[a-z_]{2,}|\d+)/g) ?? []), ...qCompounds].filter((w) => !EN_STOPWORDS.has(w))
  const queryStems = [...new Set(rawQueryWords.map(stemWord))]
  const cjkTokens = [...new Set(tokensOf(query).filter((t) => /[^a-z0-9_]/.test(t)))]
  const terms = [...queryStems, ...cjkTokens]
  if (terms.length === 0 || documents.length === 0) return documents.map(() => 0)
  const docSets = documents.map((doc) => new Set(tokensOf(doc)))
  let totalWeight = 0
  const weights = new Map()
  for (const term of terms) {
    const df = docSets.filter((set) => set.has(term)).length
    const w = Math.max(0.15, Math.log(1 + (documents.length + 1) / (df + 1)))
    weights.set(term, w)
    totalWeight += w
  }
  if (totalWeight <= 0) return documents.map(() => 0)
  return docSets.map((set) => {
    let hitWeight = 0
    for (const term of terms) {
      if (set.has(term)) hitWeight += weights.get(term) || 0
    }
    return hitWeight / totalWeight
  })
}

export function rankScore(query, text) {
  const qTerms = new Set(tokensOf(query))
  const dTerms = new Set(tokensOf(text))
  if (qTerms.size === 0 || dTerms.size === 0) return 0
  let hits = 0
  for (const t of qTerms) if (dTerms.has(t)) hits += 1
  if (hits === 0) return 0
  const queryCoverage = hits / qTerms.size
  const jaccard = hits / (qTerms.size + dTerms.size - hits)
  const hasCjk = /[\u4e00-\u9fff]/.test(query)
  const cjkCos = hasCjk ? cosine(bigramsOf(query), bigramsOf(text)) : queryCoverage
  return queryCoverage * 0.65 + jaccard * 0.20 + cjkCos * 0.15
}

/** Questions that expect several distinct items ("what activities…", "which books…", "what do they share"). */
export const LIST_INTENT = /\b(?:what\s+(?:kinds?|types?|sorts?)\s+of|what\s+(?:activities|things|hobbies|interests|books|events|places|games|sports|items|pets|foods?|instruments|countries|cities|ways|artists|bands|shows|movies)|which\s+(?:\w+\s+)?(?:activities|things|books|events|places|hobbies|games|sports|items|pets|countries|cities|instruments|movies|shows)|in\s+what\s+ways|how\s+many|both|in\s+common|share|has\s+\w+\s+(?:done|tried|made|painted|bought|read|visited|attended|played|taken))\b/i
export const RERANK_POOL = 48

// Generic category words -> concrete members. Used only to widen the candidate pool for list questions,
// where the question names a category ("activities") and the conversation names the items ("pottery").
const LEISURE = 'camping hiking swimming running jogging painting pottery drawing sketching reading writing cooking baking gardening yoga dancing singing music guitar piano violin photography cycling biking fishing surfing skiing climbing kayaking volunteering traveling travel gaming chess knitting sewing meditation workout gym soccer basketball tennis golf football baseball volleyball boxing karate taekwondo kickboxing marathon concert museum beach picnic class festival'
const CATEGORY_MEMBERS = {
  activ: LEISURE, hobbi: LEISURE, hobby: LEISURE, interest: LEISURE, destress: LEISURE, relax: LEISURE, fun: LEISURE,
  sport: 'soccer basketball tennis golf football baseball volleyball hockey swimming running cycling boxing karate taekwondo kickboxing skiing surfing marathon',
  martial: 'karate taekwondo kickboxing judo boxing kung jiu',
  pet: 'dog puppy cat kitten bird fish hamster rabbit turtle snake horse parrot guinea',
  anim: 'dog puppy cat kitten bird fish hamster rabbit turtle snake horse parrot eagle owl deer bear',
  food: 'pizza pasta cake cookie pie bread dessert chocolate sushi taco salad soup curry muffin cupcake brownie pancake',
  dessert: 'cake cookie pie dessert chocolate muffin cupcake brownie pudding tart icecream',
  instrument: 'guitar piano violin drum flute saxophone cello ukulele clarinet trumpet',
  book: 'book novel read author series memoir',
  art: 'painting drawing sculpture pottery sketch mural canvas',
  event: 'parade festival conference concert workshop meetup fundraiser race marathon rally ceremony wedding party',
  movi: 'movie film watch cinema series show',
  show: 'movie film watch series show',
}
const MEMBER_STEMS = Object.fromEntries(Object.entries(CATEGORY_MEMBERS)
  .map(([key, words]) => [key, new Set(words.split(' ').map(stemWord))]))
const QUESTION_WORDS = new Set(['what', 'which', 'who', 'when', 'where', 'why', 'how', 'is', 'are', 'did', 'does', 'do', 'has', 'have', 'in', 'the', 'a'])

/** Category members and named people for a list question, or null when the question is not one. */
export function listExpansion(query) {
  const raw = String(query || '')
  if (!LIST_INTENT.test(raw)) return null
  const members = new Set()
  for (const term of tokensOf(raw)) {
    for (const [key, stems] of Object.entries(MEMBER_STEMS)) {
      if (term.startsWith(key)) for (const stem of stems) members.add(stem)
    }
  }
  const names = [...raw.matchAll(/\b([A-Z][a-z]{2,})(?:'s)?\b/g)].map((m) => m[1]).filter((name) => !QUESTION_WORDS.has(name.toLowerCase()))
  return { members, names: [...new Set(names.map((name) => name.toLowerCase()))] }
}

const LEADING_DATE = /^\s*(?:\d{1,2}:\d{2}\s*(?:am|pm)\s+on\s+)?\d{1,2}\s+[A-Za-z]+,?\s+\d{4}\s*(?:·\s*)?/i
function rerankTerms(text) {
  return new Set(tokensOf(stripTurnHeader(String(text || '').replace(LEADING_DATE, ''))))
}

function jaccardSets(left, right) {
  if (left.size === 0 || right.size === 0) return 0
  let shared = 0
  for (const term of left) if (right.has(term)) shared += 1
  return shared / (left.size + right.size - shared)
}

/**
 * Second retrieval stage: rerank the head of a scored candidate list without any paid model.
 * Combines first-stage relevance (lexical, BM25, recency and memory-link boosts are already in `score`)
 * with query-term novelty and a redundancy penalty, so list questions keep several distinct items
 * instead of near-duplicate turns. Candidates below the pool keep their original order.
 *
 * @param {string} query
 * @param {Array<{score:number}>} hits sorted best-first
 * @param {{ pool?: number, textOf?: (hit:object) => string }} [options]
 */
export function rerankCandidates(query, hits, { pool = RERANK_POOL, textOf = (hit) => hit.text } = {}) {
  if (!Array.isArray(hits) || hits.length < 3) return Array.isArray(hits) ? hits.slice() : []
  const head = hits.slice(0, Math.max(1, pool))
  const tail = hits.slice(head.length)
  const queryTerms = new Set(tokensOf(query))
  // Measured on the LoCoMo dev split: a soft redundancy penalty did not raise evidence recall, so only
  // list questions are reordered (query-term novelty), and only near-copies are pushed behind the pool.
  if (!LIST_INTENT.test(String(query || ''))) return hits.slice()
  const noveltyWeight = 0.18
  const redundancyWeight = 0
  const top = Math.max(...head.map((hit) => hit.score), 1e-9)
  const items = head.map((hit) => {
    const all = rerankTerms(textOf(hit))
    const matched = new Set([...all].filter((term) => queryTerms.has(term)))
    // Redundancy is judged on what a passage adds beyond the question's own words.
    const terms = new Set([...all].filter((term) => !queryTerms.has(term)))
    return { hit, terms, matched, rel: hit.score / top }
  })
  const chosen = []
  const demoted = []
  const covered = new Set()
  const remaining = items.slice()
  while (remaining.length > 0) {
    let bestIndex = -1
    let bestValue = -Infinity
    let bestRedundancy = 0
    for (let index = 0; index < remaining.length; index += 1) {
      const item = remaining[index]
      let redundancy = 0
      for (const picked of chosen) {
        const overlap = jaccardSets(item.terms, picked.terms)
        if (overlap > redundancy) redundancy = overlap
      }
      let novel = 0
      for (const term of item.matched) if (!covered.has(term)) novel += 1
      const novelty = queryTerms.size > 0 ? novel / queryTerms.size : 0
      const value = item.rel + noveltyWeight * novelty - redundancyWeight * redundancy
      if (value > bestValue) {
        bestValue = value
        bestIndex = index
        bestRedundancy = redundancy
      }
    }
    const [item] = remaining.splice(bestIndex, 1)
    // A near-copy of something already chosen adds nothing to a bounded context: move it behind the pool.
    if (bestRedundancy >= 0.8) demoted.push(item)
    else {
      chosen.push(item)
      for (const term of item.matched) covered.add(term)
    }
  }
  return [...chosen.map(({ hit }) => hit), ...demoted.map(({ hit }) => hit), ...tail]
}

export const PACK_DEFAULT_BYTES = 2000
export const PACK_DEFAULT_PASSAGES = 10
export const PACK_EVIDENCE_SHARE = 0.6

/**
 * Evidence-first context packing. Raw supporting excerpts get a reserved share of the byte and passage
 * budget before any consolidated memory is placed, so a burst of dream-made entries cannot crowd the
 * evidence out. Unused reserve flows to memories, and leftover space returns to further excerpts.
 * Items are best-first; an item that does not fit is skipped, not truncated.
 *
 * @param {{ evidence?: string[], memories?: string[], maxBytes?: number, maxPassages?: number, evidenceShare?: number }} options
 * @returns {{ text: string, lines: string[], bytes: number, evidence: number, memories: number }}
 */
export function packContext({ evidence = [], memories = [], maxBytes = PACK_DEFAULT_BYTES,
  maxPassages = PACK_DEFAULT_PASSAGES, evidenceShare = PACK_EVIDENCE_SHARE } = {}) {
  if (!Number.isSafeInteger(maxBytes) || maxBytes <= 0 || !Number.isSafeInteger(maxPassages) || maxPassages <= 0) {
    throw new Error('Context limits must be positive integers.')
  }
  const share = Math.min(1, Math.max(0, Number(evidenceShare)))
  const clean = (list) => (Array.isArray(list) ? list : []).map((item) => normalizeText(redactSecrets(String(item ?? '')))).filter(Boolean)
  const ev = clean(evidence)
  const mem = clean(memories)
  const picked = { evidence: [], memories: [] }
  const seen = new Set()
  let bytes = 0
  let passages = 0
  const tryAdd = (kind, line, byteCap, passageCap) => {
    if (seen.has(line) || passages >= passageCap) return false
    const size = Buffer.byteLength(line) + Number(passages > 0)
    if (bytes + size > byteCap) return false
    seen.add(line)
    picked[kind].push(line)
    bytes += size
    passages += 1
    return true
  }
  const reserveBytes = Math.floor(maxBytes * share)
  const reservePassages = Math.min(maxPassages, Math.ceil(maxPassages * share))
  for (const line of ev) tryAdd('evidence', line, reserveBytes, reservePassages)
  for (const line of mem) tryAdd('memories', line, maxBytes, maxPassages)
  for (const line of ev) tryAdd('evidence', line, maxBytes, maxPassages)
  // Memories first (they are short, verified summaries), then the excerpts that support them.
  const lines = [...picked.memories, ...picked.evidence]
  return { text: lines.join('\n'), lines, bytes, evidence: picked.evidence.length, memories: picked.memories.length }
}

export function clamp(value) {
  const number = Number(value)
  return Number.isFinite(number) ? Math.min(1, Math.max(0, number)) : 0.5
}

export function similarity(left, right) {
  const terms = (text) => {
    const value = String(text).toLowerCase()
    const words = value.match(/[a-z0-9_]{2,}/g) ?? []
    const cjk = value.match(/[\u4e00-\u9fff]/g) ?? []
    const bigrams = []
    for (let index = 0; index + 1 < cjk.length; index += 1) bigrams.push(cjk[index] + cjk[index + 1])
    return new Set([...words, ...cjk, ...bigrams])
  }
  const a = terms(left)
  const b = terms(right)
  if (a.size === 0 || b.size === 0) return 0
  let intersection = 0
  for (const term of a) if (b.has(term)) intersection += 1
  return intersection / (a.size + b.size - intersection)
}

/** Jaccard over words + CJK unigrams (no bigrams), for implicit same-subject detection. */
export function contentOverlap(left, right) {
  const set = (text) => {
    const value = String(text).toLowerCase()
    return new Set([...(value.match(/[a-z0-9_]{2,}/g) ?? []), ...(value.match(/[\u4e00-\u9fff]/g) ?? [])])
  }
  const a = set(left)
  const b = set(right)
  if (a.size === 0 || b.size === 0) return 0
  let intersection = 0
  for (const term of a) if (b.has(term)) intersection += 1
  return intersection / (a.size + b.size - intersection)
}

export function salienceOf(text) {
  const body = stripTurnHeader(text)
  let score = 0
  if (EXPLICIT.test(body)) score += 3
  if (CORRECTION.test(body)) score += 2.5
  if (HYPOTHETICAL.test(body)) score -= 3
  if (PREFERENCE.test(body)) score += 1
  if (DECISION.test(body)) score += 1
  if (PROCEDURAL.test(body)) score += 1.5
  if (FACTUAL.test(body)) score += 1
  if (PROJECT.test(body)) score += 0.5
  if (ENGINEERING.test(body)) score += 1.5
  if (body.length > 80) score += 0.5
  return score
}

/**
 * Google Titans/MIRAS + Dylan Zhang (2026) inspired Surprise metric (`0..1`):
 * Measures how novel and informative an utterance is relative to existing foreground memory.
 * High surprise = explicit rules/corrections or substantive new facts absent from `memory.entries`.
 * Low surprise = pure chatter, hypotheticals, or redundant restatements of already-stored memories.
 */
export function surpriseOf(episodeText, existingEntries = []) {
  const body = stripTurnHeader(episodeText)
  if (body.length < 6 || HYPOTHETICAL.test(body)) return 0
  const salience = salienceOf(body)
  if (salience <= 0 && body.length < 24 && /[?？!！~～]$/.test(body)) return 0.1
  const active = (Array.isArray(existingEntries) ? existingEntries : [])
    .filter((entry) => entry && entry.status === 'foreground' && !entry.supersededBy && entry.validTo === undefined)
  const number = /\d+(?:[.\-/:]\d+)*/g
  const lower = body.toLowerCase()
  const shape = lower.replace(number, '#')
  if (shape !== lower && active.some((entry) => {
    const previous = stripTurnHeader(entry.text).toLowerCase()
    return previous !== lower && previous.replace(number, '#') === shape
  })) return 1
  const bodyTerms = new Set(tokensOf(body))
  let maxOverlap = 0
  for (const entry of active) {
    const surface = [entry.text, entry.scope?.object, ...(entry.cues || [])].filter(Boolean).join(' ')
    const surfTerms = new Set(tokensOf(surface))
    let covered = 0
    for (const t of bodyTerms) if (surfTerms.has(t)) covered += 1
    const containment = bodyTerms.size > 0 ? covered / bodyTerms.size : 0
    maxOverlap = Math.max(maxOverlap, containment, similarity(body, entry.text))
  }
  const novelty = 1 - Math.min(1, maxOverlap)
  if (EXPLICIT.test(body) || CORRECTION.test(body)) return novelty > 0.2 ? 1 : +(novelty * 2).toFixed(4)
  const infoSignal = clamp(0.30 + Math.max(0, salience) * 0.30 + (body.length >= 40 ? 0.15 : 0))
  return +(clamp(novelty * infoSignal)).toFixed(4)
}

export function selectSalient(episodes, now = Date.now(), since = 0) {
  return episodes
    .filter((entry) => now - (entry.t || 0) <= EPISODE_TTL_MS)
    .filter((entry) => (entry.t || 0) > since)
    .map((entry) => ({ ...entry, salience: salienceOf(entry.text) }))
    .filter((entry) => entry.salience >= 1)
    .slice(-EPISODE_SALIENT_MAX)
}

function isOrganicEpisode(body) {
  return !HYPOTHETICAL.test(body)
    && body.length >= 20
    && !/^(?:wow|cool|yeah|yes|ok|okay|haha|thanks|thank you)[!.,?\s]*$/i.test(body)
    && !isLowValueEpisode(body)
}

/**
 * An explicit instruction or correction. Checks the raw text too: a leading "Remember:" looks like a speaker
 * label to stripTurnHeader and would otherwise be removed before the check.
 */
function isDirective(text) {
  const raw = String(text || '')
  const body = stripTurnHeader(raw)
  return EXPLICIT.test(raw) || CORRECTION.test(raw) || EXPLICIT.test(body) || CORRECTION.test(body)
}

const SMALL_TALK = /^(?:(?:wow|aw+|oh|hey|hi|hello|yeah|yes|yep|sure|ok(?:ay)?|cool|nice|great|awesome|amazing|haha|lol|thanks?(?: you| so much| a lot)?|congrats|congratulations|same here|me too|you too|no problem|of course|totally|exactly|absolutely|good luck|take care|bye|see you|talk soon|glad to hear(?: that)?|sounds (?:good|great|fun|amazing)|that'?s (?:so )?(?:great|awesome|amazing|cool|nice|wonderful|fantastic|true|sweet)|i'?m (?:so )?(?:glad|happy) (?:for you|to hear(?: that)?))[\s!.,?~:;)(❤️😊😀🙂👍🎉-]*)+$/iu

/**
 * Triage before consolidation (no model): excerpts that cannot hold a durable fact. Pure small talk made only
 * of stock phrases, and pasted tool output with almost no prose. They stay stored and searchable; they are
 * only left out of the consolidation request.
 */
export function isLowValueEpisode(body) {
  const value = String(body || '').trim()
  if (!value) return true
  if (EXPLICIT.test(value) || CORRECTION.test(value)) return false
  if (value.length <= 80 && SMALL_TALK.test(value)) return true
  if (value.length >= 120) {
    const prose = (value.match(/[\p{L}]{3,}(?=[\s,.!?;:]|$)/gu) || []).join('').length
    const lines = value.split('\n')
    const codeLines = lines.filter((line) => /^\s*(?:at\s+\S+\(|File "|\{|\}|[$#>]\s|\d{4}-\d\d-\d\d[T ]\d\d:|[A-Z]+\s+\d{3}\b|[\w.]+Error\b|\s{4})/.test(line)).length
    if (prose / value.length < 0.35 || (lines.length >= 6 && codeLines / lines.length >= 0.8)) return true
    // Captured text is single-line, so also look for a pasted stack trace that makes up most of the message.
    const frames = value.match(STACK_FRAME) || []
    if (frames.length >= 6 && frames.join('').length / value.length >= 0.6) return true
  }
  return false
}

/** Stratified session-aware selection: strips timestamp headers before scoring, preserves all
 *  explicit directives/corrections, and samples evenly across the full window so early sessions
 *  are never truncated by late-session chatter. */
export function selectConsolidationBatch(episodes, now = Date.now(), since = 0, limit = EPISODE_SALIENT_MAX) {
  const recent = episodes
    .filter((entry) => now - (entry.t || 0) <= EPISODE_TTL_MS)
    .filter((entry) => (entry.t || 0) > since)
    .map((entry) => ({ ...entry, salience: salienceOf(entry.text), _body: stripTurnHeader(entry.text) }))
  const critical = recent.filter((entry) => EXPLICIT.test(entry._body) || CORRECTION.test(entry._body))
  const criticalSet = new Set(critical)
  const highRest = recent.filter((entry) => !criticalSet.has(entry) && entry.salience >= 1)

  let chosen
  if (critical.length >= limit) {
    chosen = critical.slice(-limit)
  } else if (critical.length + highRest.length >= limit) {
    chosen = critical.concat(sampleEvenly(highRest, limit - critical.length))
  } else {
    const used = new Set([...critical, ...highRest])
    const organic = recent.filter((entry) => !used.has(entry) && isOrganicEpisode(entry._body))
    const fill = sampleEvenly(organic, limit - critical.length - highRest.length)
    chosen = critical.concat(highRest, fill)
  }
  return chosen
    .sort((a, b) => (a.t || 0) - (b.t || 0))
    .slice(0, limit)
    .map(({ _body, ...rest }) => rest)
}

export function sampleEvenly(items, count) {
  if (count <= 0) return []
  if (items.length <= count) return items.slice()
  const step = items.length / count
  return Array.from({ length: count }, (_, index) => items[Math.min(items.length - 1, Math.floor(index * step))])
}

export function applyRewrite(parsed, previous, now = Date.now()) {
  const oldEntries = previous.entries.slice()
  let entries = []
  for (const raw of Array.isArray(parsed.entries) ? parsed.entries : []) {
    const text = normalizeText(raw && raw.text)
    if (text.length < 2) continue
    const section = SECTIONS.includes(raw.section) ? raw.section : 'notes'
    const match = oldEntries.find((entry) => entry.section === section && (entry.text === text || similarity(entry.text, text) >= 0.75))
    const temporary = /测试(时|用|阶段)|临时的|暂时/.test(text)
    entries.push({
      id: match ? match.id : randomUUID(),
      section,
      text: text.slice(0, 300),
      confidence: clamp(raw.confidence ?? (match ? match.confidence : 0.5)),
      status: temporary ? 'background' : (raw.status === 'background' ? 'background' : 'foreground'),
      subject: normalizeSubject(raw.subject ?? (match ? match.subject : undefined)),
      pinned: match ? Boolean(match.pinned) : false,
      source: typeof raw.source === 'string' ? raw.source : (match ? match.source || null : null),
      firstSeen: match ? match.firstSeen : now,
      reviewedAt: now,
      lastConfirmedAt: now,
      lastUsedAt: match ? match.lastUsedAt || 0 : 0,
      uses: match ? match.uses || 0 : 0,
    })
    if (entries.length >= MEMORY_MAX) break
  }
  // Pinned entries are the neocortical anchors: a rewrite may add to them,
  // never drop them, even when the model omits them.
  for (const keep of oldEntries.filter((entry) => entry.pinned)) {
    if (!entries.some((entry) => entry.id === keep.id || (entry.section === keep.section && entry.text === keep.text))) {
      entries.push({ ...keep, reviewedAt: now })
    }
  }
  if (entries.length > MEMORY_MAX) {
    const pinnedEntries = entries.filter((entry) => entry.pinned)
    const rest = entries.filter((entry) => !entry.pinned).slice(0, Math.max(0, MEMORY_MAX - pinnedEntries.length))
    entries = pinnedEntries.concat(rest)
  }
  const hypotheses = (Array.isArray(parsed.hypotheses) ? parsed.hypotheses : []).slice(0, 3).map((raw) => ({
    id: randomUUID(),
    section: 'hypotheses',
    text: normalizeText(raw && raw.text).slice(0, 300),
    confidence: Math.min(0.4, clamp((raw && raw.confidence) ?? 0.3)),
    status: 'background',
    source: typeof (raw && raw.source) === 'string' ? raw.source : null,
    firstSeen: now,
    reviewedAt: now,
    lastConfirmedAt: now,
    lastUsedAt: 0,
    uses: 0,
  })).filter((entry) => entry.text.length >= 6)
  return { entries: entries.concat(hypotheses), hypotheses }
}

export function parseRewrite(text) {
  if (text === null || text === undefined) return null
  const cleaned = String(text).replace(/```json/gi, '').replace(/```/g, '').trim()
  const start = cleaned.indexOf('{')
  const end = cleaned.lastIndexOf('}')
  if (start < 0 || end <= start) return null
  try {
    return JSON.parse(cleaned.slice(start, end + 1))
  } catch (error) {
    return null
  }
}

export function retentionOf(entry, now = Date.now()) {
  const last = entry.lastUsedAt || entry.lastConfirmedAt || entry.reviewedAt || entry.firstSeen || now
  const ageDays = Math.max(0, (now - last) / 86400000)
  const strength = 1 + (entry.uses || 0) * 0.6 + (entry.pinned ? 20 : 0) + (entry.confidence ?? 0.5) * 2
  return Math.exp(-ageDays / (strength * 20))
}

export function downscale(entries, now = Date.now()) {
  const out = []
  for (const entry of entries) {
    if (entry.pinned) { out.push(entry); continue }
    const retention = retentionOf(entry, now)
    if (retention < 0.05 && (entry.uses || 0) === 0) continue
    if (retention < 0.6 && entry.status === 'foreground' && (entry.uses || 0) === 0) entry.status = 'background'
    out.push(entry)
  }
  return out
}

export function estimateCostCny(usage) {
  if (!usage) return null
  const input = Number(usage.inputTokens ?? usage.prompt_tokens ?? 0)
  const hit = Number(usage.cacheReadTokens ?? usage.prompt_cache_hit_tokens ?? 0)
  const miss = Math.max(0, input - hit)
  const output = Number(usage.outputTokens ?? usage.completion_tokens ?? 0)
  // deepseek-flash off-peak: cache hit ¥0.02/M, miss ¥1/M, output ¥4/M.
  return Math.round(((hit * 0.02 + miss * 1 + output * 4) / 1e6) * 10000) / 10000
}

export function selectionPrompt(memoryData, episodes, now = Date.now()) {
  return JSON.stringify({
    today: new Date(now).toISOString().slice(0, 10),
    existing: memoryData.entries.slice(0, 20).map((entry) => ({
      section: entry.section,
      text: entry.text.slice(0, 200),
      confidence: entry.confidence,
      status: entry.status,
      pinned: Boolean(entry.pinned),
      subject: entry.subject || null,
      source: entry.source || null,
      lastUsedAt: entry.lastUsedAt || 0,
    })),
    episodes: episodes.slice(-20).map((entry) => ({ t: new Date(entry.t).toISOString(), text: entry.text.slice(0, 200), replayed: Boolean(entry.replayed) })),
  })
}

function atomicWrite(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 })
  const temp = `${file}.${randomUUID()}.tmp`
  try {
    fs.writeFileSync(temp, text, { encoding: 'utf8', mode: 0o600, flag: 'wx' })
    fs.renameSync(temp, file)
  } finally {
    fs.rmSync(temp, { force: true })
  }
}

function fileVersion(file) {
  const stat = fs.statSync(file, { bigint: true, throwIfNoEntry: false })
  return stat ? `${stat.ino}:${stat.mtimeNs}:${stat.size}` : null
}

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''))
  } catch (error) {
    return fallback
  }
}

/**
 * Create a Somnia instance.
 * @param {object} options
 * @param {string} [options.dir]
 * @param {(req:{system:string,user:string,maxTokens?:number,signal:AbortSignal}) => Promise<string|object>} options.generate
 * @param {() => number} [options.now]
 */
const statLines = (part) => [
  `- Engine: ${part.engine}`,
  `- Max episode surprise: ${part.maxSurprise}`,
  `- Episodes in buffer: ${part.buffer}`,
  `- New episodes since last dream: ${part.fresh}`,
  `- Salient episodes: ${part.salient}`,
  `- Replayed older: ${part.replayed}`,
  `- Pending eligible episodes: ${part.pending}`,
  `- Entries: ${part.before} -> ${part.after}`,
  ...(part.rehearsal ? [`- Dream rehearsal: ${part.rehearsal.passed}/${part.rehearsal.probes} probes passed, ${part.rehearsal.cueEnriched} cue-seeded, ${part.rehearsal.reverted} destructive update(s) reverted`] : []),
  `- Hypotheses: ${part.hypothesisCount}`,
  `- Tokens: ${part.usage ? `${part.usage.inputTokens ?? part.usage.prompt_tokens ?? '?'} in / ${part.usage.outputTokens ?? part.usage.completion_tokens ?? '?'} out` : 'n/a'}`,
  `- Cost estimate (CNY, flash off-peak): ${part.costCny === null ? 'n/a' : part.costCny}`,
]

/**
 * Markdown body of a consolidation report. One part is a single pass; several parts are one run over
 * every client, which gets run-wide totals first and then one section per client batch.
 */
export function reportLines(parts, { reason = 'manual', totalBefore, totalAfter, all = parts } = {}) {
  const listOf = (items) => items.length === 0 ? ['- none'] : items.map((item) => `- ${item}`)
  const tail = (list) => ['', '## Kept', ...listOf(list.flatMap((part) => part.kept)),
    '', '## Background', ...listOf(list.flatMap((part) => part.background)),
    '', '## Hypotheses', ...listOf(list.flatMap((part) => part.hypotheses))]
  if (parts.length === 1 && totalBefore === undefined) {
    const [part] = parts
    return [`- Reason: ${part.reason}`, ...(part.client ? [`- Client: ${part.client}`] : []), ...statLines(part), ...tail(parts)]
  }
  const sum = (key) => parts.reduce((total, part) => total + (Number(part[key]) || 0), 0)
  return [
    `- Reason: ${reason}`,
    '- Scope: all clients',
    `- Batches: ${parts.length}`,
    `- Episodes processed: ${sum('salient')}`,
    `- Entries: ${totalBefore} -> ${totalAfter}`,
    ...parts.flatMap((part) => ['', `## Batch: ${part.client || 'unassigned'}`, ...statLines(part).filter((line) => !/^- (Tokens|Cost estimate)/.test(line) || part.usage)]),
    ...tail(all),
  ]
}

export function createSomnia({ dir = resolveSomniaDir(), generate, now = Date.now, embed, semantic, access } = {}) {
  // Only the trusted adapter assigns this identity. Tool arguments never carry authority.
  const bound = access !== undefined
  const boundHost = normalizeHostId(access?.host)
  if (bound && !boundHost) throw new Error('bound access requires a host')
  if (access?.scope !== undefined && (typeof access.scope !== 'string' || !access.scope.trim())) {
    throw new Error('bound access scope must be a non-empty workspace identifier')
  }
  const workspaceLabel = access?.scope
  // Local administration can address an existing workspace by the hash already stored on its records.
  const workspaceHash = access?.scopeHash
  if (workspaceHash !== undefined && (workspaceLabel !== undefined || !/^[0-9a-f]{64}$/.test(workspaceHash))) {
    throw new Error('bound access scopeHash must be a sha256 hex digest and cannot be combined with scope')
  }
  const workspaceScope = workspaceLabel === undefined ? workspaceHash : createHash('sha256').update(workspaceLabel).digest('hex')
  const queueKey = bound ? createHash('sha256').update(JSON.stringify([boundHost, workspaceScope])).digest('hex') : null
  const storeKey = path.resolve(dir)
  const paths = {
    dir,
    episodes: path.join(dir, 'episodes.jsonl'),
    archive: path.join(dir, 'episodes-archive.jsonl'),
    memory: path.join(dir, 'memory.json'),
    snapshots: path.join(dir, 'snapshots'),
    dreams: path.join(dir, 'dreams'),
    report: path.join(dir, 'dream-report.md'),
    journal: path.join(dir, 'dream-journal.json'),
    state: path.join(dir, 'state.json'),
    lock: path.join(dir, '.store-write.lock'),
    legacy: path.join(dir, 'store.json'),
  }

  let memory = null
  let loadedVersion = null
  let runtime = null
  let runtimeVersion = null
  let writingStore = false
  const lockWaiter = new Int32Array(new SharedArrayBuffer(4))
  const lockTimeoutMs = 3000

  function windowsLockError(error) {
    // A Windows lock file being deleted can look like a permission or sharing
    // failure. Never treat these as evidence that a writer can be evicted.
    return process.platform === 'win32' && ['EPERM', 'EACCES', 'EBUSY'].includes(error?.code)
  }

  function unlinkStoreLock(file) {
    const deadline = performance.now() + lockTimeoutMs
    for (;;) {
      try {
        fs.unlinkSync(file)
        return
      } catch (error) {
        if (!windowsLockError(error) || performance.now() >= deadline) throw error
        Atomics.wait(lockWaiter, 0, 0, 10)
      }
    }
  }

  function withLockReleaseGuard(run, wait) {
    // Recovery coordinates with releases so a waiter cannot delete a successor's lock.
    const guard = paths.lock + '.recovery'
    const deadline = performance.now() + lockTimeoutMs
    let recovery
    while (recovery === undefined) {
      try {
        recovery = fs.openSync(guard, 'wx', 0o600)
      } catch (error) {
        const occupied = error?.code === 'EEXIST'
        if (!occupied && !windowsLockError(error)) throw error
        if (!wait) return
        if (performance.now() >= deadline) {
          throw occupied ? new Error('Somnia storage lock recovery is busy') : error
        }
        Atomics.wait(lockWaiter, 0, 0, 10)
      }
    }
    try { return run() } finally {
      try { fs.closeSync(recovery) } finally { unlinkStoreLock(guard) }
    }
  }

  function removeExitedWriter() {
    withLockReleaseGuard(() => {
      let content
      try {
        const stat = fs.lstatSync(paths.lock, { throwIfNoEntry: false })
        if (!stat?.isFile() || stat.size === 0 || stat.size > 16) return
        content = fs.readFileSync(paths.lock, 'utf8')
      } catch (error) {
        if (error?.code === 'ENOENT' || windowsLockError(error)) return
        throw error
      }
      if (!/^[1-9][0-9]{0,9}$/.test(content)) return
      try {
        process.kill(Number(content), 0)
      } catch (error) {
        if (error?.code === 'ESRCH') unlinkStoreLock(paths.lock)
      }
    }, false)
  }

  // Serialize short read/modify/write operations across adapters. A dream releases this
  // lock before awaiting the provider, then validates its snapshot during the commit.
  function withStoreWrite(run) {
    if (writingStore) return run()
    fs.mkdirSync(paths.dir, { recursive: true, mode: 0o700 })
    const deadline = performance.now() + lockTimeoutMs
    let lock
    let nextRecovery = 0
    while (lock === undefined) {
      try {
        lock = fs.openSync(paths.lock, 'wx', 0o600)
      } catch (error) {
        const occupied = error?.code === 'EEXIST'
        if (!occupied && !windowsLockError(error)) throw error
        const current = performance.now()
        if (current >= deadline) throw occupied ? new Error('Somnia storage is busy') : error
        if (occupied && current >= nextRecovery) {
          removeExitedWriter()
          nextRecovery = current + 250
        }
        Atomics.wait(lockWaiter, 0, 0, 10)
      }
    }
    writingStore = true
    try {
      fs.writeFileSync(lock, String(process.pid))
      return run()
    } catch (error) {
      memory = null
      runtime = null
      throw error
    } finally {
      writingStore = false
      try { fs.closeSync(lock) } finally {
        withLockReleaseGuard(() => unlinkStoreLock(paths.lock), true)
      }
    }
  }

  function sanitizeHostsMap(rawHosts) {
    if (!rawHosts || typeof rawHosts !== 'object' || Array.isArray(rawHosts)) return {}
    const out = {}
    for (const [key, val] of Object.entries(rawHosts)) {
      const host = normalizeHostId(key)
      if (!host || !val || typeof val !== 'object') continue
      out[host] = {
        enabled: val.enabled !== false,
        sleepIndicator: val.sleepIndicator !== false,
        sharing: SHARING_MODES.includes(val.sharing) ? val.sharing : 'smart',
      }
    }
    return out
  }

  function loadState() {
    const version = fileVersion(paths.state)
    if (runtime !== null && version === runtimeVersion) return runtime
    const parsed = readJson(paths.state, {}) || {}
    runtimeVersion = version
    runtime = {
      state: parsed.state === 'awake' || (parsed.state === 'sleeping' && activeDreams.has(storeKey))
        ? parsed.state : 'asleep',
      since: Number(parsed.since) || now(),
      lastDreamAt: Number(parsed.lastDreamAt) || 0,
      lastAttemptAt: Number(parsed.lastAttemptAt) || 0,
      lastWashAt: Number(parsed.lastWashAt) || 0,
      idleMinutes: Number.isFinite(parsed.idleMinutes) && parsed.idleMinutes >= 0 ? parsed.idleMinutes : 10,
      paused: parsed.paused === true,
      hosts: sanitizeHostsMap(parsed.hosts),
    }
    return runtime
  }

  function hostConfig(hostId) {
    const host = normalizeHostId(hostId)
    const base = { enabled: true, sleepIndicator: true, sharing: 'smart' }
    if (!host) return base
    const saved = loadState().hosts?.[host]
    return saved ? { ...base, ...saved } : base
  }

  function isHostEnabled(hostId) {
    const state = loadState()
    if (state.paused === true) return false
    return hostConfig(hostId).enabled !== false
  }

  function boundScope(scope) {
    return workspaceLabel === undefined ? normalizeScope(scope) : normalizeScope({ ...scope, object: redactSecrets(workspaceLabel) })
  }

  function belongsToBoundScope(item) {
    return normalizeHostId(item?.originHost || item?.host) === boundHost
      && item?.workspaceScope === workspaceScope
  }

  function entryForReader(entry) {
    if (!bound || belongsToBoundScope(entry)) return entry
    const { source, history, ...shared } = entry
    return shared
  }

  function canChangeEntry(item, callerHost) {
    return bound ? belongsToBoundScope(item) : canHostSee(item, callerHost)
  }

  /** Ecological niche & host isolation filter (Contextual Integrity across multi-AI sharing). */
  function canHostSee(item, callerHost) {
    const caller = boundHost || normalizeHostId(callerHost)
    if (!caller) return true
    if (bound && !isHostEnabled(caller)) return false
    // Memories scoped to another workspace stay hidden. Memories with no workspace — the default
    // MCP install does not pass --workspace — stay visible to this host in every project. A bound
    // adapter with no workspace can likewise see this host's project-scoped memories.
    if (bound && item?.workspaceScope && workspaceScope && item.workspaceScope !== workspaceScope) return false
    const callerCfg = hostConfig(caller)
    if (!callerCfg.enabled) return false
    const origin = normalizeHostId(item?.originHost || item?.host)
    if (origin && origin === caller) return true
    if (origin && hostConfig(origin).sharing === 'isolated') return false
    if (callerCfg.sharing === 'isolated') return false
    if (bound) return item?.visibility === 'shared' && item?.sharedByUser === true
    if (item?.visibility === 'host-only') return false
    if (callerCfg.sharing === 'smart') {
      const probe = `${item?.text || ''} ${item?.source?.quote || ''}`
      if (isPersonalNiche(probe)) return false
    }
    return true
  }

  function persistState() {
    atomicWrite(paths.state, JSON.stringify(runtime, null, 2))
    runtimeVersion = fileVersion(paths.state)
  }

  function setState(next) {
    return withStoreWrite(() => {
      const data = loadState()
      if (data.state === next) return
      data.state = next
      data.since = now()
      persistState()
    })
  }

  function emptyMemory() {
    return { version: 4, updatedAt: 0, entries: [] }
  }

  function loadMemory() {
    const version = fileVersion(paths.memory)
    if (memory !== null && version === loadedVersion) return memory
    loadedVersion = version
    const parsed = readJson(paths.memory, null)
    if (parsed && Array.isArray(parsed.entries)) {
      memory = {
        version: 5,
        updatedAt: Number(parsed.updatedAt) || 0,
        entries: loadEntries(parsed.entries),
      }
      if (Number.isSafeInteger(parsed.dreamProgress?.through) && parsed.dreamProgress.through >= 0) {
        const { through, washThrough } = parsed.dreamProgress
        memory.dreamProgress = {
          through,
          washThrough: Number.isSafeInteger(washThrough) && washThrough >= 0 && washThrough <= through ? washThrough : null,
        }
      }
      if (parsed.dreamQueues && typeof parsed.dreamQueues === 'object' && !Array.isArray(parsed.dreamQueues)) {
        memory.dreamQueues = Object.fromEntries(Object.entries(parsed.dreamQueues).filter(([key, through]) =>
          /^[a-f0-9]{64}$/.test(key) && Number.isSafeInteger(through) && through >= 0))
      }
      // The file mirror is user-editable: both edits AND file deletions on disk win over earlier JSON.
      const mirrorDir = path.join(paths.dir, 'memory')
      const indexBody = readIndex(mirrorDir)
      if (indexBody.length > 0) {
        const indexedSlugs = new Set([...indexBody.matchAll(/`([a-z0-9][a-z0-9-]{0,63}\.md)`/g)].map((m) => m[1]))
        const presentFiles = new Set(listEntryFiles(mirrorDir))
        if (indexedSlugs.size > 0) {
          memory.entries = memory.entries.filter((entry) =>
            entry.section === 'hypotheses' || !indexedSlugs.has(slugOf(entry)) || presentFiles.has(slugOf(entry)))
        }
      }
      const fileEntries = loadEntries(readFileEntries(mirrorDir))
      if (fileEntries.length > 0) {
        const byId = new Map(memory.entries.map((entry) => [entry.id, entry]))
        for (const fileEntry of fileEntries) {
          const existing = byId.get(fileEntry.id)
          if (existing !== undefined) {
            existing.text = fileEntry.text
            if (fileEntry.scope !== undefined) existing.scope = fileEntry.scope
            if (fileEntry.originHost !== undefined) existing.originHost = fileEntry.originHost
            if (fileEntry.visibility !== undefined) existing.visibility = fileEntry.visibility
            if (Array.isArray(fileEntry.cues) && fileEntry.cues.length > 0) existing.cues = fileEntry.cues
            existing.status = fileEntry.status
            existing.confidence = fileEntry.confidence
            if (fileEntry.source !== undefined && fileEntry.source.quote) existing.source = { ...(existing.source || {}), ...fileEntry.source }
            existing.reviewedAt = now()
          } else {
            memory.entries.push({
              ...fileEntry,
              pinned: false,
              firstSeen: now(),
              reviewedAt: now(),
              lastConfirmedAt: now(),
              lastUsedAt: 0,
              uses: 0,
              validFrom: now(),
              history: [],
            })
          }
        }
      }
      return memory
    }
    memory = emptyMemory()
    const legacy = readJson(paths.legacy, null)
    if (legacy && Array.isArray(legacy.entries)) {
      memory.entries = loadEntries(legacy.entries.filter(Boolean).map((entry) => ({
        id: entry.id || randomUUID(),
        section: SECTION_OF_KIND[entry.kind] || 'notes',
        text: normalizeText(entry.text),
        confidence: clamp(entry.confidence ?? 0.5),
        status: 'foreground',
        pinned: Boolean(entry.pinned),
        firstSeen: entry.createdAt || now(),
        reviewedAt: now(),
        lastUsedAt: entry.lastUsedAt || 0,
        uses: entry.uses || 0,
      })))
    }
    return memory
  }

  function persistMemory({ interrupt = true } = {}) {
    memory.updatedAt = now()
    atomicWrite(paths.memory, JSON.stringify(memory, null, 2))
    loadedVersion = fileVersion(paths.memory)
    if (interrupt) interruptDream()
    // Claude-style mirror: MEMORY.md index plus one file per entry, so the store is auditable and
    // editable outside the plugin. The JSON stays the machine source of truth.
    try { writeFileMemory(path.join(paths.dir, 'memory'), memory.entries) } catch (error) { /* mirror is best effort */ }
  }

  function snapshotMemory() {
    try {
      const current = JSON.stringify(loadMemory(), null, 2)
      fs.mkdirSync(paths.snapshots, { recursive: true })
      const known = fs.readdirSync(paths.snapshots).filter((file) => file.endsWith('.json')).sort()
      // An unchanged store is already covered by the latest snapshot.
      if (known.length > 0) {
        try { if (fs.readFileSync(path.join(paths.snapshots, known[known.length - 1]), 'utf8') === current) return } catch (error) { /* compare is best effort */ }
      }
      const stamp = new Date(now()).toISOString().replace(/[:.]/g, '-')
      const dateFile = path.join(paths.snapshots, `${stamp}.json`)
      const file = fs.existsSync(dateFile) ? path.join(paths.snapshots, `${stamp}-${randomUUID()}.json`) : dateFile
      atomicWrite(file, current)
      const files = fs.readdirSync(paths.snapshots).filter((file) => file.endsWith('.json')).sort()
      for (const file of files.slice(0, Math.max(0, files.length - SNAPSHOT_KEEP))) {
        try { fs.unlinkSync(path.join(paths.snapshots, file)) } catch (error) { /* best effort */ }
      }
    } catch (error) {
      /* a missing snapshot must not block a dream */
    }
  }

  function capture(session, text, { id, host, visibility } = {}) {
    const normHost = boundHost || normalizeHostId(host)
    if (normHost && !isHostEnabled(normHost)) return false
    const clean = normalizeText(redactSecrets(text))
    if (clean.length < 3 || clean.length > 600) return false
    try {
      return withStoreWrite(() => {
        const episodeId = typeof id === 'string' && /^[a-z0-9_.:-]{1,80}$/i.test(redactSecrets(id)) ? id : randomUUID()
        const autoHostOnly = bound || visibility === 'host-only' || (
          visibility !== 'shared' && Boolean(normHost) && (hostConfig(normHost).sharing === 'isolated' || isPersonalNiche(clean))
        )
        const record = {
          id: episodeId,
          t: now(),
          session: redactSecrets(session),
          ...(normHost ? { host: normHost } : {}),
          ...(bound && workspaceScope !== undefined ? { workspaceScope } : {}),
          ...(autoHostOnly ? { visibility: 'host-only' } : {}),
          text: clean,
        }
        if (typeof embed === 'function') {
          const vector = embed(clean)
          if (Array.isArray(vector) && vector.length > 0) record.v = vector
        }
        fs.appendFileSync(paths.episodes, JSON.stringify(record) + '\n', { encoding: 'utf8', mode: 0o600 })
        return true
      })
    } catch (error) {
      return false
    }
  }

  function loadEpisodes() {
    return readEpisodes(paths.episodes)
  }

  function loadArchivedEpisodes() {
    return readEpisodes(paths.archive)
  }

  function readEpisodes(file) {
    let text = ''
    try {
      text = fs.readFileSync(file, 'utf8')
    } catch (error) {
      return []
    }
    const out = []
    for (const line of text.split(/\r?\n/)) {
      if (line.length === 0) continue
      try {
        const entry = JSON.parse(line)
        if (entry && typeof entry.text === 'string' && entry.text.length > 0 && Number.isFinite(entry.t)) {
          const clean = sanitizeMemory(entry)
          clean.id ||= createHash('sha256').update(line).digest('hex')
          out.push(clean)
        }
      } catch (error) { /* skip torn line */ }
    }
    return out
  }

  function trimEpisodes(processedThrough) {
    const at = now()
    const all = loadEpisodes()
    const kept = []
    const archived = []
    const ids = new Set()
    let nextSequence = all.reduce((max, entry) =>
      Number.isSafeInteger(entry.sequence) ? Math.max(max, entry.sequence) : max, processedThrough)
    // Store capture order on each retained record so the watermark survives archive rotation.
    for (const entry of all) {
      if (!Number.isSafeInteger(entry.sequence) || entry.sequence <= 0) entry.sequence = ++nextSequence
      if (ids.has(entry.id)) entry.id = randomUUID()
      ids.add(entry.id)
      if (at - (entry.t || 0) <= EPISODE_TTL_MS) kept.push(entry)
      else archived.push(entry)
    }
    while (kept.length > EPISODE_MAX) archived.push(kept.shift())
    if (archived.length > 0) {
      fs.mkdirSync(paths.dir, { recursive: true })
      fs.appendFileSync(paths.archive, archived.map((entry) => JSON.stringify(entry)).join('\n') + '\n', { encoding: 'utf8', mode: 0o600 })
    }
    atomicWrite(paths.episodes, kept.map((entry) => JSON.stringify(entry)).join('\n') + (kept.length > 0 ? '\n' : ''))
    return kept
  }

  function writeJournal(value) {
    atomicWrite(paths.journal, JSON.stringify(value, null, 2))
  }

  function writeReport(startedAt, lines) {
    const body = [`# Dream ${new Date(startedAt).toISOString().slice(0, 10)}`, '', ...lines, ''].join('\n')
    fs.mkdirSync(paths.dreams, { recursive: true })
    atomicWrite(path.join(paths.dreams, `${new Date(startedAt).toISOString().slice(0, 10)}.md`), body)
    atomicWrite(paths.report, body)
  }

  /** Relevance of an entry to the current context (workspace path, query), used before injection. */
  function relevanceOf(entry, context) {
    if (context.length === 0) return 0
    const scope = entry.scope || {}
    let score = 0
    if (scope.object && context.includes(String(scope.object).toLowerCase())) score += 3
    if (scope.situation && context.includes(String(scope.situation).toLowerCase())) score += 1
    const searchable = [entry.text, scope.object, scope.situation, ...(Array.isArray(entry.cues) ? entry.cues : [])].filter(Boolean).join(' ')
    score += rankScore(context, searchable) * 4
    return score
  }

  function freshnessStamp(entry) {
    if (!['projects', 'plans', 'procedures'].includes(entry.section)) return ''
    const ts = entry.lastConfirmedAt || entry.reviewedAt || entry.firstSeen || 0
    if (!ts || now() - ts <= 86400000) return ''
    return ` [verified ${new Date(ts).toISOString().slice(0, 10)}]`
  }

  function injectText(rawContext, { host = boundHost } = {}) {
    if (loadState().paused === true) return ''
    if ((boundHost || host) && !isHostEnabled(boundHost || host)) return ''
    const context = normalizeText(rawContext).toLowerCase()
    const data = loadMemory()
    const at = now()
    const active = data.entries.filter((entry) =>
      !entry.supersededBy
      && !(Number.isFinite(entry.validTo) && entry.validTo <= at)
      && canHostSee(entry, host)
      && (!entry.scope?.excludes || !context.includes(String(entry.scope.excludes).toLowerCase())))
    const pinned = active.filter((entry) => entry.pinned)
    const profile = active.filter((entry) => !entry.pinned
      && entry.status === 'foreground'
      && (entry.section === 'identity' || entry.section === 'preferences' || entry.section === 'feedback'))
      .map((entry) => ({ entry, relevance: relevanceOf(entry, context), at: entry.lastUsedAt || entry.reviewedAt || 0 }))
      .sort((left, right) => (right.relevance - left.relevance) || (right.at - left.at))
      .map((item) => item.entry)
    const candidates = active
      .filter((entry) => !entry.pinned && !profile.includes(entry) && entry.section !== 'hypotheses')
      .map((entry) => ({ entry, relevance: relevanceOf(entry, context), at: entry.lastUsedAt || entry.reviewedAt || 0 }))
      .filter((item) => item.entry.status === 'foreground' || item.relevance >= 1.8)
      .sort((left, right) => (right.relevance - left.relevance) || (right.at - left.at))
      .map((item) => item.entry)
      .slice(0, INJECT_LIMIT)
    if (pinned.length + profile.length + candidates.length === 0) return ''
    const lines = ['Long-term memory (pinned and profile entries are verbatim; the rest is a summary; use the memory tool to search for more):']
    let used = lines[0].length
    const push = (label, entry) => {
      const line = `- [${label}/${entry.section}] ${entry.text}${whenLine(entry.when)}${scopeLine(entry.scope, entry.text)}${freshnessStamp(entry)}`
      if (used + line.length > INJECT_MAX_CHARS) return false
      lines.push(line)
      used += line.length + 1
      return true
    }
    for (const entry of pinned) if (!push('pinned', entry)) break
    for (const entry of profile) if (!push('profile', entry)) break
    for (const entry of candidates) if (!push('summary', entry)) break
    return lines.join('\n')
  }

  function setPaused(paused) {
    if (paused) interruptDream()
    loadState().paused = paused
    persistState()
    return { paused }
  }

  /** Flatten the whole store into one markdown document for export. */
  function exportAll() {
    const data = loadMemory()
    fs.mkdirSync(path.join(paths.dir, 'export'), { recursive: true })
    const body = [redactSecrets(readIndex(path.join(paths.dir, 'memory'))), '', '---', '']
    for (const entry of data.entries) {
      body.push('## ' + entry.section + ' · ' + entry.id, '', entry.text, '')
      if (entry.scope) body.push('scope: ' + scopeLine(entry.scope, entry.text).replace(/[()]/g, '').trim(), '')
      if (entry.source && entry.source.quote) body.push('> ' + entry.source.quote, '')
      body.push('---', '')
    }
    const file = path.join(paths.dir, 'export', 'memory.md')
    atomicWrite(file, body.join('\n'))
    return { path: file, entries: data.entries.length }
  }

  /** Project active preferences, feedback guardrails, and procedures into AGENTS.md / CLAUDE.md
   *  between <!-- somnia:start --> and <!-- somnia:end --> markers without clobbering user content. */
  function syncRules({ file = 'AGENTS.md', scope: scopeFilter } = {}) {
    if (bound) throw new Error('sync-rules requires local administration')
    const scopeKey = normalizeText(scopeFilter).toLowerCase()
    if (!scopeKey) throw new Error('syncRules requires an explicit scope')
    const target = path.resolve(String(file))
    if (!['AGENTS.md', 'CLAUDE.md'].includes(path.basename(target))) throw new Error('unsupported rules filename')
    const fileInfo = fs.lstatSync(target, { throwIfNoEntry: false })
    if (fileInfo && !fileInfo.isFile()) throw new Error('rules target must be a regular file')
    const at = now()
    const active = loadMemory().entries.filter((entry) =>
      !entry.supersededBy
      && !(Number.isFinite(entry.validTo) && entry.validTo <= at)
      && (entry.pinned || (entry.status === 'foreground' && ['preferences', 'feedback', 'procedures', 'lessons'].includes(entry.section))))
      .filter((entry) => {
        const excluded = normalizeText(entry.scope?.excludes).toLowerCase()
        return normalizeText(entry.scope?.object).toLowerCase() === scopeKey
          && (!excluded || !scopeKey.includes(excluded))
          && !/<!--\s*somnia:(start|end)\s*-->/i.test(entry.text + scopeLine(entry.scope, entry.text))
      })
    const blockLines = [
      '<!-- somnia:start -->',
      '## Somnia Consolidated Memory & Guardrails',
      `> Auto-synced from Somnia (${new Date(at).toISOString().slice(0, 10)}). Edit outside markers or via \`somnia\`.`,
      '',
    ]
    for (const sec of ['feedback', 'preferences', 'procedures', 'lessons']) {
      const group = active.filter((e) => e.section === sec || (sec === 'preferences' && e.pinned && e.section !== 'feedback'))
      if (group.length === 0) continue
      const title = { feedback: '### Corrections & Do-Not-Repeat Guardrails', preferences: '### Standing Preferences', procedures: '### Verified Workflows & Fixes', lessons: '### Lessons' }[sec]
      blockLines.push(title)
      for (const entry of group) {
        blockLines.push(`- ${entry.text}${scopeLine(entry.scope, entry.text)}${freshnessStamp(entry)}`)
      }
      blockLines.push('')
    }
    blockLines.push('<!-- somnia:end -->')
    const block = blockLines.join('\n')
    let existing = ''
    try { existing = fs.readFileSync(target, 'utf8') } catch { existing = '' }
    const startIdx = existing.indexOf('<!-- somnia:start -->')
    const endIdx = existing.indexOf('<!-- somnia:end -->')
    let updated
    if (startIdx >= 0 && endIdx > startIdx) {
      updated = existing.slice(0, startIdx) + block + existing.slice(endIdx + '<!-- somnia:end -->'.length)
    } else if (existing.trim().length > 0) {
      updated = existing.trimEnd() + '\n\n' + block + '\n'
    } else {
      updated = block + '\n'
    }
    atomicWrite(target, updated)
    return { path: target, synced: active.length }
  }

  function interruptDream() {
    const controller = activeDreams.get(storeKey)
    if (controller === undefined || controller.signal.aborted) return false
    controller.abort()
    return true
  }

  /**
   * One consolidation pass over one partition: the unowned records for a local runner, or one host and
   * workspace for a bound adapter. `run.collect` receives the report data instead of writing the report,
   * and `run.skipSnapshot` lets a caller that already took one snapshot cover several partitions.
   */
  async function dreamBatch(reason = 'manual', run = {}) {
    if (bound && (reason === 'wash' || !isHostEnabled(boundHost))) return { skipped: true }
    if (activeDreams.has(storeKey)) return { skipped: true }
    let state = loadState()
    if (state.paused || (reason === 'idle' && state.idleMinutes === 0)) return { skipped: true }
    const controller = new AbortController()
    const { signal } = controller
    activeDreams.set(storeKey, controller)
    const startedAt = now()
    reason = redactSecrets(reason)
    try {
      const initial = withStoreWrite(() => {
        state = loadState()
        if (state.paused || (reason === 'idle' && state.idleMinutes === 0)
          || (bound && !isHostEnabled(boundHost))) return null
        setState('sleeping')
        writeJournal({ phase: 'replay', reason, startedAt })
        const before = loadMemory()
        const beforeVersion = loadedVersion
        const sequenceFloor = Object.values(before.dreamQueues || {}).reduce(
          (highest, through) => Math.max(highest, through), before.dreamProgress?.through || 0)
        return { before, beforeVersion, episodes: trimEpisodes(sequenceFloor) }
      })
      if (!initial) return { skipped: true }
      const { before, beforeVersion } = initial
      // Host-owned episodes go only to their bound workspace's model. A hostless local
      // runner can process legacy, unowned data without borrowing a host's authority.
      const inDreamPartition = bound
        ? (item) => belongsToBoundScope(item) && item.sharedByUser !== true
        : (item) => !normalizeHostId(item?.originHost || item?.host)
      const originalEntries = before.entries
      const partitionEntries = originalEntries.filter(inDreamPartition)
      const allEpisodes = initial.episodes.filter(inDreamPartition)
      // Legacy timestamps cannot establish the order of captures in the same millisecond.
      // Retain the ambiguous boundary and its suffix for a single conservative migration.
      let progress = before.dreamProgress
      if (bound) {
        progress = { through: before.dreamQueues?.[queueKey] ?? 0, washThrough: null }
      } else if (!progress) {
        const legacyLastDreamAt = before.dreamQueues ? 0 : state.lastDreamAt
        const firstPending = allEpisodes.findIndex((entry) => entry.t >= legacyLastDreamAt)
        const processedCount = firstPending === -1 ? allEpisodes.length : firstPending
        progress = { through: allEpisodes[processedCount - 1]?.sequence ?? 0, washThrough: null }
      }
      const cursor = reason === 'wash' ? progress.washThrough ?? 0 : progress.through
      const pending = allEpisodes.filter((entry) => entry.sequence > cursor)
      const eligible = pending.filter((entry) => {
        const body = stripTurnHeader(entry.text)
        if (isDirective(entry.text)) return true
        if (isLowValueEpisode(body)) return false
        return salienceOf(entry.text) >= 1 || isOrganicEpisode(body)
      })
      // Batch by count and by size: very long messages move to the next consolidation instead of growing one request.
      const newEpisodes = []
      let batchChars = 0
      for (const entry of eligible.slice(0, EPISODE_SALIENT_MAX)) {
        const size = Math.min(600, String(entry.text).length)
        if (newEpisodes.length > 0 && batchChars + size > EPISODE_PROMPT_CHARS) break
        newEpisodes.push(entry)
        batchChars += size
      }
      const hasBacklog = eligible.length > newEpisodes.length
      const through = (hasBacklog ? newEpisodes : pending).at(-1)?.sequence ?? cursor
      const batchWindow = hasBacklog ? pending.filter((entry) => entry.sequence <= through) : pending

      // Surprise-Gated Idle Consolidation (Google Titans / Dylan Zhang 2026):
      // During background idle triggers, if pending turns are purely low-surprise chatter or redundant
      // restatements of already-stored memories (without explicit rules/corrections), skip LLM rewrite.
      const maxSurprise = batchWindow.reduce((max, ep) => Math.max(max, surpriseOf(ep.text, partitionEntries)), 0)
      const hasDirective = batchWindow.some((ep) => isDirective(ep.text))
      const idleGated = reason === 'idle' && batchWindow.length > 0 && !hasDirective && (newEpisodes.length === 0 || maxSurprise < IDLE_SURPRISE_THRESHOLD)

      // Idle batching (after the surprise gate, which settles chatter without a model call): a small batch waits
      // for more excerpts unless something explicit is pending or the oldest excerpt waited long enough.
      if (reason === 'idle' && !idleGated && newEpisodes.length > 0 && newEpisodes.length < IDLE_MIN_BATCH && batchChars < IDLE_MIN_CHARS
          && startedAt - (Number(newEpisodes[0].t) || startedAt) < IDLE_MAX_WAIT_MS
          && !newEpisodes.some((entry) => isDirective(entry.text))) {
        // Nothing changed, so the journal keeps the last real consolidation (and its cost) instead of this check.
        return { skipped: true, deferred: true, backlogRemaining: 0, pending: eligible.length }
      }
      const shouldRewrite = !idleGated && (newEpisodes.length > 0 || reason === 'wash')
      const oldPool = allEpisodes.filter((entry) => entry.sequence <= cursor)
      const replayRoom = Math.min(REPLAY_OLD_MAX, EPISODE_SALIENT_MAX - newEpisodes.length)
      const replayed = shouldRewrite ? sampleEvenly(oldPool, replayRoom).map((entry) => ({ ...entry, replayed: true })) : []
      const salient = newEpisodes.concat(replayed)
      let next = partitionEntries
      let engine = idleGated ? 'gated' : 'maintenance'
      let hypotheses = []
      let rehearsal = null

      let usage = null
      let opStats = []
      let unusable = false
      if (shouldRewrite && typeof generate === 'function') {
        writeJournal({ phase: 'ops', reason, startedAt, episodes: salient.length, maxSurprise })
        const request = buildOpsRequest({ entries: partitionEntries }, salient, startedAt)
        let text = null
        try {
          let finishAbort
          const interrupted = new Promise((resolve) => { finishAbort = () => resolve(null) })
          signal.addEventListener('abort', finishAbort, { once: true })
          let generated
          try {
            generated = await Promise.race([generate({
              system: OPS_SYSTEM,
              user: request.user,
              maxTokens: 8000,
              signal,
            }), interrupted])
          } finally {
            signal.removeEventListener('abort', finishAbort)
          }
          if (typeof generated === 'string') {
            text = generated
          } else if (generated && typeof generated === 'object') {
            text = typeof generated.text === 'string' ? generated.text : null
            usage = normalizeUsage(generated.usage)
          }
        } catch (error) {
          text = null
        }
        state = loadState()
        if (signal.aborted || state.paused || state.state !== 'sleeping' || beforeVersion !== fileVersion(paths.memory)) {
          writeJournal({ phase: 'interrupted', reason, startedAt })
          return { interrupted: true }
        }
        const parsed = parseRewrite(text)
        const usable = parsed !== null && Array.isArray(parsed.ops)
        if (!usable) {
          unusable = true
          writeJournal({ phase: 'ops-rejected', reason, receivedOutput: typeof text === 'string' })
        }
        if (usable) {
          const ops = sanitizeMemory(resolveOpIds(parsed.ops, request.aliases))
          if (bound && workspaceLabel !== undefined) {
            for (const op of ops) {
              if (op && typeof op.scope === 'object' && op.scope !== null) op.scope = boundScope(op.scope)
            }
          }
          const applied = applyOps(ops, { entries: partitionEntries }, startedAt, salient)
          const previousIds = new Set(partitionEntries.map((entry) => entry.id))
          for (const entry of applied.entries) {
            if (previousIds.has(entry.id)) continue
            if (bound) {
              entry.originHost = boundHost
              entry.visibility = 'host-only'
              if (workspaceScope !== undefined) {
                entry.workspaceScope = workspaceScope
                entry.scope = boundScope(entry.scope)
              }
            } else {
              delete entry.originHost
            }
          }
          // Stage 2: Google SLEEP Curated Rehearsal & Anti-Degradation Verification
          const verified = rehearseConsolidation(partitionEntries, sanitizeMemory(applied.entries), applied.results, rankScore)
          next = verified.entries
          rehearsal = verified.rehearsal
          opStats = applied.results
          engine = parsed.ops.length === 0 || opStats.some((op) => op.accepted || op.revertedByRehearsal) ? 'model' : 'fallback'
        } else {
          // Ops unusable: keep the previous curated entries. No whole-store rewrite exists any more,
          // so a failed dream can only fail to add — it can never erase.
          next = partitionEntries
          engine = 'fallback'
        }
      }

      return withStoreWrite(() => {
        state = loadState()
        if (signal.aborted || state.paused || state.state !== 'sleeping' || beforeVersion !== fileVersion(paths.memory)) {
          writeJournal({ phase: 'interrupted', reason, startedAt })
          return { interrupted: true }
        }
        writeJournal({ phase: 'downscale', reason, startedAt, engine })
        const finalEntries = engine === 'fallback' ? partitionEntries : downscale(next, startedAt)
        const costCny = estimateCostCny(usage)
        if ((engine === 'model' || engine === 'fallback') && run.skipSnapshot !== true) snapshotMemory()
        const beforeCount = partitionEntries.length
        memory.entries = originalEntries.filter((entry) => !inDreamPartition(entry)).concat(finalEntries)
        const advances = engine !== 'fallback' && (engine === 'model' || engine === 'gated' || newEpisodes.length === 0)
        if (advances) {
          // Commit replay progress atomically with the memory changes it covers.
          if (bound) {
            memory.dreamQueues = { ...memory.dreamQueues, [queueKey]: Math.max(progress.through, through) }
          } else {
            memory.dreamProgress = {
              through: Math.max(progress.through, through),
              washThrough: reason === 'wash' ? (hasBacklog ? through : null) : progress.washThrough,
            }
          }
        }
        persistMemory({ interrupt: false })
        state.lastAttemptAt = startedAt
        if (advances) {
          state.lastDreamAt = startedAt
          if (reason === 'wash' && !hasBacklog) state.lastWashAt = startedAt
        }
        persistState()
        const backlogRemaining = eligible.length - (advances ? newEpisodes.length : 0)

        const report = {
          reason, client: bound ? boundHost : undefined, engine, maxSurprise,
          buffer: allEpisodes.length, fresh: pending.length, salient: salient.length, replayed: replayed.length,
          pending: backlogRemaining, before: beforeCount, after: finalEntries.length, rehearsal,
          hypothesisCount: hypotheses.length, usage, costCny,
          kept: finalEntries.filter((entry) => entry.status === 'foreground').map((entry) => `[${entry.section}] ${entry.text}`),
          background: finalEntries.filter((entry) => entry.status === 'background' && entry.section !== 'hypotheses').map((entry) => `[${entry.section}] ${entry.text}`),
          hypotheses: hypotheses.map((entry) => entry.text),
        }
        if (Array.isArray(run.collect)) run.collect.push(report)
        else writeReport(startedAt, reportLines([report]))
        writeJournal({ phase: 'done', reason, startedAt, finishedAt: now(), engine, maxSurprise, backlogRemaining, rehearsal, episodes: salient.length, entries: finalEntries.length, hypotheses: hypotheses.length, usage, costCny })
        return { engine, unusable, maxSurprise, backlogRemaining, rehearsal, entries: finalEntries.length, hypotheses: hypotheses.length, episodes: salient.length, usage, costCny }
      })
    } catch (error) {
      // A failed write may leave dirty in-process objects. Reload durable progress on retry.
      memory = null
      runtime = null
      const message = 'Dream could not finish'
      try { writeJournal({ phase: 'failed', reason, startedAt, error: message }) } catch { /* storage may be unavailable */ }
      return { error: message }
    } finally {
      try {
        if (loadState().state === 'sleeping') setState('asleep')
      } catch { /* state can recover on restart */ }
      finally {
        activeDreams.delete(storeKey)
      }
    }
  }

  const activeRuns = new Set()

  /**
   * Consolidate. A bound adapter handles its own host and workspace. A local runner with a model handles
   * every client in turn, so each memory keeps its origin host, then the unowned records, and writes one
   * report for the whole run.
   */
  async function dream(reason = 'manual', run = {}) {
    if (bound || typeof generate !== 'function' || reason === 'wash') return dreamBatch(reason, run)
    const groups = new Map()
    for (const episode of loadEpisodes()) {
      const host = normalizeHostId(episode.host || episode.originHost)
      if (host) groups.set(`${host}:${episode.workspaceScope || ''}`, { host, scopeHash: episode.workspaceScope })
    }
    if (groups.size === 0) return dreamBatch(reason, run)
    if (activeRuns.has(storeKey) || activeDreams.has(storeKey)) return { skipped: true }
    const state = loadState()
    if (state.paused || (reason === 'idle' && state.idleMinutes === 0)) return { skipped: true }
    activeRuns.add(storeKey)
    const startedAt = now()
    try {
      const totalBefore = loadMemory().entries.length
      // One restore point for the whole run; an empty store has nothing to restore.
      if (totalBefore > 0) snapshotMemory()
      const parts = []
      const results = []
      const batchRun = { collect: parts, skipSnapshot: true }
      for (const { host, scopeHash } of groups.values()) {
        const child = createSomnia({ dir, now, generate, embed, semantic, access: { host, ...(scopeHash ? { scopeHash } : {}) } })
        const result = await child.dream(reason, batchRun)
        results.push(result)
        if (result.interrupted) break
      }
      if (!results.some((result) => result.interrupted)) results.push(await dreamBatch(reason, batchRun))
      const ran = results.filter((result) => !result.skipped && !result.interrupted && !result.error)
      if (ran.length === 0) return results.find((result) => result.error || result.interrupted) || { skipped: true }
      // Batches that had nothing to do are left out of the report.
      const worked = parts.filter((part) => part.salient > 0 || part.before !== part.after)
      withStoreWrite(() => writeReport(startedAt, reportLines(worked, { reason, totalBefore, totalAfter: loadMemory().entries.length, all: parts })))
      return {
        engine: ran.some((result) => result.engine === 'model') ? 'model' : ran[ran.length - 1].engine,
        unusable: ran.some((result) => result.unusable),
        maxSurprise: Math.max(...ran.map((result) => result.maxSurprise ?? 0)),
        backlogRemaining: ran.reduce((total, result) => total + (result.backlogRemaining || 0), 0),
        entries: loadMemory().entries.length,
        hypotheses: ran.reduce((total, result) => total + (result.hypotheses || 0), 0),
        episodes: ran.reduce((total, result) => total + (result.episodes || 0), 0),
        batches: worked.length,
        failed: results.filter((result) => result.error).length,
      }
    } finally {
      activeRuns.delete(storeKey)
    }
  }

  const BATCH_OPS = ['forget', 'pin', 'unpin', 'share', 'private']
  const BATCH_MAX = 200

  /** Local administration only: apply one change to several entries in a single store write. */
  function batchEntries(args) {
    if (!BATCH_OPS.includes(args.op)) throw new Error('batch op must be one of ' + BATCH_OPS.join(', '))
    if (!Array.isArray(args.ids) || args.ids.length === 0 || args.ids.length > BATCH_MAX
      || args.ids.some((id) => typeof id !== 'string' || id.length === 0 || id.length > 100)) {
      throw new Error(`batch requires 1 to ${BATCH_MAX} entry ids`)
    }
    const ids = [...new Set(args.ids)]
    const data = loadMemory()
    const found = data.entries.filter((entry) => ids.includes(entry.id))
    const missing = ids.filter((id) => !found.some((entry) => entry.id === id))
    if (found.length === 0) return { changed: 0, missing }
    if (args.op === 'forget') {
      snapshotMemory()
      data.entries = data.entries.filter((entry) => !found.includes(entry))
    } else {
      const at = now()
      for (const entry of found) {
        if (args.op === 'pin' || args.op === 'unpin') entry.pinned = args.op === 'pin'
        else if (args.op === 'share') { entry.visibility = 'shared'; entry.sharedByUser = true }
        else { entry.visibility = 'host-only'; delete entry.sharedByUser }
        entry.reviewedAt = at
      }
    }
    persistMemory()
    return { changed: found.length, missing }
  }

  function saveEntry(args, callOpts = {}) {
    const data = loadMemory()
    const text = normalizeText(redactSecrets(args.text))
    if (text.length === 0) throw new Error('text is required')
    const section = SECTION_OF_KIND[args.kind] || 'notes'
    const subject = normalizeSubject(redactSecrets(args.subject))
    const originHost = boundHost || normalizeHostId(args.host || args.originHost || callOpts.host)
    const scope = normalizeScope(sanitizeMemory(args.scope))
    const effectiveScope = bound ? boundScope(scope) : scope
    const autoHostOnly = bound || args.visibility === 'host-only' || (
      args.visibility !== 'shared' && Boolean(originHost) && (hostConfig(originHost).sharing === 'isolated' || isPersonalNiche(text))
    )
    const sharedByUser = !bound && !callOpts.host && args.visibility === 'shared'
    const visibility = autoHostOnly ? 'host-only' : (sharedByUser ? 'shared' : undefined)
    const at = now()
    const existing = data.entries.find((entry) => entry.section === section && entry.text === text
      && normalizeHostId(entry.originHost) === originHost
      && entry.workspaceScope === workspaceScope
      && JSON.stringify(normalizeScope(entry.scope) || null) === JSON.stringify(effectiveScope || null)
      && (!bound || entry.sharedByUser !== true))
    if (existing !== undefined) {
      existing.confidence = Math.max(existing.confidence, clamp(args.confidence ?? 0.6))
      existing.status = 'foreground'
      if (args.pinned) existing.pinned = true
      if (subject !== undefined) existing.subject = subject
      if (originHost && !existing.originHost) existing.originHost = originHost
      if (visibility) existing.visibility = visibility
      if (sharedByUser) existing.sharedByUser = true
      else if (visibility === 'host-only') delete existing.sharedByUser
      existing.reviewedAt = at
      persistMemory()
      return existing
    }
    const entry = {
      id: randomUUID(), section, text,
      confidence: clamp(args.confidence ?? 0.6),
      status: 'foreground',
      pinned: Boolean(args.pinned),
      ...(originHost ? { originHost } : {}),
      ...(visibility ? { visibility } : {}),
      ...(sharedByUser ? { sharedByUser: true } : {}),
      ...(effectiveScope ? { scope: effectiveScope } : {}),
      ...(bound && workspaceScope !== undefined ? { workspaceScope } : {}),
      history: [],
      cues: normalizeCues(Array.isArray(args.cues) ? args.cues.map(redactSecrets) : args.cues),
      subject,
      firstSeen: at, reviewedAt: at, lastUsedAt: 0, uses: 0,
    }
    snapshotMemory()
    data.entries.unshift(entry)
    const partition = bound ? data.entries.filter(belongsToBoundScope) : data.entries
    if (partition.length > MEMORY_MAX) {
      const pinnedEntries = partition.filter((item) => item.pinned)
      const rest = partition.filter((item) => !item.pinned).slice(0, Math.max(0, MEMORY_MAX - pinnedEntries.length))
      const otherEntries = bound ? data.entries.filter((item) => !belongsToBoundScope(item)) : []
      data.entries = otherEntries.concat(pinnedEntries, rest)
    }
    persistMemory()
    return entry
  }

  function searchEntries(query, limit, { callerHost, filterHost } = {}) {
    const data = loadMemory()
    const at = now()
    const targetHost = normalizeHostId(filterHost)
    const scored = data.entries
      .filter((entry) => !entry.supersededBy && !(Number.isFinite(entry.validTo) && entry.validTo <= at))
      .filter((entry) => canHostSee(entry, callerHost) && (!targetHost || normalizeHostId(entry.originHost) === targetHost))
      .map((entry) => {
        const raw = rankScore(query, [entry.text, entry.scope?.object, entry.scope?.situation, ...(entry.cues || [])].filter(Boolean).join(' '))
        return { entry, score: entry.status === 'foreground' ? raw * 1.15 : raw }
      })
      .filter(({ score }) => score > 0)
      .sort((left, right) => right.score - left.score)
      .slice(0, limit)
    const owned = scored.filter(({ entry }) => canChangeEntry(entry, callerHost))
    for (const { entry } of owned) {
      entry.uses = (entry.uses || 0) + 1
      entry.lastUsedAt = now()
    }
    if (owned.length > 0) persistMemory()
    return scored.map(({ entry }) => entryForReader(entry))
  }

  function setStatus(id, status, callerHost) {
    const data = loadMemory()
    const entry = data.entries.find((item) => item.id === id && canChangeEntry(item, callerHost))
    if (entry === undefined) return false
    entry.status = status
    entry.reviewedAt = now()
    persistMemory()
    return true
  }

  function restoreSnapshot(name) {
    if (!/^[0-9a-z._-]+\.json$/i.test(name) || name.startsWith('.')) throw new Error('invalid snapshot name')
    const file = path.join(paths.snapshots, name)
    if (!fs.lstatSync(file, { throwIfNoEntry: false })?.isFile()) throw new Error('snapshot not found')
    const parsed = readJson(file, null)
    if (!parsed || !Array.isArray(parsed.entries)) throw new Error('invalid snapshot')
    snapshotMemory()
    memory.version = 5
    memory.entries = loadEntries(parsed.entries)
    persistMemory()
    return { entries: memory.entries.length }
  }

  function retrieve(query, limit = 8, options = {}) {
    return withStoreWrite(() => retrieveAndRecordUse(query, limit, options))
  }

  function retrieveAndRecordUse(query, limit, { contextWindow = 0, host: callerHost, filterHost, rerank = true, expand = rerank } = {}) {
    const text = normalizeText(redactSecrets(query))
    callerHost = boundHost || callerHost
    if (text.length === 0 || (callerHost && !isHostEnabled(callerHost))) return { entries: [], episodes: [] }
    const targetHost = normalizeHostId(filterHost)
    const data = loadMemory()
    const active = loadEpisodes().filter((ep) => canHostSee(ep, callerHost) && (!targetHost || normalizeHostId(ep.host) === targetHost))
    const archived = loadArchivedEpisodes().filter((ep) => canHostSee(ep, callerHost) && (!targetHost || normalizeHostId(ep.host) === targetHost))
    const episodePool = active.concat(archived)
    const epTexts = episodePool.map((episode) => episode.text)
    const bm25 = bm25Scores(text, epTexts)
    const idfCov = idfCoverageScores(text, epTexts)
    const maxBm25 = bm25.reduce((max, score) => Math.max(max, score), 0)
    const queryVec = typeof embed === 'function' ? (() => { const q = embed(text); return Array.isArray(q) ? q : null })() : null
    // Optional local semantic provider (opt-in). Without it, or without a query vector, scoring is unchanged.
    const hybrid = semanticScorer(semantic, text)

    // 1. Score curated entries (including precomputed sleep-time `cues` & scope)
    const candidateEntries = data.entries.filter((entry) =>
      canHostSee(entry, callerHost) && (!targetHost || normalizeHostId(entry.originHost) === targetHost))
    const entryDocs = candidateEntries.map((entry) => [
      entry.text,
      entry.scope?.object,
      entry.scope?.situation,
      entry.subject,
      ...(Array.isArray(entry.cues) ? entry.cues : []),
    ].filter(Boolean).join(' '))
    const entryBm25 = bm25Scores(text, entryDocs)
    const entryIdfCov = idfCoverageScores(text, entryDocs)
    const maxEntryBm25 = entryBm25.reduce((max, score) => Math.max(max, score), 0)
    const isTroubleshooting = PROCEDURAL.test(text)
    const citedBoostById = new Map()
    const scored = []

    for (let i = 0; i < candidateEntries.length; i += 1) {
      const entry = candidateEntries[i]
      const lexical = rankScore(text, entryDocs[i])
      const bm = maxEntryBm25 > 0 ? entryBm25[i] / maxEntryBm25 : 0
      let score = lexical * 0.25 + entryIdfCov[i] * 0.25 + bm * 0.50
      if (hybrid) score += hybrid.bonus(entryDocs[i])
      if (score <= 0) continue
      if (entry.status === 'foreground') score *= 1.12
      if (isTroubleshooting && (entry.section === 'procedures' || entry.section === 'feedback')) score *= 1.25
      scored.push({ kind: 'entry', score, entry })
      if (entry.status === 'foreground' && !entry.supersededBy && Array.isArray(entry.source?.episodes)) {
        for (const epId of entry.source.episodes) {
          citedBoostById.set(String(epId), Math.max(citedBoostById.get(String(epId)) || 0, score * 0.35))
        }
      }
    }

    // 2. Score episodes with IDF-weighted coverage, speaker-attribution alignment, and Q->A turn-pair activation
    const qLower = text.toLowerCase()
    const rawRel = new Array(episodePool.length).fill(0)
    for (let index = 0; index < episodePool.length; index += 1) {
      const epText = episodePool[index].text
      const lexical = rankScore(text, epText)
      const bm = maxBm25 > 0 ? bm25[index] / maxBm25 : 0
      let rel = lexical * 0.18 + idfCov[index] * 0.27 + bm * 0.55
      // Speaker-attribution alignment: if the query names a speaker and this turn is spoken BY them
      // (carrying substantive non-question content), slightly prefer first-person testimony over addressee mentions.
      if (rel > 0) {
        const spkMatch = epText.match(/^(?:\[[^\]]+\]\s*)?(?:[^·\n]{1,56}·\s*)?([A-Za-z][A-Za-z0-9_-]{1,20}):\s*(.*)$/)
        if (spkMatch) {
          const speaker = spkMatch[1].toLowerCase()
          const spoken = spkMatch[2]
          if (qLower.includes(speaker) && spoken.length >= 24 && !/[?？]\s*$/.test(spoken)) {
            rel *= 1.08
          }
        }
      }
      rawRel[index] = rel
    }

    for (let index = 0; index < episodePool.length; index += 1) {
      const episode = episodePool[index]
      let neighborRel = 0
      if (index > 0 && episodePool[index - 1].session === episode.session && rawRel[index - 1] >= 0.42 && /[?？]\s*$/.test(episodePool[index - 1].text)) {
        neighborRel = rawRel[index - 1] * 0.78
      }
      if (index + 1 < episodePool.length && episodePool[index + 1].session === episode.session && rawRel[index + 1] >= 0.62 && /(?:same here|me too|totally agree)/i.test(episodePool[index + 1].text)) {
        neighborRel = Math.max(neighborRel, rawRel[index + 1] * 0.76)
      }
      const relevance = Math.max(rawRel[index], neighborRel)
      const citedBoost = episode.id ? (citedBoostById.get(String(episode.id)) || 0) : 0
      const sem = (queryVec && Array.isArray(episode.v)) ? vecCos(queryVec, episode.v) : 0
      const semanticBonus = hybrid ? hybrid.bonus(episode.text) : 0
      if (relevance <= 0 && citedBoost <= 0 && sem <= 0.35 && semanticBonus <= 0) continue
      const ageDays = Math.max(0, (now() - (episode.t || now())) / 86400000)
      const recency = Math.exp(-ageDays / 30)
      const score = relevance + citedBoost + sem * 0.4 + semanticBonus + recency * 0.08
      scored.push({ kind: 'episode', score, episode, poolIndex: index, archived: index >= active.length })
    }
    // Stage 1b: widen the pool for list questions with episodes that name concrete category members.
    const expansion = expand ? listExpansion(text) : null
    if (expansion && expansion.members.size > 0) {
      const top = scored.reduce((max, hit) => Math.max(max, hit.score), 0) || 1
      const byIndex = new Map(scored.filter((hit) => hit.kind === 'episode').map((hit) => [hit.poolIndex, hit]))
      for (let index = 0; index < episodePool.length; index += 1) {
        const episode = episodePool[index]
        const lower = String(episode.text).toLowerCase()
        if (expansion.names.length > 0 && !expansion.names.some((name) => lower.includes(name))) continue
        const body = new Set(tokensOf(stripTurnHeader(episode.text)))
        let hits = 0
        for (const stem of expansion.members) if (body.has(stem)) hits += 1
        if (hits === 0) continue
        // Weight chosen on the LoCoMo dev split; stronger bonuses lowered evidence recall there.
        const bonus = top * 0.5 * Math.min(1, hits / 2)
        const existing = byIndex.get(index)
        if (existing) existing.score += bonus
        else scored.push({ kind: 'episode', score: bonus, episode, poolIndex: index, archived: index >= active.length })
      }
    }
    const timeOf = (hit) => (hit.kind === 'episode' && hit.episode && typeof hit.episode.t === 'number') ? hit.episode.t : 0
    scored.sort((left, right) => (right.score - left.score) || (timeOf(right) - timeOf(left)))
    const ranked = rerank
      ? rerankCandidates(text, scored, { textOf: (hit) => (hit.kind === 'entry' ? hit.entry.text : hit.episode.text) })
      : scored
    const top = ranked.slice(0, limit)
    const at = now()
    const ownedHits = top.filter((hit) => hit.kind === 'entry' && canChangeEntry(hit.entry, callerHost))
    for (const { entry } of ownedHits) {
      entry.uses = (entry.uses || 0) + 1
      entry.lastUsedAt = at
    }
    if (ownedHits.length > 0) persistMemory()
    const entryHits = top.filter((hit) => hit.kind === 'entry')
    const superseded = new Set()
    const groupsByScopeAndSubject = new Map()
    for (const { entry } of entryHits) {
      const ended = Number.isFinite(entry.validTo) && entry.validTo <= at
      if (ended || entry.supersededBy) {
        superseded.add(entry.id)
        continue
      }
      if (entry.status === 'background') continue

      const scope = normalizeScope(entry.scope)
      const subject = normalizeSubject(entry.subject)?.toLowerCase()
      const key = JSON.stringify([entry.section, scope, subject])
      let groups = groupsByScopeAndSubject.get(key)
      if (groups === undefined) {
        groups = []
        groupsByScopeAndSubject.set(key, groups)
      }

      // For entries without a subject, lexical overlap identifies likely versions of one fact.
      const matching = subject
        ? groups[0]
        : groups.find(([first]) => contentOverlap(first.text, entry.text) >= 0.5)
      if (matching) matching.push(entry)
      else groups.push([entry])
    }
    for (const group of [...groupsByScopeAndSubject.values()].flat()) {
      if (group.length < 2) continue
      group.sort((left, right) => (right.lastConfirmedAt || right.firstSeen || 0) - (left.lastConfirmedAt || left.firstSeen || 0))
      for (let index = 1; index < group.length; index += 1) superseded.add(group[index].id)
    }
    let episodes = top.filter((hit) => hit.kind === 'episode').map((hit) => ({ ...hit.episode, score: hit.score, archived: Boolean(hit.archived), _idx: hit.poolIndex }))
    const adjacent = Math.trunc(Math.min(3, Math.max(0, Number(contextWindow) || 0)))
    if (adjacent > 0 && episodes.length > 0) {
      const seen = new Set()
      const stitched = []
      for (const epHit of episodes) {
        const center = epHit._idx
        const lo = Math.max(0, center - adjacent)
        const hi = Math.min(episodePool.length - 1, center + adjacent)
        for (let k = lo; k <= hi; k += 1) {
          if (seen.has(k)) continue
          const nb = episodePool[k]
          if (nb.session !== epHit.session) continue
          seen.add(k)
          stitched.push({ ...nb, score: k === center ? epHit.score : +(epHit.score * 0.85).toFixed(4), archived: k >= active.length })
        }
      }
      episodes = stitched
    } else {
      episodes = episodes.map(({ _idx, ...rest }) => rest)
    }
    // Surface resolved dates for raw excerpts too, anchored to the excerpt's own conversation date.
    episodes = episodes.map((episode) => {
      const when = resolveRelativeTimes(episode.text, referenceDateOf(episode.text, episode.t))
      return when.length > 0 ? { ...episode, when } : episode
    })
    return {
      entries: entryHits.map((hit) => ({ ...entryForReader(hit.entry), score: hit.score, superseded: superseded.has(hit.entry.id) })),
      episodes,
      timeline: episodes.slice().sort((left, right) => (left.t || 0) - (right.t || 0)),
    }
  }

  async function action(args, callOpts = {}) {
    const readOnly = ['list', 'source', 'state', 'snapshots'].includes(args.action)
    if (readOnly || args.action === 'dream' || args.action === 'wash') return dispatchAction(args, callOpts)
    return withStoreWrite(() => dispatchAction(args, callOpts))
  }

  function dispatchAction(args, callOpts) {
    const callerHost = boundHost || normalizeHostId(callOpts.host)
    if (bound) {
      if (['config', 'pause', 'resume', 'export', 'wash', 'snapshots', 'restore', 'batch'].includes(args.action)) {
        throw new Error(args.action + ' requires local administration')
      }
      if (args.action !== 'state' && !isHostEnabled(boundHost)) throw new Error('Somnia memory is disabled for this host')
    }
    switch (args.action) {
      case 'save': return saveEntry(args, { host: callerHost })
      case 'search': {
        if (typeof args.query !== 'string' || args.query.trim().length === 0) throw new Error('search requires query')
        return searchEntries(args.query, Math.min(Math.max(Number(args.limit) || 5, 1), 50), { callerHost, filterHost: args.host })
      }
      case 'recall': {
        if (typeof args.query !== 'string' || args.query.trim().length === 0) throw new Error('recall requires query')
        const contextWindow = Math.min(Math.max(Number(args.contextWindow) || 0, 0), 3)
        return retrieve(args.query, Math.min(Math.max(Number(args.limit) || 8, 1), 20), { contextWindow, host: callerHost, filterHost: args.host })
      }
      case 'list': {
        const data = loadMemory()
        const targetHost = normalizeHostId(args.host)
        return data.entries
          .filter((entry) => canHostSee(entry, callerHost))
          .filter((entry) => !targetHost || normalizeHostId(entry.originHost) === targetHost)
          .filter((entry) => args.status === undefined || entry.status === args.status)
          .sort((left, right) => (right.reviewedAt || 0) - (left.reviewedAt || 0))
          .slice(0, Math.min(Math.max(Number(args.limit) || 50, 1), 200))
          .map(entryForReader)
      }
      case 'hide':
      case 'show':
        if (typeof args.id !== 'string' || args.id.length === 0) throw new Error(args.action + ' requires id')
        return { changed: setStatus(args.id, args.action === 'hide' ? 'background' : 'foreground', callerHost) }
      case 'pin': {
        if (typeof args.id !== 'string' || args.id.length === 0) throw new Error('pin requires id')
        const data = loadMemory()
        const entry = data.entries.find((item) => item.id === args.id && canChangeEntry(item, callerHost))
        if (entry === undefined) return { changed: false }
        entry.pinned = args.pinned !== false
        entry.reviewedAt = now()
        persistMemory()
        return { changed: true, pinned: entry.pinned }
      }
      case 'forget': {
        if (typeof args.id !== 'string' || args.id.length === 0) throw new Error('forget requires id')
        const data = loadMemory()
        const index = data.entries.findIndex((entry) => entry.id === args.id && canChangeEntry(entry, callerHost))
        if (index < 0) return { removed: false }
        snapshotMemory()
        data.entries.splice(index, 1)
        persistMemory()
        return { removed: true }
      }
      case 'batch': return batchEntries(args)
      case 'dream':
      case 'wash':
        return dream(args.action === 'dream' ? 'manual' : args.action)
      case 'state':
        return {
          ...loadState(),
          ...(bound ? { hosts: { [boundHost]: hostConfig(boundHost) } } : {}),
          dreaming: activeDreams.has(storeKey),
          entries: loadMemory().entries.filter((entry) => canHostSee(entry, callerHost)).length,
          episodes: loadEpisodes().filter((episode) => canHostSee(episode, callerHost)).length,
        }
      case 'config': {
        const stateObj = loadState()
        const targetHost = normalizeHostId(args.host)
        const hasMinutes = args.idleMinutes !== undefined
        if (!hasMinutes && !targetHost) throw new Error('config requires idleMinutes or host')
        if (hasMinutes) {
          const minutes = Number(args.idleMinutes)
          if (!Number.isFinite(minutes) || minutes < 0) throw new Error('idleMinutes must be a non-negative number')
          stateObj.idleMinutes = minutes
        }
        if (targetHost) {
          const prev = hostConfig(targetHost)
          const nextHostCfg = {
            enabled: typeof args.enabled === 'boolean' ? args.enabled : prev.enabled,
            sleepIndicator: typeof args.sleepIndicator === 'boolean' ? args.sleepIndicator : prev.sleepIndicator,
            sharing: SHARING_MODES.includes(args.sharing) ? args.sharing : prev.sharing,
          }
          stateObj.hosts[targetHost] = nextHostCfg
          persistState()
          return {
            idleMinutes: stateObj.idleMinutes,
            host: targetHost,
            hostConfig: nextHostCfg,
            ...(nextHostCfg.enabled === false ? { uninstallCommand: `somnia uninstall ${targetHost}` } : {}),
          }
        }
        persistState()
        return { idleMinutes: stateObj.idleMinutes }
      }
      case 'pause':
      case 'resume':
        return setPaused(args.action === 'pause')
      case 'export':
        return exportAll()
      case 'source': {
        if (typeof args.id !== 'string' || args.id.length === 0) throw new Error('source requires id')
        const found = loadMemory().entries.find((item) => item.id === args.id && canHostSee(item, callerHost))
        if (found === undefined) return { found: false }
        const entry = entryForReader(found)
        return {
          found: true,
          id: entry.id,
          text: entry.text,
          scope: entry.scope || null,
          quote: entry.source && entry.source.quote ? entry.source.quote : null,
          episodes: entry.source && Array.isArray(entry.source.episodes) ? entry.source.episodes : [],
          reviewedAt: entry.reviewedAt || entry.firstSeen || null,
        }
      }
      case 'edit': {
        if (typeof args.id !== 'string' || args.id.length === 0) throw new Error('edit requires id')
        const entry = loadMemory().entries.find((item) => item.id === args.id && canChangeEntry(item, callerHost))
        if (entry === undefined) return { changed: false }
        const localVisibilityChange = !bound && !callerHost && ['shared', 'host-only'].includes(args.visibility)
          && args.text === undefined && args.scope === undefined && args.cues === undefined
        if (entry.pinned && !localVisibilityChange) throw new Error('pinned entries cannot be edited by the tool')
        if (typeof args.text === 'string' && args.text.trim().length >= 2) {
          entry.history.push({ at: now(), op: 'EDIT', text: entry.text, scope: entry.scope })
          entry.text = normalizeText(redactSecrets(args.text)).slice(0, 300)
        }
        if (args.scope !== undefined && args.scope !== null && typeof args.scope === 'object') {
          const proposedScope = sanitizeMemory(args.scope)
          const scope = bound ? boundScope(proposedScope) : normalizeScope(proposedScope)
          if (scope !== undefined) entry.scope = scope
        }
        if (Array.isArray(args.cues)) {
          entry.cues = normalizeCues(args.cues.map((c) => redactSecrets(String(c))))
        }
        if (bound || args.visibility === 'host-only') {
          entry.visibility = 'host-only'
          delete entry.sharedByUser
          if (!entry.originHost && callerHost) entry.originHost = callerHost
        } else if (!callerHost && args.visibility === 'shared') {
          entry.visibility = 'shared'
          entry.sharedByUser = true
        }
        if (!bound && !callerHost && args.host !== undefined) {
          const updatedHost = normalizeHostId(args.host)
          if (updatedHost) entry.originHost = updatedHost
        }
        entry.reviewedAt = now()
        persistMemory()
        return { changed: true, entry }
      }
      case 'snapshots':
        try {
          return fs.readdirSync(paths.snapshots).filter((file) => file.endsWith('.json')).sort().reverse().slice(0, 20)
        } catch (error) {
          return []
        }
      case 'restore':
        if (typeof args.name !== 'string' || args.name.length === 0) throw new Error('restore requires name')
        return restoreSnapshot(args.name)
      default:
        throw new Error(`unknown memory action "${args.action}"`)
    }
  }

  function setIdleMinutes(minutes) {
    const value = Number(minutes)
    if (Number.isFinite(value) && value >= 0) {
      withStoreWrite(() => {
        loadState().idleMinutes = value
        persistState()
      })
    }
  }

  return {
    dir,
    paths,
    capture,
    dream,
    interruptDream,
    injectText,
    retrieve,
    syncRules,
    action,
    setIdleMinutes,
    setState,
    hostConfig,
    isHostEnabled,
    canHostSee,
    state: () => loadState(),
    memory: () => {
      const data = loadMemory()
      return bound ? { entries: data.entries.filter((entry) => canHostSee(entry, boundHost)).map(entryForReader) } : data
    },
    episodes: () => loadEpisodes().filter((episode) => canHostSee(episode, boundHost)),
    sections: SECTIONS,
    kindOfSection: KIND_OF_SECTION,
  }
}
