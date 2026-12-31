//! Start with Windows (settings → general): the app's entry in Windows' own list of what
//! starts as you sign in.
//!
//! The switch is Windows', not ours: it's read there each time the settings page asks how
//! things stand ([`status`]) and kept nowhere here, so turning the app off in Windows' own
//! settings shows at once. It's one value of the player's own part of the registry
//! ([`RUN`], under [`NAME`]), so it takes no administrator rights:
//!
//! ```text
//! "D:\Games\glass-cannon\glass-cannon.exe" --startup
//! ```
//!
//! Written only at a click ([`set_start_with_windows`]), and taken out by the switch, by
//! Remove, and by a reset of every setting (which lets another copy's entry be). Never at a
//! start or after an update, not even to put a path right: an entry for another copy, or for a
//! folder that's gone, is shown for what it is, and changed when the player says so. Nothing
//! else is ever written: whether Windows was told to leave the entry out ([`APPROVED`]) is only
//! read.
//!
//! The registry's own functions, declared here as the app's other calls into Windows are. No
//! program is started for any of it. What reads and writes takes the keys' places as an
//! argument ([`Places`]): the tests have a key of their own, and never go near the real one.

use std::ffi::c_void;

use serde::Serialize;

/// Where Windows looks for what to start as you sign in.
const RUN: &str = r"Software\Microsoft\Windows\CurrentVersion\Run";
/// Where it keeps which of those it was told to leave out (its settings' switches, and the
/// task manager's).
const APPROVED: &str = r"Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run";
/// The app's entry in both.
const NAME: &str = "Glass Cannon";
/// What the app is started with then: its launcher comes up minimised (see `shell::Comes`).
pub const FLAG: &str = "--startup";
/// Windows takes no longer line than this there.
const LONGEST: usize = 260;

const HKEY_CURRENT_USER: isize = 0x8000_0001_u32 as i32 as isize;
const REG_SZ: u32 = 1;
const REG_BINARY: u32 = 3;
/// Text only (with what's between % signs in it filled in, as Windows does before it starts
/// it), or whatever there is.
const RRF_RT_REG_SZ: u32 = 0x2;
const RRF_RT_ANY: u32 = 0xffff;
const ERROR_FILE_NOT_FOUND: u32 = 2;
const ERROR_PATH_NOT_FOUND: u32 = 3;
const ERROR_MORE_DATA: u32 = 234;

#[link(name = "advapi32")]
extern "system" {
    fn RegGetValueW(key: isize, sub: *const u16, name: *const u16, flags: u32, kind: *mut u32, data: *mut c_void, size: *mut u32) -> u32;
    fn RegSetKeyValueW(key: isize, sub: *const u16, name: *const u16, kind: u32, data: *const c_void, size: u32) -> u32;
    fn RegDeleteKeyValueW(key: isize, sub: *const u16, name: *const u16) -> u32;
}

#[link(name = "shell32")]
extern "system" {
    fn ShellExecuteW(window: isize, verb: *const u16, file: *const u16, args: *const u16, dir: *const u16, show: i32) -> isize;
}

#[link(name = "ole32")]
extern "system" {
    fn CoInitializeEx(reserved: *const c_void, how: u32) -> i32;
    fn CoUninitialize();
}

/// The keys the entry and Windows' word on it are in.
struct Places<'a> {
    run: &'a str,
    approved: &'a str,
}

/// Windows' own.
const WINDOWS: Places<'static> = Places { run: RUN, approved: APPROVED };

/// How the switch stands, for its row in the settings.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Status {
    /// "on" or "off"; "disabled" (the entry is this copy's, and Windows was told to leave it
    /// out); "elsewhere" (the entry is for another copy, or an exe that's gone); "too_long"
    /// (there's none, and this copy's would be longer than Windows takes); "unreadable".
    state: &'static str,
    /// The exe that's about: the other copy's, or this one's when its path is too long.
    path: Option<String>,
}

impl Status {
    fn of(state: &'static str) -> Self {
        Self { state, path: None }
    }
}

