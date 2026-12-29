---
name: sync-openpencil
description: Use to generate or refresh App Atlas journey and parity boards in OpenPencil from captured screens, without an active editor session.
---

Check the run ID with atlas runs --json and confirm its scope with atlas compare --run ID --json. Use atlas sync --run ID --json and read the returned paths. Partial runs get separate folders. Use --out DIR for a separate review copy. If the CLI refuses to replace an edited board, keep the user's changes and choose a fresh directory.

Run openpencil tree FILE for both .jam files. Check each screen and its platform label and verify connectors between consecutive screens. Return the exact paths, coverage, run ID and any missing steps. Treat generated boards as replaceable. Keep freeform design work in exploration.fig. Do not commit .jam, .fig, reports or raw captures.
