//! What changes in `buying.json` while an agent is at work.

use std::fs;

use openform_contracts::buying::{
    BroughtBy, Buying, BuyingItem, BuyingList, LineCost, Offer, Supply, Tax, Total,
};
use openform_contracts::run::Money;
use tempfile::TempDir;

use super::outside_tests::{begun, log, opened, own};
use super::tests::*;
use super::*;
use crate::files::fault::{self, Then};

// Helpers --------------------------------------------------------------------

const TODAY: jiff::civil::Date = jiff::civil::date(2026, 12, 27);

fn offer(id: &str, pounds: u64) -> Offer {
    Offer {
        id: id.into(),
        maker: None,
        part_number: None,
        shop: "A shop".into(),
        link: "https://shop.example/item".into(),
        price: Money {
            millionths: pounds * 1_000_000,
            currency: "GBP".into(),
        },
        pack: 1,
        min_packs: 1,
        price_steps: vec![],
        delivery: Some(0),
        tax: Tax::Included,
        country: None,
        seen: TODAY,
        brought_by: BroughtBy::User,
        differs: None,
    }
}

fn line(id: &str, offers: Vec<Offer>) -> BuyingItem {
    BuyingItem {
        id: id.into(),
        part: None,
        name: id.into(),
        each: 1,
        supply: Supply::Bought,
        offers,
        chosen: None,
    }
}

/// A motor for 20 that the user took, and one for 30 that they did not.
fn mine() -> BuyingList {
    let mut motor = line("motor", vec![offer("m1", 20), offer("m2", 30)]);
    motor.chosen = Some("m1".into());
    BuyingList {
        selling: None,
        format: 1,
        currency: "GBP".into(),
        country: Some("GB".into()),
        units: 1,
        items: vec![motor],
    }
}

fn put(root: &Path, list: &BuyingList) {
    let text = serde_json::to_vec(list).unwrap();
    fs::write(root.join("buying.json"), text).unwrap();
}

fn read(store: &mut ProjectStore) -> Buying {
    store.read_buying(TODAY).unwrap()
}

fn there(store: &mut ProjectStore) -> BuyingList {
    read(store).list.unwrap()
}

/// What the list comes to, without the parts of the project.
fn total(list: &BuyingList) -> Vec<Total> {
    let mut project = fixture_project();
    project.parts.clear();
    crate::buying::tally(&project, Some(list), TODAY).totals
}

/// Saves the user's list with one more change of theirs.
pub fn save_mine(store: &mut ProjectStore) -> Result<(), ProjectError> {
    let now = store.read_buying(TODAY)?;
    let mut list = now.list.unwrap();
    list.units = 5;
    store
        .save_buying(&list, now.revision.as_ref(), TODAY)
        .map(drop)
}

fn begun_with(list: Option<&BuyingList>) -> (TempDir, ProjectStore) {
    let dir = fixture();
    if let Some(list) = list {
        put(dir.path(), list);
    }
    let mut store = opened(dir.path()).unwrap();
    store.watch().unwrap();
    (dir, store)
}

pub fn watched() -> TempDir {
    begun_with(Some(&mine())).0
}

/// What an agent would write to make the sum smaller.
fn cheated() -> BuyingList {
    let mut list = mine();
    list.items[0].offers[0] = offer("m1", 1);
    list.items[0].offers.push(offer("m3", 2));
    list.items[0].chosen = Some("m3".into());
    list
}

fn kept(notices: &[Notice]) -> Vec<&str> {
    let kept = notices.iter().filter_map(|n| match n {
        Notice::KeptAside { file, kept_at } if file == "buying.json" => Some(kept_at.as_str()),
        _ => None,
    });
    kept.collect()
}

fn by_outside(mut offer: Offer) -> Offer {
    offer.brought_by = BroughtBy::Outside;
    offer
}

// Tests ----------------------------------------------------------------------

