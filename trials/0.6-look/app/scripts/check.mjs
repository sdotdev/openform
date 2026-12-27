/*
  Builds nothing: run `npm run build` first. Serves dist/ and, for every screen
  in both themes and both sizes, takes a screenshot, runs axe (WCAG 2.2 AA),
  and walks the page with Tab to check every control is reachable and shows focus.
  Then it drives the main actions by keyboard alone.
*/
import { mkdir, rm } from "node:fs/promises"
import { fileURLToPath } from "node:url"
import AxeBuilder from "@axe-core/playwright"
import { chromium } from "playwright"
import { preview } from "vite"

const root = fileURLToPath(new URL("..", import.meta.url))
const shots = `${root}screenshots`
const SIZES = [
  { width: 1440, height: 900 },
  { width: 1280, height: 720 },
]
const THEMES = ["dark", "light"]

const dialog = (name) => async (page) => {
  await page.getByRole("button", { name, exact: true }).first().click()
  await page.getByRole("dialog").waitFor()
}
const tab = (steps) => async (page) => {
  await page.getByRole("tab", { name: "Changes" }).focus()
  for (let i = 0; i < steps; i++) await page.keyboard.press("ArrowRight")
  await page.keyboard.press("Enter")
  const name = ["Changes", "Code", "Workflow"][steps]
  await page.getByRole("tab", { name, selected: true }).waitFor()
}
const STATES = [
  ["01-first-launch", "/welcome"],
  [
    "02-first-launch-start-fresh",
    "/welcome",
    async (p) => {
      await p.getByRole("button", { name: /^Start fresh/ }).click()
      await p.getByRole("dialog").waitFor()
    },
  ],
  ["03-workspace", "/workspace"],
  ["04-agents", "/agents"],
  ["05-clash", "/clash"],
  [
    "06-clash-fix-accepted",
    "/clash",
    async (p) => {
      await p.getByRole("button", { name: "Accept all" }).click()
    },
  ],
  ["07-approval", "/approval"],
  [
    "08-approval-refused",
    "/approval",
    async (p) => {
      await p.getByRole("button", { name: "Deny" }).click()
    },
  ],
  ["09-accounts", "/accounts"],
  ["10-accounts-connect", "/accounts", dialog("Connect Claude")],
  ["11-storage", "/storage"],
  ["12-storage-get", "/storage", dialog("Get KiCad engine")],
  ["14-workspace-code", "/workspace", tab(1)],
  ["15-workspace-workflow", "/workspace", tab(2)],
  [
    "13-command-palette",
    "/workspace",
    async (p) => {
      await p.keyboard.press("Control+k")
      await p.getByRole("dialog").waitFor()
    },
  ],
]

const server = await preview({
  root,
  preview: { port: 4173 },
  logLevel: "warn",
})
const base = server.resolvedUrls.local[0]
const browser = await chromium.launch({ args: ["--enable-unsafe-swiftshader"] })
const problems = []
/* axe cannot decide these by itself. They are listed, not counted as passes. */
const incomplete = new Map()
await rm(shots, { recursive: true, force: true })
await mkdir(shots, { recursive: true })

async function open(theme, viewport, route) {
  const context = await browser.newContext({
    viewport,
    reducedMotion: "reduce",
    deviceScaleFactor: 1,
  })
  await context.addInitScript((t) => localStorage.setItem("theme", t), theme)
  const page = await context.newPage()
  page.on("pageerror", (e) => problems.push(`${route} ${theme}: ${e.message}`))
  page.on(
    "console",
    (m) =>
      m.type() === "error" && problems.push(`${route} ${theme}: ${m.text()}`)
  )
  await page.goto(`${base}#${route}`)
  await page.waitForLoadState("networkidle")
  await page.locator("h1").first().waitFor({ state: "attached" })
  if (["/workspace", "/clash", "/approval"].includes(route))
    await page.locator("canvas").waitFor()
  await page.evaluate(() => document.fonts.ready)
  return { context, page }
}

