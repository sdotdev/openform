//! Every sum here was worked out by hand. The shops and prices are made up.

use openform_contracts::buying::PriceStep;
use openform_contracts::material::MassProperties;

use super::*;

fn day(text: &str) -> Date {
    text.parse().unwrap()
}

fn money(millionths: u64, currency: &str) -> Money {
    Money {
        millionths,
        currency: currency.into(),
    }
}

/// `pounds` for one pack of `pack`.
fn offer(id: &str, shop: &str, pounds: u64, pack: u32) -> Offer {
    Offer {
        id: id.into(),
        maker: None,
        part_number: None,
        shop: shop.into(),
        link: "https://shop.example/item".into(),
        price: money(pounds * 1_000_000, "GBP"),
        pack,
        min_packs: 1,
        price_steps: vec![],
        delivery: None,
        tax: Tax::Included,
        country: None,
        seen: day("2026-12-27"),
        brought_by: BroughtBy::User,
        differs: None,
    }
}

fn item(id: &str, each: u32, offers: Vec<Offer>) -> BuyingItem {
    BuyingItem {
        id: id.into(),
        part: None,
        name: id.into(),
        each,
        supply: Supply::Bought,
        offers,
        chosen: None,
    }
}

fn list(items: Vec<BuyingItem>) -> BuyingList {
    BuyingList {
        format: BUYING_FORMAT,
        currency: "GBP".into(),
        country: None,
        units: 1,
        items,
    }
}

fn empty() -> Project {
    let mut project = crate::store::tests::fixture_project();
    project.parts.clear();
    project
}

fn sum(list: &BuyingList) -> Tally {
    check(list).unwrap();
    tally(&empty(), Some(list), day("2026-12-27"))
}

fn pounds(tally: &Tally) -> Vec<(u64, &str)> {
    tally
        .totals
        .iter()
        .map(|t| (t.money.millionths / 1_000_000, t.money.currency.as_str()))
        .collect()
}

#[test]
fn a_pack_larger_than_the_need_costs_the_pack() {
    assert_eq!(order(&offer("a", "A", 4, 100), 10), (1, 4_000_000));
    assert_eq!(order(&offer("a", "A", 4, 100), 101), (2, 8_000_000));
}

#[test]
fn a_smallest_order_and_the_edges_of_price_steps() {
    let mut o = offer("a", "A", 10, 1);
    o.min_packs = 5;
    assert_eq!(order(&o, 1), (5, 50_000_000));
    o.min_packs = 1;
    o.price_steps = vec![PriceStep {
        from_packs: 10,
        millionths: 5_000_000,
    }];
    assert_eq!(order(&o, 4), (4, 40_000_000));
    // Nine at 10 cost 90, and ten at 5 cost 50.
    assert_eq!(order(&o, 9), (10, 50_000_000));
    assert_eq!(order(&o, 10), (10, 50_000_000));
    assert_eq!(order(&o, 11), (11, 55_000_000));
}

#[test]
fn delivery_once_for_each_shop_and_the_fewest_shops_first() {
    let mut a = offer("a", "A", 3, 1);
    a.delivery = Some(2_000_000);
    let mut b = offer("b", "A", 5, 1);
    b.delivery = Some(2_000_000);
    let found = sum(&list(vec![
        item("one", 2, vec![a]),
        item("two", 1, vec![offer("c", "B", 1, 1), b]),
    ]));
    // Two at 3, one at 5 from the same shop rather than 1 from another, and 2.
    assert_eq!(pounds(&found), [(13, "GBP")]);
    assert!(found.totals[0].delivery_unknown.is_empty());
    assert_eq!(found.unpriced, 0);
}

#[test]
fn a_taken_offer_wins_and_an_agents_counts_only_when_taken() {
    let mut proposed = offer("p", "A", 1, 1);
    proposed.brought_by = BroughtBy::Agent {
        name: "Codex".into(),
    };
    let mut items = vec![item("one", 1, vec![proposed, offer("u", "B", 7, 1)])];
    assert_eq!(pounds(&sum(&list(items.clone()))), [(7, "GBP")]);
    items[0].chosen = Some("p".into());
    assert_eq!(pounds(&sum(&list(items.clone()))), [(1, "GBP")]);
    items[0].chosen = None;
    items[0].offers.pop();
    let found = sum(&list(items));
    assert_eq!((found.unpriced, found.totals.len()), (1, 0));
}

#[test]
fn currencies_are_never_added_and_unknown_tax_and_delivery_are_said() {
    let mut dollars = offer("d", "B", 2, 1);
    dollars.price.currency = "USD".into();
    dollars.tax = Tax::Unknown;
    let found = sum(&list(vec![
        item("one", 1, vec![offer("a", "A", 3, 1)]),
        item("two", 1, vec![dollars]),
    ]));
    assert_eq!(pounds(&found), [(3, "GBP"), (2, "USD")]);
    assert_eq!(found.totals[1].delivery_unknown, ["B"]);
    assert!(found.totals[1].tax_unknown && !found.totals[0].tax_unknown);
}

#[test]
fn nothing_is_a_price_and_huge_numbers_are_not_added_wrongly() {
    let free = sum(&list(vec![item("one", 1, vec![offer("a", "A", 0, 1)])]));
    assert_eq!((pounds(&free), free.unpriced), (vec![(0, "GBP")], 0));
    let mut o = offer("a", "A", 1, 1);
    o.price.millionths = MOST_PRICE;
    let mut all = list(vec![item("one", MOST_COUNT, vec![o])]);
    all.units = MOST_COUNT;
    let found = sum(&all);
    assert_eq!((found.unpriced, found.totals[0].money.millionths), (1, 0));
}

