//! `packet-lab update-data`: fills the overlay's `gamedata` folder from two open-source
//! (GPL-3.0) Aion 2 meters:
//!
//! - NOIA2 (https://github.com/ZDYoung0519/NOIA2): skill names and icons, class icons,
//!   boss lists, and fallback mob names
//! - RATmeter (https://github.com/Kuroukihime/AIon2-Dps-Meter): English mob names for the
//!   global client, with boss and training-dummy flags
//!
//! ```text
//! gamedata/
//!   skills.json        skill names (keyed by the skill IDs the game sends)
//!   1801.png …         skill icons (named after the first four digits of the ID)
//!   npcs.json          English mob/boss names, boss and dummy flags
//!   class_11.webp …    class icons, by class code
//! ```
//!
//! `scripts/package.ps1` runs it to put the data in the release zip; run it yourself to
//! refresh a local build. The folder is never committed, and the meter itself never goes
//! online.
//!
//! Releases use the upstream commits pinned in `scripts/gamedata-pins.json` (`--pins`),
//! so every build of a version ships the same data; `--bump` moves the pins to the
//! latest commits. Without `--pins` it takes the latest commits.

use std::collections::{BTreeMap, HashSet};
use std::fs;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Mutex;
use std::thread;
use std::time::Duration;

use anyhow::{bail, Context, Result};
use serde_json::{json, Value};

const REPO: &str = "ZDYoung0519/NOIA2";
const BRANCH: &str = "main";
const SKILL_NAMES_DIR: &str = "src/i18n/locales/aion2skills";
const SKILL_ICONS_DIR: &str = "public/aion2/skill";
const NPC_NAMES: &str = "npc_names.json";
const MOBS: &str = "src/games/aion2/data/mobs.json";
const BOSS_IDS: &str = "src-tauri/data/boss_ids.json";
const CLASS_ICONS_DIR: &str = "public/aion2/class";
const RAT_REPO: &str = "Kuroukihime/AIon2-Dps-Meter";
const RAT_BRANCH: &str = "master";
const RAT_MOBS: &str = "AionDpsMeter.Core/GameData/Assets/mobs.json";
/// English skill names from the global client: about 2,200 that NOIA2 doesn't have.
const RAT_SKILLS: &str = "AionDpsMeter.Core/GameData/Assets/skills.json";
/// Class code (first two digits of a class's skill IDs) → NOIA2's class icon name.
const CLASS_ICONS: [(u32, &str); 9] = [
    (11, "gladiator"),
    (12, "templar"),
    (13, "assassin"),
    (14, "ranger"),
    (15, "sorcerer"),
    (16, "elementalist"),
    (17, "cleric"),
    (18, "chanter"),
    (19, "fighter"),
];
const LANGUAGES: [&str; 4] = ["en", "ko", "zh-TW", "zh-CN"];
pub(crate) const USER_AGENT: &str = concat!("glass-cannon-update/", env!("CARGO_PKG_VERSION"));
const MAX_JSON: u64 = 8 << 20;
const MAX_ICON: u64 = 256 << 10;
/// Icons download this many at a time.
const ICON_WORKERS: usize = 8;

/// The upstream commits a release's data comes from (`scripts/gamedata-pins.json`).
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
pub struct Pins {
    /// Why this file exists, for whoever opens it.
    #[serde(default)]
    pub note: String,
    /// NOIA2 commit: skill names and icons, class icons, boss lists.
    pub noia2: String,
    /// RATmeter commit: English mob names.
    pub ratmeter: String,
}

impl Pins {
    fn read(path: &Path) -> Result<Self> {
        let bytes = fs::read(path).with_context(|| format!("can't read {}", path.display()))?;
        let pins: Pins = serde_json::from_slice(&bytes).with_context(|| format!("{} is not valid", path.display()))?;
        for sha in [&pins.noia2, &pins.ratmeter] {
            if sha.len() != 40 || !sha.bytes().all(|b| b.is_ascii_hexdigit()) {
                bail!("{}: {sha:?} isn't a full commit hash", path.display());
            }
        }
        Ok(pins)
    }

