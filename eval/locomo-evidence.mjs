import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { LIST_INTENT, bm25Scores, createSomnia, normalizeText, redactSecrets } from '../packages/core/src/somnia.js'
import { createSemanticProvider, modelDir, modelInstalled } from '../packages/core/src/semantic.js'

const arms = ['recency', 'bm25', 'somnia']

// Fixed LoCoMo splits. Tune only on `dev`; `heldout` is the paid QA trial; `final` is reserved for the full run.
export const SPLITS = {
  dev: ['conv-26', 'conv-43', 'conv-50'],
  heldout: ['conv-41', 'conv-42', 'conv-44'],
  final: ['conv-30', 'conv-47', 'conv-48', 'conv-49'],
}

function conversationTurns(conversation) {
  return Object.keys(conversation)
    .filter((key) => /^session_\d+$/.test(key) && Array.isArray(conversation[key]))
    .sort((left, right) => Number(left.slice(8)) - Number(right.slice(8)))
    .flatMap((session) => conversation[session].flatMap((turn) => {
      if (typeof turn.dia_id !== 'string' || typeof turn.text !== 'string' || !turn.text.trim()) return []
      const date = conversation[`${session}_date_time`] ?? ''
      const text = normalizeText(redactSecrets(`${date} ${turn.speaker ?? ''}: ${turn.text}`))
      return [{ session, evidence: turn.dia_id, text }]
    })).map((turn, index) => ({ ...turn, id: `turn-${index}` }))
}

export function evidenceInContext(candidates, evidence, maxBytes, maxPassages) {
  const expected = new Set(evidence)
  const matched = new Set()
  let bytes = 0
  let passages = 0
  for (const candidate of candidates) {
    if (passages === maxPassages) break
    const size = Buffer.byteLength(candidate.text) + (passages === 0 ? 0 : 1)
    if (bytes + size > maxBytes) continue
    bytes += size
    passages += 1
    if (expected.has(candidate.evidence)) matched.add(candidate.evidence)
  }
  return { matched: [...matched], bytes, passages }
}

const blankTotals = () => Object.fromEntries(arms.map((arm) => [arm, { any: 0, all: 0, recall: 0, bytes: 0 }]))

function record(totals, match, evidenceCount) {
  totals.any += Number(match.matched.length > 0)
  totals.all += Number(match.matched.length === evidenceCount)
  totals.recall += match.matched.length / evidenceCount
  totals.bytes += match.bytes
}

function summarize(totals, count) {
  const n = count || 1
  return Object.fromEntries(arms.map((arm) => {
    const { any, all, recall, bytes } = totals[arm]
    return [arm, { any, all, meanEvidenceRecall: Number((recall / n).toFixed(4)), meanContextBytes: Math.round(bytes / n) }]
  }))
}

