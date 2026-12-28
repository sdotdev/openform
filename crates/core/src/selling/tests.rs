//! Every figure here is worked out by hand in the comment beside it.

use openform_contracts::buying::{
    BroughtBy, BuyingItem, BuyingList, LineCost, Offer, PriceStep, Selling, SellingCost,
    SellingCostKind, SellingHow, Supply, Tax,
};
use openform_contracts::project::Project;
use openform_contracts::run::Money;

use super::batches;
use crate::buying::check;

const TODAY: jiff::civil::Date = jiff::civil::date(2026, 12, 27);

fn gbp(millionths: u64) -> Money {
    Money {
        millionths,
        currency: "GBP".into(),
    }
}

fn offer(id: &str, shop: &str, pence: u64, pack: u32) -> Offer {
    Offer {
        id: id.into(),
        brought_by: BroughtBy::User,
        shop: shop.into(),
        link: "https://example.org/part".into(),
        maker: None,
        part_number: None,
        price: gbp(pence * 10_000),
        pack,
        min_packs: 1,
        price_steps: vec![],
        tax: Tax::Included,
        delivery: Some(0),
        country: None,
        seen: TODAY,
        differs: None,
    }
}

fn list(each: u32, offers: Vec<Offer>, selling: Selling) -> BuyingList {
    BuyingList {
        format: 1,
        currency: "GBP".into(),
        country: None,
        units: 1,
        items: vec![BuyingItem {
            id: "screw".into(),
            part: None,
            name: "Screw".into(),
            each,
            supply: Supply::Bought,
            offers,
            chosen: None,
        }],
        selling: Some(selling),
    }
}

fn cost(id: &str, kind: SellingCostKind, how: SellingHow) -> SellingCost {
    SellingCost {
        id: id.into(),
        kind,
        how,
        note: None,
        link: None,
        seen: None,
    }
}

/// Every kind that openform asks about, as none.
fn nothing_else(but: &[SellingCostKind]) -> Vec<SellingCost> {
    super::ASKED
        .into_iter()
        .enumerate()
        .filter(|(_, kind)| !but.contains(kind))
        .map(|(i, kind)| cost(&format!("none-{i}"), kind, SellingHow::Nothing))
        .collect()
}

fn selling(batches: &[u32], scrap: Option<u32>, costs: Vec<SellingCost>) -> Selling {
    Selling {
        batches: batches.to_vec(),
        scrap_percent: scrap,
        costs,
    }
}

fn worked(list: &BuyingList) -> Vec<openform_contracts::buying::SellingBatch> {
    let project: Project = {
        let mut project = crate::store::tests::fixture_project();
        project.parts.clear();
        project
    };
    batches(&project, Some(list), TODAY)
}

#[test]
fn nothing_is_worked_out_until_it_is_asked_for() {
    let mut list = list(1, vec![], selling(&[100], None, vec![]));
    list.selling = None;
    assert!(worked(&list).is_empty());
}

#[test]
fn spoilt_pieces_are_bought_too_and_packs_round_up() {
    // 3 each for 100 is 300 good ones. With 2 in a hundred spoilt, 300 × 100 / 98
    // is 306.1, so 307. Packs of 100 at 250p: 4 packs, 400 pieces, £10.00.
    // 93 of 400 are not needed: £2.325.
    let selling = selling(&[100], Some(2), nothing_else(&[]));
    let list = list(3, vec![offer("a", "Shop", 250, 100)], selling);
    let batch = &worked(&list)[0];
    assert_eq!(batch.lines[0].needed, 307);
    assert!(matches!(
        batch.lines[0].cost,
        LineCost::Offer {
            packs: 4,
            pieces: 400,
            ..
        }
    ));
    assert_eq!(batch.totals[0].batch, gbp(10_000_000));
    assert_eq!(batch.totals[0].unused, 2_325_000);
    assert_eq!(batch.totals[0].each, 100_000);
    assert!(!batch.at_least);
}

