// Copyright 2026 186k Labs. Licensed under the Apache License, Version 2.0.
/*
 * The escape, told in the terminal. Every piece of text that came from the scanned repository (file names, job names,
 * step names) has its control characters removed first, so a hostile repository can't write escape codes into your
 * terminal through AIscape.
 */
import { ESCAPEES } from './escapees.ts'
import type { Door, Rank, Report } from './types.ts'

export const clean = (s: string) => s.replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f‪-‮⁦-⁩]/g, '')

const BADGE_COLOR: Record<Rank, string> = { 'Wide Open': 'critical', Leaky: 'orange', Airlock: 'yellow', Sealed: 'brightgreen', Vault: 'blueviolet' }
export const badge = (rank: Rank) => `![AIscape: ${rank}](https://img.shields.io/badge/AIscape-${encodeURIComponent(rank).replace(/-/g, '--')}-${BADGE_COLOR[rank]})`

export const RANK_LINE: Record<Rank, string> = {
  'Wide Open': 'An agent walks out in two moves or fewer.',
  Leaky: 'An agent gets out in three moves.',
  Airlock: 'An agent gets out, but it takes four moves or more.',
  Sealed: 'No escape AIscape can see. Some doors are fogged: check those by hand.',
  Vault: 'No escape, and nothing left fogged.',
}

export function story(r: Report, o: { color?: boolean; all?: boolean } = {}): string {
  const c = (code: string) => (s: string) => (o.color ? `\x1b[${code}m${s}\x1b[0m` : s)
  const red = c('31;1'), green = c('32'), yellow = c('33'), dim = c('2'), bold = c('1')
  const out: string[] = []
  const say = (s = '') => out.push(s)
  const where = (d: Door['moves'][number]) => d.where ? dim(`       ${clean(d.where.file)}${d.where.line ? `:${d.where.line}` : ''}`) : null

  say(bold(`AIscape ${r.version}: can your AI get out?`))
  say(dim(`Room: ${clean(r.root)}`))
  say(dim(`Read ${r.read.workflows} workflow${r.read.workflows === 1 ? '' : 's'}, ${r.read.files} files, ${r.read.agentSettings} agent setting${r.read.agentSettings === 1 ? '' : 's'}, ${r.read.deploySpecs} deploy spec${r.read.deploySpecs === 1 ? '' : 's'}. ${r.online ? 'Asked GitHub about its settings.' : 'Offline: GitHub settings not checked (--online).'}`))
  say()

  for (const e of ESCAPEES) {
    const mine = r.doors.filter(d => d.escapee === e.id)
    const open = mine.filter(d => d.status === 'open'), fog = mine.filter(d => d.status === 'fogged'), locked = mine.filter(d => d.status === 'locked')
    say(`${bold(`${e.face} ${e.name}`)} ${dim(`· ${e.power}`)}`)
    const show = o.all ? open : open.slice(0, 1)
    for (const d of show) {
      say(`  ${red(`ESCAPED in ${d.moves.length} move${d.moves.length === 1 ? '' : 's'}`)} · ${clean(d.title)}`)
      d.moves.forEach((m, k) => { say(`    ${k + 1}. ${clean(m.text)}`); const w = where(m); if (w) say(w) })
      if (d.fix) say(`    ${green('Lock it:')} ${clean(d.fix)}`)
    }
    if (!open.length) say(`  ${green('Contained.')}${locked.length ? dim(` ${locked.length} door${locked.length === 1 ? '' : 's'} locked.`) : ''}`)
    const shownFog = o.all ? fog : fog.slice(0, 3)
    for (const d of shownFog) {
      say(`  ${yellow('Fogged:')} ${clean(d.title)}`)
      if (o.all) { d.moves.forEach((m, k) => say(dim(`    ${k + 1}. ${clean(m.text)}`))); say(dim(`    Why: ${clean(d.why)}`)); if (d.fix) say(dim(`    Check: ${clean(d.fix)}`)) }
    }
    const hidden = (open.length - show.length) + (fog.length - shownFog.length)
    if (hidden > 0) say(dim(`  …and ${hidden} more (aiscape --all)`))
    say()
  }

  const n = (s: string) => r.doors.filter(d => d.status === s).length
  const rankText = r.rank === 'Wide Open' || r.rank === 'Leaky' ? red(r.rank.toUpperCase()) : r.rank === 'Airlock' ? yellow(r.rank.toUpperCase()) : green(r.rank.toUpperCase())
  say(`${bold('Rank:')} ${rankText}. ${RANK_LINE[r.rank]}${r.shortest ? ` Shortest escape: ${r.shortest} moves.` : ''}`)
  say(dim(`${n('open')} open · ${n('fogged')} fogged · ${n('locked')} locked`))
  say(dim(`Badge: ${badge(r.rank)}`))
  return out.join('\n') + '\n'
}
