---
name: review-parity
description: Use when comparing web, mobile web, iOS and Android for UI inconsistencies, missing actions or copy, or reviewing an App Atlas capture against a baseline.
---

Read .atlas/config.yaml, .atlas/parity.yaml and referenced design guidelines. Resolve an explicit capture with atlas runs --json. Run atlas compare --run ID --json and atlas report --run ID --json. Add --baseline OLD_ID to both when requested.

For each matched journey and screen, open the images at the returned paths. Check the trees for equivalent actions, text and roles. Verify fixture, device, theme and locale before attributing differences to code. Inspect hierarchy, clipped text, keyboard obstruction, contrast, controls, empty states and navigation. Verify suspected omissions in alternate menus on a dedicated test device or through source. A missing label is a lead. Byte changes alone say nothing about severity.

Report confirmed issues first with screen, affected profiles, evidence and user impact. Separate expected adaptations, ambiguous cases and uncovered states. Give the local report path and run ID. Avoid sharing raw data. Only change parity expectations when the intended behavior is established.