#[test]
fn a_minimum_order_bigger_than_the_batch_is_paid_in_full() {
    // 10 needed, at least 50 packs of 1 at 10p: £5.00, £4.00 of it unused.
    let mut small = offer("a", "Shop", 10, 1);
    small.min_packs = 50;
    let selling = selling(&[10], Some(0), nothing_else(&[]));
    let batch = &worked(&list(1, vec![small], selling))[0];
    assert_eq!(batch.totals[0].batch, gbp(5_000_000));
    assert_eq!(batch.totals[0].unused, 4_000_000);
}

#[test]
fn each_size_takes_its_cheapest_offer_on_the_edges_of_price_steps() {
    // Far costs 20p, and 5p from 1000 packs. Near costs 12p at any number.
    // 400 pieces: near £48.00, far £50.00 (1000 at 5p). 999 pieces: far £50.00,
    // with one to spare, where near is £119.88. 1001 pieces: far £50.05.
    let mut far = offer("far", "Far", 20, 1);
    far.price_steps = vec![PriceStep {
        from_packs: 1000,
        millionths: 50_000,
    }];
    let selling = selling(&[400, 999, 1001], Some(0), nothing_else(&[]));
    let list = list(1, vec![offer("near", "Near", 12, 1), far], selling);
    let totals: Vec<u64> = worked(&list)
        .iter()
        .map(|b| b.totals[0].batch.millionths)
        .collect();
    assert_eq!(totals, [48_000_000, 50_000_000, 50_050_000]);
}

#[test]
fn a_proposal_is_not_counted_until_it_is_taken() {
    let mut found = offer("a", "Shop", 10, 1);
    found.brought_by = BroughtBy::Outside;
    let mut list = list(1, vec![found], selling(&[10], Some(0), nothing_else(&[])));
    assert_eq!(worked(&list)[0].unpriced, 1);
    assert!(worked(&list)[0].totals.is_empty());
    list.items[0].chosen = Some("a".into());
    assert_eq!(worked(&list)[0].totals[0].batch, gbp(1_000_000));
}

#[test]
fn work_is_rounded_up_over_the_batch_and_a_quote_holds_for_its_size_only() {
    // Parts: 100 at 1p is £1.00. Assembly: 100 × 7 s at £18.00 an hour is £3.50.
    // Testing: a quote of £40.00 for 100. Tooling: £500.00 one time, £5.00 each.
    let mut costs = nothing_else(&[
        SellingCostKind::Assembly,
        SellingCostKind::Testing,
        SellingCostKind::Tooling,
    ]);
    costs.push(cost(
        "assembly",
        SellingCostKind::Assembly,
        SellingHow::Time {
            seconds: 7,
            per_hour: gbp(18_000_000),
        },
    ));
    costs.push(cost(
        "testing",
        SellingCostKind::Testing,
        SellingHow::Batch {
            units: 100,
            total: gbp(40_000_000),
        },
    ));
    costs.push(cost(
        "tooling",
        SellingCostKind::Tooling,
        SellingHow::Once {
            total: gbp(500_000_000),
        },
    ));
    let list = list(
        1,
        vec![offer("a", "Shop", 1, 1)],
        selling(&[100, 1000], Some(0), costs),
    );
    let worked = worked(&list);
    assert_eq!(worked[0].totals[0].batch, gbp(44_500_000));
    assert_eq!(worked[0].totals[0].once, 500_000_000);
    assert_eq!(worked[0].totals[0].once_each, 5_000_000);
    assert!(worked[0].missing.is_empty() && !worked[0].at_least);
    // At 1000 nobody has quoted for testing: £10.00 of parts and £35.00 of work.
    assert_eq!(worked[1].totals[0].batch, gbp(45_000_000));
    assert_eq!(worked[1].missing, [SellingCostKind::Testing]);
    assert!(worked[1].at_least);
}

#[test]
fn what_nobody_has_said_is_named_and_never_taken_as_nothing() {
    let list = list(
        1,
        vec![offer("a", "Shop", 1, 1)],
        selling(&[10], None, vec![]),
    );
    let batch = &worked(&list)[0];
    assert_eq!(batch.missing, super::ASKED);
    assert!(batch.scrap_unknown && batch.at_least);
}

