import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import {
  existsSync,
  mkdtempSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import sharp from 'sharp'
import { stringify } from 'yaml'
import { parseFigFile } from '@open-pencil/core/io/formats/fig'
import {
  baselineDir,
  baselineStatus,
  exportBaseline,
  importBaseline,
  mergeBundle,
  updateBaseline,
} from '../src/baseline.ts'
import { compare, compareShared } from '../src/compare.ts'
import { syncShared } from '../src/integrations/openpencil.ts'
import { catalog, loadProject, read, type Project } from '../src/project.ts'
import { capture } from '../src/integrations/trazo.ts'
import { newRun, runDir } from '../src/runs.ts'

const tmp = mkdtempSync(join(tmpdir(), 'atlas-baseline-'))
process.env.ATLAS_HOME = join(tmp, 'data')
after(() => rmSync(tmp, { recursive: true, force: true }))

const run = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=Atlas', '-c', 'user.email=atlas@example.invalid', ...args], {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore'],
  }).trim()
let clock = Date.UTC(2026, 0, 1)
function commit(root: string, file: string, text: string) {
  mkdirSync(join(root, file, '..'), { recursive: true })
  writeFileSync(join(root, file), text)
  run(root, 'add', '.')
  // Distinct commit dates, one minute apart.
  clock += 60_000
  const date = new Date(clock).toISOString()
  execFileSync(
    'git',
    [
      '-c',
      'user.name=Atlas',
      '-c',
      'user.email=atlas@example.invalid',
      'commit',
      '--no-gpg-sign',
      '-qm',
      file,
    ],
    {
      cwd: root,
      env: { ...process.env, GIT_COMMITTER_DATE: date, GIT_AUTHOR_DATE: date },
    },
  )
  return run(root, 'rev-parse', 'HEAD')
}
function project(name: string) {
  const root = join(tmp, name)
  const put = (file: string, data: unknown) => {
    mkdirSync(join(root, file, '..'), { recursive: true })
    writeFileSync(join(root, file), stringify(data))
  }
  put('.atlas/config.yaml', {
    project: name,
    modules: ['bank', 'archive'],
    directory: 'boards',
    profiles: {
      phone: { platform: 'web', url: 'http://127.0.0.1:41731', viewport: [390, 844] },
      ios: { platform: 'ios', appId: 'dev.grove', scheme: 'grove' },
    },
  })
  put('.atlas/modules/bank/journeys.yaml', {
    accounts: { screens: ['list', 'detail'], sources: ['src/bank'] },
    export: { screens: ['export'], sources: ['src/export'], profiles: ['phone'] },
  })
  put('.atlas/modules/archive/journeys.yaml', { past: { screens: ['past'], sources: ['src/past'] } })
  writeFileSync(join(root, '.gitignore'), 'boards\n')
  run(root, 'init', '-q', '-b', 'main')
  commit(root, 'src/bank/list.ts', '1')
  return loadProject(root)
}
async function record(p: Project, journey: string, profile: string, color: string) {
  const r = newRun(p, [profile], [journey])
  const dir = runDir(p, r.id)
  mkdirSync(dir, { recursive: true })
  for (const screen of r.journeys[journey].screens) {
    const image = screen + '.webp',
      tree = screen + '.json'
    await sharp({ create: { width: 39, height: 84, channels: 3, background: color } })
      .webp()
      .toFile(join(dir, image))
    writeFileSync(join(dir, tree), JSON.stringify({ role: 'button', text: 'Open ' + screen }))
    r.shots.push({ profile, journey, screen, image, tree, width: 39, height: 84 })
  }
  writeFileSync(join(dir, 'run.json'), JSON.stringify(r))
  return r.id
}

