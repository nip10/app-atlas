import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { once } from 'node:events'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, symlinkSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createServer } from 'node:http'
import { stringify } from 'yaml'
import { affected, catalog, initialize, loadProject, overrideWebPort, read } from '../src/project.ts'
import { capture, doctor } from '../src/integrations/trazo.ts'
import { review, stopReview } from '../src/integrations/review.ts'
import { compare } from '../src/compare.ts'
import { sync } from '../src/integrations/openpencil.ts'
import { parseFigFile } from '@open-pencil/core/io/formats/fig'

const tmp = mkdtempSync(join(tmpdir(), 'atlas-modules-'))
process.env.ATLAS_HOME = join(tmp, 'data')
after(() => rmSync(tmp, { recursive: true, force: true }))
const demo = join(import.meta.dirname, '../examples/demo')
function modular() {
  const root = mkdtempSync(join(tmp, 'grove-'))
  const atlas = join(root, '.atlas')
  for (const name of ['bank', 'archive'])
    mkdirSync(join(atlas, 'modules', name, 'flows'), { recursive: true })
  const config = {
    project: 'grove',
    modules: ['bank', 'archive'],
    directory: 'boards',
    profiles: {
      desktop: { platform: 'web', url: 'http://127.0.0.1:41731', viewport: [1440, 960] },
      phone: { platform: 'web', url: 'http://127.0.0.1:41731', viewport: [390, 844] },
      ios: { platform: 'ios', appId: 'dev.grove', scheme: 'grove' },
    },
  }
  writeFileSync(join(atlas, 'config.yaml'), stringify(config))
  const bank = join(atlas, 'modules/bank')
  const archive = join(atlas, 'modules/archive')
  const journey = {
    screens: ['accounts', 'details'],
    sources: ['src/bank'],
    profiles: ['desktop', 'phone'],
    flows: { phone: 'narrow' },
    fixture: { desktop: 'buyer', phone: 'buyer-phone' },
    precondition: 'One savings account',
  }
  writeFileSync(join(bank, 'journeys.yaml'), stringify({ accounts: journey }))
  writeFileSync(join(bank, 'parity.yaml'), read(join(demo, '.atlas/parity.yaml')))
  const flow = read(join(demo, '.atlas/flows/accounts.flow.yaml'))
  writeFileSync(join(bank, 'flows/accounts.flow.yaml'), flow)
  writeFileSync(join(bank, 'flows/narrow.flow.yaml'), flow.replace('name: accounts', 'name: narrow'))
  writeFileSync(
    join(archive, 'journeys.yaml'),
    stringify({ archive: { screens: ['previous'], fixture: 'guest', sources: ['src/archive'] } }),
  )
  writeFileSync(
    join(archive, 'flows/archive.flow.yaml'),
    'name: archive\ntitle: Previous accounts\nsteps: [{on: app, screen: previous}]\n',
  )
  return { root, atlas, bank, archive, config, journey }
}

test('modular catalog resolves profile overrides, fixtures and branch changes without a live device', async () => {
  const { root, archive } = modular()
  const p = loadProject(root)
  assert.deepEqual(initialize(root).journeys, ['accounts', 'archive'])
  assert.deepEqual(initialize(root).updatedGuides, [])
  assert.deepEqual(catalog(p).counts, { journeys: 2, screens: 3, flows: 3, targets: 5 })
  const phone = catalog(p, { module: 'bank', profile: 'phone' })
  assert.deepEqual(phone.journeys[0].targets, [
    { profile: 'phone', fixture: 'buyer-phone', flow: '.atlas/modules/bank/flows/narrow.flow.yaml' },
  ])
  assert.deepEqual(
    catalog(p, { profile: 'ios' }).journeys.map((j) => j.id),
    ['archive'],
  )
  assert.throws(() => catalog(p, { module: 'unknown' }), /Unknown selection/)
  assert.deepEqual(affected(p, ['.atlas/modules/bank/parity.yaml']), ['accounts'])
  assert.deepEqual(affected(p, ['src/archive/page.ts']), ['archive'])
  assert.deepEqual(affected(p, ['.atlas/config.yaml']), p.journeys)
  const git = (...args: string[]) => execFileSync('git', args, { cwd: root, stdio: 'ignore' })
  git('init', '-q')
  git('add', '.')
  git(
    '-c',
    'user.name=Atlas',
    '-c',
    'user.email=atlas@example.invalid',
    'commit',
    '--no-gpg-sign',
    '-qm',
    'Initial modules',
  )
  writeFileSync(join(archive, 'parity.yaml'), 'previous: {}\n')
  const result = JSON.parse(
    execFileSync(
      process.execPath,
      [join(import.meta.dirname, '../src/cli.ts'), 'catalog', '--changed', '--base', 'HEAD', '--json'],
      { cwd: root, encoding: 'utf8' },
    ),
  )
  assert.deepEqual(
    result.journeys.map((j: { id: string }) => j.id),
    ['archive'],
  )
  await assert.rejects(capture(p, { journey: 'accounts', profile: 'ios' }), /Unsupported journey/)
  await assert.rejects(capture(p, { profile: 'desktop' }), /same fixture/)
})

