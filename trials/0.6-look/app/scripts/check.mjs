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
      const s = getComputedStyle(el)
      // cmdk and text fields inside input groups draw their ring on the wrapper.
      const ringed = (n) => {
        const c = getComputedStyle(n)
        return c.outlineStyle !== "none" && parseFloat(c.outlineWidth) >= 2
      }
      return {
        id: el.getAttribute("data-walk"),
        visible:
          ringed(el) ||
          (el.matches("[cmdk-input]") && s.outlineStyle !== "none"),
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
  await expect(
    page.getByText("Clash", { exact: true }),
    "moving the pose did not report a clash"
  )
  await press(page, page.getByRole("img", { name: /3D view/ }), "ArrowLeft")
  await page.keyboard.press("Control+k")
  await page.keyboard.type("Storage")
  await page.keyboard.press("Enter")
  await expect(
    page.getByRole("heading", { name: "Storage", level: 1 }),
    "command palette did not go to Storage"
  )
  const get = page.getByRole("button", { name: "Get KiCad engine" })
  await press(page, get)
  await expect(
    page.getByRole("dialog", { name: "Get KiCad engine?" }),
    "storage dialog did not open"
  )
  await page.keyboard.press("Escape")
  await page.getByRole("dialog").first().waitFor({ state: "detached" })
  await page.waitForTimeout(100)
  if (!(await get.evaluate((el) => el === document.activeElement)))
    problems.push("keyboard: focus did not return after closing a dialog")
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
  await context.close()
}

await browser.close()
await server.close()
console.log(
  `${checks} screen checks, ${controls} controls walked with Tab, ${problems.length} problems`
)
for (const p of [...new Set(problems)]) console.log(" -", p)
process.exit(problems.length ? 1 : 0)
