import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import type { Buying } from "../../../../crates/contracts/ts/generated";
import { start as startSession } from "./chat";
import { type Core, fakeCore, sent } from "./fake-core";
import { notifications, tab } from "./panel";

// Test data: an invented shop and prices. The sum is the core's, and tested there.
const buying: Buying = {
  revision: "b1",
  list: {
    format: 1,
    currency: "GBP",
    country: "GB",
    units: 1,
    items: [
      {
        id: "s",
        name: "Test screw",
        each: 4,
        supply: { by: "bought" },
        offers: [
          {
            id: "o",
            shop: "Example shop",
            link: "https://shop.example/screws",
            price: { millionths: 3_500_000, currency: "GBP" },
            pack: 10,
            min_packs: 1,
            price_steps: [],
            tax: "unknown",
            seen: "2026-12-27",
            brought_by: { who: "user" },
          },
        ],
      },
    ],
  },
  tally: {
    lines: [
      {
        item: "s",
        name: "Test screw",
        needed: 4,
        cost: { from: "offer", offer: "o", packs: 1, pieces: 10, cost: { millionths: 3_500_000, currency: "GBP" } },
      },
      { part: "lid", name: "Lid", needed: 1, cost: { from: "unknown", reason: "There is no price for it yet." } },
    ],
    totals: [
      {
        money: { millionths: 3_500_000, currency: "GBP" },
        delivery_unknown: ["Example shop"],
        tax_on_top: false,
        tax_unknown: true,
        at_least: true,
      },
    ],
    unpriced: 1,
    gone: [],
    old: [],
    elsewhere: [],
  },
};

async function open(page: Page, core: Core) {
  await fakeCore(page, { example: true, ...core });
  await page.goto("/");
  await expect(page.locator("#status")).toContainText("is ready.");
  await page.getByText("Name and folder").click();
  await page.getByLabel("Name").fill("Desk arm");
  await page.getByLabel("Folder for the new project", { exact: true }).fill("/work/desk-arm");
  await page.getByRole("button", { name: "Send message" }).press("Enter");
  await expect(page.getByRole("tab", { name: "Brief" })).toBeVisible();
  await tab(page, "Buy");
}

/** Opens the folded settings and lines, as a press on each would. */
const unfold = async (page: Page) => {
  await expect(page.locator('#panel-buy form[aria-label="Currency, country and number"]')).toBeAttached();
  await page
    .locator("#panel-buy details[data-line], #panel-buy details:has(> div > form)")
    .evaluateAll((all) => all.map((d) => Object.assign(d, { open: true })));
};

const saved = async (page: Page) =>
  (await sent(page, "save_buying")).at(-1)?.args as { list: Buying["list"]; based_on?: string } | undefined;

test("a list starts with the currency that the user types", async ({ page }) => {
  // With no country in the language, openform cannot start the list by itself.
  await page.addInitScript(() => Object.defineProperty(navigator, "language", { get: () => "en" }));
  await open(page, {});
  await page.getByLabel("Currency", { exact: true }).fill("gbp");
  await page.getByRole("button", { name: "Start the list" }).click();
  await expect.poll(async () => (await saved(page))?.list).toEqual({ format: 1, currency: "GBP", units: 1, items: [] });
});

test("the total says what it lacks, and a price is added by hand", async ({ page }) => {
  await open(page, { buying });
  await unfold(page);
  const total = page.getByRole("region", { name: "Total" });
  await expect(total).toContainText("At least £3.50");
  await expect(total).toContainText("Delivery is not known for Example shop.");
  await expect(total).toContainText("nobody knows whether tax is in them");
  await expect(page.getByText("In the file as added by hand")).toBeVisible();

  await page.getByText("Add a price for Lid").click();
  const form = page.getByRole("form", { name: "Add a price" }).filter({ visible: true });
  await form.getByLabel("Shop").fill("Other shop");
  await form.getByLabel("Link").fill("http://shop.example/lid");
  await form.getByLabel("Price of a pack (GBP)").fill("0.10");
  await form.getByRole("button", { name: "Add the price" }).click();
  await expect(form.getByRole("alert")).toHaveText("The link has to be a plain https one.");
  await form.getByLabel("Link").fill("https://shop.example/lid");
  await form.getByRole("button", { name: "Add the price" }).click();
  await expect.poll(async () => (await saved(page))?.based_on).toBe("b1");
  const lid = (await saved(page))?.list?.items.find((i) => i.part === "lid");
  expect(lid?.offers[0]).toMatchObject({ price: { millionths: 100_000, currency: "GBP" }, shop: "Other shop" });
  const found = await new AxeBuilder({ page }).include("#panel-buy").analyze();
  expect(found.violations).toEqual([]);
});

