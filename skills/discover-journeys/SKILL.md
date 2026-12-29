---
name: discover-journeys
description: Use when mapping routes, user journeys, and equivalent UI states across web, iOS, or Android into App Atlas config and Trazo flows. Also use to onboard a project to Atlas.
---

Read the project's agent instructions, design guides, route files and existing smoke tests. Find an existing .atlas directory before running atlas init at the intended project root. For WonderMoney use atlas init --preset wondermoney on a fresh checkout. Verify local URLs, app IDs, schemes and language.

Build one small journey end to end. Give each visible state a stable kebab-case name such as details-empty. Keep the same names across platforms. In .atlas/config.yaml list screens in visit order, map sources to paths relative to the project and declare shared UI paths. Put platform-specific flow names under flows when navigation differs.

Put Trazo YAML in .atlas/flows/<name>.flow.yaml with name, title and ordered steps. Use on: app and a screen per capture. Wait for a meaningful landmark, preferably a stable test ID. Inspect the actual UI before choosing any locator. For discovery on dedicated test devices, use atlas device --ios UDID -- open APP_ID followed by snapshot and press with the same selector. Substitute --android SERIAL for emulators. Close the session when finished.

Define the core actions in .atlas/parity.yaml using label and any with alternative exact labels or IDs. Record intentional variations in notes. Run atlas doctor --json and capture the smallest configured path against seeded test data. Report unverified routes explicitly.