test('shared captures outlive their worktree and prefer clean, newer, merged revisions', async () => {
  const p = project('grove')
  assert.equal(baselineStatus(p).captured, 0)
  assert.throws(() => compareShared(p), /No shared captures/)

  const side = join(tmp, 'side')
  run(p.root, 'worktree', 'add', '-q', '-b', 'side', side)
  const other = loadProject(side)
  assert.notEqual(other.workspace, p.workspace)
  const first = await record(other, 'accounts', 'phone', 'red')
  writeFileSync(join(side, 'src/bank/list.ts'), 'draft')
  await record(other, 'accounts', 'phone', 'yellow')
  await assert.rejects(
    async () => updateBaseline(other, [await record(other, 'past', 'phone', 'red')]),
    /Commit the changes/,
  )
  run(side, 'checkout', '-q', '.')
  commit(side, 'src/bank/list.ts', 'unmerged')
  const unmerged = await record(other, 'accounts', 'ios', 'red')
  run(p.root, 'worktree', 'remove', '--force', side)

  // The newer capture with a draft loses. The unmerged branch is left out.
  const imported = importBaseline(p)
  assert.equal(imported.runs, 4)
  assert.equal(imported.unmerged, 1)
  assert.deepEqual(imported.updated, ['accounts/phone', 'past/phone'])
  assert.deepEqual(imported.uncommitted, ['past/phone'])
  assert.deepEqual(imported.missing, ['accounts/ios', 'export/phone', 'past/ios'])
  assert.deepEqual(imported.outdated, [])
  assert.equal(compareShared(p, { journey: 'accounts' }).rows[0].captures[0].source!.run, first)
  assert(!JSON.stringify(read(join(baselineDir(p), 'baseline.json'))).includes(unmerged))
  // Repeating the import has nothing to replace.
  assert.deepEqual(importBaseline(p).updated, [])

  // A change flags only the journeys that use it, then a new capture clears it.
  commit(p.root, 'src/bank/list.ts', '2')
  assert.deepEqual(baselineStatus(p).outdated, ['accounts/phone'])
  const latest = await record(p, 'accounts', 'phone', 'blue')
  assert.equal(compare(p, latest, 'shared').changed, 2)
  assert.deepEqual(updateBaseline(p, [latest]).updated, ['accounts/phone'])
  assert.deepEqual(baselineStatus(p).outdated, [])
  assert.deepEqual(readdirSync(join(baselineDir(p), 'shots/phone/accounts')), [latest])
})

test('changed targets and shared freshness use the same client roots', async () => {
  const { root } = project('clients')
  const file = '.atlas/config.yaml'
  const config =
    read(join(root, file)) +
    [
      'shared: [src/web/ui, src/app/ui, src/common]',
      'sourceProfiles:',
      '  src/web: [phone]',
      '  src/app: [ios]',
      '',
    ].join('\n')
  const base = commit(root, file, config)
  const p = loadProject(root)
  p.config.journeys.accounts.sources.push('src/web/bank', 'src/app/bank')
  updateBaseline(p, [
    await record(p, 'accounts', 'phone', 'red'),
    await record(p, 'accounts', 'ios', 'blue'),
  ])
  const targets = (profile?: string) =>
    catalog(p, { changed: true, base, profile }).journeys.flatMap((j) =>
      j.targets.map((t) => j.id + '/' + t.profile),
    )
  const check = (path: string, expected: string[], stale: string[]) => {
    run(root, 'checkout', '-q', '--detach', base)
    commit(root, path, 'change')
    assert.deepEqual(targets(), expected)
    assert.deepEqual(baselineStatus(p).outdated, stale)
  }
  const phone = ['accounts/phone', 'export/phone', 'past/phone']
  const ios = ['accounts/ios', 'past/ios']
  const both = ['accounts/phone', 'accounts/ios']
  check('src/web/ui/card.ts', phone, [both[0]])
  assert.deepEqual(targets('ios'), [])
  assert.equal((await capture(p, { changed: true, base, profile: 'ios' })).skipped, true)
  commit(root, 'src/app/bank/list.ts', 'another change')
  assert.deepEqual(targets(), [...both, 'export/phone', 'past/phone'])
  assert.deepEqual(baselineStatus(p).outdated, both)
  await assert.rejects(capture(p, { changed: true, base }), /split captures/)
  check('src/app/ui/card.ts', ios, [both[1]])
  check('src/web/bank/page.ts', [both[0]], [both[0]])
  check('src/app/bank/list.ts', [both[1]], [both[1]])
  check('src/bank/common.ts', both, both)
  check('src/common/colors.ts', [...both, 'export/phone', 'past/phone', 'past/ios'], both)
  check('src/website/new.ts', [...both, 'export/phone', 'past/phone', 'past/ios'], [])
  writeFileSync(join(root, file), config.replace('src/web:', '../web:'))
  assert.throws(() => loadProject(root), /project-relative/)
  writeFileSync(join(root, file), config.replace('[ios]', '[typo]'))
  assert.throws(() => loadProject(root), /source profile/i)
})

