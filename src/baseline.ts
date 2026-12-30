import { execFileSync } from 'node:child_process'
import {
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { z } from 'zod'
import { atomic, lock, openRun, type Run, type Shot } from './runs.ts'
import { catalog, git, read, sourceProfiles, touches, type Project } from './project.ts'

// The newest merged capture of every journey on every profile. It belongs to the
// project rather than a checkout, so deleting a worktree never loses it.
export const SHARED = 'shared'

export interface Source {
  run: string
  commit: string
  branch: string | null
  dirty: boolean
  created: string
}
interface Entry extends Source {
  journey: string
  profile: string
  shots: Shot[]
}
interface Index {
  version: 1
  project: string
  entries: Record<string, Entry>
}
interface Filter {
  module?: string
  journey?: string
  profile?: string
}
type Candidate = Entry & { dir: string }

export const baselineDir = (p: Project) => join(p.home, 'projects', p.config.project, 'baseline')
const key = (journey: string, profile: string) => journey + '/' + profile

function load(p: Project): Index {
  const file = join(baselineDir(p), 'baseline.json')
  if (!existsSync(file)) return { version: 1, project: p.config.project, entries: {} }
  const index: Index = JSON.parse(read(file))
  if (index.version !== 1 || index.project !== p.config.project)
    throw new Error('Unsupported shared baseline ' + file)
  return index
}

function merged(p: Project, commit: string) {
  const reachable = (ref: string) => {
    try {
      git(p.root, 'merge-base', '--is-ancestor', ref, 'HEAD')
      return true
    } catch {
      return false
    }
  }
  if (reachable(commit)) return true
  // A release merge can sit on another branch while holding exactly the same files as a
  // commit in this one.
  const [tree, ...parents] = git(p.root, 'show', '-s', '--format=%T %P', commit).split(' ')
  return (
    parents.length > 1 &&
    parents.some((ref) => git(p.root, 'rev-parse', ref + '^{tree}') === tree && reachable(ref))
  )
}

// Resolve each commit once. Hundreds of captures usually share a few revisions.
function history(p: Project) {
  const dates = new Map<string, number | undefined>()
  return (commit: string) => {
    if (!dates.has(commit)) {
      let date: number | undefined
      try {
        if (!merged(p, commit)) throw new Error('Unmerged')
        date = Number(git(p.root, 'show', '-s', '--format=%ct', commit))
      } catch {
        // Unmerged or no longer present in this repository.
      }
      dates.set(commit, date)
    }
    return dates.get(commit)
  }
}

type Captured = Pick<Run, 'id' | 'created' | 'git' | 'profiles' | 'journeys' | 'shots'>
function candidates(p: Project, dir: string, run: Captured): Candidate[] {
  const commit = run.git.commit
  if (!commit) return []
  return run.profiles.flatMap((profile) =>
    Object.keys(run.journeys).flatMap((journey) => {
      const current = p.config.journeys[journey]
      if (!current || !(current.profiles ?? p.profiles).includes(profile)) return []
      const shots = current.screens.flatMap((screen) =>
        run.shots.filter((s) => s.journey === journey && s.profile === profile && s.screen === screen),
      )
      // The journey may have gained, lost or renamed a state since this capture.
      if (
        shots.length !== current.screens.length ||
        run.journeys[journey].screens.join() !== current.screens.join() ||
        shots.some((s) => !existsSync(join(dir, s.image)) || !existsSync(join(dir, s.tree)))
      )
        return []
      const { branch, dirty } = run.git
      return [
        {
          journey,
          profile,
          shots,
          dir,
          run: run.id,
          commit,
          branch,
          dirty: !!dirty,
          created: run.created,
        },
      ]
    }),
  )
}

function store(p: Project, found: Candidate[]) {
  const root = baselineDir(p)
  mkdirSync(root, { recursive: true })
  const release = lock(p.home, 'baseline-' + root)
  try {
    const index = load(p)
    const date = history(p)
    // A clean capture always beats one with uncommitted changes. Then the newest
    // revision wins, because an old branch can be captured late.
    const rank = (e: Entry) => [e.dirty ? 0 : 1, date(e.commit) ?? 0, Date.parse(e.created)]
    const newer = (a: Entry, b: Entry) => {
      const [left, right] = [rank(a), rank(b)]
      const i = left.findIndex((value, n) => value !== right[n])
      return i >= 0 && left[i] > right[i]
    }
    const winners = new Map<string, Candidate>()
    let unmerged = 0
    for (const item of found) {
      if (date(item.commit) === undefined) {
        unmerged++
        continue
      }
      const id = key(item.journey, item.profile)
      const existing = winners.get(id) ?? index.entries[id]
      if (!existing || newer(item, existing)) winners.set(id, item)
    }
    for (const [id, { dir, ...entry }] of winners) {
      const target = join('shots', entry.profile, entry.journey, entry.run)
      mkdirSync(join(root, target), { recursive: true })
      index.entries[id] = {
        ...entry,
        shots: entry.shots.map((shot) => {
          const image = join(target, shot.screen + '.webp'),
            tree = join(target, shot.screen + '.json')
          copyFileSync(join(dir, shot.image), join(root, image))
          copyFileSync(join(dir, shot.tree), join(root, tree))
          return { ...shot, image, tree }
        }),
      }
    }
    atomic(join(root, 'baseline.json'), JSON.stringify(index, null, 2))
    // Remove replaced captures only after the index stops referring to them.
    for (const { profile, journey, run } of winners.values()) {
      const parent = join(root, 'shots', profile, journey)
      for (const old of readdirSync(parent))
        if (old !== run) rmSync(join(parent, old), { recursive: true })
    }
    return { updated: [...winners.keys()].sort(), unmerged }
  } finally {
    release()
  }
}

/** Add completed captures from this checkout. */
export function updateBaseline(p: Project, ids: string[]) {
  const date = history(p)
  const found = ids.flatMap((id) => {
    const { dir, run } = openRun(p, id)
    if (!run.git.commit || run.git.dirty)
      throw new Error('Commit the changes and capture again before sharing ' + id)
    if (date(run.git.commit) === undefined)
      throw new Error('Merge ' + run.git.commit.slice(0, 8) + ' into this branch before sharing ' + id)
    const items = candidates(p, dir, run)
    if (!items.length) throw new Error('No journeys in ' + id + ' match the current catalog.')
    return items
  })
  return { ...store(p, found), ...baselineStatus(p) }
}

/** Collect the best captures from every checkout on this computer, deleted ones included. */
export function importBaseline(p: Project) {
  const parent = join(p.home, 'projects', p.config.project)
  const found: Candidate[] = []
  let runs = 0
  for (const workspace of existsSync(parent) ? readdirSync(parent) : []) {
    const dir = join(parent, workspace, 'runs')
    if (!existsSync(dir)) continue
    for (const id of readdirSync(dir)) {
      const file = join(dir, id, 'run.json')
      if (!existsSync(file)) continue
      const run: Run = JSON.parse(read(file))
      if (run.project !== p.config.project) continue
      runs++
      found.push(...candidates(p, join(dir, id), run))
    }
  }
  return { runs, ...store(p, found), ...baselineStatus(p) }
}

// A bundle comes from another computer. Names become paths, so accept plain ones only.
const name = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]*$/)
const size = z.number().int().positive()
const bundle = z.object({
  version: z.literal(1),
  project: z.string(),
  entries: z.record(
    z.string(),
    z.object({
      journey: name,
      profile: name,
      run: name,
      commit: z.string().regex(/^[a-f0-9]{40,64}$/),
      branch: z.string(),
      dirty: z.boolean(),
      created: z.iso.datetime(),
      shots: z.array(z.object({ screen: name, width: size, height: size })).min(1),
    }),
  ),
})

