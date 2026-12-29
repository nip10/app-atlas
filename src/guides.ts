import { lstatSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs'
import { join, sep } from 'node:path'

const begin = '<!-- BEGIN:app-atlas -->'
const end = '<!-- END:app-atlas -->'
const instructions = [
  begin,
  '## App Atlas',
  '',
  'For UI work, read `.atlas/config.yaml`, its design guides and `.atlas/SETUP.md` if present.',
  'Run `atlas` from the project root.',
  '',
  '- Use `discover-journeys` to map new or changed screens, flows and parity checks in `.atlas/`.',
  '- Use `capture-screens` for local servers, test accounts, dedicated simulators and cleanup.',
  '  Confirm ownership before use. Run `atlas doctor --live --profile <profiles> --json`, then',
  '  `atlas capture --changed --profile <profiles> --json`. Pass `--web-port <port>` to both for',
  '  a temporary web port. For native capture pass `--ios <udid>` or `--android <serial>`.',
  '  For interactive discovery use `atlas device` (agent-device). Close it before capture.',
  '- Use `review-parity` to run `atlas compare --run <id> --json` and inspect the screenshots.',
  '  Generate a local report with `atlas report --run <id> --json`.',
  '- Use `sync-openpencil` for generated boards (`atlas sync --run <id>`) and `explore-design`',
  '  for design alternatives in a copy of `exploration.fig`.',
  '',
  'Use the returned run ID and keep evidence out of Git. If capture fails or skips, investigate',
  'before retrying and never substitute an older run.',
  'Tell the user what was verified, what is missing and the next step using actual project values.',
  end,
]

function withInstructions(source: string, file: string) {
  const nl = source.includes('\r\n') ? '\r\n' : '\n'
  const block = instructions.join(nl)
  const start = source.indexOf(begin)
  const stop = source.indexOf(end)
  if (start === -1 && stop === -1) {
    const gap = !source || source.endsWith(nl + nl) ? '' : source.endsWith(nl) ? nl : nl + nl
    return source + gap + block + nl
  }
  const lines = source.split(/\r?\n/)
  if (
    start < 0 ||
    stop < start ||
    start !== source.lastIndexOf(begin) ||
    stop !== source.lastIndexOf(end) ||
    !lines.includes(begin) ||
    !lines.includes(end)
  ) {
    throw new Error('Malformed or duplicate App Atlas markers in ' + file + '. Keep one complete pair.')
  }
  return source.slice(0, start) + block + source.slice(stop + end.length)
}

// Check both files before scaffolding. Some projects symlink one guide to the other.
export function prepareGuides(root: string) {
  const changes = new Map<string, { name: string; text: string; exists: boolean }>()
  for (const name of ['AGENTS.md', 'CLAUDE.md']) {
    const path = join(root, name)
    const exists = !!lstatSync(path, { throwIfNoEntry: false })
    const file = exists ? realpathSync(path) : path
    if (exists && (!file.startsWith(realpathSync(root) + sep) || !statSync(file).isFile())) {
      throw new Error('Expected ' + name + ' to be a file inside the project.')
    }
    if (changes.has(file)) continue
    const source = exists ? readFileSync(file, 'utf8') : ''
    const text = withInstructions(source, name)
    if (source !== text) changes.set(file, { name, text, exists })
  }
  return () => {
    for (const [file, { text, exists }] of changes) {
      writeFileSync(file, text, { flag: exists ? 'w' : 'wx' })
    }
    return [...changes.values()].map(({ name }) => name)
  }
}