// ------------------------------------------------------------ what it says

/// The entry for this exe. Its path is always in quotes: without them Windows would try what
/// comes before the first space in it.
fn line_for(exe: &str) -> Result<String, String> {
    let line = format!("\"{exe}\" {FLAG}");
    if line.encode_utf16().count() > LONGEST {
        return Err(format!("Windows takes no startup entry over {LONGEST} characters, and this copy's path is too long for one: move Glass Cannon to a folder with a shorter path"));
    }
    Ok(line)
}

/// The exe an entry starts: what's in its quotes; without any, as far as the first ".exe" that
/// ends a word (so Windows reads it too), else its first word.
fn exe_in(line: &str) -> &str {
    let line = line.trim();
    if let Some(quoted) = line.strip_prefix('"') {
        return quoted.split('"').next().unwrap_or_default();
    }
    let lower = line.to_ascii_lowercase();
    let ends = lower.match_indices(".exe").map(|(at, dot)| at + dot.len());
    let end = ends.into_iter().find(|&end| line[end..].chars().next().is_none_or(char::is_whitespace));
    end.map_or_else(|| line.split_whitespace().next().unwrap_or_default(), |end| &line[..end])
}

/// A path without the prefix that only says it's to be taken as it is written.
fn plain(path: &str) -> String {
    match path.strip_prefix(r"\\?\") {
        Some(rest) if rest.as_bytes().get(1) == Some(&b':') => rest.into(),
        Some(rest) if rest.starts_with(r"UNC\") => format!(r"\{}", &rest[3..]),
        _ => path.into(),
    }
}

/// The same file by its path, whichever case and slashes it's written with. (By the text
/// alone: the disk isn't asked. The other copy may be on one that's asleep, or on another
/// computer that's off, and the settings page asks every two seconds.)
fn same_exe(a: &str, b: &str) -> bool {
    let told = |p: &str| plain(&p.trim().replace('/', r"\")).to_lowercase();
    told(a) == told(b)
}

/// Windows was told to leave the entry out. Its record of that is twelve bytes, and the first
/// is odd. That's written down nowhere, so anything else is taken for nothing said.
fn left_out(record: Option<&(u32, Vec<u8>)>) -> bool {
    record.is_some_and(|(kind, bytes)| *kind == REG_BINARY && bytes.len() == 12 && bytes[0] & 1 == 1)
}

/// How the switch stands for this exe, by the entry there is (Err: it couldn't be read) and
/// whether Windows leaves it out.
fn standing(entry: Result<Option<&str>, u32>, left_out: bool, exe: &str) -> Status {
    match entry {
        Err(_) => Status::of("unreadable"),
        Ok(None) if line_for(exe).is_err() => Status { state: "too_long", path: Some(exe.into()) },
        Ok(None) => Status::of("off"),
        // (Before what Windows was told: turned on again there, it would be the other copy.)
        Ok(Some(line)) if !same_exe(exe_in(line), exe) => Status { state: "elsewhere", path: Some(exe_in(line).into()) },
        Ok(Some(_)) if left_out => Status::of("disabled"),
        Ok(Some(_)) => Status::of("on"),
    }
}

// ------------------------------------------------------------ the registry

fn wide(s: &str) -> Vec<u16> {
    s.encode_utf16().chain([0]).collect()
}

/// A value of the player's own part of the registry: its kind and its bytes, None if there's
/// none.
fn read(key: &str, name: &str, flags: u32) -> Result<Option<(u32, Vec<u8>)>, u32> {
    let (key, name) = (wide(key), wide(name));
    let mut bytes = vec![0u8; 1024];
    // (Longer than there was room for, it says how long, and it may have grown by the next try.)
    for _ in 0..4 {
        let (mut kind, mut size) = (0u32, bytes.len() as u32);
        // SAFETY: both names end in a NUL, and Windows writes at most `size` bytes where there
        // are that many; everything outlives the call.
        let answer = unsafe { RegGetValueW(HKEY_CURRENT_USER, key.as_ptr(), name.as_ptr(), flags, &mut kind, bytes.as_mut_ptr().cast(), &mut size) };
        match answer {
            0 => {
                bytes.truncate(size as usize);
                return Ok(Some((kind, bytes)));
            }
            ERROR_FILE_NOT_FOUND | ERROR_PATH_NOT_FOUND => return Ok(None),
            ERROR_MORE_DATA => bytes.resize((size as usize).max(bytes.len() * 2), 0),
            error => return Err(error),
        }
    }
    Err(ERROR_MORE_DATA)
}

/// The app's entry, as text.
fn entry(at: &Places) -> Result<Option<String>, u32> {
    let found = read(at.run, NAME, RRF_RT_REG_SZ)?;
    Ok(found.map(|(_, bytes)| {
        let units: Vec<u16> = bytes.chunks_exact(2).map(|b| u16::from_le_bytes([b[0], b[1]])).take_while(|&u| u != 0).collect();
        String::from_utf16_lossy(&units)
    }))
}

fn status_at(at: &Places, exe: &str) -> Status {
    let entry = entry(at);
    // (Not to be read is nothing said.)
    let record = read(at.approved, NAME, RRF_RT_ANY).ok().flatten();
    standing(entry.as_ref().map(Option::as_deref).map_err(|&e| e), left_out(record.as_ref()), exe)
}

fn refused(error: u32) -> String {
    format!("Windows wouldn't change its list of startup apps: {}", std::io::Error::from_raw_os_error(error as i32))
}

/// Puts this exe's entry there, in place of any other copy's, or takes out the one there is;
/// then looks whether that's how it is.
fn set_at(at: &Places, exe: &str, on: bool) -> Result<(), String> {
    let line = if on { Some(line_for(exe)?) } else { None };
    let (key, name) = (wide(at.run), wide(NAME));
    let answer = match &line {
        Some(line) => {
            let text = wide(line);
            // SAFETY: the names and the text end in a NUL, and the size is the text's in bytes,
            // that NUL counted, as Windows asks for.
            unsafe { RegSetKeyValueW(HKEY_CURRENT_USER, key.as_ptr(), name.as_ptr(), REG_SZ, text.as_ptr().cast(), (text.len() * 2) as u32) }
        }
        // SAFETY: both names end in a NUL.
        None => match unsafe { RegDeleteKeyValueW(HKEY_CURRENT_USER, key.as_ptr(), name.as_ptr()) } {
            // There was none.
            ERROR_FILE_NOT_FOUND | ERROR_PATH_NOT_FOUND => 0,
            answer => answer,
        },
    };
    if answer != 0 {
        return Err(refused(answer));
    }
    if entry(at).map_err(refused)? != line {
        return Err("Windows' list of startup apps didn't take the change".into());
    }
    Ok(())
}

// ------------------------------------------------------------ the app's

/// This copy's exe, as its entry has it.
fn own_exe() -> Result<String, String> {
    let exe = std::env::current_exe().map_err(|e| e.to_string())?;
    // (A path that isn't proper text would be written as another.)
    exe.to_str().map(plain).ok_or_else(|| "this copy's path has characters in it that can't be written down".into())
}

/// How the switch stands now: two looks in the registry, and nothing slower.
pub fn status() -> Status {
    own_exe().map_or_else(|_| Status::of("unreadable"), |exe| status_at(&WINDOWS, &exe))
}

/// Start with Windows, on or off: on, it's this copy that starts, whichever it was (Use this
/// copy); off, none does (Remove). Nothing but the player's click comes here.
#[tauri::command]
pub fn set_start_with_windows(on: bool) -> Result<(), String> {
    set_at(&WINDOWS, &own_exe()?, on)
}

/// Every setting goes back to its default, and this one's is off.
pub fn reset() {
    // (Left on after all, its row says so: it reads what Windows has.)
    let _ = own_exe().and_then(|exe| reset_at(&WINDOWS, &exe));
}

/// Takes this exe's entry out. Another copy's stays: the switch is off here already then, and
/// the settings that were reset are this copy's alone. (One that isn't text starts nothing for
/// anybody, and goes.)
fn reset_at(at: &Places, exe: &str) -> Result<(), String> {
    match entry(at) {
        Ok(Some(line)) if !same_exe(exe_in(&line), exe) => Ok(()),
        _ => set_at(at, exe, false),
    }
}

/// Opens Windows' own list of startup apps: what was turned off there is turned on there. Off
/// the main thread: Windows takes its time over opening its settings.
#[tauri::command]
pub async fn open_windows_startup_settings() -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(open_list).await.map_err(|e| e.to_string())?
}

fn open_list() -> Result<(), String> {
    const COINIT_APARTMENTTHREADED: u32 = 0x2;
    const COINIT_DISABLE_OLE1DDE: u32 = 0x4;
    const SW_SHOWNORMAL: i32 = 1;
    let (verb, page) = (wide("open"), wide("ms-settings:startupapps"));
    // SAFETY: the shell asks for COM on the thread it's called on, and it's let go of there
    // if it was given; both texts end in a NUL and outlive the call.
    let answer = unsafe {
        let com = CoInitializeEx(std::ptr::null(), COINIT_APARTMENTTHREADED | COINIT_DISABLE_OLE1DDE);
        let answer = ShellExecuteW(0, verb.as_ptr(), page.as_ptr(), std::ptr::null(), std::ptr::null(), SW_SHOWNORMAL);
        if com >= 0 {
            CoUninitialize();
        }
        answer
    };
    // (Anything above 32 is a yes.)
    if answer > 32 {
        Ok(())
    } else {
        Err("Windows wouldn't open its startup settings: they're under Settings, Apps, Startup".into())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicU32, Ordering};
    use std::sync::{Mutex, MutexGuard};

    #[link(name = "advapi32")]
    extern "system" {
        fn RegDeleteTreeW(key: isize, sub: *const u16) -> u32;
        fn RegDeleteKeyW(key: isize, sub: *const u16) -> u32;
    }

    const EXE: &str = r"D:\Made up games\glass-cannon\glass-cannon.exe";
    const TESTS: &str = r"Software\Glass Cannon Tests";

    /// Keys of a test's own, gone again after it (and the one they're all in, once it's empty:
    /// so one test at a time, or that would go from under another's).
    struct Scratch {
        key: String,
        run: String,
        approved: String,
        _alone: MutexGuard<'static, ()>,
    }

    impl Scratch {
        fn new() -> Self {
            static ALONE: Mutex<()> = Mutex::new(());
            static NEXT: AtomicU32 = AtomicU32::new(0);
            let alone = crate::lock(&ALONE);
            let key = format!(r"{TESTS}\{}-{}", std::process::id(), NEXT.fetch_add(1, Ordering::SeqCst));
            Self { run: format!(r"{key}\Run"), approved: format!(r"{key}\Approved"), key, _alone: alone }
        }

        fn places(&self) -> Places<'_> {
            Places { run: &self.run, approved: &self.approved }
        }

        fn put(&self, key: &str, name: &str, kind: u32, bytes: &[u8]) {
            let (key, name) = (wide(key), wide(name));
            // SAFETY: the names end in a NUL, and the size is the bytes'.
            assert_eq!(unsafe { RegSetKeyValueW(HKEY_CURRENT_USER, key.as_ptr(), name.as_ptr(), kind, bytes.as_ptr().cast(), bytes.len() as u32) }, 0);
        }

        fn put_line(&self, line: &str, kind: u32) {
            let bytes: Vec<u8> = wide(line).into_iter().flat_map(u16::to_le_bytes).collect();
            self.put(&self.run, NAME, kind, &bytes);
        }

        fn state(&self) -> &'static str {
            status_at(&self.places(), EXE).state
        }
    }

    impl Drop for Scratch {
        fn drop(&mut self) {
            assert!(self.key.starts_with(TESTS) && self.key.len() > TESTS.len() + 1);
            // SAFETY: both are the tests' own keys, and end in a NUL; the second goes only
            // if there's nothing left in it.
            unsafe {
                RegDeleteTreeW(HKEY_CURRENT_USER, wide(&self.key).as_ptr());
                RegDeleteKeyW(HKEY_CURRENT_USER, wide(TESTS).as_ptr());
            }
        }
    }

    #[test]
    fn the_entry_has_its_path_in_quotes_and_no_more_than_windows_takes() {
        assert_eq!(line_for(EXE).unwrap(), r#""D:\Made up games\glass-cannon\glass-cannon.exe" --startup"#);
        // Two quotes, a space and the flag beside the path: 260 in all is the most, counted as
        // Windows counts them (the last letter here is two).
        let most = LONGEST - 3 - FLAG.len();
        assert_eq!(line_for(&"x".repeat(most)).unwrap().len(), 260);
        assert!(line_for(&"x".repeat(most + 1)).unwrap_err().contains("260 characters"));
        assert!(line_for(&format!("{}\u{1f98a}", "x".repeat(most - 2))).is_ok());
        assert!(line_for(&format!("{}\u{1f98a}", "x".repeat(most - 1))).is_err());
    }

    #[test]
    fn an_entry_is_read_as_windows_would_start_it() {
        for (line, exe) in [
            (line_for(EXE).unwrap().as_str(), EXE),
            (r#"  "C:\a b\c.exe""#, r"C:\a b\c.exe"),
            // No quotes, with spaces in the path and words after it.
            (r"C:\a b\glass-cannon.EXE --startup", r"C:\a b\glass-cannon.EXE"),
            (r"C:\a.exe.old\c.exe -x", r"C:\a.exe.old\c.exe"),
            (r"C:\Ünïcode bär\c.exe", r"C:\Ünïcode bär\c.exe"),
            (r"C:\tools\run.cmd now", r"C:\tools\run.cmd"),
            // Damaged: whatever there is, and never a panic.
            (r#""C:\never closed.exe"#, r"C:\never closed.exe"),
            ("\"", ""),
            ("   ", ""),
            ("", ""),
        ] {
            assert_eq!(exe_in(line), exe, "{line}");
        }
    }

    #[test]
    fn a_copy_is_known_by_its_path_however_its_written() {
        for same in [EXE, r"d:\made up GAMES\Glass-Cannon\glass-cannon.exe", "D:/Made up games/glass-cannon/glass-cannon.exe", r"\\?\D:\Made up games\glass-cannon\glass-cannon.exe"] {
            assert!(same_exe(same, EXE), "{same}");
        }
        assert!(same_exe(r"\\?\UNC\box\games\g.exe", r"\\box\games\g.exe") && same_exe(r"D:\ÄÖ\g.exe", r"D:\äö\g.exe"));
        for other in ["", r"D:\Made up games\glass-cannon-2\glass-cannon.exe", r"C:\Made up games\glass-cannon\glass-cannon.exe", r"D:\Made up games\glass-cannon"] {
            assert!(!same_exe(other, EXE), "{other}");
        }
    }

    #[test]
    fn windows_leaves_it_out_only_where_its_record_says_so() {
        let record = |first: u8| (REG_BINARY, [&[first][..], &[0; 11]].concat());
        assert!(!left_out(None));
        for (first, out) in [(2, false), (6, false), (0, false), (3, true), (7, true), (1, true)] {
            assert_eq!(left_out(Some(&record(first))), out, "{first}");
        }
        // Not one as it writes them: nothing said.
        for odd in [(REG_BINARY, vec![]), (REG_BINARY, vec![3]), (REG_BINARY, vec![3; 13]), (REG_SZ, vec![3; 12]), (4, vec![3, 0, 0, 0])] {
            assert!(!left_out(Some(&odd)), "{odd:?}");
        }
    }

    #[test]
    fn the_switch_stands_as_windows_has_it() {
        let own = line_for(EXE).unwrap();
        let old = r#""C:\old one\glass-cannon.exe" --startup"#;
        let is = |entry: Result<Option<&str>, u32>, out: bool| standing(entry, out, EXE);
        assert_eq!(is(Ok(None), false), Status::of("off"));
        // (What Windows was told of an entry that's gone says nothing of now.)
        assert_eq!(is(Ok(None), true), Status::of("off"));
        assert_eq!(is(Ok(Some(&own)), false), Status::of("on"));
        assert_eq!(is(Ok(Some(EXE)), false), Status::of("on"));
        assert_eq!(is(Ok(Some(&own)), true), Status::of("disabled"));
        let elsewhere = Status { state: "elsewhere", path: Some(r"C:\old one\glass-cannon.exe".into()) };
        assert_eq!((is(Ok(Some(old)), false), is(Ok(Some(old)), true)), (elsewhere.clone(), elsewhere));
        assert_eq!(is(Ok(Some("")), false).state, "elsewhere");
        assert_eq!(is(Err(5), false), Status::of("unreadable"));
        // Too long a path: said before it's tried, but another copy's entry is still shown.
        let long = format!(r"D:\{}\glass-cannon.exe", "x".repeat(260));
        assert_eq!(standing(Ok(None), false, &long), Status { state: "too_long", path: Some(long.clone()) });
        assert_eq!(standing(Ok(Some(old)), false, &long).state, "elsewhere");
        // As the page has it.
        assert_eq!(serde_json::to_value(Status::of("on")).unwrap(), serde_json::json!({ "state": "on", "path": null }));
    }

    #[test]
    fn turned_on_and_off_it_leaves_nothing_and_touches_nobody_elses() {
        let s = Scratch::new();
        let at = s.places();
        // No key there at all yet: off, and off again is no error.
        assert_eq!(s.state(), "off");
        assert_eq!(set_at(&at, EXE, false), Ok(()));
        s.put(&s.run, "Someone else's", REG_SZ, &[b'x', 0, 0, 0]);
        assert_eq!(set_at(&at, EXE, true), Ok(()));
        assert_eq!(s.state(), "on");
        // As it stands there: text, in quotes, with the flag.
        let (kind, _) = read(&s.run, NAME, RRF_RT_ANY).unwrap().unwrap();
        assert_eq!((kind, entry(&at).unwrap().unwrap()), (REG_SZ, line_for(EXE).unwrap()));
        assert_eq!(set_at(&at, EXE, false), Ok(()));
        assert_eq!((s.state(), read(&s.run, NAME, RRF_RT_ANY)), ("off", Ok(None)));
        assert_eq!(read(&s.run, "Someone else's", RRF_RT_ANY).unwrap().unwrap().1, [b'x', 0, 0, 0]);
        // Nothing of ours went where Windows keeps its own word.
        assert_eq!(read(&s.approved, NAME, RRF_RT_ANY), Ok(None));
    }

    #[test]
    fn another_copys_entry_stays_until_the_player_says() {
        let s = Scratch::new();
        let at = s.places();
        let old = r"C:\old one\glass-cannon.exe";
        s.put_line(&format!("\"{old}\" --startup"), REG_SZ);
        // Looked at as often as you like.
        for _ in 0..3 {
            assert_eq!(status_at(&at, EXE), Status { state: "elsewhere", path: Some(old.into()) });
        }
        // A path too long to be written leaves it as it was.
        assert!(set_at(&at, &"x".repeat(300), true).unwrap_err().contains("too long"));
        assert_eq!(status_at(&at, old).state, "on");
        // Use this copy; and Remove, whosever it is.
        assert_eq!(set_at(&at, EXE, true), Ok(()));
        assert_eq!((s.state(), status_at(&at, old).state), ("on", "elsewhere"));
        assert_eq!(set_at(&at, old, false), Ok(()));
        assert_eq!(s.state(), "off");
    }

    #[test]
    fn a_reset_takes_out_this_copys_entry_and_no_others() {
        let s = Scratch::new();
        let at = s.places();
        // None there: nothing to take out, and no error.
        assert_eq!((reset_at(&at, EXE), s.state()), (Ok(()), "off"));
        // Its own, however it's written.
        for own in [line_for(EXE).unwrap(), EXE.to_uppercase()] {
            s.put_line(&own, REG_SZ);
            assert_eq!((reset_at(&at, EXE), s.state()), (Ok(()), "off"), "{own}");
        }
        // The player's own copy, a reset pressed in another one (a build being tried, say).
        let theirs = r#""C:\installed\glass-cannon.exe" --startup"#;
        s.put_line(theirs, REG_SZ);
        assert_eq!(reset_at(&at, EXE), Ok(()));
        assert_eq!(entry(&at), Ok(Some(theirs.into())));
        // One that isn't text.
        s.put(&s.run, NAME, REG_BINARY, &[1, 2, 3]);
        assert_eq!((s.state(), reset_at(&at, EXE), s.state()), ("unreadable", Ok(()), "off"));
    }

    #[test]
    fn turned_off_in_windows_it_stays_so() {
        let s = Scratch::new();
        let at = s.places();
        set_at(&at, EXE, true).unwrap();
        let out = [3, 0, 0, 0, 1, 2, 3, 4, 5, 6, 7, 8];
        s.put(&s.approved, NAME, REG_BINARY, &out);
        assert_eq!(s.state(), "disabled");
        // Turned on here, it's still Windows' to turn on, and its record is as it was.
        set_at(&at, EXE, true).unwrap();
        assert_eq!((s.state(), read(&s.approved, NAME, RRF_RT_ANY)), ("disabled", Ok(Some((REG_BINARY, out.to_vec())))));
        s.put(&s.approved, NAME, REG_BINARY, &[2, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
        assert_eq!(s.state(), "on");
    }

    #[test]
    fn an_entry_of_any_length_and_kind_is_read_or_said_not_to_be() {
        const REG_EXPAND_SZ: u32 = 2;
        const REG_DWORD: u32 = 4;
        let s = Scratch::new();
        let long = format!(r"C:\{}\g.exe", "long ".repeat(3000));
        s.put_line(&format!("\"{long}\""), REG_SZ);
        assert_eq!(status_at(&s.places(), EXE).path, Some(long));
        // With a name between % signs, as Windows reads it.
        s.put_line(r#""%SystemRoot%\g.exe""#, REG_EXPAND_SZ);
        let root = std::env::var("SystemRoot").unwrap();
        assert_eq!(status_at(&s.places(), &format!(r"{root}\g.exe")).state, "on");
        // A number there is no entry of ours: it can't be read, and turning it on puts it right.
        s.put(&s.run, NAME, REG_DWORD, &[1, 0, 0, 0]);
        assert_eq!(s.state(), "unreadable");
        assert_eq!(set_at(&s.places(), EXE, true), Ok(()));
        assert_eq!(s.state(), "on");
    }

    /// Read out of the source: the real list is changed by the player's click and the reset
    /// alone, never at a start, and no test names it.
    #[test]
    fn nothing_but_a_click_changes_windows_list() {
        let mut uses = Vec::new();
        for file in std::fs::read_dir(concat!(env!("CARGO_MANIFEST_DIR"), "/src")).unwrap() {
            let path = file.unwrap().path();
            if path.file_name().is_some_and(|n| n == "startup.rs") {
                continue;
            }
            let text = std::fs::read_to_string(&path).unwrap();
            uses.extend(text.split("startup::").skip(1).map(|after| after.split(|c: char| !(c.is_alphanumeric() || c == '_')).next().unwrap().to_string()));
        }
        uses.sort();
        // (The flag is named where it's read, and in the test of that.)
        assert_eq!(uses, ["FLAG", "FLAG", "Status", "open_windows_startup_settings", "reset", "set_start_with_windows", "status"]);
        let own = include_str!("startup.rs").replace("\r\n", "\n");
        let (code, tests) = own.split_once("#[cfg(test)]\nmod tests {").unwrap();
        assert_eq!(code.matches("set_at(&WINDOWS").count(), 2);
        assert_eq!(tests.matches("&WINDOWS").count(), 2, "a test goes by the real list");
    }
}