/** Write the clean shared captures to one file for another computer. */
export function exportBaseline(p: Project, file: string, filter: Filter = {}) {
  const root = baselineDir(p)
  const { run } = sharedRun(p, filter)
  const wanted = new Set(run.shots.filter((s) => !s.source!.dirty).map((s) => key(s.journey, s.profile)))
  if (!wanted.size) throw new Error('No clean shared captures to export.')
  const index = load(p)
  index.entries = Object.fromEntries(Object.entries(index.entries).filter(([id]) => wanted.has(id)))
  const tmp = mkdtempSync(join(tmpdir(), 'atlas-bundle-'))
  try {
    writeFileSync(join(tmp, 'baseline.json'), JSON.stringify(index))
    const out = resolve(file)
    const shots = Object.values(index.entries).map((e) => join('shots', e.profile, e.journey, e.run))
    execFileSync('tar', ['-czf', out, '-C', tmp, 'baseline.json', '-C', root, ...shots], {
      // Leave macOS metadata files out of the archive.
      env: { ...process.env, COPYFILE_DISABLE: '1' },
      stdio: ['ignore', 'ignore', 'pipe'],
    })
    return { file: out, captured: wanted.size, bytes: lstatSync(out).size }
  } finally {
    rmSync(tmp, { recursive: true, force: true })
  }
}

