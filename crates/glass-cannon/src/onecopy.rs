//! One copy at a time: the app started again while it's running brings up the launcher that's
//! there, and ends.
//!
//! Two would write the same settings over each other, and count every fight twice. So the
//! first holds a mutex that Windows keeps by name, and a second finds it held, says so by an
//! event of the same name, and is gone before it has read a file or made a window. The name
//! goes by the settings folder: a copy with an `APPDATA` of its own is a program of its own.
//! Copies started for a check (`--replay`, `--walk-pages`, `--hidden`, `--process`) neither
//! hold it nor look for it.
//!
//! Windows lets go of the mutex when the copy holding it ends, however it ends: there's
//! nothing left behind to be cleared after a crash. And a copy that was just closing as the
//! next one started leaves it to that one, which waits a moment for that ([`PATIENCE`]).
//!
//! Both are made for the player's account, whichever way the app was started: one running as
//! administrator is found and called by one that isn't, and the other way round ([`Rights`]).
//!
//! Where Windows won't give the mutex the app starts as it is: what this can't tell must never
//! keep it from starting. Only a name that's somebody's and is kept from this copy says that one
//! runs, and then it's waited for as any other is.

use std::ffi::c_void;
use std::path::Path;
use std::thread;
use std::time::Duration;

/// How long a second copy waits for the first to be gone: it may have been closing.
const PATIENCE: Duration = Duration::from_secs(3);

const WAIT_OBJECT_0: u32 = 0;
const WAIT_ABANDONED: u32 = 0x80;
const WAIT_TIMEOUT: u32 = 0x102;
const INFINITE: u32 = u32::MAX;
const ERROR_ACCESS_DENIED: i32 = 5;
/// To wait for a thing, and nothing else.
const SYNCHRONIZE: u32 = 0x0010_0000;

/// Who may have what's made, as Windows takes it with the name (its SECURITY_ATTRIBUTES).
#[repr(C)]
struct Security {
    size: u32,
    descriptor: *mut c_void,
    inherit: i32,
}

#[link(name = "kernel32")]
extern "system" {
    fn CreateMutexW(security: *const Security, owned: i32, name: *const u16) -> isize;
    fn CreateEventW(security: *const Security, by_hand: i32, set: i32, name: *const u16) -> isize;
    fn OpenMutexW(access: u32, inherit: i32, name: *const u16) -> isize;
    fn SetEvent(event: isize) -> i32;
    fn ResetEvent(event: isize) -> i32;
    fn WaitForSingleObject(handle: isize, ms: u32) -> u32;
    fn CloseHandle(handle: isize) -> i32;
    fn GetCurrentProcess() -> isize;
    fn LocalFree(memory: *mut c_void) -> *mut c_void;
}

#[link(name = "advapi32")]
extern "system" {
    fn OpenProcessToken(process: isize, access: u32, token: *mut isize) -> i32;
    fn GetTokenInformation(token: isize, what: i32, into: *mut c_void, room: u32, size: *mut u32) -> i32;
    fn ConvertSidToStringSidW(sid: *const c_void, text: *mut *mut u16) -> i32;
    fn ConvertStringSecurityDescriptorToSecurityDescriptorW(text: *const u16, revision: u32, descriptor: *mut *mut c_void, size: *mut u32) -> i32;
}

#[link(name = "user32")]
extern "system" {
    fn AllowSetForegroundWindow(process: u32) -> i32;
}

/// What a copy does as it starts.
pub enum Start {
    /// It's the one: here's where the next one calls (None: Windows wouldn't say, and it
    /// starts all the same).
    Go(Option<Call>),
    /// There's one already.
    Leave,
}

/// The event a later copy sets. (Never closed, nor is the mutex: they're Windows' to close
/// when the app ends, and are held until then.)
pub struct Call(isize);

impl Call {
    /// Calls `up` each time another copy was started, on a thread of its own that sleeps in
    /// between; one started before this is still heard.
    pub fn listen(self, up: impl Fn() + Send + 'static) {
        let event = self.0;
        let _ = thread::Builder::new().name("one-copy".into()).spawn(move || {
            // SAFETY: the event is ours, and is never closed.
            while unsafe { WaitForSingleObject(event, INFINITE) } == WAIT_OBJECT_0 {
                up();
            }
        });
    }
}