test("a link is opened by a click, and the page names the offer and not the address", async ({ page }) => {
  await open(page, { buying });
  await unfold(page);
  const button = page.getByRole("button", { name: "Open shop.example" });
  await expect(button).toBeAttached();
  expect(await sent(page, "open_offer")).toEqual([]);
  await button.click();
  await expect
    .poll(async () => (await sent(page, "open_offer")).map((s) => s.args))
    .toEqual([{ projectId: expect.any(String), offer: "o", shown: "https://shop.example/screws" }]);
});

test("a link that was not opened says why, and the list is read again", async ({ page }) => {
  await open(page, { buying, notOpened: "The link has changed, so it was not opened." });
  await unfold(page);
  await page.getByRole("button", { name: "Open shop.example" }).click();
  await expect(page.getByText("The link has changed, so it was not opened.")).toBeVisible();
  const commands = () => page.evaluate(() => (window as unknown as { sent: { command: string }[] }).sent);
  const names = (await commands()).map((s) => s.command);
  expect(names.lastIndexOf("read_buying")).toBeGreaterThan(names.indexOf("open_offer"));
});

test("a price seen again is changed where it is", async ({ page }) => {
  await open(page, { buying });
  await unfold(page);
  await page.getByText("Seen it again at Example shop").click();
  const form = page.getByRole("form", { name: "Seen again" });
  const price = form.getByLabel("Price of a pack today (GBP)");
  await expect(price).toHaveValue("3.50");
  await price.fill("4.20");
  await form.getByRole("button", { name: "Save as seen today" }).click();
  await expect.poll(async () => (await saved(page))?.list?.items[0]?.offers).toHaveLength(1);
  const now = (await saved(page))?.list?.items[0]?.offers[0];
  expect(now).toMatchObject({ id: "o", price: { millionths: 4_200_000 } });
  expect(now?.seen).toBe(new Date().toLocaleDateString("sv-SE"));
  const found = await new AxeBuilder({ page }).include("#panel-buy").analyze();
  expect(found.violations).toEqual([]);
});

test("a price that another program changed is what the form starts from", async ({ page }) => {
  await open(page, { buying });
  await unfold(page);
  await page.getByText("Seen it again at Example shop").click();
  const price = page.getByLabel("Price of a pack today (GBP)");
  await expect(price).toHaveValue("3.50");
  const outside = structuredClone(buying);
  const offer = outside.list?.items[0]?.offers[0];
  if (offer) offer.price.millionths = 5_000_000;
  await page.evaluate((found) => {
    const w = window as unknown as { fake: { bought?: unknown } };
    w.fake.bought = found;
    dispatchEvent(new Event("focus"));
  }, outside);
  await expect(page.getByText("£5.00 for 10")).toBeVisible();
  await page.getByText("Seen it again at Example shop").click();
  await expect(price).toHaveValue("5");
});

test("what is half typed is still there after a look at another tab", async ({ page }) => {
  await open(page, { buying });
  await unfold(page);
  await page.getByLabel("Currency", { exact: true }).fill("EUR");
  await page.getByText("Add a price for Lid").click();
  const form = page.getByRole("form", { name: "Add a price" }).filter({ visible: true });
  await form.getByLabel("Shop").fill("Half typed");
  await tab(page, "Parts");
  await tab(page, "Buy");
  await expect(form.getByLabel("Shop")).toHaveValue("Half typed");
  await expect(page.getByLabel("Currency", { exact: true })).toHaveValue("EUR");
  // A saved price leaves the settings as they were typed.
  await form.getByLabel("Link").fill("https://shop.example/lid");
  await form.getByLabel("Price of a pack (GBP)").fill("1");
  await form.getByRole("button", { name: "Add the price" }).click();
  await expect(form.getByLabel("Shop")).toHaveValue("");
  await expect(page.getByLabel("Currency", { exact: true })).toHaveValue("EUR");
});

test("what was saved does not come back as typed when the old values do", async ({ page }) => {
  await open(page, { buying });
  await unfold(page);
  const currency = page.getByLabel("Currency", { exact: true });
  for (const [type, price] of [
    ["EUR", "Price of a pack (EUR)"],
    ["GBP", "Price of a pack (GBP)"],
  ] as const) {
    // Saving folds the settings away again.
    await unfold(page);
    await currency.fill(type);
    await page.getByRole("button", { name: "Change", exact: true }).click();
    await expect.poll(async () => (await saved(page))?.list?.currency).toBe(type);
    await expect(page.getByLabel(price).first()).toBeAttached();
  }
  await unfold(page);
  await expect(currency).toHaveValue("GBP");
});

