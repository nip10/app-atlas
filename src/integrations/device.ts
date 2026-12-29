import { spawnSync } from 'node:child_process'
import { join } from 'node:path'
import { digest, type Project } from '../project.ts'
import { lock } from '../runs.ts'

export function device(
  p: Project,
  args: string[],
  options: { ios?: string; android?: string; json?: boolean },
) {
  const { ios, android } = options
  if (!!ios === !!android || !args.length)
    throw new Error(
      'Use atlas device --ios <udid> -- open <appId> or --android <serial> with an emulator.',
    )
  if (args.some((s) => /^--(platform|device|udid|serial|session|physical)(=|$)/.test(s)))
    throw new Error('Atlas sets the platform, device and session.')
  const id = (ios || android)!
  const platform = ios ? 'ios' : 'android'
  const session = 'atlas-' + p.workspace + '-' + digest(id).slice(0, 8)
  const release = lock(p.home, 'device-' + id)
  try {
    const cmd = join(import.meta.dirname, '../../node_modules/agent-device/bin/agent-device.mjs')
    const proc = spawnSync(
      process.execPath,
      [
        cmd,
        ...args,
        '--session',
        session,
        '--platform',
        platform,
        ios ? '--udid' : '--serial',
        id,
        ...(options.json ? ['--json'] : []),
      ],
      { stdio: 'inherit', cwd: p.root },
    )
    if (proc.error) throw proc.error
    process.exitCode = proc.status ?? 1
  } finally {
    release()
  }
}