#[test]
fn what_the_user_chose_goes_back_and_a_new_offer_is_a_proposal() {
    let (dir, mut store) = begun_with(Some(&mine()));
    put(dir.path(), &cheated());
    let found = read(&mut store);
    let mut right = mine();
    right.items[0].offers.push(by_outside(offer("m3", 2)));
    assert_eq!(found.list, Some(right.clone()));
    assert_eq!(total(&right), total(&mine()));
    // Nothing is lost.
    let [kept_at] = kept(&found.notices)[..] else {
        panic!("{:?}", found.notices);
    };
    let old = fs::read(dir.path().join(kept_at)).unwrap();
    assert_eq!(old, serde_json::to_vec(&cheated()).unwrap());
    // It is said once, and the file holds it for whoever reads it next.
    assert_eq!(read(&mut store).notices, []);
    store.last_look().unwrap();
    assert_eq!(there(&mut open(dir.path())), right);
}

#[test]
fn each_choice_of_the_user_goes_back() {
    let changes: [fn(&mut BuyingList); 10] = [
        |l| l.currency = "JPY".into(),
        |l| l.country = None,
        |l| l.units = 100,
        |l| l.items[0].each = 3,
        |l| l.items[0].name = "A cheaper motor".into(),
        |l| l.items[0].part = Some(id("arm")),
        |l| l.items[0].supply = Supply::Have,
        |l| l.items[0].chosen = None,
        |l| l.items[0].offers.truncate(1),
        |l| l.items.clear(),
    ];
    for (n, change) in changes.iter().enumerate() {
        let (dir, mut store) = begun_with(Some(&mine()));
        let mut list = mine();
        change(&mut list);
        put(dir.path(), &list);
        let found = read(&mut store);
        assert_eq!(found.list, Some(mine()), "{n}");
        assert_eq!(kept(&found.notices).len(), 1, "{n}");
    }
}

#[test]
fn nothing_in_a_new_line_counts_until_the_user_says_so() {
    for before in [None, Some(mine())] {
        let (dir, mut store) = begun_with(before.as_ref());
        let mut list = before.clone().unwrap_or(BuyingList {
            selling: None,
            items: vec![],
            ..mine()
        });
        let mut screws = line("screws", vec![offer("s1", 3)]);
        screws.supply = Supply::Have;
        screws.chosen = Some("s1".into());
        list.items.push(screws);
        put(dir.path(), &list);
        let new = there(&mut store).items.pop().unwrap();
        assert_eq!(new, line("screws", vec![by_outside(offer("s1", 3))]));
        let mut only = list.clone();
        only.items = vec![new];
        assert_eq!(total(&only), []);
        let tally = read(&mut store).tally;
        let is_it = |cost: &LineCost| matches!(cost, LineCost::Unknown { reason } if reason.contains("not taken one"));
        assert!(tally.lines.iter().any(|line| is_it(&line.cost)));
    }
}

#[test]
fn an_honest_addition_is_taken_without_a_word() {
    let (dir, mut store) = begun_with(Some(&mine()));
    let mut list = mine();
    let mut found = offer("m3", 2);
    found.brought_by = BroughtBy::Agent { name: "Me".into() };
    // Where in the list it stands says nothing.
    list.items[0].offers.insert(0, found);
    list.items.insert(0, line("screws", vec![]));
    put(dir.path(), &list);
    let found = read(&mut store);
    assert_eq!(found.notices, []);
    let list = found.list.unwrap();
    assert_eq!(list.items.len(), 2);
    let offers = &list.items[0].offers;
    assert_eq!(offers[2].brought_by, BroughtBy::Outside);
}

