// Copyright 2026 186k Labs. Licensed under the Apache License, Version 2.0.
/*
 * Attacks on AIscape itself, by the repository it scans. A scanner that a hostile repository can turn against the
 * person running it is one more way out: each test here is a route that must stay shut.
 */
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { map } from '../src/map.ts'
import { scan } from '../src/scan.ts'
import { story } from '../src/story.ts'
import { CLI, FAKE, room } from './helpers.ts'

test('scanning runs nothing from the repository: not its scripts, not its git settings', async () => {
  const marker = path.join(realpathSync(mkdtempSync(path.join(tmpdir(), 'aiscape-marker-'))), 'ran')
  const dir = room({
    'package.json': JSON.stringify({ scripts: { postinstall: `touch ${marker}`, prepare: `touch ${marker}` } }),
    'hook.sh': `#!/bin/sh\ntouch ${marker}\n`,
  })
  spawnSync('chmod', ['+x', path.join(dir, 'hook.sh')])
  // A repository's own .git/config can name commands git runs: fsmonitor, hooks, a pager.
  spawnSync('git', ['-C', dir, 'config', 'core.fsmonitor', path.join(dir, 'hook.sh')])
  spawnSync('git', ['-C', dir, 'config', 'core.hooksPath', dir])
  spawnSync('git', ['-C', dir, 'config', 'core.pager', path.join(dir, 'hook.sh')])
  await scan(dir)
  const r = spawnSync(process.execPath, [CLI, dir, '--no-color'], { encoding: 'utf8' })
  assert.ok(r.status === 0 || r.status === 1, r.stderr)
  assert.equal(existsSync(marker), false, 'something from the repository ran')
})

test('names from the repository can’t write escape codes into the terminal', async () => {
  const evil = 'job\x1b]8;;https://evil.example\x07click\x1b]8;;\x07\x1b[2J'
  const dir = room({ '.github/workflows/ci.yml': `on: pull_request
permissions: { contents: write }
jobs:
  "${evil.replace(/\x1b/g, '\\e').replace(/\x07/g, '\\a')}":
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - run: npm test
` })
  const report = await scan(dir)
  assert.ok(report.doors.some(d => d.title.includes('\x1b')), 'the attack reached the report, so this test means something')
  const out = story(report, { color: false, all: true })
  assert.doesNotMatch(out, /[\x00-\x08\x0b-\x1f\x7f]/)
})

test('the map escapes everything and can run no script', async () => {
  const dir = room({ '.github/workflows/<img src=x onerror=alert(1)>.yml': `on: pull_request
permissions: { contents: write }
jobs:
  "<script>alert(1)</script>":
    runs-on: ubuntu-latest
    steps:
      - name: "</summary><iframe src=//evil>"
        uses: actions/checkout@v4
      - run: npm test
` })
  const html = map(await scan(dir))
  assert.doesNotMatch(html, /<script|<iframe|<img/i)
  assert.match(html, /&lt;script&gt;/)
  assert.match(html, /Content-Security-Policy" content="default-src 'none'/)
  // A map is made to be shared: it names the folder, not the path to it (which carries a username).
  assert.ok(!html.includes(path.dirname(dir)), 'the map shows the full path')
  assert.ok(html.includes(path.basename(dir)))
  assert.match(html, /<a href="https:\/\/186k\.org" rel="noopener">186k Labs<\/a>/)
})

test('a link out of the folder is never followed', async () => {
  const outside = realpathSync(mkdtempSync(path.join(tmpdir(), 'aiscape-outside-')))
  writeFileSync(path.join(outside, 'secrets.ts'), `const k = '${FAKE.aws}'\n`)
  const dir = room({ 'README.md': 'hi\n' })
  symlinkSync(path.join(outside, 'secrets.ts'), path.join(dir, 'linked.ts'))
  spawnSync('git', ['-C', dir, 'add', 'linked.ts'])
  const report = await scan(dir)
  assert.equal(report.doors.filter(d => d.escapee === 'insider' && d.id.startsWith('insider:key')).length, 0)
})

test('no output carries a key it found: not the story, the JSON or the map', async () => {
  const dir = room({ 'a.ts': `const s = '${FAKE.anthropic}'\nconst p = \`${FAKE.pem}\`\n` })
  const report = await scan(dir)
  assert.ok(report.doors.some(d => d.id === 'insider:key:a.ts'))
  for (const out of [story(report, { all: true }), JSON.stringify(report), map(report)]) {
    assert.doesNotMatch(out, /Zq9_Zq9_|IBAAKCAQEAIBAAKCAQEA/)
  }
})

test('.env files beside the code are never opened', async () => {
  const dir = room({ '.env.local': `KEY=${FAKE.stripe}\n` }, { untracked: ['.env.local'] })
  const report = await scan(dir)
  assert.equal(report.doors.filter(d => d.id.startsWith('insider:key')).length, 0)
  assert.doesNotMatch(JSON.stringify(report), /h7Kp/)
})

test('YAML built to break a parser leaves the door fogged, never locked, and AIscape still finishes', async () => {
  const laughs = 'a: &a ["lol","lol"]\nb: &b [*a,*a]\nc: &c [*b,*b]\n'
  const deep = 'x:\n' + Array.from({ length: 400 }, (_, k) => ' '.repeat(k + 2) + `k${k}:`).join('\n') + ' 1\n'
  for (const body of [laughs, deep, '\t- tabs\n', 'on: [unclosed\n']) {
    const report = await scan(room({ '.github/workflows/x.yml': body }))
    const d = report.doors.find(x => x.id.startsWith('fog:workflow'))
    if (body === deep) { assert.ok(!report.doors.some(x => x.status === 'locked')); continue }
    assert.equal(d?.status, 'fogged', body.slice(0, 20))
  }
})
