import { promisify } from 'node:util'
import { spawnSync, execFile } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { stringify, parse } from 'yaml'
import sharp from 'sharp'
import { chromium } from 'playwright'
import { catalog, flowFor, flowPath, select, read, type Project } from '../project.ts'
import { guidance, needsNativeConfig, type NativeTargets } from '../readiness.ts'
import { atomic, lock, newRun, runDir, type Shot } from '../runs.ts'

const modules = join(import.meta.dirname, '../../node_modules')
const localMaestro = join(modules, '../.tools/maestro/bin/maestro')
const maestroBin = () =>
  process.env.MAESTRO_BIN ||
  (existsSync(localMaestro)
    ? localMaestro
    : spawnSync('which', ['maestro'], { encoding: 'utf8' }).stdout.trim() || 'maestro')
const toolEnv = () => ({
  ...process.env,
  PATH: join(modules, '../.tools/maestro/bin') + ':' + process.env.PATH,
  MAESTRO_BIN: maestroBin(),
  TRAZO_DRIVE: 'maestro',
  MAESTRO_CLI_NO_ANALYTICS: '1',
})
export const entry = join(modules, '@sivefunc/trazo/main.js')
export function configure(p: Project, name: string | undefined, dir: string) {
  const app: Record<string, string> = { kind: 'app' }
  for (const profile of [
    ...Object.values(p.config.profiles),
    p.config.profiles[name ?? p.profiles[0]],
  ]) {
    if (profile.platform === 'web') app.web = profile.url!
    else {
      app[profile.platform] = profile.appId!
      app.scheme = profile.scheme!
    }
  }
  mkdirSync(dir, { recursive: true })
  // The viewer must keep the same config path when profiles change.
  const file = join(dir, name ? name + '.yaml' : 'trazo.yaml')
  writeFileSync(
    file,
    stringify({
      flows: p.flowRoot,
      store: name ? join(p.storage, 'trazo', name) : dir,
      startView: name ? undefined : 'map',
      devices: { physical: 'refuse' },
      targets: { app },
    }),
  )
  return file
}

async function trazo(p: Project, config: string, args: string[]) {
  const proc = await promisify(execFile)(
    process.execPath,
    [entry, ...args, '--config', config, '--json'],
    {
      cwd: p.root,
      encoding: 'utf8',
      env: toolEnv(),
      maxBuffer: 32 * 1024 * 1024,
    },
  ).catch((e) => {
    if (args[0] === 'validate' && e.stdout?.trimStart().startsWith('{')) {
      // Validation exits nonzero for invalid flows. Preserve the structured
      // diagnostics so module manifest notices cannot hide the actual error.
      return { stdout: e.stdout as string }
    }
    throw new Error(
      'Trazo ' +
        args[0] +
        ' failed. ' +
        [e.stdout, e.stderr, e.message].filter(Boolean).join(' ').trim().slice(-3000),
    )
  })
  return JSON.parse(proc.stdout)
}

async function validate(p: Project, names: string[], journeys: string[], allowPlaceholders = false) {
  const config = configure(p, names[0], join(p.storage, 'config'))
  const check = await trazo(p, config, ['validate'])
  if (p.config.modules) {
    // Trazo flags the two Atlas manifests alongside each module's flow directory.
    const manifests = new Set(
      p.config.modules.flatMap((name) =>
        ['journeys.yaml', 'parity.yaml'].map((file) => join(p.flowRoot, name, file)),
      ),
    )
    check.diagnostics = check.diagnostics.filter(
      (d: { code: string; file: string }) => d.code !== 'not-a-flow-file' || !manifests.has(d.file),
    )
  }
  if (!check.ok) throw new Error(JSON.stringify(check.diagnostics))
  for (const name of names) {
    const profile = p.config.profiles[name]
    if (!allowPlaceholders && needsNativeConfig(profile))
      throw new Error('Set the appId and scheme for ' + name + ' in .atlas/config.yaml')
    const supported = journeys.filter((id) =>
      (p.config.journeys[id].profiles ?? p.profiles).includes(name),
    )
    const flows = supported.map((j) => flowFor(p, j, name))
    if (new Set(flows).size !== flows.length)
      throw new Error('Each journey needs a distinct flow for ' + name)
    for (const [index, flow] of flows.entries()) {
      const file = flowPath(p, supported[index], name)
      const doc = existsSync(file) ? parse(read(file)) : undefined
      if (doc?.name !== flow) throw new Error('Expected flow ' + flow + ' in ' + file)
      // Trazo validates syntax and references. Check the Atlas state sequence
      // for self-contained flows before touching the app. Composed flows are
      // checked against the expanded steps at capture time.
      if (p.config.modules && !doc.from && !doc.steps.some((s: { use?: unknown }) => s.use)) {
        const screens = p.config.journeys[supported[index]].screens
        const actual = doc.steps
          .filter(
            (s: { screen?: string; only?: string[] }) =>
              s.screen && screens.includes(s.screen) && (!s.only || s.only.includes(profile.platform)),
          )
          .map((s: Step) => s.screen)
        if (actual.join() !== screens.join())
          throw new Error('Expected ' + screens.join(' → ') + ' in ' + file + ' for ' + name)
      }
    }
  }
  return check
}