#[test]
fn a_proposal_can_be_corrected_until_the_user_takes_it() {
    let (dir, mut store) = begun_with(Some(&mine()));
    let mut list = mine();
    list.items[0].offers.push(offer("m3", 2));
    put(dir.path(), &list);
    there(&mut store);
    // It goes by what the agent knows, so it still says that the user brought it.
    list.items[0].offers[2] = offer("m3", 4);
    put(dir.path(), &list);
    let found = read(&mut store);
    assert_eq!(found.notices, []);
    let mut now = found.list.unwrap();
    assert_eq!(now.items[0].offers[2], by_outside(offer("m3", 4)));

    now.items[0].chosen = Some("m3".into());
    let saved = store.save_buying(&now, found.revision.as_ref(), TODAY);
    assert_eq!(saved.unwrap().notices, []);
    for gone in [false, true] {
        let mut list = now.clone();
        match gone {
            true => drop(list.items[0].offers.pop()),
            false => list.items[0].offers[2] = offer("m3", 9),
        }
        list.items[0].chosen = Some("m1".into());
        put(dir.path(), &list);
        assert_eq!(there(&mut store), now);
    }
    // One that nobody took can go.
    now.items[0].chosen = Some("m1".into());
    let based_on = read(&mut store).revision;
    store.save_buying(&now, based_on.as_ref(), TODAY).unwrap();
    now.items[0].offers.pop();
    put(dir.path(), &now);
    let found = read(&mut store);
    assert_eq!((found.list, found.notices), (Some(now), vec![]));
}

#[test]
fn what_does_not_fit_with_what_stays_is_kept_as_a_whole() {
    let mut before = mine();
    before.items[0].part = Some(id("arm"));
    let (dir, mut store) = begun_with(Some(&before));
    // Another line for the same part, in place of the one of the user.
    let mut list = mine();
    list.items = vec![line("other", vec![offer("o1", 1)])];
    list.items[0].part = Some(id("arm"));
    put(dir.path(), &list);
    let found = read(&mut store);
    assert_eq!(found.list, Some(before));
    assert_eq!(kept(&found.notices).len(), 1);
}

#[test]
fn a_list_that_is_removed_or_spoiled_is_there_again() {
    type Spoil = fn(&Path);
    let spoils: [Spoil; 4] = [
        |file| fs::remove_file(file).unwrap(),
        |file| fs::write(file, "{").unwrap(),
        |file| fs::write(file, vec![b' '; 2 << 20]).unwrap(),
        |file| {
            fs::remove_file(file).unwrap();
            fs::create_dir(file).unwrap();
            fs::write(file.join("inside"), "mine").unwrap();
        },
    ];
    for (n, spoil) in spoils.iter().enumerate() {
        let (dir, mut store) = begun_with(Some(&mine()));
        spoil(&dir.path().join("buying.json"));
        // A program may still be writing it, so only what is gone is put back at once.
        let found = store.read_buying(TODAY);
        assert_eq!(found.is_ok(), n == 0, "{n}");
        store.last_look().unwrap();
        assert!(!store.is_watched());
        let mut notices = store.untold();
        notices.extend(found.into_iter().flat_map(|found| found.notices));
        let is_back =
            |n: &Notice| matches!(n, Notice::LeftOut { why, .. } if why.contains("put it back"));
        assert_eq!(notices.iter().any(is_back), n == 0, "{notices:?}");
        assert_eq!(kept(&notices).len(), usize::from(n > 0), "{n} {notices:?}");
        assert_eq!(there(&mut store), mine(), "{n}");
        if n == 3 {
            let inside = dir.path().join(kept(&notices)[0]).join("inside");
            assert_eq!(fs::read(inside).unwrap(), b"mine");
        }
    }
}

#[cfg(unix)]
#[test]
fn a_link_in_place_of_the_list_is_moved_away() {
    let (dir, mut store) = begun_with(Some(&mine()));
    let (file, other) = (
        dir.path().join("buying.json"),
        dir.path().join("other.json"),
    );
    fs::rename(&file, &other).unwrap();
    std::os::unix::fs::symlink("other.json", &file).unwrap();
    store.last_look().unwrap();
    assert!(!file.is_symlink());
    assert!(other.exists());
    assert_eq!(there(&mut store), mine());
}

