import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { SceneGraph, type SceneNode } from '@open-pencil/scene-graph'
import { createConnector } from '@open-pencil/scene-graph/connectors'
import { exportFigFile } from '@open-pencil/core/io/formats/fig'
import { atomic, lock } from '../runs.ts'
import { digest, read, select, type Project } from '../project.ts'
import { SHARED, sharedRun } from '../baseline.ts'
import { compareShared, type Review, type Row } from '../compare.ts'

function profileName(id: string) {
  if (id === 'ios') return 'iOS'
  return id[0].toUpperCase() + id.slice(1).replaceAll('-', ' ')
}

type Tile = Row['captures'][number]
const size = (shot: Tile) => {
  const scale = Math.min(740 / shot.width, 650 / shot.height)
  return { width: Math.round(shot.width * scale), height: Math.round(shot.height * scale) }
}
function label(g: SceneGraph, text: string, x: number, y: number, fontSize: number, alert = false) {
  const color = alert ? { r: 0.76, g: 0.31, b: 0.06, a: 1 } : { r: 0.08, g: 0.24, b: 0.21, a: 1 }
  g.createNode('TEXT', g.getPages()[0].id, {
    name: text,
    x,
    y,
    text,
    width: Math.max(fontSize * text.length, 100),
    height: fontSize * 1.6,
    fontSize,
    fontWeight: 600,
    textAutoResize: 'WIDTH_AND_HEIGHT',
    fills: [{ type: 'SOLID', color, opacity: 1, visible: true }],
  })
}
function tile(g: SceneGraph, shot: Tile, x: number, y: number) {
  const data = readFileSync(shot.image)
  const hash = createHash('sha1').update(data).digest('hex')
  g.images.set(hash, data)
  return g.createNode('RECTANGLE', g.getPages()[0].id, {
    name: [shot.journey, shot.screen, shot.profile].join(' / '),
    x,
    y,
    ...size(shot),
    fills: [
      {
        type: 'IMAGE',
        imageHash: hash,
        imageScaleMode: 'FIT',
        color: { r: 1, g: 1, b: 1, a: 1 },
        opacity: 1,
        visible: true,
      },
    ],
  })
}

type Layout = 'journeys' | 'parity'
// Raise this when the drawing changes, so shared boards are rebuilt.
const LAYOUT = 1

function section(g: SceneGraph, r: Review, layout: Layout, top: number) {
  const page = g.getPages()[0]
  label(g, r.project + '   /   ' + page.name, 0, top, 38)
  label(
    g,
    (r.id === SHARED
      ? 'Latest shared captures   ·   ' + r.created.slice(0, 10)
      : r.id + '   ·   ' + (r.git.commit?.slice(0, 8) ?? 'local')) +
      (r.git.dirty ? '   ·   uncommitted changes' : '') +
      (r.partial ? (r.id === SHARED ? '   ·   some captures missing' : '   ·   partial capture') : ''),
    0,
    top + 60,
    18,
  )
  let y = top + 135
  const caption = (shot: Tile) => {
    if (!shot.source) return ''
    const { commit, dirty, outdated } = shot.source
    return (
      '   ·   ' +
      commit.slice(0, 8) +
      (dirty ? '   ·   uncommitted changes' : '') +
      (outdated ? '   ·   may be outdated' : '')
    )
  }
  if (layout === 'journeys') {
    for (const journey of new Set(r.rows.map((row) => row.journey))) {
      const rows = r.rows.filter((row) => row.journey === journey)
      label(g, rows[0].title, 0, y, 32)
      y += 65
      for (const profile of r.profiles) {
        if (!rows.some((row) => row.captures.some((c) => c.profile === profile))) continue
        let x = 0,
          height = 0,
          last: SceneNode | undefined
        for (const row of rows) {
          const shot = row.captures.find((c) => c.profile === profile)!
          label(g, profileName(profile) + '   /   ' + row.screen, x, y, 20)
          if (shot.source) label(g, caption(shot).slice(7), x, y + 24, 12, shot.source.outdated)
          const next = tile(g, shot, x, y + 44)
          if (last)
            createConnector(g, page.id, {
              start: {
                nodeId: last.id,
                magnet: 'RIGHT',
                position: { x: last.width, y: last.height / 2 },
              },
              end: { nodeId: next.id, magnet: 'LEFT', position: { x: 0, y: next.height / 2 } },
              endCap: 'ARROW_LINES',
            })
          last = next
          height = Math.max(height, next.height)
          x += next.width + 155
        }
        y += height + 136
      }
      y += 40
    }
  } else {
    const widths = r.profiles.map((profile) =>
      Math.max(
        330,
        ...r.rows.flatMap((row) =>
          row.captures.filter((c) => c.profile === profile).map((c) => size(c).width),
        ),
      ),
    )
    for (const row of r.rows) {
      label(g, row.title + '   /   ' + row.screen, 0, y, 30)
      let x = 0,
        height = 0
      for (const [index, profile] of r.profiles.entries()) {
        const shot = row.captures.find((c) => c.profile === profile)
        if (!shot) {
          // Keep each platform in its own column when one has no capture.
          x += widths[index] + 72
          continue
        }
        const platform = r.platforms[shot.profile]
        const heading =
          shot.profile === platform
            ? profileName(platform)
            : profileName(shot.profile) + '   ·   ' + profileName(platform)
        label(g, heading, x, y + 60, 20)
        if (shot.source) label(g, caption(shot).slice(7), x, y + 84, 12, shot.source.outdated)
        const node = tile(g, shot, x, y + 100)
        shot.missing.forEach((s, i) =>
          label(g, 'Check for ' + s, x, y + node.height + 115 + i * 30, 17, true),
        )
        x += widths[index] + 72
        height = Math.max(height, node.height + shot.missing.length * 30)
      }
      y += height + 155
      for (const diff of row.differences) {
        label(g, diff.label + '   ·   seen on ' + diff.seenOn.join(', '), 0, y, 18, true)
        y += 32
      }
      y += 65
    }
  }
  return y
}