export async function doctor(
  p: Project,
  filter?: string,
  live = false,
  webPort?: string,
  targets: NativeTargets = {},
) {
  const names = select(p.profiles, filter)
  const validation = await validate(p, names, p.journeys, live)
  const inventory = catalog(p, { profile: filter })
  const platforms = names.map((k) => p.config.profiles[k].platform)
  const installed = (tool: string) => spawnSync('which', [tool], { stdio: 'ignore' }).status === 0
  const required: Record<string, boolean> = {}
  if (platforms.includes('web')) required.chromium = existsSync(chromium.executablePath())
  if (platforms.includes('ios')) required.xcrun = installed('xcrun')
  if (platforms.includes('android')) required.adb = installed('adb')
  let maestro: string | undefined
  if (platforms.some((k) => k !== 'web')) {
    const res = spawnSync(maestroBin(), ['--version'], {
      env: toolEnv(),
      encoding: 'utf8',
      timeout: 20000,
    })
    maestro = res.stdout?.match(/\b\d+\.\d+\.\d+\b/)?.[0]
    required.maestro =
      !!maestro && res.status === 0 && maestro.startsWith('2.') && Number(maestro.split('.')[1]) >= 13
  }
  const versions = Object.fromEntries(
    ['@sivefunc/trazo', 'playwright', 'agent-device', '@open-pencil/cli'].map((k) => [
      k,
      JSON.parse(read(join(modules, k, 'package.json'))).version,
    ]),
  )
  const { checks, nextSteps } = await guidance(p, names, required, live, webPort, targets)
  const missingGuidelines = p.config.guidelines.filter((f) => !existsSync(join(p.root, f)))
  if (missingGuidelines.length)
    nextSteps.unshift(
      'Review the missing design guide paths in .atlas/config.yaml. ' + missingGuidelines.join(', '),
    )
  return {
    ok:
      Object.values(required).every(Boolean) &&
      Object.values(checks).every((c) => c.state === 'detected'),
    project: p.config.project,
    profiles: names,
    flows: validation.flows,
    node: process.version,
    maestro,
    versions,
    required,
    missingGuidelines,
    journeys: inventory.journeys.map((j) => j.id),
    modules: inventory.modules,
    counts: inventory.counts,
    checks,
    nextSteps,
    storage: p.storage,
    design: p.design,
    diagnostics: validation.diagnostics,
  }
}

interface Step {
  screen?: string
  result: string
  tree?: string
  image?: string
  platform: string
}
interface Flow {
  name: string
  result: string
  steps: Step[]
}
interface Options {
  profile?: string
  journey?: string
  changed?: boolean
  base?: string
  ios?: string
  android?: string
}

async function save(
  dir: string,
  profile: string,
  journey: string,
  screen: string,
  step: Step,
): Promise<Shot> {
  if (step.result !== 'ok' || !step.image || !step.tree)
    throw new Error('Missing evidence for ' + [journey, screen, profile].join('/'))
  const stem = [profile, journey, screen].join('/')
  const image = stem + '.webp',
    tree = stem + '.json'
  mkdirSync(join(dir, profile, journey), { recursive: true })
  const info = await sharp(step.image).metadata()
  if (info.format === 'webp') copyFileSync(step.image, join(dir, image))
  else await sharp(step.image).webp({ lossless: true }).toFile(join(dir, image))
  JSON.parse(read(step.tree))
  copyFileSync(step.tree, join(dir, tree))
  return { profile, journey, screen, image, tree, width: info.width, height: info.height }
}