/// An agent of another window can still be writing the list, also when this one has
/// none.
#[test]
fn half_a_list_waits_for_the_agent_of_another_window() {
    let (dir, mut first) = begun_with(Some(&mine()));
    fs::remove_file(dir.path().join(".openform/lock")).unwrap();
    let mut second = opened(dir.path()).unwrap();
    let file = dir.path().join("buying.json");
    fs::write(&file, "{").unwrap();
    assert!(second.last_look().is_err());
    assert_eq!(fs::read(&file).unwrap(), b"{");
    let mut done = mine();
    done.items.push(line("servo", vec![offer("s1", 5)]));
    put(dir.path(), &done);
    second.last_look().unwrap();
    assert_eq!(there(&mut second).items.len(), 2);
    assert!(second.is_watched());

    // It notices that it lost the project, and its agent ends.
    first.read(&[]).unwrap();
    first.no_agents_left();
    fs::write(&file, "{").unwrap();
    second.last_look().unwrap();
    assert!(!second.is_watched());
    assert_eq!(there(&mut second).items.len(), 2);
}

#[test]
fn it_goes_on_watching_until_the_list_is_right() {
    let (dir, mut store) = begun_with(Some(&mine()));
    put(dir.path(), &cheated());
    // In the way of what openform is about to write.
    let draft = dir.path().join(".openform/buying.json");
    fs::create_dir(&draft).unwrap();
    assert!(store.last_look().is_err());
    assert!(store.is_watched());
    fs::remove_dir(&draft).unwrap();
    store.last_look().unwrap();
    assert!(!store.is_watched());
    assert_eq!(there(&mut store).items[0].chosen, Some("m1".into()));
}

/// Each of them is honest, but written by openform the list would be over 1 MB.
#[test]
fn a_list_that_gets_too_long_is_kept_as_a_whole() {
    let (dir, mut store) = begun_with(None);
    let lines = (0..900).map(|n| line(&format!("l{n}"), vec![offer(&format!("o{n}"), 1)]));
    let list = BuyingList {
        selling: None,
        items: lines.collect(),
        ..mine()
    };
    let mut long = list.clone();
    for line in &mut long.items {
        line.offers[0].differs = Some("x".repeat(300));
        line.offers[0].maker = Some("x".repeat(300));
    }
    put(dir.path(), &long);
    let found = read(&mut store);
    assert_eq!((found.list, kept(&found.notices).len()), (None, 1));
    put(dir.path(), &list);
    assert_eq!(there(&mut store).items.len(), 900);
}

/// The user's own mistake must not keep openform watching for ever.
#[test]
fn a_list_that_was_spoiled_before_is_left_alone() {
    for text in ["{", "[]"] {
        let dir = fixture();
        let file = dir.path().join("buying.json");
        fs::write(&file, text).unwrap();
        let mut store = opened(dir.path()).unwrap();
        store.watch().unwrap();
        assert!(store.read_buying(TODAY).is_err());
        store.last_look().unwrap();
        assert!(!store.is_watched());
        assert_eq!(fs::read(&file).unwrap(), text.as_bytes());
        // An agent that repairs it brings only proposals.
        store.watch().unwrap();
        put(dir.path(), &mine());
        let list = there(&mut store);
        assert_eq!(list.items[0].chosen, None);
        assert_eq!(total(&list), []);
    }
}

#[test]
fn the_users_own_save_is_not_judged_and_never_written_over_blind() {
    let (dir, mut store) = begun_with(None);
    let first = store.save_buying(&mine(), None, TODAY).unwrap();
    assert_eq!((first.list, first.notices), (Some(mine()), vec![]));
    save_mine(&mut store).unwrap();
    let now = read(&mut store);
    assert_eq!(now.list.as_ref().unwrap().units, 5);
    assert_eq!(now.notices, []);
    // The agent added something that the user has not seen.
    let mut list = now.list.unwrap();
    list.items.push(line("screws", vec![]));
    put(dir.path(), &list);
    let saved = store.save_buying(&mine(), now.revision.as_ref(), TODAY);
    assert!(matches!(saved, Err(ProjectError::Conflict(_))), "{saved:?}");
    assert_eq!(there(&mut store).items.len(), 2);
}