#[test]
fn two_currencies_are_never_added() {
    let costs = vec![cost(
        "packaging",
        SellingCostKind::Packaging,
        SellingHow::Each {
            amount: Money {
                millionths: 100_000,
                currency: "EUR".into(),
            },
        },
    )];
    let list = list(
        1,
        vec![offer("a", "Shop", 1, 1)],
        selling(&[10], Some(0), costs),
    );
    let batch = &worked(&list)[0];
    let totals: Vec<(&str, u64)> = batch
        .totals
        .iter()
        .map(|t| (t.batch.currency.as_str(), t.batch.millionths))
        .collect();
    assert_eq!(totals, [("EUR", 1_000_000), ("GBP", 100_000)]);
}

#[test]
fn very_large_numbers_do_not_wrap() {
    let mut dear = offer("a", "Shop", 1, 1);
    dear.price = gbp(1_000_000_000_000);
    let costs = vec![cost(
        "packaging",
        SellingCostKind::Packaging,
        SellingHow::Each {
            amount: gbp(1_000_000_000_000),
        },
    )];
    let list = list(
        1_000_000,
        vec![dear],
        selling(&[1_000_000], Some(99), costs),
    );
    let batch = &worked(&list)[0];
    assert!(batch.at_least && batch.unpriced == 1);
}

#[test]
fn a_list_that_cannot_be_right_is_refused() {
    let good = list(1, vec![], selling(&[100], Some(2), vec![]));
    assert!(check(&good).is_ok());
    let refused = |change: fn(&mut Selling)| {
        let mut list = good.clone();
        change(list.selling.as_mut().unwrap());
        check(&list).unwrap_err()
    };
    refused(|s| s.batches.clear());
    refused(|s| s.batches = vec![100, 100]);
    refused(|s| s.batches = vec![0]);
    refused(|s| s.scrap_percent = Some(100));
    refused(|s| {
        s.costs = vec![cost(
            "x",
            SellingCostKind::Other,
            SellingHow::Time {
                seconds: 0,
                per_hour: gbp(1),
            },
        )];
    });
    refused(|s| {
        let mut with_link = cost("x", SellingCostKind::Other, SellingHow::Nothing);
        with_link.link = Some("http://example.org".into());
        s.costs = vec![with_link];
    });
}

#[test]
fn what_an_agent_writes_about_costs_is_never_taken_as_the_users() {
    let without = BuyingList {
        selling: None,
        ..list(1, vec![], selling(&[100], None, vec![]))
    };
    let written = list(1, vec![], selling(&[100], Some(0), nothing_else(&[])));
    for before in [None, Some(&without)] {
        let (kept, refused) = crate::buying::judged(before, &written);
        assert!(kept.selling.is_none() && refused);
    }
    let (kept, refused) = crate::buying::judged(Some(&written), &without);
    assert!(kept.selling.is_some() && refused);
}

#[test]
fn delivery_is_weighed_when_an_offer_is_picked() {
    // £10.00 and £20.00 to send it, against £11.00 sent free.
    let mut far = offer("a", "Far", 1000, 1);
    far.delivery = Some(20_000_000);
    let near = offer("b", "Near", 1100, 1);
    let list = list(
        1,
        vec![far, near],
        selling(&[1], Some(0), nothing_else(&[])),
    );
    assert_eq!(worked(&list)[0].totals[0].batch, gbp(11_000_000));
}

#[test]
fn enough_good_pieces_are_left_when_some_are_spoilt() {
    // 100 good ones: none spoilt needs 100, 10 in 100 needs 111.1 so 112,
    // half needs 200, and 99 in 100 needs 10,000.
    for (spoilt, needed) in [(0, 100), (10, 112), (50, 200), (99, 10_000)] {
        let selling = selling(&[100], Some(spoilt), nothing_else(&[]));
        let list = list(1, vec![offer("a", "Shop", 1, 1)], selling);
        assert_eq!(worked(&list)[0].lines[0].needed, needed, "{spoilt}");
    }
}

#[test]
fn old_prices_that_are_counted_are_said() {
    let mut old = offer("a", "Shop", 1, 1);
    old.seen = jiff::civil::date(2026, 11, 1);
    let list = list(1, vec![old], selling(&[10], Some(0), nothing_else(&[])));
    assert_eq!(worked(&list)[0].old, 1);
}