/** Add the captures of an exported file. The usual ranking decides which ones to keep. */
export function mergeBundle(p: Project, file: string) {
  const tmp = mkdtempSync(join(tmpdir(), 'atlas-bundle-'))
  try {
    execFileSync('tar', ['-xzf', resolve(file), '-C', tmp], { stdio: ['ignore', 'ignore', 'pipe'] })
    const plain = (path: string) => lstatSync(join(tmp, path), { throwIfNoEntry: false })?.isFile()
    if (!plain('baseline.json')) throw new Error('Not an exported baseline: ' + file)
    const index = bundle.parse(JSON.parse(read(join(tmp, 'baseline.json'))))
    if (index.project !== p.config.project)
      throw new Error('This baseline belongs to ' + index.project + ', not ' + p.config.project + '.')
    const found = Object.values(index.entries).flatMap((e) => {
      const { journey, profile, commit, branch, dirty, created } = e
      const shots = e.shots.map((s) => {
        const path = join('shots', profile, journey, e.run, s.screen)
        return { ...s, journey, profile, image: path + '.webp', tree: path + '.json' }
      })
      if (shots.some((s) => !plain(s.image) || !plain(s.tree)))
        throw new Error('Incomplete capture ' + key(journey, profile) + ' in ' + file)
      return candidates(p, tmp, {
        id: e.run,
        created,
        git: { commit, branch, dirty },
        profiles: [profile],
        journeys: { [journey]: { title: journey, screens: shots.map((s) => s.screen) } },
        shots,
      })
    })
    return { ...store(p, found), ...baselineStatus(p) }
  } finally {
    rmSync(tmp, { recursive: true, force: true })
  }
}

/** A run-shaped view of the shared captures. Journeys can have fewer profiles than the run. */
export function sharedRun(p: Project, filter: Filter = {}) {
  const dir = baselineDir(p)
  const { entries } = load(p)
  const paths = new Map<string, string[] | undefined>()
  const changes = (commit: string) => {
    if (!paths.has(commit)) {
      let files: string[] | undefined
      try {
        files = git(p.root, 'diff', '--relative', '--no-renames', '--name-only', '-z', commit, 'HEAD')
          .split('\0')
          .filter((file) => file && !file.startsWith('.atlas/'))
      } catch {
        // The revision is not in this clone, so its age cannot be checked.
      }
      paths.set(commit, files)
    }
    return paths.get(commit)
  }
  const { journeys } = catalog(p, filter)
  const missing: string[] = []
  const shots = journeys.flatMap((j) =>
    j.targets.flatMap(({ profile }) => {
      const id = key(j.id, profile)
      const entry = entries[id]
      if (!entry || entry.shots.map((s) => s.screen).join() !== j.screens.join()) {
        missing.push(id)
        return []
      }
      const { run, commit, branch, dirty, created } = entry
      const files = changes(commit)
      // Without declared sources any change could affect the journey.
      const outdated =
        !files ||
        files.some(
          (f) =>
            !j.sources.length ||
            ([...j.sources, ...p.config.shared].some((s) => touches(f, s)) &&
              (dirty || sourceProfiles(p, f).includes(profile))),
        )
      return entry.shots.map((s) => ({
        ...s,
        source: { run, commit, branch, dirty, created, outdated },
      }))
    }),
  )
  const profiles = p.profiles.filter((k) => shots.some((s) => s.profile === k))
  const captured = journeys.filter((j) => shots.some((s) => s.journey === j.id))
  const run: Run = {
    id: SHARED,
    project: p.config.project,
    workspace: SHARED,
    created:
      shots
        .map((s) => s.source.created)
        .sort()
        .at(-1) ?? '',
    git: { commit: null, branch: null, dirty: null },
    profiles,
    platforms: Object.fromEntries(profiles.map((k) => [k, p.config.profiles[k].platform])),
    journeys: Object.fromEntries(captured.map((j) => [j.id, { title: j.title, screens: j.screens }])),
    partial: !!missing.length,
    shots,
  }
  return { dir, run, missing }
}

export function baselineStatus(p: Project, filter: Filter = {}) {
  const { dir, run, missing } = sharedRun(p, filter)
  const captured = new Map(run.shots.map((s) => [key(s.journey, s.profile), s.source!]))
  const list = (test: (s: Source & { outdated: boolean }) => boolean) =>
    [...captured].filter(([, source]) => test(source)).map(([id]) => id)
  const outdated = list((s) => s.outdated)
  return {
    dir,
    captured: captured.size,
    screenshots: run.shots.length,
    current: captured.size - outdated.length,
    outdated,
    uncommitted: list((s) => s.dirty),
    missing,
  }
}
