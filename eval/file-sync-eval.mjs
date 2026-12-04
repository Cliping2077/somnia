// Bidirectional file memory: edits AND deletions to user-facing markdown files must win on next load,
// and comma-containing cues (e.g. "May 7, 2023") must survive round-trip serialization intact.
import assert from 'node:assert/strict'
import { mkdtempSync, readdirSync, readFileSync, rmSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createSomnia } from '../packages/core/src/somnia.js'
import { parseEntryFile, renderEntryFile } from '../packages/core/src/file-memory.js'

const dir = mkdtempSync(join(tmpdir(), 'somnia-file-sync-'))
try {
  const dated = { id: 'one-cue', section: 'notes', text: 'A date worth remembering', cues: ['May 7, 2023'] }
  const written = renderEntryFile(dated)
  assert.deepEqual(parseEntryFile('date.md', written).cues, dated.cues, 'a single date cue must not split at its comma')
  const legacy = written.replace(/^cues:.*$/m, 'cues: runtime | May 7, 2023')
  assert.deepEqual(parseEntryFile('date.md', legacy).cues, ['runtime', ...dated.cues])

  const first = createSomnia({ dir })
  await first.action({
    action: 'save',
    text: '交付前必须自验证',
    kind: 'preference',
    cues: ['May 7, 2023', 'regression check'],
    confidence: 0.9,
  })
  const disposable = await first.action({
    action: 'save',
    text: '待删除的旧笔记',
    kind: 'note',
    confidence: 0.6,
  })
  assert.equal(first.memory().entries.length, 2)

  const mirror = join(dir, 'memory')
  const files = readdirSync(mirror).filter((name) => name.endsWith('.md') && name !== 'MEMORY.md')
  assert.equal(files.length, 2, 'two entries should produce two files')

  const prefFile = files.map((n) => join(mirror, n)).find((f) => readFileSync(f, 'utf8').includes('交付前必须自验证'))
  const delFile = files.map((n) => join(mirror, n)).find((f) => readFileSync(f, 'utf8').includes(disposable.id))
  const before = readFileSync(prefFile, 'utf8')
  assert.ok(before.includes('scope:'), 'entry file must carry a scope line')
  assert.ok(before.includes('May 7, 2023'), 'entry file must carry comma-containing cue')

  // 1. Simulate the user editing one markdown file AND deleting the other markdown file on disk.
  writeFileSync(prefFile, before.replace('交付前必须自验证', '交付前必须自验证，并由 review 记录 P0/P1'))
  unlinkSync(delFile)

  const second = createSomnia({ dir })
  const entries = second.memory().entries
  assert.equal(entries.length, 1, 'deleting a mirror .md file on disk must remove it on reload instead of resurrecting it')
  assert.ok(entries[0].text.includes('并由 review 记录 P0/P1'), 'the file edit must be authoritative')
  assert.deepEqual(entries[0].cues, ['May 7, 2023', 'regression check'], 'comma-containing cues must round-trip without splitting')

  console.log('file sync ok: user edit, file deletion, and comma-cue round-trip are authoritative on next load')
} finally {
  rmSync(dir, { recursive: true, force: true })
}