export async function capture(p: Project, options: Options = {}) {
  const requested = select(p.profiles, options.profile)
  const scope = options.changed ? catalog(p, options).journeys : undefined
  const journeys = scope ? scope.map((j) => j.id) : select(p.journeys, options.journey)
  if (!journeys.length)
    return {
      skipped: true,
      reason: 'No matching changes',
      nextSteps: [
        'No run was created. To capture explicitly, rerun the same command without --changed and --base.',
      ],
    }
  // A run has a rectangular journey/profile matrix. Never attempt a native-only
  // flow in a browser or silently omit an explicitly requested profile.
  const names = scope
    ? requested.filter((profile) => scope.some((j) => j.targets.some((t) => t.profile === profile)))
    : requested.filter((profile) =>
        journeys.every((id) => (p.config.journeys[id].profiles ?? p.profiles).includes(profile)),
      )
  if (
    !names.length ||
    (scope
      ? scope.some((j) => j.targets.length !== names.length)
      : options.profile !== undefined && names.length !== requested.length)
  )
    throw new Error(
      'Unsupported journey/profile combination. Use atlas catalog --json and split captures by supported profile and fixture.',
    )
  for (const name of names) {
    const fixtures = new Set(
      journeys
        .map((id) => {
          const fixture = p.config.journeys[id].fixture
          return typeof fixture === 'string' ? fixture : fixture?.[name]
        })
        .filter(Boolean),
    )
    if (fixtures.size > 1)
      throw new Error(
        'Select journeys using the same fixture for ' + name + '. See atlas catalog --json.',
      )
  }
  await validate(p, names, journeys)
  for (const name of names) {
    const platform = p.config.profiles[name].platform
    if (platform !== 'web' && !options[platform])
      throw new Error(
        'Specify --' + platform + ' <device-id> or narrow --profile to the desired profiles.',
      )
  }
  const run = newRun(p, names, journeys)
  run.trazo = {}
  const dir = runDir(p, run.id)
  for (const name of names) {
    const { platform, viewport } = p.config.profiles[name]
    const device = platform === 'web' ? undefined : options[platform]
    const release = lock(p.home, device ? 'device-' + device : 'browser-' + p.storage + '-' + name)
    try {
      const file = configure(p, name, join(dir, 'config'))
      const flows = journeys.map((j) => flowFor(p, j, name))
      const flags = device ? ['--device', device] : ['--viewport', viewport!.join('x')]
      const result = (await trazo(p, file, ['run', ...flows, '--platform', platform, ...flags])) as {
        runId: string
        result: string
        flows: Flow[]
      }
      if (result.result !== 'ok' || !result.runId) throw new Error('Incomplete Trazo run for ' + name)
      run.trazo[name] = result.runId
      for (const [index, journey] of journeys.entries()) {
        const flow = result.flows.find((f) => f.name === flows[index])
        if (!flow || flow.result !== 'ok') throw new Error('Missing or failed flow ' + flows[index])
        const screens = run.journeys[journey].screens
        const steps = flow.steps.filter((s) => s.screen && screens.includes(s.screen))
        if (
          steps.length !== screens.length ||
          steps.some((s, i) => s.screen !== screens[i] || s.platform !== platform)
        )
          throw new Error(
            'Expected ' +
              screens.join(' → ') +
              ' in ' +
              flow.name +
              ' for ' +
              name +
              '. Got ' +
              steps.map((s) => s.screen).join(' → '),
          )
        for (const [i, step] of steps.entries())
          run.shots.push(await save(dir, name, journey, screens[i], step))
      }
    } finally {
      release()
    }
  }
  const manifest = join(dir, 'run.json')
  atomic(manifest, JSON.stringify(run, null, 2))
  return {
    id: run.id,
    project: run.project,
    profiles: names,
    journeys,
    partial: run.partial,
    shots: run.shots.length,
    trazo: run.trazo,
    manifest,
    nextSteps: ['compare', 'review', 'sync'].map(
      (command) => 'atlas ' + command + ' --run ' + run.id + ' --json',
    ),
  }
}
