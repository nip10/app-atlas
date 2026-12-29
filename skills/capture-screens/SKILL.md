---
name: capture-screens
description: Guide App Atlas screenshot and UI tree capture across browsers, iOS simulators and Android emulators. Use for changed journeys, device or server setup, and diagnosing missing captures.
---

## Check the requested scope

Locate `.atlas/config.yaml` and read the selected flow and app launch instructions. For an unconfigured project, use `discover-journeys` first. Derive profile and journey names from the project. Run `atlas doctor --live --profile PROFILES --json`. Read `required`, `checks` and `nextSteps` even on failure. A static doctor pass alone cannot confirm a running app.

- For missing tools, identify the exact dependency and fix from doctor. If `atlas` is missing, check PATH and the App Atlas checkout's installer.
- For web, verify the URL belongs to this worktree. Start the project's local server when appropriate. If blocked, give the actual project command, directory and expected URL.
- For iOS or Android, verify a dedicated booted device, installed test build and correct app ID. Use `xcrun simctl list devices booted` or `adb devices`. Never take over a busy device. If a target is ambiguous, ask which dedicated device to use. Close your discovery session before a repeatable run.
- Align locale, theme, permissions and starting state using seeded test data. Keep destructive flows away from live accounts. Check test prerequisites without requesting secrets.

## Capture and explain the result

Run `atlas capture --journey JOURNEY --profile PROFILES --json` with actual names. Add `--ios UDID` or `--android SERIAL` for selected native profiles. Use `--changed --base REF` for change-scoped work. If only some requested profiles are available, capture the useful subset when appropriate and explicitly name the omissions. Phone-width web is a separate profile from native mobile.

- If skipped, explain why no new run exists. Check the Git base and source mapping. Offer an explicit capture without change filters if wanted.
- If failed, name the affected step and expected landmark. Inspect the initial state, route and returned evidence. Correct the cause and retry within scope. Never silently reuse an older run.
- On success, report the actual run ID, captured profiles, journey and screenshot count. Identify any missing coverage and the smallest step to unlock it. Give the manifest path and the exact `atlas report --run ID --json` command with the returned ID. When comparison is requested, run `review-parity` now.

Give one concrete next step using verified values. When a prerequisite is missing, prioritize that fix over commands that would still fail. Keep raw screenshots and UI trees local.
