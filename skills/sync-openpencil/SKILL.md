---
name: sync-openpencil
description: Guide generation and verification of OpenPencil journey and parity boards from App Atlas. Use to refresh a canvas, locate board files or diagnose missing screens without an active editor session.
---

## Check the inputs

Resolve the requested module or journey with `atlas catalog --module NAME --json` or `atlas catalog --journey ID --json`. Compare its ordered screens and supported profiles to the selected manifests. Group verified runs for a module in one sync when useful. Preserve their revisions and report missing fixtures separately. Catalog entries alone cannot populate a board.

Confirm the project root. Resolve the requested capture with `atlas runs --json` and inspect `atlas compare --run ID --json`. Check the intended journeys and profiles against actual coverage. A failed or skipped capture has no new boards to sync. If no appropriate run exists, use `capture-screens` or give its first concrete prerequisite. If a partial board would be useful, state which profiles or steps will be absent.

## Generate and verify

Use OpenPencil for design review. Run `atlas sync --run ID --json` in the project root using the default project design directory. Pass comma-separated verified IDs for one pair of boards covering multiple runs. Partial runs and groups get separate folders. If a board contains edits, preserve it and use `--out DIR` with a fresh folder under the project design directory. Keep screenshots, .jam and .fig files out of Git.

To refresh the browsable boards for the whole project, run `atlas sync --shared --json`, optionally with `--module NAME`. It writes one pair per module from the shared baseline. Report `missing` and `outdated` from `atlas baseline --json`, and link any edited copies returned under `kept`.

Run `openpencil tree FILE` for both generated files. Verify screen labels, profile coverage and connectors between consecutive screens. A one-screen journey has no connecting arrows. If a tool is unavailable, check the local App Atlas installation and PATH. Distinguish files created from files you could verify. Report gaps in OpenPencil or Trazo before building an alternative. Do not create a custom HTML report, dashboard or viewer unless explicitly requested.

## Guide the user

Link the actual files and name the run. Explain that `journeys.jam` shows navigation, `parity.jam` compares platforms and `exploration.fig` holds manual work. Recommend which file to open first for this task. Call out missing states or profiles, and give the next concrete capture or repair step if needed. For design work use `explore-design` with a separate copy. A user who only wants the boards needs no further setup after successful verification.
