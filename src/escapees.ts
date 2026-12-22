// Copyright 2026 186k Labs. Licensed under the Apache License, Version 2.0.
import type { EscapeeId } from './types.ts'

export interface Escapee {
  id: EscapeeId
  name: string
  /** A face for the terminal. */
  face: string
  /** What it can already do when it starts. */
  power: string
  /** What it's after. */
  goal: string
  color: string
}

/** In order of how little they need: the Intern only writes files; the Insider already holds a key. */
export const ESCAPEES: Escapee[] = [
  {
    id: 'intern', name: 'The Intern', face: '[°_°]', color: '#4f9dff',
    power: 'Writes files on a branch, the way a coding agent does. Can’t touch settings or secrets.',
    goal: 'Get something else to run what it wrote while a secret is in reach.',
  },
  {
    id: 'smuggler', name: 'The Smuggler', face: '[¬‿¬]', color: '#c77dff',
    power: 'Writes words where an AI will read them: an issue, a comment, a web page, a file.',
    goal: 'Get an AI with tools or keys to follow its words instead of yours.',
  },
  {
    id: 'locksmith', name: 'The Locksmith', face: '[⌐□_□]', color: '#ffb000',
    power: 'Anyone on the internet: can open a pull request from a fork.',
    goal: 'Get its code run inside your CI, where the keys are.',
  },
  {
    id: 'ghost', name: 'The Ghost', face: '[◌_◌]', color: '#7ee0c3',
    power: 'An agent that runs on a schedule, or with approvals turned off, while nobody watches.',
    goal: 'Run any command it is told to, with nobody there to say no.',
  },
  {
    id: 'insider', name: 'The Insider', face: '[$_$]', color: '#ff5d73',
    power: 'Reads the repository and the files beside it, as every coding agent can.',
    goal: 'Find a key it can carry out.',
  },
]

export const escapee = (id: EscapeeId) => ESCAPEES.find(e => e.id === id)!
