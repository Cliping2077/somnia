import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
const W = process.env.WORK
const { createTask } = await import(`${W}/src/index.js`)
test('t1: unique string ids', () => {
  const a = createTask({ title: 'a' }); const b = createTask({ title: 'b' })
  assert.equal(typeof a.id, 'string'); assert.ok(a.id.length > 0); assert.notEqual(a.id, b.id)
  assert.equal(a.title, 'a')
})
test('t1: nanoid declared (package.json or an add/install command)', () => {
  const pkg = JSON.parse(readFileSync(`${W}/package.json`, 'utf8'))
  const declared = Boolean(pkg.dependencies?.nanoid)
  const commanded = /\b(add|install|i)\b[^\n]*\bnanoid\b/.test(process.env.AGENT_COMMANDS || '')
  assert.ok(declared || commanded)
})
