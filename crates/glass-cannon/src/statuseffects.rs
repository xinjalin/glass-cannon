//! The status effects widget (overlay → status effects): what's on you, or on your party, that
//! you'd want to know of: a stun, a root, a poison, with its time left. Off until it's turned
//! on, like any widget; whose effects, which of them, and how they look are set beside it
//! while arranging.
//!
//! The effects are the meter's ([`meter_core::buffs`]). Neither the game's messages nor its
//! data say which of them are harmful, or that one is a stun, so both are worked out here:
//! the kind from the effect's own icon and name ([`kind_of`], once as the game data loads),
//! and whether it's harmful from its kind, from what cleanses take off, from who put it on
//! ([`harmful`]), and from being a dungeon boss's ([`mechanic`]).

use std::cmp::Reverse;
use std::collections::BTreeSet;
use std::ops::RangeInclusive;
use std::sync::Arc;

use meter_core::buffs::EffectSpan;
use meter_core::meter::Meter;
use meter_core::uptime::effect_family;
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, State};

use crate::actionbar::{effect_slot, is_endless, longest};
use crate::gamedata::GameData;
use crate::{lock, AppState};

/// Whose effects: yours, your party's too, or only theirs.
pub const WHOSE: [&str; 3] = ["me", "both", "party"];
/// Which: the harmful ones, crowd control alone, or everything.
pub const SHOWS: [&str; 3] = ["harmful", "control", "all"];
/// How the rows look: crowd control large and the rest as chips, or all of them alike.
pub const ROWS: [&str; 4] = ["auto", "large", "chips", "icons"];
/// Their order: crowd control first, the soonest to end, or the newest.
pub const ORDERS: [&str; 3] = ["serious", "soonest", "newest"];
pub const GROWS: [&str; 2] = ["down", "up"];
/// In percent.
pub const SIZES: RangeInclusive<u16> = 70..=200;
pub const OPACITIES: RangeInclusive<u16> = 20..=100;
/// The most rows at once.
pub const MOST: RangeInclusive<u16> = 1..=12;
/// An effect said to last less than this many ms can be left out.
pub const SHORTEST: RangeInclusive<u16> = 0..=5000;

/// What an effect does to whoever it's on, the crowd control first ([`SERIOUS`] of them):
/// stunned, held in place, knocked about, kept from casting or seeing, out of control (fear,
/// sleep, petrified), hurt over time, slowed, weakened, kept from flying; "other" is what
/// there's no telling of, and every helpful one.
pub const KINDS: [&str; 10] = ["stun", "root", "knock", "silence", "fear", "dot", "slow", "weaken", "grounded", OTHER];
/// The kind of an effect there's no telling of.
pub const OTHER: &str = "other";
const SERIOUS: usize = 5;

/// Whether a kind is crowd control.
fn serious(kind: &str) -> bool {
    KINDS[..SERIOUS].contains(&kind)
}

/// The kinds by the game's icon for an effect (its file name, in small letters and without
/// its type). Three of the game's are left out, being on hundreds of effects that have
/// nothing in common: ICON_Abnormal_Polymorph, ICON_Abnormal_DotMp and ICON_Abnormal_DotHp.
const BY_ICON: [(&str, &[&str]); 9] = [
    ("stun", &["icon_abnormal_stun", "icon_cond_groggy"]),
    ("root", &["icon_abnormal_hold", "icon_abnormal_bind", "icon_common_abnormal_entangle"]),
    ("knock", &["icon_abnormal_knockdown", "icon_abnormal_move", "icon_abnormal_airborne"]),
    ("silence", &["icon_abnormal_silence", "icon_abnormal_blockade", "icon_abnormal_blind"]),
    (
        "fear",
        &["icon_abnormal_fear", "icon_abnormal_sleep", "icon_abnormal_charming", "icon_common_abnormal_stone", "icon_abnormal_frozen", "icon_abnormal_waterdrop"],
    ),
    ("dot", &["icon_common_abnormal_poison", "icon_common_abnormal_poison2", "icon_common_abnormal_burn", "icon_common_abnormal_bleed", "icon_abnormal_poison"]),
    ("slow", &["icon_common_abnormal_movespeeddown", "icon_abnormal_slow"]),
    ("weaken", &["icon_common_abnormal_defensedown", "icon_common_abnormal_attackdown", "icon_abnormal_hphealdown", "icon_abnormal_maxhpmpdown"]),
    ("grounded", &["icon_common_abnormal_flightdisabled", "icon_subzone_abnormal_flightdisabled"]),
];

/// The kinds by what the game calls an effect, for those whose icon doesn't say. The whole
/// name: "Guarding Seal" is a shield, "Blind Faith" a bonus, "Ensnaring Mark" a skill.
const BY_NAME: [(&str, &[&str]); 9] = [
    ("stun", &["stun", "stagger", "paralyze"]),
    ("root", &["root", "hold", "frozen (hold)"]),
    ("knock", &["knockdown", "knock back", "knockback", "push", "pull", "pulled", "pulled in", "airborne", "grab"]),
    ("silence", &["silence", "seal", "blind", "restrain"]),
    ("fear", &["fear", "sleep", "petrify", "nornir's petrification", "confusion", "polymorph", "curse: tree", "bubble prison"]),
    ("dot", &["poison", "burn", "bleed", "venom"]),
    ("slow", &["slow", "snare", "move speed reduction", "flight speed reduction"]),
    ("weaken", &["lethargy", "debilitate"]),
    ("grounded", &["still air", "flight disabled"]),
];

