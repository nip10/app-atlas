import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { execFile, execFileSync } from 'node:child_process'
import { cpSync, existsSync, lstatSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { once } from 'node:events'
import { createServer } from 'node:net'
import { createServer as httpServer } from 'node:http'
import { promisify } from 'node:util'
import { initialize, loadProject, overrideWebPort, read } from '../src/project.ts'
import { doctor } from '../src/integrations/trazo.ts'
import { guidance } from '../src/readiness.ts'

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
    for (const instruction of ['.atlas/SETUP.md', '--web-port', 'atlas device'])
      assert(text.includes(instruction))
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
   devices) echo 'physical-device device'; echo 'emulator-5554 device';;
   "-s emulator-5554 shell pm path money.wonder.app") echo 'package:/test/Grove.apk';;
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
    p.config.profiles.ios.appId = 'dev.example.missing'
    const missing = await guidance(p, ['ios'], tools, true)
    assert.match(missing.checks.ios.detail, /install the test build/)
    assert.equal(missing.checks.ios.state, 'missing')
  } finally {
    process.env.PATH = old
  }
})

test('doctor and capture use the temporary port only for this invocation', async () => {
  const root = folder()
  cpSync(join(import.meta.dirname, '../examples/demo'), root, { recursive: true })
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
    assert.equal(JSON.parse(stdout).shots, 4)
    assert.equal(loadProject(root).config.profiles.desktop.url, 'http://127.0.0.1:41731')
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
