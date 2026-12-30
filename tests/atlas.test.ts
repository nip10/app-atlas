import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromium } from 'playwright'
import { parseFigFile } from '@open-pencil/core/io/formats/fig'
import { affected, changed, initialize, loadProject, select, read } from '../src/project.ts'
import { lock, newRun, openRun, runDir } from '../src/runs.ts'
import { compare } from '../src/compare.ts'
import { sync } from '../src/integrations/openpencil.ts'
import { capture, doctor } from '../src/integrations/trazo.ts'

const sandbox = mkdtempSync(join(tmpdir(), 'atlas-test-'))
process.env.ATLAS_HOME = join(sandbox, 'data')
after(() => rmSync(sandbox, { recursive: true, force: true }))
const folder = () => mkdtempSync(join(sandbox, 'app-'))
const cli = join(import.meta.dirname, '../src/cli.ts')
function invoke(cwd: string, ...args: string[]) {
  return JSON.parse(execFileSync(process.execPath, [cli, ...args, '--json'], { encoding: 'utf8', cwd }))
}

test('init finds web and native apps, validates flows and preserves edits', async () => {
  const root = folder()
  for (const [app, deps] of [
    ['web', { vite: '1' }],
    ['mobile', { expo: '1' }],
  ] as const) {
    mkdirSync(join(root, 'apps', app), { recursive: true })
    writeFileSync(join(root, 'apps', app, 'package.json'), JSON.stringify({ dependencies: deps }))
  }
  writeFileSync(
    join(root, 'apps/mobile/app.json'),
    JSON.stringify({ expo: { scheme: 'grove', ios: { bundleIdentifier: 'dev.grove' } } }),
  )
  initialize(root, 'grove')
  const p = loadProject(join(root, 'apps/web'))
  assert.equal(p.config.profiles.desktop.url, 'http://127.0.0.1:5173')
  assert.equal(p.config.profiles.ios.appId, 'dev.grove')
  assert.equal((await doctor(p, 'desktop')).ok, true)
  await assert.rejects(doctor(p, 'android'), /appId/)
  assert.throws(() => initialize(root, 'new'), /Already present/)
  assert.throws(() => select(p.profiles, 'tablet'), /Unknown selection/)
  assert.equal(loadProject(root).config.project, 'grove')
})

test('WonderMoney preset uses separate routes, requires explicit native devices', async () => {
  const root = folder()
  invoke(root, 'init', '--preset', 'wondermoney')
  const p = loadProject(root)
  assert.equal((await doctor(p, 'desktop')).flows, 2)
  await assert.rejects(capture(p, { profile: 'ios' }), /--ios/)
  await assert.rejects(capture(p, { profile: 'android' }), /--android/)
  assert.throws(() => openRun(p), /No completed/)
  const other = folder()
  invoke(other, 'init', '--preset', 'wondermoney')
  assert.notEqual(loadProject(other).storage, p.storage)
  const release = lock(p.home, 'device-a')
  assert.throws(() => lock(p.home, 'device-a'), /Already in use/)
  lock(p.home, 'device-b')()
  release()
  lock(p.home, 'device-a')()
})

test('changed journeys cover untracked files and fall back for shared or unmapped code', () => {
  const root = folder()
  initialize(root)
  const p = loadProject(root)
  p.config.journeys.start.sources = ['src/auth']
  p.config.journeys.pay = { screens: ['pay'], sources: ['src/pay'], flows: {} }
  p.journeys.push('pay')
  p.config.shared = ['src/auth/theme']
  assert.deepEqual(affected(p, ['src/auth/page.ts']), ['start'])
  for (const f of ['src/auth/theme/palette.ts', 'src/authentication/page.ts', '.atlas/parity.yaml'])
    assert.deepEqual(affected(p, [f]), p.journeys)
  const git = (...args: string[]) => execFileSync('git', args, { cwd: root })
  git('init', '-q')
  git('add', '.atlas', 'AGENTS.md', 'CLAUDE.md')
  git(
    '-c',
    'user.name=Atlas',
    '-c',
    'user.email=test@example.com',
    '-c',
    'commit.gpgsign=false',
    'commit',
    '-qm',
    'seed',
  )
  assert.deepEqual(changed(p), [])
  mkdirSync(join(root, 'src/pay'), { recursive: true })
  writeFileSync(join(root, 'src/pay/new.ts'), 'test')
  assert.deepEqual(changed(p), ['pay'])
})

