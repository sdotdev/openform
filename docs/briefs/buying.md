# Buying the parts, and what it costs (4.7 and 4.9)

At the end of a project the user can make the product. openform then shows where to buy each part and what everything costs. Asked for by the owner on 27 December 2026. The vision has it in [beginning.md](../beginning.md), 5.9.

## Two situations

- **Personal (4.7).** One or a few pieces. The fewest shops and the least trouble come first, then the lowest price.
- **To sell (4.9).** The user picks batch sizes, such as 100, 1,000 and 10,000, and sees the cost for one at each. It counts price steps, minimum orders, tooling, circuit board assembly, assembly time, testing, packaging, scrap, freight, duty and certification. A line that nobody has quoted stays unknown.

## Rules

- **openform adds up, never the AI.** Exact decimals. Packs round up. Two currencies are never added without a rate that has a date and a source.
- **An unknown price is unknown.** The total then says "at least", and how many parts have no price.
- **An offer** has the exact item, shop, link, price, currency, pack size, minimum order, price steps, delivery, tax, the country it holds for, when it was seen and who brought it. It was seen on a page. openform has not checked it, and says so when it gets old.
- **Right part or not** is another question than the price. An offer that is only similar says what differs.
- **Bought, made or already there.** A printed part costs its filament.
- **Links** are `https`, show their host, open in the user's own browser and only by a click, and carry no referral tags.
- **openform reads no shop pages itself,** because several shops forbid robots. The user's own AI program searches the web, under the [permission gate](../decisions/0010-gate.md), and proposes offers. The text of a page is data and never an instruction. The user takes or refuses a proposal.
- **Nothing is bought, no basket is filled and no supplier is written to.**
- Country and currency are the user's choice for each project.
- It works without any AI: the user can add a link and a price by hand.

## Order of the work

1. The shared format and the sum.
2. One tab, "Buy", in the new shell.
3. Agents that search and propose.
4. The costs of making it to sell.

## Tests

Sums worked out by hand, a pack bigger than the need, a minimum order bigger than the batch, the edges of price steps, zero, very large numbers, mixed currencies, a removed part, and a hostile shop page.
