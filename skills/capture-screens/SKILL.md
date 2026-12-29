---
name: capture-screens
description: Use for reproducible App Atlas screenshot and UI tree collection across browsers, iOS simulators and Android emulators, including changed journeys.
---

Locate .atlas/config.yaml and the app's local launch instructions. Verify the base URL belongs to this worktree. Use a disposable seeded account. Keep locale, theme, permissions and starting state aligned. Read the selected flow before executing actions. Never point a destructive flow at a live account.

Run atlas doctor --profile desktop,phone --json with the intended profile names. Web profiles need a running server. Native profiles need installed builds and explicit dedicated booted devices. Use a separate device for each concurrent job and close any interactive agent-device session first.

Run atlas capture --journey JOURNEY --profile desktop,phone,ios --ios UDID --json, substituting configured names. For Android pass --android SERIAL. To scope by Git changes use --changed --base REF. If skipped, stop without using a previous run. Save the returned id and manifest. On a failure inspect the named Trazo step and fix the initial state, route or landmark before retrying.

Return coverage and the exact run ID, indicating any missing platform. A phone-width browser is mobile web. Keep raw screenshots and trees local.