#[test]
fn the_parts_of_the_project_are_all_counted_or_named() {
    let project = crate::store::tests::fixture_project();
    let first = project.parts[0].clone();
    let mut named = item("one", 99, vec![offer("a", "A", 2, 1)]);
    named.part = Some(first.id.clone());
    let mut removed = item("old", 1, vec![offer("b", "A", 50, 1)]);
    removed.part = Some("no-longer-here".to_owned().try_into().unwrap());
    let mut all = list(vec![named, removed]);
    all.units = 3;
    let found = tally(&project, Some(&all), day("2026-12-27"));
    assert_eq!(found.gone, ["old"]);
    assert_eq!(found.lines[0].needed, u64::from(first.count) * 3);
    assert_eq!(found.unpriced as usize, project.parts.len() - 1);
    assert_eq!(pounds(&found), [(u64::from(first.count) * 6, "GBP")]);
    // With no list at all, every part is named as having no price.
    let none = tally(&project, None, day("2026-12-27"));
    assert_eq!(none.unpriced as usize, project.parts.len());
}

#[test]
fn what_the_user_has_costs_nothing_and_a_print_costs_its_filament() {
    let mut project = crate::store::tests::fixture_project();
    let lid = project
        .parts
        .iter()
        .position(|p| p.id.as_str() == "lid")
        .unwrap();
    let kg = mass::of_part(&project, &project.parts[lid]).unwrap().kg;
    let mut printed = item("lid", 1, vec![]);
    printed.part = Some(project.parts[lid].id.clone());
    printed.supply = Supply::Printed {
        per_kg: Some(money(20_000_000, "GBP")),
    };
    let mut have = item("tape", 1, vec![]);
    have.supply = Supply::Have;
    let all = list(vec![printed, have]);
    let found = tally(&project, Some(&all), day("2026-12-27"));
    let want = (kg * f64::from(project.parts[lid].count) * 20_000_000.0).ceil() as u64;
    assert_eq!(
        found.lines[0].cost,
        LineCost::Printed {
            cost: money(want, "GBP")
        }
    );
    assert_eq!(found.lines[1].cost, LineCost::Have);
    // Without a known mass there is no figure.
    match &mut project.parts[lid].mass {
        MassProperties::Calculated { material_id, .. } => {
            *material_id = "none".to_owned().try_into().unwrap();
        }
        other => panic!("{other:?}"),
    }
    assert!(matches!(
        tally(&project, Some(&all), day("2026-12-27")).lines[0].cost,
        LineCost::Unknown { .. }
    ));
}

#[test]
fn an_offer_gets_old_after_thirty_days() {
    let all = list(vec![item("one", 1, vec![offer("a", "A", 1, 1)])]);
    assert!(
        tally(&empty(), Some(&all), day("2027-01-26"))
            .old
            .is_empty()
    );
    assert_eq!(tally(&empty(), Some(&all), day("2027-01-27")).old, ["a"]);
}

#[test]
fn a_list_that_could_mislead_is_refused() {
    let good = || list(vec![item("one", 1, vec![offer("a", "A", 1, 1)])]);
    check(&good()).unwrap();
    for link in [
        "http://shop.example",
        "javascript:alert(1)",
        "https://",
        "https://me@shop.example/a",
        "https://shop.example\\@evil.example",
        "https://shop.example/a b",
        "https://shör.example",
    ] {
        let mut bad = good();
        bad.items[0].offers[0].link = link.into();
        assert!(check(&bad).is_err(), "{link}");
    }
    let breaks: [fn(&mut BuyingList); 6] = [
        |l| l.units = 0,
        |l| l.currency = "pounds".into(),
        |l| l.items[0].offers[0].pack = 0,
        |l| l.items[0].chosen = Some("z".into()),
        |l| l.items.push(l.items[0].clone()),
        |l| l.format = 2,
    ];
    for (at, spoil) in breaks.iter().enumerate() {
        let mut bad = good();
        spoil(&mut bad);
        assert!(check(&bad).is_err(), "{at}");
    }
}

#[test]
fn delivery_counts_when_a_shop_is_picked() {
    let mut near = offer("a", "A", 1, 1);
    near.delivery = Some(100_000_000);
    let mut free = offer("b", "B", 2, 1);
    free.delivery = Some(0);
    let found = sum(&list(vec![item("one", 1, vec![near, free])]));
    assert_eq!(pounds(&found), [(2, "GBP")]);
}

#[test]
fn offers_in_two_other_currencies_are_not_compared() {
    let mut dollars = offer("d", "A", 9, 1);
    dollars.price.currency = "USD".into();
    let mut yen = offer("y", "B", 1, 1);
    yen.price.currency = "JPY".into();
    let found = sum(&list(vec![item("one", 1, vec![dollars, yen])]));
    assert_eq!(pounds(&found), [(9, "USD")]);
}

#[test]
fn a_shop_that_is_needed_anyway_sells_what_it_has_cheaper() {
    let mut chosen = item("one", 1, vec![offer("a", "A", 5, 1)]);
    chosen.chosen = Some("a".into());
    let found = sum(&list(vec![
        chosen,
        item(
            "two",
            1,
            vec![offer("b", "A", 100, 1), offer("c", "B", 1, 1)],
        ),
        item("three", 1, vec![offer("d", "B", 1, 1)]),
    ]));
    assert_eq!(pounds(&found), [(7, "GBP")]);
}
