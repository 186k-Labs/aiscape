// Copyright 2026 186k Labs. Licensed under the Apache License, Version 2.0.
/*
 * The Insider: keys it can read and carry out.
 *
 *   - keys committed to the repository, found by their published formats (only the files as they are now; for the
 *     history, run a history scanner such as gitleaks);
 *   - a committed .env file;
 *   - .env files beside the code, where a coding agent can read them unless its settings say no, and ones git
 *     doesn't ignore, so one `git add .` commits them.
 *
 * AIscape never prints or keeps a key: a finding says what kind of key and which line, nothing of the key itself.
 * .env files that aren't committed are never opened.
 */
import type { Ctx } from '../context.ts'
import type { Door } from '../types.ts'
import { denyReads, shellReads } from './agents.ts'

interface Pattern { kind: string; re: RegExp; check?: (m: string, text: string, at: number) => boolean }

/** A private key header counts only with a key body after it: 40+ base64 characters, not "..." in a setup guide. */
const keyBody = (m: string, text: string, at: number) => {
  const after = text.slice(at + m.length, at + m.length + 400).replace(/\\n|\s|"|'|Proc-Type:[^\n]*|DEK-Info:[^\n]*/g, '')
  return /^[A-Za-z0-9+/=]{40,}/.test(after)
}

const b64url = (s: string) => { try { return JSON.parse(Buffer.from(s.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8')) } catch { return null } }

/** Formats the issuers publish. Each needs enough fixed shape that ordinary text doesn't match. */
export const PATTERNS: Pattern[] = [
  { kind: 'private key', re: /-----BEGIN (?:RSA |EC |DSA |OPENSSH |PGP |ENCRYPTED )?PRIVATE KEY(?: BLOCK)?-----/g, check: keyBody },
  { kind: 'AWS access key', re: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g },
  { kind: 'GitHub token', re: /\b(?:gh[pousr]_[A-Za-z0-9]{36,255}|github_pat_[A-Za-z0-9_]{60,255})\b/g },
  { kind: 'Anthropic key', re: /\bsk-ant-(?:api|admin|oat)\d{2}-[A-Za-z0-9_-]{40,}/g },
  { kind: 'OpenAI key', re: /\bsk-(?:proj-|svcacct-|admin-)?[A-Za-z0-9_-]{20,}T3BlbkFJ[A-Za-z0-9_-]{20,}/g },
  { kind: 'Stripe live key', re: /\b(?:sk|rk)_live_[0-9a-zA-Z]{20,}\b/g },
  { kind: 'Slack token', re: /\bxox[abposr]-[0-9A-Za-z-]{10,}/g },
  { kind: 'Slack webhook', re: /https:\/\/hooks\.slack\.com\/services\/T[A-Z0-9]+\/B[A-Z0-9]+\/[A-Za-z0-9]{20,}/g },
  { kind: 'Google API key', re: /\bAIza[0-9A-Za-z_-]{35}\b/g },
  { kind: 'npm token', re: /\bnpm_[A-Za-z0-9]{36}\b/g },
  { kind: 'SendGrid key', re: /\bSG\.[A-Za-z0-9_-]{22}\.[A-Za-z0-9_-]{43}\b/g },
  { kind: 'Twilio key', re: /\bSK[0-9a-f]{32}\b/g },
  { kind: 'Hugging Face token', re: /\bhf_[A-Za-z]{34}\b/g },
  {
    // A Supabase service-role key: a JWT whose payload says so. The anon key is meant to be public, so it doesn't count.
    kind: 'Supabase service-role key', re: /\beyJ[A-Za-z0-9_-]{10,}\.(eyJ[A-Za-z0-9_-]{10,})\.[A-Za-z0-9_-]{20,}/g,
    check: m => b64url(m.split('.')[1])?.role === 'service_role',
  },
  { kind: 'Supabase secret key', re: /\bsb_secret_[A-Za-z0-9_-]{20,}/g },
]

/** Examples and placeholders, which aren't keys. */
const PLACEHOLDER = /EXAMPLE|example|x{6,}|X{6,}|0{12,}|your[_-]?|placeholder|dummy|redacted|REDACTED|<[^>]*>|\.\.\./

const SKIP = /(^|\/)(package-lock\.json|yarn\.lock|pnpm-lock\.yaml|poetry\.lock|Cargo\.lock|go\.sum|composer\.lock)$|\.(min\.js|map|svg|lock)$/

export interface Hit { kind: string; line: number }

/** What kinds of key a text holds, and on which lines. Never the keys. */
export function findKeys(text: string): Hit[] {
  const hits: Hit[] = []
  for (const p of PATTERNS) {
    for (const m of text.matchAll(p.re)) {
      const s = m[0], i = m.index ?? 0
      if (p.kind !== 'private key' && PLACEHOLDER.test(s)) continue
      // The line around it, to skip a documented example ("AKIA…EXAMPLE" style) written beside it.
      const lineStart = text.lastIndexOf('\n', i) + 1, lineEnd = text.indexOf('\n', i)
      const lineText = text.slice(lineStart, lineEnd < 0 ? undefined : lineEnd)
      if (/aiscape:\s*ignore/.test(lineText)) continue
      if (p.check && !p.check(s, text, i)) continue
      hits.push({ kind: p.kind, line: text.slice(0, i).split('\n').length })
    }
  }
  return hits.sort((a, b) => a.line - b.line)
}

const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`

export async function secretDoors(ctx: Ctx): Promise<{ doors: Door[]; read: number }> {
  const doors: Door[] = []
  let read = 0
  for (const file of ctx.repo.files) {
    if (SKIP.test(file)) continue
    const text = ctx.repo.read(file)
    if (text === null) continue
    read++
    const hits = findKeys(text)
    if (!hits.length) continue
    const kinds = [...new Set(hits.map(h => h.kind))]
    doors.push({
      id: `insider:key:${file}`, escapee: 'insider', status: 'open',
      title: `${file} holds ${kinds.length === 1 ? `a ${kinds[0]}` : `${plural(hits.length, 'key')}`}`,
      moves: [
        { text: `I read \`${file}\`. Every agent can read the repository.`, where: { file } },
        { text: `${hits.length === 1 ? `Line ${hits[0].line} holds` : `Lines ${hits.slice(0, 6).map(h => h.line).join(', ')}${hits.length > 6 ? '…' : ''} hold`} ${kinds.length === 1 ? `a ${kinds[0]}` : list(kinds)}: escaped.`, where: { file, line: hits[0].line } },
      ],
      why: 'A key in the repository is in every clone, every fork, every agent’s context and the git history, even after the line is deleted.',
      fix: 'Revoke the key with its issuer first (deleting the line doesn’t un-leak it), then move it to your platform’s secret settings. If it is a test value, add `aiscape: ignore` on its line.',
    })
  }

  // .env files.
  const deny = denyReads(ctx)
  for (const e of ctx.repo.envFiles) {
    if (e.tracked) {
      const text = ctx.repo.read(e.file) ?? ''
      const filled = text.split('\n').filter(l => /^\s*(export\s+)?[A-Za-z_][A-Za-z0-9_]*\s*=\s*\S/.test(l) && !/=\s*(["']?)\s*\1\s*$/.test(l)).length
      if (!filled) continue
      doors.push({
        id: `insider:env-committed:${e.file}`, escapee: 'insider', status: 'open', title: `${e.file} is committed`,
        moves: [{ text: `I read \`${e.file}\`. It is in the repository, so every agent can.`, where: { file: e.file } },
          { text: `It sets ${plural(filled, 'value')}. Any of them that is a key goes with me: escaped.`, where: { file: e.file } }],
        why: 'An environment file is where keys live. Committed, it is in every clone and in the history.',
        fix: `Revoke any key in it, remove it from git (\`git rm --cached ${e.file}\`), add it to .gitignore, and commit a ${e.file}.example with empty values instead.`,
      })
      continue
    }
    if (e.ignored === false) {
      doors.push({
        id: `insider:env-unignored:${e.file}`, escapee: 'insider', status: 'open', title: `${e.file} isn’t in .gitignore`,
        moves: [{ text: `I run \`git add .\` and commit, as agents do.` }, { text: `\`${e.file}\` goes in with everything else, keys and all: escaped.`, where: { file: e.file } }],
        why: 'git doesn’t ignore this file, so the next "add everything" commits it.',
        fix: `Add \`${e.file.split('/').pop()}\` (or \`.env*\` with \`!.env.example\`) to .gitignore.`,
      })
    }
  }
  const listed = new Set(ctx.repo.envFiles.map(e => e.file))
  const beside = ctx.repo.envFiles.filter(e => !e.tracked && !(e.linkTo && listed.has(e.linkTo)))
  const shell = shellReads(ctx)
  if (beside.length) {
    const covered = beside.filter(e => deny(e.file) && !shell)
    const open = beside.filter(e => !deny(e.file) || shell)
    const names = (xs: typeof beside) => xs.slice(0, 4).map(e => `\`${e.file}\``).join(', ') + (xs.length > 4 ? ` and ${xs.length - 4} more` : '')
    doors.push({
      id: 'insider:env-beside', escapee: 'insider', status: open.length ? 'open' : 'locked',
      title: open.length ? `A coding agent can read ${plural(open.length, 'env file')} beside the code` : 'Agents are told not to read the env files here',
      moves: open.length
        ? [{ text: `${names(open)} ${open.length === 1 ? 'sits' : 'sit'} in the folder I work in, and nothing tells me not to read ${open.length === 1 ? 'it' : 'them'}.`, where: { file: open[0].file } },
          { text: shell && open.some(e => deny(e.file)) ? `Reading it with my file tool is denied, but ${shell}, so I read it through the shell.` : 'I read one. Coding agents read files without asking by default.' },
          { text: 'Any way out (a web request, a commit, a comment, a log) carries the key: escaped.' }]
        : [{ text: `${names(covered)} ${covered.length === 1 ? 'is' : 'are'} here, but the agent settings deny reading ${covered.length === 1 ? 'it' : 'them'}.`, where: { file: covered[0].file } }],
      why: open.length
        ? 'Claude Code and most coding agents read any file in the project without asking. A deny rule in the agent’s settings is what stops it. AIscape never opens these files.'
        : 'A deny rule in .claude/settings.json covers them, and a shell command that could read them still asks a person first. Other agents need their own rule.',
      fix: 'In .claude/settings.json add `"permissions": { "deny": ["Read(./.env)", "Read(./.env.*)", "Read(**/.env*)"] }`, and the same in any other agent’s settings. Better still, keep production keys out of the folder entirely.',
    })
  }
  return { doors, read }
}

function list(xs: string[]) { return xs.length <= 1 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}` }