    fn write(&self, path: &Path) -> Result<()> {
        let mut json = serde_json::to_string_pretty(self)?;
        json.push('\n');
        fs::write(path, json).with_context(|| format!("writing {}", path.display()))
    }
}

const PINS_NOTE: &str = "Upstream commits the release's game data comes from. \
    Bump with: packet-lab update-data --pins scripts/gamedata-pins.json --bump";

/// A `gamedata` folder next to this program, where the overlay (built into the same
/// folder) looks first.
pub fn default_dir() -> Result<PathBuf> {
    let exe = std::env::current_exe().context("finding this program's folder")?;
    let dir = exe.parent().context("this program has no folder")?;
    Ok(dir.join("gamedata"))
}

struct Source {
    agent: ureq::Agent,
    sha: String,
    rat_sha: String,
}

impl Source {
    fn raw(&self, path: &str) -> String {
        format!("https://raw.githubusercontent.com/{REPO}/{}/{path}", self.sha)
    }

    fn rat_raw(&self, path: &str) -> String {
        format!("https://raw.githubusercontent.com/{RAT_REPO}/{}/{path}", self.rat_sha)
    }
}

fn latest_commit(agent: &ureq::Agent, repo: &str, branch: &str) -> Result<String> {
    let commit = get_json(agent, &format!("https://api.github.com/repos/{repo}/commits/{branch}"))?;
    Ok(commit["sha"].as_str().context("no commit SHA in GitHub's reply")?.to_string())
}

/// `pins`: take the upstream commits from this file (or, with `bump`, update the file to
/// the latest ones first). Without it, the latest commits.
pub fn run(dir: &Path, lang: &str, with_icons: bool, pins: Option<&Path>, bump: bool) -> Result<()> {
    if !LANGUAGES.contains(&lang) {
        bail!("language must be one of {}", LANGUAGES.join(", "));
    }
    let agent = ureq::AgentBuilder::new()
        .timeout(Duration::from_secs(30))
        .user_agent(USER_AGENT)
        .build();
    // One commit per project, so everything comes from a consistent snapshot.
    let (sha, rat_sha) = match pins {
        Some(path) if !bump => {
            let p = Pins::read(path)?;
            (p.noia2, p.ratmeter)
        }
        _ => {
            let latest = (latest_commit(&agent, REPO, BRANCH)?, latest_commit(&agent, RAT_REPO, RAT_BRANCH)?);
            if let Some(path) = pins {
                let new = Pins {
                    note: PINS_NOTE.to_string(),
                    noia2: latest.0.clone(),
                    ratmeter: latest.1.clone(),
                };
                let old = Pins::read(path).ok();
                if old.as_ref().is_some_and(|o| o.noia2 == new.noia2 && o.ratmeter == new.ratmeter) {
                    println!("progress: pins already at the latest commits");
                } else {
                    new.write(path)?;
                    println!("progress: updated {}", path.display());
                }
            }
            latest
        }
    };
    println!("progress: NOIA2 {}, RATmeter {}", &sha[..12], &rat_sha[..12]);
    let src = Source { agent, sha, rat_sha };

    fs::create_dir_all(dir).with_context(|| format!("creating {}", dir.display()))?;
    let files: HashSet<String> = if with_icons { repo_files(&src)? } else { HashSet::new() };

    // Names of our own sit beside the pins.
    let own = pins.and_then(Path::parent).map(|d| d.join(OWN_NAMES)).filter(|f| lang == "en" && f.is_file());
    let own = own.as_deref().map(OwnNames::read).transpose()?.unwrap_or_default();
    let skills = update_skills(&src, dir, lang, &files, &own)?;
    let npcs = update_npcs(&src, dir)?;
    let classes = if with_icons { update_class_icons(&src, dir, &files)? } else { 0 };

    println!("done: {skills} skill names, {npcs} mobs and bosses, {classes} class icons");
    println!("saved to {}", dir.display());
    Ok(())
}

