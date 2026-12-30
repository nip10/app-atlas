import { constants, copyFileSync, existsSync, mkdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { DatabaseSync, type SQLOutputValue } from 'node:sqlite'
import { read, slug, type Project } from '../project.ts'
import { openRun } from '../runs.ts'
import { entry } from './trazo.ts'

// Trazo 0.3.3 has no history import command. Use its own schema in a separate
// review store. Capture stores are read-only and review decisions stay in Trazo.
type Row = Record<string, SQLOutputValue>
type Evidence = { run: string; screen: string; profile: string; image: string; tree: string }
type Selection = { id: string; profile: string; native: string; evidence: Evidence[] }

function object(hash: string, type: 'webp' | 'json') {
  if (!/^[0-9a-f]{64}$/.test(hash)) throw new Error('Invalid Trazo object ID.')
  return join('objects', hash.slice(0, 2), hash.slice(2) + '.' + type)
}

function resolveCapture(
  db: DatabaseSync,
  source: string,
  { run, dir }: ReturnType<typeof openRun>,
  profile: string,
): Selection {
  const id = run.id
  const shots = run.shots.filter((shot) => shot.profile === profile)
  const expected = new Set(
    Object.entries(run.journeys).flatMap(([journey, j]) =>
      j.screens.map((screen) => journey + '/' + screen),
    ),
  )
  if (
    !shots.length ||
    expected.size !== shots.length ||
    shots.some((s) => !expected.delete(s.journey + '/' + s.screen))
  )
    throw new Error('Incomplete Atlas capture ' + id + ' / ' + profile)
  const ref = run.trazo?.[profile]
  // Before Atlas recorded native IDs, only consider runs inside this capture's
  // time window. Require one exact match, including repeated screen names.
  const candidates = db
    .prepare(
      `SELECT id FROM runs WHERE result='ok' AND platform=? AND finished IS NOT NULL AND ` +
        (run.trazo ? 'id=?' : 'started>=? AND finished<=?'),
    )
    .all(
      run.platforms[profile],
      ...(run.trazo
        ? [ref ?? '']
        : [run.created, new Date(Math.ceil(statSync(join(dir, 'run.json')).mtimeMs)).toISOString()]),
    )
  const matches: Selection[] = []
  for (const { id: native } of candidates) {
    const rows = db
      .prepare(
        `SELECT f.run, s.target||'/'||s.screen AS screen,s.profile,s.image,s.tree
      FROM steps s JOIN flow_runs f ON s.flow_run=f.id WHERE f.run=? AND f.result='ok'
      AND s.result='ok' AND s.screen IS NOT NULL AND s.image IS NOT NULL AND s.tree IS NOT NULL
      ORDER BY f.id,s.idx`,
      )
      .all(native) as Evidence[]
    const evidence: Evidence[] = []
    for (const shot of shots) {
      const index = rows.findIndex(
        (s) =>
          s.screen === 'app/' + shot.screen &&
          readFileSync(join(source, object(s.image, 'webp'))).equals(
            readFileSync(join(dir, shot.image)),
          ) &&
          readFileSync(join(source, object(s.tree, 'json'))).equals(readFileSync(join(dir, shot.tree))),
      )
      if (index < 0) break
      evidence.push(...rows.splice(index, 1))
    }
    if (evidence.length === shots.length) matches.push({ id, profile, native: String(native), evidence })
  }
  if (matches.length !== 1)
    throw new Error(
      'Expected one matching Trazo run for ' +
        id +
        ' / ' +
        profile +
        ', found ' +
        matches.length +
        '. Check the original capture store.',
    )
  return matches[0]
}

function importer(dest: DatabaseSync, store: string) {
  function insert(table: string) {
    const columns = dest
      .prepare('SELECT * FROM ' + table + ' LIMIT 0')
      .columns()
      .map((c) => c.name)
    const stmt = dest.prepare(
      'INSERT INTO ' + table + ' VALUES (' + columns.map(() => '?').join(',') + ')',
    )
    return (row: Row) => stmt.run(...columns.map((name) => row[name])).lastInsertRowid
  }
  const addRun = insert('runs'),
    addCommit = insert('run_commits'),
    addFlow = insert('flow_runs'),
    addStep = insert('steps')
  const track =
    dest.prepare(`INSERT INTO screens (target,name,profile,first_run,last_run) VALUES (?,?,?,?,?)
    ON CONFLICT(target,name,profile) DO UPDATE SET
    first_run=min(screens.first_run,excluded.first_run),last_run=max(screens.last_run,excluded.last_run)`)
  return (db: DatabaseSync, source: string, native: string) => {
    const run = db.prepare('SELECT * FROM runs WHERE id=?').get(native)!
    const existing = dest.prepare('SELECT * FROM runs WHERE id=?').get(native)
    if (existing) {
      if (
        existing.started !== run.started ||
        existing.finished !== run.finished ||
        existing.platform !== run.platform
      )
        throw new Error('Conflicting Trazo run ' + native)
      return
    }
    addRun(run)
    for (const row of db.prepare('SELECT * FROM run_commits WHERE run=?').all(native)) addCommit(row)
    for (const flow of db.prepare('SELECT * FROM flow_runs WHERE run=? ORDER BY id').all(native)) {
      const flowRun = addFlow({ ...flow, id: null })
      for (const step of db.prepare('SELECT * FROM steps WHERE flow_run=? ORDER BY idx').all(flow.id)) {
        for (const [key, ext] of [
          ['image', 'webp'],
          ['tree', 'json'],
        ] as const) {
          if (!step[key]) continue
          const relative = object(String(step[key]), ext)
          const target = join(store, relative)
          if (!existsSync(target)) {
            mkdirSync(dirname(target), { recursive: true })
            copyFileSync(
              join(source, relative),
              target,
              constants.COPYFILE_EXCL | constants.COPYFILE_FICLONE,
            )
          }
        }
        addStep({ ...step, flow_run: flowRun })
        if (step.result === 'ok' && step.screen && step.profile)
          track.run(step.target, step.screen, step.profile, native, native)
      }
    }
  }
}

export function importHistory(p: Project, ids: string[], store: string) {
  const trazo = dirname(entry)
  if (JSON.parse(read(join(trazo, 'package.json'))).version !== '0.3.3')
    throw new Error('Check the Trazo history schema before upgrading.')
  const captures = ids.map((id) => openRun(p, id))
  const selected: Selection[] = []
  mkdirSync(store, { recursive: true })
  const dest = new DatabaseSync(join(store, 'store.sqlite'), { timeout: 5000 })
  const sources = new Map<string, DatabaseSync>()
  try {
    dest.exec(read(join(trazo, 'schema.sql')))
    dest.exec('BEGIN IMMEDIATE')
    const add = importer(dest, store)
    for (const capture of captures) {
      for (const profile of capture.run.profiles) {
        const source = join(p.storage, 'trazo', slug.parse(profile))
        if (!sources.has(source))
          sources.set(
            source,
            new DatabaseSync(join(source, 'store.sqlite'), { readOnly: true, timeout: 5000 }),
          )
        const db = sources.get(source)!
        const match = resolveCapture(db, source, capture, profile)
        add(db, source, match.native)
        selected.push(match)
      }
    }
    if (!selected.length) throw new Error('No Trazo profiles to review.')
    dest.exec('COMMIT')
    return selected
  } finally {
    for (const db of sources.values()) db.close()
    dest.close()
  }
}