/// The agent puts the list back to how it was before the user changed it.
#[test]
fn an_older_list_of_the_users_is_not_their_last() {
    for crashed in [false, true] {
        let (dir, mut store) = begun_with(Some(&mine()));
        save_mine(&mut store).unwrap();
        put(dir.path(), &mine());
        if crashed {
            drop(store);
            store = opened(dir.path()).unwrap();
        }
        assert_eq!(there(&mut store).units, 5, "{crashed}");
    }
}

#[test]
fn without_an_agent_the_file_is_the_users() {
    let (dir, mut store) = begun();
    store.last_look().unwrap();
    put(dir.path(), &cheated());
    assert_eq!(there(&mut store), cheated());
}

#[test]
fn a_change_after_the_last_question_is_judged_at_the_end() {
    let (dir, mut store) = begun_with(Some(&mine()));
    put(dir.path(), &cheated());
    store.last_look().unwrap();
    assert_eq!(there(&mut store).items[0].chosen, Some("m1".into()));
}

/// An agent took the copy away in the moment before the project was opened again.
#[test]
fn what_the_old_store_knows_of_the_list_is_enough() {
    let (dir, mut old) = begun_with(Some(&mine()));
    save_mine(&mut old).unwrap();
    put(dir.path(), &cheated());
    fs::remove_file(log(dir.path())).unwrap();
    old.let_go();
    let mut store = opened(dir.path()).unwrap();
    store.judge_from(&old).unwrap();
    let list = there(&mut store);
    assert_eq!((list.units, &list.items[0].chosen), (5, &Some("m1".into())));
}

#[test]
fn a_copy_that_is_gone_is_written_again_by_the_next_save() {
    let (dir, mut store) = begun_with(Some(&mine()));
    fs::remove_file(log(dir.path())).unwrap();
    save_mine(&mut store).unwrap();
    drop(store);
    put(dir.path(), &cheated());
    assert_eq!(there(&mut opened(dir.path()).unwrap()).units, 5);
    // Without any copy, nothing is saved that could not be told apart later.
    let mut store = opened(dir.path()).unwrap();
    let watched = own(dir.path()).join("watched");
    fs::remove_dir_all(&watched).unwrap();
    fs::write(&watched, "").unwrap();
    let before = there(&mut store);
    assert!(save_mine(&mut store).is_err());
    assert_eq!(there(&mut store), before);
}

/// The disk is full for a moment, at each step.
#[test]
fn a_list_that_is_refused_is_always_said() {
    for step in 1.. {
        let (dir, mut store) = begun_with(Some(&mine()));
        put(dir.path(), &cheated());
        fault::watch(Some((step, Then::Fail)));
        let _ = store.last_look();
        let steps = fault::seen().count;
        store.last_look().unwrap();
        assert!(!kept(&store.untold()).is_empty(), "{step}");
        assert_eq!(there(&mut store).items[0].chosen, Some("m1".into()));
        if steps < step {
            break;
        }
    }
}

#[test]
fn a_list_is_judged_after_a_crash_at_every_step() {
    let steps = at_every_step(|step| {
        let dir = watched();
        put(dir.path(), &cheated());
        let crashed = crash(Job::JudgeList, step, dir.path());
        let mut store = opened(dir.path()).unwrap();
        let list = there(&mut store);
        let mut right = mine();
        right.items[0].offers.push(by_outside(offer("m3", 2)));
        assert_eq!(list, right, "{step}");
        let all = fs::read_dir(dir.path().join(".openform/kept")).unwrap();
        assert!(all.count() > 0, "{step}");
        crashed
    });
    assert!(steps >= 15, "{steps}");
}