/** Tab through the page (or open dialog); report unreachable controls and invisible focus. */
async function tabWalk(page, label) {
  const total = await page.evaluate(() => {
    const scope = document.querySelector('[role="dialog"]') ?? document.body
    const list = [
      ...scope.querySelectorAll(
        'a[href], button, input, textarea, select, [tabindex="0"]'
      ),
    ].filter(
      (el) =>
        !el.disabled &&
        el.tabIndex !== -1 &&
        el.checkVisibility({ visibilityProperty: true }) &&
        !el.closest("[inert], [hidden], [data-base-ui-focus-guard]")
    )
    list.forEach((el, i) => el.setAttribute("data-walk", String(i)))
    document.activeElement?.blur?.()
    return list.length
  })
  const seen = new Set()
  for (let i = 0; i < total * 2 + 10 && seen.size < total; i++) {
    await page.keyboard.press("Tab")
    const focus = await page.evaluate(() => {
      const el = document.activeElement
      if (!el || el === document.body) return null
      // The command field draws its ring on the rounded wrapper.
      const ringed = (n) => {
        const c = getComputedStyle(n)
        return c.outlineStyle !== "none" && parseFloat(c.outlineWidth) >= 2
      }
      return {
        id: el.getAttribute("data-walk"),
        visible: ringed(
          el.matches("[cmdk-input]")
            ? el.closest('[data-slot="input-group"]')
            : el
        ),
        name:
          el.getAttribute("aria-label") ||
          el.textContent.trim().slice(0, 40) ||
          el.tagName,
      }
    })
    if (!focus || focus.id === null) continue
    seen.add(focus.id)
    if (!focus.visible)
      problems.push(`${label}: no visible focus on "${focus.name}"`)
  }
  if (seen.size < total) {
    const missed = await page.evaluate(
      (ids) =>
        [...document.querySelectorAll("[data-walk]")]
          .filter(
            (e) =>
              !ids.includes(e.dataset.walk) && e.getAttribute("role") !== "tab"
          )
          .map(
            (e) =>
              e.getAttribute("aria-label") ||
              e.textContent.trim().slice(0, 40) ||
              e.outerHTML.slice(0, 80)
          ),
      [...seen]
    )
    if (missed.length)
      problems.push(`${label}: not reached by Tab: ${missed.join(" | ")}`)
  }
  return total
}

let checks = 0
let controls = 0
for (const [name, route, act] of STATES) {
  for (const theme of THEMES) {
    for (const size of SIZES) {
      const { context, page } = await open(theme, size, route)
      await act?.(page)
      await page.waitForTimeout(350)
      const label = `${name}-${theme}-${size.width}x${size.height}`
      await page.screenshot({ path: `${shots}/${label}.png` })
      const axe = await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
        .analyze()
      for (const v of axe.violations)
        problems.push(
          `${label}: axe ${v.id}: ${v.nodes
            .map((n) => `${n.target.join(" ")} (${n.any[0]?.message ?? ""})`)
            .slice(0, 4)
            .join("; ")}`
        )
      for (const i of axe.incomplete)
        for (const n of i.nodes)
          incomplete.set(
            i.id,
            (incomplete.get(i.id) ?? new Set()).add(
              `${name} ${n.target.join(" ")}: ${n.any[0]?.message ?? ""}`
            )
          )
      const clipped = await page.evaluate(
        () => document.documentElement.scrollWidth > innerWidth
      )
      if (clipped) problems.push(`${label}: page scrolls sideways`)
      controls += await tabWalk(page, label)
      checks++
      await context.close()
    }
  }
}

/* The main actions, keyboard only. */
const expect = async (locator, what) => {
  try {
    await locator.first().waitFor({ timeout: 3000 })
  } catch {
    problems.push(`keyboard: ${what}`)
  }
}
const press = async (page, locator, key = "Enter") => {
  await locator.focus()
  await page.keyboard.press(key)
}
{
  const { context, page } = await open("dark", SIZES[0], "/welcome")
  await press(
    page,
    page.getByRole("button", { name: /^Try the desk arm demo/ })
  )
  await expect(
    page.getByRole("heading", { name: "Desk arm" }),
    "demo did not open the workspace"
  )
  const slider = page.getByRole("slider")
  await slider.focus()
  await page.keyboard.press("End")
  await page.keyboard.press("Home")
  for (let i = 0; i < 40; i++) await page.keyboard.press("ArrowRight")
  // Look only inside the twin: the navigation also has a "Clash" link.
  const warning = page
    .getByRole("region", { name: "Twin" })
    .getByText("Clash", { exact: true })
  await expect(warning, "a 40 degree pose did not report a clash")
  await slider.focus()
  await page.keyboard.press("Home")
  for (let i = 0; i < 20; i++) await page.keyboard.press("ArrowRight")
  if (await warning.count()) problems.push("twin: clash reported at 20 degrees")
  const view = page.getByRole("img", { name: /3D view/ })
  await view.focus()
  await page.waitForTimeout(300)
  const before = await view.screenshot()
  await page.keyboard.press("ArrowLeft")
  await page.waitForTimeout(300)
  if (before.equals(await view.screenshot()))
    problems.push("keyboard: ArrowLeft did not turn the 3D view")
  await press(page, page.getByRole("button", { name: "Run crew" }))
  await expect(
    page.getByText("No crew runs in this prototype."),
    "Run crew did not say that nothing runs"
  )
  await page.keyboard.press("Control+k")
  await page.keyboard.type("Storage")
  await page.keyboard.press("Enter")
  await expect(
    page.getByRole("heading", { name: "Storage", level: 1 }),
    "command palette did not go to Storage"
  )
  // The palette must be fully gone first, as it would be for a person.
  await page
    .getByRole("dialog", { name: "Commands" })
    .waitFor({ state: "detached" })
  const get = page.getByRole("button", { name: "Get KiCad engine" })
  await press(page, get)
  await expect(
    page.getByRole("dialog", { name: "Get KiCad engine?" }),
    "storage dialog did not open"
  )
  await page.keyboard.press("Escape")
  // Focus returns once the close transition ends, so wait for it.
  await page
    .waitForFunction(
      (el) => el === document.activeElement,
      await get.elementHandle(),
      { timeout: 3000 }
    )
    .catch(() =>
      problems.push("keyboard: focus did not return after closing a dialog")
    )
  await context.close()
}
{
  const { context, page } = await open("light", SIZES[1], "/approval")
  await page.waitForTimeout(200)
  if (
    !(await page
      .getByRole("button", { name: "Deny" })
      .evaluate((el) => el === document.activeElement))
  )
    problems.push("keyboard: Deny is not focused first")
  await page.keyboard.press("Enter")
  await expect(page.getByText("Nothing ran."), "Enter on Deny did not refuse")
  await press(page, page.getByRole("link", { name: "Clash" }))
  await press(
    page,
    page.getByRole("button", { name: "Accept change to mechanical/lid.ts" }),
    "Space"
  )
  await expect(
    page.getByText("Showing the accepted lid."),
    "accepting one change did not update the twin"
  )
  await press(
    page,
    page.getByRole("button", {
      name: "Accept change to tests/arm-sweep.test.ts",
    })
  )
  await expect(
    page.getByRole("heading", { name: "Fix accepted, not retested yet" }),
    "accepting both changes did not change the heading"
  )
  if (await page.getByRole("button", { name: /^Accept/ }).count())
    problems.push("clash: Accept is still offered after accepting")
  const undo = page.getByRole("button", { name: "Undo choices" })
  if (!(await undo.evaluate((el) => el === document.activeElement)))
    problems.push("keyboard: focus did not move to Undo after deciding")
  await press(page, page.getByRole("link", { name: "Storage" }))
  await press(page, page.getByRole("button", { name: "Get KiCad engine" }))
  await expect(
    page.getByRole("button", { name: "Download", disabled: true }),
    "Download is active for an engine with no measured size"
  )
  await context.close()
}