test('client scopes do not clear stale warnings on captures of uncommitted changes', async () => {
  const p = project('drafts')
  p.config.sourceProfiles = { web: ['phone'] }
  p.config.shared = ['web/ui']
  writeFileSync(join(p.root, 'draft.txt'), 'draft')
  await record(p, 'accounts', 'ios', 'red')
  importBaseline(p)
  commit(p.root, 'web/ui/card.ts', 'change')
  const status = baselineStatus(p)
  assert.deepEqual(status.uncommitted, ['accounts/ios'])
  assert.deepEqual(status.outdated, ['accounts/ios'])
})

test('a release merge counts as merged only when it adds nothing of its own', async () => {
  const p = project('harbor')
  run(p.root, 'checkout', '-q', '-b', 'release')
  commit(p.root, 'notes.txt', 'release')
  run(p.root, 'checkout', '-q', 'main')
  commit(p.root, 'src/bank/list.ts', '2')
  // Same files as main, on a branch main never contains.
  run(p.root, 'checkout', '-q', '-b', 'shipped')
  run(p.root, 'merge', '-q', '-s', 'ours', '--no-gpg-sign', '-m', 'Release', 'release')
  const shipped = await record(p, 'accounts', 'phone', 'red')
  run(p.root, 'checkout', '-q', 'release')
  run(p.root, 'merge', '-q', '--no-gpg-sign', '-m', 'Mixed', 'main')
  await record(p, 'past', 'phone', 'red')
  run(p.root, 'checkout', '-q', 'main')
  const result = importBaseline(p)
  assert.deepEqual(result.updated, ['accounts/phone'])
  assert.equal(result.unmerged, 1)
  assert.equal(compareShared(p).rows[0].captures[0].source!.run, shipped)
})

test('shared captures drop out when the journey gains a state', async () => {
  const p = project('orchard')
  updateBaseline(p, [await record(p, 'past', 'phone', 'red')])
  assert(!baselineStatus(p).missing.includes('past/phone'))
  const file = join(p.root, '.atlas/modules/archive/journeys.yaml')
  writeFileSync(file, read(file).replace('- past', '- past\n    - older'))
  const status = baselineStatus(loadProject(p.root))
  assert(status.missing.includes('past/phone'))
  assert.equal(status.captured, 0)
})

test('shared boards refresh per module, skip unchanged ones and preserve edits', async () => {
  const p = project('meadow')
  const ids = [
    await record(p, 'accounts', 'phone', 'red'),
    await record(p, 'accounts', 'ios', 'red'),
    await record(p, 'export', 'phone', 'red'),
  ]
  updateBaseline(p, ids)
  // Export has no iOS version. It must not shift or hide the other screens.
  const review = compareShared(p, { module: 'bank' })
  assert.deepEqual(
    review.rows.map((r) => r.captures.map((c) => c.profile)),
    [['phone', 'ios'], ['phone', 'ios'], ['phone']],
  )
  const result = await syncShared(p)
  assert.deepEqual(result.empty, ['archive'])
  const [bank] = result.boards
  assert.equal(bank.journeys, join(p.root, 'boards/modules/bank/journeys.jam'))
  for (const file of [bank.journeys, bank.parity]) {
    const g = await parseFigFile(new Uint8Array(readFileSync(file)).buffer)
    const names = [...g.getAllNodes()].map((n) => n.name)
    for (const name of ['accounts / detail / ios', 'export / export / phone'])
      assert(names.includes(name), name)
  }
  writeFileSync(result.exploration, 'personal')
  assert.equal((await syncShared(p)).boards[0].updated, false)

  writeFileSync(bank.parity, 'edited')
  updateBaseline(p, [await record(p, 'accounts', 'ios', 'blue')])
  const [next] = (await syncShared(p, 'bank')).boards
  assert.equal(next.updated, true)
  assert.equal(next.kept.length, 1)
  assert.equal(read(next.kept[0]), 'edited')
  assert(existsSync(next.parity) && read(next.parity) !== 'edited')
  assert.equal(read(result.exploration), 'personal')
})

