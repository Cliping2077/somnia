import { TaskError } from './errors.js'
import { applyDefaults, missingRequired } from './generated/schema.js'
import { isISODate, toISODate } from './util/date.js'

export function createTask(input = {}) {
  const missing = missingRequired(input)
  if (missing.length > 0) throw new TaskError('missing_field', `Missing required field: ${missing.join(', ')}`)
  if (input.due !== undefined && !isISODate(input.due)) {
    throw new TaskError('bad_date', 'due must be a YYYY-MM-DD date')
  }
  return applyDefaults(input)
}

export function completeTask(task, now = new Date()) {
  return { ...task, done: true, completedAt: toISODate(now) }
}
