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
  'Use `atlas catalog --json` to find journey IDs, screens, supported profiles and flow paths.',
  'Check `.atlas/COVERAGE.md` if present. For modular projects use `atlas catalog --module <name> --json`.',
  '',
  '- For features and fixes, use `discover-journeys` to trace affected tasks and states on each client.',
  '  In the same PR, update the owning module’s `journeys.yaml`, `flows/` and `parity.yaml` as needed,',
  '  including source mappings, fixtures and any project indexes. Keep stable IDs for equivalent states.',
  '  Check `sourceProfiles` for client-specific paths. Keep cross-client dependencies unscoped.',
  '  For flat projects update the root journeys, flows and parity rules. Validate with `atlas doctor --json`.',
  '- For design exploration, use `explore-design` in a working copy of `exploration.fig`.',
  '  Keep proposals separate from implemented journeys and generated boards.',
  '- Use `capture-screens` for local servers, test accounts, dedicated simulators and cleanup.',
  '  Confirm ownership before use. Run `atlas doctor --live --profile <profiles> --json`, then',
  '  `atlas capture --journey <ids> --profile <profiles> --json` for one fixture at a time.',
  '  Preview scope with `atlas catalog --changed --base <ref> --json`. For a temporary web port,',
  '  pass `--web-port <port>` to both. Pass the same `--ios <udid>` or `--android <serial>` to both.',
  '  For interactive discovery use `atlas device` (agent-device). Close it before capture.',
  '- Use `review-parity` to run `atlas compare --run <id> --json` and inspect the screenshots.',
  '  For QA, run `atlas review --run <id> --json` and link to the verified Trazo view.',
  '- Use `sync-openpencil` for design review. Run `atlas sync --run <id> --json` and link to',
  '  the verified OpenPencil boards. Check both with `openpencil tree FILE`.',
  '- A new worktree has no runs. Use `atlas baseline --json` and `atlas compare --shared --json` for the',
  '  latest merged captures. After merging, share a clean run with `atlas baseline --run <id> --json`',
  '  and refresh the project boards with `atlas sync --shared --json`.',
  '',
  'For multiple captures, pass comma-separated verified IDs to review and sync.',
  'Distinguish configured screens from verified captures. Include the revision, profiles and gaps.',
  'Do not create custom HTML reports, dashboards or viewers unless explicitly requested.',
  'If Trazo or OpenPencil lacks a capability, report the gap before building an alternative.',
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
