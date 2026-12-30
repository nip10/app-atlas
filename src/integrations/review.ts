import { spawn, spawnSync } from 'node:child_process'
import { once } from 'node:events'
import { closeSync, existsSync, openSync, unlinkSync } from 'node:fs'
import { createServer } from 'node:net'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { read, type Project } from '../project.ts'
import { atomic, lock } from '../runs.ts'
import { importHistory } from './history.ts'
import { configure, entry } from './trazo.ts'

type Server = { pid: number; port: number }
type Selection = ReturnType<typeof importHistory>
type Capture = Selection[number]['evidence'][number]

const origin = (port: number) => 'http://127.0.0.1:' + port + '/'

function running(file: string, config: string): Server | undefined {
  if (!existsSync(file)) return
  const { pid, port } = JSON.parse(read(file))
  if (!Number.isInteger(pid) || pid <= 0 || !Number.isInteger(port) || port < 1 || port > 65535) return
  // A stale PID can belong to a different process after a reboot.
  const command = spawnSync('ps', ['-ww', '-p', String(pid), '-o', 'command='], { encoding: 'utf8' })
  if (command.error) throw command.error
  if (!command.stdout.trim().endsWith(' ' + entry + ' serve --config ' + config + ' --port ' + port))
    return
  return { pid, port }
}

async function start(p: Project, dir: string, config: string) {
  const socket = createServer()
  socket.listen(0, '127.0.0.1')
  await once(socket, 'listening')
  const addr = socket.address()
  socket.close()
  if (!addr || typeof addr === 'string') throw new Error('Trazo needs a local web port.')
  const port = addr.port
  const log = join(dir, 'serve.log')
  const fd = openSync(log, 'w', 0o600)
  const child = spawn(process.execPath, [entry, 'serve', '--config', config, '--port', String(port)], {
    cwd: p.root,
    detached: true,
    stdio: ['ignore', fd, fd],
  })
  closeSync(fd)
  await once(child, 'spawn')
  const pid = child.pid!
  try {
    const deadline = Date.now() + 120000
    while (Date.now() < deadline && child.exitCode === null && child.signalCode === null) {
      if (read(log).includes('Trazo viewer on ' + origin(port))) {
        child.unref()
        return { pid, port }
      }
      await delay(100)
    }
    throw new Error('Trazo failed to start. Check ' + log)
  } catch (error) {
    child.kill()
    throw error
  }
}

async function verify(port: number, selected: Selection) {
  const response = await fetch(origin(port) + 'model.json', {
    redirect: 'error',
    signal: AbortSignal.timeout(120000),
  })
  if (!response.ok) throw new Error('Trazo model returned HTTP ' + response.status)
  const model = (await response.json()) as { captures: Capture[] }
  const key = (c: Capture) => JSON.stringify([c.run, c.profile, c.screen, c.image, c.tree])
  const counts = new Map<string, number>()
  const files = new Set<string>()
  for (const shot of model.captures) counts.set(key(shot), (counts.get(key(shot)) ?? 0) + 1)
  for (const { evidence } of selected) {
    for (const shot of evidence) {
      const count = counts.get(key(shot))
      if (!count)
        throw new Error('Missing Trazo capture ' + shot.run + ' / ' + shot.profile + ' / ' + shot.screen)
      counts.set(key(shot), count - 1)
      files.add(shot.image + '.webp')
      files.add(shot.tree + '.json')
    }
  }
  // A screenshot can still be listed in the model after its file was lost.
  for (const file of files) {
    const asset = await fetch(origin(port) + 'objects/' + file, {
      method: 'HEAD',
      redirect: 'error',
      signal: AbortSignal.timeout(10000),
    })
    if (!asset.ok || !Number(asset.headers.get('content-length')))
      throw new Error('Missing Trazo object ' + file)
  }
}

export function stopReview(p: Project) {
  const dir = join(p.storage, 'review')
  const file = join(dir, 'server.json')
  const release = lock(p.home, 'review-' + p.storage)
  try {
    const server = running(file, join(dir, 'trazo.yaml'))
    if (!server) return { stopped: false }
    process.kill(server.pid, 'SIGTERM')
    unlinkSync(file)
    return { stopped: true, pid: server.pid }
  } finally {
    release()
  }
}

export async function review(p: Project, ids: string[]) {
  const dir = join(p.storage, 'review')
  const file = join(dir, 'server.json')
  const release = lock(p.home, 'review-' + p.storage)
  try {
    const selected = importHistory(p, ids, dir)
    const config = configure(p, undefined, dir)
    const existing = running(file, config)
    const server = existing ?? (await start(p, dir, config))
    try {
      await verify(server.port, selected)
      if (!existing) atomic(file, JSON.stringify(server))
    } catch (error) {
      if (!existing) process.kill(server.pid, 'SIGTERM')
      throw error
    }
    const url = origin(server.port)
    return {
      url: url + '#map?whole&all',
      history: url + '#runs',
      pid: server.pid,
      started: !existing,
      config,
      runs: selected.map(({ id, profile, native, evidence }) => ({
        id,
        profile,
        native,
        trazoProfile: evidence[0].profile,
        shots: evidence.length,
      })),
      shots: selected.reduce((n, r) => n + r.evidence.length, 0),
    }
  } finally {
    release()
  }
}
