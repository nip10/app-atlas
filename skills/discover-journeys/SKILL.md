---
name: discover-journeys
description: Map web and native features to App Atlas modules, journeys, screens and parity rules. Use when implementing a UI change, discovering routes, checking coverage or planning a capture.
---

## Establish what is ready

1. Read the project agent guides, `.atlas/SETUP.md` if present, launch instructions and design references. Check for the `atlas` command and `.atlas/config.yaml` at the intended root. For a status question, inspect first and leave files unchanged.
2. When asked to initialize, run `atlas init --json` at that root. For a fresh WonderMoney checkout use `atlas init --preset wondermoney --json`. On existing projects, plain init refreshes the managed guide sections while keeping YAML. Review `updatedGuides` and `todos`. If the CLI is missing, locate the App Atlas checkout and its installer. Explain which installation or PATH step is missing.
3. Use `atlas catalog --json` and the project's coverage index to find modules, journey IDs, screen order, supported profiles, fixtures and source paths. Filter with `--module NAME` or `--journey ID`. Preview a branch with `--changed --base REF`. Use `atlas doctor --json` to validate definitions. Use `atlas runs --json` and `atlas compare --run ID --json` to distinguish captured profiles, states and revisions from configuration. Check live prerequisites only for a capture.
4. Check routes and smoke tests for important missing journeys. Match each route with a real user task and distinguish phone web from native apps.

## Implement a feature or fix

Check `sourceProfiles` in the project config before mapping sources. Scope a directory only if every file under it belongs to those clients. Keep cross-client packages unscoped. Declare a journey's sources and shared UI paths as usual. Inspect the targets returned by `atlas catalog --changed --base REF --json` for each affected client.

Trace the changed user task, its entry points, roles, data and important empty, error or permission states. Find the owning module before adding IDs. For a modular catalog, register new module names in `.atlas/config.yaml` and work inside `.atlas/modules/NAME/`. Its `journeys.yaml` maps IDs directly to definitions. For flat projects use the root config's `journeys` and work inside `.atlas/`.

Use ordered kebab-case screen IDs, retaining existing IDs for equivalent states across platforms. Record source paths relative to the project. Set `profiles` on journeys limited to certain clients. Use `fixture` for the synthetic role or profile-to-role mapping and `precondition` for the required starting state. Use `flows` overrides for different routes. Check URLs, schemes and labels on the intended build. Include changes to mappings and project indexes in the feature PR. Keep proposed designs out of the implemented catalog.

Create `flows/NAME.flow.yaml` in that directory with a name, title and ordered Trazo steps. Set `on: app` and `screen` for each capture. Inspect the UI for a stable landmark before selecting it. Use `capture-screens` for temporary servers, test accounts and dedicated devices. For interactive discovery on that device, use `atlas device --ios UDID -- open APP_ID`, then `snapshot` and `press` with the same selector. For Android use `--android SERIAL`. Close the session when done.

Define core actions with `label` and `any` in the matching `parity.yaml`. Record alternative exact labels, IDs and intentional differences. Recheck with doctor. Use `capture-screens` for the affected states and `review-parity` for QA.

## Guide the user

Explain what is configured, what was actually tested, the most consequential missing piece and what to do next. Use this checkout's names and paths. For a stopped server, find its actual launch command and expected URL. For missing mappings, propose the first specific journey to add. If ready, give one runnable capture command with the real profile and journey names. Avoid giving a new user the entire command reference.

Carry out available steps within the request. When only the user can supply a decision or access, explain why and ask for that one missing input. Never request credentials in chat.
