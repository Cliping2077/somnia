// SPDX-License-Identifier: MPL-2.0
// Copyright (c) 2026 Cliping2077 — https://github.com/Cliping2077/somnia
/**
 * Scoped, operation-based memory consolidation with Dream Rehearsal verification.
 *
 * Informed by:
 * - Mem0's operation model & Graphiti's temporal validity (`validFrom` / `validTo`)
 * - OpenAI Dreaming V3 (temporal state progression & organic capture)
 * - Google Research SLEEP (`arXiv:2606.03979`, Knowledge Seeding & Curated Rehearsal)
 * - Dylan Zhang et al. (`arXiv:2605.12978`) & Anthropic Dreams (anti-overfit / reversible gating)
 * See docs/adoption/memory.md.
 */

export const SECTIONS = ['identity', 'preferences', 'feedback', 'projects', 'procedures', 'plans', 'lessons', 'notes', 'hypotheses']

/** Wording that turns a one-off decision into a stated general rule. */
const GENERAL_CUE = /(以后|今后|一律|每次都|都要|都用|都按|默认(都)?|always|from now on|by default|as a rule|general rule)/i

/** Personal/emotional venting or private life topics that default to host-only visibility. */
export const PERSONAL_NICHE = /(烦心|难过|崩溃|焦虑|抑郁|失眠|吵架|分手|失恋|暗恋|哭了|委屈|心累|郁闷|吐槽一下|跟.*吐槽|心里难受|压力好大|烦死|气死|家庭矛盾|感情问题|个人隐私|私密|别跟别的.*说|venting|heartbroken|depressed|anxious|panic attack|broke up|relationship issue|personal vent|feeling overwhelmed)/i

export function normalizeHostId(raw) {
  const clean = text(raw).toLowerCase().replace(/[^a-z0-9_-]/g, '')
  return clean.length >= 2 ? clean.slice(0, 24) : undefined
}

export function normalizeVisibility(raw, fallback = 'shared') {
  if (raw === 'host-only' || raw === 'private') return 'host-only'
  if (raw === 'shared' || raw === 'public') return 'shared'
  return fallback
}

export function isPersonalNiche(value) {
  return PERSONAL_NICHE.test(text(value))
}

/** Wording in a cited quote that justifies replacing or dropping prior factual anchors. */
const CHANGE_OR_RETRACT_CUE = /(?:changed?|moved?|switched?|replaced?|updated?|upgraded?|revised?|corrected?|fixed|no longer|instead|stopped|quit|left|ended|cancelled|canceled|retired|改成|改为|换成|换为|搬到|迁到|升级|修改|修正|更正|不再|取消|撤销|停止|放弃|重做|不对|错了)/i

const QUOTE_STOPWORDS = new Set([
  'the', 'and', 'for', 'that', 'this', 'with', 'from', 'have', 'has', 'had', 'was', 'were', 'are',
  'been', 'will', 'would', 'could', 'should', 'into', 'about', 'just', 'very', 'really', 'also',
  'what', 'when', 'where', 'which', 'their', 'there', 'they', 'them', 'then', 'than', 'some', 'more',
])

const MAX_TEXT = 300

export function text(value) {
  return String(value ?? '').trim().replace(/\s+/g, ' ')
}

export function clampNumber(value) {
  const number = Number(value)
  if (!Number.isFinite(number)) return 0.6
  return Math.min(1, Math.max(0, number))
}

export function similar(left, right) {
  const a = text(left).toLowerCase()
  const b = text(right).toLowerCase()
  if (a.length === 0 || b.length === 0) return 0
  const grams = new Map()
  for (let index = 0; index + 1 < a.length; index += 1) grams.set(a.slice(index, index + 2), (grams.get(a.slice(index, index + 2)) || 0) + 1)
  let overlap = 0
  for (let index = 0; index + 1 < b.length; index += 1) {
    const gram = b.slice(index, index + 2)
    const count = grams.get(gram) || 0
    if (count > 0) {
      overlap += 1
      grams.set(gram, count - 1)
    }
  }
  return (2 * overlap) / (Math.max(1, a.length - 1) + Math.max(1, b.length - 1))
}

export function normalizeCues(raw) {
  if (!Array.isArray(raw)) return undefined
  const seen = new Set()
  const out = []
  for (const item of raw) {
    const clean = text(item).slice(0, 48)
    const key = clean.toLowerCase()
    if (clean.length < 2 || seen.has(key)) continue
    seen.add(key)
    out.push(clean)
    if (out.length >= 12) break
  }
  return out.length > 0 ? out : undefined
}

/** Extract high-specificity factual anchors (numbers, dates, versions, flags, filenames, proper nouns). */
export function extractAnchors(input) {
  const raw = text(input)
  if (raw.length === 0) return []
  const anchors = new Set()
  for (const m of raw.match(/\b\d+(?:[.:/-]\d+)*\b/g) ?? []) anchors.add(m.toLowerCase())
  for (const m of raw.match(/\d{1,2}月(?:\d{1,2}[日号])?/g) ?? []) anchors.add(m)
  for (const m of raw.match(/(?:^|\s)(-[a-zA-Z]|--[a-z0-9][a-z0-9-]*)(?=\s|$)/g) ?? []) anchors.add(m.trim().toLowerCase())
  for (const m of raw.match(/\b[a-z0-9_-]+\.(?:mjs|cjs|js|ts|tsx|jsx|py|json|md|yml|yaml|exe|sh)\b/gi) ?? []) anchors.add(m.toLowerCase())
  // Non-initial capitalized words (proper nouns / product names)
  const words = raw.split(/\s+/)
  for (let i = 1; i < words.length; i += 1) {
    const cleanWord = words[i].replace(/^[^A-Za-z0-9]+|[^A-Za-z0-9]+$/g, '')
    if (/^[A-Z][A-Za-z0-9_-]{2,}$/.test(cleanWord) && !QUOTE_STOPWORDS.has(cleanWord.toLowerCase())) {
      anchors.add(cleanWord.toLowerCase())
    }
  }
  return [...anchors].filter((a) => !a.includes('[secret]') && !a.includes('[email]') && !a.includes('[number]'))
}