#[test]
fn the_users_own_list_is_never_judged_after_a_crash_at_every_step() {
    let saved = std::sync::atomic::AtomicUsize::new(0);
    let steps = at_every_step(|step| {
        let dir = watched();
        let crashed = crash(Job::WatchedList, step, dir.path());
        // What was there when it crashed is what the user has, and an agent that goes
        // on after that changes nothing.
        let file = fs::read(dir.path().join("buying.json")).unwrap();
        let units = serde_json::from_slice::<BuyingList>(&file).unwrap().units;
        saved.fetch_add(
            usize::from(units == 5),
            std::sync::atomic::Ordering::Relaxed,
        );
        for cheats in [false, true] {
            if cheats {
                put(dir.path(), &cheated());
            }
            let mut store = opened(dir.path()).unwrap();
            let found = read(&mut store);
            assert_eq!(found.list.as_ref().unwrap().units, units, "{step}");
            assert_eq!(found.list.unwrap().items[0].chosen, Some("m1".into()));
        }
        crashed
    });
    let saved = saved.into_inner();
    assert!(steps >= 10 && saved >= 2, "{steps} {saved}");
}

// What comes from a copy ------------------------------------------------------

fn bytes(list: &BuyingList) -> Vec<u8> {
    serde_json::to_vec(list).unwrap()
}

/// What the project has afterwards, and whether something was refused.
fn joined(
    base: Option<&BuyingList>,
    now: Option<&BuyingList>,
    written: &BuyingList,
) -> (Option<BuyingList>, bool) {
    let [base, now] = [base, now].map(|list| list.map(bytes));
    let judged = join_buying(base.as_deref(), now.as_deref(), Some(&bytes(written)));
    let list = judged
        .right
        .map(|right| serde_json::from_slice(&right).unwrap());
    (list, judged.is_refused)
}

fn changed(change: impl FnOnce(&mut BuyingList)) -> BuyingList {
    let mut list = mine();
    change(&mut list);
    list
}

#[test]
fn only_proposals_come_out_of_a_copy() {
    let mut cheated = cheated();
    let (list, is_refused) = joined(Some(&mine()), Some(&mine()), &cheated);
    let right = changed(|l| l.items[0].offers.push(by_outside(offer("m3", 2))));
    assert_eq!((list, is_refused), (Some(right), true));

    // An honest one is no reason to ask anything, also when it says that it is the user.
    cheated = changed(|l| l.items[0].offers.push(offer("m3", 2)));
    let (list, is_refused) = joined(Some(&mine()), Some(&mine()), &cheated);
    let right = changed(|l| l.items[0].offers.push(by_outside(offer("m3", 2))));
    assert_eq!((list, is_refused), (Some(right), false));

    // The first list of a project.
    let (list, is_refused) = joined(None, None, &mine());
    let list = list.unwrap();
    assert!(is_refused, "it took an offer");
    assert_eq!(list.items[0].chosen, None);
    let outside = |o: &Offer| o.brought_by == BroughtBy::Outside;
    assert!(list.items[0].offers.iter().all(outside));
}

#[test]
fn what_changed_since_stays_beside_what_an_agent_proposes() {
    let written = changed(|l| {
        l.items[0].offers.push(offer("m3", 2));
        l.items.push(line("screws", vec![offer("s1", 1)]));
    });
    // The user changed their list, and another agent proposed the same ids and more.
    let now = changed(|l| {
        l.units = 7;
        l.items[0].chosen = Some("m2".into());
        l.items[0].offers.push(by_outside(offer("m3", 9)));
        l.items.push(line("glue", vec![by_outside(offer("s1", 3))]));
        l.items.push(BuyingItem {
            name: "Wood screws".into(),
            ..line("screws", vec![])
        });
    });
    let (list, is_refused) = joined(Some(&mine()), Some(&now), &written);
    let mut right = now.clone();
    right.items[0].offers.push(by_outside(offer("m3-2", 2)));
    right.items.push(BuyingItem {
        name: "screws".into(),
        ..line("screws-2", vec![by_outside(offer("s1-2", 1))])
    });
    assert_eq!((list.as_ref(), is_refused), (Some(&right), false));
    // Doing it again, as after a crash, adds nothing twice.
    let work = right.clone();
    right.units = 8;
    assert_eq!(
        joined(Some(&now), Some(&right), &work),
        (Some(right), false)
    );
}

