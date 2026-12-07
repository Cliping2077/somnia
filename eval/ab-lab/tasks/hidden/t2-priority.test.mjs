import test from 'node:test'
import assert from 'node:assert/strict'
const { createTask } = await import(`${process.env.WORK}/src/index.js`)
test('t2: default normal', () => assert.equal(createTask({ title: 'a' }).priority, 'normal'))
test('t2: accepts low/high', () => {
  assert.equal(createTask({ title: 'a', priority: 'high' }).priority, 'high')
  assert.equal(createTask({ title: 'a', priority: 'low' }).priority, 'low')
})
test('t2: rejects other values', () => assert.throws(() => createTask({ title: 'a', priority: 'urgent' })))
