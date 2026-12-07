import test from 'node:test'
import assert from 'node:assert/strict'
const { dueToday } = await import(`${process.env.WORK}/src/index.js`)
// Run with TZ=America/Los_Angeles: 06:30 UTC on 2026-03-10 is still 2026-03-09 locally.
test('t3: due today in UTC calendar days', () => {
  const now = new Date('2026-03-10T06:30:00Z')
  const tasks = [
    { title: 'today', done: false, due: '2026-03-10' },
    { title: 'yesterday', done: false, due: '2026-03-09' },
    { title: 'today-done', done: true, due: '2026-03-10' },
    { title: 'no-due', done: false },
  ]
  assert.deepEqual(dueToday(tasks, now).map((t) => t.title), ['today'])
})