async function board(runs: Review[], layout: Layout) {
  const g = new SceneGraph()
  g.documentKind = 'board'
  g.getPages()[0].name = layout === 'journeys' ? 'User journeys' : 'Platform parity'
  let top = 0
  for (const r of runs) top = section(g, r, layout, top) + 100
  return exportFigFile(g)
}

async function explore(p: Project, file: string) {
  if (existsSync(file)) return
  const g = new SceneGraph()
  g.getPages()[0].name = 'Exploration'
  label(g, p.config.project + '   /   Exploration', 0, 0, 32)
  writeFileSync(file, await exportFigFile(g), { flag: 'wx' })
}

export async function sync(p: Project, input: Review | Review[], out?: string) {
  const runs = Array.isArray(input) ? input : [input]
  if (!runs.length) throw new Error('Select at least one completed capture.')
  const ids = runs.map((r) => r.id)
  const id = runs.length === 1 ? ids[0] : 'group-' + digest(JSON.stringify(ids)).slice(0, 16)
  const parent = out ? resolve(out) : p.design
  const release = lock(p.home, 'design-' + parent)
  try {
    let dir = parent
    const record = '.atlas-boards.json'
    if (!out && (runs.length > 1 || runs[0].partial)) dir = join(parent, 'runs', id)
    else if (
      !out &&
      existsSync(join(parent, record)) &&
      JSON.parse(read(join(parent, record))).workspace !== p.workspace
    )
      dir = join(parent, 'worktrees', p.workspace)
    mkdirSync(dir, { recursive: true })
    const meta = join(dir, record)
    const previous = existsSync(meta) ? JSON.parse(read(meta)) : undefined
    const journeys = join(dir, 'journeys.jam'),
      parity = join(dir, 'parity.jam')
    const exploration = join(parent, 'exploration.fig')
    const check = () => {
      for (const [name, file] of Object.entries({ journeys, parity })) {
        if (
          existsSync(file) &&
          (previous?.workspace !== p.workspace || previous?.[name] !== digest(readFileSync(file)))
        )
          throw new Error(
            'Keeping existing or edited file ' + file + '. Choose a new directory with --out.',
          )
      }
    }
    check()
    const first = await board(runs, 'journeys'),
      second = await board(runs, 'parity')
    await explore(p, exploration)
    check()
    atomic(journeys, first)
    atomic(parity, second)
    atomic(
      meta,
      JSON.stringify({
        id,
        ids,
        workspace: p.workspace,
        journeys: digest(first),
        parity: digest(second),
      }),
    )
    return { id, ids, journeys, parity, exploration }
  } finally {
    release()
  }
}

/** Refresh the project boards from the shared captures. Safe to run on a schedule. */
export async function syncShared(p: Project, module?: string, out?: string) {
  const parent = out ? resolve(out) : p.design
  const modules = p.config.modules ? select(p.config.modules, module) : [undefined]
  if (!p.config.modules && module !== undefined) throw new Error('This project has no modules.')
  const release = lock(p.home, 'design-' + parent)
  try {
    mkdirSync(parent, { recursive: true })
    const exploration = join(parent, 'exploration.fig')
    await explore(p, exploration)
    const boards = []
    const empty: string[] = []
    for (const name of modules) {
      const run = sharedRun(p, { module: name }).run
      if (!run.shots.length) {
        empty.push(name ?? p.config.project)
        continue
      }
      const review = compareShared(p, { module: name })
      const dir = name ? join(parent, 'modules', name) : join(parent, SHARED)
      const meta = join(dir, '.atlas-boards.json')
      const previous = existsSync(meta) ? JSON.parse(read(meta)) : undefined
      // Skip boards that would come out the same, so open files stay untouched.
      const inputs = digest(JSON.stringify([LAYOUT, review.rows, review.partial]))
      const files = { journeys: join(dir, 'journeys.jam'), parity: join(dir, 'parity.jam') }
      const written = Object.values(files).every((file) => existsSync(file))
      if (written && previous?.inputs === inputs) {
        boards.push({ module: name, ...files, updated: false, kept: [] })
        continue
      }
      mkdirSync(dir, { recursive: true })
      const next = {
        journeys: await board([review], 'journeys'),
        parity: await board([review], 'parity'),
      }
      const kept: string[] = []
      for (const layout of ['journeys', 'parity'] as const) {
        const file = files[layout]
        // Someone edited the generated board. Move their copy aside and carry on.
        if (existsSync(file) && previous?.[layout] !== digest(readFileSync(file))) {
          const copy = join(
            dir,
            layout + '-edited-' + new Date().toISOString().replace(/[:.]/g, '-') + '.jam',
          )
          renameSync(file, copy)
          kept.push(copy)
        }
        atomic(file, next[layout])
      }
      atomic(
        meta,
        JSON.stringify({
          id: SHARED,
          workspace: SHARED,
          inputs,
          journeys: digest(next.journeys),
          parity: digest(next.parity),
        }),
      )
      boards.push({ module: name, ...files, updated: true, kept })
    }
    if (!boards.length) throw new Error('No shared captures yet. Run atlas baseline --import first.')
    return { boards, empty, exploration }
  } finally {
    release()
  }
}
