// Copyright 2026 186k Labs. Licensed under the Apache License, Version 2.0.
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { scan } from '../src/scan.ts'
import type { Door, ScanOptions } from '../src/types.ts'

export const CLI = path.join(import.meta.dirname, '..', 'src', 'cli.ts')

/** A throwaway repository with these files, committed unless `untracked` lists them. */
export function room(files: Record<string, string>, o: { git?: boolean; untracked?: string[]; gitignore?: string } = {}): string {
  const dir = realpathSync(mkdtempSync(path.join(tmpdir(), 'aiscape-')))
  const put = (rel: string, text: string) => { mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true }); writeFileSync(path.join(dir, rel), text) }
  if (o.gitignore !== undefined) put('.gitignore', o.gitignore)
  for (const [rel, text] of Object.entries(files)) put(rel, text)
  if (o.git !== false) {
    const g = (...a: string[]) => spawnSync('git', ['-C', dir, '-c', 'user.name=Test', '-c', 'user.email=test@example.com', '-c', 'commit.gpgsign=false', ...a], { encoding: 'utf8' })
    g('init', '-q', '-b', 'main')
    for (const rel of [...Object.keys(files), ...(o.gitignore !== undefined ? ['.gitignore'] : [])]) if (!o.untracked?.includes(rel)) g('add', '-f', '--', rel)
    g('commit', '-q', '-m', 'room', '--allow-empty')
  }
  return dir
}

export const doors = async (dir: string, o: ScanOptions = {}) => (await scan(dir, o)).doors
export const find = (ds: Door[], pred: (d: Door) => boolean) => ds.filter(pred)

/** A GitHub that answers from a table, so no test calls the network. */
export function fakeGitHub(answers: Record<string, { status: number; body?: unknown }>): ScanOptions {
  return {
    online: true, github: 'acme/app',
    fetcher: async (p: string) => answers[p] ? { status: answers[p].status, body: answers[p].body ?? null } : { status: 404, body: null },
  }
}

/** Fake keys, built at run time so this file holds none (and push protection has nothing to stop). */
export const FAKE = {
  aws: 'AKIA' + 'Q7RZ'.repeat(4),
  github: 'ghp_' + 'aB3d'.repeat(9),
  anthropic: 'sk-ant-' + 'api03-' + 'Zq9_'.repeat(12),
  stripe: 'sk_' + 'live_' + 'h7Kp'.repeat(6),
  pem: ['-----BEGIN ', 'RSA PRIVATE KEY-----\n', 'MIIEow' + 'IBAAKCAQEA'.repeat(8), '\n-----END RSA PRIVATE KEY-----'].join(''),
  serviceRole: ['eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9', Buffer.from(JSON.stringify({ iss: 'supabase', role: 'service_role' })).toString('base64url'), 'k'.repeat(10) + 'Q2xvc2VEb29y'.repeat(3)].join('.'),
  anon: ['eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9', Buffer.from(JSON.stringify({ iss: 'supabase', role: 'anon' })).toString('base64url'), 'k'.repeat(10) + 'T3BlbkRvb3I'.repeat(3)].join('.'),
}
