const quiet = process.env.TASKLET_QUIET === '1'

function write(level, message) {
  if (quiet) return
  process.stderr.write(`[tasklet] ${level} ${message}\n`)
}

export const log = {
  info: (message) => write('info', message),
  warn: (message) => write('warn', message),
}
