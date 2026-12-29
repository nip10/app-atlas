---
name: review-parity
description: Guide comparison of web, mobile web, iOS and Android screenshots for missing actions, inconsistent layouts or copy, and changes against an App Atlas baseline.
---

## Verify the evidence

Read `.atlas/config.yaml`, `.atlas/parity.yaml` and referenced design guides. Use the requested run ID or resolve a suitable completed run with `atlas runs --json`. If a capture just failed or skipped, say so and avoid silently selecting another. If no suitable run exists, use `capture-screens` or provide its first actionable prerequisite.

Run `atlas compare --run ID --json` and `atlas report --run ID --json` with the selected ID. Add `--baseline OLD_ID` to both when requested. Verify the commit, journey, profiles and matching states. Identify requested platforms absent from the capture and baseline states without matches. If only one profile is present, explain which comparison is impossible and guide the user to a combined capture.

## Review and guide

Inspect matched images at the returned paths. Check the trees for equivalent actions, text and roles. Verify fixture, device, theme and locale before attributing differences to code. Review hierarchy, clipping, keyboard obstruction, contrast, controls, empty states and navigation. Check menus on a dedicated test device or through source. Treat missing labels as leads and image byte changes as a prompt to inspect. A zero count alone cannot establish parity.

Report the highest-impact confirmed issue first with the affected screen, profiles, user impact and evidence. Separate intended adaptations, unresolved questions and missing coverage. Include the run ID and link to the local report. Keep raw data private.

Recommend one next action. For a confirmed issue, identify where to fix it and how to recapture the affected state. For a coverage gap, identify the missing profile or data and the exact next check or capture command. If the review is complete, explain what passed and suggest `atlas sync --run ID --json` only when a canvas is useful. Substitute actual values, never placeholders. Only change expectations when the intended behavior is established.