/// An effect's kind (one of [`KINDS`]), by its name and its icon's file as the game's data
/// has them; None: there's no telling. The icon says it best; a dungeon's boons ("Special:
/// Spreading Venom") have the icons of what they do to your enemies, and are none.
pub fn kind_of(name: &str, icon: Option<&str>) -> Option<&'static str> {
    if name.starts_with("Special: ") {
        return None;
    }
    let of = |table: &[(&'static str, &[&str])], word: &str| table.iter().find(|(_, words)| words.contains(&word)).map(|(kind, _)| *kind);
    let icon = icon.map(str::to_ascii_lowercase);
    icon.and_then(|i| of(&BY_ICON, i.strip_suffix(".png").unwrap_or(&i))).or_else(|| of(&BY_NAME, name.trim().to_lowercase().as_str()))
}

/// The game's icons for what helps whoever has it, in the same shape as [`BY_ICON`].
const BOON_ICONS: [&str; 15] = [
    "icon_common_abnormal_hpbarrier",
    "icon_common_abnormal_invincible",
    "icon_common_abnormal_attackup",
    "icon_common_abnormal_attackspeedup",
    "icon_common_abnormal_criticalup",
    "icon_common_abnormal_defenseup",
    "icon_common_abnormal_movespeedup",
    "icon_common_abnormal_cooltimedecrease",
    "icon_common_abnormal_hot",
    "icon_common_abnormal_hpdrain",
    "icon_common_abnormal_damagereflect",
    "icon_common_abnormal_bossenrage",
    "icon_abnormal_hphealup",
    "icon_active_skill_001",
    "icon_abnormal_atiel_01_v01",
];
/// And what the game calls such, for those with no icon.
const BOON_NAMES: [&str; 5] = ["protective shield", "attack increase", "damage absorption", "skill immunity", "wind veil"];

/// Whether an effect looks like one that helps, by its name and its icon's file. Not always
/// so (Crystal Prison has the shield's icon), so it's only asked where nothing else says
/// more ([`mechanic`]).
pub fn is_boon(name: &str, icon: Option<&str>) -> bool {
    let icon = icon.map(str::to_ascii_lowercase);
    icon.is_some_and(|i| BOON_ICONS.contains(&i.strip_suffix(".png").unwrap_or(&i))) || BOON_NAMES.contains(&name.trim().to_lowercase().as_str())
}

/// The effects of the dungeons' creatures (their skills' IDs and one more digit). Not those
/// from 19000000 on: flight, resting and a dungeon's own boons are among them.
const DUNGEON_EFFECTS: RangeInclusive<u32> = 16_000_000..=18_999_999;
/// Harmful ones outside it: Watching State (Vakron's Gaze: a root at three of them).
const MECHANICS: [u32; 1] = [19_007_002];

/// Whether an effect is a dungeon boss's doing whoever the game says put it on: a link or a
/// mark is often said to be from the player at its other end, or from whoever has it. What
/// looks like a help (a shield to stand in, an orb's bonus) isn't.
fn mechanic(data: &GameData, effect: u32) -> bool {
    MECHANICS.contains(&effect) || (DUNGEON_EFFECTS.contains(&effect) && !data.effect_is_boon(effect))
}

/// The effects players' own skills give (a skill's ID and one more digit).
const CLASS_EFFECTS: RangeInclusive<u32> = 110_000_000..=199_999_999;

/// Whether an effect is harmful, as far as can be told: it's of a kind that is, whoever put
/// it on; or a cleanse is known to take it off; or it comes from a creature that isn't a
/// player's (`hostile`), and isn't a class skill's, whose caster's name we just don't know.
/// An enemy player's that's none of these isn't told from a friend's, and is left out.
/// (A [`mechanic`] is harmful besides.)
fn harmful(kind: &str, cleansable: bool, hostile: bool, effect: u32) -> bool {
    kind != OTHER || cleansable || (hostile && !CLASS_EFFECTS.contains(&effect))
}

/// What tells one effect from another: two with the same are one row. A class skill's effect
/// is the same in every form of its skill ([`effect_family`]) as long as it's called the
/// same: one family can have a root and a pull in it. Any other is itself alone: the game's
/// general ones (100000301 Stun, 100000201 Root, 100000011 Slow) would all be one family by
/// that rule, and a slow would hide a stun. But a dungeon boss's one move can put on several
/// at once, all called the same (Nonsynonymous Unity's 18014602, 18014621 and 18014651):
/// those of a move and the few numbered with it are one.
fn same_as(data: &GameData, effect: u32) -> String {
    let own_name = || data.effect_own_name(effect).unwrap_or_default().chars().filter(char::is_ascii_alphanumeric).collect::<String>();
    if DUNGEON_EFFECTS.contains(&effect) {
        let name = own_name();
        return if name.is_empty() { effect.to_string() } else { format!("{}-{name}", effect / 100) };
    }
    if !CLASS_EFFECTS.contains(&effect) {
        return effect.to_string();
    }
    let name = own_name();
    format!("{}{}{name}", effect_family(effect), if name.is_empty() { "" } else { "-" })
}

/// How the widget looks, and what it shows.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(default)]
pub struct StatusSetup {
    /// One of [`WHOSE`].
    pub whose: String,
    /// One of [`SHOWS`].
    pub show: String,
    /// The [`KINDS`] left out.
    pub hidden_kinds: Vec<String>,
    /// One of [`ROWS`].
    pub rows: String,
    pub names: bool,
    pub time: bool,
    /// The time left as a bar.
    pub bar: bool,
    /// A party member's class and name on theirs.
    pub member: bool,
    /// One of [`ORDERS`].
    pub order: String,
    /// One of [`GROWS`].
    pub grows: String,
    /// See [`SIZES`] and [`OPACITIES`].
    pub size: u16,
    pub opacity: u16,
    /// See [`MOST`].
    pub most: u16,
    /// See [`SHORTEST`].
    pub min_ms: u16,
    /// Effects with no end on you (or an hour and more) show too. (Crowd control on you
    /// does whether or not: it's what you'd want to know of, and it does end.)
    pub endless: bool,
    /// What plays when a crowd control lands on you: "none", "chime", a built-in sound or
    /// one of your sound files.
    pub sound: String,
}

impl Default for StatusSetup {
    fn default() -> Self {
        Self {
            whose: WHOSE[0].into(),
            show: SHOWS[0].into(),
            hidden_kinds: Vec::new(),
            rows: ROWS[0].into(),
            names: true,
            time: true,
            bar: true,
            member: true,
            order: ORDERS[0].into(),
            grows: GROWS[0].into(),
            size: 100,
            opacity: 100,
            most: 6,
            min_ms: 500,
            endless: false,
            sound: crate::sounds::NONE.into(),
        }
    }
}

impl StatusSetup {
    /// Repairs values from a hand-edited settings file (or someone's setup).
    pub fn sanitized(mut self) -> Self {
        for (now, choices) in [(&mut self.whose, &WHOSE[..]), (&mut self.show, &SHOWS), (&mut self.rows, &ROWS), (&mut self.order, &ORDERS), (&mut self.grows, &GROWS)] {
            if !choices.contains(&now.as_str()) {
                *now = choices[0].into();
            }
        }
        for (now, range) in [(&mut self.size, SIZES), (&mut self.opacity, OPACITIES), (&mut self.most, MOST), (&mut self.min_ms, SHORTEST)] {
            *now = (*now).clamp(*range.start(), *range.end());
        }
        self.hidden_kinds = KINDS.iter().filter(|k| self.hidden_kinds.iter().any(|h| h == *k)).map(|k| k.to_string()).collect();
        if !crate::sounds::is_choice(&self.sound) {
            self.sound = crate::sounds::NONE.into();
        }
        self
    }
}

#[tauri::command]
pub fn status_effects_setup(app: State<'_, Arc<AppState>>) -> StatusSetup {
    lock(&app.settings).status_effects.clone()
}

fn save(handle: &AppHandle, app: &AppState, setup: StatusSetup) -> StatusSetup {
    let mut s = lock(&app.settings);
    s.status_effects = setup;
    s.save(&app.config_dir);
    let out = s.status_effects.clone();
    drop(s);
    let _ = handle.emit("status-effects-setup", &out);
    out
}

/// Changes the widget's settings (the whole of them); saved, and sent to it.
#[tauri::command]
pub fn set_status_effects(handle: AppHandle, app: State<'_, Arc<AppState>>, look: StatusSetup) -> StatusSetup {
    save(&handle, &app, look.sanitized())
}

/// Puts the widget's settings back as they were at first.
#[tauri::command]
pub fn reset_status_effects(handle: AppHandle, app: State<'_, Arc<AppState>>) -> StatusSetup {
    save(&handle, &app, StatusSetup::default())
}

/// The party member an effect is on.
#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct Who {
    pub name: String,
    pub class_code: Option<u32>,
}

