import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { digest, read, type Project } from './project.ts'
import { SHARED, sharedRun } from './baseline.ts'
import { openRun, type Run, type Shot } from './runs.ts'

type Tree = { id?: string; role?: string; text?: string; children?: Tree[] }
const normalized = (value: string) => value.normalize('NFKC').toLowerCase().trim().replace(/\s+/g, ' ')
function inspect(tree: Tree) {
  const tokens = new Set<string>()
  const actions = new Map<string, { label: string; id?: string }>()
  function visit(node: Tree) {
    // Android fixtures often append the same test ID to the app's package.
    if (node.id?.startsWith('com.android.systemui:id/')) return
    const id = node.id ? normalized(node.id).replace(/^[\w.]+:id\//, '') : undefined
    for (const text of [node.id, node.text, id]) if (text) tokens.add(normalized(text))
    const label = node.text || node.id
    if (
      label &&
      ['button', 'link', 'tab', 'switch', 'menuitem', 'checkbox', 'radio'].includes(
        normalized(node.role ?? ''),
      )
    )
      actions.set(normalized(label), { label, id })
    node.children?.forEach(visit)
  }
  visit(tree)
  return { tokens, actions }
}

export type Review = ReturnType<typeof compare>
export type Row = Review['rows'][number]
export function compare(p: Project, id?: string, baseline?: string) {
  return review(p, openRun(p, id), baseline)
}
export function compareShared(p: Project, filter: Parameters<typeof sharedRun>[1] = {}) {
  const shared = sharedRun(p, filter)
  if (!shared.run.shots.length)
    throw new Error('No shared captures for this selection. Run atlas baseline --import first.')
  return review(p, shared)
}
function review(p: Project, { run, dir }: { run: Run; dir: string }, baseline?: string) {
  const base = baseline === SHARED ? sharedRun(p) : baseline ? openRun(p, baseline) : undefined
  const rows = Object.entries(run.journeys).flatMap(([journey, { title, screens }]) =>
    screens.map((screen) => {
      const rule = p.rules[screen] ?? { checks: [], notes: [] }
      const matches = (s: Shot) => s.journey === journey && s.screen === screen
      // Shared journeys list only the profiles that support them and have a capture.
      const profiles =
        run.id === SHARED
          ? run.profiles.filter((k) => run.shots.some((s) => matches(s) && s.profile === k))
          : run.profiles
      const columns = profiles.map((profile) => {
        const shot = run.shots.find((s) => matches(s) && s.profile === profile)
        if (!shot) throw new Error('Incomplete capture. Missing ' + [journey, screen, profile].join('/'))
        const image = join(dir, shot.image),
          tree = join(dir, shot.tree)
        const { tokens, actions } = inspect(JSON.parse(read(tree)))
        const missing = rule.checks
          .filter(
            (r) =>
              (!r.profiles || r.profiles.includes(profile)) &&
              !r.any.some((t) => tokens.has(normalized(t))),
          )
          .map((r) => r.label)
        const earlier = base?.run.shots.find(
          (s) =>
            matches(s) &&
            s.profile === profile &&
            base.run.platforms[profile] === run.platforms[profile],
        )
        const prior = earlier && base ? join(base.dir, earlier.image) : undefined
        const changed = prior ? digest(readFileSync(image)) !== digest(readFileSync(prior)) : null
        return { ...shot, image, tree, missing, actions, tokens, prior, changed }
      })
      const labels = new Map(columns.flatMap((c) => Array.from(c.actions)))
      const checked = new Set(rule.checks.flatMap((c) => c.any.map(normalized)))
      // Native accessibility trees may expose a web button as a group with the same test ID.
      const differences = Array.from(labels).flatMap(([token, { label, id }]) => {
        if (checked.has(token) || (id && checked.has(id))) return []
        const seenOn = columns
          .filter((c) => c.actions.has(token) || (id && c.tokens.has(id)))
          .map((c) => c.profile)
        return seenOn.length === columns.length ? [] : [{ label, seenOn }]
      })
      return {
        journey,
        title,
        screen,
        notes: rule.notes,
        differences,
        captures: columns.map(({ actions, tokens, ...details }) => ({
          ...details,
          actions: [...actions.values()].map((a) => a.label),
        })),
      }
    }),
  )
  const all = rows.flatMap((row) => row.captures)
  return {
    id: run.id,
    project: run.project,
    created: run.created,
    git: run.git,
    profiles: run.profiles,
    catalog: run.catalog,
    platforms: run.platforms,
    partial: run.partial,
    dir,
    baseline,
    guidelines: p.config.guidelines,
    rows,
    missing: all.reduce((total, c) => total + c.missing.length, 0),
    differences: rows.reduce((total, r) => total + r.differences.length, 0),
    changed: all.filter((c) => c.changed).length,
    unmatched: base ? all.filter((c) => !c.prior).length : 0,
  }
}
