import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { execFile, execFileSync, spawnSync } from 'node:child_process'
import {
  appendFileSync,
  cpSync,
  existsSync,
  lstatSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { once } from 'node:events'
import { createServer } from 'node:net'
import { createServer as httpServer } from 'node:http'
import { promisify } from 'node:util'
import { initialize, loadProject, overrideWebPort, read } from '../src/project.ts'
import { doctor } from '../src/integrations/trazo.ts'
import { guidance } from '../src/readiness.ts'
import { openRun } from '../src/runs.ts'
import { review } from '../src/integrations/review.ts'
import { parseFigFile } from '@open-pencil/core/io/formats/fig'

const sandbox = mkdtempSync(join(tmpdir(), 'atlas-init-'))
process.env.ATLAS_HOME = join(sandbox, 'data')
after(() => rmSync(sandbox, { recursive: true, force: true }))
const folder = () => mkdtempSync(join(sandbox, 'project-'))
const cli = join(import.meta.dirname, '../src/cli.ts')
const init = (root: string, ...args: string[]) =>
  JSON.parse(
    execFileSync(process.execPath, [cli, 'init', '--root', root, ...args, '--json'], {
      encoding: 'utf8',
    }),
  )
const guides = ['AGENTS.md', 'CLAUDE.md']
const begin = '<!-- BEGIN:app-atlas -->'
const end = '<!-- END:app-atlas -->'

test('plain init creates both guides, explains next steps and leaves the second run unchanged', () => {
  const root = folder()
  const first = init(root, '--name', 'grove')
  assert.equal(first.configCreated, true)
  assert.deepEqual(first.updatedGuides, guides)
  assert.match(first.nextSteps.at(-1), /atlas doctor --live/)
  for (const name of guides) {
    const text = read(join(root, name))
    for (const skill of [
      'discover-journeys',
      'capture-screens',
      'review-parity',
      'sync-openpencil',
      'explore-design',
    ])
      assert(text.includes(skill))
    for (const instruction of [
      '.atlas/SETUP.md',
      '--web-port',
      'atlas device',
      'atlas review --run',
      'Trazo',
      'OpenPencil',
    ])
      assert(text.includes(instruction))
    assert(!text.includes('atlas report'))
    assert.equal(text.split(begin).length, 2)
  }
  const again = init(root)
  assert.equal(again.configCreated, false)
  assert.deepEqual(again.updatedGuides, [])
  assert.equal(again.project, 'grove')
})

test('preset and plain init upgrade previous projects without resetting guides, flows or parity rules', () => {
  const root = folder()
  const existing =
    '# Instructions\r\n\r\n<!-- BEGIN:turborepo-agent-rules -->\r\ncustom\r\n<!-- END:turborepo-agent-rules -->'
  const agents = join(root, 'AGENTS.md')
  writeFileSync(agents, existing)
  assert.deepEqual(init(root, '--preset', 'wondermoney').updatedGuides, guides)
  assert(read(agents).startsWith(existing + '\r\n\r\n' + begin))
  assert(!read(agents).replaceAll('\r\n', '').includes('\n'))
  const files = ['config.yaml', 'flows/sign-in.flow.yaml', 'flows/sign-in-web.flow.yaml', 'parity.yaml']
  const changes = files.map((name) => {
    const f = join(root, '.atlas', name)
    const updated = read(f) + '\n# Local change\n'
    writeFileSync(f, updated)
    return [f, updated]
  })
  const claude = join(root, 'CLAUDE.md')
  writeFileSync(claude, 'Authored intro\n' + begin + '\nold block\n' + end + '\nAuthored footer')
  writeFileSync(agents, existing)
  assert.deepEqual(init(root).updatedGuides, guides)
  assert(!read(claude).includes('old block'))
  assert(read(claude).startsWith('Authored intro\n' + begin))
  assert(read(claude).endsWith(end + '\nAuthored footer'))
  assert.deepEqual(init(root, '--preset', 'wondermoney').updatedGuides, [])
  for (const [file, text] of changes) assert.equal(read(file), text)
  assert(!existsSync(join(root, '.atlas/flows/start.flow.yaml')))
})

test('linked guides share one block and external links are left alone', () => {
  const root = folder()
  const agents = join(root, 'AGENTS.md')
  const claude = join(root, 'CLAUDE.md')
  writeFileSync(agents, '# Original')
  symlinkSync('AGENTS.md', claude)
  initialize(root)
  assert.equal(read(claude).split(begin).length, 2)
  assert(lstatSync(claude).isSymbolicLink())
  const other = folder()
  symlinkSync(agents, join(other, 'CLAUDE.md'))
  const before = read(agents)
  assert.throws(() => initialize(other), /inside the project/)
  assert.equal(read(agents), before)
  assert(!existsSync(join(other, 'AGENTS.md')))
})

test('broken or repeated markers fail before either guide or config is written', () => {
  for (const broken of [begin, end, end + '\n' + begin, begin + '\n' + begin + '\n' + end]) {
    const root = folder()
    writeFileSync(join(root, 'CLAUDE.md'), broken)
    assert.throws(() => initialize(root), /markers/)
    assert.equal(read(join(root, 'CLAUDE.md')), broken)
    assert(!existsSync(join(root, 'AGENTS.md')))
    assert(!existsSync(join(root, '.atlas')))
  }
})

test('live doctor detects loopback servers, suggests a real capture and leaves remote URLs unchecked', async () => {
  const root = folder()
  initialize(root)
  const p = loadProject(root)
  const server = createServer((socket) => socket.end())
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  try {
    const addr = server.address()
    assert(addr && typeof addr !== 'string')
    p.config.profiles.desktop.url = 'http://127.0.0.1:' + addr.port
    p.config.profiles.phone.url = 'https://example.com'
    const result = await doctor(p, undefined, true)
    assert.equal(result.checks.desktop.state, 'detected')
    assert.equal(result.checks.phone.state, 'unchecked')
    assert.equal(result.ok, false)
    assert(
      result.nextSteps.some((s) => s.includes('atlas capture --journey start --profile desktop --json')),
    )
  } finally {
    server.close()
  }
  const stopped = await doctor(p, 'desktop', true)
  assert.equal(stopped.checks.desktop.state, 'missing')
  assert(stopped.nextSteps.some((s) => s.includes('Start the local web app')))
  assert(!stopped.nextSteps.some((s) => s.includes('atlas capture')))
  const missing = await guidance(p, ['desktop'], { chromium: false }, false)
  assert.match(missing.nextSteps[0], /install.sh/)
  assert.deepEqual(missing.checks, {})
})

test('live guidance identifies placeholder app IDs before using a device', async () => {
  const root = folder()
  writeFileSync(join(root, 'package.json'), JSON.stringify({ dependencies: { expo: '1' } }))
  initialize(root)
  const p = loadProject(root)
  const { checks, nextSteps } = await guidance(
    p,
    ['ios', 'android'],
    { xcrun: true, adb: true, maestro: true },
    true,
  )
  for (const name of ['ios', 'android']) {
    assert.equal(checks[name].state, 'missing')
    assert.match(checks[name].detail, /appId and scheme/)
  }
  assert(!nextSteps.some((s) => s.includes('atlas capture')))
})

test('live device checks inspect simulators and emulators only and explain missing builds', async () => {
  const root = folder()
  initialize(root, undefined, 'wondermoney')
  const p = loadProject(root)
  const bin = folder()
  const tool = (name: string, body: string) =>
    writeFileSync(join(bin, name), '#!/bin/sh\n' + body, { mode: 0o700 })
  tool(
    'xcrun',
    `case "$*" in
   "simctl list devices booted --json") echo '{"devices":{"test":[{"udid":"SIM-ID"}]}}';;
   "simctl get_app_container SIM-ID money.wonder.app app") echo '/test/Grove.app';;
   *) exit 1;;
  esac`,
  )
  tool(
    'adb',
    `case "$*" in
   devices) echo 'physical-device device'; echo 'emulator-5554 device'; echo 'emulator-5558 device';;
   "-s emulator-5554 shell pm path money.wonder.app") echo 'package:/test/Grove.apk';;
   "-s emulator-5558 shell pm path money.wonder.app") exit 1;;
   *) echo "$*" > "${bin}/unexpected"; exit 1;;
  esac`,
  )
  const old = process.env.PATH
  process.env.PATH = bin
  try {
    const tools = { xcrun: true, adb: true, maestro: true }
    const result = await guidance(p, ['ios', 'android'], tools, true)
    assert.equal(result.checks.ios.state, 'detected')
    assert.equal(result.checks.android.state, 'detected')
    assert(!existsSync(join(bin, 'unexpected')))
    const pinned = await guidance(p, ['ios', 'android'], tools, true, undefined, {
      ios: 'SIM-ID',
      android: 'emulator-5554',
    })
    assert.equal(pinned.checks.ios.state, 'detected')
    assert.equal(pinned.checks.android.state, 'detected')
    const empty = await guidance(p, ['android'], tools, true, undefined, { android: 'emulator-5558' })
    assert.equal(empty.checks.android.state, 'missing')
    assert.match(empty.checks.android.detail, /install the test build/)
    const res = spawnSync(
      process.execPath,
      [
        cli,
        'doctor',
        '--root',
        root,
        '--live',
        '--profile',
        'ios,android',
        '--ios',
        'SIM-ID',
        '--android',
        'emulator-5556',
        '--json',
      ],
      { encoding: 'utf8' },
    )
    assert.equal(res.status, 1)
    const checked = JSON.parse(res.stdout)
    assert.equal(checked.checks.ios.state, 'detected')
    assert.equal(checked.checks.android.state, 'missing')
    const absent = await guidance(p, ['ios', 'android'], tools, true, undefined, {
      ios: 'OTHER-SIM',
      android: 'emulator-5556',
    })
    assert.equal(absent.checks.ios.state, 'missing')
    assert.equal(absent.checks.android.state, 'missing')
    assert(absent.nextSteps.some((s) => s.includes('--android emulator-5556')))
    await assert.rejects(
      guidance(p, ['android'], tools, true, undefined, { android: 'physical-device' }),
      /emulator/,
    )
    await assert.rejects(guidance(p, ['desktop'], tools, true, undefined, { ios: 'SIM-ID' }), /profile/)
    await assert.rejects(guidance(p, ['ios'], tools, false, undefined, { ios: 'SIM-ID' }), /--live/)
    assert(!existsSync(join(bin, 'unexpected')))
    p.config.profiles.ios.appId = 'dev.example.missing'
    const missing = await guidance(p, ['ios'], tools, true)
    assert.match(missing.checks.ios.detail, /install the test build/)
    assert.equal(missing.checks.ios.state, 'missing')
  } finally {
    process.env.PATH = old
  }
})

test('temporary port captures feed one Trazo history and grouped OpenPencil boards', async () => {
  const root = folder()
  cpSync(join(import.meta.dirname, '../examples/demo'), root, { recursive: true })
  appendFileSync(join(root, '.atlas/config.yaml'), '\ndirectory: boards\n')
  const server = httpServer((_req, res) => {
    res.setHeader('content-type', 'text/html')
    res.end(read(join(root, 'index.html')))
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  try {
    const addr = server.address()
    assert(addr && typeof addr !== 'string')
    const flags = ['--web-port', String(addr.port), '--root', root, '--json']
    const check = JSON.parse(
      execFileSync(process.execPath, [cli, 'doctor', '--live', ...flags], { encoding: 'utf8' }),
    )
    assert.equal(check.ok, true)
    assert(
      check.nextSteps.some(
        (s: string) => s.includes('atlas capture') && s.includes('--web-port ' + addr.port),
      ),
    )
    const { stdout } = await promisify(execFile)(process.execPath, [cli, 'capture', ...flags])
    const first = JSON.parse(stdout)
    assert.equal(first.shots, 4)
    assert.equal(loadProject(root).config.profiles.desktop.url, 'http://127.0.0.1:41731')
    const p = loadProject(root)
    const legacy = openRun(p, first.id)
    delete legacy.run.trazo
    writeFileSync(first.manifest, JSON.stringify(legacy.run))
    const initial = await review(p, [first.id])
    try {
      assert.equal(initial.shots, 4)
      const second = JSON.parse(
        (await promisify(execFile)(process.execPath, [cli, 'capture', '--profile', 'phone', ...flags]))
          .stdout,
      )
      const ids = [first.id, second.id]
      const combined = await review(p, ids)
      assert.equal(combined.pid, initial.pid)
      assert.equal(combined.started, false)
      assert.equal(combined.shots, 6)
      const model = (await (await fetch(new URL('/model.json', combined.url))).json()) as {
        runs: unknown[]
        captures: { image: string }[]
      }
      assert.equal(model.runs.length, 3)
      assert.equal(model.captures.length, 6)
      const args = [cli, 'sync', '--run', ids.join(','), '--root', root, '--json']
      const boards = JSON.parse(execFileSync(process.execPath, args, { encoding: 'utf8' }))
      assert.deepEqual(boards.ids, ids)
      for (const file of [boards.journeys, boards.parity]) {
        assert(file.startsWith(join(p.design, 'runs', 'group-')))
        const graph = await parseFigFile(readFileSync(file))
        const nodes = graph.getChildren(graph.getPages()[0].id)
        assert.equal(nodes.filter((n) => n.type === 'RECTANGLE').length, 6)
        assert.equal(
          nodes.filter((n) => n.type === 'CONNECTOR').length,
          file === boards.journeys ? 3 : 0,
        )
        for (const id of ids) assert(nodes.some((n) => n.name.includes(id)))
      }
      await assert.rejects(review(p, [first.id, 'unfinished']), /No completed capture/)
      await assert.rejects(review({ ...p, workspace: 'other' }, [first.id]), /another workspace/)
      const { image } = model.captures[0]
      rmSync(join(p.storage, 'review', 'objects', image.slice(0, 2), image.slice(2) + '.webp'))
      await assert.rejects(review(p, ids), /Missing Trazo object/)
      const { run } = openRun(p, second.id)
      run.trazo!.phone = 'missing'
      writeFileSync(second.manifest, JSON.stringify(run))
      await assert.rejects(review(p, [second.id]), /matching Trazo run/)
      writeFileSync(join(legacy.dir, legacy.run.shots[0].tree), '{}')
      await assert.rejects(review(p, [first.id]), /matching Trazo run/)
    } finally {
      process.kill(initial.pid, 'SIGTERM')
    }
  } finally {
    server.close()
  }
})

test('port overrides require a valid port and a single selected local web origin', () => {
  const root = folder()
  initialize(root, undefined, 'wondermoney')
  const p = loadProject(root)
  for (const port of ['0', '65536', '-1', '1.5', '80/path', ''])
    assert.throws(() => overrideWebPort(p, port), /integer/)
  assert.throws(() => overrideWebPort(p, '4321', 'ios'), /loopback/)
  const { desktop, phone } = p.config.profiles
  phone.url = 'http://localhost:9000/'
  assert.throws(() => overrideWebPort(p, '4321'), /loopback/)
  phone.url = 'https://example.com'
  assert.throws(() => overrideWebPort(p, '4321', 'phone'), /loopback/)
  desktop.url = 'http://127.0.0.1:3000/en?demo=1'
  overrideWebPort(p, '4321', 'desktop,ios')
  assert.equal(desktop.url, 'http://127.0.0.1:4321/en?demo=1')
  assert.equal(phone.url, 'https://example.com')
})
