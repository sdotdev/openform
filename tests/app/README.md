# Whole-app tests

```sh
pnpm --filter @openform/app-tests e2e
```

This builds the app with the `e2e` feature, which puts a WebDriver server inside it
(`tauri-plugin-wdio-webdriver`), starts it and drives the real window with
WebdriverIO. The server listens only on this computer, only when
`TAURI_WEBDRIVER_PORT` is set, and is not in any other build.

Each spec file gets a fresh app and a profile folder of its own, so nothing touches
the user's data. A failed test leaves a screenshot, the page and the app's own
output in `results/`. Nothing is retried: a test that passes on a second try is a bug.

Every spec also starts with empty web storage, and fails if it does not.

`running.mjs` quits and restarts the app inside a test: `closeAndRestart` closes the
window as a person would, `killAndRestart` ends it as a crash would. Both keep the
profile and what the page stored. On macOS the web view's storage cannot be moved into
the profile, so the test build names a store of its own after the profile's data
folder. That needs macOS 14. Those small stores stay behind in
`~/Library/WebKit/` on the computer that ran the tests.

## Screens

`specs/screens.spec.mjs` compares three screens with the pictures in
`screens/<system>/`. A pixel counts when its colour is more than 10% off, and at most
0.02% of pixels may count. A part that changes often can be left blank (`without`);
the chat beside a project is, and the browser tests read its words. After a change that is meant, accept the new pictures with
`OPENFORM_UPDATE_SCREENS=1` on each system.
The "App tests" workflow does that for all three: start it by hand on your branch with
"pictures" ticked, and download the results into `screens/`.

On GitHub (`OPENFORM_SCREENS=report`) a changed screen does not fail the run: it stands in
the run's summary, and the new picture is among its downloads. From 03:30 to 13:40 on
28 December 2026 one picture out of date kept main red, and hid whether anything else
was wrong. On your own computer it still fails.

A pull request runs all of these tests on Linux (the job `journey` in `check.yml`). A
push to main runs them on Windows and the Mac too, and so does every night.

On Linux without a screen it needs `xvfb`, as well as
[Tauri's packages](https://tauri.app/start/prerequisites/).

`@wdio/tauri-service` is not used. Without `tauri-plugin-wdio` and a change to the
app's own page, it waits five seconds before every element it looks up.
