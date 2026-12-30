import { execFile } from 'node:child_process'
import { createConnection } from 'node:net'
import { promisify } from 'node:util'
import type { Profile, Project } from './project.ts'

const command = promisify(execFile)
const fixes: Record<string, string> = {
  chromium: 'Run ./install.sh in the App Atlas checkout to install its Chromium build.',
  maestro:
    'Check java -version for Java 17+ and run ./install.sh --native in the App Atlas checkout for Maestro 2.13+ (2.x).',
  adb: 'Install Android SDK Platform Tools and add adb to PATH.',
  xcrun: 'Install Xcode with an iOS Simulator runtime and check xcrun simctl list devices.',
}
type Probe = { state: 'detected' | 'missing' | 'unchecked'; detail: string }

function listening(host: string, port: number) {
  return new Promise<boolean>((resolve) => {
    const socket = createConnection({ host, port })
    function finish(found: boolean) {
      socket.destroy()
      resolve(found)
    }
    socket.setTimeout(1200)
    socket.once('connect', () => finish(true))
    socket.once('error', () => finish(false))
    socket.once('timeout', () => finish(false))
  })
}

// Check only loopback ports. Do not fetch a page, follow redirects or send credentials.
async function webProbe(url: string): Promise<Probe> {
  const { hostname, port, protocol, origin } = new URL(url)
  const hosts =
    hostname === 'localhost'
      ? ['127.0.0.1', '::1']
      : hostname === '127.0.0.1'
        ? [hostname]
        : hostname === '[::1]'
          ? ['::1']
          : []
  if (!hosts.length)
    return {
      state: 'unchecked',
      detail: 'Verify the configured non-loopback URL and test environment manually.',
    }
  const found = await Promise.all(
    hosts.map((host) => listening(host, Number(port || (protocol === 'https:' ? 443 : 80)))),
  )
  return found.some(Boolean)
    ? {
        state: 'detected',
        detail: 'A service is listening on ' + origin + '. Verify it belongs to this checkout.',
      }
    : {
        state: 'missing',
        detail: 'Start the local web app at ' + origin + ' or select its loopback port with --web-port.',
      }
}

export function needsNativeConfig(profile: Profile) {
  return (
    profile.platform !== 'web' &&
    (profile.appId === 'com.example.app' ||
      profile.scheme === 'example' ||
      !/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(profile.appId ?? ''))
  )
}

export type NativeTargets = { ios?: string; android?: string }

async function nativeProbe(profile: Profile, target?: string): Promise<Probe> {
  const ios = profile.platform === 'ios'
  const tool = ios ? 'xcrun' : 'adb'
  const list = ios ? ['simctl', 'list', 'devices', 'booted', '--json'] : ['devices']
  const kind = ios ? 'iOS simulator' : 'Android emulator'
  const inspect = [tool, ...list].join(' ')
  const run = async (args: string[]) => (await command(tool, args, { timeout: 5000 })).stdout
  try {
    const output = await run(list)
    const ids: string[] = ios
      ? Object.values<{ udid: string }[]>(JSON.parse(output).devices)
          .flat()
          .map((d) => d.udid)
      : [...output.matchAll(/^(emulator-\d+)\s+device\b/gm)].map((m) => m[1])
    if (target && !ids.includes(target))
      return {
        state: 'missing',
        detail: 'Could not find the selected ' + kind + ' ' + target + '. Check ' + inspect + '.',
      }
    if (!ids.length)
      return { state: 'missing', detail: 'Boot a dedicated ' + kind + ' and check ' + inspect + '.' }
    for (const id of target ? [target] : ids) {
      try {
        const path = await run(
          ios
            ? ['simctl', 'get_app_container', id, profile.appId!, 'app']
            : ['-s', id, 'shell', 'pm', 'path', profile.appId!],
        )
        if (ios ? path.trim().startsWith('/') : path.includes('package:'))
          return {
            state: 'detected',
            detail:
              'Found ' +
              profile.appId +
              ' on a running ' +
              kind +
              (target ? ' ' + target : '') +
              '. Confirm the dedicated test build before capture.',
          }
      } catch {
        // simctl exits nonzero when the app is absent. Check the remaining devices.
      }
    }
    return {
      state: 'missing',
      detail:
        'Could not verify ' +
        profile.appId +
        '. Check the app ID and install the test build on a dedicated ' +
        kind +
        '.',
    }
  } catch {
    return { state: 'unchecked', detail: 'Device discovery failed. Check ' + inspect + '.' }
  }
}

