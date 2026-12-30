# App Atlas

App Atlas lets an agent walk a product journey, compare equivalent screens on web and native apps, and open the results on an OpenPencil canvas. It runs locally. Each product owns a small `.atlas/` folder. This repository owns the CLI, tool versions and five agent skills.

## Try it

Use Node 26 and pnpm 12 on macOS. Clone this repo once. Keep the checkout in place because the installer links to it.

```sh
git clone git@github.com:nip10/app-atlas.git
cd app-atlas
./install.sh --native
atlas demo --json
```

Omit `--native` for web only. The installer uses a frozen lockfile, Chromium and, with that flag, a checksum-verified local Maestro 2.14. It leaves the system Maestro in place. Java 17+, Xcode with a simulator runtime for iOS, and Android SDK platform tools and an emulator for Android are separate prerequisites.

The installer links `atlas`, `agent-device` and `openpencil` into `~/.local/bin` and each skill into `~/.agents/skills` and `~/.claude/skills`. It keeps existing commands and skills. Include the bin directory in PATH. Restart agent sessions to discover new skills. Rerun the installer after pulling changes or replacing Node. Set `ATLAS_NODE` to an explicit Node executable if needed.

The demo starts a temporary local site, follows the savings journey at two browser widths and creates two OpenPencil boards. Run the returned `review` command and open its local Trazo URL. Look for “Export statement” in the account details on desktop and phone. The demo also prints its project root for later `atlas compare --root DIR` calls.

## Add a product

From its repository root, run `atlas init --name my-app`. The initializer detects common Vite, Next.js, Expo and React Native layouts. Review IDs, deep-link schemes, URLs and landmarks. Dynamic app config stays unevaluated. For the WonderMoney checkout, use `atlas init --preset wondermoney` instead. It pairs the English web login with native sign-in and stops before entering credentials. It assumes an existing server account, password login enabled and signed-out test clients.

Both forms of `atlas init` create or refresh a managed App Atlas section in the project's root `AGENTS.md` and `CLAUDE.md`. This tells agents when to select each skill and how to explain the next step. To upgrade an existing project, rerun `atlas init` from its root. It retains your YAML and all text outside the `BEGIN:app-atlas` and `END:app-atlas` comments. Keep local additions outside that pair. The JSON result includes `configCreated`, `updatedGuides` and `nextSteps`. The installer links skills once per machine, and init writes the project guidance.

Put project-specific launch commands, safe account recipes and cleanup in `.atlas/SETUP.md`. Both generated guides and the capture skill read it when present. For concurrent runs see [local sessions](skills/capture-screens/references/local-sessions.md). Start each server on a separate port, verify its owner and pass the same port to both commands. This override only accepts web profiles sharing one loopback origin. It leaves the host, path and tracked YAML alone.

```sh
atlas doctor --live --profile desktop,phone --web-port "$WEB_PORT" --json
atlas capture --journey "$JOURNEY" --profile desktop,phone --web-port "$WEB_PORT" --json
```

Commit the product's `.atlas/` YAML and the two agent guides. Keep credentials, raw trees, captures and design files outside Git. Only run trusted flows against test data. Trazo steps can interact with the app.

```yaml
# .atlas/config.yaml
project: shop
profiles:
  desktop: { platform: web, url: 'http://127.0.0.1:3000', viewport: [1440, 960] }
  phone: { platform: web, url: 'http://127.0.0.1:3000', viewport: [390, 844] }
  ios: { platform: ios, appId: dev.example.shop, scheme: shop }
  android: { platform: android, appId: dev.example.shop, scheme: shop }
guidelines: [DESIGN.md]
shared: [src/ui, clients/web/ui, clients/app/ui]
sourceProfiles:
  clients/web: [desktop, phone]
  clients/app: [ios, android]
journeys:
  orders:
    title: Inspect an order
    screens: [orders, order-details]
    sources: [src/orders, clients/web/orders, clients/app/orders]
```

In a multi-client project, optional `sourceProfiles` limits a mapped file or directory to specific profiles. Use project-relative paths without a trailing slash. The example keeps `src/ui` shared across every client. Edits in `clients/web/ui` affect only browsers. An edit in `clients/app/orders` affects only the native orders journey. Overlapping roots include the union of their profiles. Keep shared dependencies outside restricted roots.

