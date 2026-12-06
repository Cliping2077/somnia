#!/usr/bin/env node
/**
 * Universal lifecycle hook script for Codex (`hooks.json`), Claude Code (`settings.json`),
 * and Google Antigravity / Gemini CLI (`hooks.json`).
 *
 * Captures user prompts into Somnia with ecological host tagging, updates `host-activity.json`
 * so native sleep statuslines wake/sleep accurately, and injects scoped memory when supported.
 */
import path from 'node:path'
import { captureChunks, createSomnia, normalizeHostId, normalizeText, redactSecrets, resolveSomniaDir, toWellFormedString } from './core.js'
import { writeHostActivity } from './index.js'
import { semanticFor } from './semantic.js'

const argv = process.argv.slice(2)
const opt = (flag, fallback) => {
  const i = argv.indexOf(flag)
  return i >= 0 && argv[i + 1] ? argv[i + 1] : fallback
}

const host = normalizeHostId(opt('--host', process.env.SOMNIA_HOST || 'mcp')) || 'mcp'
const explicitEvent = opt('--event', '')
const dir = resolveSomniaDir(opt('--dir', undefined))

let raw = ''
process.stdin.setEncoding('utf8')
process.stdin.on('data', (chunk) => { if (raw.length < 512_000) raw += chunk })
process.stdin.on('end', async () => {
  let payload = {}
  try { payload = raw.trim() ? JSON.parse(raw) : {} } catch { payload = {} }

  const reportedCwd = payload.cwd ?? payload.workspace?.current_dir
  const scope = typeof reportedCwd === 'string' && path.isAbsolute(reportedCwd) ? path.resolve(reportedCwd) : undefined
  // Opt-in semantic recall for injected memories. Loads lazily (only when memories are injected) and
  // never writes to stdout; on any failure it falls back to keyword search.
  const semantic = semanticFor(dir, { onError: () => {} })
  const somnia = createSomnia({ dir, access: { host, scope }, ...(semantic ? { semantic } : {}) })
  if (!somnia.isHostEnabled(host)) {
    process.stdout.write('{}\n')
    return
  }

  const eventName = String(explicitEvent || payload.hook_event_name || payload.event || payload.type || '').toLowerCase()
  const sessionId = String(payload.session_id || payload.sessionId || payload.thread_id || host)
  const userPrompt = String(
    payload.prompt ?? payload.user_prompt ?? payload.userMessage ?? payload.message?.content ?? ''
  ).trim()

  const isStartOrPrompt = /prompt|submit|sessionstart|turn\.start/.test(eventName) || userPrompt.length > 0
  const isStop = /stop|sessionend|turn\.end/.test(eventName)

  if (userPrompt.length >= 6 && !/^[/<\[]/.test(userPrompt)) {
    somnia.interruptDream()
    writeHostActivity(dir, host, { running: true, lastActivityAt: Date.now() })
    const clean = toWellFormedString(normalizeText(redactSecrets(userPrompt)))
    for (const chunk of captureChunks(clean)) {
      somnia.capture(sessionId, chunk)
    }
  } else if (isStartOrPrompt) {
    somnia.interruptDream()
    writeHostActivity(dir, host, { running: true, lastActivityAt: Date.now() })
  }

  if (isStop) {
    const now = Date.now()
    writeHostActivity(dir, host, { running: false, idleSince: now, lastActivityAt: now })
    process.stdout.write('{}\n')
    return
  }

  if (/sessionstart|userpromptsubmit/.test(eventName)) {
    const block = somnia.injectText(`${scope || ''} ${userPrompt}`.trim())
    if (block) {
      const hookEventName = eventName === 'sessionstart' ? 'SessionStart' : 'UserPromptSubmit'
      process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName, additionalContext: block } }) + '\n')
      return
    }
  }

  process.stdout.write('{}\n')
})
