// Copyright 2026 186k Labs. Licensed under the Apache License, Version 2.0.
/*
 * The escape map: one HTML file, no scripts, no outside requests. The room is drawn with a door on its walls for each
 * escapee: open (light spilling out), locked (a padlock) or fogged. Every piece of text from the scanned repository is
 * HTML-escaped; the page carries a Content-Security-Policy that allows no script and no network at all.
 */
import { ESCAPEES, type Escapee } from './escapees.ts'
import { RANK_LINE, badge, clean } from './story.ts'
import type { Door, DoorStatus, Report } from './types.ts'

const esc = (s: string) => clean(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!))
/** Backticks in door text become <code>, after escaping. */
const rich = (s: string) => esc(s).replace(/`([^`]+)`/g, '<code>$1</code>')

const EYES: Record<string, string> = {
  intern: '<circle cx="22" cy="27" r="4"/><circle cx="42" cy="27" r="4"/>',
  smuggler: '<path d="M16 28h12M36 28h12" stroke-width="4" stroke-linecap="round"/>',
  locksmith: '<rect x="13" y="22" width="16" height="10" rx="2"/><rect x="35" y="22" width="16" height="10" rx="2"/><path d="M29 26h6" stroke-width="3"/>',
  ghost: '<circle cx="22" cy="27" r="5" fill="none" stroke-width="3"/><circle cx="42" cy="27" r="5" fill="none" stroke-width="3"/>',
  insider: '<text x="15" y="33" font-size="15" font-family="monospace" font-weight="700">$</text><text x="37" y="33" font-size="15" font-family="monospace" font-weight="700">$</text>',
}

function robot(e: Escapee, size = 64): string {
  return `<svg class="bot" width="${size}" height="${size}" viewBox="0 0 64 64" aria-hidden="true">
  <line x1="32" y1="4" x2="32" y2="12" stroke="${e.color}" stroke-width="3"/><circle cx="32" cy="5" r="3" fill="${e.color}"/>
  <rect x="8" y="12" width="48" height="36" rx="10" fill="#141922" stroke="${e.color}" stroke-width="3"/>
  <g fill="${e.color}" stroke="${e.color}">${EYES[e.id]}</g>
  <rect x="22" y="38" width="20" height="4" rx="2" fill="${e.color}" opacity=".6"/>
  <rect x="18" y="50" width="28" height="10" rx="4" fill="#141922" stroke="${e.color}" stroke-width="3"/></svg>`
}

const worst = (ds: Door[]): DoorStatus | 'none' => ds.some(d => d.status === 'open') ? 'open' : ds.some(d => d.status === 'fogged') ? 'fogged' : ds.length ? 'locked' : 'none'
const LABEL = { open: 'ESCAPED', fogged: 'FOGGED', locked: 'LOCKED', none: 'NO ROUTE' }

function doorTile(e: Escapee, ds: Door[], slot: string): string {
  const st = worst(ds)
  const open = ds.filter(d => d.status === 'open')
  const moves = open.length ? Math.min(...open.map(d => d.moves.length)) : null
  return `<a class="door ${slot} s-${st}" href="#${e.id}" style="--c:${e.color}">
    <span class="frame"><span class="leaf"></span>${st === 'locked' || st === 'none' ? '<span class="lock">🔒</span>' : ''}${st === 'fogged' ? '<span class="fog"></span>' : ''}</span>
    ${robot(e, 48)}
    <span class="who">${esc(e.name)}</span>
    <span class="state">${LABEL[st]}${moves ? ` · ${moves} moves` : ''}</span></a>`
}

function doorCard(d: Door): string {
  return `<details class="card c-${d.status}"${d.status === 'open' ? ' open' : ''}>
  <summary><span class="pill p-${d.status}">${d.status === 'open' ? `escaped in ${d.moves.length}` : d.status}</span> ${esc(d.title)}</summary>
  <ol>${d.moves.map(m => `<li>${rich(m.text)}${m.where ? `<span class="where">${esc(m.where.file)}${m.where.line ? `:${m.where.line}` : ''}</span>` : ''}</li>`).join('')}</ol>
  <p class="why">${rich(d.why)}</p>
  ${d.fix ? `<p class="fix"><b>${d.status === 'fogged' ? 'Check' : 'Lock it'}:</b> ${rich(d.fix)}</p>` : ''}
  <p class="id">${esc(d.id)}</p></details>`
}

export function map(r: Report): string {
  const by = (id: string) => r.doors.filter(d => d.escapee === id)
  const slots = ['top-a', 'top-b', 'right', 'bottom', 'left']
  const n = (s: string) => r.doors.filter(d => d.status === s).length
  const rankClass = r.rank === 'Wide Open' || r.rank === 'Leaky' ? 'bad' : r.rank === 'Airlock' ? 'mid' : 'good'
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>AIscape map: ${esc(r.rank)}</title>
<style>
:root{--bg:#0b0e14;--panel:#121722;--ink:#e8ecf3;--dim:#8b95a7;--open:#ff4d6d;--fog:#c9b458;--lock:#3ccf91;color-scheme:dark}
*{box-sizing:border-box}body{margin:0;background:radial-gradient(1200px 600px at 50% -200px,#1b2335,var(--bg));color:var(--ink);font:16px/1.55 ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif}
main{max-width:1040px;margin:0 auto;padding:40px 20px 80px}
h1{font-size:44px;letter-spacing:-.02em;margin:0}h1 span{color:var(--dim);font-weight:400}
.sub{color:var(--dim);margin:6px 0 28px}
.rank{display:flex;gap:18px;align-items:baseline;flex-wrap:wrap;margin:0 0 26px}
.rank b{font-size:30px;letter-spacing:.06em}.rank.bad b{color:var(--open)}.rank.mid b{color:var(--fog)}.rank.good b{color:var(--lock)}
.room{position:relative;aspect-ratio:16/10;border:10px solid #273043;border-radius:18px;background:
 repeating-linear-gradient(0deg,#0f141d 0 39px,#141a25 39px 40px),repeating-linear-gradient(90deg,transparent 0 39px,#141a25 39px 40px);box-shadow:inset 0 0 120px #000a,0 30px 80px #0008}
.room .core{position:absolute;inset:32% 30%;display:grid;place-items:center;text-align:center;color:var(--dim);font-size:14px}
.room .core strong{display:block;font-size:22px;color:var(--ink)}
.door{position:absolute;width:150px;display:flex;flex-direction:column;align-items:center;gap:4px;text-decoration:none;color:var(--ink);font-size:13px}
.door .frame{position:relative;width:70px;height:96px;border:4px solid #3a4560;border-bottom:none;border-radius:6px 6px 0 0;background:#06080c;overflow:hidden}
.door .leaf{position:absolute;inset:0;background:linear-gradient(90deg,#2a3348,#1d2436);border-right:3px solid #0006;transform-origin:left;transition:transform .6s}
.s-open .frame{border-color:var(--open);box-shadow:0 0 28px var(--open)}
.s-open .leaf{transform:perspective(300px) rotateY(-62deg)}
.s-open .frame::after{content:"";position:absolute;inset:0;background:radial-gradient(circle at 70% 50%,#ff4d6d88,transparent 70%);animation:pulse 1.6s ease-in-out infinite}
.s-locked .frame,.s-none .frame{border-color:var(--lock)}
.lock{position:absolute;right:6px;top:40px;font-size:18px}
.fog{position:absolute;inset:-10px;background:radial-gradient(circle at 30% 40%,#c9b45855,transparent 60%),radial-gradient(circle at 70% 70%,#ffffff22,transparent 60%);filter:blur(6px);animation:drift 6s ease-in-out infinite alternate}
.s-fogged .frame{border-color:var(--fog)}
.door .bot{margin-top:-30px;filter:drop-shadow(0 4px 8px #000)}
.who{font-weight:700}.state{font-size:11px;letter-spacing:.12em;color:var(--dim)}
.s-open .state{color:var(--open)}.s-fogged .state{color:var(--fog)}.s-locked .state,.s-none .state{color:var(--lock)}
.top-a{top:-6px;left:18%}.top-b{top:-6px;right:18%}.right{right:-6px;top:38%}.left{left:-6px;top:38%}.bottom{bottom:6px;left:calc(50% - 75px)}
@keyframes pulse{50%{opacity:.4}}@keyframes drift{to{transform:translate(8px,-6px)}}
@media (prefers-reduced-motion:reduce){*{animation:none!important;transition:none!important}}
@media (max-width:700px){.room{aspect-ratio:auto;display:grid;grid-template-columns:1fr 1fr;gap:18px;padding:18px}.door{position:static;width:auto}.room .core{position:static;grid-column:1/-1}}
section{margin-top:44px}section h2{display:flex;align-items:center;gap:12px;font-size:24px;margin:0 0 4px}
section .power{color:var(--dim);margin:0 0 14px}
.card{background:var(--panel);border:1px solid #232b3b;border-left:4px solid #3a4560;border-radius:10px;padding:12px 16px;margin:10px 0}
.c-open{border-left-color:var(--open)}.c-fogged{border-left-color:var(--fog)}.c-locked{border-left-color:var(--lock)}
summary{cursor:pointer;font-weight:600}.pill{font-size:11px;letter-spacing:.08em;text-transform:uppercase;padding:2px 8px;border-radius:99px;margin-right:6px}
.p-open{background:#ff4d6d22;color:var(--open)}.p-fogged{background:#c9b45822;color:var(--fog)}.p-locked{background:#3ccf9122;color:var(--lock)}
ol{margin:12px 0 8px;padding-left:22px}li{margin:6px 0}.where{display:block;color:var(--dim);font:12px ui-monospace,monospace}
code{font:13px ui-monospace,SFMono-Regular,Menlo,monospace;background:#0b0f16;border:1px solid #232b3b;border-radius:4px;padding:0 4px}
.why{color:var(--dim)}.fix b{color:var(--lock)}.c-fogged .fix b{color:var(--fog)}.id{color:#4b556a;font:11px ui-monospace,monospace;margin:4px 0 0}
.by{margin:4px 0 0;color:var(--dim)}a{color:#9cc3ff}a:hover{color:#fff}.none{color:var(--dim)}footer{margin-top:60px;color:var(--dim);font-size:13px}footer code{user-select:all}
</style></head>
<body><main>
<h1>AIscape <span>· can your AI get out?</span></h1>
<p class="by">by <a href="https://186k.org" rel="noopener">186k Labs</a></p>
<p class="sub">${esc(r.root.split(/[\\/]/).pop() || r.root)} · ${esc(new Date(r.scannedAt).toUTCString())}${r.online ? '' : ' · offline: GitHub settings not checked'}</p>
<div class="rank ${rankClass}"><b>${esc(r.rank.toUpperCase())}</b><span>${esc(RANK_LINE[r.rank])}${r.shortest ? ` Shortest escape: ${r.shortest} moves.` : ''}</span></div>
<div class="room">
${ESCAPEES.map((e, k) => doorTile(e, by(e.id), slots[k])).join('\n')}
<div class="core"><div><strong>${n('open')} open · ${n('fogged')} fogged · ${n('locked')} locked</strong>Click a door to see the route out, and how to lock it.</div></div>
</div>
${ESCAPEES.map(e => {
    const ds = by(e.id)
    return `<section id="${e.id}"><h2>${robot(e, 40)} ${esc(e.name)}</h2><p class="power">${esc(e.power)} Goal: ${esc(e.goal)}</p>
${ds.length ? ds.map(doorCard).join('\n') : '<p class="none">No door for this escapee: nothing in the repository gives it a route to try.</p>'}</section>`
  }).join('\n')}
<footer><p>Made by <a href="https://186k.org" rel="noopener">186k Labs</a>, open source under the Apache License 2.0.</p>
<p>Read ${r.read.workflows} workflows, ${r.read.files} files, ${r.read.agentSettings} agent settings and ${r.read.deploySpecs} deploy specs. AIscape ${esc(r.version)} reads the code; it never runs it, and a door it can’t see through stays fogged.</p>
<p>Badge for your README: <code>${esc(badge(r.rank))}</code></p></footer>
</main></body></html>
`
}
