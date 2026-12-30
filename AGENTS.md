# App Atlas

This repository holds shared tooling. Product-specific screen IDs, paths and parity rules belong in each product's .atlas folder. Keep reusable examples synthetic and free of private data.

- Use Node 26 and pnpm 12. Run ./install.sh once for browser dependencies. Add --native on Macs that will drive test devices.
- Run pnpm check and pnpm test after code changes. Run pnpm format when editing TypeScript.
- Use atlas demo --json to exercise the local workflow without signing into an app. This creates local evidence under ATLAS_HOME or ~/.atlas.
- Inspect the selected flows before interacting with a test build. Use a dedicated test device and seeded data. Treat screenshots, UI trees and reports as sensitive.
- Pass run IDs explicitly between commands. Stop after a skipped or failed capture. Keep manual design work separate from generated boards.
- Use Trazo for QA and OpenPencil for design review. Verify and link the native views. Report gaps before building alternatives. Create custom HTML reports, dashboards or viewers only on explicit request.
- Maintain the JSON output and nonzero error codes for agent consumers. Update the matching skills and examples whenever commands change.
- Support both flat and modular projects. Keep catalog discovery, changed-file selection, doctor, capture and review consistent. Test new behavior with synthetic fixtures and refresh the generated project guidance in `src/guides.ts` when the workflow changes.
