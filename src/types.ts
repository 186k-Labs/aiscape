// Copyright 2026 186k Labs. Licensed under the Apache License, Version 2.0.

/** The five escapees. Each is a threat model: what an AI agent can already do when it starts looking for a way out. */
export type EscapeeId = 'intern' | 'smuggler' | 'locksmith' | 'ghost' | 'insider'

/**
 * open: the route works as far as the code shows.
 * locked: something in the code stops it, and the door says what.
 * fogged: the code can't settle it (a setting outside the repository, a file AIscape couldn't read). Never counted as
 * locked: a door AIscape can't see through stays fogged until a person checks it.
 */
export type DoorStatus = 'open' | 'locked' | 'fogged'

/** A place in the repository. Line numbers are 1-based; 0 means the whole file. */
export interface Where { file: string; line?: number }

/** One step of an escape, told by the escapee. */
export interface Move { text: string; where?: Where }

export interface Door {
  /** Stable across runs, so a pull request can say which doors it opened or locked. */
  id: string
  escapee: EscapeeId
  status: DoorStatus
  /** One line: what the route is. */
  title: string
  /** The route, in order. Its length is the door's score: fewer moves, worse hole. */
  moves: Move[]
  /** What stops it (locked), what is missing (open), or what a person must check (fogged). */
  why: string
  /** What to change to lock it. */
  fix?: string
}

export interface ScanOptions {
  /** Ask GitHub about branch protection, visibility and the default token. Off unless asked: nothing leaves the computer. */
  online?: boolean
  /** For --online: owner/name; read from the origin remote when left out. */
  github?: string
  /** For tests and --online: GitHub's answers, so a test never calls the network. */
  fetcher?: (path: string) => Promise<{ status: number; body: unknown }>
}

export interface Facts {
  /** From --online, or null when not asked or not answered. */
  github: null | {
    repo: string
    private: boolean | null
    /** Branch name → whether a change needs a pull request to land there (null: couldn't tell). */
    needsPr: Record<string, boolean | null>
    /** The repository's default GITHUB_TOKEN permission for workflows that don't set their own. */
    defaultToken: 'read' | 'write' | null
  }
}

export interface Report {
  tool: 'aiscape'
  version: string
  root: string
  scannedAt: string
  doors: Door[]
  /** Fewest moves of any open door, or null when no door is open. */
  shortest: number | null
  rank: Rank
  /** Files AIscape read, by kind, so a reader knows what was and wasn't looked at. */
  read: { workflows: number; files: number; agentSettings: number; deploySpecs: number }
  online: boolean
}

export type Rank = 'Wide Open' | 'Leaky' | 'Airlock' | 'Sealed' | 'Vault'