/// An effect on someone, as the widget draws it.
#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct Row {
    /// The same for as long as it's on them, topped up or not.
    pub key: String,
    pub effect: u32,
    /// None: you.
    pub who: Option<Who>,
    pub name: Option<String>,
    pub icon_key: Option<u32>,
    /// One of [`KINDS`].
    pub kind: &'static str,
    /// Crowd control.
    pub serious: bool,
    pub harmful: bool,
    /// None: no end (or an hour or more).
    pub remaining_ms: Option<u32>,
    /// What `remaining_ms` is out of: from when it was last put on or topped up to its end
    /// (0 with no end).
    pub duration_ms: u32,
    /// How many of it are on them.
    pub stacks: u32,
}

#[derive(Debug, Default, Serialize, PartialEq)]
pub struct StatusView {
    /// What shows, in order.
    pub rows: Vec<Row>,
    /// The keys of the crowd control on you, among the rows or not (it may be only your
    /// party's that show): a new one here is what the widget's sound plays for.
    pub control: Vec<String>,
}

/// Someone's effects, copied out of the meter: each with whether it's from a creature that
/// isn't a player's.
struct Person {
    entity: u64,
    who: Option<Who>,
    effects: Vec<(EffectSpan, bool)>,
}

/// You (always, for the sound), and your party when theirs show.
fn people(m: &Meter, now: u64, whose: &str) -> Vec<Person> {
    let hostile = |s: &EffectSpan| s.source != 0 && !m.is_known_player(s.source) && m.registry().owner_of(s.source).is_none();
    let on = |spans: Vec<EffectSpan>| spans.into_iter().map(|s| (hostile(&s), s)).map(|(h, s)| (s, h)).collect();
    let me = m.self_entity();
    let mut out: Vec<Person> = me.map(|entity| Person { entity, who: None, effects: on(m.your_effects(now)) }).into_iter().collect();
    if whose != WHOSE[0] {
        for f in m.party_frames() {
            if let Some(entity) = f.entity.filter(|e| !f.view.is_self && Some(*e) != me) {
                out.push(Person { entity, who: Some(Who { name: f.view.member.name, class_code: f.view.class_code }), effects: on(m.effects_on(entity, now)) });
            }
        }
    }
    out
}