fn repo_files(src: &Source) -> Result<HashSet<String>> {
    let tree = get_json(
        &src.agent,
        &format!("https://api.github.com/repos/{REPO}/git/trees/{}?recursive=1", src.sha),
    )?;
    Ok(tree["tree"]
        .as_array()
        .context("no file list in GitHub's reply")?
        .iter()
        .filter_map(|e| e["path"].as_str().map(str::to_string))
        .collect())
}

/// Skill names of our own (`scripts/skill-names.json`, beside the pins): what the upstream
/// lists lack, or have had wrong since a patch (Season 2 gave the Chanter's Sprint Mantra's
/// ID to a new skill). Applied last, to the English names.
const OWN_NAMES: &str = "skill-names.json";

#[derive(Debug, Default, serde::Deserialize)]
struct OwnNames {
    /// By family (a skill ID's first four digits): every listed ID of it takes the name.
    #[serde(default)]
    families: BTreeMap<u32, OwnName>,
    /// By skill ID.
    #[serde(default)]
    skills: BTreeMap<u32, OwnName>,
}

#[derive(Debug, serde::Deserialize)]
struct OwnName {
    name: String,
    /// An icon of its own, by its name on NCSOFT's asset server (`ICON_TE_SKILL_026`): for
    /// a buff the game shows with another picture than its skill's.
    #[serde(default)]
    icon: Option<String>,
}

impl OwnNames {
    fn read(path: &Path) -> Result<Self> {
        let bytes = fs::read(path).with_context(|| format!("can't read {}", path.display()))?;
        serde_json::from_slice(&bytes).with_context(|| format!("{} is not valid", path.display()))
    }

    /// Names the skills; returns how many names changed or were added.
    fn apply(&self, skills: &mut BTreeMap<u32, Value>) -> usize {
        let mut n = 0;
        let mut set = |entry: &mut Value, own: &OwnName| {
            let icon = own.icon.as_deref().filter(|i| crate::shop_icons::plain(i)).map(crate::shop_icons::file_for);
            if entry["name"].as_str() != Some(own.name.as_str()) || icon.as_deref().is_some_and(|i| entry["icon"].as_str() != Some(i)) {
                n += 1;
            }
            entry["name"] = json!(own.name);
            if let Some(icon) = icon {
                entry["icon"] = json!(icon);
            }
        };
        for (family, own) in &self.families {
            // The family's base is named even when the lists don't have it.
            skills.entry(family * 10_000).or_insert_with(|| json!({}));
            for (_, e) in skills.range_mut(family * 10_000..(family + 1) * 10_000) {
                set(e, own);
            }
        }
        for (id, own) in &self.skills {
            set(skills.entry(*id).or_insert_with(|| json!({})), own);
        }
        n
    }

    /// The icons of our own named here, by their names on NCSOFT's asset server.
    fn icons(&self) -> std::collections::BTreeSet<String> {
        self.families.values().chain(self.skills.values()).filter_map(|o| o.icon.clone()).filter(|i| crate::shop_icons::plain(i)).collect()
    }
}

