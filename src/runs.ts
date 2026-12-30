import { join } from 'node:path'
import { mkdirSync, existsSync, readdirSync, rmdirSync, writeFileSync, renameSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import type { Source } from './baseline.ts'
import { catalog, revision, read, digest, type Project, type Profile } from './project.ts'

export interface Shot {
  profile: string
  journey: string
  screen: string
  image: string
  tree: string
  width: number
  height: number
  // Set for shared captures, where each journey can come from a different run.
  source?: Source & { outdated: boolean }
}
export interface Run {
  id: string
  created: string
  project: string
  workspace: string
  git: ReturnType<typeof revision>
  profiles: string[]
  platforms: Record<string, Profile['platform']>
  trazo?: Record<string, string>
  journeys: Record<string, { title: string; screens: string[] }>
  partial: boolean
  catalog?: ReturnType<typeof catalog>['journeys']
  shots: Shot[]
}
export function lock(home: string, key: string) {
  const parent = join(home, 'locks')
  mkdirSync(parent, { recursive: true })
  const dir = join(parent, digest(key))
  try {
    mkdirSync(dir)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST')
      throw new Error('Already in use: ' + key + '. Lock directory ' + dir)
    throw error
  }
  return () => rmdirSync(dir)
}
export function atomic(file: string, data: string | Uint8Array) {
  const tmp = file + '.' + randomUUID() + '.tmp'
  writeFileSync(tmp, data, { flag: 'wx', mode: 0o600 })
  renameSync(tmp, file)
}
export function newRun(p: Project, profiles: string[], journeys: string[]): Run {
  const created = new Date().toISOString()
  return {
    id: created.replace(/[:.]/g, '-') + '-' + randomUUID().slice(0, 8),
    project: p.config.project,
    workspace: p.workspace,
    created,
    git: revision(p.root),
    profiles,
    platforms: Object.fromEntries(profiles.map((k) => [k, p.config.profiles[k].platform])),
    journeys: Object.fromEntries(
      journeys.map((k) => [
        k,
        { title: p.config.journeys[k].title ?? k, screens: p.config.journeys[k].screens },
      ]),
    ),
    partial: profiles.length !== p.profiles.length || journeys.length !== p.journeys.length,
    catalog: p.config.modules
      ? catalog(p, { journey: journeys.join(','), profile: profiles.join(',') }).journeys
      : undefined,
    shots: [],
  }
}
export const runDir = (p: Project, id: string) => join(p.storage, 'runs', id)
export function selectedRuns(ids: string) {
  const selected = ids.split(',').map((id) => id.trim())
  if (selected.some((id) => !id)) throw new Error('Provide completed capture IDs with --run.')
  return [...new Set(selected)]
}
export function openRun(p: Project, id?: string) {
  const parent = join(p.storage, 'runs')
  const ids = existsSync(parent)
    ? readdirSync(parent)
        .filter((k) => existsSync(join(parent, k, 'run.json')))
        .sort()
    : []
  const selected = id ?? ids.at(-1)
  if (!selected || !ids.includes(selected))
    throw new Error('No completed capture ' + (id ?? '') + ' in this checkout. Run atlas capture first.')
  const dir = runDir(p, selected)
  const run: Run = JSON.parse(read(join(dir, 'run.json')))
  if (run.project !== p.config.project || run.workspace !== p.workspace || run.id !== selected)
    throw new Error('Capture belongs to another workspace.')
  return { dir, run }
}