/* Approval takes focus on Deny however you get there. */
for (const from of ["/welcome", "/workspace"]) {
  for (const by of ["link", "palette"]) {
    if (by === "link" && from === "/welcome") continue
    const { context, page } = await open("dark", SIZES[0], from)
    if (by === "link") {
      await press(page, page.getByRole("link", { name: "Approval" }))
    } else {
      await page.keyboard.press("Control+k")
      await page.keyboard.type("Approval")
      await page.keyboard.press("Enter")
    }
    const deny = page.getByRole("button", { name: "Deny" })
    await expect(deny, `approval did not open from ${from} by ${by}`)
    await page.waitForTimeout(400)
    if (!(await deny.evaluate((el) => el === document.activeElement)))
      problems.push(`keyboard: Deny not focused from ${from} by ${by}`)
    await context.close()
  }
}
{
  const { context, page } = await open("dark", SIZES[0], "/clash")
  await expect(
    page.getByText("Red is today's lid."),
    "clash caption at a clash"
  )
  await press(page, page.getByRole("tab", { name: "At rest, 0°" }))
  await expect(page.getByText("Grey is today's lid."), "clash caption at rest")
  await press(page, page.getByRole("button", { name: "Accept all" }))
  await press(page, page.getByRole("button", { name: "Undo choices" }))
  await page.waitForTimeout(100)
  const first = page.getByRole("button", {
    name: "Reject change to mechanical/lid.ts",
  })
  if (!(await first.evaluate((el) => el === document.activeElement)))
    problems.push("keyboard: focus was lost after Undo choices")
  await context.close()
}
{
  const { context, page } = await open("dark", SIZES[0], "/accounts")
  await press(page, page.getByRole("button", { name: "Connect Claude" }))
  await expect(
    page.getByRole("button", { name: "Open Claude Code" }),
    "Claude dialog does not offer Claude Code"
  )
  await expect(
    page.getByText("Do not enter a real key."),
    "key dialog does not warn that it is a prototype"
  )
  if (await page.getByRole("button", { name: /sign in/i }).count())
    problems.push("accounts: Claude dialog offers a sign-in")
  await context.close()
}
{
  const { context, page } = await open("dark", SIZES[0], "/workspace")
  const log = page.getByLabel("Sample activity log")
  if (await log.evaluate((el) => el.scrollHeight > el.clientHeight))
    problems.push("workspace: the activity log cuts off a row at 1440x900")
  await context.close()
}

await browser.close()
await server.close()
console.log("axe could not decide (check by hand):")
for (const [id, states] of incomplete)
  console.log(` ? ${id}: ${[...states].join("\n     ")}`)
console.log(
  `${checks} screen checks, ${controls} controls walked with Tab, ${problems.length} problems`
)
for (const p of [...new Set(problems)]) console.log(" -", p)
process.exit(problems.length ? 1 : 0)
