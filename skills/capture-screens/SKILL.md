---
name: capture-screens
description: Guide App Atlas screenshot and UI tree capture across browsers, iOS simulators and Android emulators. Use for temporary web servers, simulator or emulator setup, parallel worktrees, test accounts, changed journeys and diagnosing missing captures.
---

## Check the requested scope

Read `.atlas/config.yaml`, the selected flow, design guides and `.atlas/SETUP.md` if present. For an unconfigured project use `discover-journeys`. For a status question inspect without starting anything.

Use `atlas catalog --module NAME --json` or `atlas catalog --journey ID --json` to resolve exact flow paths, supported profiles and starting state. Preview branch scope with `atlas catalog --changed --base REF --json`. Separate incompatible fixtures, roles, fresh installs and write operations into distinct runs. Atlas lists prerequisites. The operator must supply the actual fixture and verify the build before capture.

For setup or a live run follow [local sessions](references/local-sessions.md) for ports, fixtures, devices and cleanup. Start only missing services in scope. Use the project's local account recipe. Keep the user's session and shared accounts untouched.

Run `atlas doctor --live --profile PROFILES --json` with the selected profiles. Give doctor and capture the same `--ios UDID` or `--android SERIAL` for each selected native platform. Without a device ID, doctor can find the app on another running device. For a temporary local web server add `--web-port PORT` to both commands. Read `required`, `checks` and `nextSteps` even on failure. Confirm checkout ownership, the expected page, native build and starting state separately. For missing tools apply the recommended fix within scope. If blocked give the exact prerequisite, directory and next command.

## Capture and explain the result

Run `atlas capture --journey JOURNEY --profile PROFILES --json` with actual names. Add `--ios UDID` or `--android SERIAL` for selected native profiles. Use `--changed --base REF` for change-scoped work. If only some requested profiles are available, capture the useful subset when appropriate and explicitly name the omissions. Phone-width web is a separate profile from native mobile.

- Group changed journeys by matching profiles and fixtures. A client-specific edit can select only some profiles of a journey. Split mixed target sets into separate captures.
- If skipped, explain why no new run exists. Check the Git base, source mapping and any `sourceProfiles` limits. Offer an explicit capture without change filters if wanted.
- If failed, name the affected step and expected landmark. Inspect the initial state, route and returned evidence. Correct the cause and retry within scope. Never silently reuse an older run.
- Open the actual captures before accepting the run. Check for development overlays, debug badges, loading states and errors even when landmarks pass. Disable development tools or use a clean local build, then recapture and inspect. Keep rejected runs out of reports and boards.
- On success, report the actual run ID, captured profiles, journey and screenshot count. Identify any missing coverage and the smallest step to unlock it. Give the manifest path and the exact `atlas review --run ID --json` command with the returned ID. Use `review-parity` for QA in Trazo and `sync-openpencil` for design boards. Report tool gaps. Only generate a standalone report or custom viewer on explicit request.

Clean up the resources you started, including on failure. Give one concrete next step using verified values. When a prerequisite is missing, prioritize that fix over commands that would still fail. Keep raw screenshots and UI trees local.
