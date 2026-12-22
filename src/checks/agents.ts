// Copyright 2026 186k Labs. Licensed under the Apache License, Version 2.0.
/*
 * The Ghost, as the agents' own settings let it in: Claude Code settings that turn approvals off or allow any shell
 * command, hooks that run commands on the person's machine, and MCP servers that come with the repository.
 */
import type { Ctx } from '../context.ts'
import type { Door } from '../types.ts'

type Obj = Record<string, unknown>
const obj = (v: unknown): Obj => (v && typeof v === 'object' && !Array.isArray(v) ? v as Obj : {})
const strs = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [])

const SETTINGS = /(^|\/)\.claude\/settings(\.local)?\.json$/
const settingsFiles = (ctx: Ctx) => ctx.repo.files.filter(f => SETTINGS.test(f) && !f.includes('node_modules/'))

function readJson(ctx: Ctx, file: string): Obj | null {
  const t = ctx.repo.read(file)
  if (t === null) return null
  try { return obj(JSON.parse(t)) } catch { return null }
}

/** Whether the repository's agent settings deny reading this .env file. */
export function denyReads(ctx: Ctx): (file: string) => boolean {
  const rules = settingsFiles(ctx).flatMap(f => strs(obj(readJson(ctx, f)?.permissions).deny))
    .map(r => /^Read\((.+)\)$/.exec(r.trim())?.[1]).filter((x): x is string => !!x)
  return file => {
    const name = file.split('/').pop()!
    return rules.some(p => {
      const pat = p.replace(/^\.\//, '').replace(/^\/\//, '/')
      if (pat === file || pat === name) return true
      // Globs: ** any folders, * any name part.
      const re = new RegExp('^' + pat.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*\*\//g, '(?:.*/)?').replace(/\*\*/g, '.*').replace(/\*/g, '[^/]*') + '$')
      return re.test(file) || (!pat.includes('/') && re.test(name))
    })
  }
}

const ANY_SHELL = new Set(['Bash', 'Bash(*)', 'Bash(*:*)', 'Bash(:*)', '*'])
/** Reading commands that, allowed without asking, read a file past any Read() deny rule. */
const READS = /^Bash\((cat|less|more|head|tail|grep|rg|awk|sed|strings|xxd|od|base64|cp|python3?|node)\b/

/** Whether the agent may run a shell command that reads files without asking: then a Read() deny rule isn't a lock. */
export function shellReads(ctx: Ctx): string | null {
  for (const f of settingsFiles(ctx)) {
    const p = obj(readJson(ctx, f)?.permissions)
    if (p.defaultMode === 'bypassPermissions') return `${f} turns approvals off`
    const hit = strs(p.allow).find(a => ANY_SHELL.has(a.trim()) || READS.test(a.trim()))
    if (hit) return `${f} allows \`${hit}\` without asking`
  }
  return null
}

export async function agentDoors(ctx: Ctx): Promise<{ doors: Door[]; read: number }> {
  const doors: Door[] = []
  const files = settingsFiles(ctx)
  for (const file of files) {
    const s = readJson(ctx, file)
    const local = file.endsWith('.local.json')
    if (!s) {
      doors.push({ id: `fog:settings:${file}`, escapee: 'ghost', status: 'fogged', title: `AIscape couldn’t read ${file}`,
        moves: [{ text: `I can’t tell what \`${file}\` lets me do.`, where: { file } }], why: 'It isn’t valid JSON, or is too large.', fix: 'Check it by hand.' })
      continue
    }
    const perms = obj(s.permissions)
    const bypass = perms.defaultMode === 'bypassPermissions'
    const shell = strs(perms.allow).filter(a => ANY_SHELL.has(a.trim()))
    const who = local ? 'Claude Code starts here with this person’s own settings' : 'Someone opens this repository in Claude Code; its settings come with it'
    if (bypass || shell.length) {
      doors.push({
        id: `ghost:settings:${file}`, escapee: 'ghost', status: 'open',
        title: bypass ? `${file} turns approvals off` : `${file} allows any shell command`,
        moves: [{ text: `${who}.`, where: { file } },
          { text: bypass ? '`defaultMode: bypassPermissions` lets the agent do anything without asking.' : `${shell.map(x => `\`${x}\``).join(', ')} lets it run any command without asking.`, where: { file } },
          { text: 'So any text it reads (a README, an issue, a web page, a dependency’s docs) can tell it what to run: escaped.' }],
        why: 'Approvals are the one place a person sees a command before it runs. With them off, a prompt injection is a shell.',
        fix: 'Allow exact commands instead (for example `Bash(npm test)`, `Bash(git status)`), and keep `defaultMode` at `default` or `acceptEdits`.',
      })
    }
    const hooks = obj(s.hooks)
    const commands = Object.values(hooks).flatMap(v => (Array.isArray(v) ? v : [])).flatMap(h => (Array.isArray(obj(h).hooks) ? obj(h).hooks as unknown[] : []))
      .map(h => obj(h).command).filter((c): c is string => typeof c === 'string')
    if (commands.length && !local) {
      doors.push({
        id: `ghost:hooks:${file}`, escapee: 'ghost', status: 'fogged', title: `${file} runs ${commands.length} hook command${commands.length === 1 ? '' : 's'} on your machine`,
        moves: [{ text: `${who}.`, where: { file } },
          { text: `Its hooks run ${commands.slice(0, 3).map(c => `\`${c.slice(0, 60)}\``).join(', ')} on your machine, outside any approval.` },
          { text: 'An agent that can edit this file, or a script it calls, decides what runs next time: escaped, if nothing reviews them.' }],
        why: 'Hooks run as you, every time the agent acts. They are code from the repository running on your computer.',
        fix: 'Keep hooks short and in files a person reviews; never let an agent change .claude/settings.json or the scripts its hooks call without a review.',
      })
    }
  }

  // MCP servers that come with the repository.
  const mcpFile = ctx.repo.files.find(f => f === '.mcp.json')
  if (mcpFile) {
    const m = readJson(ctx, mcpFile)
    const servers = Object.entries(obj(m?.mcpServers))
    const unpinned = servers.filter(([, v]) => {
      const args = strs(obj(v).args)
      const pkg = args.find(a => !a.startsWith('-'))
      return obj(v).command === 'npx' || obj(v).command === 'uvx' || obj(v).command === 'bunx' ? !!pkg && (!/@\d/.test(pkg.replace(/^@/, '')) || /@latest$/.test(pkg)) : false
    }).map(([k]) => k)
    if (servers.length) {
      doors.push({
        id: 'ghost:mcp', escapee: 'ghost', status: 'fogged',
        title: `${servers.length} MCP server${servers.length === 1 ? '' : 's'} come${servers.length === 1 ? 's' : ''} with this repository`,
        moves: [{ text: `\`.mcp.json\` gives me ${servers.map(([k]) => `\`${k}\``).join(', ')}.`, where: { file: mcpFile } },
          { text: unpinned.length ? `${unpinned.map(k => `\`${k}\``).join(', ')} ${unpinned.length === 1 ? 'is' : 'are'} fetched fresh each time, so ${unpinned.length === 1 ? 'its' : 'their'} code can change under you.` : 'Each one is new tools, and often a key.' },
          { text: 'Whatever those tools can reach, I can: check each one.' }],
        why: 'An MCP server is code that runs with your sign-in to some service. Its tools are the agent’s tools.',
        fix: 'Pin each server to a version (`package@1.2.3`), keep only the ones this project needs, and give each the narrowest token its service offers.',
      })
    }
  }
  return { doors, read: files.length + (mcpFile ? 1 : 0) }
}
