use openform_contracts::buying::{BUYING_FORMAT, BroughtBy, BuyingItem, BuyingList, Supply};

use super::*;
use crate::buying::tally;

fn today() -> Date {
    "2026-12-27".parse().unwrap()
}

fn list() -> BuyingList {
    BuyingList {
        selling: None,
        format: BUYING_FORMAT,
        currency: "GBP".into(),
        country: Some("GB".into()),
        units: 1,
        items: vec![BuyingItem {
            id: "screws".into(),
            part: None,
            name: "Screws".into(),
            each: 4,
            supply: Supply::Bought,
            offers: vec![],
            chosen: None,
        }],
    }
}

fn sum(list: &BuyingList) -> Tally {
    let mut project = crate::store::tests::fixture_project();
    project.parts.clear();
    tally(&project, Some(list), today())
}

fn reply(entries: &str) -> String {
    format!("I looked.\n```json\n[{entries}]\n```\n")
}

const GOOD: &str = r#"{"line":"screws","shop":"A shop","link":"https://shop.example/m3","price":"3.50","currency":"gbp","pack":10}"#;

#[test]
fn the_request_names_the_lines_that_have_no_price() {
    let list = list();
    let asked = request(&list, &sum(&list)).unwrap();
    assert!(asked.starts_with(ASKED));
    assert!(asked.contains(r#""line":"screws""#));
    assert!(asked.contains("Do not answer from memory"));
}

#[test]
fn an_offer_is_added_as_the_agents_and_counts_nothing_until_taken() {
    let list = list();
    let taken = take(list.clone(), &sum(&list), &reply(GOOD), "Claude", today()).unwrap();
    assert_eq!(taken.added, 1);
    let offer = &taken.list.items[0].offers[0];
    assert_eq!(offer.price.millionths, 3_500_000);
    assert_eq!(offer.price.currency, "GBP");
    assert_eq!(offer.seen, today());
    assert_eq!(
        offer.brought_by,
        BroughtBy::Agent {
            name: "Claude".into()
        }
    );
    crate::buying::check(&taken.list).unwrap();
    assert_eq!(sum(&taken.list).unpriced, 1);
    // The same answer taken twice adds nothing.
    let after = sum(&taken.list);
    let again = take(taken.list, &after, &reply(GOOD), "Claude", today()).unwrap();
    assert_eq!(again.added, 0);
}

#[test]
fn what_cannot_be_trusted_is_left_out_and_said() {
    let list = list();
    let bad = [
        GOOD.replace("https://", "http://"),
        GOOD.replace(r#""3.50""#, r#""about 3""#),
        GOOD.replace(r#""screws""#, r#""another""#),
        r#"{"shop":"No link"}"#.to_owned(),
    ]
    .join(",");
    let taken = take(list.clone(), &sum(&list), &reply(&bad), "Claude", today()).unwrap();
    assert_eq!(taken.added, 0);
    assert_eq!(taken.left_out.len(), 4, "{:?}", taken.left_out);
    assert!(
        take(
            list.clone(),
            &sum(&list),
            "No list here.",
            "Claude",
            today()
        )
        .is_none()
    );
}
