# 0022: Buying the parts

27 December 2026. The first part of package 4.7. The plan is in [buying.md](../briefs/buying.md).

## The list is one file, `buying.json`

It holds the currency and country that the user chose, how many products are to be made, and for
each thing how the user gets it (bought, already there, or printed), the offers seen for it, and the
one taken. It is not a record of the project format, so it needs no upgrade, and an older openform
leaves it alone. The screen saves it with `save_buying`, which refuses to write over a change it has
not seen. A file that openform cannot read is said and left as it is, and one with a field or a
format that this openform does not know is not read at all, so that nothing is lost on saving.

## openform does the sum

- Money is in whole millionths, as for the cost of AI (`Money`). The one figure that is not exact to
  begin with is the mass of a printed part, and its filament cost is rounded up.
- Packs round up, smallest orders hold, and a price step is taken when buying up to it costs less.
- Delivery counts once for each shop. An unknown one is named. So is unknown tax.
- Currencies are never added. There are no rates yet.
- A missing price is never nothing: `unpriced` counts it, and the total then means "at least". A
  part of the project that the list does not name counts as unpriced. An item of a removed part is
  named and not counted.
- With no offer taken, openform tries to use as few shops as it can, then the cheapest. It goes
  shop by shop, so it can miss the best set. A shop is the same however its name is typed.
- openform picks only the user's own offers for the very thing, in the user's currency and not known
  to hold for another country. Anything else counts only when the user takes it, and a line with
  only such offers has no price and says why. A taken offer for another country is named.
- Countries are two capital letters (ISO 3166-1). Tax that comes on top and tax that nobody knows
  about are said apart.
- An offer is old **30 days** after it was seen.

When keeping to few shops costs more on a line, the tally says what the other shop would save,
before delivery.

Two parts that use the same screws cannot share a pack yet: each line packs up by itself. Later, an
item gets a list of parts in place of one (a new format), and `needed` adds their counts before
packing up.

## Who brought an offer

An offer that an agent brought is a proposal, and counts only once the user takes it. openform cannot
tell who wrote the file, so whatever appears in it while an agent works is a proposal too, and the
user's choices stay as they were (0024). Step 3 has to take proposals through the core and mark them
there.

From the copy of an agent in a run, only proposals come in, whatever else the copy says. They are
joined line by line and offer by offer with the list as it is now, so two agents never clash there.
An offer that the user took since stays as it is, and a line that they removed does not come back. The
user is told once when something of the agent's was left out.

## Looking for offers

The user asks from the Buy tab, and the agent of the open session searches. openform writes the
request, with the names of the parts that have no current price and the country and currency, and
reads the answer from its own history. It takes a list of offers only from a search that openform
asked for, that ended well and in which the agent searched the web or fetched a page from it (a look through local files does
not count), because an answer from memory
is not a price. openform cannot tell that a price was on the page: that is why each offer stays a
proposal, with the shop, the link and the day, until the user takes it.

## Links

Only `https`, with nothing before the host, no spaces and only ASCII, so that a link cannot pass for
another. openform opens none by itself. A click on a button that names the shop opens that offer's link in the
user's browser without the gate's question, because the click is the yes. The page names the offer
and the link that it shows, and nothing opens unless the list still holds exactly that link.

## Making it to sell (4.9)

- The sum is the core's (`selling.rs`). The batch sizes and every cost that is not a part are on the buying list, so they are saved, judged and kept like the rest of it. An agent cannot write them.
- Each batch takes, for each line, the cheapest of the user's own offers and the one they took, with packs, minimum orders, price steps and spoilt pieces counted. With a share of pieces spoilt, `needed * 100 / (100 - share)` are bought, rounded up, so the share is 99 at most. Delivery is weighed once for a shop when an offer is picked. The rule of as few shops as can be is for one person's order, so it is not used here.
- A kind of cost that nobody said anything about is named, and the total is only "at least". "There is no such cost" is a statement of the user's. A quote for a batch counts for its size only. What is paid one time is shown beside the batch and not added to it.
- There is no margin and no selling price, and nothing is estimated.
