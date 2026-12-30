---
name: review-parity
description: Review App Atlas captures in Trazo for missing actions, inconsistent layouts or copy, and baseline changes across desktop web, mobile web, iOS and Android.
---

## Verify the evidence

Use `atlas catalog --journey ID --json` and read the owning module's `journeys.yaml`, `parity.yaml`, flow and referenced design guides. Flat projects keep parity rules directly in `.atlas/`. Check the expected profile, fixture and precondition against real evidence. Use the requested run ID or resolve a suitable completed run with `atlas runs --json`. If a capture just failed or skipped, say so and avoid silently selecting another. If this checkout has none, check `atlas baseline --json` and use `atlas compare --shared --module NAME --json`. Each shared capture carries its own `source` with a commit and an `outdated` flag. Confirm a difference in current code before reporting it from an outdated or uncommitted capture. If neither exists, use `capture-screens` or provide its first actionable prerequisite.

Run `atlas compare --run ID --json` for each selected capture. Add `--baseline OLD_ID` when requested, or `--baseline shared` to compare with the latest merged captures. Verify the commit, journey, profiles and matching states. Identify requested platforms absent from the capture and baseline states without matches. If only one profile is present, explain which comparison is impossible and guide the user to a combined capture.

Use Trazo for QA. Run `atlas review --run ID --json` with the verified ID or a comma-separated list for multiple captures in this checkout. Open the returned local URL. Check the requested flows, profiles and native run IDs against the output. History can include newer runs. Never accept baselines or label changes on the user's behalf. If Trazo is unavailable or missing a capability, explain the gap and how to unblock it. Do not create a custom HTML report, dashboard or viewer unless explicitly requested.

## Review and guide

Inspect matched images at the returned paths. Check the trees for equivalent actions, text and roles. Verify fixture, device, theme and locale before attributing differences to code. Review hierarchy, clipping, keyboard obstruction, contrast, controls, empty states and navigation. Check menus on a dedicated test device or through source. Treat missing labels as leads and image byte changes as a prompt to inspect. A zero count alone cannot establish parity.

Report the highest-impact confirmed issue first with the affected screen, profiles, user impact and evidence. Separate intended adaptations, unresolved questions and missing coverage. Link directly to Trazo, identify the runs reviewed and explain how to stop any server you started with `atlas review --stop --json` from the same checkout. Keep raw data private.

Recommend one next action. For a confirmed issue, identify where to fix it and how to recapture the affected state. For a coverage gap, identify the missing profile or data and the exact next check or capture command. If the review is complete, explain what passed and suggest `atlas sync --run ID --json` only when a canvas is useful. Substitute actual values, never placeholders. Only change expectations when the intended behavior is established.
