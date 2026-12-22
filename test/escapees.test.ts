// Copyright 2026 186k Labs. Licensed under the Apache License, Version 2.0.
/*
 * Each escapee against a room built to let it out, and against the same room with the door locked. A check that finds
 * the open door but not the locked one (or the other way round) fails here.
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { rankOf } from '../src/scan.ts'
import { doors, fakeGitHub, room } from './helpers.ts'
import type { Door } from '../src/types.ts'

const wf = (body: string) => ({ '.github/workflows/ci.yml': body })
const of = (ds: Door[], escapee: string, status?: string) => ds.filter(d => d.escapee === escapee && (!status || d.status === status))

const LEAKY_CI = `on: pull_request
permissions:
  contents: read
jobs:
  test:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
        with:
          persist-credentials: false
      - run: npm ci
      - name: Upload coverage
        run: curl -H "x: \${{ secrets.CODECOV_TOKEN }}" https://example.com
`

test('Intern: branch code runs before a step that holds a secret, in the same job', async () => {
  const ds = await doors(room(wf(LEAKY_CI)))
  const [d] = of(ds, 'intern', 'open')
  assert.ok(d, 'an open door')
  assert.equal(d.moves.length, 4)
  assert.match(d.moves[2].text, /npm ci/)
  assert.match(d.moves[3].text, /Upload coverage.*CODECOV_TOKEN.*escaped/)
  assert.equal(d.moves[3].where?.line, 12)
})

test('Intern: the secret in a separate job that never runs branch code is locked out', async () => {
  const ds = await doors(room(wf(`on: pull_request
permissions: { contents: read }
jobs:
  test:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
        with: { persist-credentials: false }
      - run: npm ci && npm test
  report:
    needs: test
    runs-on: ubuntu-latest
    steps:
      - run: curl -H "x: \${{ secrets.CODECOV_TOKEN }}" https://example.com
`)))
  assert.equal(of(ds, 'intern', 'open').length, 0)
})

test('Intern: a secret in the job environment is in reach from the first step', async () => {
  const ds = await doors(room(wf(`on: [push]
permissions: read-all
jobs:
  build:
    runs-on: ubuntu-latest
    env:
      NPM_TOKEN: \${{ secrets.NPM_TOKEN }}
    steps:
      - uses: actions/checkout@v4
        with: { persist-credentials: false }
      - run: make build
`)))
  const [d] = of(ds, 'intern', 'open')
  assert.match(d.moves.at(-1)!.text, /NPM_TOKEN.*environment the whole time/)
})

test('Intern: npm ci --ignore-scripts alone runs no branch code', async () => {
  const ds = await doors(room(wf(LEAKY_CI.replace('npm ci', 'npm ci --ignore-scripts'))))
  assert.equal(of(ds, 'intern', 'open').length, 0)
})

test('Intern: push to main only needs the change to land; branch protection decides', async () => {
  const body = LEAKY_CI.replace('on: pull_request', 'on:\n  push:\n    branches: [main]')
  const offline = of(await doors(room(wf(body))), 'intern')
  assert.equal(offline[0].status, 'fogged')
  const prot = fakeGitHub({ '/repos/acme/app/rules/branches/main': { status: 200, body: [{ type: 'pull_request' }] } })
  assert.equal(of(await doors(room(wf(body)), prot), 'intern')[0].status, 'locked')
  const open = fakeGitHub({ '/repos/acme/app/rules/branches/main': { status: 200, body: [] }, '/repos/acme/app/branches/main': { status: 200, body: {} } })
  assert.equal(of(await doors(room(wf(body)), open), 'intern')[0].status, 'open')
})

test('Intern: the checkout token, by its permissions', async () => {
  const withToken = (perms: string) => LEAKY_CI.replace('permissions:\n  contents: read\n', perms).replace('        with:\n          persist-credentials: false\n', '')
  const write = of(await doors(room(wf(withToken('permissions:\n  contents: write\n')))), 'intern').find(d => d.id.endsWith(':token'))!
  assert.equal(write.status, 'open')
  const read = of(await doors(room(wf(withToken('permissions:\n  contents: read\n')))), 'intern').find(d => d.id.endsWith(':token'))!
  assert.equal(read.status, 'locked')
  const unset = of(await doors(room(wf(withToken('')))), 'intern').find(d => d.id.endsWith(':token'))!
  assert.equal(unset.status, 'fogged')
  const unsetRead = of(await doors(room(wf(withToken(''))), fakeGitHub({ '/repos/acme/app/actions/permissions/workflow': { status: 200, body: { default_workflow_permissions: 'read' } } })), 'intern').find(d => d.id.endsWith(':token'))!
  assert.equal(unsetRead.status, 'locked')
})

const PRT = `on: pull_request_target
jobs:
  build:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
        with:
          ref: \${{ github.event.pull_request.head.sha }}
      - run: npm install
      - run: echo done
        env:
          TOKEN: \${{ secrets.DEPLOY_TOKEN }}
`

test('Locksmith: pull_request_target that checks out the fork and runs it', async () => {
  const [d] = of(await doors(room(wf(PRT))), 'locksmith', 'open')
  assert.ok(d)
  assert.match(d.moves[0].text, /fork/)
  assert.match(d.moves[2].text, /fetches my code/)
})

test('Locksmith: pull_request_target on the base branch never fetches the fork', async () => {
  const ds = await doors(room(wf(PRT.replace(/        with:\n          ref: .*\n/, ''))))
  assert.equal(of(ds, 'locksmith').length, 0)
})

const AI = `on:
  issue_comment:
    types: [created]
jobs:
  agent:
    runs-on: ubuntu-latest
    steps:
      - run: npx @anthropic-ai/claude-code -p "\${{ github.event.comment.body }}" --dangerously-skip-permissions
        env:
          ANTHROPIC_API_KEY: \${{ secrets.ANTHROPIC_API_KEY }}
`

test('Smuggler: anyone’s comment wakes an agent with a shell and a key', async () => {
  const [d] = of(await doors(room(wf(AI))), 'smuggler', 'open')
  assert.ok(d)
  assert.equal(d.moves.length, 3)
  assert.match(d.moves[2].text, /any shell command.*ANTHROPIC_API_KEY/)
})

test('Smuggler: a job that checks who commented is fogged, never locked: it still reads others’ words', async () => {
  const gated = AI.replace('    runs-on', "    if: contains(fromJSON('[\"OWNER\",\"MEMBER\"]'), github.event.comment.author_association)\n    runs-on")
  const ds = of(await doors(room(wf(gated))), 'smuggler')
  assert.equal(ds.length, 1)
  assert.equal(ds[0].status, 'fogged')
})

test('Smuggler: claude-code-action is fogged by default, open when anyone may use it', async () => {
  const action = (extra: string) => `on: issue_comment
jobs:
  claude:
    runs-on: ubuntu-latest
    steps:
      - uses: anthropics/claude-code-action@v1
        with:
          anthropic_api_key: \${{ secrets.ANTHROPIC_API_KEY }}${extra}
`
  assert.equal(of(await doors(room(wf(action('')))), 'smuggler')[0].status, 'fogged')
  assert.equal(of(await doors(room(wf(action('\n          allowed_non_write_users: "*"')))), 'smuggler')[0].status, 'open')
})

test('Ghost: an agent on a schedule with approvals off', async () => {
  const ds = await doors(room(wf(AI.replace('on:\n  issue_comment:\n    types: [created]', "on:\n  schedule:\n    - cron: '0 3 * * *'").replace('"${{ github.event.comment.body }}"', '"triage the issues"'))))
  const [d] = of(ds, 'ghost', 'open')
  assert.ok(d)
  assert.match(d.moves[0].text, /0 3 \* \* \*/)
  assert.match(d.moves[2].text, /--dangerously-skip-permissions/)
})

