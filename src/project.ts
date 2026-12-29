import { cpSync, existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { homedir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { execFileSync } from 'node:child_process'
import { parse, stringify } from 'yaml'
import { z } from 'zod'
import { prepareGuides } from './guides.ts'

export const slug = z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/)
const label = z.string().trim().min(1)
const flow = z.strictObject({
  title: label.optional(),
  screens: z.array(slug).min(1),
  flows: z.record(slug, slug).default({}),
  sources: z.array(label).default([]),
})
const profile = z
  .strictObject({
    platform: z.enum(['web', 'ios', 'android']),
    viewport: z.tuple([z.int().positive(), z.int().positive()]).optional(),
    url: z.url({ protocol: /^https?$/ }).optional(),
    appId: label.optional(),
    scheme: label.optional(),
  })
  .refine(
    (v) => (v.platform === 'web' ? !!v.url && !!v.viewport : !!v.appId && !!v.scheme),
    'Web requires url and viewport. Native devices require appId and scheme.',
  )
const rule = z.strictObject({
  label,
  any: z.array(label).min(1),
  profiles: z.array(slug).optional(),
})
export const settings = z.strictObject({
  project: slug,
  profiles: z.record(slug, profile),
  journeys: z.record(slug, flow),
  guidelines: z.array(label).default([]),
  directory: label.optional(),
  shared: z.array(label).default([]),
})
const expectations = z.record(
  slug,
  z.strictObject({
    checks: z.array(rule).default([]),
    notes: z.array(label).default([]),
  }),
)
export type Profile = z.infer<typeof profile>
export type Project = ReturnType<typeof loadProject>

export const read = (file: string) => readFileSync(file, 'utf8')
export const digest = (data: string | Uint8Array) => createHash('sha256').update(data).digest('hex')
export function git(root: string, ...args: string[]) {
  return execFileSync('git', args, {
    cwd: root,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trimEnd()
}
export function revision(root: string) {
  try {
    return {
      commit: git(root, 'rev-parse', 'HEAD'),
      branch: git(root, 'branch', '--show-current'),
      dirty: !!git(root, 'status', '--porcelain'),
    }
  } catch {
    return { commit: null, branch: null, dirty: null }
  }
}
export function locate(cwd: string) {
  let dir = realpathSync(cwd)
  while (true) {
    if (existsSync(join(dir, '.atlas/config.yaml'))) return dir
    if (dir === dirname(dir) || existsSync(join(dir, '.git')))
      throw new Error('No .atlas/config.yaml. Run atlas init in your project.')
    dir = dirname(dir)
  }
}
export function loadProject(root: string) {
  root = locate(root)
  const folder = join(root, '.atlas')
  const config = settings.parse(parse(read(join(folder, 'config.yaml'))))
  const parity = join(folder, 'parity.yaml')
  const rules = expectations.parse(existsSync(parity) ? (parse(read(parity)) ?? {}) : {})
  const profiles = Object.keys(config.profiles)
  const journeys = Object.keys(config.journeys)
  if (!profiles.length || !journeys.length)
    throw new Error('Configure at least one profile and one journey.')
  const screens = new Set<string>()
  for (const [name, j] of Object.entries(config.journeys)) {
    if (new Set(j.screens).size !== j.screens.length)
      throw new Error('Use distinct state names for repeated screens in ' + name)
    j.screens.forEach((s) => screens.add(s))
    for (const key of Object.keys(j.flows)) {
      if (![...profiles, 'web', 'ios', 'android'].includes(key))
        throw new Error('Unknown flow override ' + key)
    }
  }
  for (const [key, r] of Object.entries(rules)) {
    if (!screens.has(key)) throw new Error('No matching screen for parity rule ' + key)
    for (const check of r.checks)
      for (const id of check.profiles ?? []) {
        if (!profiles.includes(id)) throw new Error('Unknown parity profile ' + id)
      }
  }
  const workspace = digest(root).slice(0, 12)
  const home = resolve(process.env.ATLAS_HOME || join(homedir(), '.atlas'))
  const storage = join(home, 'projects', config.project, workspace)
  const design = config.directory
    ? resolve(root, config.directory.replace(/^~\//, homedir() + '/'))
    : join(homedir(), 'Design', config.project)
  return { root, folder, config, rules, profiles, journeys, storage, home, workspace, design }
}
export function select(all: string[], filter?: string) {
  if (filter === undefined) return all
  const requested = [...new Set(filter.split(','))]
  for (const id of requested)
    if (!all.includes(id)) throw new Error('Unknown selection ' + id + '. Choose from ' + all.join(', '))
  return requested
}
// Per invocation only. Never redirect a remote profile or collapse unrelated apps onto one port.
export function overrideWebPort(p: Project, port: string, filter?: string) {
  if (!/^[1-9]\d{0,4}$/.test(port) || Number(port) > 65535)
    throw new Error('Use --web-port with an integer from 1 to 65535.')
  const web = select(p.profiles, filter)
    .map((key) => p.config.profiles[key])
    .filter((profile) => profile.platform === 'web')
    .map((profile) => ({ profile, url: new URL(profile.url!) }))
  if (
    new Set(web.map(({ url }) => url.origin)).size !== 1 ||
    !['localhost', '127.0.0.1', '[::1]'].includes(web[0].url.hostname)
  )
    throw new Error('Select web profiles with one loopback origin for --web-port.')
  for (const { profile, url } of web) {
    url.port = port
    profile.url = url.href
  }
}

export function affected(p: Project, paths: string[]) {
  const match = (f: string, pattern: string) =>
    f === pattern || f.startsWith(pattern.replace(/\/$/, '') + '/')
  if (!paths.length) return []
  const hits = new Set<string>()
  for (const f of paths) {
    if (f.startsWith('.atlas/') || p.config.shared.some((dir) => match(f, dir))) return p.journeys
    const names = p.journeys.filter((id) => p.config.journeys[id].sources.some((dir) => match(f, dir)))
    if (!names.length) return p.journeys
    for (const id of names) hits.add(id)
  }
  return p.journeys.filter((id) => hits.has(id) || !p.config.journeys[id].sources.length)
}
export function changed(p: Project, base = 'HEAD') {
  const ref = git(p.root, 'rev-parse', '--verify', '--end-of-options', base + '^{commit}')
  const diff = git(p.root, 'diff', '--relative', '--no-renames', '--name-only', '-z', ref, '--', '.')
  const added = git(p.root, 'ls-files', '--others', '--exclude-standard', '-z', '--', '.')
  return affected(p, (diff + added).split('\0').filter(Boolean))
}

export function initialize(root: string, project?: string, preset?: string) {
  if (preset !== undefined && (preset !== 'wondermoney' || project !== undefined))
    throw new Error('Use --preset wondermoney by itself.')

  const updateGuides = prepareGuides(root)
  const dir = join(root, '.atlas')
  const configCreated = !existsSync(join(dir, 'config.yaml'))
  const todos: string[] = []
  if (configCreated) {
    if (preset === 'wondermoney') {
      if (existsSync(dir)) throw new Error('Keeping existing ' + dir)
      cpSync(join(import.meta.dirname, '../examples/wondermoney/.atlas'), dir, {
        recursive: true,
        errorOnExist: true,
        force: false,
      })
      todos.push('Verify local server URL, language and signed-out test builds before capture.')
    } else {
      todos.push(...scaffold(root, dir, project))
    }
  }

  const { config, profiles, journeys } = loadProject(root)
  const requested = project ?? preset
  if (requested !== undefined && requested !== config.project)
    throw new Error('Already present, keeping project ' + config.project)
  const updatedGuides = updateGuides()
  return {
    dir,
    project: config.project,
    profiles,
    journeys,
    configCreated,
    updatedGuides,
    todos,
    nextSteps: [...todos, 'Check local tools, servers and devices with atlas doctor --live --json.'],
  }
}

function scaffold(root: string, dir: string, project?: string) {
  const name = slug.parse(
    project ??
      basename(root)
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, ''),
  )
  const existing = ['config.yaml', 'flows/start.flow.yaml', 'parity.yaml'].filter((file) =>
    existsSync(join(dir, file)),
  )
  if (existing.length) throw new Error('Already present, keeping ' + existing.join(', '))
  const config = {
    project: name,
    profiles: {} as Record<string, Profile>,
    journeys: { start: { screens: ['start'] } },
    guidelines: [] as string[],
  }
  const files = (paths: string[]) => paths.filter((f) => existsSync(join(root, f)))
  config.guidelines = files(['DESIGN.md', 'apps/web/DESIGN.md', 'apps/mobile/DESIGN.md'])
  const deps = (path: string) => {
    const pkg = JSON.parse(read(join(root, path)))
    return { ...pkg.dependencies, ...pkg.devDependencies }
  }
  const packages = files(['package.json', 'apps/web/package.json', 'apps/mobile/package.json'])
  const native = packages.find((file) => deps(file).expo || deps(file)['react-native'])
  const web = packages.find((file) => deps(file).next || deps(file).vite || deps(file)['react-dom'])
  const todos = ['Verify the start URL and add screen landmarks before relying on captures.']
  if (web || !native) {
    const url = 'http://127.0.0.1:' + (web && deps(web).vite ? 5173 : 3000)
    config.profiles.desktop = { platform: 'web', url, viewport: [1440, 960] }
    config.profiles.phone = { platform: 'web', url, viewport: [390, 844] }
  }
  if (native) {
    const json = join(root, dirname(native), 'app.json')
    const expo = existsSync(json) ? JSON.parse(read(json)).expo : undefined
    const scheme = typeof expo?.scheme === 'string' ? expo.scheme : 'example'
    config.profiles.ios = {
      platform: 'ios',
      appId: expo?.ios?.bundleIdentifier ?? 'com.example.app',
      scheme,
    }
    config.profiles.android = {
      platform: 'android',
      appId: expo?.android?.package ?? 'com.example.app',
      scheme,
    }
    todos.push('Verify the native IDs and scheme. Dynamic app config is never executed.')
  }
  mkdirSync(join(dir, 'flows'), { recursive: true })
  const put = (file: string, obj: unknown) =>
    writeFileSync(join(dir, file), stringify(obj), { flag: 'wx' })
  put('config.yaml', config)
  put('flows/start.flow.yaml', {
    name: 'start',
    title: 'Start',
    steps: [{ on: 'app', screen: 'start' }],
  })
  put('parity.yaml', {})
  return todos
}
