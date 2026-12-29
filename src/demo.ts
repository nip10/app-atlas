import { createServer } from 'node:http'
import { once } from 'node:events'
import { join } from 'node:path'
import { cpSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { loadProject, read } from './project.ts'
import { capture } from './integrations/trazo.ts'

export async function demo() {
  const parent = join(process.env.ATLAS_HOME || join(homedir(), '.atlas'), 'demos')
  mkdirSync(parent, { recursive: true })
  const root = mkdtempSync(join(parent, 'grove-'))
  cpSync(join(import.meta.dirname, '../examples/demo'), root, { recursive: true })
  const server = createServer((_req, res) => {
    res.setHeader('content-type', 'text/html; charset=utf-8')
    res.end(read(join(root, 'index.html')))
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  try {
    const addr = server.address()
    if (!addr || typeof addr === 'string') throw new Error('Demo needs a local web port.')
    const file = join(root, '.atlas/config.yaml')
    writeFileSync(file, read(file).replaceAll(':41731', ':' + addr.port) + '\ndirectory: boards\n')
    const p = loadProject(root)
    const result = await capture(p)
    return { p, result }
  } finally {
    server.close()
  }
}