test('modules reject accidental mixing, missing ownership and conflicting definitions', async () => {
  const { root, atlas, bank, archive, config, journey } = modular()
  const write = (dir: string, file: string, value: unknown) =>
    writeFileSync(join(dir, file), stringify(value))
  for (const modules of [['bank', 'bank'], ['bank'], ['../escape']]) {
    write(atlas, 'config.yaml', { ...config, modules })
    assert.throws(() => loadProject(root))
  }
  write(atlas, 'config.yaml', { ...config, journeys: { accounts: journey } })
  assert.throws(() => loadProject(root), /Move root/)
  write(atlas, 'config.yaml', config)
  write(archive, 'journeys.yaml', { accounts: journey })
  assert.throws(() => loadProject(root), /Duplicate journey/)
  write(archive, 'journeys.yaml', { archive: { screens: ['details'] } })
  write(archive, 'parity.yaml', { details: {} })
  assert.throws(() => loadProject(root), /Duplicate parity/)
  write(archive, 'parity.yaml', { elsewhere: {} })
  assert.throws(() => loadProject(root), /No matching screen/)
  write(archive, 'parity.yaml', {})
  write(archive, 'journeys.yaml', { archive: { screens: ['previous'], profiles: ['watch'] } })
  assert.throws(() => loadProject(root), /profile/)
  write(archive, 'journeys.yaml', { archive: { screens: ['previous'], fixture: { desktop: 'owner' } } })
  assert.throws(() => loadProject(root), /fixture/)
  write(archive, 'journeys.yaml', { archive: { screens: ['previous'] } })
  write(bank, 'journeys.yaml', { accounts: { ...journey, screens: ['details', 'accounts'] } })
  await assert.rejects(doctor(loadProject(root), 'desktop'), /Expected details/)
  symlinkSync(join(bank, 'journeys.yaml'), join(archive, 'other.yaml'))
  assert.throws(() => loadProject(root), /Unexpected Atlas module path/)
})

test('native Trazo and OpenPencil consume nested modules end to end', async () => {
  const { root } = modular()
  const p = loadProject(root)
  const server = createServer((_req, res) => {
    res.setHeader('content-type', 'text/html')
    res.end(read(join(demo, 'index.html')))
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  try {
    const addr = server.address()
    assert(addr && typeof addr !== 'string')
    overrideWebPort(p, String(addr.port), 'desktop,phone')
    const diagnostics = await doctor(p, 'desktop,phone', true)
    assert.equal(diagnostics.ok, true)
    assert.equal(diagnostics.flows, 3)
    assert.deepEqual(diagnostics.diagnostics, [])
    const result = await capture(p, { journey: 'accounts' })
    assert(result.id)
    assert.deepEqual(result.profiles, ['desktop', 'phone'])
    assert.equal(result.shots, 4)
    const board = compare(p, result.id)
    assert.equal(board.missing, 1)
    assert.equal(board.catalog?.[0].module, 'bank')
    assert.equal(board.catalog?.[0].targets[1].fixture, 'buyer-phone')
    const native = await review(p, [result.id])
    assert.equal(native.shots, 4)
    const files = await sync(p, board)
    for (const file of [files.journeys, files.parity]) {
      const graph = await parseFigFile(readFileSync(file))
      assert.equal(graph.images.size, 4)
    }
  } finally {
    server.close()
    stopReview(p)
  }
})
