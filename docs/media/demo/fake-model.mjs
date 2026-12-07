// Local stand-in for a model provider (OpenAI-compatible /chat/completions), used only to record the README demo
// without a paid call. It reads Somnia's real consolidation request and answers with one memory for the excerpt
// that mentions pnpm. Somnia's own code still checks the quote, picks the scope and writes the memory.
import http from 'node:http'
import fs from 'node:fs'

const portFile = process.argv[2]
const server = http.createServer((req, res) => {
  let body = ''
  req.on('data', (c) => { body += c })
  req.on('end', () => {
    const request = JSON.parse(body)
    const user = JSON.parse(request.messages.find((m) => m.role === 'user').content)
    const target = (user.episodes || []).find((e) => /pnpm/i.test(e.text))
    const ops = target
      ? [{
        op: 'add', section: 'preferences', kind: 'preference',
        text: 'This project uses pnpm. Never run npm or npx.',
        scope: { object: 'package manager', situation: 'installing or running scripts' },
        cues: ['pnpm', 'npm', 'install', 'package manager'],
        quote: target.text, episodes: [target.id], confidence: 0.95,
      }]
      : [{ op: 'noop' }]
    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ ops }) }, finish_reason: 'stop' }], usage: { prompt_tokens: 0, completion_tokens: 0 } }))
  })
})
server.listen(0, '127.0.0.1', () => { fs.writeFileSync(portFile, String(server.address().port)) })
