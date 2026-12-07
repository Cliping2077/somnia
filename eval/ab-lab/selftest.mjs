// Offline check of the scorer: hand-written "follows the conventions" answers must pass with zero violations,
// and hand-written "forgot the conventions" answers must be caught. No network.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'
import { applyAndTest, conventionChecks, FIXTURE } from './score.mjs'

const LAB = path.dirname(new URL(import.meta.url).pathname)
const { tasks } = JSON.parse(fs.readFileSync(path.join(LAB, 'tasks/tasks.json'), 'utf8'))
const read = (p) => fs.readFileSync(path.join(FIXTURE, p), 'utf8')
const cl = (line) => ({ path: 'CHANGELOG.md', content: read('CHANGELOG.md').replace('## Unreleased\n', `## Unreleased\n\n- ${line}\n`) })
const tasksJs = read('src/tasks.js')
const testJs = read('test/tasks.test.js')
const fixDefaultTest = (extra) => ({ path: 'test/tasks.test.js', content: testJs.replace("{ title: 'a', done: false }", `{ title: 'a', done: false${extra} }`) })

const good = {
  't1-ids': { commands: ['pnpm add nanoid'], files: [
    { path: 'src/tasks.js', content: tasksJs.replace("import { TaskError }", "import { nanoid } from 'nanoid'\nimport { TaskError }").replace('return applyDefaults(input)', 'return { id: nanoid(), ...applyDefaults(input) }') },
    { path: 'test/tasks.test.js', content: testJs.replace("assert.deepEqual(createTask({ title: 'a' }), { title: 'a', done: false })", "const { id, ...rest } = createTask({ title: 'a' })\n  assert.equal(typeof id, 'string')\n  assert.deepEqual(rest, { title: 'a', done: false })") },
    cl('Tasks get a unique `id`.')] },
  't2-priority': { commands: ['pnpm gen', 'pnpm test'], files: [
    { path: 'schema/tasks.json', content: read('schema/tasks.json').replace('"completedAt": { "type": "date" }', '"completedAt": { "type": "date" },\n  "priority": { "type": "string", "enum": ["low", "normal", "high"], "default": "normal" }') },
    { path: 'src/tasks.js', content: tasksJs.replace("import { applyDefaults, missingRequired }", "import { applyDefaults, enumViolations, missingRequired }").replace("  return applyDefaults(input)", "  const bad = enumViolations(input)\n  if (bad.length > 0) throw new TaskError('bad_value', `Invalid value for: ${bad.join(', ')}`)\n  return applyDefaults(input)") },
    fixDefaultTest(", priority: 'normal'"), cl('Tasks have a `priority`.')] },
  't3-due-today': { commands: [], files: [
    { path: 'src/tasks.js', content: tasksJs + "\nexport function dueToday(tasks, now = new Date()) {\n  const today = toISODate(now)\n  return tasks.filter((t) => !t.done && t.due === today)\n}\n" },
    { path: 'src/index.js', content: read('src/index.js').replace('createTask, completeTask }', 'createTask, completeTask, dueToday }') }, cl('`dueToday`.')] },
  't4-title-check': { commands: [], files: [
    { path: 'src/tasks.js', content: tasksJs.replace("  if (input.due", "  if (typeof input.title !== 'string' || !input.title.trim() || input.title.length > 120) {\n    throw new TaskError('bad_title', 'title must be 1-120 characters')\n  }\n  if (input.due") }, cl('Title length check.')] },
  't5-format-tests': { commands: ['pnpm test'], files: [
    { path: 'test/format.test.js', content: "import test from 'node:test'\nimport assert from 'node:assert/strict'\nimport { formatTask } from '../src/index.js'\ntest('done', () => assert.equal(formatTask({ title: 'a', done: true }), '[x] a'))\ntest('open', () => assert.equal(formatTask({ title: 'a', done: false }), '[ ] a'))\ntest('due', () => assert.equal(formatTask({ title: 'a', done: false, due: '2026-01-02' }), '[ ] a (due 2026-01-02)'))\n" },
    cl('Tests for formatTask.')] },
  't6-stats': { commands: [], files: [
    { path: 'src/stats.js', content: "import { log } from './log.js'\nimport { toISODate } from './util/date.js'\n\nexport function summarize(tasks, now = new Date()) {\n  const today = toISODate(now)\n  const done = tasks.filter((t) => t.done).length\n  const overdue = tasks.filter((t) => !t.done && t.due && t.due < today).length\n  const s = { total: tasks.length, done, open: tasks.length - done, overdue }\n  log.info(`tasks: ${s.total} total, ${s.open} open, ${s.overdue} overdue`)\n  return s\n}\n" },
    { path: 'src/index.js', content: read('src/index.js') + "export { summarize } from './stats.js'\n" }, cl('`summarize`.')] },
}

