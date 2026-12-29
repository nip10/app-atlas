---
name: discover-journeys
description: Guide App Atlas onboarding, route discovery and planning for web and native apps. Use when asked how to get started, what is missing, what to run next, or which user journeys and screens are covered.
---

## Establish what is ready

1. Read the project agent guides, `.atlas/SETUP.md` if present, launch instructions and design references. Check for the `atlas` command and `.atlas/config.yaml` at the intended root. For a status question, inspect first and leave files unchanged.
2. When asked to initialize, run `atlas init --json` at that root. For a fresh WonderMoney checkout use `atlas init --preset wondermoney --json`. On existing projects, plain init refreshes the managed guide sections while keeping YAML. Review `updatedGuides` and `todos`. If the CLI is missing, locate the App Atlas checkout and its installer. Explain which installation or PATH step is missing.
3. Run `atlas doctor --live --json` and `atlas runs --json`. Pass `--web-port PORT` to doctor and capture when the worktree uses a temporary port. Read diagnostics even on a nonzero exit. Count configured journeys and screens. Compare the requested scope with the profiles and states in the relevant run using `atlas compare --run ID --json`. No completed runs means no verified coverage. A listening port or installed app still needs verification.
4. Check routes and smoke tests for important missing journeys. Match each route with a real user task and distinguish phone web from native apps.

## Map the first useful path

Start with one small journey. Verify URLs, schemes, IDs, language and the required account state. In `.atlas/config.yaml` use ordered kebab-case screen names, a distinct name per state, source paths relative to the project, and shared UI paths. Keep equivalent state names across platforms. Map platform-specific flow names under `flows` for different routes.

Create `.atlas/flows/NAME.flow.yaml` with a name, title and ordered Trazo steps. Set `on: app` and `screen` for each capture. Inspect the UI for a stable landmark before selecting it. Use `capture-screens` for temporary servers, test accounts and dedicated devices. For interactive discovery on that device, use `atlas device --ios UDID -- open APP_ID`, then `snapshot` and `press` with the same selector. For Android use `--android SERIAL`. Close the session when done.

Define core actions with `label` and `any` in `.atlas/parity.yaml`. Record alternative exact labels, IDs and intentional differences. Recheck with doctor. Use `capture-screens` when a capture is in scope.

## Guide the user

Explain what is configured, what was actually tested, the most consequential missing piece and what to do next. Use this checkout's names and paths. For a stopped server, find its actual launch command and expected URL. For missing mappings, propose the first specific journey to add. If ready, give one runnable capture command with the real profile and journey names. Avoid giving a new user the entire command reference.

Carry out available steps within the request. When only the user can supply a decision or access, explain why and ask for that one missing input. Never request credentials in chat.