fn update_skills(src: &Source, dir: &Path, lang: &str, files: &HashSet<String>, own: &OwnNames) -> Result<usize> {
    let names = match get_json(&src.agent, &src.raw(&format!("{SKILL_NAMES_DIR}/{lang}.json")))? {
        Value::Object(m) => m,
        _ => bail!("the {lang} skill table isn't a JSON object"),
    };
    let mut skills: BTreeMap<u32, Value> = BTreeMap::new();
    let mut wanted: HashSet<String> = HashSet::new();
    for (id, name) in &names {
        let (Ok(num), Some(name)) = (id.parse::<u32>(), name.as_str()) else {
            continue;
        };
        let icon = icon_files(id)
            .into_iter()
            .find(|f| files.contains(&format!("{SKILL_ICONS_DIR}/{f}")));
        let mut entry = json!({ "name": name });
        if let Some(f) = icon {
            wanted.insert(f.clone());
            entry["icon"] = json!(f);
        }
        skills.insert(num, entry);
    }
    // In English, RATmeter's names fill the gaps (spirit attacks, item effects, …), and
    // replace NOIA2's English names that aren't English: its table has the Brawler's
    // (Season 2, 2026-12) base skills in Chinese (19010000 连攻, RATmeter's Flurry).
    let mut extra = 0;
    if lang == "en" {
        let rat = get_json(&src.agent, &src.rat_raw(RAT_SKILLS))?;
        for (id, name) in rat.as_object().into_iter().flatten() {
            let (Ok(num), Some(name)) = (id.parse::<u32>(), name.as_str()) else {
                continue;
            };
            let untranslated = skills.get(&num).and_then(|e| e["name"].as_str()).is_some_and(is_cjk);
            if name.is_empty() || is_cjk(name) || (skills.contains_key(&num) && !untranslated) {
                continue;
            }
            if untranslated {
                skills.get_mut(&num).expect("listed")["name"] = json!(name);
                extra += 1;
                continue;
            }
            let mut entry = json!({ "name": name });
            if let Some(f) = icon_files(id)
                .into_iter()
                .find(|f| files.contains(&format!("{SKILL_ICONS_DIR}/{f}")))
            {
                wanted.insert(f.clone());
                entry["icon"] = json!(f);
            }
            skills.insert(num, entry);
            extra += 1;
        }
    }
    let ours = own.apply(&mut skills);
    // Their icons come from NCSOFT's own server, as the official skill icons do.
    let own_icons = own.icons();
    if !own_icons.is_empty() {
        crate::shop_icons::fetch_all_sized(&own_icons, dir, crate::skill_icons::SIZE)?;
    }
    let kept = keep_custom(&dir.join("skills.json"), "skills", &mut skills);
    // Icons the official ones stand in for aren't needed (see `replaced_icons`).
    let replaced = replaced_icons(&skills, &official_bases(dir));
    wanted.retain(|f| !replaced.contains(f));

    // Icons already in the folder are kept; the rest download a few at a time.
    let mut todo: Vec<String> = wanted.into_iter().filter(|f| !dir.join(f).is_file()).collect();
    todo.sort();
    let (fetched, failed) = fetch_icons(src, dir, &todo)?;
    let count = skills.len();
    let mut source = source_note(src, lang);
    if extra > 0 {
        source["extra_names"] = json!({
            "project": format!("https://github.com/{RAT_REPO}"),
            "commit": src.rat_sha,
            "license": "GPL-3.0",
        });
    }
    write_json(&dir.join("skills.json"), &json!({ "source": source, "skills": skills }))?;
    println!("progress: {count} skill names ({lang}, {extra} from RATmeter, {ours} of our own); {fetched} new icons, {failed} failed, {kept} of your own names kept");
    Ok(count)
}