The same limits apply to `catalog --changed`, `capture --changed` and the freshness of clean shared captures. Unmapped changes still select all journeys for review. Split changed journeys with different profile sets into separate captures. Explicit captures without `--changed` keep the configured profile support.

```yaml
# .atlas/flows/orders.flow.yaml
name: orders
title: Inspect an order
steps:
  - on: app
    open: /orders
    screen: orders
    landmarks: [{ id: last-order }]
  - on: app
    screen: order-details
    do:
      - tap: { id: last-order }
    landmarks: [{ id: receipt }]
```

Each screen name represents one state. Give repeated visits distinct names. Atlas pairs by journey and screen name and requires every selected profile to reach those states in order. When paths differ, set `flows: { web: orders-web, ios: orders-ios }` on the journey and create the corresponding flow files. Profile overrides take precedence over platform overrides, then the journey name. Additional intermediate states in a flow are omitted from comparisons. Android can expose IDs such as `dev.example.shop:id/receipt`. Use the full ID in the Android flow. Parity checks also accept the short ID. See the [WonderMoney example](examples/wondermoney/.atlas) and [Trazo flow guide](https://github.com/sivefunc/trazo/blob/main/docs/agents.md).

```yaml
# .atlas/parity.yaml
order-details:
  checks:
    - label: Download receipt
      any: [Download receipt, Download PDF, receipt-download]
    - label: Share
      any: [Share, share-order]
      profiles: [ios, android]
  notes:
    - Check the native overflow menu before reporting a missing action.
```

## Organize a larger catalog

Keep the project, profile definitions, guidelines, shared paths and design directory in `.atlas/config.yaml`. Replace inline journeys with an ordered list such as `modules: [accounts, orders]`. Move each journey and its parity rules and flows into one module. A project can also keep the existing flat layout. Avoid mixing the layouts.

```text
.atlas/modules/orders/
  journeys.yaml
  parity.yaml
  flows/
    orders.flow.yaml
    orders-phone.flow.yaml
```

```yaml
# .atlas/modules/orders/journeys.yaml
orders:
  title: Inspect an order
  profiles: [desktop, phone]
  fixture: buyer
  precondition: A paid order with a receipt
  screens: [orders, order-details]
  flows: { phone: orders-phone }
  sources: [src/orders]
```

Each module maps journey IDs directly to definitions and has an optional `parity.yaml` in the same format as a flat project. Keep journey IDs, Trazo flow names and parity rule keys unique across modules. Trazo recursively reads the module flows. No generated copy is needed.

Use `atlas catalog --json` to see the configured screens and each supported profile's flow path and fixture. Narrow it with `--module orders`, `--journey orders` or `--profile phone`. Use `atlas catalog --changed --base main --json` to inspect the scope of a branch before capture. Catalog discovery works offline without starting an app. It does not imply a successful capture.

Omit `profiles` for journeys available on every profile. An optional `fixture` names a synthetic starting state, or maps each supported profile to one name. Use `precondition` for setup details. Atlas records those requirements and rejects mixed fixture names within a profile. Supply the actual data and split runs by prerequisites. For an explicit profile list every selected journey must support every selected profile. Without a list, capture uses the profiles common to the selection.

For a UI change update its module and any coverage index in the feature PR. Keep proposals in an OpenPencil working copy. Verify the implemented states with Trazo before handing off generated boards. Modular runs retain the selected journey definitions under `catalog` in the manifest and comparison output. The fixture name records the intended role. Verify the actual session separately. Rerun `atlas init` to refresh both managed agent guides.

## Capture and review

Start each local web server yourself. Boot dedicated simulators or emulators and install the test builds. Align data, account, feature flags, theme and locale. A phone browser profile captures responsive web. Native profiles exercise the installed app.

```sh
atlas doctor --json
atlas doctor --live --profile desktop,phone --json
atlas capture --profile desktop,phone --journey orders --json
atlas doctor --live --profile ios,android --ios "$IOS_UDID" --android "$ANDROID_SERIAL" --json
atlas capture --profile ios,android --ios "$IOS_UDID" --android "$ANDROID_SERIAL" --json
atlas runs --json
atlas compare --run "$RUN_ID" --json
atlas review --run "$RUN_ID" --json
atlas sync --run "$RUN_ID" --json
```

Use the `id` returned by capture for `RUN_ID`. Review requires explicit IDs. Compare and sync default to the latest completed run in this checkout, including partial runs. Every command accepts `--root DIR` and `--json`. A skipped capture has no run ID. Stop there to avoid reviewing stale evidence.

- **Doctor** validates flow syntax, references, required tool availability and Maestro compatibility. Add `--live` for local checks. It tests loopback TCP ports and looks for the configured app on booted iOS simulators and connected Android emulators. It never launches an app or chooses a device. Remote URLs are left unchecked. A listening port may belong to another checkout. Confirm the test data, correct build, URL and app state before capturing.
- **Next steps** appear in `nextSteps` on init, doctor and capture. A live check returns a nonzero exit if a selected profile is missing or unchecked. Read `checks` to see why and narrow `--profile` to the intended targets. A successful capture returns commands with the exact run ID. A skipped capture explains how to retry.
- **Capture** runs [Trazo](https://github.com/sivefunc/trazo) through Playwright for web and Maestro for native. A manifest records the branch, commit and dirty state. Failed runs stay out of history.
- **Compare** checks normalized exact text or IDs against each screen's current rules. It also suggests differences between recognized interactive roles. A match can be hidden or disabled. Missing text can reflect localization or an alternate control. Inspect the screenshots and verify the behavior. The CLI uses no model API.
- **Review** starts or reuses Trazo on loopback. Open `url` for the map or `history` for individual runs. The result lists the Atlas ID, profile, native Trazo ID and screenshot count for each selection. Check the run selector, especially when revisiting older captures. Pass `--baseline OLD_ID` to compare for same-profile image byte changes.
- **Sync** builds `journeys.jam` with attached arrows and `parity.jam` with aligned screens using [OpenPencil](https://github.com/open-pencil/open-pencil) libraries. It creates `exploration.fig` once for manual work. Open files in OpenPencil or inspect them with `openpencil tree FILE`. No open browser, design server or MCP session is needed to generate files.

### Reviewing several captures

Use the same verified IDs for both tools. Compare each capture separately. The boards group runs in the supplied order and show each revision separately, so a sequence never connects screenshots from different sessions.

```sh
atlas review --run "$FIRST_ID,$SECOND_ID" --json
atlas sync --run "$FIRST_ID,$SECOND_ID" --json
```

Each checkout has one local Trazo review store. Review adds selected completed captures to its history, checks the served model and returns direct links. Running it again keeps existing review decisions. The original per-profile stores stay separate and unchanged. For captures made before Atlas recorded Trazo IDs, review requires a unique match within the capture time window using screenshot and tree bytes. A missing or ambiguous match stops the review.

The local server remains available after the command exits. Reload Trazo after adding runs. When finished with a server you started, run `atlas review --stop --json` in the same checkout. Keep the links, screenshots, trees and boards local.

Use Trazo for QA and OpenPencil for design review. Report missing capabilities before proposing another interface. Only use the optional offline `atlas report --run "$RUN_ID" --json` export when someone explicitly requests HTML.

### Shared baseline

Captures belong to the checkout that made them. The shared baseline keeps the best capture of each journey and profile for the whole project under `~/.atlas/projects/PROJECT/baseline`, so it survives deleted worktrees and any checkout can use it.

```sh
atlas baseline --json                              # coverage, outdated and missing captures
atlas baseline --run "$RUN_ID" --json              # share a capture after merging
atlas baseline --import --json                     # collect the best captures from every checkout
atlas compare --shared --module accounts --json
atlas compare --run "$RUN_ID" --baseline shared --json
atlas sync --shared --json                         # refresh one pair of boards per module
```

- **Merged work only.** `--run` needs a clean capture of a commit reachable from HEAD. A release merge on another branch counts when its files match a commit that is. `--import` also accepts captures made with uncommitted changes, lists them under `uncommitted`, and replaces them as soon as a clean one exists. Otherwise the newest revision wins.
- **Outdated** means a declared source or shared path changed between the capture and HEAD. The screen may still look the same. Changes outside the declared sources, such as an API, are not detected.
- **Missing** also covers captures whose journey has since gained, lost or renamed a state.
- **Boards** go to `modules/NAME/journeys.jam` and `parity.jam` in the design directory, or to `shared/` for a flat project. Each screen shows its own revision. Unchanged boards are left alone. An edited board is renamed with `-edited-` and a timestamp before the new one is written. `exploration.fig` is never touched.

Trazo review still needs a run from the current checkout, because it reads that checkout's native history.

#### Moving captures between computers

```sh
atlas baseline --export captures.tgz --profile desktop,phone --json
atlas baseline --from captures.tgz --json
```

Export writes clean captures only. `--from` applies the same rules as every other import, so an old file never replaces a newer capture and unknown commits are left out. Fetch the project's history first. A CI job can capture on each merge, publish the file and let any computer pull it. The file holds screenshots and the text on them. Publish it only where that data may be seen.

### Multiple agents

Use a separate worktree, web port and device per simultaneous job. Atlas stores captures under `~/.atlas/projects/PROJECT/WORKTREE/runs/ID` and Trazo history alongside the runs. `ATLAS_HOME` relocates the data and locks. Use one home for jobs that share devices. Locks protect a single Atlas command at a time. Interactive sessions span multiple commands, so dedicate their devices until closed.

For [agent-device](https://github.com/callstack/agent-device) exploration, use the same device selector for the whole session. Atlas derives the session name from the checkout and device. Avoid physical devices. Close the session before a repeatable Trazo run.

```sh
atlas device --ios "$IOS_UDID" --json -- open dev.example.shop
atlas device --ios "$IOS_UDID" --json -- snapshot
atlas device --ios "$IOS_UDID" --json -- close
```

Generated boards default to `~/Design/PROJECT/`. Use the config field `directory` or `sync --out DIR` to override. Additional checkouts and partial captures get separate subfolders by default. Atlas checks previous file digests and refuses to replace edited boards. Save and close pending editor changes first. Keep explorations separate. Remove stale lock directories only after checking no process still holds the resource.

### Reviewing a change

```sh
atlas capture --changed --base origin/main --profile desktop,phone --json
atlas compare --run "$RUN_ID" --fail-on-missing --json
```

The default base is HEAD. Source mappings are files or directory prefixes relative to the project root. Module edits select journeys in that module. Shared, unmapped and project config changes select all journeys. Untracked files count. Use explicit journey and profile filters to separate fixtures. Exit code 2 from compare indicates missing explicit checks when the flag is set. Other differences are review suggestions. A PR agent can summarize findings from JSON and the images without uploading evidence or posting anything automatically.

## Agent skills

| Skill | Purpose |
| --- | --- |
| [discover-journeys](skills/discover-journeys/SKILL.md) | Map routes and product states into flows |
| [capture-screens](skills/capture-screens/SKILL.md) | Collect reproducible screenshots and UI trees |
| [review-parity](skills/review-parity/SKILL.md) | Inspect cross-platform inconsistencies and explain impact |
| [sync-openpencil](skills/sync-openpencil/SKILL.md) | Refresh generated boards and verify their contents |
| [explore-design](skills/explore-design/SKILL.md) | Try alternatives in a separate editable design |

Each skill explains what was verified, what is missing and which action will help next. For guidance without changing the project, ask “Use discover-journeys to show which screens and platforms we have covered and what to run next.” The agent should use the current project, profile names and run history to answer.

A useful first request in a product checkout is “Use discover-journeys to map sign-in, capture desktop and iOS, review parity and generate the OpenPencil boards. Use the local seeded account and the dedicated simulator.”

## Development

Run `pnpm check` and `pnpm test` with Node 26. The tests use temporary directories, local Chromium, Trazo and a real OpenPencil round trip. They require no application account or booted simulator. For native smoke tests use a dedicated device, check that the manifest has one image and tree per state and profile, then inspect the captures in Trazo.

## License

[MIT](LICENSE)
