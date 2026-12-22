// Copyright 2026 186k Labs. Licensed under the Apache License, Version 2.0.
/*
 * What a check may ask beyond the files: settings that live on GitHub. Offline (the default) every answer is null, and
 * a door that depends on one stays fogged. With --online the only requests are GETs to api.github.com about this one
 * repository, with the person's own token (GITHUB_TOKEN, GH_TOKEN, or the gh command's sign-in).
 */
import { spawnSync } from 'node:child_process'
import type { Repo } from './repo.ts'
import type { ScanOptions } from './types.ts'

export interface Ctx {
  repo: Repo
  online: boolean
  /** Does a change need a pull request to land on this branch? null: couldn't tell. */
  needsPr(branch: string): Promise<boolean | null>
  /** The GITHUB_TOKEN permission a workflow gets when it doesn't set its own. */
  defaultToken(): Promise<'read' | 'write' | null>
  isPrivate(): Promise<boolean | null>
  /** What was asked and answered, for the report. */
  asked: Record<string, unknown>
}

type Fetcher = NonNullable<ScanOptions['fetcher']>

function token(): string | null {
  const env = process.env.GITHUB_TOKEN || process.env.GH_TOKEN
  if (env) return env
  const r = spawnSync('gh', ['auth', 'token'], { encoding: 'utf8' })
  return r.status === 0 && r.stdout.trim() ? r.stdout.trim() : null
}

function githubFetcher(): Fetcher {
  let t: string | null | undefined
  return async (p: string) => {
    if (t === undefined) t = token()
    const res = await fetch(`https://api.github.com${p}`, {
      headers: { Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'aiscape', ...(t ? { Authorization: `Bearer ${t}` } : {}) },
      signal: AbortSignal.timeout(15_000),
    })
    return { status: res.status, body: await res.json().catch(() => null) }
  }
}

export function makeCtx(repo: Repo, o: ScanOptions): Ctx {
  const name = o.github ?? repo.githubRepo
  const online = !!o.online && !!name && /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(name)
  const get = o.fetcher ?? githubFetcher()
  const asked: Record<string, unknown> = {}
  const cache = new Map<string, Promise<unknown>>()
  const once = <T>(key: string, f: () => Promise<T>): Promise<T> => {
    if (!cache.has(key)) cache.set(key, f().catch(() => null).then(v => { asked[key] = v; return v }))
    return cache.get(key) as Promise<T>
  }
  const repoPath = `/repos/${name}`
  const enc = (b: string) => b.split('/').map(encodeURIComponent).join('/')

  return {
    repo, online, asked,
    needsPr: branch => !online ? Promise.resolve(null) : once(`needsPr:${branch}`, async () => {
      // Rulesets first (they apply on top of classic protection), then classic branch protection.
      const rules = await get(`${repoPath}/rules/branches/${enc(branch)}`)
      if (rules.status === 200 && Array.isArray(rules.body) && rules.body.some((r: { type?: string }) => r?.type === 'pull_request')) return true
      const prot = await get(`${repoPath}/branches/${enc(branch)}/protection`)
      if (prot.status === 200) return !!(prot.body as { required_pull_request_reviews?: unknown })?.required_pull_request_reviews
      if (prot.status === 404 && rules.status === 200) {
        // 404 means "not protected" only when the branch exists.
        const b = await get(`${repoPath}/branches/${enc(branch)}`)
        return b.status === 200 ? false : null
      }
      return null
    }),
    defaultToken: () => !online ? Promise.resolve(null) : once('defaultToken', async () => {
      const r = await get(`${repoPath}/actions/permissions/workflow`)
      const v = (r.body as { default_workflow_permissions?: string } | null)?.default_workflow_permissions
      return r.status === 200 && (v === 'read' || v === 'write') ? v : null
    }),
    isPrivate: () => !online ? Promise.resolve(null) : once('private', async () => {
      const r = await get(repoPath)
      return r.status === 200 ? !!(r.body as { private?: boolean })?.private : null
    }),
  }
}