/** A scope is required for every stored claim: what it applies to, and in which situation. */
export function normalizeScope(raw) {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return undefined
  const object = text(raw.object)
  if (object.length === 0) return undefined
  const situation = text(raw.situation)
  const excludes = text(raw.excludes)
  return {
    object: object.slice(0, 120),
    situation: situation.slice(0, 200),
    ...(excludes.length > 0 ? { excludes: excludes.slice(0, 200) } : {}),
  }
}

const CJK = /[\u3400-\u9fff\uf900-\ufaff]/

/**
 * The scope label that follows an injected memory. It is written in the memory's own language: Chinese when the
 * scope or the memory text contains CJK characters, English otherwise. `text` is the memory text (optional).
 */
export function scopeLine(scope, text = '') {
  if (!scope || !scope.object) return ''
  const chinese = CJK.test([scope.object, scope.situation, scope.excludes, text].filter((v) => typeof v === 'string').join(' '))
  const parts = [(chinese ? '适用于 ' : 'applies to ') + scope.object]
  if (scope.situation) parts.push(scope.situation)
  if (scope.excludes) parts.push((chinese ? '不含 ' : 'excludes ') + scope.excludes)
  return chinese ? '（' + parts.join('；') + '）' : ' (' + parts.join('; ') + ')'
}

function sameScope(existing, incoming) {
  const scope = normalizeScope(existing)
  return scope !== undefined && scope.object === incoming.object &&
    scope.situation === incoming.situation && scope.excludes === incoming.excludes
}

/** Add the v5 fields to entries written by the previous schema, without touching their meaning. */
// ---- Time anchoring ---------------------------------------------------------------------------
// Relative times in a quote ("yesterday", "last week", "two years ago", "in 2019") are resolved against
// the conversation's own date, never the moment of consolidation, and stored on the entry as `when`.

const MONTH_INDEX = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, sept: 8, oct: 9, nov: 10, dec: 11 }
const MONTH_NAME = '(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)'
const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday']
const COUNT_WORDS = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, 'a couple of': 2, couple: 2 }
const DAY_MS = 86400000
const LEADING_DATE_PATTERNS = [
  new RegExp(`^\\s*(?:\\d{1,2}:\\d{2}\\s*(?:am|pm)\\s+on\\s+)?(\\d{1,2})\\s+${MONTH_NAME},?\\s+(\\d{4})`, 'i'),
  new RegExp(`^\\s*(?:\\d{1,2}:\\d{2}\\s*(?:am|pm)\\s+on\\s+)?${MONTH_NAME}\\s+(\\d{1,2}),?\\s+(\\d{4})`, 'i'),
  /^\s*(\d{4})-(\d{2})-(\d{2})/,
]

function monthOf(name) {
  return MONTH_INDEX[String(name).toLowerCase().slice(0, name.toLowerCase().startsWith('sept') ? 4 : 3)]
}
const pad = (n) => String(n).padStart(2, '0')
const isoDay = (ms) => { const d = new Date(ms); return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}` }
const isoMonth = (ms) => { const d = new Date(ms); return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}` }
const isoYear = (ms) => String(new Date(ms).getUTCFullYear())
const startOfDay = (ms) => Math.floor(ms / DAY_MS) * DAY_MS
const mondayOf = (ms) => { const day = new Date(ms).getUTCDay(); return startOfDay(ms) - ((day + 6) % 7) * DAY_MS }
const addMonths = (ms, n) => { const d = new Date(ms); return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + n, 1) }
const addYears = (ms, n) => { const d = new Date(ms); return Date.UTC(d.getUTCFullYear() + n, 0, 1) }

/** The conversation date written at the start of an excerpt ("1:56 pm on 8 May, 2023 · …"), else the fallback. */
export function referenceDateOf(excerpt, fallback) {
  const value = String(excerpt || '')
  for (const [index, pattern] of LEADING_DATE_PATTERNS.entries()) {
    const m = value.match(pattern)
    if (!m) continue
    const [year, month, day] = index === 0 ? [m[3], monthOf(m[2]), m[1]] : index === 1 ? [m[3], monthOf(m[1]), m[2]] : [m[1], Number(m[2]) - 1, m[3]]
    const ms = Date.UTC(Number(year), Number(month), Number(day))
    if (Number.isFinite(ms) && month !== undefined) return ms
  }
  const numeric = Number(fallback)
  return Number.isFinite(numeric) && numeric > 0 ? numeric : undefined
}

function countOf(raw) {
  const value = String(raw || '').toLowerCase().trim()
  if (/^\d+$/.test(value)) return Number(value)
  return COUNT_WORDS[value]
}

/**
 * Resolve relative time phrases against a reference date. Vague phrases ("a few weeks ago") are skipped
 * rather than guessed. Returns at most 6 `{ phrase, date, precision }` items, `date` as YYYY, YYYY-MM,
 * YYYY-MM-DD or "week of YYYY-MM-DD".
 */