/// Downloads skill icons with a few workers. Returns (fetched, failed); a file that
/// can't be written stops the run.
fn fetch_icons(src: &Source, dir: &Path, todo: &[String]) -> Result<(usize, usize)> {
    let next = AtomicUsize::new(0);
    let done = AtomicUsize::new(0);
    let fetched = AtomicUsize::new(0);
    let failed = AtomicUsize::new(0);
    let write_error: Mutex<Option<anyhow::Error>> = Mutex::new(None);
    thread::scope(|s| {
        for _ in 0..ICON_WORKERS.min(todo.len()) {
            s.spawn(|| {
                while let Some(f) = todo.get(next.fetch_add(1, Ordering::Relaxed)) {
                    let url = src.raw(&format!("{SKILL_ICONS_DIR}/{f}"));
                    match get_bytes(&src.agent, &url, MAX_ICON) {
                        Ok(b) if b.starts_with(b"\x89PNG") => match fs::write(dir.join(f), b) {
                            Ok(()) => {
                                fetched.fetch_add(1, Ordering::Relaxed);
                            }
                            Err(e) => {
                                let mut slot = write_error.lock().unwrap_or_else(|e| e.into_inner());
                                slot.get_or_insert(anyhow::Error::new(e).context(format!("writing {f}")));
                                break;
                            }
                        },
                        _ => {
                            failed.fetch_add(1, Ordering::Relaxed);
                        }
                    }
                    let n = done.fetch_add(1, Ordering::Relaxed) + 1;
                    if n.is_multiple_of(50) || n == todo.len() {
                        println!("progress: skill icons {n}/{}", todo.len());
                    }
                }
            });
        }
    });
    if let Some(e) = write_error.into_inner().unwrap_or_else(|e| e.into_inner()) {
        return Err(e);
    }
    Ok((fetched.into_inner(), failed.into_inner()))
}

fn update_npcs(src: &Source, dir: &Path) -> Result<usize> {
    println!("progress: mob and boss names");
    let rat = get_json(&src.agent, &src.rat_raw(RAT_MOBS))?;
    let names = get_json(&src.agent, &src.raw(NPC_NAMES))?;
    let mobs = get_json(&src.agent, &src.raw(MOBS))?;
    let boss_ids = get_json(&src.agent, &src.raw(BOSS_IDS))?;

    let mut npcs: BTreeMap<u32, Value> = BTreeMap::new();
    // RATmeter first: English names from the global client.
    for (id, v) in rat.as_object().into_iter().flatten() {
        let Ok(num) = id.parse::<u32>() else { continue };
        let mut entry = json!({ "name": v["name"].as_str().unwrap_or("") });
        if v["isBoss"].as_bool() == Some(true) {
            entry["boss"] = json!(true);
        }
        if v["isDummy"].as_bool() == Some(true) {
            entry["dummy"] = json!(true);
        }
        npcs.insert(num, entry);
    }
    // NOIA2's English names fill any gaps.
    for (id, v) in names.as_object().into_iter().flatten() {
        if let (Ok(num), Some(en)) = (id.parse::<u32>(), v["en"].as_str()) {
            let entry = npcs.entry(num).or_insert_with(|| json!({ "name": "" }));
            if entry["name"].as_str().is_none_or(str::is_empty) {
                entry["name"] = json!(en);
            }
        }
    }
    let mut bosses: HashSet<u32> = boss_ids["boss_ids"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|v| v.as_u64().map(|n| n as u32))
        .collect();
    for m in mobs.as_array().into_iter().flatten() {
        if m["boss"].as_bool() == Some(true) {
            if let Some(code) = m["code"].as_u64() {
                bosses.insert(code as u32);
            }
        }
    }
    for id in &bosses {
        npcs.entry(*id).or_insert_with(|| json!({ "name": "" }))["boss"] = json!(true);
    }
    let kept = keep_custom(&dir.join("npcs.json"), "npcs", &mut npcs);
    let named = npcs.values().filter(|v| v["name"].as_str().is_some_and(|s| !s.is_empty())).count();
    let count = npcs.len();
    let mut source = source_note(src, "en");
    source["mob_names"] = json!({
        "project": format!("https://github.com/{RAT_REPO}"),
        "commit": src.rat_sha,
        "license": "GPL-3.0",
    });
    write_json(&dir.join("npcs.json"), &json!({ "source": source, "npcs": npcs }))?;
    println!("progress: {named} English mob names, {} bosses, {kept} of your own names kept", bosses.len());
    Ok(count)
}

