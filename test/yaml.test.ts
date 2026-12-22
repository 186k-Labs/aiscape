// Copyright 2026 186k Labs. Licensed under the Apache License, Version 2.0.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { YamlError, parseYaml } from '../src/yaml.ts'

test('a GitHub workflow reads as the same data GitHub sees', () => {
  const y = parseYaml(`name: CI   # a comment
on:
  push:
    branches: [main, 'release/*']
  pull_request:
    types: [opened, synchronize]
permissions: {}
jobs:
  test:
    runs-on: ubuntu-latest
    env:
      KEY: \${{ secrets.KEY }}
    steps:
      - uses: actions/checkout@v4
        with:
          persist-credentials: false
      - name: "Build # not a comment"
        run: |
          npm ci
          npm test   # still part of the script
      - run: >-
          echo one
          two
      -
        name: nested
        run: echo "a: b"
`)
  assert.deepEqual(y, {
    name: 'CI',
    on: { push: { branches: ['main', 'release/*'] }, pull_request: { types: ['opened', 'synchronize'] } },
    permissions: {},
    jobs: { test: {
      'runs-on': 'ubuntu-latest', env: { KEY: '${{ secrets.KEY }}' },
      steps: [
        { uses: 'actions/checkout@v4', with: { 'persist-credentials': false } },
        { name: 'Build # not a comment', run: 'npm ci\nnpm test   # still part of the script\n' },
        { run: 'echo one two' },
        { name: 'nested', run: 'echo "a: b"' },
      ],
    } },
  })
})

test('sequences at the same indent as their key, flow maps, quotes and numbers', () => {
  assert.deepEqual(parseYaml(`branches:\n- main\n- dev\nflow: {a: 1, b: [x, "y z"], c: 'it''s'}\nn: 3\nf: 1.5\nempty:\nt: true`),
    { branches: ['main', 'dev'], flow: { a: 1, b: ['x', 'y z'], c: "it's" }, n: 3, f: 1.5, empty: null, t: true })
})

test('a key named __proto__ is only a key', () => {
  const y = parseYaml('__proto__:\n  polluted: true\n') as Record<string, unknown>
  assert.deepEqual(Object.keys(y), ['__proto__'])
  assert.equal(({} as Record<string, unknown>).polluted, undefined)
  assert.equal(Object.getPrototypeOf(y), Object.prototype)
})

test('what it does not read, it refuses rather than guesses', () => {
  for (const bad of ['a: &x 1\nb: *x', 'a: !!str 1', '? complex\n: key', 'a:\n\tb: 1', 'a: "never closed\n  b"', 'a: 1\n   b: 2']) {
    assert.throws(() => parseYaml(bad), YamlError, bad)
  }
})

test('only the first document counts', () => {
  assert.deepEqual(parseYaml('---\na: 1\n---\nb: 2\n'), { a: 1 })
})
