import test from 'node:test'
import assert from 'node:assert/strict'
import { createTask, completeTask, TaskError } from '../src/index.js'

test('createTask applies defaults', () => {
  assert.deepEqual(createTask({ title: 'a' }), { title: 'a', done: false })
})

test('createTask requires a title', () => {
  assert.throws(() => createTask({}), TaskError)
})

test('completeTask stamps a UTC date', () => {
  const t = completeTask(createTask({ title: 'a' }), new Date('2026-03-10T06:30:00Z'))
  assert.equal(t.completedAt, '2026-03-10')
  assert.equal(t.done, true)
})