test('pair by state, tolerate native role changes, keep incomplete runs out of history', () => {
  const root = folder()
  invoke(root, 'init', '--preset', 'wondermoney')
  const p = loadProject(root)
  const run = newRun(p, ['desktop', 'ios', 'android'], ['sign-in'])
  const dir = runDir(p, run.id)
  mkdirSync(dir, { recursive: true })
  mkdirSync(runDir(p, 'unfinished'))
  for (const profile of run.profiles) {
    const tree = profile + '.json',
      image = profile + '.webp'
    writeFileSync(
      join(dir, tree),
      JSON.stringify({
        role: 'group',
        children: [
          { text: 'Continue', role: 'button' },
          {
            id: profile === 'android' ? 'dev.example.shop:id/change' : 'change',
            role: profile === 'ios' ? 'group' : 'button',
            text: profile === 'desktop' ? 'Edit' : 'Update',
          },
        ],
      }),
    )
    writeFileSync(join(dir, image), 'fixture')
    run.shots.push({
      profile,
      journey: 'sign-in',
      screen: 'sign-in',
      tree,
      image,
      width: 100,
      height: 100,
    })
  }
  writeFileSync(join(dir, 'run.json'), JSON.stringify(run))
  const review = compare(p, undefined, run.id)
  assert.equal(review.id, run.id)
  assert.equal(review.missing + review.differences + review.changed + review.unmatched, 0)
  assert.equal(review.partial, true)
  p.rules['sign-in'].checks.push({ label: 'Use passkey', any: ['Passkey'], profiles: ['ios'] })
  assert.equal(compare(p).missing, 1)
  assert.throws(() => openRun(p, '../unfinished'), /No completed/)
})

test('real browser capture, Trazo, explicit export and protected OpenPencil boards', async (t) => {
  const demo = invoke(sandbox, 'demo')
  assert.equal(demo.capture.shots, 4)
  assert.deepEqual(demo.capture.nextSteps, [
    'atlas compare --run ' + demo.capture.id + ' --json',
    'atlas review --run ' + demo.capture.id + ' --json',
    'atlas sync --run ' + demo.capture.id + ' --json',
  ])
  const p = loadProject(demo.root)
  const review = compare(p)
  assert.equal(existsSync(join(review.dir, 'report.html')), false)
  assert.match(demo.review, /atlas review --root/)
  assert.throws(() => invoke(p.root, 'review'), /Command failed/)
  assert.throws(() => invoke(p.root, 'review', '--run', review.id + ',', '--stop'), /Command failed/)
  const native = invoke(p.root, 'review', '--run', review.id)
  t.after(() => {
    assert.deepEqual(invoke(p.root, 'review', '--stop'), { stopped: true, pid: native.pid })
    assert.deepEqual(invoke(p.root, 'review', '--stop'), { stopped: false })
  })
  assert.equal(native.shots, 4)
  assert.equal(native.started, true)
  assert.deepEqual(
    native.runs.map((r: { native: string }) => r.native),
    Object.values(demo.capture.trazo),
  )
  assert.equal(review.missing, 1)
  assert.equal(review.differences, 0)
  assert.deepEqual(review.rows[1].captures[1].missing, ['Export statement'])
  assert.equal(
    spawnSync(process.execPath, [cli, 'compare', '--fail-on-missing', '--json'], { cwd: p.root }).status,
    2,
  )
  for (const c of review.rows.flatMap((row) => row.captures)) {
    assert(existsSync(c.tree) && existsSync(c.image))
  }
  assert.equal(invoke(p.root, 'runs')[0], review.id)
  const b = await chromium.launch()
  try {
    const page = await b.newPage()
    const errors: string[] = []
    page.on('pageerror', (e) => errors.push(e.message))
    await page.goto(native.url)
    await page.waitForFunction(
      () => Array.from(document.images).filter((img) => img.naturalWidth > 0).length >= 2,
      undefined,
      { timeout: 10000 },
    )
    const model = await (await page.request.get(new URL('/model.json', native.url).href)).json()
    assert.equal(model.profiles.length, 2)
    for (const shot of model.captures) {
      for (const file of [shot.image + '.webp', shot.tree + '.json']) {
        const response = await page.request.get(new URL('/objects/' + file, native.url).href)
        assert(response.ok())
      }
    }
    const report = invoke(p.root, 'report', '--run', review.id)
    await page.goto(pathToFileURL(report.file).href)
    assert.equal(await page.locator('article').count(), 4)
    await page.locator('#filter').check()
    assert.equal(await page.locator('section:visible').count(), 1)
    await page.getByRole('button', { name: 'Enlarge phone / details' }).click()
    assert(await page.locator('dialog').isVisible())
    await page.keyboard.press('Escape')
    await page.setViewportSize({ width: 390, height: 844 })
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
    assert.deepEqual(errors, [])
  } finally {
    await b.close()
  }
  for (const file of [demo.boards.journeys, demo.boards.parity]) {
    const graph = await parseFigFile(readFileSync(file))
    assert.equal(graph.documentKind, 'board')
    assert.equal(graph.images.size, 4)
    const children = graph.getChildren(graph.getPages()[0].id)
    const arrows = children.filter((n) => n.type === 'CONNECTOR')
    assert.equal(arrows.length, file === demo.boards.journeys ? 2 : 0)
    for (const n of arrows) assert(n.connectorStart?.nodeId && n.connectorEnd?.nodeId)
  }
  writeFileSync(demo.boards.exploration, 'personal')
  await sync(p, review)
  assert.equal(read(demo.boards.exploration), 'personal')
  writeFileSync(demo.boards.parity, 'edited')
  await assert.rejects(sync(p, review), /Keeping existing/)
  assert.equal(read(demo.boards.parity), 'edited')
  const other = await sync(p, { ...review, partial: true })
  assert.notEqual(other.parity, demo.boards.parity)
})
