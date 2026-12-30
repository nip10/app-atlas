import {
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from 'node:fs'
import { createHash } from 'node:crypto'
import { homedir } from 'node:os'
import { basename, dirname, join, relative, resolve, sep } from 'node:path'
import { execFileSync } from 'node:child_process'
import { parse, stringify } from 'yaml'
import { z } from 'zod'
import { prepareGuides } from './guides.ts'

export const slug = z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/)
const label = z.string().trim().min(1)
const flow = z.strictObject({
  title: label.optional(),
  screens: z.array(slug).min(1),
  profiles: z.array(slug).min(1).optional(),
  fixture: z.union([slug, z.record(slug, slug)]).optional(),
  precondition: label.optional(),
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
  journeys: z.record(slug, flow).default({}),
  modules: z.array(slug).min(1).optional(),
  guidelines: z.array(label).default([]),
  directory: label.optional(),
  shared: z.array(label).default([]),
  sourceProfiles: z.record(label, z.array(slug).min(1)).default({}),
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
function loadModules(folder: string, config: z.infer<typeof settings>) {
  const moduleFor = new Map<string, string>()
  const parity = join(folder, 'parity.yaml')
  const rules = expectations.parse(existsSync(parity) ? (parse(read(parity)) ?? {}) : {})
  if (!config.modules) return { rules, moduleFor, flowRoot: join(folder, 'flows') }
  if (Object.keys(config.journeys).length || existsSync(parity) || existsSync(join(folder, 'flows')))
    throw new Error('Move root journeys, parity and flows into modules before enabling modules.')
  const flowRoot = join(folder, 'modules')
  if (!lstatSync(flowRoot).isDirectory()) throw new Error('Expected a local Atlas modules directory.')
  const names = new Set(config.modules)
  if (names.size !== config.modules.length) throw new Error('Duplicate Atlas module.')
  // Trazo recursively scans the entire directory. Never include a stray module
  // or follow a link to flows outside the declared catalog.
  for (const entry of readdirSync(flowRoot, { recursive: true, withFileTypes: true })) {
    const path = relative(flowRoot, join(entry.parentPath, entry.name))
    const [name, dir, file, ...rest] = path.split(sep)
    if (
      entry.isSymbolicLink() ||
      (!names.has(name) && (entry.isDirectory() || /\.ya?ml$/.test(entry.name))) ||
      (entry.isFile() && entry.name.endsWith('.flow.yaml') && (dir !== 'flows' || !file || rest.length))
    )
      throw new Error('Unexpected Atlas module path: ' + path)
  }
  for (const name of config.modules) {
    const dir = join(flowRoot, name)
    const journeys = z.record(slug, flow).parse(parse(read(join(dir, 'journeys.yaml'))))
    if (!Object.keys(journeys).length) throw new Error('Empty Atlas module ' + name)
    const screens = new Set<string>()
    for (const [id, journey] of Object.entries(journeys)) {
      if (moduleFor.has(id))
        throw new Error('Duplicate journey ' + id + ' in ' + moduleFor.get(id) + ' and ' + name)
      moduleFor.set(id, name)
      config.journeys[id] = journey
      journey.screens.forEach((screen) => screens.add(screen))
    }
    const file = join(dir, 'parity.yaml')
    if (existsSync(file)) {
      for (const [screen, rule] of Object.entries(expectations.parse(parse(read(file)) ?? {}))) {
        if (!screens.has(screen)) throw new Error('No matching screen for ' + screen + ' in ' + name)
        if (Object.hasOwn(rules, screen))
          throw new Error('Duplicate parity rule ' + screen + ' in ' + name)
        rules[screen] = rule
      }
    }
  }
  return { rules, moduleFor, flowRoot }
}

export function loadProject(root: string) {
  root = locate(root)
  const folder = join(root, '.atlas')
  const config = settings.parse(parse(read(join(folder, 'config.yaml'))))
  const { rules, moduleFor, flowRoot } = loadModules(folder, config)
  const profiles = Object.keys(config.profiles)
  const journeys = Object.keys(config.journeys)
  if (!profiles.length || !journeys.length)
    throw new Error('Configure at least one profile and one journey.')
  for (const [path, names] of Object.entries(config.sourceProfiles)) {
    if (path.includes('\\') || path.split('/').some((s) => !s || s === '.' || s === '..'))
      throw new Error('Use a project-relative source path without a trailing slash: ' + path)
    if (new Set(names).size !== names.length || names.some((name) => !profiles.includes(name)))
      throw new Error('Unknown or repeated source profile for ' + path)
  }
  const screens = new Set<string>()
  for (const [name, j] of Object.entries(config.journeys)) {
    if (new Set(j.screens).size !== j.screens.length)
      throw new Error('Use distinct state names for repeated screens in ' + name)
    j.screens.forEach((s) => screens.add(s))
    const supported = j.profiles ?? profiles
    if (new Set(supported).size !== supported.length || supported.some((id) => !profiles.includes(id)))
      throw new Error('Unknown or duplicate profile in ' + name)
    const fixture = j.fixture
    if (
      fixture &&
      typeof fixture !== 'string' &&
      (Object.keys(fixture).length !== supported.length ||
        supported.some((id) => !Object.hasOwn(fixture, id)))
    )
      throw new Error('Provide exactly one fixture for each supported profile in ' + name)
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
  return {
    root,
    folder,
    config,
    rules,
    profiles,
    journeys,
    storage,
    home,
    workspace,
    design,
    moduleFor,
    flowRoot,
  }
}
export function flowFor(p: Project, id: string, profile: string) {
  const overrides = p.config.journeys[id].flows
  return overrides[profile] ?? overrides[p.config.profiles[profile].platform] ?? id
}
export function flowPath(p: Project, id: string, profile: string) {
  const module = p.moduleFor.get(id)
  const dir = module ? join(p.flowRoot, module, 'flows') : p.flowRoot
  return join(dir, flowFor(p, id, profile) + '.flow.yaml')
}

export function catalog(
  p: Project,
  filter: { module?: string; profile?: string; journey?: string; changed?: boolean; base?: string } = {},
) {
  if (filter.base !== undefined && !filter.changed) throw new Error('--base requires --changed')
  const modules = select(p.config.modules ?? [], filter.module)
  const profiles = select(p.profiles, filter.profile)
  const dirty = filter.changed ? affectedTargets(p, changedPaths(p, filter.base)) : undefined
  const journeys = select(p.journeys, filter.journey).flatMap((id) => {
    const module = p.moduleFor.get(id)
    if (module && !modules.includes(module)) return []
    const j = p.config.journeys[id]
    const targets = profiles
      .filter((k) => !j.profiles || j.profiles.includes(k))
      .filter((k) => !dirty || dirty.get(id)?.has(k))
      .map((profile) => ({
        profile,
        flow: relative(p.root, flowPath(p, id, profile)),
        fixture: typeof j.fixture === 'string' ? j.fixture : j.fixture?.[profile],
      }))
    return targets.length
      ? [
          {
            module,
            id,
            title: j.title ?? id,
            screens: j.screens,
            sources: j.sources,
            precondition: j.precondition,
            targets,
          },
        ]
      : []
  })
  return {
    project: p.config.project,
    modules,
    journeys,
    counts: {
      journeys: journeys.length,
      screens: new Set(journeys.flatMap((j) => j.screens)).size,
      flows: new Set(journeys.flatMap((j) => j.targets.map((t) => t.flow))).size,
      targets: journeys.reduce((n, j) => n + j.targets.length, 0),
    },
  }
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

export const touches = (f: string, pattern: string) =>
  f === pattern || f.startsWith(pattern.replace(/\/$/, '') + '/')
// A scope narrows mapped sources only. Unscoped paths keep their original coverage.
export function sourceProfiles(p: Project, file: string) {
  const names = Object.entries(p.config.sourceProfiles)
    .filter(([root]) => touches(file, root))
    .flatMap(([, profiles]) => profiles)
  return names.length ? names : p.profiles
}
function affectedTargets(p: Project, paths: string[]) {
  const hits = new Map<string, Set<string>>()
  function add(id: string, profiles: string[]) {
    const supported = p.config.journeys[id].profiles ?? p.profiles
    for (const profile of profiles)
      if (supported.includes(profile)) {
        if (!hits.has(id)) hits.set(id, new Set())
        hits.get(id)!.add(profile)
      }
  }
  for (const f of paths) {
    const module = /^\.atlas\/modules\/([^/]+)\//.exec(f)?.[1]
    if (module && p.config.modules?.includes(module)) {
      for (const [id, owner] of p.moduleFor) if (owner === module) add(id, p.profiles)
      continue
    }
    const names = p.config.shared.some((dir) => touches(f, dir))
      ? p.journeys
      : p.journeys.filter((id) => p.config.journeys[id].sources.some((dir) => touches(f, dir)))
    if (f.startsWith('.atlas/') || !names.length) {
      for (const id of p.journeys) add(id, p.profiles)
      return hits
    }
    const profiles = sourceProfiles(p, f)
    for (const id of names) add(id, profiles)
  }
  if (paths.length)
    for (const id of p.journeys) if (!p.config.journeys[id].sources.length) add(id, p.profiles)
  return hits
}
export function affected(p: Project, paths: string[]) {
  const hits = affectedTargets(p, paths)
  return p.journeys.filter((id) => hits.has(id))
}
function changedPaths(p: Project, base = 'HEAD') {
  const ref = git(p.root, 'rev-parse', '--verify', '--end-of-options', base + '^{commit}')
  const diff = git(p.root, 'diff', '--relative', '--no-renames', '--name-only', '-z', ref, '--', '.')
  const added = git(p.root, 'ls-files', '--others', '--exclude-standard', '-z', '--', '.')
  return (diff + added).split('\0').filter(Boolean)
}
export function changed(p: Project, base = 'HEAD') {
  return affected(p, changedPaths(p, base))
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