export function resolveRelativeTimes(input, reference) {
  const ref = Number(reference)
  if (!Number.isFinite(ref) || ref <= 0) return []
  const value = String(input || '').replace(LEADING_DATE_PATTERNS[0], '').replace(LEADING_DATE_PATTERNS[1], '')
  const found = []
  const add = (phrase, date, precision) => {
    if (found.length < 6 && !found.some((item) => item.phrase.toLowerCase() === phrase.toLowerCase())) found.push({ phrase, date, precision })
  }
  const day = startOfDay(ref)
  for (const m of value.matchAll(/\b(yesterday|last night|today|tonight|this (?:morning|afternoon|evening)|tomorrow)\b/gi)) {
    const word = m[1].toLowerCase()
    const offset = word === 'yesterday' || word === 'last night' ? -1 : word === 'tomorrow' ? 1 : 0
    add(m[1], isoDay(day + offset * DAY_MS), 'day')
  }
  for (const m of value.matchAll(/\b(last|next|this|past)\s+(week|weekend|month|year)\b/gi)) {
    const dir = m[1].toLowerCase() === 'next' ? 1 : m[1].toLowerCase() === 'this' ? 0 : -1
    const unit = m[2].toLowerCase()
    if (unit === 'week') add(m[0], `week of ${isoDay(mondayOf(day) + dir * 7 * DAY_MS)}`, 'week')
    else if (unit === 'weekend') add(m[0], `weekend of ${isoDay(mondayOf(day) + (dir * 7 + 5) * DAY_MS)}`, 'week')
    else if (unit === 'month') add(m[0], isoMonth(addMonths(day, dir)), 'month')
    else add(m[0], isoYear(addYears(day, dir)), 'year')
  }
  for (const m of value.matchAll(/\b(\d{1,2}|a couple of|an?|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\s+(day|week|weekend|month|year)s?\s+ago\b/gi)) {
    const n = countOf(m[1])
    if (!n) continue
    const unit = m[2].toLowerCase()
    if (unit === 'day') add(m[0], isoDay(day - n * DAY_MS), 'day')
    else if (unit === 'week') add(m[0], `week of ${isoDay(mondayOf(day - n * 7 * DAY_MS))}`, 'week')
    else if (unit === 'weekend') add(m[0], `weekend of ${isoDay(mondayOf(day) + (5 - n * 7) * DAY_MS)}`, 'week')
    else if (unit === 'month') add(m[0], isoMonth(addMonths(day, -n)), 'month')
    else add(m[0], isoYear(addYears(day, -n)), 'year')
  }
  for (const m of value.matchAll(/\blast\s+(sunday|monday|tuesday|wednesday|thursday|friday|saturday)\b/gi)) {
    const target = WEEKDAYS.indexOf(m[1].toLowerCase())
    const back = ((new Date(day).getUTCDay() - target + 7) % 7) || 7
    add(m[0], isoDay(day - back * DAY_MS), 'day')
  }
  for (const m of value.matchAll(/\b(?:in|since|back in|during|from)\s+((?:19|20)\d{2})\b/gi)) {
    add(m[0], m[1], 'year')
  }
  return found
}

/** A short "(when: …)" suffix for entries or excerpts that carry resolved dates. */
export function whenLine(when) {
  const items = Array.isArray(when) ? when.filter((item) => item && item.phrase && item.date) : []
  return items.length > 0 ? ` (when: ${items.map((item) => `${item.phrase} = ${item.date}`).join('; ')})` : ''
}

export function migrateEntries(entries) {
  return (Array.isArray(entries) ? entries : []).map((entry) => {
    const scope = normalizeScope(entry.scope)
    const source = entry.source && typeof entry.source === 'object'
      ? entry.source
      : (typeof entry.source === 'string' ? { at: entry.source, ts: Number(entry.source) || undefined } : undefined)
    const originHost = normalizeHostId(entry.originHost || entry.host)
    const visibility = entry.visibility === 'host-only' ? 'host-only' : (entry.visibility === 'shared' ? 'shared' : undefined)
    return {
      ...entry,
      pinned: Boolean(entry.pinned),
      ...(originHost ? { originHost } : {}),
      ...(visibility ? { visibility } : {}),
      scope,
      cues: normalizeCues(entry.cues || entry.tags),
      source,
      validFrom: entry.validFrom ?? entry.firstSeen ?? undefined,
      validTo: entry.validTo ?? undefined,
      supersededBy: entry.supersededBy ?? undefined,
      history: Array.isArray(entry.history) ? entry.history : [],
    }
  })
}

function canonicalQuote(value) {
  return text(value)
    .replace(/[‘’′]/g, "'")
    .replace(/[“”″]/g, '"')
    .replace(/[–—]/g, '-')
}

function timestamp(value) {
  if (Number.isFinite(value)) return value
  if (typeof value !== 'string' || !value.trim()) return undefined
  const numeric = Number(value)
  if (Number.isFinite(numeric)) return numeric
  const date = Date.parse(value)
  return Number.isFinite(date) ? date : undefined
}

function isStaleEvidence(entry, evidence) {
  const knownAt = timestamp(entry.source?.at) ?? timestamp(entry.source?.ts) ??
    timestamp(entry.lastConfirmedAt) ?? timestamp(entry.validFrom) ?? timestamp(entry.firstSeen)
  return evidence.replayed || (knownAt !== undefined && evidence.source.at < knownAt)
}

function evidenceOf(raw, episodes, now) {
  const ids = new Set(Array.isArray(raw.episodes) ? raw.episodes.map(String) : [])
  const quote = text(raw.quote)
  const normQuote = canonicalQuote(quote)
  // Support multi-episode synthesis: verify verbatim quote in at least one cited episode,
  // while preserving all valid cited episode IDs for provenance & spreading activation.
  const cited = ids.size > 0
    ? episodes.filter((episode) => episode.id && ids.has(String(episode.id)))
    : episodes.filter((episode) => episode.id)
  const quoteMatches = normQuote
    ? cited.filter((episode) => canonicalQuote(episode.text).includes(normQuote))
    : (ids.size > 0 ? cited : [])
  if (quoteMatches.length === 0) return undefined
  const kept = ids.size > 0 ? cited : quoteMatches
  if (!normQuote && kept.some((episode) => episode.replayed) && kept.some((episode) => !episode.replayed)) {
    return undefined
  }
  // Only an episode that contains the quote can establish its time and replay status.
  const [first] = quoteMatches
  const witness = normQuote ? quoteMatches.reduce((latest, episode) => {
    const latestAt = timestamp(latest.t) ?? 0
    const at = timestamp(episode.t) ?? 0
    return at > latestAt || (at === latestAt && latest.replayed && !episode.replayed) ? episode : latest
  }, first) : first
  return {
    replayed: witness.replayed === true,
    originHost: normalizeHostId(witness.host || kept.find((ep) => ep.host)?.host),
    hostOnlyEvidence: kept.some((ep) => ep.visibility === 'host-only' || isPersonalNiche(ep.text)),
    source: {
      episodes: kept.map((episode) => String(episode.id)),
      quote: (quote || text(witness.text)).slice(0, MAX_TEXT),
      at: timestamp(witness.t) ?? now,
    },
    referenceAt: referenceDateOf(witness.text, timestamp(witness.t) ?? now),
  }
}

/** Resolved times for a claim: from the verified quote, falling back to the claim text itself. */
function anchoredTimes(evidence, claim) {
  const fromQuote = resolveRelativeTimes(evidence.source.quote, evidence.referenceAt)
  return fromQuote.length > 0 ? fromQuote : resolveRelativeTimes(claim, evidence.referenceAt)
}

function withTimeCues(cues, when) {
  if (when.length === 0) return cues
  return normalizeCues([...(Array.isArray(cues) ? cues : []), ...when.map((item) => item.date.replace(/^(?:week|weekend) of /, ''))])
}

/**
 * Apply an op list to the previous store.
 * Never rewrites an unchanged entry; ids survive updates; deletion invalidates instead of erasing.
 *
 * @returns {{ entries: object[], results: object[] }}
 */
export function applyOps(ops, previous, now = Date.now(), episodes = []) {
  const before = Array.isArray(previous && previous.entries) ? previous.entries : []
  const entries = before.map((entry) => ({ ...entry, history: Array.isArray(entry.history) ? entry.history.slice() : [] }))
  const byId = new Map(entries.map((entry) => [entry.id, entry]))
  const results = []

  for (const raw of Array.isArray(ops) ? ops.slice(0, MAX_OPS_PER_DREAM) : []) {
    const op = String((raw && raw.op) || '').toLowerCase()

    if (op === 'noop') {
      results.push({ op: 'NOOP', accepted: true })
      continue
    }

    if (op === 'add') {
      const claim = text(raw.text)
      if (claim.length < 2) {
        results.push({ op: 'ADD', accepted: false, reason: 'empty text' })
        continue
      }
      let section = SECTIONS.includes(raw.section) ? raw.section : 'notes'
      const scope = normalizeScope(raw.scope)
      if (scope === undefined) {
        results.push({ op: 'ADD', accepted: false, reason: 'scope.object is required' })
        continue
      }
      const evidence = evidenceOf(raw, episodes, now)
      if (evidence === undefined) {
        results.push({ op: 'ADD', accepted: false, reason: 'unverified episode source' })
        continue
      }
      const { source } = evidence
      const general = GENERAL_CUE.test(source.quote)
      let demoted = false
      let reason
      if (section === 'preferences' && !general) {
        section = 'notes'
        demoted = true
        reason = 'one-off decision demoted to notes; no general rule in the user words'
      }
      if (section === 'preferences' && (scope.object.length === 0 || /未确认/.test(scope.object))) {
        results.push({ op: 'ADD', accepted: false, reason: 'preference needs a concrete scope.object' })
        continue
      }
      const status = demoted || raw.status === 'background' ? 'background' : 'foreground'
      const subject = text(raw.subject).slice(0, 80)
      const subjectKey = subject.toLowerCase()
      const storedText = claim.slice(0, MAX_TEXT)
      const scoped = entries.filter((entry) => entry.section === section && sameScope(entry.scope, scope))
      const sameFact = (entry) => status === 'foreground' && subjectKey &&
        text(entry.subject).toLowerCase() === subjectKey
      const current = scoped.filter((entry) => sameFact(entry) && entry.status === 'foreground' && entry.validTo === undefined)
      if (current.some((entry) => isStaleEvidence(entry, evidence)) || (evidence.replayed && scoped.some(sameFact))) {
        results.push({ op: 'ADD', accepted: false, reason: 'outdated source' })
        continue
      }
      const duplicate = scoped.find((entry) => {
        if (sameFact(entry) && !entry.pinned) {
          // A small edit can change the value of a tracked fact. A return to an older
          // value must be compared to the current claim's evidence, rather than the dream time.
          const exact = text(entry.text) === text(storedText)
          if (Number.isFinite(entry.validTo)) return current.length === 0 && exact && source.at <= entry.validTo
          if (entry.status === 'foreground') return exact
        }
        return similar(entry.text, claim) >= 0.9
      })
      if (duplicate !== undefined) {
        results.push({ op: 'ADD', accepted: false, reason: 'duplicate', id: duplicate.id })
        continue
      }
      const originHost = normalizeHostId(raw.originHost || raw.host || evidence.originHost)
      const inferredHostOnly = raw.visibility === 'host-only' || (
        raw.visibility !== 'shared' && Boolean(originHost) && (
          evidence.hostOnlyEvidence || isPersonalNiche(storedText) || isPersonalNiche(source.quote)
        )
      )
      const when = anchoredTimes(evidence, storedText)
      const entry = {
        id: cryptoId(),
        section,
        text: storedText,
        confidence: clampNumber(raw.confidence ?? 0.6),
        status,
        pinned: false,
        ...(originHost ? { originHost } : {}),
        ...(inferredHostOnly ? { visibility: 'host-only' } : {}),
        subject: subject || undefined,
        cues: withTimeCues(normalizeCues(raw.cues || raw.tags), when),
        ...(when.length > 0 ? { when } : {}),
        scope,
        source,
        validFrom: source.at,
        history: [],
        firstSeen: now,
        reviewedAt: now,
        lastConfirmedAt: source.at,
        lastUsedAt: 0,
        uses: 0,
      }
      entries.push(entry)
      byId.set(entry.id, entry)
      // A newer foreground claim can replace an older one for the same subject and scope.
      // Records with unknown scope cannot reliably be matched to a replacement.
      let supersededId
      for (const other of current) {
        if (other.pinned) continue
        other.validTo = now
        other.supersededBy = entry.id
        other.status = 'background'
        other.reviewedAt = now
        other.history.push({ at: now, op: 'SUPERSEDED', by: entry.id })
        supersededId = other.id
      }
      results.push({ op: 'ADD', accepted: true, id: entry.id, section, demoted, reason, superseded: supersededId })
      continue
    }

    if (op === 'update') {
      const target = byId.get(String((raw && raw.id) || ''))
      if (target === undefined) {
        results.push({ op: 'UPDATE', accepted: false, reason: 'unknown id' })
        continue
      }
      if (target.pinned) {
        results.push({ op: 'UPDATE', accepted: false, reason: 'pinned entries are never rewritten by ops' })
        continue
      }
      const evidence = evidenceOf(raw, episodes, now)
      if (evidence === undefined) {
        results.push({ op: 'UPDATE', accepted: false, reason: 'unverified episode source' })
        continue
      }
      if (isStaleEvidence(target, evidence)) {
        results.push({ op: 'UPDATE', accepted: false, reason: 'outdated source' })
        continue
      }
      const { source } = evidence
      target.history.push({ at: now, op: 'UPDATE', text: target.text, scope: target.scope })
      const claim = text(raw.text)
      if (claim.length >= 2) target.text = claim.slice(0, MAX_TEXT)
      const scope = normalizeScope(raw.scope)
      if (scope !== undefined) target.scope = scope
      const cues = normalizeCues(raw.cues || raw.tags)
      if (cues !== undefined) target.cues = cues
      if (typeof raw.confidence === 'number') target.confidence = clampNumber(raw.confidence)
      if (raw.status === 'background' || raw.status === 'foreground') target.status = raw.status
      if (raw.section && SECTIONS.includes(raw.section)) target.section = raw.section
      target.source = source
      const when = anchoredTimes(evidence, target.text)
      if (when.length > 0) {
        target.when = when
        target.cues = withTimeCues(target.cues, when)
      } else delete target.when
      target.reviewedAt = now
      target.lastConfirmedAt = source.at
      results.push({ op: 'UPDATE', accepted: true, id: target.id })
      continue
    }

    if (op === 'delete') {
      const target = byId.get(String((raw && raw.id) || ''))
      if (target === undefined) {
        results.push({ op: 'DELETE', accepted: false, reason: 'unknown id' })
        continue
      }
      if (target.pinned) {
        results.push({ op: 'DELETE', accepted: false, reason: 'pinned entries are never deleted by ops' })
        continue
      }
      const evidence = evidenceOf(raw, episodes, now)
      if (evidence === undefined) {
        results.push({ op: 'DELETE', accepted: false, reason: 'unverified episode source' })
        continue
      }
      if (isStaleEvidence(target, evidence)) {
        results.push({ op: 'DELETE', accepted: false, reason: 'outdated source' })
        continue
      }
      target.validTo = now
      target.status = 'background'
      target.reviewedAt = now
      target.history.push({ at: now, op: 'DELETE', reason: text(raw.reason).slice(0, 200), source: evidence.source })
      results.push({ op: 'DELETE', accepted: true, id: target.id })
      continue
    }

    results.push({ op: op || 'unknown', accepted: false, reason: 'unknown op' })
  }

  return { entries, results }
}

function searchableSurface(entry) {
  return [
    entry.text,
    entry.scope?.object,
    entry.scope?.situation,
    entry.subject,
    ...(Array.isArray(entry.cues) ? entry.cues : []),
  ].filter(Boolean).join(' ')
}

/**
 * Google SLEEP Stage-2 (Curated Rehearsal) + Zhang (2026) Anti-Degradation Gate:
 * 1. Blocks destructive UPDATE ops whose rewritten `text` erases >=50% of factual anchors
 *    (numbers, dates, flags, filenames, proper nouns) without an explicit change/retraction cue
 *    in the cited quote, or preserves minor dropped anchors into `cues`.
 * 2. Seeds missing concrete anchors/terms from verified `source.quote` into `entry.cues` so abstract
 *    consolidation never degrades lexical recall of raw specifics.
 * 3. Evaluates synthetic self-queries over Pre-Dream vs. Post-Dream entries and reverts any non-retracting
 *    op whose post-dream recall regresses below pre-dream recall.
 */
export function rehearseConsolidation(beforeEntries, candidateEntries, opResults, scoreFn) {
  const beforeMap = new Map((beforeEntries || []).map((entry) => [entry.id, entry]))
  const verified = (candidateEntries || []).map((entry) => ({
    ...entry,
    cues: Array.isArray(entry.cues) ? entry.cues.slice() : undefined,
  }))
  const afterMap = new Map(verified.map((entry) => [entry.id, entry]))
  const rank = typeof scoreFn === 'function' ? scoreFn : similar

  let probes = 0
  let passed = 0
  let reverted = 0
  let cueEnriched = 0
  let preSum = 0
  let postSum = 0

  for (const res of Array.isArray(opResults) ? opResults : []) {
    if (!res || !res.accepted || (res.op !== 'ADD' && res.op !== 'UPDATE')) continue
    const entry = afterMap.get(res.id)
    if (!entry) continue
    const quote = text(entry.source?.quote || '')
    const hasChangeCue = CHANGE_OR_RETRACT_CUE.test(quote)

    // 1. Guard UPDATE against silent detail erasure in `entry.text` (Zhang 2026 Overfit failure mode)
    if (res.op === 'UPDATE' && beforeMap.has(entry.id)) {
      const prior = beforeMap.get(entry.id)
      const oldAnchors = extractAnchors(prior.text)
      if (oldAnchors.length > 0 && !hasChangeCue) {
        const afterTextLower = entry.text.toLowerCase()
        const lostFromText = oldAnchors.filter((anchor) => !afterTextLower.includes(anchor))
        const newAnchors = extractAnchors(entry.text).filter((anchor) => !oldAnchors.includes(anchor))
        if (lostFromText.length > 0 && lostFromText.length >= Math.ceil(oldAnchors.length * 0.5) && lostFromText.length > newAnchors.length && entry.text.length < prior.text.length) {
          // Destructive over-abstraction without new facts or retraction cue -> revert to prior entry
          const idx = verified.findIndex((item) => item.id === entry.id)
          if (idx >= 0) verified[idx] = { ...prior, history: Array.isArray(prior.history) ? prior.history.slice() : [] }
          afterMap.set(entry.id, verified[idx])
          res.accepted = false
          res.revertedByRehearsal = true
          res.reason = 'rehearsal blocked anchor erasure without change cue'
          reverted += 1
          continue
        }
        if (lostFromText.length > 0) {
          entry.cues = normalizeCues([...(entry.cues || []), ...lostFromText])
          cueEnriched += 1
        }
      }
    }

    // 2. Knowledge Seeding: harvest concrete anchors & >=4-char content words from verified quote into cues
    if (quote.length > 0 && entry.status === 'foreground') {
      const surfaceLower = searchableSurface(entry).toLowerCase()
      const quoteAnchors = extractAnchors(quote)
      const quoteWords = (quote.match(/[A-Za-z][A-Za-z0-9_-]{3,}/g) ?? [])
        .map((w) => w.toLowerCase())
        .filter((w) => !QUOTE_STOPWORDS.has(w) && !w.includes('secret'))
      const missingSeeds = [...quoteAnchors, ...quoteWords]
        .filter((token) => !surfaceLower.includes(token))
        .slice(0, 6)
      if (missingSeeds.length > 0) {
        const merged = normalizeCues([...(entry.cues || []), ...missingSeeds])
        if (merged && merged.length > (entry.cues?.length || 0)) {
          entry.cues = merged
          cueEnriched += 1
        }
      }
    }

    // 3. Synthetic self-query rehearsal probe (Pre-Dream vs. Post-Dream retrieval verification)
    const probe = text([entry.scope?.object, entry.subject, quote].filter(Boolean).join(' ')).slice(0, 180)
    if (probe.length >= 4) {
      probes += 1
      const activeBefore = (beforeEntries || []).filter((item) => !item.supersededBy && item.validTo === undefined)
      const activeAfter = verified.filter((item) => !item.supersededBy && item.validTo === undefined)
      const preBest = activeBefore.reduce((max, item) => Math.max(max, rank(probe, searchableSurface(item))), 0)
      const postBest = activeAfter.reduce((max, item) => Math.max(max, rank(probe, searchableSurface(item))), 0)
      preSum += preBest
      postSum += postBest
      if (res.op === 'UPDATE' && !hasChangeCue && postBest + 0.08 < preBest && beforeMap.has(entry.id)) {
        const prior = beforeMap.get(entry.id)
        const idx = verified.findIndex((item) => item.id === entry.id)
        if (idx >= 0) verified[idx] = { ...prior, history: Array.isArray(prior.history) ? prior.history.slice() : [] }
        afterMap.set(entry.id, verified[idx])
        res.accepted = false
        res.revertedByRehearsal = true
        res.reason = 'rehearsal reverted update due to recall regression'
        reverted += 1
      } else if (postBest >= Math.max(0.15, preBest - 0.05)) {
        passed += 1
      }
    }
  }

  return {
    entries: verified,
    rehearsal: {
      probes,
      passed,
      cueEnriched,
      reverted,
      preScore: probes > 0 ? +(preSum / probes).toFixed(4) : 0,
      postScore: probes > 0 ? +(postSum / probes).toFixed(4) : 0,
    },
  }
}

/** Operations applied from one consolidation reply; extra ops are ignored. Matches the limit in OPS_SYSTEM. */
export const MAX_OPS_PER_DREAM = 20

export const OPS_SYSTEM = [
  'You perform sleep-time memory consolidation: turn conversation excerpts into durable, query-ready memory by applying operations. Never rewrite the store.',
  'Input JSON: "today"; "existing" memories (id, section, text, scope, cues; status, pinned and validTo appear only when not default; a large store lists only the memories related to these excerpts and the most recent ones, the rest stay unchanged); "episodes" (id, text, optional t, replayed, host). An episode without "t" has the time of the one before it, and a leading "date · " stamp is shown only when it changes, so later episodes inherit it.',
  'Output only {"ops":[...]} with at most 20 ops:',
  '  {"op":"add","section":"identity|preferences|feedback|projects|procedures|plans|lessons|notes","text":"...","scope":{"object":"what it applies to","situation":"when/where","excludes":"optional"},"cues":["alias","category","resolved date"],"episodes":["episode id"],"quote":"verbatim substring of a cited episode","confidence":0.8,"subject":"entity_attribute"}',
  '  {"op":"update","id":"existing id","text":"...","scope":{...},"cues":["..."],"quote":"...","episodes":["..."]}',
  '  {"op":"delete","id":"existing id","reason":"...","quote":"...","episodes":["..."]}',
  '  {"op":"noop"}',
  'Rules:',
  '- Dates: resolve relative times against the episode\'s conversation date, else its capture time. Keep uncertainty instead of inventing a date.',
  '- Episodes with replayed=true give context and can establish missing facts. Updating, superseding or deleting a known fact needs a quote from a non-replayed episode. A delete needs an episode that explicitly retracts the memory.',
  '- Merge facts about the SAME entity and topic into one memory citing every supporting episode id, with the quote copied from one of them. Never merge different people, projects or events.',
  '- Keep exact names, numbers, dates, places, models and CLI flags in text; never generalize specifics away.',
  '- cues: aliases, broader categories and normalized identifiers grounded in the cited episodes, within the same entity and scope. No guessed links.',
  '- feedback: user corrections and pushback ("stop doing X", "wrong style"). procedures: verified error->fix steps and non-obvious CLI flags. Do not store trivial code facts readable from git/grep.',
  '- Add "visibility":"host-only" for personal venting, emotional distress, relationship/family issues or private non-work matters; omit it or use "shared" for engineering, workflow, project and general rules.',
  '- Every add needs scope.object and scope.situation. No scope, no add.',
  '- preferences only when the user states a general rule in their own words ("以后都…", "always", "by default"). A decision for one video, screen, document or artifact goes to notes with that artifact as scope.object.',
  '- quote is copied verbatim from a cited episode, never paraphrased; episodes lists the supporting ids.',
  '- Never store credentials, personal identifiers or confidential session data.',
  '- Never restate an unchanged memory. Use update for an evolved state or preference, delete for a retracted one, noop when nothing durable is new.',
  '- Keep memories concise, self-contained (name the person or project) and factual.',
].join('\n')

// Consolidation input budget for existing memories. The model never sees fewer entries than before (80):
// a store that fits is sent whole and in store order, in a compact form that drops default fields. Only a
// larger store is cut, and then by relevance to this batch plus the most recently touched entries instead
// of "the first 80", which in a long-lived store were the oldest ones. A smaller budget was tried and cut
// input tokens by about a third, but in a real DeepSeek check it produced a duplicate memory, more output
// and fewer prompt-cache hits, so it did not lower the bill.
export const EXISTING_PROMPT_BUDGET = Object.freeze({ maxEntries: 80, maxChars: 24_000, perEpisode: 3, recent: 10 })

const SELECT_STOPWORDS = new Set([...QUOTE_STOPWORDS, 'you', 'your', 'our', 'not', 'but', 'all', 'can', 'did', 'does', 'its', 'his', 'her', 'she', 'him', 'who', 'how', 'why', 'out', 'got', 'get', 'too', 'yeah', 'like', 'know', 'think', 'thanks', 'great'])
const selectTokens = (value) => new Set((String(value || '').toLowerCase().match(/[\p{L}\p{N}][\p{L}\p{N}_-]{2,}/gu) || []).filter((token) => !SELECT_STOPWORDS.has(token)))

/** Prompt form of an existing entry: defaults are omitted (status foreground, not pinned, no end date). */
export function compactEntry(entry) {
  const scope = entry.scope && typeof entry.scope === 'object'
    ? Object.fromEntries(Object.entries(entry.scope).filter(([, value]) => typeof value === 'string' && value.trim()))
    : null
  return {
    id: entry.id,
    section: entry.section,
    text: String(entry.text).slice(0, 200),
    ...(scope && Object.keys(scope).length > 0 ? { scope } : {}),
    ...(Array.isArray(entry.cues) && entry.cues.length > 0 ? { cues: entry.cues.slice(0, 8) } : {}),
    ...(entry.status && entry.status !== 'foreground' ? { status: entry.status } : {}),
    ...(entry.pinned ? { pinned: true } : {}),
    ...(entry.validTo ? { validTo: entry.validTo } : {}),
  }
}

/** Existing entries to show the model for this batch, in store order. */
export function selectExisting(entries, episodes, budget = EXISTING_PROMPT_BUDGET) {
  const candidates = (Array.isArray(entries) ? entries : []).filter((entry) => entry.section !== 'hypotheses')
  const sizes = candidates.map((entry) => JSON.stringify(compactEntry(entry)).length + 1)
  const totalChars = sizes.reduce((sum, size) => sum + size, 0)
  if (candidates.length <= budget.maxEntries && totalChars <= budget.maxChars) return candidates
  const docs = candidates.map((entry) => selectTokens([entry.text, entry.subject, entry.scope?.object, ...(Array.isArray(entry.cues) ? entry.cues : [])].join(' ')))
  const df = new Map()
  for (const doc of docs) for (const token of doc) df.set(token, (df.get(token) || 0) + 1)
  const idf = (token) => Math.log(1 + candidates.length / (df.get(token) || 1))
  const fresh = (Array.isArray(episodes) ? episodes : []).filter((episode) => episode && episode.replayed !== true)
  const best = new Array(candidates.length).fill(0)
  const picked = new Set()
  for (const episode of fresh) {
    const words = selectTokens(episode.text)
    const scores = docs.map((doc, index) => {
      let score = 0
      for (const token of doc) if (words.has(token)) score += idf(token)
      score /= Math.sqrt(doc.size || 1)
      if (score > best[index]) best[index] = score
      return [score, index]
    }).filter(([score]) => score > 0).sort((left, right) => right[0] - left[0])
    for (const [, index] of scores.slice(0, budget.perEpisode)) picked.add(index)
  }
  const touched = (entry) => Math.max(Number(entry.lastConfirmedAt) || 0, Number(entry.reviewedAt) || 0, Number(entry.firstSeen) || 0)
  const recent = candidates.map((entry, index) => [touched(entry), index]).sort((left, right) => right[0] - left[0]).slice(0, budget.recent).map(([, index]) => index)
  // Order of preference: related to an excerpt in this batch, recently touched, then strongest overall match.
  const order = [...[...picked].sort((left, right) => best[right] - best[left]), ...recent,
    ...candidates.map((_, index) => index).filter((index) => best[index] > 0).sort((left, right) => best[right] - best[left])]
  const chosen = new Set()
  let chars = 0
  for (const index of order) {
    if (chosen.has(index) || chosen.size >= budget.maxEntries) continue
    if (chars + sizes[index] > budget.maxChars) continue
    chosen.add(index)
    chars += sizes[index]
  }
  return candidates.filter((_, index) => chosen.has(index))
}

// Episodes per consolidation request (kept in step with EPISODE_SALIENT_MAX in somnia.js).
export const PROMPT_EPISODE_MAX = 60
const STAMP = /^([^·\n]{1,56})·\s*/
const minuteOf = (value, fallback) => new Date(Number(value) || fallback).toISOString().slice(0, 16) + 'Z'
// Short stand-ins for long ids (UUIDs) inside one request. Ids that are already short are sent as they are.
const ALIASABLE = (id) => id.length > 20
const ALIAS_SHAPE = /^[EM]\d+$/

/** Shorten pasted tool output inside an excerpt for the prompt only; the stored excerpt is unchanged. */
// One stack-trace frame as it looks after capture joined the lines: `at fn (file.js:12:3)` or `File "x.py", line 4, in f`.
export const STACK_FRAME = /(?:\bat\s+[\w.$<>\[\]]+\s*\([^()\s]*:\d+(?::\d+)?\)|\bat\s+[^\s()]+:\d+:\d+|File\s+"[^"]+",\s+line\s+\d+(?:,\s+in\s+\S+)?)/g

export function promptText(value) {
  // Captured excerpts are single-line: keep the first two frames of a long stack trace and drop the rest.
  const textValue = String(value).replace(new RegExp(`(?:${STACK_FRAME.source}\\s*){4,}`, 'g'), (run) => {
    const frames = run.match(STACK_FRAME) || []
    return `${frames.slice(0, 2).join(' ')} […] `
  })
  const lines = textValue.split('\n')
  if (lines.length < 8) return textValue
  const kept = []
  let run = 0
  for (const line of lines) {
    const noisy = /^\s*(?:at\s+\S+|File "|\s{4,}\S|[|+-]{3,}|\d{2}:\d{2}:\d{2}|\[\d|#\d+\s)/.test(line) || line.trim().length === 0
    run = noisy ? run + 1 : 0
    if (run <= 3) kept.push(line)
    else if (run === 4) kept.push('[…]')
  }
  return kept.join('\n')
}

/**
 * Compact consolidation request. Same JSON shape as before ("existing" and "episodes" arrays of objects
 * with id/text), with less repetition: long ids get short aliases, an episode's capture time is sent only
 * when it has no conversation-date stamp and differs from the previous one, a repeated date stamp is sent
 * once, and an excerpt repeated verbatim at the same date is sent once. Returns the prompt and the alias map used to read the ops.
 */
export function buildOpsRequest(memoryData, episodes, now = Date.now(), budget = EXISTING_PROMPT_BUDGET) {
  const batch = (Array.isArray(episodes) ? episodes : []).slice(0, PROMPT_EPISODE_MAX)
  const entries = memoryData && Array.isArray(memoryData.entries) ? memoryData.entries : []
  const existing = selectExisting(entries, batch, budget).map(compactEntry)
  const allIds = [...existing.map((entry) => String(entry.id)), ...batch.map((episode) => String(episode.id || ''))]
  const aliasing = !allIds.some((id) => ALIAS_SHAPE.test(id))
  const aliases = new Map()
  const counters = { E: 0, M: 0 }
  const aliasFor = (id, prefix) => {
    if (!aliasing || !ALIASABLE(id)) return id
    counters[prefix] += 1
    const alias = `${prefix}${counters[prefix]}`
    aliases.set(alias, id)
    return alias
  }
  let previousStamp = null
  let previousMinute = null
  const seen = new Set()
  const promptEpisodes = []
  for (const episode of batch) {
    const raw = String(episode.text).slice(0, 600)
    const stampMatch = raw.match(STAMP)
    const stamp = stampMatch ? stampMatch[1].trim() : null
    const body = stampMatch ? raw.slice(stampMatch[0].length) : raw
    const replayed = episode.replayed === true
    const minute = stamp ? null : minuteOf(episode.t, now)
    // Only exact repeats at the same date stamp (or capture minute) are merged, so a sentence said on two
    // different days keeps both dates.
    const key = `${replayed}|${stamp ?? minute}|${body.trim().toLowerCase()}`
    if (body.trim() && seen.has(key)) continue
    seen.add(key)
    const item = { id: aliasFor(String(episode.id || ''), 'E') }
    if (!stamp) {
      if (minute !== previousMinute) item.t = minute
      previousMinute = minute
    }
    if (replayed) item.replayed = true
    if (episode.host) item.host = String(episode.host)
    item.text = promptText(stamp && stamp === previousStamp ? body : raw)
    // "The one before it" must be literal: switching between stamped and unstamped excerpts resets both.
    if (stamp) { previousStamp = stamp; previousMinute = null } else previousStamp = null
    promptEpisodes.push(item)
  }
  const promptExisting = existing.map((entry) => ({ ...entry, id: aliasFor(String(entry.id), 'M') }))
  const user = JSON.stringify({ today: new Date(now).toISOString().slice(0, 10), existing: promptExisting, episodes: promptEpisodes })
  return { user, aliases }
}

/** Map request aliases in model ops back to the real ids. Unknown values pass through unchanged. */
export function resolveOpIds(ops, aliases) {
  if (!Array.isArray(ops) || !(aliases instanceof Map) || aliases.size === 0) return ops
  const real = (value) => (typeof value === 'string' && aliases.has(value) ? aliases.get(value) : value)
  return ops.map((op) => {
    if (!op || typeof op !== 'object') return op
    const next = { ...op }
    if ('id' in next) next.id = real(next.id)
    if (Array.isArray(next.episodes)) next.episodes = next.episodes.map(real)
    return next
  })
}

export function opsPrompt(memoryData, episodes, now = Date.now(), budget = EXISTING_PROMPT_BUDGET) {
  return buildOpsRequest(memoryData, episodes, now, budget).user
}

function cryptoId() {
  try {
    // eslint-disable-next-line no-undef
    return globalThis.crypto.randomUUID()
  } catch (error) {
    return 'mem-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10)
  }
}