/** Sends events of one session's turn, as the core would. */
const tell = (page: Page, list: [string, object][]) =>
  page.evaluate((list) => {
    const w = window as unknown as {
      fake: { tell: (batch: unknown) => void };
      sent: { command: string; args: { project_id: string } }[];
      head?: number;
    };
    const project = w.sent.find((s) => s.command === "read_events")?.args.project_id;
    const id = w.sent.map((s) => s.args?.project_id).find(Boolean) ?? project;
    const events = list.map(([kind, payload]) => {
      w.head = (w.head ?? 0) + 1;
      return {
        event_id: `e${w.head}`,
        sequence: w.head,
        timestamp: "2026-01-01T00:00:00Z",
        source: "test",
        schema_version: 1,
        project_id: id,
        session_id: "ses-1",
        turn_id: "turn-1",
        kind,
        payload,
      };
    });
    w.fake.tell({ stream: { stream: "project", project_id: id }, events, previews: [], head: w.head });
  }, list);

test("an agent is asked for prices, and its answer is taken when the turn ends", async ({ page }) => {
  await page.addInitScript(() => Object.assign(window, { openformAgent: {} }));
  await open(page, { buying, events: "live" });
  const look = page.getByRole("region", { name: "Look for prices" });
  await expect(look).toContainText("after your first message in the chat");
  await tab(page, "Team");
  await startSession(page);
  await tell(page, [["session.ready", { provider: "opencode", resumed: false }]]);
  await tab(page, "Buy");
  // It asks by itself, once.
  await expect(look.getByRole("button", { name: "Ask OpenCode to look for prices" })).toBeDisabled();
  await expect(look).toContainText("It is looking.");
  expect(await sent(page, "take_offers")).toEqual([]);
  await tell(page, [
    ["turn.started", { prompt: "openform asks you to look for prices.", asked_by: { who: "user" } }],
    ["turn.ended", { outcome: "completed", interrupted: false }],
  ]);
  await expect(look).toContainText("1 offer was added.");
  await look.getByText("Left out: 1").click();
  await expect(look).toContainText("its price could not be read");
  expect((await sent(page, "take_offers")).length).toBe(1);
  const found = await new AxeBuilder({ page }).include("#panel-buy").analyze();
  expect(found.violations).toEqual([]);
});

test("what an agent may have written is a proposal, and what was put back is said", async ({ page }) => {
  const proposed = structuredClone(buying);
  for (const offer of proposed.list?.items[0]?.offers ?? []) offer.brought_by = { who: "outside" };
  proposed.notices = [{ notice: "kept_aside", file: "buying.json", kept_at: ".openform/kept/1/buying.json" }];
  // The core never counts such an offer before the user takes it.
  const line = proposed.tally.lines[0];
  if (line) line.cost = { from: "unknown", reason: "No offer is taken yet." };
  await open(page, { buying: proposed });
  await expect(page.getByText("Added in the file while an agent was working")).toBeVisible();
  await notifications(page);
  await expect(page.getByText(/Your buying list is as you left it/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Take the cheapest of each" })).toBeVisible();
  // Its link opens like any other: only by a click, on a button that names the shop.
  await expect(page.getByRole("button", { name: "Open shop.example" })).toBeVisible();
  await page.getByRole("button", { name: "Take this one" }).click();
  await expect.poll(async () => (await saved(page))?.list?.items[0]?.chosen).toBe("o");
});

test("costs of making to sell are typed, saved and shown as at least", async ({ page }) => {
  const selling: Buying = structuredClone(buying);
  if (selling.list) selling.list.selling = { batches: [100], costs: [] };
  // The core does the sum. This is one that the test gives.
  selling.batches = [
    {
      units: 100,
      lines: [],
      totals: [
        {
          batch: { millionths: 140_000_000, currency: "GBP" },
          each: 1_400_000,
          unused: 0,
          once: 500_000_000,
          once_each: 5_000_000,
          delivery_unknown: [],
          tax_on_top: false,
          tax_unknown: false,
        },
      ],
      unpriced: 1,
      old: 2,
      missing: ["testing", "duty"],
      scrap_unknown: true,
      at_least: true,
    },
  ];
  await open(page, { buying: selling });
  await page.getByText("Make it to sell").click();
  const batch = page.getByRole("listitem", { name: "100 to sell" });
  await expect(batch).toContainText("At least £140.00");
  await expect(batch).toContainText("Not in it, because nobody has said: testing, duty.");
  await expect(batch).toContainText("2 prices in it were seen more than 30 days ago");
  const form = page.getByRole("form", { name: "Add a cost" });
  await form.getByLabel("Amount").fill("0.40");
  await form.getByRole("button", { name: "Add the cost" }).click();
  await expect
    .poll(async () => (await saved(page))?.list?.selling?.costs[0]?.how)
    .toEqual({ how: "each", amount: { millionths: 400_000, currency: "GBP" } });
  await expect(page.getByRole("list", { name: "Costs" })).toContainText("Assembly: £0.40 for each one");
  const found = await new AxeBuilder({ page }).include("#panel-buy").analyze();
  expect(found.violations).toEqual([]);
});
