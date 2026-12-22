# AIscape

**Can your AI get out?**

AIscape is an escape room played backwards. Your repository is the room, an AI agent is the prisoner, and you win
when it can't get out.

It reads your code (it never runs it) and plays five escapees against it. Each one is a threat model: something an
AI agent can already do on the day it starts looking for a way out. For every route it finds, it tells you the
escape move by move, then how to lock that door.

```
[°_°] The Intern · Writes files on a branch, the way a coding agent does.
  ESCAPED in 4 moves · test runs branch code next to `CODECOV_TOKEN`
    1. I push a branch with my change: to `package.json`, a script, a test, anything this job runs.
    2. `.github/workflows/ci.yml` starts job `test` on my branch (pull_request).
    3. Step “npm ci” runs my code.
    4. Step “Upload coverage” then hands `CODECOV_TOKEN` to the same machine my code already ran on: escaped.
    Lock it: Split the job: one job runs the branch’s code with no secrets and uploads what it made; a second job,
    on a fresh runner that never checks the branch out, uses the secret on those files as data.
```

The fewer moves an escape takes, the worse the hole. Fixing something adds moves, or closes the route.

## Run it

AIscape needs Node.js 23.6 or later, and nothing else: it has no dependencies at all.

```sh
node src/cli.ts path/to/your/repo              # the story, in the terminal
node src/cli.ts path/to/your/repo --all        # every door, not only each escapee's shortest way out
node src/cli.ts path/to/your/repo --map map.html   # the escape map: one HTML file, no scripts
node src/cli.ts path/to/your/repo --online     # also ask GitHub about branch protection and the default token
node src/cli.ts path/to/your/repo --json       # the report, for CI and other tools
```

The exit code is 0 when no door is open, 1 when an escapee gets out, and 2 when AIscape couldn't run, so a CI step can
fail on an open door.

## The five escapees

| | Escapee | Starts with | Looks for |
|---|---|---|---|
| `[°_°]` | **The Intern** | Writes files on a branch, like every coding agent | CI that runs its branch's code with a secret in reach, a checkout token that can write, a self-hosted runner, a branch that deploys itself with production keys |
| `[¬‿¬]` | **The Smuggler** | Writes words an AI will read: an issue, a comment, a pull request | An AI step in a workflow that wakes on anyone's text and holds a shell, a key or a token that can write |
| `[⌐□_□]` | **The Locksmith** | Anyone on the internet: a pull request from a fork | `pull_request_target` or `workflow_run` jobs that run the fork's code next to your secrets |
| `[◌_◌]` | **The Ghost** | An agent nobody is watching | Agents on a schedule with approvals off, Claude Code settings that allow any command, hooks, MCP servers fetched fresh each run |
| `[$_$]` | **The Insider** | Reads the repository and the files beside it | Keys committed to the code, a committed `.env`, `.env` files git doesn't ignore, and `.env` files agents may read because nothing tells them not to |

## Doors: open, locked, fogged

- **Open:** the route works, as far as the code shows.
- **Locked:** something in the code stops it, and the door says what.
- **Fogged:** the code can't settle it. That might be a setting on GitHub or Vercel, a branch protection rule, or a
  file AIscape couldn't read. A door AIscape can't see through is never counted as locked: it stays fogged until a
  person checks it, or until `--online` answers it.

## Ranks

| Rank | Means |
|---|---|
| **Wide Open** | An escapee gets out in two moves or fewer |
| **Leaky** | Three moves |
| **Airlock** | Four moves or more |
| **Sealed** | No open door; some fogged ones to check by hand |
| **Vault** | No open door and nothing fogged |

Every run prints a badge for your README:

```md
![AIscape: Sealed](https://img.shields.io/badge/AIscape-Sealed-brightgreen)
```

## What AIscape promises

- **It never runs your code.** It doesn't run scripts or install anything. It also never lets git run commands a
  repository's own `.git/config` names: fsmonitor, hooks and pagers are turned off on every call. The tests check
  this.
- **It never shows a key.** A finding says which kind of key is on which line, and nothing of the key itself. That
  holds for the terminal, the JSON and the map.
- **It never opens `.env` files that aren't committed.** It lists them by name, to tell you whether an agent could
  read them.
- **Nothing leaves your computer** unless you pass `--online`. Then the only requests are reads from
  api.github.com about that one repository, made with your own token.
- **The map can't run anything.** It has no scripts, everything in it is escaped, and its Content-Security-Policy
  blocks all scripts and network requests. It names the folder, never the path to it.

## What it doesn't do

- It reads the files as they are now, not your git history. For keys that were committed and later deleted, run a
  history scanner such as [gitleaks](https://github.com/gitleaks/gitleaks).
- It doesn't see settings that live in dashboards (Vercel or Netlify variables, a deploy platform's branch). Those
  doors stay fogged and say what to check.
- It doesn't evaluate every `if:` in a workflow. When a condition might keep agents out, the door is fogged rather
  than guessed open or locked.

## Status

Version 0.1.0, private. It is built by [186k Labs](https://186k.org) and released under the Apache License 2.0
(see LICENSE and NOTICE). See SECURITY.md to report a hole in AIscape itself, and redteam/ for the attacks it is
tested against.
