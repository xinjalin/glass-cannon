//! One round trip for what the overlay's widgets ask in the same moment.
//!
//! Every widget asks for its own data, most of them ten times a second, and each question
//! used to be a command of its own: about a hundred a second with a full overlay. A
//! command costs some 2 ms to carry there and back whatever it answers, and commands are
//! answered one at a time, so they queued behind each other (the widgets tick together),
//! and on a machine that couldn't keep up the bars fell further and further behind.
//!
//! The overlay's page now gathers what its widgets ask in a tick and sends it as one
//! command ([`hud_batch`]); each question is answered by the command it names, as if it
//! had come alone. Only what the widgets poll can come this way ([`BATCHED`]): all of it
//! only reads. The page learns the list from [`hud_batchable`], so the two can't drift.

use std::sync::Arc;

use serde::{de::DeserializeOwned, Deserialize, Serialize};
use serde_json::Value;
use tauri::State;

use crate::AppState;

/// The commands a batch can carry: the ones the overlay's widgets poll.
pub const BATCHED: [&str; 18] = [
    "snapshot",
    "self_bars",
    "action_bar",
    "combat_text",
    "attack_direction",
    "stagger",
    "cooldowns",
    "party_cooldowns",
    "party_frames",
    "status_effects",
    "target",
    "farm_view",
    "pet_tracker",
    "timer_pins",
    "field_bosses",
    "contents",
    "death_popup",
    "character_notice",
];
/// More questions than a full overlay asks at once, with room to spare.
const MOST: usize = 64;

/// A question in a batch: the command's name and its arguments, as `invoke` takes them.
#[derive(Debug, Deserialize)]
pub struct Call {
    cmd: String,
    #[serde(default)]
    args: Value,
}

/// A question's answer: what the command returned, or why it couldn't be asked.
#[derive(Debug, Serialize, PartialEq)]
#[serde(rename_all = "lowercase")]
pub enum Answer {
    Ok(Value),
    Err(String),
}

/// An argument by name (one left out, or `null`, is none).
fn arg<T: DeserializeOwned>(args: &Value, name: &str) -> Result<T, String> {
    serde_json::from_value(args.get(name).cloned().unwrap_or(Value::Null)).map_err(|e| format!("{name}: {e}"))
}

fn value<T: Serialize>(v: T) -> Result<Value, String> {
    serde_json::to_value(v).map_err(|e| e.to_string())
}

fn answer(app: &State<'_, Arc<AppState>>, call: &Call) -> Result<Value, String> {
    let app = || app.clone();
    match call.cmd.as_str() {
        "snapshot" => value(crate::snapshot(app(), arg(&call.args, "expanded")?)),
        "self_bars" => value(crate::widgets::self_bars(app())),
        "action_bar" => value(crate::actionbar::action_bar(app(), arg(&call.args, "bar")?)),
        "combat_text" => value(crate::combattext::combat_text(app(), arg(&call.args, "area")?, arg(&call.args, "after")?)),
        "attack_direction" => value(crate::attackdirection::attack_direction(app())),
        "stagger" => value(crate::widgets::stagger(app())),
        "cooldowns" => value(crate::widgets::cooldowns(app())),
        "party_cooldowns" => value(crate::widgets::party_cooldowns(app())),
        "party_frames" => value(crate::widgets::party_frames(app())),
        "status_effects" => value(crate::statuseffects::status_effects(app())),
        "target" => value(crate::widgets::target(app())),
        "farm_view" => value(crate::farm::farm_view(app())),
        // (The widget's share of it: the pet map, which lists every pet, asks by itself.)
        "pet_tracker" => value(crate::widgets::pets_shown(&app())),
        "timer_pins" => value(crate::widgets::timer_pins(app())),
        "field_bosses" => value(crate::widgets::field_bosses(app())),
        "contents" => value(crate::widgets::contents(app())),
        "death_popup" => value(crate::deathpopup::death_popup(app(), arg(&call.args, "after")?)),
        "character_notice" => value(crate::characternotice::character_notice(app())),
        other => Err(format!("{other} can't be asked in a batch")),
    }
}

/// Which commands a batch can carry.
#[tauri::command]
pub fn hud_batchable() -> [&'static str; 18] {
    BATCHED
}

/// Answers each question in turn, in the order asked.
#[tauri::command]
pub fn hud_batch(app: State<'_, Arc<AppState>>, calls: Vec<Call>) -> Vec<Answer> {
    calls
        .iter()
        .take(MOST)
        .map(|call| match answer(&app, call) {
            Ok(v) => Answer::Ok(v),
            Err(e) => Answer::Err(e),
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn arguments_are_read_by_name() {
        assert_eq!(arg::<u8>(&json!({ "bar": 3 }), "bar"), Ok(3));
        // One left out, or null, or no arguments at all: none.
        assert_eq!(arg::<Option<Vec<u64>>>(&json!({ "expanded": [5, 7] }), "expanded"), Ok(Some(vec![5, 7])));
        assert_eq!(arg::<Option<Vec<u64>>>(&json!({}), "expanded"), Ok(None));
        assert_eq!(arg::<Option<Vec<u64>>>(&Value::Null, "expanded"), Ok(None));
        // One that must be there and isn't, or is something else: refused, by name.
        assert!(arg::<u8>(&Value::Null, "bar").is_err_and(|e| e.starts_with("bar:")));
        assert!(arg::<u8>(&json!({ "bar": "three" }), "bar").is_err());
    }

    #[test]
    fn a_question_and_its_answer_are_as_the_page_writes_and_reads_them() {
        let calls: Vec<Call> = serde_json::from_value(json!([{ "cmd": "action_bar", "args": { "bar": 2 } }, { "cmd": "self_bars", "args": null }, { "cmd": "stagger" }])).unwrap();
        assert_eq!((calls[0].cmd.as_str(), &calls[0].args, &calls[1].args, &calls[2].args), ("action_bar", &json!({ "bar": 2 }), &Value::Null, &Value::Null));
        assert_eq!(serde_json::to_value(Answer::Ok(json!({ "hp": 1 }))).unwrap(), json!({ "ok": { "hp": 1 } }));
        assert_eq!(serde_json::to_value(Answer::Ok(Value::Null)).unwrap(), json!({ "ok": null }));
        assert_eq!(serde_json::to_value(Answer::Err("no".into())).unwrap(), json!({ "err": "no" }));
    }

    #[test]
    fn only_commands_the_widgets_poll_can_be_batched() {
        // Nothing that changes anything: a batch is sent without anyone clicking.
        assert!(!BATCHED.contains(&"perf_note"), "it writes a file");
        for name in BATCHED {
            assert!(!name.starts_with("set_") && !name.starts_with("open_") && !name.contains("reset") && !name.contains("rename"), "{name}");
        }
        let mut names = BATCHED.to_vec();
        names.sort_unstable();
        names.dedup();
        assert_eq!(names.len(), BATCHED.len());
    }
}