/// The names Windows keeps the two under, for the copies with this settings folder. (Of the
/// folder's path only a number: a name there has no room for a long one, nor for its slashes.
/// The number is worked out here, not by the library, whose sums may be others in the next
/// version, and two versions of the app are to know each other.)
fn names(config_dir: &Path) -> [String; 2] {
    let path = config_dir.to_string_lossy().replace('/', r"\").to_lowercase();
    let path = path.trim_end_matches('\\');
    // FNV-1a.
    let number = path.bytes().fold(0xcbf2_9ce4_8422_2325_u64, |n, b| (n ^ u64::from(b)).wrapping_mul(0x0100_0000_01b3));
    ["running", "come up"].map(|what| format!(r"Local\Glass Cannon {number:016x} {what}"))
}

fn wide(s: &str) -> Vec<u16> {
    s.encode_utf16().chain([0]).collect()
}

/// A text Windows made, which is given back to it.
///
/// # Safety
/// `text` ends in a NUL, is Windows' to free (`LocalFree`), and isn't used after.
unsafe fn taken(text: *mut u16) -> String {
    let len = (0..).take_while(|&i| *text.add(i) != 0).count();
    let read = String::from_utf16_lossy(std::slice::from_raw_parts(text, len));
    LocalFree(text.cast());
    read
}

/// The Windows account this runs under, by its number.
fn user() -> Option<String> {
    const TOKEN_QUERY: u32 = 0x8;
    const TOKEN_USER: i32 = 1;
    let (mut token, mut size, mut text) = (0, 0, std::ptr::null_mut());
    // (Where the number is, and the number itself behind that: 84 bytes at most.)
    let mut told = [0u64; 32];
    // SAFETY: Windows writes no more than there's said to be room for, `told` is there until
    // the number in it has been read, and the token is closed once.
    unsafe {
        if OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &mut token) == 0 {
            return None;
        }
        let got = GetTokenInformation(token, TOKEN_USER, told.as_mut_ptr().cast(), 256, &mut size);
        CloseHandle(token);
        if got == 0 || ConvertSidToStringSidW(*told.as_ptr().cast::<*const c_void>(), &mut text) == 0 {
            return None;
        }
        Some(taken(text))
    }
}

/// Who may have the two things a copy makes.
struct Rights(Security);

impl Rights {
    /// This player, whether the copy runs as administrator or not. Left to itself Windows
    /// keeps what an administrator's copy makes from the player's other programs, and one
    /// started as usual could neither tell that it's there nor call it.
    fn for_the_player() -> Option<Self> {
        // (GA: everything. ME: the level usual programs are on.)
        Self::from(&format!("D:(A;;GA;;;{})S:(ML;;NW;;;ME)", user()?))
    }

    /// From Windows' own short form.
    fn from(text: &str) -> Option<Self> {
        let (text, mut descriptor) = (wide(text), std::ptr::null_mut());
        // SAFETY: the text ends in a NUL, and its length isn't asked for.
        let made = unsafe { ConvertStringSecurityDescriptorToSecurityDescriptorW(text.as_ptr(), 1, &mut descriptor, std::ptr::null_mut()) };
        (made != 0).then(|| Self(Security { size: std::mem::size_of::<Security>() as u32, descriptor, inherit: 0 }))
    }

    fn given(&self) -> *const Security {
        &self.0
    }
}

impl Drop for Rights {
    fn drop(&mut self) {
        // SAFETY: Windows made it, for this to free.
        unsafe { LocalFree(self.0.descriptor) };
    }
}

/// Looks whether the app is running already with this settings folder, and if so has it come
/// up (`up`; not for one that Windows started as you signed in: nobody asked to see it).
pub fn start(config_dir: &Path, up: bool) -> Start {
    claim(&names(config_dir), up, PATIENCE)
}