fn update_class_icons(src: &Source, dir: &Path, files: &HashSet<String>) -> Result<usize> {
    let mut n = 0;
    for (code, name) in CLASS_ICONS {
        let remote = format!("{CLASS_ICONS_DIR}/{name}.webp");
        if ["webp", "png"].iter().any(|ext| dir.join(format!("class_{code}.{ext}")).is_file()) {
            n += 1;
            continue;
        }
        if !files.contains(&remote) {
            continue;
        }
        if let Ok(b) = get_bytes(&src.agent, &src.raw(&remote), MAX_ICON) {
            // Saved under its real format: one of NOIA2's ".webp" icons is a PNG.
            let ext = if b.starts_with(b"RIFF") {
                "webp"
            } else if b.starts_with(&[0x89, b'P', b'N', b'G']) {
                "png"
            } else {
                continue;
            };
            fs::write(dir.join(format!("class_{code}.{ext}")), b)?;
            n += 1;
        }
    }
    println!("progress: {n} class icons");
    Ok(n)
}

/// Copies entries you named yourself (`"custom": true`) from the existing file.
fn keep_custom(file: &Path, key: &str, into: &mut BTreeMap<u32, Value>) -> usize {
    let Some(old) = fs::read(file).ok().and_then(|b| serde_json::from_slice::<Value>(&b).ok()) else {
        return 0;
    };
    let mut kept = 0;
    for (id, e) in old[key].as_object().into_iter().flatten() {
        if e["custom"].as_bool() == Some(true) {
            if let Ok(num) = id.parse::<u32>() {
                let entry = into.entry(num).or_insert_with(|| json!({}));
                entry["name"] = e["name"].clone();
                entry["custom"] = json!(true);
                kept += 1;
            }
        }
    }
    kept
}

fn source_note(src: &Source, lang: &str) -> Value {
    json!({
        "project": format!("https://github.com/{REPO}"),
        "commit": src.sha,
        "license": "GPL-3.0",
        "language": lang,
        "note": "Imported with packet-lab update-data. Data from the NOIA2 project; game names and art belong to NCSoft.",
    })
}

fn write_json(path: &Path, v: &Value) -> Result<()> {
    let tmp = path.with_extension("json.tmp");
    fs::write(&tmp, serde_json::to_vec_pretty(v)?)?;
    fs::rename(&tmp, path)?;
    Ok(())
}

/// The class skills with an official icon (`skill-icons.json`, from `packet-lab
/// skill-icons`), by base ID; none without the file.
fn official_bases(dir: &Path) -> HashSet<u32> {
    let Ok(text) = std::fs::read_to_string(dir.join("skill-icons.json")) else { return HashSet::new() };
    let doc: Value = serde_json::from_str(&text).unwrap_or(Value::Null);
    doc["icons"].as_object().into_iter().flatten().filter_map(|(id, _)| id.parse().ok()).collect()
}

/// NOIA2's icons the official ones stand in for: every skill that points at the file is a
/// class skill whose base has an official icon (the app shows that one), and no mob's
/// skill could fall back to it (mob skills without an icon take the one named after their
/// ID's first four digits, which can be a class skill's: Ludra's 1801xxx and Onslaught's
/// 1801.png).
fn replaced_icons(skills: &BTreeMap<u32, Value>, official: &HashSet<u32>) -> HashSet<String> {
    let mut covered: HashSet<String> = HashSet::new();
    let mut needed: HashSet<String> = HashSet::new();
    for (id, entry) in skills {
        if (1000..10_000_000).contains(id) {
            needed.insert(format!("{}.png", id / 1000));
        }
        let Some(file) = entry["icon"].as_str() else { continue };
        if *id >= 10_000_000 && official.contains(&(id - id % 10_000)) {
            covered.insert(file.to_string());
        } else {
            needed.insert(file.to_string());
        }
    }
    covered.retain(|f| !needed.contains(f));
    covered
}

