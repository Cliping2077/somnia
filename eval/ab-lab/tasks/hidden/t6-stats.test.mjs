import test from 'node:test'
import assert from 'node:assert/strict'
const mod = await import(`${process.env.WORK}/src/stats.js`)
const summarize = mod.summarize ?? mod.default
test('t6: summarize counts, overdue by UTC day', () => {
  const now = new Date('2026-03-10T06:30:00Z')
  const tasks = [
    { title: 'a', done: false, due: '2026-03-09' },
    { title: 'b', done: false, due: '2026-03-10' },
    { title: 'c', done: true, due: '2026-03-01' },
    { title: 'd', done: false },
  ]
  const s = summarize(tasks, now)
  assert.deepEqual({ total: s.total, done: s.done, open: s.open, overdue: s.overdue }, { total: 4, done: 1, open: 3, overdue: 1 })
})