export function evaluateEvidence(samples, { maxBytes = 2_000, maxPassages = 10, details = false, semantic } = {}) {
  if (!Number.isSafeInteger(maxBytes) || maxBytes <= 0 || !Number.isSafeInteger(maxPassages) || maxPassages <= 0) {
    throw new Error('Context limits must be positive integers.')
  }
  if (!Array.isArray(samples) || samples.length === 0) throw new Error('Expected a nonempty LoCoMo dataset.')

  const totals = blankTotals()
  const countsByCategory = new Map()
  const excluded = { otherCategory: 0, noEvidence: 0, unavailableEvidence: 0 }
  const pairedAny = { both: 0, somniaOnly: 0, bm25Only: 0, neither: 0 }
  const rows = []
  const listQuestions = { count: 0, totals: blankTotals() }
  let questions = 0
  for (const sample of samples) {
    const turns = conversationTurns(sample.conversation)
    const turnById = new Map(turns.map((turn) => [turn.id, turn]))
    const possible = new Set(turns.map((turn) => turn.evidence))
    const documents = turns.map((turn) => turn.text)
    const recent = turns.slice().reverse()
    const dir = mkdtempSync(join(tmpdir(), 'somnia-locomo-evidence-'))
    try {
      let clock = Date.UTC(2024, 0, 1)
      const somnia = createSomnia({ dir, now: () => clock++, ...(semantic ? { semantic } : {}) })
      for (const turn of turns) {
        if (!somnia.capture(turn.session, turn.text, { id: turn.id })) throw new Error('A LoCoMo turn could not be captured.')
      }

      for (const [index, item] of sample.qa.entries()) {
        if (![1, 2, 3, 4].includes(item.category)) {
          excluded.otherCategory += 1
          continue
        }
        const evidence = Array.isArray(item.evidence) ? [...new Set(item.evidence)] : []
        if (evidence.length === 0) {
          excluded.noEvidence += 1
          continue
        }
        if (evidence.some((ref) => !possible.has(ref))) {
          excluded.unavailableEvidence += 1
          continue
        }

        const query = normalizeText(redactSecrets(item.question))
        const scores = bm25Scores(query, documents)
        const lexical = turns.map((turn, index) => ({ turn, index, score: scores[index] }))
          .filter(({ score }) => score > 0)
          .sort((left, right) => (right.score - left.score) || (right.index - left.index))
          .map(({ turn }) => turn)
        const recalled = somnia.retrieve(query, turns.length).episodes.map(({ id }) => turnById.get(id))
        const rankings = { recency: recent, bm25: lexical, somnia: recalled }
        const matches = Object.fromEntries(arms.map((arm) => [arm,
          evidenceInContext(rankings[arm], evidence, maxBytes, maxPassages),
        ]))

        questions += 1
        if (!countsByCategory.has(item.category)) countsByCategory.set(item.category, { count: 0, totals: blankTotals() })
        const category = countsByCategory.get(item.category)
        category.count += 1
        const isList = LIST_INTENT.test(query)
        if (isList) listQuestions.count += 1
        for (const arm of arms) {
          record(totals[arm], matches[arm], evidence.length)
          record(category.totals[arm], matches[arm], evidence.length)
          if (isList) record(listQuestions.totals[arm], matches[arm], evidence.length)
        }
        const somniaHit = matches.somnia.matched.length > 0
        const bm25Hit = matches.bm25.matched.length > 0
        if (somniaHit && bm25Hit) pairedAny.both += 1
        else if (somniaHit) pairedAny.somniaOnly += 1
        else if (bm25Hit) pairedAny.bm25Only += 1
        else pairedAny.neither += 1
        if (details) rows.push({ conversation: sample.sample_id, question: index + 1, category: item.category, evidence, arms: matches })
      }
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  }
  if (questions === 0) throw new Error('No questions with verifiable evidence were found.')
  const byCategory = Object.fromEntries([...countsByCategory].map(([id, { count, totals }]) => [id, {
    questions: count, results: summarize(totals, count),
  }]))
  return { mode: 'offline-evidence-retrieval', conversations: samples.length, questions, maxBytes, maxPassages,
    excluded, results: summarize(totals, questions), pairedAny, byCategory,
    listQuestions: { questions: listQuestions.count, results: summarize(listQuestions.totals, listQuestions.count) }, ...(details ? { details: rows } : {}) }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const { values } = parseArgs({ options: {
      'max-bytes': { type: 'string', default: '2000' }, 'max-passages': { type: 'string', default: '10' },
      conversations: { type: 'string' }, split: { type: 'string' }, details: { type: 'boolean' },
      // Optional local semantic recall (needs `somnia semantic on` once, or SOMNIA_MODEL_DIR pointing at the model).
      semantic: { type: 'boolean' } } })
    const raw = readFileSync(new URL('./locomo10.json', import.meta.url))
    const wanted = values.split ? SPLITS[values.split] : values.conversations?.split(',').map((id) => id.trim()).filter(Boolean)
    if (values.split && !wanted) throw new Error(`Unknown split. Use one of: ${Object.keys(SPLITS).join(', ')}`)
    const samples = JSON.parse(raw).filter((sample) => !wanted || wanted.includes(sample.sample_id))
    let semantic
    if (values.semantic) {
      if (!modelInstalled(modelDir())) throw new Error('The semantic model is not installed. Run: node bin/somnia.mjs semantic on')
      semantic = createSemanticProvider({ dir: modelDir(), onError: (error) => { throw error } })
    }
    const report = evaluateEvidence(samples, {
      maxBytes: Number(values['max-bytes']), maxPassages: Number(values['max-passages']), details: values.details, semantic })
    console.log(JSON.stringify({ datasetSha256: createHash('sha256').update(raw).digest('hex'),
      ...(wanted ? { selection: wanted } : {}), semanticRecall: Boolean(values.semantic), ...report }, null, 2))
  } catch (error) {
    console.error(error.message)
    process.exitCode = 1
  }
}