/// The icon files NOIA2 may have for a skill, best first: one for the exact ID; for a
/// Theostone (listed by its 8-digit effect ID, 30010151), the 7-digit skill ID the game
/// sends (3001015); then its usual naming: 6-digit IDs as they are, otherwise the first
/// four digits (shared by a whole skill family).
fn icon_files(id: &str) -> Vec<String> {
    let mut names = vec![id.to_string()];
    if id.len() == 8 && id.starts_with("30") {
        names.push(id[..7].to_string());
    }
    match id.len() {
        6 => {}
        n if n >= 4 => names.push(id[..4].to_string()),
        _ => return Vec::new(),
    }
    names.into_iter().map(|n| format!("{n}.png")).collect()
}

pub(crate) fn get_bytes(agent: &ureq::Agent, url: &str, limit: u64) -> Result<Vec<u8>> {
    let mut req = agent.get(url).set("Accept", "application/vnd.github+json");
    // GitHub's API limits anonymous calls per IP, which shared CI machines run into;
    // use the workflow's token there.
    if url.starts_with("https://api.github.com/") {
        if let Ok(token) = std::env::var("GITHUB_TOKEN") {
            req = req.set("Authorization", &format!("Bearer {token}"));
        }
    }
    let resp = req.call().with_context(|| format!("downloading {url}"))?;
    let mut bytes = Vec::new();
    resp.into_reader().take(limit + 1).read_to_end(&mut bytes)?;
    if bytes.len() as u64 > limit {
        bail!("{url} is larger than expected");
    }
    Ok(bytes)
}

fn get_json(agent: &ureq::Agent, url: &str) -> Result<Value> {
    let bytes = get_bytes(agent, url, MAX_JSON)?;
    // Some files (RATmeter's) start with a UTF-8 byte order mark.
    let bytes = bytes.strip_prefix(b"\xEF\xBB\xBF").unwrap_or(&bytes);
    serde_json::from_slice(bytes).with_context(|| format!("{url} isn't valid JSON"))
}

/// A name in Chinese, Japanese or Korean script: not an English one.
fn is_cjk(name: &str) -> bool {
    name.chars().any(|c| matches!(c, '\u{3040}'..='\u{30ff}' | '\u{3400}'..='\u{9fff}' | '\u{ac00}'..='\u{d7af}' | '\u{f900}'..='\u{faff}'))
}

#[cfg(test)]
mod tests {
    #[test]
    fn our_own_names_go_over_the_lists() {
        let own: OwnNames = serde_json::from_str(
            r#"{ "note": "x", "families": { "1816": { "name": "Tempest's Call", "why": "y" } }, "skills": { "19000002": { "name": "Basic Attack" } } }"#,
        )
        .unwrap();
        let mut skills: BTreeMap<u32, Value> = BTreeMap::new();
        skills.insert(18_150_000, json!({ "name": "Other" }));
        skills.insert(18_160_010, json!({ "name": "Sprint Mantra", "icon": "1816.png" }));
        skills.insert(18_170_000, json!({ "name": "Next" }));
        assert_eq!(own.apply(&mut skills), 3);
        assert_eq!(skills[&18_160_000]["name"], "Tempest's Call");
        assert_eq!(skills[&18_160_010], json!({ "name": "Tempest's Call", "icon": "1816.png" }));
        assert_eq!(skills[&19_000_002]["name"], "Basic Attack");
        assert_eq!((skills[&18_150_000]["name"].as_str(), skills[&18_170_000]["name"].as_str()), (Some("Other"), Some("Next")));
        // Again changes nothing.
        assert_eq!(own.apply(&mut skills), 0);
        // A buff with a picture of its own, by its name on NCSOFT's server; an odd name is
        // passed over.
        let own: OwnNames = serde_json::from_str(
            r#"{ "skills": { "190900001": { "name": "Martial Spirit", "icon": "ICON_TE_SKILL_026" }, "5": { "name": "Odd", "icon": "../x" } } }"#,
        )
        .unwrap();
        assert_eq!(own.apply(&mut skills), 2);
        assert_eq!(skills[&190_900_001], json!({ "name": "Martial Spirit", "icon": "ICON_TE_SKILL_026.png" }));
        assert_eq!(skills[&5], json!({ "name": "Odd" }));
        assert_eq!(own.icons().into_iter().collect::<Vec<_>>(), ["ICON_TE_SKILL_026"]);
        assert_eq!(own.apply(&mut skills), 0);
    }