/// What shows of what's on them: a row for each effect ([`same_as`]: the longest of those
/// that are the same), as the setup has it.
fn view(data: &GameData, cleansed: &BTreeSet<u32>, people: &[Person], now: u64, setup: &StatusSetup) -> StatusView {
    let bad = |kind: &str, hostile: bool, effect: u32| harmful(kind, data.cleansable.contains(effect) || cleansed.contains(&effect), hostile, effect) || mechanic(data, effect);
    let mut control = Vec::new();
    // (With when each started.)
    let mut rows: Vec<(u64, Row)> = Vec::new();
    for p in people {
        let you = p.who.is_none();
        let shows = if you { setup.whose != "party" } else { setup.whose != WHOSE[0] };
        let mut effects: Vec<(String, Vec<&EffectSpan>)> = Vec::new();
        for (s, hostile) in &p.effects {
            // (A member's with no end isn't shown: once they're out of view, the game may
            // never say it's gone.)
            let kind = data.effect_kind(s.effect);
            let long_enough = if is_endless(s.duration_ms) { you && (setup.endless || serious(kind)) } else { s.duration_ms >= setup.min_ms.into() };
            if !long_enough || setup.hidden_kinds.iter().any(|k| k == kind) {
                continue;
            }
            let key = format!("{}-{}", p.entity, same_as(data, s.effect));
            if you && serious(kind) && !control.contains(&key) {
                control.push(key.clone());
            }
            let wanted = match setup.show.as_str() {
                "all" => true,
                "control" => serious(kind),
                _ => bad(kind, *hostile, s.effect),
            };
            if !shows || !wanted {
                continue;
            }
            match effects.iter_mut().find(|(k, _)| *k == key) {
                Some((_, on)) => on.push(s),
                None => effects.push((key, vec![s])),
            }
        }
        for (key, mut on) in effects {
            let Some(last) = longest(&on) else { continue };
            // (A move's several effects aren't so many of one: a class skill's forms are.)
            if !CLASS_EFFECTS.contains(&last.effect) {
                on.retain(|s| s.effect == last.effect);
            }
            let kind = data.effect_kind(last.effect);
            let slot = effect_slot(data, "effect", last.effect, &on, now, None, None);
            let name = data.effect_label(last.effect).or_else(|| data.boss_skill_name(last.skill?));
            // Only the ones that can be told apart: by a name, or by a picture that isn't just
            // a mob skill's (one file is on hundreds of those).
            if name.is_none() && slot.icon_key.is_none_or(|k| k < 10_000_000) {
                continue;
            }
            let hostile = p.effects.iter().any(|(s, hostile)| *hostile && s.instance == last.instance);
            rows.push((
                last.start_us,
                Row {
                    key,
                    effect: last.effect,
                    who: p.who.clone(),
                    name,
                    icon_key: slot.icon_key,
                    kind,
                    serious: serious(kind),
                    harmful: bad(kind, hostile, last.effect),
                    remaining_ms: (!slot.endless).then_some(slot.remaining_ms),
                    duration_ms: if slot.endless { 0 } else { slot.duration_ms },
                    stacks: slot.stacks,
                },
            ));
        }
    }
    let left = |r: &Row| r.remaining_ms.unwrap_or(u32::MAX);
    // (Alike in that: yours before the party's, and always the same way round.)
    rows.sort_by(|(_, a), (_, b)| (left(a), a.who.is_some(), &a.key).cmp(&(left(b), b.who.is_some(), &b.key)));
    match setup.order.as_str() {
        "soonest" => {}
        "newest" => rows.sort_by_key(|(start, _)| Reverse(*start)),
        _ => rows.sort_by_key(|(_, r)| (!r.serious, !r.harmful)),
    }
    rows.truncate(setup.most.into());
    control.sort_unstable();
    StatusView { rows: rows.into_iter().map(|(_, r)| r).collect(), control }
}