export async function guidance(
  p: Project,
  names: string[],
  required: Record<string, boolean>,
  live: boolean,
  webPort?: string,
  targets: NativeTargets = {},
) {
  let deviceFlags = ''
  for (const platform of ['ios', 'android'] as const) {
    const id = targets[platform]
    if (id === undefined) continue
    if (!live) throw new Error('--' + platform + ' requires --live')
    if (!names.some((name) => p.config.profiles[name].platform === platform))
      throw new Error('Select a matching profile for --' + platform)
    if (platform === 'android' && !/^emulator-\d+$/.test(id))
      throw new Error('Select an Android emulator with --android emulator-PORT')
    if (!/^[a-zA-Z0-9][a-zA-Z0-9-]*$/.test(id)) throw new Error('Specify a simulator UDID with --ios')
    deviceFlags += ' --' + platform + ' ' + id
  }
  const missingTools = Object.keys(required).filter((k) => !required[k])
  const nextSteps = missingTools.map((k) => fixes[k])
  const checks: Record<string, Probe> = {}
  const web = names.filter((k) => p.config.profiles[k].platform === 'web')
  if (live) {
    const probes = new Map<string, Promise<Probe>>()
    for (const name of names) {
      const profile = p.config.profiles[name]
      if (needsNativeConfig(profile)) {
        const detail = 'Set the appId and scheme for ' + name + ' in .atlas/config.yaml.'
        checks[name] = { state: 'missing', detail }
        nextSteps.push(detail)
        continue
      }
      const key = profile.platform + '-' + (profile.platform === 'web' ? profile.url : profile.appId)
      if (!probes.has(key))
        probes.set(
          key,
          profile.platform === 'web'
            ? webProbe(profile.url!)
            : nativeProbe(profile, targets[profile.platform]),
        )
      checks[name] = await probes.get(key)!
      if (checks[name].state !== 'detected' && !nextSteps.includes(checks[name].detail))
        nextSteps.push(checks[name].detail)
    }
  }
  const portFlag = webPort ? ' --web-port ' + webPort : ''
  const scope = ' --profile ' + names.join(',') + portFlag + deviceFlags
  const available = web.filter((name) => checks[name]?.state === 'detected')
  if (!live || nextSteps.length)
    nextSteps.push('Run atlas doctor --live' + scope + ' --json after setup.')
  const firstWeb = p.journeys.find((id) =>
    available.every((name) => (p.config.journeys[id].profiles ?? p.profiles).includes(name)),
  )
  if (required.chromium && available.length && firstWeb) {
    nextSteps.push(
      'After confirming the local app and test data, run atlas capture --journey ' +
        firstWeb +
        ' --profile ' +
        available.join(',') +
        portFlag +
        ' --json.',
    )
  }
  for (const platform of ['ios', 'android'] as const) {
    const native = names.filter(
      (name) => p.config.profiles[name].platform === platform && checks[name]?.state === 'detected',
    )
    if (!native.length || !required.maestro) continue
    if (targets[platform]) {
      nextSteps.push(
        'Use --' +
          platform +
          ' ' +
          targets[platform] +
          ' for atlas capture with ' +
          native.join(', ') +
          '.',
      )
      continue
    }
    const list = platform === 'ios' ? 'xcrun simctl list devices booted' : 'adb devices'
    nextSteps.push(
      'Identify a dedicated test device with ' +
        list +
        ' and pass --' +
        platform +
        ' with its ID to atlas capture for ' +
        native.join(', ') +
        '.',
    )
  }
  return { checks, nextSteps }
}