test('an exported baseline moves clean captures to another computer', async () => {
  const p = project('delta')
  const file = join(tmp, 'delta.tgz')
  assert.throws(() => exportBaseline(p, file), /No clean/)
  const first = await record(p, 'accounts', 'phone', 'red')
  updateBaseline(p, [first, await record(p, 'accounts', 'ios', 'red')])
  writeFileSync(join(p.root, 'src/draft.ts'), 'draft')
  await record(p, 'past', 'phone', 'red')
  rmSync(join(p.root, 'src/draft.ts'))
  assert.deepEqual(importBaseline(p).uncommitted, ['past/phone'])
  assert.equal(exportBaseline(p, file, { profile: 'phone' }).captured, 1)

  const remote = { ...p, home: join(tmp, 'remote') }
  assert.deepEqual(mergeBundle(remote, file).updated, ['accounts/phone'])
  assert.equal(compareShared(remote).rows[0].captures[0].source!.run, first)
  assert.deepEqual(mergeBundle(remote, file).updated, [])

  // An older bundle never replaces a newer capture.
  commit(p.root, 'src/bank/list.ts', '2')
  const newer = await record(p, 'accounts', 'phone', 'blue')
  updateBaseline(p, [newer])
  assert.deepEqual(mergeBundle(p, file).updated, [])
  assert.equal(compareShared(p, { profile: 'phone' }).rows[0].captures[0].source!.run, newer)
  assert.throws(() => mergeBundle(project('mesa'), file), /belongs to delta/)
})

test('an exported baseline cannot reach outside its own folder', async () => {
  const p = project('ridge')
  updateBaseline(p, [await record(p, 'past', 'phone', 'red')])
  const dir = join(tmp, 'crafted'),
    file = join(tmp, 'crafted.tgz')
  mkdirSync(dir)
  const good = join(tmp, 'ridge.tgz')
  exportBaseline(p, good)
  execFileSync('tar', ['-xzf', good, '-C', dir])
  const pack = () => execFileSync('tar', ['-czf', file, '-C', dir, 'baseline.json', 'shots'])
  const index = JSON.parse(read(join(dir, 'baseline.json')))
  const entry = index.entries['past/phone']
  const image = join(dir, 'shots/phone/past', entry.run, 'past.webp')
  rmSync(image)
  symlinkSync('/etc/hosts', image)
  pack()
  assert.throws(() => mergeBundle(p, file), /Incomplete capture/)
  entry.run = '../../../outside'
  writeFileSync(join(dir, 'baseline.json'), JSON.stringify(index))
  pack()
  assert.throws(() => mergeBundle(p, file))
})

test('the CLI keeps shared and per-run options apart', () => {
  const p = project('valley')
  const cli = (...args: string[]) => {
    try {
      return JSON.parse(
        execFileSync(process.execPath, [join(import.meta.dirname, '../src/cli.ts'), ...args, '--json'], {
          cwd: p.root,
          encoding: 'utf8',
        }),
      )
    } catch (error) {
      return JSON.parse((error as { stdout: string }).stdout)
    }
  }
  assert.equal(cli('baseline').captured, 0)
  assert.deepEqual(cli('baseline', '--module', 'archive').missing, ['past/phone', 'past/ios'])
  assert.match(cli('baseline', '--import', '--run', 'x').error, /separately/)
  assert.match(cli('compare', '--shared', '--run', 'x').error, /either --shared/)
  assert.match(cli('compare', '--module', 'bank').error, /with --shared/)
  assert.match(cli('sync', '--shared').error, /No shared captures/)
})
