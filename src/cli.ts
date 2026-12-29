import { parseArgs } from 'node:util'
import { cpSync, existsSync, readdirSync } from 'node:fs'
import { resolve, join } from 'node:path'
import { initialize, loadProject } from './project.ts'
import { capture, doctor } from './integrations/trazo.ts'
import { device } from './integrations/device.ts'
import { compare } from './compare.ts'
import { report } from './report.ts'

const help = `App Atlas · capture a journey and compare its screens

  atlas init [--name slug | --preset wondermoney]
  atlas doctor [--profile desktop,phone]
  atlas device --ios UDID | --android SERIAL -- open APP_ID
  atlas capture [--journey account] [--profile desktop,ios] [--ios UDID] [--android SERIAL]
                [--changed [--base main]]
  atlas runs
  atlas compare [--run ID] [--baseline ID] [--fail-on-missing]
  atlas report [--run ID] [--baseline ID]
  atlas sync [--run ID] [--out DIR]
  atlas demo

All commands accept --root DIR and --json. Place Atlas flags before -- for device.
Default run is the latest completed capture in this checkout, including partial runs.`

const str = { type: 'string' } as const,
  bool = { type: 'boolean' } as const
const [command, ...args] = process.argv.slice(2)
const json = args.includes('--json')
process.umask(0o077)

async function main() {
  if (!command || ['help', '--help', '-h'].includes(command) || args.includes('--help')) return help
  const { values: v, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      json: bool,
      root: str,
      name: str,
      preset: str,
      profile: str,
      journey: str,
      changed: bool,
      base: str,
      ios: str,
      android: str,
      run: str,
      baseline: str,
      out: str,
      'fail-on-missing': bool,
    },
  })
  if (command !== 'device' && positionals.length)
    throw new Error('Unexpected arguments ' + positionals.join(' '))
  const allowed: Record<string, string[]> = {
    init: ['name', 'preset'],
    doctor: ['profile'],
    device: ['ios', 'android'],
    capture: ['profile', 'journey', 'ios', 'android', 'base', 'changed'],
    runs: [],
    compare: ['run', 'baseline', 'fail-on-missing'],
    report: ['run', 'baseline'],
    sync: ['run', 'out'],
    demo: [],
  }
  if (!Object.hasOwn(allowed, command)) throw new Error('Unknown command. Run atlas --help.')
  for (const key of Object.keys(v))
    if (!['root', 'json', ...allowed[command]].includes(key))
      throw new Error('Unexpected --' + key + ' for ' + command)
  const root = resolve(v.root ?? '.')
  if (command === 'init') {
    if (v.preset === undefined) return initialize(root, v.name)
    if (v.preset !== 'wondermoney' || v.name !== undefined)
      throw new Error('Use --preset wondermoney by itself.')
    const dir = join(root, '.atlas')
    if (existsSync(dir)) throw new Error('Keeping existing ' + dir)
    cpSync(join(import.meta.dirname, '../examples/wondermoney/.atlas'), dir, {
      recursive: true,
      errorOnExist: true,
      force: false,
    })
    return {
      dir,
      project: v.preset,
      todos: ['Verify local server URL, language and signed-out test builds before capture.'],
    }
  }
  if (command === 'demo') {
    const { demo } = await import('./demo.ts')
    const { p, result } = await demo()
    const { sync } = await import('./integrations/openpencil.ts')
    const review = compare(p, result.id)
    return { root: p.root, capture: result, report: report(review), boards: await sync(p, review) }
  }
  const p = loadProject(root)
  switch (command) {
    case 'doctor': {
      const result = await doctor(p, v.profile)
      if (!result.ok) process.exitCode = 1
      return result
    }
    case 'device':
      return device(p, positionals, v)
    case 'capture':
      if (v.base !== undefined && !v.changed) throw new Error('--base requires --changed')
      return capture(p, v)
    case 'runs': {
      const path = join(p.storage, 'runs')
      return existsSync(path)
        ? readdirSync(path)
            .filter((id) => existsSync(join(path, id, 'run.json')))
            .sort()
            .reverse()
        : []
    }
    case 'compare': {
      const review = compare(p, v.run, v.baseline)
      if (v['fail-on-missing'] && review.missing) process.exitCode = 2
      return review
    }
    case 'report':
      return report(compare(p, v.run, v.baseline))
    case 'sync': {
      const { sync } = await import('./integrations/openpencil.ts')
      return sync(p, compare(p, v.run), v.out)
    }
  }
}

try {
  const result = await main()
  if (result !== undefined)
    console.log(
      json
        ? JSON.stringify(result)
        : typeof result === 'string'
          ? result
          : JSON.stringify(result, null, 2),
    )
} catch (err) {
  const error = err instanceof Error ? err.message : String(err)
  if (json) console.log(JSON.stringify({ error }))
  else console.error('Atlas · ' + error)
  process.exitCode = 1
}