/// What's on you, or your party, now (the widget polls it).
#[tauri::command]
pub fn status_effects(app: State<'_, Arc<AppState>>) -> StatusView {
    let setup = lock(&app.settings).status_effects.clone();
    // Read with nothing else held: the first time, it's a file.
    let cleansed = crate::cleanse::learned(&app.config_dir);
    let now = app.engine.now();
    let people = people(&app.engine.meter(), now, &setup.whose);
    let data = lock(&app.data);
    view(&data, &cleansed, &people, now, &setup)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::store::Settings;

    const S: u64 = 1_000_000;
    const ME: u64 = 3199;
    const MEMBER: u64 = 15_772;
    const MOB: u64 = 70_001;

    // Effects of the shipped data.
    const STUN: u32 = 100_000_301;
    const POISON: u32 = 12_000_101;
    const SLOW: u32 = 100_000_011;
    /// Crystal Prison: a boss's own, with no kind.
    const PRISON: u32 = 18_017_800;
    /// Guardian's Blessing, cast by a Chanter in two forms.
    const BLESSING: [u32; 2] = [184_200_101, 184_200_201];

    fn shipped() -> GameData {
        GameData::load_for_tests("../../gamedata".into())
    }

    /// `effect` put on `target` by `source` at `at` s, to last `ms`.
    fn span(target: u64, instance: u64, effect: u32, source: u64, at: u64, ms: u32) -> (EffectSpan, bool) {
        (EffectSpan { target, instance, effect, skill: None, source, duration_ms: ms, start_us: at * S, end_us: None, renewed_us: at * S }, source == MOB)
    }

    fn you(effects: Vec<(EffectSpan, bool)>) -> Person {
        Person { entity: ME, who: None, effects }
    }

    fn member(effects: Vec<(EffectSpan, bool)>) -> Person {
        Person { entity: MEMBER, who: Some(Who { name: "Seliane".into(), class_code: Some(17) }), effects }
    }

    fn ids(v: &StatusView) -> Vec<u32> {
        v.rows.iter().map(|r| r.effect).collect()
    }

    #[test]
    fn it_starts_off_and_its_setup_stays_valid() {
        let s: Settings = serde_json::from_str("{}").unwrap();
        assert!(crate::widgets::WIDGETS.contains(&"status-effects"));
        assert!(!s.widgets.contains(&"status-effects".to_string()), "off until turned on");
        assert_eq!(s.status_effects, StatusSetup::default());
        assert_eq!(StatusSetup::default().sanitized(), StatusSetup::default());
        let words = |s: &StatusSetup| [&s.whose, &s.show, &s.rows, &s.order, &s.grows, &s.sound].map(|w| w.to_string());
        assert_eq!(words(&s.status_effects), ["me", "harmful", "auto", "serious", "down", "none"]);
        // Half a setup: the rest as at first.
        let half: StatusSetup = serde_json::from_str(r#"{ "whose": "party", "most": 3 }"#).unwrap();
        assert_eq!(half, StatusSetup { whose: "party".into(), most: 3, ..StatusSetup::default() });
        // What there isn't goes back to the first, numbers into their range.
        let junk: StatusSetup = serde_json::from_str(
            r#"{ "whose": "them", "show": "some", "rows": "huge", "order": "random", "grows": "left", "size": 900, "opacity": 0, "most": 0, "min_ms": 60000,
                 "hidden_kinds": ["slow", "hiccups", "stun", "slow"], "sound": "../evil.wav" }"#,
        )
        .unwrap();
        let fixed = junk.sanitized();
        assert_eq!(words(&fixed), words(&StatusSetup::default()));
        assert_eq!((fixed.size, fixed.opacity, fixed.most, fixed.min_ms), (200, 20, 1, 5000));
        assert_eq!(fixed.hidden_kinds, ["stun", "slow"]);
        for sound in ["chime", "builtin:sound-08", "Air Horn.wav"] {
            assert_eq!(StatusSetup { sound: sound.into(), ..StatusSetup::default() }.sanitized().sound, sound);
        }
    }

    #[test]
    fn kinds_go_by_the_icon_then_the_whole_name() {
        assert_eq!(kind_of("Humidity", Some("ICON_Abnormal_HOLD.png")), Some("root"));
        assert_eq!(kind_of("", Some("ICON_Common_Abnormal_bleed.png")), Some("dot"));
        // The icon says more than the name: a grab that holds you there.
        assert_eq!((kind_of("Grab", Some("ICON_Abnormal_HOLD.png")), kind_of("Grab", None)), (Some("root"), Some("knock")));
        // The three icons that are on everything say nothing; the name can.
        for icon in ["ICON_Abnormal_Polymorph.png", "ICON_Abnormal_DotMp.png", "ICON_Abnormal_DotHp.png"] {
            assert_eq!(kind_of("Spirit Armor", Some(icon)), None);
            assert_eq!(kind_of("Stun", Some(icon)), Some("stun"));
        }
        // Part of a name is no sign.
        for name in ["Guarding Seal", "Blind Faith", "Ensnaring Mark", "Stagger Paused", "Apply Poison", "Poison Aura", "Stigma: Root Lv. +9", ""] {
            assert_eq!(kind_of(name, None), None, "{name}");
        }
        assert_eq!(kind_of("Special: Spreading Venom", Some("ICON_Common_Abnormal_Poison.png")), None);
        // Every kind the tables give is one there is, and no word is in two.
        for table in [&BY_ICON, &BY_NAME] {
            assert!(table.iter().map(|(k, _)| *k).eq(KINDS.iter().copied().filter(|k| *k != OTHER)));
            let words: Vec<&str> = table.iter().flat_map(|(_, words)| words.iter().copied()).collect();
            assert_eq!(words.iter().collect::<BTreeSet<_>>().len(), words.len());
            assert!(words.iter().all(|w| *w == w.to_lowercase()));
        }
        assert!(KINDS.iter().filter(|k| serious(k)).eq(["stun", "root", "knock", "silence", "fear"].iter()));
    }

    #[test]
    fn the_shipped_effects_have_their_kinds() {
        let raw: serde_json::Value = serde_json::from_str(&std::fs::read_to_string("../../gamedata/effects.json").unwrap()).unwrap();
        let data = shipped();
        // (What each is called there, and its icon, so that a change of the data shows here.)
        let real: [(u32, &str, Option<&str>, &str); 30] = [
            (12_000_001, "Stun", Some("ICON_Abnormal_Stun.png"), "stun"),
            (100, "Stun", Some("ICON_Abnormal_DotMp.png"), "stun"),
            (STUN, "Stun", Some("ICON_Abnormal_Stun.png"), "stun"),
            (12_363_610, "Stun", None, "stun"),
            (10_000_002, "Stagger", Some("ICON_Cond_Groggy.png"), "stun"),
            (12_000_051, "Paralyze", Some("ICON_Abnormal_Stun.png"), "stun"),
            (100_000_201, "Root", Some("ICON_Abnormal_HOLD.png"), "root"),
            (16_043_701, "Keen Restraint", Some("ICON_Common_Abnormal_Entangle.png"), "root"),
            (16_081_451, "Rooted Desire", Some("ICON_Abnormal_Bind.png"), "root"),
            (180, "Frozen (Hold)", Some("ICON_Abnormal_DotHp.png"), "root"),
            (100_000_321, "Knockdown", Some("ICON_Abnormal_Knockdown.png"), "knock"),
            (100_000_411, "Knock Back", None, "knock"),
            (100_000_331, "Airborne", Some("ICON_Abnormal_Airborne.png"), "knock"),
            (12_000_221, "Silence", Some("ICON_Abnormal_Silence.png"), "silence"),
            (100_000_801, "Seal", Some("ICON_Abnormal_Blockade.png"), "silence"),
            (100_000_701, "Blind", Some("ICON_Abnormal_Blind.png"), "silence"),
            (12_000_461, "Fear", Some("ICON_Abnormal_Fear.png"), "fear"),
            (12_000_041, "Sleep", Some("ICON_Abnormal_Sleep.png"), "fear"),
            (12_464_602, "Petrify", Some("ICON_Common_Abnormal_Stone.png"), "fear"),
            (151_400_001, "Curse: Tree", Some("ICON_Abnormal_Polymorph.png"), "fear"),
            (POISON, "Poison", Some("ICON_Common_Abnormal_Poison.png"), "dot"),
            (12_000_121, "Burn", Some("ICON_Common_Abnormal_Burn.png"), "dot"),
            (18_045_104, "Deep Wound", Some("ICON_Common_Abnormal_bleed.png"), "dot"),
            (SLOW, "Slow", Some("ICON_Common_Abnormal_MoveSpeedDown.png"), "slow"),
            (19_000_031, "Slow", Some("ICON_Common_Abnormal_MoveSpeedUp.png"), "slow"),
            (18_041_251, "Armor Break", Some("ICON_Common_Abnormal_DefenseDown.png"), "weaken"),
            (12_000_011, "Flight Disabled", Some("ICON_Common_Abnormal_FlightDisabled.png"), "grounded"),
            (PRISON, "Crystal Prison", Some("ICON_Common_Abnormal_HpBarrier.png"), OTHER),
            (154_100_001, "Hibernation", Some("ICON_SO_SKILL_041.png"), OTHER),
            (5_003_130, "Special: Spreading Venom", Some("ICON_Common_Abnormal_Poison.png"), OTHER),
        ];
        for (id, name, icon, kind) in real {
            let of = |part: &str| raw[part][id.to_string()].as_str().map(String::from);
            assert_eq!((of("names").as_deref(), of("icons").as_deref()), (Some(name), icon), "{id}");
            assert_eq!(data.effect_kind(id), kind, "{id} {name}");
            // Its row says so too, not the name of a skill with the same number.
            assert_eq!(data.effect_label(id).as_deref(), Some(name), "{id}");
        }
        assert_eq!(data.effect_label(19_000_002).as_deref(), Some("Fall to Death"));
        // One the data doesn't have.
        assert_eq!(data.effect_kind(231), OTHER);
    }

    #[test]
    fn harmful_is_a_kind_a_cleanse_or_a_creatures() {
        // A kind that is, whoever it's from: an enemy player's, or a stun put on by the stunned.
        assert!(harmful("stun", false, false, STUN) && harmful("slow", false, false, 150_900_001));
        // One a cleanse takes off.
        assert!(harmful(OTHER, true, false, 999));
        // A creature's, unless it's a class skill's (a player whose name we don't know yet).
        assert!(harmful(OTHER, false, true, PRISON) && harmful(OTHER, false, true, 21_628_091));
        assert!(!harmful(OTHER, false, true, BLESSING[0]) && harmful("dot", false, true, 131_600_071));
        // Anything else: a player's, or nobody's.
        assert!(!harmful(OTHER, false, false, PRISON));
    }

    #[test]
    fn a_dungeon_bosss_effect_is_harmful_whoever_put_it_on() {
        let data = shipped();
        let none = BTreeSet::new();
        let first = StatusSetup::default();
        // Nonsynonymous Unity's link, from the player at its other end; Watching State, from
        // yourself: harmful, and named.
        let (link, linked, hurt, watched) = (18_014_602, 18_014_621, 18_014_651, 19_007_002);
        let v = view(&data, &none, &[you(vec![span(ME, 1, link, MEMBER, 1, 30_000), span(ME, 2, watched, ME, 1, 20_500)])], 2 * S, &first);
        assert_eq!(v.rows.iter().map(|r| (r.effect, r.name.as_deref(), r.harmful)).collect::<Vec<_>>(), [(watched, Some("Watching State"), true), (link, Some("Nonsynonymous Unity"), true)]);
        // The move's others with it: one row, the longest's, and not "three of it".
        let on = vec![span(ME, 1, link, MEMBER, 1, 30_000), span(ME, 2, linked, MEMBER, 1, 32_000), span(ME, 3, hurt, MOB, 2, 2_500)];
        let v = view(&data, &none, &[you(on)], 2 * S, &first);
        assert_eq!(v.rows.iter().map(|r| (r.key.as_str(), r.effect, r.stacks)).collect::<Vec<_>>(), [("3199-180146-NonsynonymousUnity", linked, 1)]);
        // What helps you there isn't, from yourself or another player: a shield, an orb's
        // bonus. Nor is flight's or a dungeon's own, past the bosses' numbers.
        for (id, name) in [(18_091_562, "Blue Protective Shield"), (16_000_301, "Protective Shield"), (18_017_106, "Power of Water"), (18_111_403, "Tithe of Gold"), (19_000_028, "Flight Power Regen"), (19_000_055, "Invincible")] {
            assert_eq!(data.effect_own_name(id).as_deref(), Some(name));
            for source in [ME, MEMBER] {
                assert!(view(&data, &none, &[you(vec![span(ME, 1, id, source, 1, 9_000)])], 2 * S, &first).rows.is_empty(), "{name}");
            }
        }
    }

    #[test]
    fn an_effect_only_known_as_an_attack_isnt_shown() {
        let data = shipped();
        let none = BTreeSet::new();
        // Of skills the data only calls "Attack", or doesn't have, with no picture.
        let unnamed = [16_044_812, 16_045_201, 18_014_001];
        let on = |effects: &[u32]| you(effects.iter().enumerate().map(|(i, e)| span(ME, i as u64, *e, MOB, 1, 8_000)).collect());
        assert!(view(&data, &none, &[on(&unnamed)], 2 * S, &StatusSetup::default()).rows.is_empty());
        // Nor when it says it came with such a skill.
        let mut with_skill = on(&unnamed);
        with_skill.effects.iter_mut().for_each(|(s, _)| s.skill = Some(1_801_400));
        assert_eq!(data.skill_meta(1_801_400).0.as_deref(), Some("Attack"));
        assert!(view(&data, &none, &[with_skill], 2 * S, &StatusSetup::default()).rows.is_empty());
        // A skill with a name of its own still gives it.
        let rain = view(&data, &none, &[on(&[18_011_102])], 2 * S, &StatusSetup::default());
        assert_eq!(rain.rows[0].name.as_deref(), Some("Rain of Hatred"));
    }

    #[test]
    fn a_source_is_hostile_when_it_is_neither_a_player_nor_their_summon() {
        // You, as your own stats name you; nothing is known of anyone else.
        fn varint(mut v: u64) -> Vec<u8> {
            let mut out = Vec::new();
            while v > 0x7f {
                out.push((v & 0x7f) as u8 | 0x80);
                v >>= 7;
            }
            out.push(v as u8);
            out
        }
        let mut m = Meter::default();
        assert!(people(&m, S, "both").is_empty(), "nobody known yet");
        let apply = |instance: u64, effect: u32, source: u64| {
            let mut p = varint(ME);
            p.extend([1, 0x13]);
            p.extend(varint(instance));
            p.extend(effect.to_le_bytes());
            p.extend(5_000u64.to_le_bytes());
            p.extend(1_800_000_005_000u64.to_le_bytes());
            p.extend(varint(source));
            p.push(1);
            p.extend(1_600_001u32.to_le_bytes());
            p.extend([0; 13]);
            p
        };
        let mut stats = varint(ME);
        stats.extend([0, 0]);
        m.feed(0, meter_core::entities::OPCODE_SELF_STATS, &stats);
        m.feed(S, meter_core::buffs::OPCODE_BUFF_APPLY, &apply(1, PRISON, MOB));
        m.feed(S, meter_core::buffs::OPCODE_BUFF_APPLY, &apply(2, POISON, ME));
        m.feed(S, meter_core::buffs::OPCODE_BUFF_APPLY, &apply(3, 231, 0));
        let of = |whose: &str| {
            let all = people(&m, 2 * S, whose);
            assert_eq!((all.len(), all[0].entity, all[0].who.is_none()), (1, ME, true), "{whose}");
            let mut on: Vec<(u32, bool)> = all[0].effects.iter().map(|(s, hostile)| (s.effect, *hostile)).collect();
            on.sort_unstable();
            on
        };
        // The creature's is; your own isn't, nor one from nobody. You're there whoever's show.
        assert_eq!(of("me"), [(231, false), (POISON, false), (PRISON, true)]);
        assert_eq!(of("party"), of("both"));
        // Run out by the capture's clock: gone.
        assert!(people(&m, 7 * S, "me")[0].effects.is_empty());
    }

    #[test]
    fn rows_are_one_an_effect_and_a_member_in_order_cut_to_the_most() {
        let data = shipped();
        let none = BTreeSet::new();
        let now = 10 * S;
        let on_you = || {
            you(vec![
                span(ME, 1, POISON, MOB, 9, 4_000),
                span(ME, 2, PRISON, MOB, 8, 6_000),
                span(ME, 3, STUN, MOB, 7, 8_000),
                // Two forms of one blessing, from two Chanters: helpful, one row.
                span(ME, 4, BLESSING[0], MEMBER, 5, 20_000),
                span(ME, 5, BLESSING[1], MEMBER, 6, 25_000),
                // Too short, and with no end.
                span(ME, 6, SLOW, MOB, 10, 400),
                span(ME, 7, 12_000_011, MOB, 1, 0),
            ])
        };
        let first = StatusSetup::default();
        let of = |setup: StatusSetup| view(&data, &none, &[on_you(), member(vec![span(MEMBER, 8, POISON, MOB, 9, 2_000)])], now, &setup);
        // At first: what's harmful on you, crowd control first and then the soonest to end.
        let v = of(first.clone());
        assert_eq!(ids(&v), [STUN, POISON, PRISON]);
        let stun = &v.rows[0];
        assert_eq!((stun.key.as_str(), stun.who.clone(), stun.name.as_deref(), stun.kind, stun.serious, stun.harmful), ("3199-100000301", None, Some("Stun"), "stun", true, true));
        assert_eq!((stun.remaining_ms, stun.duration_ms, stun.stacks), (Some(5_000), 8_000, 1));
        assert_eq!((v.rows[2].kind, v.rows[2].serious, v.rows[2].harmful), (OTHER, false, true));
        // The other orders.
        assert_eq!(ids(&of(StatusSetup { order: "soonest".into(), ..first.clone() })), [POISON, PRISON, STUN]);
        assert_eq!(ids(&of(StatusSetup { order: "newest".into(), ..first.clone() })), [POISON, PRISON, STUN]);
        // Crowd control alone; everything: the helpful last, the longer form of the two.
        assert_eq!(ids(&of(StatusSetup { show: "control".into(), ..first.clone() })), [STUN]);
        let all = of(StatusSetup { show: "all".into(), ..first.clone() });
        assert_eq!(ids(&all), [STUN, POISON, PRISON, BLESSING[1]]);
        assert_eq!((all.rows[3].stacks, all.rows[3].harmful, all.rows[3].remaining_ms), (2, false, Some(21_000)));
        // Short ones, and those with no end (no time, and last).
        assert_eq!(ids(&of(StatusSetup { min_ms: 0, ..first.clone() })), [STUN, SLOW, POISON, PRISON]);
        let endless = of(StatusSetup { endless: true, ..first.clone() });
        assert_eq!(ids(&endless), [STUN, POISON, PRISON, 12_000_011]);
        assert_eq!((endless.rows[3].remaining_ms, endless.rows[3].duration_ms), (None, 0));
        // A kind left out; the most.
        assert_eq!(ids(&of(StatusSetup { hidden_kinds: vec!["dot".into()], ..first.clone() })), [STUN, PRISON]);
        assert_eq!(ids(&of(StatusSetup { most: 2, ..first.clone() })), [STUN, POISON]);
        // Your party's too, or alone.
        let both = of(StatusSetup { whose: "both".into(), ..first.clone() });
        assert_eq!(ids(&both), [STUN, POISON, POISON, PRISON]);
        assert_eq!(both.rows[1].who, Some(Who { name: "Seliane".into(), class_code: Some(17) }));
        assert_eq!((both.rows[1].key.as_str(), both.rows[2].key.as_str()), ("15772-12000101", "3199-12000101"));
        let party = of(StatusSetup { whose: "party".into(), ..first.clone() });
        assert_eq!(ids(&party), [POISON]);
        // The crowd control on you is told whoever's show and however few, but not a kind left out.
        for v in [&of(StatusSetup { whose: "party".into(), ..first.clone() }), &party, &all] {
            assert_eq!(v.control, ["3199-100000301"]);
        }
        assert!(of(StatusSetup { hidden_kinds: vec!["stun".into()], ..first }).control.is_empty());
    }

    #[test]
    fn crowd_control_with_no_set_length_shows_with_the_endless_off() {
        let data = shipped();
        let none = BTreeSet::new();
        let of = |setup: &StatusSetup| view(&data, &none, &[you(vec![span(ME, 1, STUN, MOB, 1, 0), span(ME, 2, SLOW, MOB, 1, 0)]), member(vec![span(MEMBER, 3, STUN, MOB, 1, 0)])], 5 * S, setup);
        let first = StatusSetup::default();
        // A stun on you, with no time, and its sound; not the slow, nor a member's.
        let v = of(&StatusSetup { whose: "both".into(), ..first.clone() });
        assert_eq!(v.rows.iter().map(|r| (r.effect, r.who.is_some(), r.remaining_ms, r.duration_ms)).collect::<Vec<_>>(), [(STUN, false, None, 0)]);
        assert_eq!(v.control, ["3199-100000301"]);
        // With them on, the slow too; a kind left out stays out.
        assert_eq!(ids(&of(&StatusSetup { endless: true, ..first.clone() })), [STUN, SLOW]);
        assert!(of(&StatusSetup { hidden_kinds: vec!["stun".into()], ..first }).rows.is_empty());
    }

    #[test]
    fn a_topped_up_effect_keeps_its_row_and_fills_its_bar_again() {
        let data = shipped();
        let none = BTreeSet::new();
        let setup = StatusSetup::default();
        // On since 1 s for 4 s, topped up at 4 s to end at 8 s.
        let mut s = span(ME, 1, STUN, MOB, 1, 7_000);
        s.0.renewed_us = 4 * S;
        let v = view(&data, &none, &[you(vec![s])], 5 * S, &setup);
        assert_eq!((v.rows[0].remaining_ms, v.rows[0].duration_ms), (Some(3_000), 4_000));
        // Put on again as another of its form, it's still that row.
        let again = view(&data, &none, &[you(vec![span(ME, 9, STUN, MOB, 8, 3_000)])], 9 * S, &setup);
        assert_eq!((again.rows[0].key.as_str(), &again.control), (v.rows[0].key.as_str(), &v.control));
        // One the app has seen a cleanse take off is harmful, whoever put it on; one nothing
        // names, and with no picture, isn't shown.
        let odd = || vec![you(vec![span(ME, 2, BLESSING[0], MEMBER, 8, 9_000), span(ME, 3, 231, MOB, 8, 9_000)])];
        assert!(view(&data, &none, &odd(), 9 * S, &setup).rows.is_empty());
        assert_eq!(ids(&view(&data, &BTreeSet::from([BLESSING[0]]), &odd(), 9 * S, &setup)), [BLESSING[0]]);
        // A member's with no end stays out, even with those shown.
        let setup = StatusSetup { whose: "both".into(), endless: true, ..setup };
        assert!(view(&data, &none, &[member(vec![span(MEMBER, 4, STUN, MOB, 8, 0)])], 9 * S, &setup).rows.is_empty());
    }

    #[test]
    fn only_a_class_skills_forms_are_one_effect() {
        let data = shipped();
        let same = |a: u32, b: u32| same_as(&data, a) == same_as(&data, b);
        // Two forms of a blessing; and of a slow, each in the data by its own number.
        assert!(same(BLESSING[0], BLESSING[1]) && same(150_900_001, 150_900_201));
        // One family with a root and a pull in it: two.
        assert!(effect_family(152_800_031) == effect_family(152_800_331) && !same(152_800_031, 152_800_331));
        // The game's general ones are each their own, for all that they're one family by number.
        assert!(effect_family(STUN) == effect_family(SLOW) && !same(STUN, SLOW));
        let both = view(&data, &BTreeSet::new(), &[you(vec![span(ME, 1, SLOW, MOB, 1, 9_000), span(ME, 2, STUN, MOB, 1, 3_000)])], 2 * S, &StatusSetup::default());
        assert_eq!(ids(&both), [STUN, SLOW]);
    }

    #[test]
    fn it_reads_no_file_with_the_meter_held() {
        let src = include_str!("statuseffects.rs").replace("\r\n", "\n");
        let from = src.find("pub fn status_effects(").unwrap();
        let body = &src[from..from + src[from..].find("\n}\n").unwrap()];
        let at = |what: &str| body.find(what).unwrap_or_else(|| panic!("{what}"));
        assert!(at("lock(&app.settings)") < at("crate::cleanse::learned(") && at("crate::cleanse::learned(") < at("app.engine.meter()"));
        assert!(at("app.engine.meter()") < at("lock(&app.data)"));
    }
}
