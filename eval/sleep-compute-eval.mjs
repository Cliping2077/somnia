// Deterministic evaluation for Somnia v1.2.0 Sleep-Time Compute, Rehearsal Verification & Surprise Gating.
// Verifies:
// 1. Header-stripped organic selection & stratified window preservation (no early-session truncation)
// 2. Stopword-free morphological + compound + number retrieval & Q->A turn-pair activation
// 3. Sleep-time precomputed `cues` + Google SLEEP Stage-2 quote-to-cue Knowledge Seeding
// 4. Google SLEEP + Zhang (2026) Rehearsal Gate: blocks destructive UPDATE anchor erasure without change cue
// 5. Google Titans + Zhang (2026) Surprise-Gated Idle Consolidation: skips 0-surprise idle chatter (0 LLM tokens)
// 6. Feedback guardrails, >24h `[verified YYYY-MM-DD]` freshness stamp, and idempotent `AGENTS.md` sync
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createSomnia, IDLE_SURPRISE_THRESHOLD, salienceOf, selectConsolidationBatch, surpriseOf } from '../packages/core/src/somnia.js'

const day0 = Date.parse('2026-11-20T12:00:00Z')
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'somnia-sleep-compute-'))

try {
  // 1. Header-stripped salience & stratified window batching
  assert.equal(salienceOf('1:56 pm on 8 May, 2023 · Sam: Cool! Wow!'), 0, 'timestamp header must not inflate pure chatter')

  const selected = selectConsolidationBatch([
    { id: 'D1:3', t: day0, text: '2026-11-20 · Alex: I went to a support group yesterday and adopted a golden retriever named Maple.' },
    { id: 'D1:4', t: day0 + 1000, text: '2026-11-20 · Sam: Suppose we hypothetically moved to Mars.' },
    { id: 'D1:5', t: day0 + 1500, text: '2026-11-20 · Sam: Wow!' },
    { id: 'D2:1', t: day0 + 2000, text: '2026-11-20 · Alex: Stop generating fake 3D spheres on my portfolio website!' },
    { id: 'D2:2', t: day0 + 3000, text: '2026-11-20 · Alex: In Windows PowerShell 5.1, curl -L failed because curl aliases Invoke-WebRequest.' },
    { id: 'D2:3', t: day0 + 4000, text: '2026-11-20 · Alex: Fixed it by calling curl.exe -L explicitly.' },
  ], day0 + 5000, 0)

  assert.ok(selected.some((e) => e.id === 'D1:3'), 'organic factual turn must enter consolidation batch')
  assert.ok(!selected.some((e) => e.id === 'D1:4'), 'hypothetical turn must remain excluded')
  assert.ok(!selected.some((e) => e.id === 'D1:5'), 'header-dated trivial chatter must be excluded')
  assert.ok(selected.some((e) => e.id === 'D2:1'), 'user pushback/correction must enter with highest priority')

  const runtimeVersion = [{ status: 'foreground', text: 'The runtime version is 1.2.3.' }]
  assert.ok(surpriseOf('The runtime version is 1.2.4.', runtimeVersion) >= IDLE_SURPRISE_THRESHOLD,
    'a changed number in an otherwise identical fact must reach consolidation')
  assert.ok(surpriseOf('The runtime version is 1.2.3.', runtimeVersion) < IDLE_SURPRISE_THRESHOLD,
    'an exact restatement should remain ineligible for an idle model call')

  // 2. Stopword-free morphological + compound + number retrieval & Q->A turn-pair activation
  let clock = day0
  let callIndex = 0
  let targetEntryId = null
  const somnia = createSomnia({
    dir,
    now: () => clock,
    generate: async () => {
      callIndex += 1
      if (callIndex === 1) {
        return JSON.stringify({
          ops: [
            {
              op: 'add',
              section: 'identity',
              // Deliberately omit "Maple" in text to test Google SLEEP quote-to-cue seeding!
              text: 'Alex attended a support group on 2026-11-19 and adopted a golden retriever.',
              scope: { object: 'Alex', situation: 'Personal life & pet' },
              cues: ['pet', 'dog', 'animal', 'companion', '2026-11-19'],
              episodes: ['D1:3'],
              quote: 'adopted a golden retriever named Maple',
              confidence: 0.92,
              subject: 'alex_pet',
            },
            {
              op: 'add',
              section: 'feedback',
              text: 'Never use procedural 3D spheres on the portfolio site; use clean editorial typography.',
              scope: { object: 'portfolio website', situation: 'UI design & frontend' },
              cues: ['design', '3D', 'layout', 'aesthetic'],
              episodes: ['D2:1'],
              quote: 'Stop generating fake 3D spheres on my portfolio website',
              confidence: 0.98,
            },
            {
              op: 'add',
              section: 'procedures',
              text: 'Use curl.exe -L instead of curl in Windows PowerShell 5.1 to avoid the Invoke-WebRequest alias error.',
              scope: { object: 'Windows PowerShell', situation: 'CLI downloads' },
              cues: ['download', 'PowerShell', 'redirect', 'Invoke-WebRequest'],
              episodes: ['D2:2', 'D2:3'],
              quote: 'Fixed it by calling curl.exe -L explicitly',
              confidence: 0.95,
              subject: 'ps_curl_fix',
            },
          ],
        })
      }
      // Second model call simulates Zhang (2026) destructive Overfit UPDATE that strips `5.1` and `curl.exe`
      // without any change/retraction cue in the quote!
      return JSON.stringify({
        ops: [
          {
            op: 'update',
            id: targetEntryId,
            text: 'Use the right tool for CLI downloads.',
            scope: { object: 'Windows PowerShell', situation: 'CLI downloads' },
            episodes: ['D3:1'],
            quote: 'Doing another CLI download today',
          },
        ],
      })
    },
  })

  // Capture filler chatter, hyphenated compounds ("de-stress"), numbers ("4 years"), and Q->A pairs
  somnia.capture('s0', '2026-11-19 · Sam: Cool! What did it look like?', { id: 'N1:1' })
  somnia.capture('s0', '2026-11-19 · Alex: Researching adoption agencies for kids.', { id: 'N1:2' })
  somnia.capture('s0', '2026-11-19 · Sam: Which team did John sign with?', { id: 'N1:3' })
  somnia.capture('s0', '2026-11-19 · John: The Minnesota Wolves!', { id: 'N1:4' })
  somnia.capture('s0', '2026-11-19 · Mia: Running helps me de-stress after 4 years of study.', { id: 'N1:5' })
  for (const ep of selected) somnia.capture('s1', ep.text, { id: ep.id })

  const morphHit = somnia.retrieve('What did Alex research for children?', 3)
  assert.equal(morphHit.episodes[0].id, 'N1:2', 'stemmed content + child/kid bridge must beat stopword chatter')

  const compoundHit = somnia.retrieve('What does Mia do to destress after 4 years?', 3)
  assert.equal(compoundHit.episodes[0].id, 'N1:5', 'hyphenated de-stress <-> destress + single-digit 4 must match')

  const pairHit = somnia.retrieve('Which team did John sign with?', 3)
  assert.ok(pairHit.episodes.some((e) => e.id === 'N1:4'), 'Q->A turn-pair activation must retrieve adjacent answer turn')
  const fractional = somnia.retrieve('Which team did John sign with?', 3, { contextWindow: 1.5 })
  assert.deepEqual(fractional, somnia.retrieve('Which team did John sign with?', 3, { contextWindow: 1 }))

  // 3. Run Sleep-Time Consolidation & verify Google SLEEP quote-to-cue seeding ("Maple" harvested from quote)
  clock = day0 + 10_000
  const dream1 = await somnia.dream('manual')
  assert.equal(dream1.engine, 'model')
  assert.ok(dream1.rehearsal.probes >= 3, 'rehearsal must run synthetic probes over consolidated ops')

  const mapleHit = somnia.retrieve('Who is Maple?', 5)
  assert.ok(mapleHit.entries.some((e) => e.subject === 'alex_pet'), 'quote-to-cue seeding must preserve proper noun Maple even when omitted in summary text')

  const procHit = somnia.retrieve('PowerShell download redirect failed', 5)
  assert.equal(procHit.entries[0].section, 'procedures')
  assert.deepEqual(procHit.entries[0].source.episodes, ['D2:2', 'D2:3'])
  targetEntryId = procHit.entries[0].id

  // 4. Verify Zhang (2026) / Google SLEEP Rehearsal Gate reverts destructive over-abstracted UPDATE
  clock = day0 + 20_000
  somnia.capture('s2', '2026-11-20 · Alex: Doing another CLI download today.', { id: 'D3:1' })
  const dream2 = await somnia.dream('manual')
  assert.equal(dream2.rehearsal.reverted, 1, 'destructive UPDATE erasing anchors without change cue must be reverted')
  const preservedProc = somnia.memory().entries.find((e) => e.id === targetEntryId)
  assert.match(preservedProc.text, /curl\.exe -L/, 'reverted entry must keep exact concrete CLI flag')

  // 5. Verify Google Titans / Zhang (2026) Surprise-Gated Idle Consolidation skips trivial chatter AND redundant restatements
  clock = day0 + 30_000
  const callsBeforeIdle = callIndex
  somnia.capture('s3', '2026-11-20 · Sam: Haha nice!', { id: 'D4:1' })
  somnia.capture('s3', '2026-11-20 · Alex: Use curl.exe -L instead of curl in Windows PowerShell 5.1 to avoid Invoke-WebRequest.', { id: 'D4:2' })
  assert.ok(surpriseOf('2026-11-20 · Alex: Use curl.exe -L instead of curl in Windows PowerShell 5.1 to avoid Invoke-WebRequest.', somnia.memory().entries) < 0.45)
  const gatedIdle = await somnia.dream('idle')
  assert.equal(gatedIdle.engine, 'gated', 'low-surprise chatter & redundant facts during idle must be gated without calling LLM')
  assert.equal(callIndex, callsBeforeIdle, 'gated idle consolidation must spend zero LLM calls')

  // 6. Advance clock by 3 days -> verify `[verified YYYY-MM-DD]` freshness stamp & AGENTS.md sync
  clock = day0 + 3 * 86400000
  const injected = somnia.injectText('PowerShell download')
  assert.match(injected, /\[profile\/feedback\].*Never use procedural 3D spheres/)
  assert.match(injected, /\[summary\/procedures\].*curl\.exe -L.*\[verified 2026-11-20\]/)

  const reloaded = createSomnia({ dir, now: () => clock })
  const agentsFile = path.join(dir, 'AGENTS.md')
  fs.writeFileSync(agentsFile, '# Project Rules\n\nKeep commits atomic.\n', 'utf8')
  assert.throws(() => reloaded.syncRules({ file: agentsFile }), /scope/i)
  await assert.rejects(reloaded.action({ action: 'sync-rules', file: agentsFile, query: 'Windows PowerShell' }), /unknown/i)
  const synced1 = reloaded.syncRules({ file: agentsFile, scope: 'Windows PowerShell' })
  assert.equal(synced1.synced, 1)
  reloaded.syncRules({ file: agentsFile, scope: 'Windows PowerShell' })
  const body2 = fs.readFileSync(agentsFile, 'utf8')
  assert.equal(body2.split('<!-- somnia:start -->').length - 1, 1, 'syncRules must be strictly idempotent')
  assert.match(body2, /Keep commits atomic/)
  assert.doesNotMatch(body2, /procedural 3D spheres/)

  console.log('sleep-compute-eval: 6/6 local sleep-consolidation, rehearsal, idle gating and scoped export checks passed')
} finally {
  fs.rmSync(dir, { recursive: true, force: true })
}
