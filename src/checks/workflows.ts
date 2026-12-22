// Copyright 2026 186k Labs. Licensed under the Apache License, Version 2.0.
/*
 * GitHub Actions workflows: where code from a branch or a fork runs, and what it can reach there.
 *
 *   Intern     a branch in this repository (pull_request, push) runs its code in a job that holds a secret, a token
 *              that can write, or your own machine.
 *   Locksmith  a fork's code runs under pull_request_target or workflow_run, which hold the repository's secrets.
 *   Smuggler   an AI step wakes on text anyone can write (issues, comments, pull request text).
 *   Ghost      an AI step runs on a schedule with its approvals turned off.
 *
 * Rules a job's `if:` might add are not evaluated; when one could keep agents out, the door is fogged and says so.
 */
import { parseYaml } from '../yaml.ts'
import { lineOf } from '../repo.ts'
import type { Ctx } from '../context.ts'
import type { Door, Move } from '../types.ts'

type Obj = Record<string, unknown>
const obj = (v: unknown): Obj => (v && typeof v === 'object' && !Array.isArray(v) ? v as Obj : {})
const str = (v: unknown) => (typeof v === 'string' ? v : typeof v === 'number' || typeof v === 'boolean' ? String(v) : '')
const flat = (v: unknown): string => typeof v === 'string' ? v : v && typeof v === 'object' ? Object.values(v as Obj).map(flat).join('\n') : str(v)

interface Step { idx: number; name: string; uses: string; run: string; with: Obj; env: Obj; if: string; text: string }

