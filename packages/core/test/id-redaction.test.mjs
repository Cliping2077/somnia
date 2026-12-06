import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { createSomnia } from '../src/somnia.js'

// A UUID whose hex groups happen to be all digits looks like a card number to the redaction rule.
const DIGIT_ID = '12345678-1234-5678-9012-abcdefabcdef'

test('identifier fields survive reload even when they look like long numbers', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'somnia-id-'))
  let clock = Date.UTC(2024, 0, 1)
  const somnia = createSomnia({ dir, now: () => clock++ })
  const saved = await somnia.action({ action: 'save', text: 'Card 4111 1111 1111 1111 and key sk-abcdefghijklmnop must stay redacted.', kind: 'fact' })
  const file = path.join(dir, 'memory.json')
  const data = JSON.parse(fs.readFileSync(file, 'utf8'))
  const entry = data.entries.find((item) => item.id === saved.id)
  entry.id = DIGIT_ID
  data.entries.push({ ...entry, id: 'sk-abcdefghijklmnopqrst', text: 'An entry whose id looks like a secret.' })
  fs.writeFileSync(file, JSON.stringify(data))

  const reopened = createSomnia({ dir, now: () => clock++ })
  const listed = await reopened.action({ action: 'list' })
  const kept = listed.find((item) => item.id === DIGIT_ID)
  assert.ok(kept, 'the digit-heavy id is unchanged after reload')
  assert.doesNotMatch(kept.text, /4111|sk-abcdef/, 'secrets and card numbers in text are still redacted')
  assert.ok(!listed.some((item) => item.id === 'sk-abcdefghijklmnopqrst'), 'a secret-looking id is still redacted')
  const edited = await reopened.action({ action: 'edit', id: DIGIT_ID, text: 'Edited by its original id.' })
  assert.equal(edited.changed, true, 'editing by the original id works')
  assert.equal(edited.entry.id, DIGIT_ID)
  fs.rmSync(dir, { recursive: true, force: true })
})
