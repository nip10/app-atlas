import { parseArgs } from 'node:util'
import { existsSync, readdirSync } from 'node:fs'
import { resolve, join } from 'node:path'
import { catalog, initialize, loadProject, overrideWebPort } from './project.ts'
import { capture, doctor } from './integrations/trazo.ts'
import { device } from './integrations/device.ts'
import { compare, compareShared } from './compare.ts'
import {
  baselineStatus,
  exportBaseline,
  importBaseline,
  mergeBundle,
  updateBaseline,
} from './baseline.ts'
import { report } from './report.ts'
import { selectedRuns } from './runs.ts'

const help = `App Atlas · capture a journey and compare its screens

  atlas init [--name slug | --preset wondermoney]   Set up .atlas and refresh AGENTS.md and CLAUDE.md
  atlas catalog [--module NAME] [--journey ID] [--profile desktop,ios] [--changed [--base main]]
  atlas doctor [--profile desktop,phone] [--live [--ios UDID] [--android SERIAL]]
  atlas device --ios UDID | --android SERIAL -- open APP_ID
  atlas capture [--journey account] [--profile desktop,ios] [--ios UDID] [--android SERIAL]
                [--changed [--base main]]
  atlas runs
  atlas compare [--run ID] [--baseline ID | --baseline shared] [--fail-on-missing]
  atlas baseline [--module NAME] [--journey ID]    Check the captures shared by every checkout
  atlas baseline --run ID[,ID...]                  Share clean, merged captures from this checkout
  atlas baseline --import                          Collect the best captures from every checkout
  atlas baseline --export FILE [--profile desktop] Write the clean shared captures to one file
  atlas baseline --from FILE                       Add the captures of an exported file
  atlas compare --shared [--module NAME] [--journey ID] [--profile desktop,ios]
  atlas review --run ID[,ID...]                    Verify and serve QA history in local Trazo
  atlas review --stop                              Stop this checkout's Trazo server
  atlas sync [--run ID[,ID...]] [--out DIR]        Generate OpenPencil boards
  atlas sync --shared [--module NAME]              Refresh one pair of boards per module
  atlas report [--run ID] [--baseline ID]          Optional offline HTML export on explicit request
  atlas demo

For doctor and capture, --web-port PORT targets a temporary loopback server without editing YAML.
All commands accept --root DIR and --json. Place Atlas flags before -- for device.
Where optional, --run defaults to the latest completed capture in this checkout, including partial runs.`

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
      live: bool,
      name: str,
      preset: str,
      profile: str,
      module: str,
      'web-port': str,
      journey: str,
      changed: bool,
      base: str,
      ios: str,
      android: str,
      run: str,
      stop: bool,
      baseline: str,
      out: str,
      shared: bool,
      import: bool,
      export: str,
      from: str,
      'fail-on-missing': bool,
    },
  })
  if (command !== 'device' && positionals.length)
    throw new Error('Unexpected arguments ' + positionals.join(' '))
  const allowed: Record<string, string[]> = {
    init: ['name', 'preset'],
    catalog: ['module', 'journey', 'profile', 'changed', 'base'],
    doctor: ['profile', 'live', 'web-port', 'ios', 'android'],
    device: ['ios', 'android'],
    capture: ['profile', 'web-port', 'journey', 'ios', 'android', 'base', 'changed'],
    runs: [],
    compare: ['run', 'baseline', 'fail-on-missing', 'shared', 'module', 'journey', 'profile'],
    baseline: ['run', 'import', 'export', 'from', 'module', 'journey', 'profile'],
    review: ['run', 'stop'],
    report: ['run', 'baseline'],
    sync: ['run', 'out', 'shared', 'module'],
    demo: [],
  }
  if (!Object.hasOwn(allowed, command)) throw new Error('Unknown command. Run atlas --help.')
  for (const key of Object.keys(v))
    if (!['root', 'json', ...allowed[command]].includes(key))
      throw new Error('Unexpected --' + key + ' for ' + command)
  const root = resolve(v.root ?? '.')
  if (command === 'init') return initialize(root, v.name, v.preset)
  if (command === 'demo') {
    const { demo } = await import('./demo.ts')
    const { p, result } = await demo()
    const { sync } = await import('./integrations/openpencil.ts')
    const review = compare(p, result.id)
    return {
      root: p.root,
      capture: result,
      review: 'atlas review --root ' + JSON.stringify(p.root) + ' --run ' + review.id + ' --json',
      boards: await sync(p, review),
    }
  }
  if (v.shared && (v.run !== undefined || v.baseline !== undefined))
    throw new Error('Use either --shared or a run ID.')
  if (!v.shared && ['compare', 'sync'].includes(command) && (v.module ?? v.journey ?? v.profile))
    throw new Error('Use --module, --journey and --profile with --shared.')
  const p = loadProject(root)
  if (v['web-port'] !== undefined) overrideWebPort(p, v['web-port'], v.profile)
  switch (command) {
    case 'catalog':
      return catalog(p, v)
    case 'doctor': {
      const result = await doctor(p, v.profile, v.live, v['web-port'], v)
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
      const review = v.shared ? compareShared(p, v) : compare(p, v.run, v.baseline)
      if (v['fail-on-missing'] && review.missing) process.exitCode = 2
      return review
    }
    case 'baseline': {
      const filtered = v.module ?? v.journey ?? v.profile
      const actions = [v.import, v.run, v.from, v.export].filter((x) => x !== undefined).length
      if (actions > 1 || (actions && filtered !== undefined && v.export === undefined))
        throw new Error('Use --import, --run, --from, --export or status filters separately.')
      if (v.export !== undefined) return exportBaseline(p, v.export, v)
      if (v.from !== undefined) return mergeBundle(p, v.from)
      if (v.import) return importBaseline(p)
      if (v.run !== undefined) return updateBaseline(p, selectedRuns(v.run))
      return baselineStatus(p, v)
    }
    case 'review': {
      const { review, stopReview } = await import('./integrations/review.ts')
      if (v.stop) {
        if (v.run !== undefined) throw new Error('Use either --stop or --run for review.')
        return stopReview(p)
      }
      return review(p, selectedRuns(v.run ?? ''))
    }
    case 'report':
      return report(compare(p, v.run, v.baseline))
    case 'sync': {
      const { sync, syncShared } = await import('./integrations/openpencil.ts')
      if (v.shared) return syncShared(p, v.module, v.out)
      const runs = v.run === undefined ? [compare(p)] : selectedRuns(v.run).map((id) => compare(p, id))
      return sync(p, runs, v.out)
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
