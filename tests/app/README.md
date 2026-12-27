# Whole-app tests

```sh
pnpm --filter @openform/app-tests e2e
```

This builds the app with the `e2e` feature, which puts a WebDriver server inside it
(`tauri-plugin-wdio-webdriver`), starts it and drives the real window with
WebdriverIO. The server listens only on this computer, only when
`TAURI_WEBDRIVER_PORT` is set, and is not in any other build.

Each spec file gets a fresh app and data folder. A failed test leaves a screenshot,
the page and the app's own output in `results/`.

On Linux without a screen it needs `xvfb`, as well as
[Tauri's packages](https://tauri.app/start/prerequisites/).

`@wdio/tauri-service` is not used. Without `tauri-plugin-wdio` and a change to the
app's own page, it waits five seconds before every element it looks up.
