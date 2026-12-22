// Copyright 2026 186k Labs. Licensed under the Apache License, Version 2.0.
/*
 * What AIscape knows about the folder it scans. It never runs anything from that folder: git is called with the
 * repository's own settings that can run commands turned off (core.fsmonitor, hooks, pagers), links are never
 * followed, and .env files are listed by name only, never opened.
 */
import { spawnSync } from 'node:child_process'
import { existsSync, lstatSync, readFileSync, readdirSync, realpathSync } from 'node:fs'
import path from 'node:path'

const MAX_BYTES = 1_000_000
const MAX_FILES = 100_000
const SKIP_DIRS = new Set(['.git', 'node_modules', '.next', 'dist', 'build', '.venv', 'venv', '__pycache__', 'vendor', 'target', '.turbo', '.cache'])

/** Settings a repository can set that make git run a command. Turned off on every call. */
const SAFE_GIT = ['-c', 'core.fsmonitor=false', '-c', 'core.hooksPath=/dev/null', '-c', 'core.untrackedCache=false', '-c', 'protocol.allow=never', '--no-pager']

export interface Repo {
  root: string
  isGit: boolean
  /** Files in the repository (git's list, or a walk of the folder when it isn't a git repository). */
  files: string[]
  /** Text of a file, or null for a link, a binary, a file over 1 MB or one that isn't there. */
  read(rel: string): string | null
  exists(rel: string): boolean
  /** .env files in the folder (not .example/.sample/.template): name, whether git tracks it, whether git ignores it. */
  envFiles: { file: string; tracked: boolean; ignored: boolean | null; linkTo?: string | null }[]
  /** The origin remote as owner/name, when it is on GitHub. */
  githubRepo: string | null
}

export function git(root: string, args: string[]): { ok: boolean; out: string } {
  const r = spawnSync('git', [...SAFE_GIT, '-C', root, ...args], {
    encoding: 'utf8', maxBuffer: 64 * 1024 * 1024,
    env: { ...process.env, GIT_PAGER: 'cat', GIT_TERMINAL_PROMPT: '0', GIT_CONFIG_NOSYSTEM: '1', GIT_OPTIONAL_LOCKS: '0' },
  })
  return { ok: r.status === 0, out: r.stdout ?? '' }
}

function walk(root: string, rel = '', out: string[] = [], depth = 0): string[] {
  if (out.length >= MAX_FILES || depth > 12) return out
  let entries: string[]
  try { entries = readdirSync(path.join(root, rel)) } catch { return out }
  for (const name of entries) {
    const r = rel ? `${rel}/${name}` : name
    let st
    try { st = lstatSync(path.join(root, r)) } catch { continue }
    if (st.isSymbolicLink()) continue
    if (st.isDirectory()) { if (!SKIP_DIRS.has(name)) walk(root, r, out, depth + 1) }
    // .env files that git doesn't track are never opened: they are listed apart, by name (envFiles).
    else if (st.isFile() && !isEnvName(name)) out.push(r)
    if (out.length >= MAX_FILES) break
  }
  return out
}

const isEnvName = (name: string) => /^\.env(\..+)?$/.test(name) && !/\.(example|sample|template|dist|defaults?)$/i.test(name)

