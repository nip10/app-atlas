---
name: explore-design
description: Guide design exploration, flow changes and layout alternatives in OpenPencil using App Atlas screenshots as references. Use to choose between options or explain what is needed to preview a design.
---

## Establish the starting point

Find the affected module with `atlas catalog --json`. Check its journeys, screen IDs, fixture and parity expectations before choosing reference states. Label the working copy with the module and proposed task. For a new task, record the proposed navigation and variants in the OpenPencil working copy. When implementing the chosen design, use `discover-journeys` to update the committed definitions alongside the feature, then capture and verify the implemented states in Trazo.

Read the brief, project design guides and relevant Trazo captures. Confirm the checkout, journey, platform and smallest supported width. State which references are available and which screens or constraints are missing. If evidence is needed, use `capture-screens` or `review-parity`. A standalone concept can proceed with clearly stated assumptions.

Locate `exploration.fig` using previous sync output or the project's design directory. If missing and a capture exists, use `sync-openpencil` to create the starting file. Preserve manual work. Create a uniquely named working copy before editing. Leave `journeys.jam` and `parity.jam` alone.

## Explore and guide

Inspect `openpencil --help` and `openpencil tree FILE`. Use supported file commands or an explicitly connected OpenPencil MCP session targeting the verified document. Never assume the active editor belongs to this project. If editing is blocked, explain exactly which file or capability is missing and how to obtain it. Continue any useful review that is in scope.

Keep screenshots as references. Build editable layouts and text, matching tasks and data across platforms. Explain tradeoffs, recommend an option and verify it at the smallest supported width. Export with `openpencil export FILE -f png -o PREVIEW.png` and inspect the preview.

Give the user links to the working file and preview. Explain what changed, what remains unverified and which decision matters next. If a decision is needed, ask one focused question with a recommendation. Otherwise identify the next implementation or verification step using the real screen and paths. If the requested exploration is complete, say so.
