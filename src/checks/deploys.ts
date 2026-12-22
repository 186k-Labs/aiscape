// Copyright 2026 186k Labs. Licensed under the Apache License, Version 2.0.
/*
 * The Intern, through deploys: a branch that deploys itself when a change lands, with real keys in the server.
 * A spec in the repository may not be the one the platform runs (or may never have been imported), so these doors are
 * never stronger than the branch protection behind them, and say "if this spec is deployed".
 */
import { parseYaml } from '../yaml.ts'
import type { Ctx } from '../context.ts'
import type { Door } from '../types.ts'

type Obj = Record<string, unknown>
const obj = (v: unknown): Obj => (v && typeof v === 'object' && !Array.isArray(v) ? v as Obj : {})
const str = (v: unknown) => (typeof v === 'string' ? v : '')
const arr = (v: unknown) => (Array.isArray(v) ? v : [])
const SECRETISH = /KEY|SECRET|TOKEN|PASSWORD|PRIVATE|CREDENTIAL|DATABASE_URL|DSN/i

export async function deployDoors(ctx: Ctx): Promise<{ doors: Door[]; read: number }> {
  const doors: Door[] = []
  let read = 0

  const branchDoor = async (file: string, branch: string, secrets: string[], platform: string) => {
    const lock = await ctx.needsPr(branch)
    doors.push({
      id: `intern:deploy:${file}:${branch}`, escapee: 'intern', status: lock === true ? 'locked' : lock === false ? 'open' : 'fogged',
      title: `${branch} deploys itself on ${platform}${secrets.length ? ` with ${secrets.length} key${secrets.length === 1 ? '' : 's'}` : ''}`,
      moves: [{ text: `My change lands on \`${branch}\`.` },
        { text: `\`${file}\` deploys \`${branch}\` by itself, on every push.`, where: { file } },
        { text: `The server starts my code${secrets.length ? ` with ${secrets.slice(0, 4).map(s => `\`${s}\``).join(', ')}${secrets.length > 4 ? ` and ${secrets.length - 4} more` : ''}` : ''}: escaped.` }],
      why: lock === true ? `Every change to \`${branch}\` needs a pull request, so a person’s merge is the lock.`
        : lock === false ? `\`${branch}\` takes changes without a pull request, so anything that can push can deploy.`
        : `If this spec is deployed, the only lock is how changes reach \`${branch}\`. That’s a GitHub setting: run with --online to check it.`,
      fix: `Require a pull request into \`${branch}\` (Settings → Branches), and give a test deploy its own keys and its own database, never production’s.`,
    })
  }

  // DigitalOcean App Platform specs.
  for (const file of ctx.repo.files.filter(f => /^\.do\/[^/]+\.ya?ml$/.test(f) || f === '.do/app.yaml')) {
    const text = ctx.repo.read(file)
    if (text === null) continue
    read++
    let spec: Obj
    try { spec = obj(parseYaml(text)) } catch { continue }
    for (const kind of ['services', 'static_sites', 'workers', 'jobs', 'functions']) {
      for (const c of arr(spec[kind]).map(obj)) {
        const src = obj(c.github ?? c.gitlab ?? c.git)
        const branch = str(src.branch)
        if (!branch || src.deploy_on_push === false) continue
        const envs = [...arr(spec.envs), ...arr(c.envs)].map(obj)
        const secrets = envs.filter(e => e.type === 'SECRET' || SECRETISH.test(str(e.key))).map(e => str(e.key)).filter(Boolean)
        await branchDoor(file, branch, [...new Set(secrets)], 'DigitalOcean')
      }
    }
  }

  // Render blueprints.
  const render = ctx.repo.files.find(f => f === 'render.yaml')
  if (render) {
    const text = ctx.repo.read(render)
    read++
    try {
      const spec = obj(parseYaml(text ?? ''))
      for (const s of arr(spec.services).map(obj)) {
        if (s.autoDeploy === false || !str(s.branch)) continue
        const secrets = arr(s.envVars).map(obj).filter(e => e.sync === false || SECRETISH.test(str(e.key))).map(e => str(e.key))
        await branchDoor(render, str(s.branch), secrets, 'Render')
      }
    } catch { /* unreadable: nothing claimed */ }
  }

  // Vercel and Netlify build a preview of every branch by default, running the branch's code in the build.
  const vercel = ctx.repo.files.find(f => f === 'vercel.json') ?? (ctx.repo.exists('.vercel/project.json') ? '.vercel/project.json' : null)
  if (vercel) {
    read++
    let off = false
    try { const v = obj(JSON.parse(ctx.repo.read('vercel.json') ?? '{}')); off = obj(v.git).deploymentEnabled === false } catch { /* default */ }
    doors.push({
      id: 'intern:preview:vercel', escapee: 'intern', status: off ? 'locked' : 'fogged',
      title: off ? 'Vercel previews are off' : 'Vercel builds a preview of every branch',
      moves: off ? [{ text: '`vercel.json` turns branch deployments off.', where: { file: 'vercel.json' } }]
        : [{ text: 'I push any branch.' }, { text: 'Vercel builds a preview of it, running my code in the build and the preview.', where: { file: vercel } },
          { text: 'Both get your Preview environment variables: escaped, if any of them is a production key.' }],
      why: off ? 'Branch deployments are turned off in vercel.json.' : 'Vercel deploys every branch by default. What the preview holds is set in the Vercel dashboard, which AIscape can’t see.',
      fix: 'In Vercel, give the Preview environment its own test keys and database. Or set `"git": { "deploymentEnabled": { "main": true } }` to deploy only named branches.',
    })
  }
  const netlify = ctx.repo.files.find(f => f === 'netlify.toml')
  if (netlify) {
    read++
    doors.push({
      id: 'intern:preview:netlify', escapee: 'intern', status: 'fogged', title: 'Netlify builds a deploy preview of every pull request',
      moves: [{ text: 'I open a pull request.' }, { text: 'Netlify builds it, running my code in the build.', where: { file: netlify } },
        { text: 'The build gets the variables scoped to deploy previews: escaped, if any of them is a production key.' }],
      why: 'Netlify builds deploy previews by default. Which variables reach them is a dashboard setting AIscape can’t see.',
      fix: 'Scope production keys to the Production context only in Netlify’s environment settings.',
    })
  }
  return { doors, read }
}
