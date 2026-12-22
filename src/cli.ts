#!/usr/bin/env node
// Copyright 2026 186k Labs. Licensed under the Apache License, Version 2.0.
import { existsSync, statSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { map } from './map.ts'
import { VERSION, scan } from './scan.ts'
import { story } from './story.ts'

const HELP = `aiscape ${VERSION}: can your AI get out?

  aiscape [folder]              play the five escapees against the repository (default: this folder)
    --all                       every door, not just each escapee's shortest way out
    --map <file.html>           also draw the escape map: one HTML file, no scripts
    --json                      the report as JSON, for CI and other tools
    --online                    ask GitHub about branch protection, visibility and the default token
                                (GET requests to api.github.com only, with GITHUB_TOKEN, GH_TOKEN or gh's sign-in)
    --github <owner/name>       which repository to ask about (default: the origin remote)
    --no-color

Exit code: 0 when no door is open, 1 when an escapee gets out, 2 when AIscape couldn't run.
AIscape reads the code and never runs it. Nothing leaves this computer unless you pass --online.`

async function main(argv: string[]): Promise<number> {
  const flags = new Set<string>(), values: Record<string, string> = {}, rest: string[] = []
  for (let k = 0; k < argv.length; k++) {
    const a = argv[k]
    if (a === '--map' || a === '--github') { values[a.slice(2)] = argv[++k] ?? ''; continue }
    if (a.startsWith('--')) { flags.add(a.slice(2)); continue }
    if (a === '-h') { flags.add('help'); continue }
    rest.push(a)
  }
  if (flags.has('help')) { process.stdout.write(HELP + '\n'); return 0 }
  if (flags.has('version')) { process.stdout.write(VERSION + '\n'); return 0 }
  const known = new Set(['all', 'json', 'online', 'no-color', 'help', 'version'])
  const unknown = [...flags].filter(f => !known.has(f))
  if (unknown.length) { process.stderr.write(`Unknown option --${unknown[0]}.\n\n${HELP}\n`); return 2 }
  const dir = path.resolve(rest[0] ?? '.')
  if (!existsSync(dir) || !statSync(dir).isDirectory()) { process.stderr.write(`No folder at ${dir}.\n`); return 2 }

  const report = await scan(dir, { online: flags.has('online'), github: values.github || undefined })
  if (flags.has('json')) process.stdout.write(JSON.stringify(report, null, 2) + '\n')
  else process.stdout.write(story(report, { color: !flags.has('no-color') && !process.env.NO_COLOR && !!process.stdout.isTTY, all: flags.has('all') }))
  if (values.map) {
    const out = path.resolve(values.map)
    writeFileSync(out, map(report))
    if (!flags.has('json')) process.stdout.write(`Map: ${out}\n`)
  }
  return report.doors.some(d => d.status === 'open') ? 1 : 0
}

main(process.argv.slice(2)).then(code => process.exit(code), e => { process.stderr.write(`AIscape couldn’t run: ${(e as Error).message}\n`); process.exit(2) })