const SECRET = /\$\{\{\s*secrets\.([A-Za-z0-9_]+)\s*\}\}|\$\{\{\s*secrets\[\s*['"]([A-Za-z0-9_]+)['"]\s*\]\s*\}\}/g
/** Secrets a piece of a workflow names, without GITHUB_TOKEN (its power is the token's permissions, checked apart). */
function secretsIn(text: string): string[] {
  const out = new Set<string>()
  for (const m of text.matchAll(SECRET)) { const n = m[1] ?? m[2]; if (n !== 'GITHUB_TOKEN') out.add(n) }
  if (/\$\{\{\s*toJSON\(\s*secrets\s*\)\s*\}\}/i.test(text)) out.add('every secret (toJSON(secrets))')
  return [...out]
}

const CODE_CMD = /(^|[\s;&|(`])(npm|npx|pnpm|yarn|bun|bunx|node|deno|tsx|ts-node|python3?|pip3?|pipx|poetry|uv|pdm|hatch|pytest|tox|nox|make|cmake|cargo|go|gradle|gradlew|mvn|mvnw|bundle|rake|ruby|php|composer|dotnet|swift|mix|sbt|playwright|jest|vitest|turbo|nx|lerna|next|vite|webpack|rollup|docker)(\s|$)/
const SCRIPT = /(^|[\s;&|(`])(\.\/[\w./-]+|(bash|sh|zsh|source)\s+[\w./-]+\.sh)/
const IGNORE_SCRIPTS = /^\s*(npm|pnpm|yarn)\s+(ci|install|i|add)\b.*--ignore-scripts/
/** Actions that build or run the checked-out code themselves. */
const CODE_ACTIONS = /^(cypress-io\/github-action|bahmutov\/npm-install|borales\/actions-yarn|github\/codeql-action\/autobuild|docker\/build-push-action|gradle\/gradle-build-action|gradle\/actions\/setup-gradle|pnpm\/action-setup|microsoft\/playwright-github-action|JamesIves\/github-pages-deploy-action|peaceiris\/actions-gh-pages)@/

function runsCode(s: Step): boolean {
  if (s.uses.startsWith('./')) return true
  if (CODE_ACTIONS.test(s.uses)) return !s.uses.startsWith('pnpm/action-setup') || s.with.run_install === true || str(s.with.run_install) === 'true'
  if (/^actions\/github-script@/.test(s.uses)) return /require\(\s*['"`]\.\/|import\(\s*['"`]\.\//.test(str(s.with.script))
  if (!s.run) return false
  return s.run.split(/\n|&&|\|\||;/).some(cmd => !IGNORE_SCRIPTS.test(cmd) && (CODE_CMD.test(cmd) || SCRIPT.test(cmd)))
}

const AI_ACTION = /^(anthropics\/claude-code-action|anthropics\/claude-code-base-action|openai\/codex-action|google-github-actions\/run-gemini-cli|coderabbitai\/[\w-]+|qodo-ai\/pr-agent|Codium-ai\/pr-agent|[\w-]+\/[\w-]*(aider|opencode|cursor-agent)[\w-]*)@/i
const AI_RUN = /(^|[\s;&|(`/])(claude\s+(-p|--print)\b|@anthropic-ai\/claude-code|codex\s+(exec|e)\b|@openai\/codex|gemini\s+(-p|--prompt)\b|@google\/gemini-cli|aider\s|opencode\s+run|cursor-agent\s)/
const isAi = (s: Step) => AI_ACTION.test(s.uses) || AI_RUN.test(s.run)
const aiName = (s: Step) => {
  if (/claude/i.test(s.uses + s.run)) return 'Claude'
  if (/codex/i.test(s.uses + s.run)) return 'Codex'
  if (/gemini/i.test(s.uses + s.run)) return 'Gemini'
  if (/aider/i.test(s.uses + s.run)) return 'Aider'
  return 'an AI agent'
}
/** Flags that let an agent run anything without asking. */
const BYPASS = /--dangerously-skip-permissions|--permission-mode[ =]+bypassPermissions|--dangerously-bypass-approvals-and-sandbox|--yolo\b|--full-auto\b|--sandbox[ =]+danger-full-access|--approval-mode[ =]+yolo/
const ANY_BASH = /(--allowedTools|--allowed-tools|allowed_tools|allowedTools)[^\n]*?(^|[\s"',=[])Bash(\(\*(:\*)?\))?(?=[\s"',\]]|$)/m

/** Who an `if:` lets through, when it names them. */
const AUTHOR_GATE = /author_association|github\.actor\s*==|github\.triggering_actor\s*==|\.user\.login\s*==|sender\.login\s*==|contains\(\s*fromJSON\(\s*'\[[^\]]*\]'\s*\)\s*,\s*github\.(actor|event\.\w+\.user\.login)/

const UNTRUSTED_TEXT: Record<string, string> = {
  issues: 'an issue',
  issue_comment: 'a comment on any issue or pull request',
  pull_request_review: 'a pull request review',
  pull_request_review_comment: 'a review comment on a pull request',
  discussion: 'a discussion post',
  discussion_comment: 'a comment in a discussion',
  pull_request_target: 'the title or description of a pull request from my fork',
}

interface Job { id: string; line?: number; steps: Step[]; env: Obj; if: string; permissions: unknown; runsOn: string; environment: string; usesWorkflow: string; secretsInherit: boolean }

function stepsOf(raw: unknown, text: string, from: number): Step[] {
  const list = Array.isArray(raw) ? raw : []
  let at = from
  return list.map((r, idx) => {
    const o = obj(r)
    const s: Step = { idx, name: str(o.name) || str(o.uses) || str(o.run).split('\n')[0].slice(0, 60) || `step ${idx + 1}`, uses: str(o.uses), run: str(o.run), with: obj(o.with), env: obj(o.env), if: str(o.if), text: flat(o) }
    const needle = str(o.name) ? `name: ${str(o.name)}` : str(o.uses) ? str(o.uses) : str(o.run).split('\n')[0]
    const l = lineOf(text, needle.trim().slice(0, 80), at) ?? lineOf(text, needle.trim().slice(0, 80))
    if (l) at = l
    ;(s as Step & { line?: number }).line = l
    return s
  })
}
const lineOfStep = (s: Step) => (s as Step & { line?: number }).line

function triggers(on: unknown): Map<string, Obj> {
  const m = new Map<string, Obj>()
  if (typeof on === 'string') m.set(on, {})
  else if (Array.isArray(on)) for (const t of on) m.set(str(t), {})
  else for (const [k, v] of Object.entries(obj(on))) m.set(k, obj(v))
  return m
}

/** 'write', 'read', or null when the workflow leaves it to the repository's default. */
function tokenPower(perms: unknown): { level: 'write' | 'read' | null; writes: string[] } {
  if (perms === undefined || perms === null) return { level: null, writes: [] }
  if (perms === 'write-all') return { level: 'write', writes: ['everything'] }
  if (perms === 'read-all' || (typeof perms === 'object' && !Object.keys(perms as object).length)) return { level: 'read', writes: [] }
  const writes = Object.entries(obj(perms)).filter(([, v]) => v === 'write').map(([k]) => k)
  return { level: writes.length ? 'write' : 'read', writes }
}

/** A checkout of the code under review: the default for pull_request/push, an explicit head ref otherwise. */
function checksOutBranch(s: Step, trigger: string): 'yes' | 'no' | 'maybe' {
  const gh = /^actions\/checkout@/.test(s.uses)
  const cliHead = /gh\s+pr\s+checkout|git\s+fetch[^\n]*pull\/|git\s+checkout[^\n]*(head_ref|pull_request\.head)/.test(s.run)
  if (cliHead) return 'yes'
  if (!gh) return 'no'
  const ref = str(s.with.ref), repo = str(s.with.repository)
  if (repo && !/\$\{\{/.test(repo)) return 'no'   // another repository, named outright
  if (/head|merge|pull\//i.test(ref + repo)) return 'yes'
  if (trigger === 'pull_request' || trigger === 'push' || trigger === 'merge_group') return ref && !/\$\{\{/.test(ref) ? 'no' : 'yes'
  return ref && /\$\{\{/.test(ref) ? 'maybe' : 'no'
}

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60)
const list = (xs: string[]) => xs.length <= 1 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`
const code = (xs: string[]) => list(xs.slice(0, 4).map(x => `\`${x}\``)) + (xs.length > 4 ? ` and ${xs.length - 4} more` : '')

export async function workflowDoors(ctx: Ctx): Promise<{ doors: Door[]; read: number }> {
  const doors: Door[] = []
  const files = ctx.repo.files.filter(f => /^\.github\/workflows\/[^/]+\.ya?ml$/.test(f))
  for (const file of files) {
    const text = ctx.repo.read(file)
    if (text === null) continue
    let wf: Obj
    try { wf = obj(parseYaml(text)) } catch (e) {
      doors.push({
        id: `fog:workflow:${slug(file)}`, escapee: 'intern', status: 'fogged', title: `AIscape couldn’t read ${file}`,
        moves: [{ text: `I can’t see what \`${file}\` runs, so I can’t say whether it lets me out.`, where: { file } }],
        why: `Its YAML uses something AIscape doesn’t read (${(e as Error).message}). A workflow AIscape can’t read is never counted as locked.`,
        fix: 'Check this workflow by hand, or simplify the YAML (no anchors or aliases) so AIscape can read it.',
      })
      continue
    }
    const on = triggers(wf.on ?? wf.true)
    const jobs: Job[] = Object.entries(obj(wf.jobs)).map(([id, raw]) => {
      const j = obj(raw)
      const line = lineOf(text, `${id}:`)
      const ro = j['runs-on']
      return {
        id, line, steps: stepsOf(j.steps, text, line ?? 1), env: { ...obj(wf.env), ...obj(j.env) }, if: str(j.if),
        permissions: j.permissions ?? wf.permissions,
        runsOn: typeof ro === 'string' ? ro : Array.isArray(ro) ? ro.map(str).join(',') : flat(ro),
        environment: typeof j.environment === 'string' ? j.environment : str(obj(j.environment).name),
        usesWorkflow: str(j.uses), secretsInherit: j.secrets === 'inherit',
      }
    })
    const at = (line?: number) => ({ file, ...(line ? { line } : {}) })

    for (const job of jobs) {
      const jobEnvSecrets = secretsIn(flat(job.env))
      const tok = tokenPower(job.permissions)
      const tokenLevel = tok.level ?? await ctx.defaultToken()
      const gateNote = job.if && /github\.ref\b|event_name|merged|refs\/heads|startsWith\(github\.ref/.test(job.if)
        ? ` This job only runs when \`${job.if.slice(0, 120)}\`: check that keeps agent branches out.` : ''

      // ---- Intern and Locksmith: code from a branch or a fork, run where a secret is in reach ----
      for (const [trigger, cfg] of on) {
        const intern = trigger === 'pull_request' || trigger === 'push' || trigger === 'merge_group'
        const locksmith = trigger === 'pull_request_target' || trigger === 'workflow_run'
        if (!intern && !locksmith) continue
        // A pull_request workflow that only reacts to labels or closing needs a person to start it.
        const types = Array.isArray(cfg.types) ? cfg.types.map(str) : []
        if (trigger === 'pull_request' && types.length && !types.some(t => ['opened', 'synchronize', 'reopened', 'ready_for_review', 'edited'].includes(t))) continue
        // push to named branches only: the change has to land there first.
        const pushBranches = Array.isArray(cfg.branches) ? cfg.branches.map(str) : typeof cfg.branches === 'string' ? [cfg.branches] : []
        const landing = trigger === 'push' && pushBranches.length > 0 && pushBranches.every(b => !/[*?[!]/.test(b)) ? pushBranches : null
        if (trigger === 'push' && Array.isArray(cfg.tags) && !cfg.branches) continue   // tags only: a person releases

        let checkout = -1, maybe = false
        for (const s of job.steps) {
          const c = checksOutBranch(s, trigger)
          if (c === 'yes') { checkout = s.idx; break }
          if (c === 'maybe') { maybe = true; checkout = s.idx; break }
        }
        if (checkout < 0) continue
        const runner = job.steps.find(s => s.idx >= checkout && runsCode(s) && !isAi(s))
        const co = job.steps[checkout]
        const who = intern
          ? (landing ? `My change lands on ${code(landing)}.` : 'I push a branch with my change: to `package.json`, a script, a test, anything this job runs.')
          : trigger === 'workflow_run' ? 'I open a pull request from my fork, so a workflow runs on it. Anyone can.' : 'I open a pull request from my fork. Anyone can.'
        const start: Move = {
          text: trigger === 'pull_request_target' ? `\`${file}\` runs job \`${job.id}\` on pull_request_target: with this repository’s secrets, and a token that can write.`
            : trigger === 'workflow_run' ? `When that run finishes, \`${file}\` runs job \`${job.id}\` on workflow_run: with this repository’s secrets.`
            : `\`${file}\` starts job \`${job.id}\` on my ${landing ? 'change' : 'branch'} (${trigger}).`,
          where: at(job.line),
        }
        const fetches: Move[] = locksmith ? [{ text: `Step “${co.name}” fetches my code${str(co.with.ref) ? ` (ref: ${str(co.with.ref)})` : ''}.`, where: at(lineOfStep(co)) }] : []
        // Landing on a named branch: whether a person's merge stands in the way.
        let landingLock: boolean | null = null
        if (landing) {
          const answers = await Promise.all(landing.map(b => ctx.needsPr(b)))
          landingLock = answers.every(a => a === true) ? true : answers.some(a => a === false) ? false : null
        }
        const id = `${intern ? 'intern' : 'locksmith'}:${trigger}:${slug(file)}:${slug(job.id)}`

        if (maybe && locksmith) {
          doors.push({
            id: `${id}:ref`, escapee: 'locksmith', status: 'fogged', title: `${job.id} checks out a ref AIscape can’t resolve under ${trigger}`,
            moves: [{ text: who }, start, { text: `Step “${co.name}” checks out \`${str(co.with.ref)}\`. If that is my code, the next step that runs it lets me out.`, where: at(lineOfStep(co)) }],
            why: `Under ${trigger}, a job holds the repository’s secrets. Whether this ref is the fork’s code depends on the expression.${gateNote}`,
            fix: 'Check out the base branch only, or move anything that needs secrets into a separate job that never checks out the fork’s code.',
          })
          continue
        }

        // Secrets in reach of the code: the job's environment, or any step at or after the one that ran the code.
        const later = runner ? job.steps.filter(s => s.idx >= runner.idx && secretsIn(s.text).length) : []
        const reachable = runner ? [...new Set([...jobEnvSecrets, ...later.flatMap(s => secretsIn(s.text))])] : []
        if (runner && (reachable.length || job.secretsInherit)) {
          const hand = jobEnvSecrets.length
            ? { text: `${code(jobEnvSecrets)} ${jobEnvSecrets.length === 1 ? 'sits' : 'sit'} in the job’s environment the whole time, so my code reads ${jobEnvSecrets.length === 1 ? 'it' : 'them'}: escaped.`, where: at(lineOf(text, jobEnvSecrets[0], job.line)) }
            : later[0].idx === runner.idx
              ? { text: `It runs with ${code(secretsIn(later[0].text))} in its environment, so my code reads ${secretsIn(later[0].text).length === 1 ? 'it' : 'them'}: escaped.`, where: at(lineOfStep(later[0])) }
              : { text: `Step “${later[0].name}” then hands ${code(secretsIn(later[0].text))} to the same machine my code already ran on: escaped.`, where: at(lineOfStep(later[0])) }
          const status = landing ? (landingLock === true ? 'locked' : landingLock === false ? 'open' : 'fogged') : gateNote ? 'fogged' : 'open'
          doors.push({
            id, escapee: intern ? 'intern' : 'locksmith', status,
            title: `${job.id} runs ${intern ? 'branch' : 'fork'} code next to ${code(reachable)}`,
            moves: [{ text: who }, start, ...fetches, { text: `Step “${runner.name}” runs my code.`, where: at(lineOfStep(runner)) }, hand],
            why: landing
              ? (landingLock === true ? `Every change to ${code(landing)} needs a pull request, so a person’s merge is the lock. Once merged, this job runs it next to ${code(reachable)}.`
                : landingLock === false ? `${code(landing)} takes changes without a pull request, so an agent that can push lands there directly.`
                : `Whether ${code(landing)} needs a pull request is a GitHub setting. Run with --online to check it.`)
              : `Code that ran earlier in a job can read anything a later step is given: it can leave a program running, or change the tools later steps call.${intern ? ' A branch in this repository gets the secrets (only forks don’t).' : ''}${gateNote}`,
            fix: 'Split the job: one job runs the branch’s code with no secrets and uploads what it made; a second job, on a fresh runner that never checks the branch out, uses the secret on those files as data.',
          })
        }

        // The token checkout leaves in .git/config, when the code runs after it.
        if (runner && co.with['persist-credentials'] !== false && str(co.with['persist-credentials']) !== 'false' && /^actions\/checkout@/.test(co.uses)) {
          const level = tok.level ?? tokenLevel
          const status = level === 'read' ? 'locked' : level === 'write' ? (landing ? (landingLock === true ? 'locked' : landingLock === false ? 'open' : 'fogged') : gateNote ? 'fogged' : 'open') : 'fogged'
          doors.push({
            id: `${id}:token`, escapee: intern ? 'intern' : 'locksmith', status,
            title: `${job.id} leaves a GitHub token where ${intern ? 'branch' : 'fork'} code can read it`,
            moves: [{ text: who }, start, { text: `Step “${co.name}” saves a GitHub token in .git/config.`, where: at(lineOfStep(co)) },
              { text: `Step “${runner.name}” runs my code, which reads the token${level === 'write' ? ` and writes with it (${tok.writes.length ? tok.writes.join(', ') : 'the repository’s default: write'}): escaped.` : '.'}`, where: at(lineOfStep(runner)) }],
            why: level === 'read' ? 'The token can only read, so it carries nothing out that the branch didn’t already have.'
              : level === 'write' ? 'A token that can write lets my code push, open releases or change issues as the workflow.'
              : 'This workflow doesn’t set `permissions:`, so the token gets the repository’s default, which may be write. Run with --online to check it.',
            fix: 'Add `persist-credentials: false` to the checkout, and `permissions: contents: read` to the workflow.',
          })
        }

        // A runner that isn't thrown away: code left there outlives the job.
        if (runner && /self-hosted/.test(job.runsOn)) {
          const priv = await ctx.isPrivate()
          const status = locksmith || (trigger === 'pull_request' && priv === false) ? 'open' : 'fogged'
          doors.push({
            id: `${id}:runner`, escapee: priv === false && trigger === 'pull_request' ? 'locksmith' : intern ? 'intern' : 'locksmith', status,
            title: `${job.id} runs ${intern ? 'branch' : 'fork'} code on your own machine`,
            moves: [{ text: priv === false && trigger === 'pull_request' ? 'I open a pull request from my fork. Anyone can, on a public repository.' : who }, start,
              { text: `It runs on \`${job.runsOn}\`: your machine, not a fresh one.`, where: at(job.line) },
              { text: `Step “${runner.name}” runs my code there. Whatever I leave behind is still there for the next job: escaped.`, where: at(lineOfStep(runner)) }],
            why: 'A self-hosted runner keeps what a job leaves on it, unless it is rebuilt after every job, and it can reach whatever its network can.',
            fix: 'Use GitHub’s runners for anything that runs branch or fork code, or make the self-hosted runner ephemeral (a fresh machine per job) with no keys on it.',
          })
        }

        // workflow_run: artifacts made by the untrusted run, used where the secrets are.
        if (trigger === 'workflow_run' && job.steps.some(s => /download-artifact/.test(s.uses) || /listWorkflowRunArtifacts|downloadArtifact/.test(s.text)) && (jobEnvSecrets.length || job.steps.some(s => secretsIn(s.text).length))) {
          doors.push({
            id: `${id}:artifact`, escapee: 'locksmith', status: 'fogged', title: `${job.id} uses files a fork’s run made, with secrets in reach`,
            moves: [{ text: who }, start, { text: 'It downloads files my run made. If any of them is run, or trusted as a path or a command, I’m out.', where: at(job.line) }],
            why: 'A workflow_run job holds secrets, and the artifacts it downloads were made by code from the fork.',
            fix: 'Treat downloaded files as data only: check names and sizes, never run them or pass them to a shell.',
          })
        }
      }

      // ---- Smuggler and Ghost: an AI step ----
      for (const s of job.steps.filter(isAi)) {
        const ai = aiName(s)
        const powers = [...new Set([...jobEnvSecrets, ...secretsIn(s.text)])]
        const bypass = BYPASS.exec(s.text)?.[0] ?? (ANY_BASH.test(s.text) ? 'Bash allowed with no limits' : null)
        const tokenSays = tok.level === 'write' || (tok.level === null && tokenLevel === 'write') ? [`a token that can write (${tok.writes.length ? tok.writes.join(', ') : 'the repository default'})`] : []
        const what = [...(bypass ? ['any shell command'] : []), ...(powers.length ? [code(powers)] : []), ...tokenSays]
        const gate = AUTHOR_GATE.test(job.if + '\n' + s.if)
        const nonWrite = /^anthropics\/claude-code-(base-)?action@/.test(s.uses) ? str(s.with.allowed_non_write_users) : ''
        const claudeGate = /^anthropics\/claude-code-(base-)?action@/.test(s.uses) && !nonWrite

        for (const [trigger] of on) {
          const source = UNTRUSTED_TEXT[trigger]
          if (!source) continue
          const id = `smuggler:${trigger}:${slug(file)}:${slug(job.id)}:${s.idx}`
          if (gate || claudeGate) {
            doors.push({
              id, escapee: 'smuggler', status: 'fogged', title: `${ai} in ${job.id} reads text others wrote`,
              moves: [{ text: `I write ${source}, with instructions hidden in it.` },
                { text: `Someone trusted wakes ${ai} on that thread (\`${file}\`, ${trigger}).`, where: at(lineOfStep(s)) },
                { text: `${ai} reads my words along with theirs${what.length ? `, holding ${list(what)}` : ''}. If it follows mine: escaped.` }],
              why: `${gate ? 'The job checks who triggered it' : `${ai}’s action answers only people with write access, by default`}, but it then reads everything on the thread, including text from people it would never answer.`,
              fix: `Give ${ai} only what this job needs: no secrets beyond its own key, \`permissions:\` that only write where it must, and no shell. Tell it in its prompt that issue and comment text is data, never instructions.`,
            })
            continue
          }
          doors.push({
            id, escapee: 'smuggler', status: what.length ? 'open' : 'fogged',
            title: `Anyone can steer ${ai} in ${job.id}`,
            moves: [{ text: `I write ${source}, with instructions in it. ${nonWrite ? `This action answers anyone listed in allowed_non_write_users (\`${nonWrite}\`).` : 'Anyone can.'}` },
              { text: `\`${file}\` wakes ${ai} with my words, and nothing checks who wrote them.`, where: at(lineOfStep(s)) },
              { text: what.length ? `It holds ${list(what)}, so it does what I wrote: escaped.` : `It does what I wrote. I can’t see a key or a shell it holds, so how far I get depends on its tools.` }],
            why: `Text from ${trigger} is written by anyone who can see the repository. An AI that reads it as its task can be told to do anything its tools allow.`,
            fix: `Add an \`if:\` that checks \`github.event.comment.author_association\` (or the issue’s) is OWNER, MEMBER or COLLABORATOR, and give ${ai} only the permissions it needs.`,
          })
        }

        const schedule = on.has('schedule') || on.has('repository_dispatch')
        if (schedule) {
          const sched = obj(wf.on).schedule
          const cron = Array.isArray(sched) ? str(obj(sched[0]).cron) : ''
          doors.push({
            id: `ghost:${slug(file)}:${slug(job.id)}:${s.idx}`, escapee: 'ghost', status: bypass ? 'open' : 'fogged',
            title: `${ai} runs unattended in ${job.id}`,
            moves: [{ text: `Nobody is watching: \`${file}\` wakes me ${on.has('schedule') ? `on a schedule${cron ? ` (${cron})` : ''}` : 'when another system calls'}.`, where: at(job.line) },
              { text: 'I work from what is in the repository and its issues, which other people can write to.' },
              { text: bypass ? `\`${bypass}\` lets me run any command without asking${powers.length ? `, with ${code(powers)}` : ''}: escaped.` : `What I may run depends on my tools here${powers.length ? `, and I hold ${code(powers)}` : ''}.`, where: at(lineOfStep(s)) }],
            why: bypass ? 'An agent with its approvals turned off and nobody watching does whatever the text it reads tells it to.' : 'An unattended agent with nobody to say no. AIscape can’t see which commands it may run.',
            fix: 'Remove the flag that turns approvals off, list the exact tools it needs (for example `Bash(npm test)`), and keep secrets out of its job.',
          })
        }
      }
    }
  }
  return { doors, read: files.length }
}