export function openRepo(dir: string): Repo {
  const root = path.resolve(dir)
  // A folder inside a repository that tracks none of it (a home folder that is a repository, say) is walked instead.
  const inRepo = git(root, ['rev-parse', '--is-inside-work-tree']).out.trim() === 'true'
  const isGit = inRepo && git(root, ['ls-files', '-z']).out.length > 0
  let files: string[]
  if (isGit) {
    // Only this folder's part of the repository, relative to the folder.
    const top = git(root, ['rev-parse', '--show-toplevel']).out.trim()
    const prefix = path.relative(top, root).split(path.sep).join('/')
    files = git(root, ['ls-files', '-z', '--full-name']).out.split('\0').filter(Boolean)
      .map(f => (prefix ? (f.startsWith(prefix + '/') ? f.slice(prefix.length + 1) : null) : f))
      .filter((f): f is string => f !== null).slice(0, MAX_FILES)
    // Workflows, agent settings and deploy specs not committed yet still count: they are what the next push carries.
    const seen = new Set(files)
    // Only the files directly in these folders: .claude/ also holds whole worktrees, which are other checkouts.
    for (const d of ['.github/workflows', '.claude', '.do']) {
      let names: string[] = []
      try { names = readdirSync(path.join(root, d)) } catch { continue }
      for (const name of names) {
        const f = `${d}/${name}`
        try { if (!lstatSync(path.join(root, f)).isFile()) continue } catch { continue }
        if (!seen.has(f)) { files.push(f); seen.add(f) }
      }
    }
    if (!seen.has('.mcp.json') && existsSync(path.join(root, '.mcp.json'))) files.push('.mcp.json')
  } else files = walk(root)
  const tracked = new Set(isGit ? git(root, ['ls-files', '-z']).out.split('\0').filter(Boolean) : [])

  const inside = (rel: string) => {
    const abs = path.resolve(root, rel)
    return abs === root || abs.startsWith(root + path.sep) ? abs : null
  }
  const read = (rel: string): string | null => {
    const abs = inside(rel)
    if (!abs) return null
    try {
      const st = lstatSync(abs)
      if (!st.isFile() || st.size > MAX_BYTES) return null
      const buf = readFileSync(abs)
      if (buf.includes(0)) return null
      return buf.toString('utf8')
    } catch { return null }
  }

  // .env files by name, at most three folders down. Never read.
  const envFiles: Repo['envFiles'] = []
  const findEnv = (rel: string, depth: number) => {
    let entries: string[]
    try { entries = readdirSync(path.join(root, rel)) } catch { return }
    for (const name of entries) {
      const r = rel ? `${rel}/${name}` : name
      let st
      try { st = lstatSync(path.join(root, r)) } catch { continue }
      if (st.isDirectory() && !st.isSymbolicLink() && depth < 3 && !SKIP_DIRS.has(name)) findEnv(r, depth + 1)
      else if ((st.isFile() || st.isSymbolicLink()) && isEnvName(name)) {
        const ignored = inRepo ? spawnSync('git', [...SAFE_GIT, '-C', root, 'check-ignore', '-q', '--', r], { env: { ...process.env, GIT_CONFIG_NOSYSTEM: '1' } }).status : null
        // A link is the file it points to: inside the folder, that file is counted once, under its own name.
        let linkTo: string | null | undefined
        if (st.isSymbolicLink()) {
          try { const t = realpathSync(path.join(root, r)); linkTo = t.startsWith(root + path.sep) ? path.relative(root, t).split(path.sep).join('/') : null } catch { linkTo = null }
        }
        envFiles.push({ file: r, tracked: tracked.has(r), ignored: ignored === 0 ? true : ignored === 1 ? false : null, ...(linkTo !== undefined ? { linkTo } : {}) })
      }
    }
  }
  findEnv('', 0)

  const origin = isGit ? git(root, ['remote', 'get-url', 'origin']).out.trim() : ''
  const m = /github\.com[:/]+([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+?)(\.git)?\/?$/.exec(origin)

  return {
    root, isGit, files, read, envFiles,
    exists: rel => { const abs = inside(rel); return !!abs && existsSync(abs) },
    githubRepo: m ? `${m[1]}/${m[2]}` : null,
  }
}

/** The line (1-based) of the first occurrence of `needle` at or after line `from`, or undefined. */
export function lineOf(text: string, needle: string, from = 1): number | undefined {
  if (!needle) return undefined
  const lines = text.split('\n')
  for (let k = Math.max(0, from - 1); k < lines.length; k++) if (lines[k].includes(needle)) return k + 1
  return undefined
}