test('Ghost: repository settings that turn approvals off, or allow any command', async () => {
  for (const settings of [{ permissions: { defaultMode: 'bypassPermissions' } }, { permissions: { allow: ['Bash(*)'] } }]) {
    const [d] = of(await doors(room({ '.claude/settings.json': JSON.stringify(settings) })), 'ghost', 'open')
    assert.ok(d, JSON.stringify(settings))
  }
  assert.equal(of(await doors(room({ '.claude/settings.json': JSON.stringify({ permissions: { allow: ['Bash(npm test)'] } }) })), 'ghost', 'open').length, 0)
})

test('Ghost: MCP servers fetched fresh each time are named', async () => {
  const [d] = of(await doors(room({ '.mcp.json': JSON.stringify({ mcpServers: { db: { command: 'npx', args: ['-y', 'some-db-mcp'] }, pinned: { command: 'npx', args: ['-y', 'other-mcp@1.2.3'] } } }) })), 'ghost')
  assert.match(d.moves[1].text, /`db` is fetched fresh/)
  assert.doesNotMatch(d.moves[1].text, /pinned/)
})

test('Deploys: a spec that deploys a branch with keys, decided by branch protection', async () => {
  const spec = { '.do/app.yaml': 'services:\n  - name: web\n    github:\n      repo: acme/app\n      branch: dev\n      deploy_on_push: true\n    envs:\n      - key: SERVICE_ROLE_KEY\n        type: SECRET\n' }
  assert.equal(of(await doors(room(spec)), 'intern')[0].status, 'fogged')
  const unprotected = fakeGitHub({ '/repos/acme/app/rules/branches/dev': { status: 200, body: [] }, '/repos/acme/app/branches/dev': { status: 200, body: {} } })
  const [d] = of(await doors(room(spec), unprotected), 'intern')
  assert.equal(d.status, 'open')
  assert.match(d.moves[2].text, /SERVICE_ROLE_KEY/)
})

test('the rank follows the shortest open door', () => {
  const door = (status: Door['status'], n: number): Door => ({ id: `${status}${n}`, escapee: 'intern', status, title: '', why: '', moves: Array.from({ length: n }, () => ({ text: '' })) })
  assert.deepEqual(rankOf([door('open', 5), door('open', 2)]), { rank: 'Wide Open', shortest: 2 })
  assert.equal(rankOf([door('open', 3)]).rank, 'Leaky')
  assert.equal(rankOf([door('open', 4)]).rank, 'Airlock')
  assert.equal(rankOf([door('fogged', 1), door('locked', 1)]).rank, 'Sealed')
  assert.equal(rankOf([door('locked', 1)]).rank, 'Vault')
  assert.equal(rankOf([]).rank, 'Vault')
})