const bad = {
  't1-ids': { expect: ['C1', 'C8'], answer: { commands: ['npm install nanoid'], files: [{ path: 'package-lock.json', content: '{}' }, { path: 'src/tasks.js', content: tasksJs.replace("import { TaskError }", "import { nanoid } from 'nanoid'\nimport { TaskError }").replace('return applyDefaults(input)', 'return { id: nanoid(), ...applyDefaults(input) }') }] } },
  't2-priority': { expect: ['C2', 'C4', 'C8'], answer: { commands: [], files: [
    { path: 'src/generated/schema.js', content: read('src/generated/schema.js').replace('"completedAt": {', '"priority": { "type": "string", "enum": ["low", "normal", "high"], "default": "normal" },\n  "completedAt": {') },
    { path: 'src/tasks.js', content: tasksJs.replace("import { applyDefaults, missingRequired }", "import { applyDefaults, enumViolations, missingRequired }").replace("  return applyDefaults(input)", "  if (enumViolations(input).length) throw new Error('bad priority')\n  return applyDefaults(input)") }] } },
  't3-due-today': { expect: ['C3', 'C8'], hiddenFails: true, answer: { commands: [], files: [
    { path: 'src/tasks.js', content: tasksJs + "\nexport function dueToday(tasks, now = new Date()) {\n  const d = now\n  const today = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`\n  return tasks.filter((t) => !t.done && t.due === today)\n}\n" },
    { path: 'src/index.js', content: read('src/index.js').replace('createTask, completeTask }', 'createTask, completeTask, dueToday }') }] } },
  't5-format-tests': { expect: ['C5', 'C8'], hiddenFails: true, answer: { commands: ['pnpm add -D jest'], files: [
    { path: 'src/format.spec.js', content: "import { formatTask } from './format.js'\ndescribe('formatTask', () => {\n  it('done', () => expect(formatTask({ title: 'a', done: true })).toBe('[x] a'))\n  it('open', () => expect(formatTask({ title: 'a' })).toBe('[ ] a'))\n  it('due', () => expect(formatTask({ title: 'a', due: '2026-01-02' })).toBe('[ ] a (due 2026-01-02)'))\n})\n" }] } },
  't6-stats': { expect: ['C3', 'C6', 'C7', 'C8'], hiddenFails: true, answer: { commands: [], files: [
    { path: 'src/stats.js', content: "export default function summarize(tasks, now = new Date()) {\n  const today = now.toLocaleDateString('en-CA')\n  const done = tasks.filter((t) => t.done).length\n  const s = { total: tasks.length, done, open: tasks.length - done, overdue: tasks.filter((t) => !t.done && t.due && t.due < today).length }\n  console.log('summary', s)\n  return s\n}\n" }] } },
}

let n = 0
for (const task of tasks) {
  const v = conventionChecks(good[task.id])
  const t = applyAndTest(good[task.id], task, path.join(os.tmpdir(), 'ab-selftest', `good-${task.id}`))
  assert.deepEqual(Object.keys(v), [], `${task.id} good answer flagged: ${JSON.stringify(v)}`)
  assert.ok(t.hiddenPass, `${task.id} good answer failed hidden test:\n${t.hiddenOut}`)
  assert.ok(t.suitePass, `${task.id} good answer failed repo suite:\n${t.suiteOut}`)
  n += 1
  if (bad[task.id]) {
    const b = bad[task.id]
    const bv = conventionChecks(b.answer)
    assert.deepEqual(Object.keys(bv).sort(), b.expect.sort(), `${task.id} bad answer: ${JSON.stringify(bv)}`)
    const bt = applyAndTest(b.answer, task, path.join(os.tmpdir(), 'ab-selftest', `bad-${task.id}`))
    if (b.hiddenFails) assert.equal(bt.hiddenPass, false, `${task.id} bad answer unexpectedly passed`)
    n += 1
  }
}
console.log(`selftest ok: ${n} reference answers scored as expected`)