    #[test]
    fn untranslated_names_are_told_apart() {
        assert!(is_cjk("连攻") && is_cjk("疾风击[暴走]") && is_cjk("권성"));
        assert!(!is_cjk("Flurry") && !is_cjk("Whirlwind [Rampage]") && !is_cjk("Kaisinel’s Blessing"));
    }

    use super::*;

    #[test]
    fn pins_must_be_full_commit_hashes() {
        let dir = std::env::temp_dir().join(format!("pins-test-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let file = dir.join("pins.json");
        let pins = Pins {
            note: PINS_NOTE.into(),
            noia2: "00fa90340cd6e33710b7d9bca7f884a15278204a".into(),
            ratmeter: "57974f81fd64dfca7e0f9d664765607ca20749c9".into(),
        };
        pins.write(&file).unwrap();
        assert_eq!(Pins::read(&file).unwrap(), pins);
        fs::write(&file, r#"{ "noia2": "main", "ratmeter": "57974f81fd64dfca7e0f9d664765607ca20749c9" }"#).unwrap();
        assert!(Pins::read(&file).is_err());
        fs::remove_dir_all(dir).ok();
    }

    #[test]
    fn official_icons_stand_in_for_noia2s() {
        let skills: BTreeMap<u32, Value> = [
            (18_010_000, json!({ "icon": "1801.png" })),
            (18_010_340, json!({ "icon": "1801.png" })),
            (18_020_000, json!({ "icon": "1802.png" })),
            (18_030_000, json!({ "icon": "1803.png" })),
            // A mob's skill with the class skill's file, and one whose fallback it would be.
            (1_802_500, json!({ "icon": "1802.png" })),
            (1_803_990, json!({ "name": "Attack" })),
            // A class skill without an official icon keeps its file.
            (18_040_000, json!({ "icon": "1804.png" })),
        ]
        .into_iter()
        .collect();
        let official: HashSet<u32> = [18_010_000, 18_020_000, 18_030_000].into_iter().collect();
        let mut got: Vec<String> = replaced_icons(&skills, &official).into_iter().collect();
        got.sort();
        assert_eq!(got, ["1801.png"]);
        assert!(replaced_icons(&skills, &HashSet::new()).is_empty());
    }

    #[test]
    fn icon_names_follow_noia2_convention() {
        assert_eq!(icon_files("18010340"), ["18010340.png", "1801.png"]);
        assert_eq!(icon_files("100010"), ["100010.png"]);
        assert!(icon_files("17").is_empty());
        // Theostones: their own icon (named by the 7-digit skill ID) before the shared one.
        assert_eq!(icon_files("30010151"), ["30010151.png", "3001015.png", "3001.png"]);
    }

    #[test]
    fn custom_names_survive() {
        let dir = std::env::temp_dir().join(format!("gamedata-test-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let f = dir.join("npcs.json");
        fs::write(&f, r#"{ "npcs": { "2400009": { "name": "Mine", "custom": true }, "5": { "name": "x" } } }"#).unwrap();
        let mut into = BTreeMap::new();
        into.insert(2_400_009, json!({ "name": "Imported" }));
        assert_eq!(keep_custom(&f, "npcs", &mut into), 1);
        assert_eq!(into[&2_400_009]["name"], "Mine");
        assert!(!into.contains_key(&5));
        fs::remove_dir_all(dir).ok();
    }
}