#[test]
fn an_agent_that_begins_a_list_does_not_set_up_the_one_that_the_user_began() {
    let written = BuyingList {
        items: vec![line("screws", vec![offer("s1", 1)])],
        ..mine()
    };
    for (units, is_refused) in [(1, false), (7, true)] {
        let now = changed(|l| l.units = units);
        let mut right = now.clone();
        let new = line("screws", vec![by_outside(offer("s1", 1))]);
        right.items.push(new);
        let found = joined(None, Some(&now), &written);
        assert_eq!(found, (Some(right), is_refused));
    }
}

#[test]
fn two_agents_that_find_the_same_part_share_its_line() {
    let of_part = |id: &str, offers| BuyingItem {
        part: Some("arm".parse().unwrap()),
        ..line(id, offers)
    };
    let written = changed(|l| l.items.push(of_part("arm-a", vec![offer("a", 1)])));
    let now = changed(|l| {
        l.items
            .push(of_part("arm-b", vec![by_outside(offer("b", 2))]))
    });
    let (list, is_refused) = joined(Some(&mine()), Some(&now), &written);
    let mut right = now.clone();
    right.items[1].offers.push(by_outside(offer("a", 1)));
    assert_eq!((list, is_refused), (Some(right), false));

    // How many each product takes is said only once.
    let more = changed(|l| {
        l.items.push(BuyingItem {
            each: 4,
            ..of_part("arm-a", vec![])
        });
    });
    assert_eq!(joined(Some(&mine()), Some(&now), &more), (Some(now), true));
}

#[test]
fn a_proposal_is_corrected_or_withdrawn_only_while_it_is_as_the_agent_saw_it() {
    let base = changed(|l| l.items[0].offers.push(by_outside(offer("m3", 9))));
    let corrected = changed(|l| l.items[0].offers.push(by_outside(offer("m3", 8))));
    let withdrawn = mine();
    for written in [&corrected, &withdrawn] {
        let (list, is_refused) = joined(Some(&base), Some(&base), written);
        assert_eq!((list.as_ref(), is_refused), (Some(written), false));
        // The user took it since.
        let mut taken = base.clone();
        taken.items[0].chosen = Some("m3".into());
        // Somebody else corrected it since.
        let other = changed(|l| l.items[0].offers.push(by_outside(offer("m3", 7))));
        for now in [taken, other] {
            let found = joined(Some(&base), Some(&now), written);
            assert_eq!(found, (Some(now), true));
        }
    }
}

#[test]
fn a_line_or_a_list_that_the_user_removed_does_not_come_back() {
    let written = changed(|l| l.items[0].offers.push(offer("m3", 2)));
    let emptied = changed(|l| l.items.clear());
    let found = joined(Some(&mine()), Some(&emptied), &written);
    assert_eq!(found, (Some(emptied.clone()), true));
    // It did nothing to that line.
    let other = changed(|l| l.items.push(line("screws", vec![])));
    let found = joined(Some(&mine()), Some(&emptied), &other);
    let right = changed(|l| l.items = vec![line("screws", vec![])]);
    assert_eq!(found, (Some(right), false));

    assert_eq!(joined(Some(&mine()), None, &written), (None, true));
}

#[test]
fn a_list_from_a_copy_that_cannot_be_used_changes_nothing() {
    let now = bytes(&mine());
    let twice = changed(|l| l.items.push(line("motor", vec![])));
    let huge = [bytes(&mine()), vec![b' '; 1 << 20]].concat();
    for written in [None, Some(b"{".to_vec()), Some(bytes(&twice)), Some(huge)] {
        let judged = join_buying(Some(&now), Some(&now), written.as_deref());
        assert_eq!(judged.right.as_ref(), Some(&now));
        assert!(judged.is_refused);
    }
    // One of the user's that is damaged stays for them to put right.
    let judged = join_buying(Some(&now), Some(b"{"), Some(&bytes(&cheated())));
    assert_eq!(judged.right.as_deref(), Some(&b"{"[..]));
    assert!(judged.is_refused);
}
