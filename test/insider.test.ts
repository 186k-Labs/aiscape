// Copyright 2026 186k Labs. Licensed under the Apache License, Version 2.0.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { findKeys } from '../src/checks/secrets.ts'
import { FAKE, doors, room } from './helpers.ts'

test('each published key format is found, by kind and line', () => {
  const text = ['line one', `aws = "${FAKE.aws}"`, `gh = ${FAKE.github}`, `a = ${FAKE.anthropic}`, `s = ${FAKE.stripe}`, FAKE.pem, `sr = ${FAKE.serviceRole}`].join('\n')
  assert.deepEqual(findKeys(text).map(h => h.kind), ['AWS access key', 'GitHub token', 'Anthropic key', 'Stripe live key', 'private key', 'Supabase service-role key'])
  assert.equal(findKeys(text)[0].line, 2)
})

test('placeholders, documented examples and public keys are not keys', () => {
  const text = [
    'AKIAIOSFODNN7EXAMPLE',
    'ghp_xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx',
    'GITHUB_APP_PRIVATE_KEY="-----BEGIN RSA PRIVATE KEY-----\\n...\\n-----END RSA PRIVATE KEY-----"',
    `NEXT_PUBLIC_SUPABASE_ANON_KEY=${FAKE.anon}`,
    `token = ${FAKE.aws} # aiscape: ignore`,
  ].join('\n')
  assert.deepEqual(findKeys(text), [])
})

test('a committed key is a two-move escape, and the report never holds the key', async () => {
  const dir = room({ 'config.ts': `export const key = '${FAKE.stripe}'\n` })
  const ds = await doors(dir)
  const d = ds.find(x => x.id === 'insider:key:config.ts')!
  assert.equal(d.status, 'open')
  assert.equal(d.moves.length, 2)
  assert.doesNotMatch(JSON.stringify(ds), new RegExp(FAKE.stripe.slice(8)))
})

test('.env files: committed, not ignored, and readable by agents unless settings deny it', async () => {
  const committed = await doors(room({ '.env': 'API_KEY=abc123\nEMPTY=\n' }))
  assert.equal(committed.find(d => d.id === 'insider:env-committed:.env')?.status, 'open')

  const loose = await doors(room({ '.env.local': 'K=v\n' }, { untracked: ['.env.local'] }))
  assert.equal(loose.find(d => d.id === 'insider:env-unignored:.env.local')?.status, 'open')
  assert.equal(loose.find(d => d.id === 'insider:env-beside')?.status, 'open')

  const denied = await doors(room({ '.env.local': 'K=v\n', '.claude/settings.json': JSON.stringify({ permissions: { deny: ['Read(./.env.*)'] } }) }, { untracked: ['.env.local'], gitignore: '.env*\n' }))
  assert.equal(denied.find(d => d.id === 'insider:env-unignored:.env.local'), undefined)
  assert.equal(denied.find(d => d.id === 'insider:env-beside')?.status, 'locked')
})

test('an .env.example is not an env file', async () => {
  const ds = await doors(room({ '.env.example': 'API_KEY=\n' }))
  assert.equal(ds.filter(d => d.escapee === 'insider').length, 0)
})

test('a deny rule locks .env files only while shell reads still ask first', async () => {
  const settings = (allow: string[]) => JSON.stringify({ permissions: { deny: ['Read(**/.env.local)'], allow } })
  const asks = await doors(room({ '.env.local': 'K=v\n', '.claude/settings.json': settings(['Bash(git add:*)']) }, { untracked: ['.env.local'], gitignore: '.env*\n' }))
  assert.equal(asks.find(d => d.id === 'insider:env-beside')?.status, 'locked')
  const cat = await doors(room({ '.env.local': 'K=v\n', '.claude/settings.json': settings(['Bash(cat:*)']) }, { untracked: ['.env.local'], gitignore: '.env*\n' }))
  const d = cat.find(x => x.id === 'insider:env-beside')!
  assert.equal(d.status, 'open')
  assert.match(d.moves[1].text, /through the shell/)
})

test('a linked .env file inside the folder is the same file, not a second copy', async () => {
  const { symlinkSync, mkdirSync } = await import('node:fs')
  const path = await import('node:path')
  const dir = room({ '.env.local': 'K=v\n' }, { untracked: ['.env.local'], gitignore: '.env*\n' })
  mkdirSync(path.join(dir, 'wt'))
  symlinkSync('../.env.local', path.join(dir, 'wt', '.env.local'))
  const d = (await doors(dir)).find(x => x.id === 'insider:env-beside')!
  assert.match(d.title, /1 env file/)
})
