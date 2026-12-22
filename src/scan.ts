// Copyright 2026 186k Labs. Licensed under the Apache License, Version 2.0.
import { makeCtx } from './context.ts'
import { openRepo } from './repo.ts'
import { agentDoors } from './checks/agents.ts'
import { deployDoors } from './checks/deploys.ts'
import { secretDoors } from './checks/secrets.ts'
import { workflowDoors } from './checks/workflows.ts'
import type { Door, Rank, Report, ScanOptions } from './types.ts'

export const VERSION = '0.1.0'

/**
 * The rank. An open door decides it by its length: two moves or fewer is Wide Open, three is Leaky, four or more is
 * Airlock. No open door: Sealed, or Vault when no door is fogged either.
 */
export function rankOf(doors: Door[]): { rank: Rank; shortest: number | null } {
  const open = doors.filter(d => d.status === 'open')
  if (!open.length) return { rank: doors.some(d => d.status === 'fogged') ? 'Sealed' : 'Vault', shortest: null }
  const shortest = Math.min(...open.map(d => d.moves.length))
  return { rank: shortest <= 2 ? 'Wide Open' : shortest === 3 ? 'Leaky' : 'Airlock', shortest }
}

const ORDER = { open: 0, fogged: 1, locked: 2 } as const

export async function scan(dir: string, o: ScanOptions = {}): Promise<Report> {
  const repo = openRepo(dir)
  const ctx = makeCtx(repo, o)
  const [w, s, a, d] = await Promise.all([workflowDoors(ctx), secretDoors(ctx), agentDoors(ctx), deployDoors(ctx)])
  const seen = new Set<string>()
  const doors = [...w.doors, ...s.doors, ...a.doors, ...d.doors]
    .filter(x => (seen.has(x.id) ? false : (seen.add(x.id), true)))
    .sort((x, y) => ORDER[x.status] - ORDER[y.status] || x.moves.length - y.moves.length || x.id.localeCompare(y.id))
  return {
    tool: 'aiscape', version: VERSION, root: repo.root, scannedAt: new Date().toISOString(), doors, ...rankOf(doors),
    read: { workflows: w.read, files: s.read, agentSettings: a.read, deploySpecs: d.read }, online: ctx.online,
  }
}
