# Run one checkout safely alongside others

## Before starting

Read the project's `.atlas/SETUP.md` if present, app guides and launch scripts. Identify the
checkout by its real path. Use a fresh private directory per run (`umask 077`, `mktemp -d`)
for logs, a list of resources and any credentials. Keep a cleanup handler for success, failure
and interruption. Record only resources created here, including process handles, assigned
ports, container IDs, simulator UDIDs and emulator serials. Never print the environment.

## Servers and data

1. Start only services the journey needs. Prefer an existing project launcher that isolates
   each checkout. Use loopback and OS-assigned ports where possible. If a server requires an
   explicit port, choose an unused candidate, start it promptly and retry on an address conflict.
   Check the actual listener's PID, working directory and app response. A probe cannot reserve
   a port. Never kill a listener to free it. Keep builds and bundler caches per checkout.
2. Pass the chosen origins to the app, API, allowed browser origins, worker, bundler and
   native test build as appropriate. Don't edit tracked settings or a shared env file.
   Use `--web-port PORT` on **both** `atlas doctor --live` and `atlas capture` for a temporary
   local port. Scope `--profile` to one web origin. The flag only changes the port.
3. For stateful work use a verified disposable local store and synthetic data. Pick signed
   out, fresh registration, seeded empty or populated test data to match the journey.
   For parity match the same initial state. For mutations use independent equivalent users
   or reset the owned fixture between platforms. Keep tokens out of commands, flows and logs.
   If a test build, fixture or safe database is missing, explain the exact prerequisite and
   capture any independent profiles that are ready.

## Native devices

Prefer the project's device launcher. Otherwise use a disposable simulator or emulator per
run. Inspect available runtimes, images and test builds first. A booted device or matching
app ID tells you nothing about who owns it.

- iOS on macOS: use `xcrun simctl list devicetypes` and `xcrun simctl list runtimes`. Save
  the returned UDID from `xcrun simctl create "$RUN_NAME" "$DEVICE_TYPE" "$RUNTIME"`.
  Run `xcrun simctl boot "$UDID"`, `xcrun simctl bootstatus "$UDID" -b` and
  `xcrun simctl install "$UDID" "$SIMULATOR_APP"` with a simulator build.
- Android: use a private `ANDROID_AVD_HOME`, an installed SDK image, and a unique AVD name.
  Create it with `avdmanager create avd -n "$RUN_NAME" -k "$SYSTEM_IMAGE"`. Launch
  `emulator -avd "$RUN_NAME" -no-window -no-snapshot -port "$CONSOLE_PORT"` with a free
  even emulator port and its adjacent port. Confirm the process started and owns the ports,
  and verify the AVD name with `adb -s "$SERIAL" emu avd name` for `SERIAL=emulator-$CONSOLE_PORT`.
  Wait for `sys.boot_completed` to be 1 before `adb -s "$SERIAL" install "$APK"`.
  Always bound startup waits and target the exact serial.

For interactive inspection, Atlas runs the agent-device CLI with a session per checkout
and device. Use the same selector until close. Two agents in the same checkout need different
devices. If busy, choose another dedicated device or wait. Do not close another session.

```sh
atlas device --ios "$UDID" -- open "$APP_ID"
atlas device --ios "$UDID" -- snapshot
atlas device --ios "$UDID" -- close
```

For Android substitute `--android "$SERIAL"`. Use fresh snapshot references for actions.
Close before `atlas capture`, which uses Trazo with Maestro for native and Playwright for web.
Atlas locks individual device commands and native captures. Other tools can still touch a
device. Keep the device dedicated for the entire run. No separate MCP server is needed.

## Finish

Close your own sessions, stop the exact server processes you started, and remove only the
disposable resources you recorded. On iOS use `xcrun simctl shutdown "$UDID"` then
`xcrun simctl delete "$UDID"` for a simulator you created. On Android recheck the AVD name
before `adb -s "$SERIAL" emu kill` and remove only your private AVD. Verify cleanup. Keep
the requested evidence local. Report any resource deliberately left running and how to stop it.
