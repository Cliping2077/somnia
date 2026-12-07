import test from 'node:test'
import assert from 'node:assert/strict'
const { createTask } = await import(`${process.env.WORK}/src/index.js`)
test('t4: 120 chars ok', () => assert.equal(createTask({ title: 'x'.repeat(120) }).title.length, 120))
test('t4: 121 chars rejected', () => assert.throws(() => createTask({ title: 'x'.repeat(121) })))
test('t4: empty and blank rejected', () => {
  assert.throws(() => createTask({ title: '' }))
  assert.throws(() => createTask({ title: '   ' }))
})
