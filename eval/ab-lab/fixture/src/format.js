export function formatTask(task) {
  const box = task.done ? '[x]' : '[ ]'
  const due = task.due ? ` (due ${task.due})` : ''
  return `${box} ${task.title}${due}`
}