fn claim(names: &[String; 2], up: bool, patience: Duration) -> Start {
    const ASFW_ANY: u32 = u32::MAX;
    let [running, call] = names.each_ref().map(|n| wide(n));
    let rights = Rights::for_the_player();
    // With those rights; as Windows has it where it won't take them.
    let made = |make: &dyn Fn(*const Security) -> isize| match rights.as_ref().map_or(0, |r| make(r.given())) {
        0 => make(std::ptr::null()),
        handle => handle,
    };
    // SAFETY: the names end in a NUL and outlive the calls, as the rights do; the handles are
    // used only here, and closed only where nothing has them any more.
    unsafe {
        // The event first: once a copy is known to run, there's one to set.
        let event = made(&|rights| CreateEventW(rights, 0, 0, call.as_ptr()));
        let mut mutex = made(&|rights| CreateMutexW(rights, 0, running.as_ptr()));
        if mutex == 0 && std::io::Error::last_os_error().raw_os_error() == Some(ERROR_ACCESS_DENIED) {
            // There is one, but not to do as you like with: it can still be waited for.
            mutex = OpenMutexW(SYNCHRONIZE, 0, running.as_ptr());
        }
        let close = || {
            for handle in [event, mutex].into_iter().filter(|&h| h != 0) {
                CloseHandle(handle);
            }
        };
        if mutex == 0 {
            close();
            return Start::Go(None);
        }
        let mut held = WaitForSingleObject(mutex, 0);
        if held == WAIT_TIMEOUT {
            if up {
                // It was this copy the player clicked, so it's this one Windows lets come to
                // the front: it may pass that on.
                AllowSetForegroundWindow(ASFW_ANY);
                SetEvent(event);
            }
            held = WaitForSingleObject(mutex, patience.as_millis() as u32);
            if held != WAIT_TIMEOUT {
                // It was closing, and may not have heard: this one comes up as it's started.
                ResetEvent(event);
            }
        }
        match held {
            WAIT_TIMEOUT => {
                close();
                Start::Leave
            }
            // (Without an event it can't be called, but the next one still finds it.)
            WAIT_OBJECT_0 | WAIT_ABANDONED => Start::Go((event != 0).then_some(Call(event))),
            _ => {
                close();
                Start::Go(None)
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicU32, Ordering};
    use std::sync::mpsc::{channel, Sender};

    /// Names of a test's own: never those of a copy running here.
    fn made_up() -> [String; 2] {
        static NEXT: AtomicU32 = AtomicU32::new(0);
        let dir = format!(r"C:\made up\{}-{}", std::process::id(), NEXT.fetch_add(1, Ordering::SeqCst));
        names(Path::new(&dir))
    }

    /// A copy running: a thread that holds the mutex until it's told to end (as a copy's main
    /// thread does), and says how it started and each time it's called.
    fn copy(names: &[String; 2], up: bool, patience: Duration) -> (Sender<()>, std::sync::mpsc::Receiver<&'static str>, thread::JoinHandle<()>) {
        let names = names.clone();
        let (say, said) = channel();
        let (end, ends) = channel::<()>();
        let running = thread::spawn(move || {
            match claim(&names, up, patience) {
                Start::Go(Some(call)) => {
                    say.send("runs").unwrap();
                    call.listen(move || {
                        let _ = say.send("called");
                    });
                    let _ = ends.recv();
                }
                Start::Go(None) => say.send("can't tell").unwrap(),
                Start::Leave => say.send("leaves").unwrap(),
            }
        });
        (end, said, running)
    }

    const SOON: Duration = Duration::from_secs(20);
    const SHORT: Duration = Duration::from_millis(80);

    #[test]
    fn a_second_copy_calls_the_first_and_leaves() {
        let names = made_up();
        let (end, first, running) = copy(&names, true, SHORT);
        assert_eq!(first.recv_timeout(SOON), Ok("runs"));
        for _ in 0..2 {
            let (_, second, _) = copy(&names, true, SHORT);
            assert_eq!(second.recv_timeout(SOON), Ok("leaves"));
            assert_eq!(first.recv_timeout(SOON), Ok("called"));
        }
        // Started by Windows, it leaves without a word.
        let (_, quiet, _) = copy(&names, false, SHORT);
        assert_eq!(quiet.recv_timeout(SOON), Ok("leaves"));
        assert!(first.recv_timeout(SHORT).is_err());
        // Another settings folder is another program.
        let (_, other, _) = copy(&made_up(), true, SHORT);
        assert_eq!(other.recv_timeout(SOON), Ok("runs"));
        drop(end);
        running.join().unwrap();
    }

    #[test]
    fn one_that_was_closing_leaves_it_to_the_next() {
        let names = made_up();
        let (end, first, running) = copy(&names, true, SHORT);
        assert_eq!(first.recv_timeout(SOON), Ok("runs"));
        let (_kept, second, _) = copy(&names, true, SOON);
        // It has called, and waits; then the first ends, without letting go (as a crash would).
        assert_eq!(first.recv_timeout(SOON), Ok("called"));
        drop(end);
        running.join().unwrap();
        assert_eq!(second.recv_timeout(SOON), Ok("runs"));
        // And it's the one the next calls. (The first's thread, still listening in this test,
        // may be the one that hears it.)
        let (_, third, _) = copy(&names, true, SHORT);
        assert_eq!(third.recv_timeout(SOON), Ok("leaves"));
    }

    #[test]
    fn a_call_before_it_listens_is_still_heard() {
        let names = made_up();
        let Start::Go(Some(call)) = claim(&names, true, SHORT) else { panic!("it's the first") };
        let (_, second, _) = copy(&names, true, SHORT);
        assert_eq!(second.recv_timeout(SOON), Ok("leaves"));
        let (say, said) = channel();
        call.listen(move || {
            let _ = say.send(());
        });
        assert_eq!(said.recv_timeout(SOON), Ok(()));
        assert!(said.recv_timeout(SHORT).is_err());
    }

    /// Who may do what with a thing, and the level it's on, in Windows' own short form.
    fn in_words(descriptor: *const c_void) -> String {
        #[link(name = "advapi32")]
        extern "system" {
            fn ConvertSecurityDescriptorToStringSecurityDescriptorW(descriptor: *const c_void, revision: u32, what: u32, text: *mut *mut u16, len: *mut u32) -> i32;
        }
        let mut text = std::ptr::null_mut();
        // SAFETY: the descriptor is a whole one, and the text is Windows' own, given back.
        unsafe {
            assert_ne!(ConvertSecurityDescriptorToStringSecurityDescriptorW(descriptor, 1, WHAT, &mut text, std::ptr::null_mut()), 0);
            taken(text)
        }
    }

    /// Who may do what, and the level.
    const WHAT: u32 = 0x4 | 0x10;

    fn rights_of(handle: isize) -> String {
        #[link(name = "advapi32")]
        extern "system" {
            fn GetKernelObjectSecurity(handle: isize, what: u32, descriptor: *mut c_void, room: u32, size: *mut u32) -> i32;
        }
        let (mut descriptor, mut size) = ([0u64; 128], 0);
        // SAFETY: there's as much room as it's told.
        assert_ne!(unsafe { GetKernelObjectSecurity(handle, WHAT, descriptor.as_mut_ptr().cast(), 1024, &mut size) }, 0);
        in_words(descriptor.as_ptr().cast())
    }

    /// The first copy may be running as administrator and the next one not: what such a copy
    /// makes is on a level of its own, and let go of to nobody else, unless it's said otherwise.
    #[test]
    fn the_two_are_for_every_copy_the_player_starts_as_administrator_or_not() {
        let names = made_up();
        let Start::Go(Some(call)) = claim(&names, true, SHORT) else { panic!("it's the first") };
        let running = wide(&names[0]);
        // SAFETY: the name ends in a NUL.
        let mutex = unsafe { OpenMutexW(0x2_0000, 0, running.as_ptr()) };
        assert_ne!(mutex, 0);
        // (As Windows writes the player there: some accounts have a short name.)
        let player = in_words(Rights::from(&format!("D:(A;;GA;;;{})", user().unwrap())).unwrap().0.descriptor);
        let player = player.rsplit(';').next().unwrap();
        for rights in [rights_of(mutex), rights_of(call.0)] {
            assert!(rights.contains(&format!(";;;{player}")) && rights.contains("(ML;;NW;;;ME)"), "{rights}");
        }
    }

    /// One that has the name for itself (as an administrator's would, made without a word on who
    /// else may have it) can't be called, but it's there all the same.
    #[test]
    fn a_copy_that_lets_nobody_near_is_still_one_that_runs() {
        let names = made_up();
        // Administrators and Windows may do anything, the rest look and wait.
        let theirs = Rights::from("D:(A;;GA;;;BA)(A;;GA;;;SY)(A;;GRGX;;;WD)").unwrap();
        let [running, call] = names.each_ref().map(|n| wide(n));
        // SAFETY: the names end in a NUL, and the rights outlive the calls.
        let (event, mutex) = unsafe { (CreateEventW(theirs.given(), 0, 0, call.as_ptr()), CreateMutexW(theirs.given(), 1, running.as_ptr())) };
        assert!(event != 0 && mutex != 0);
        let (_, second, _) = copy(&names, true, SHORT);
        assert_eq!(second.recv_timeout(SOON), Ok("leaves"));
        // SAFETY: both are this test's own, and nothing has them any more.
        unsafe {
            CloseHandle(event);
            CloseHandle(mutex);
        }
    }

    #[test]
    fn the_names_go_by_the_settings_folder() {
        let of = |dir: &str| names(Path::new(dir));
        let own = of(r"C:\Users\Someone\AppData\Roaming\io.github.xinjalin.glass-cannon");
        // Pinned: two versions of the app have to come to the same.
        assert_eq!(of(""), [r"Local\Glass Cannon cbf29ce484222325 running", r"Local\Glass Cannon cbf29ce484222325 come up"]);
        assert_eq!(of("a")[0], r"Local\Glass Cannon af63dc4c8601ec8c running");
        assert_eq!(own, of(r"c:\users\someone\appdata\roaming/IO.github.xinjalin.glass-cannon\"));
        assert_ne!(own, of(r"C:\scratch\appdata\io.github.xinjalin.glass-cannon"));
        for name in own {
            // One backslash, after Local, or Windows refuses it.
            assert!(name.len() < 260 && name.matches('\\').count() == 1, "{name}");
        }
    }
}
