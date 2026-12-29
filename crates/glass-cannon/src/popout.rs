//! Pages in windows of their own.
//!
//! Any page the launcher has in a frame can be put in a window beside it: `ui/popout.html`, a
//! strip and that one page. The page is then the window's and not the launcher's, until the
//! window goes; so what a page is told goes to one place, wherever that is (shell.rs asks here
//! whether a page is out). The inspect page is the exception: it stays in the launcher, and up
//! to [`INSPECTS`] windows can have a character each beside it (inspect.rs has who).
//!
//! A window's life: [`pop_out`] makes its record ([`Out`]), and a thread of its own the window,
//! hidden. Its page asks who it is ([`popout_state`]), and says when it's drawn
//! ([`popout_drawn`]); then it's shown. It goes in one way, whatever asked for that: its page
//! is asked where it was ([`ask_to_go`]), and answers ([`put_back`]), or a second passes; then
//! the record goes, the window hides and is destroyed, and the page is the launcher's again.
//! Whatever a page is told meanwhile is kept, in the record or by the launcher.
//!
//! What a page was showing goes with it as its own `sessionStorage` keys, which it comes back
//! by in the launcher too (ui/carry.js). They're only passed on here.
//!
//! None of this happens as the app starts, and with no window open nothing here takes a lock.
//!
//! What has to be so, or the app stops for good:
//! - a window is built on a thread of its own and nowhere else: in a command, or in a
//!   window's event, the building waits for the main thread, which is waiting for it;
//! - a window is destroyed from another thread, never while it's being answered itself;
//! - the records' lock is held only inside [`Outs`], which asks no window and tells nobody.

use std::collections::{BTreeMap, BTreeSet};
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};

use serde::Serialize;
use serde_json::json;
use tauri::{AppHandle, Emitter, LogicalSize, Manager, PhysicalPosition, Runtime, State, WebviewUrl, WebviewWindow, WebviewWindowBuilder, WindowEvent};

use crate::layout::Rect;
use crate::placement::{self, Placement};
use crate::settings::{anchor_monitor, outer_rect, place_beside, showing, work_area, SIDES};
use crate::shell::{self, Page, Word};
use crate::{hud, inspect, lock, style, AppState, LAUNCHER};

/// How the pages' windows are labelled: this and the page's name, the inspect page's with its
/// number after that. (capabilities/popout.json is for these.)
pub const PREFIX: &str = "pop-";
/// How many windows the inspect page can have.
pub const INSPECTS: u8 = 6;

/// How long an earlier window of the same label gets to be gone, before a new one is made.
const FREE_IN: Duration = Duration::from_secs(3);
/// How long a window gets to say it's drawn. Then it's shown as it is: there has to be
/// something to close.
const DRAWN_IN: Duration = Duration::from_secs(5);
/// How long its page gets to say where it was, once the window is to go.
const ANSWER_IN: Duration = Duration::from_secs(1);

/// What's carried of a page: its keys, and how much of them there may be.
pub type Keys = BTreeMap<String, String>;
const KEYS_MOST: usize = 16;
const KEY_MOST: usize = 64;
const VALUE_MOST: usize = 32_768;

// ------------------------------------------------------------ labels

/// The label of a page's window. `slot`: which of the inspect page's, from 1 on.
pub fn label(page: Page, slot: u8) -> String {
    if page == Page::Inspect {
        format!("{PREFIX}{}-{slot}", page.name())
    } else {
        format!("{PREFIX}{}", page.name())
    }
}

/// Whose window it is by its label. None: not one of these.
pub fn parse(label: &str) -> Option<(Page, u8)> {
    let own = label.strip_prefix(PREFIX)?;
    let inspects = (1..=INSPECTS).map(|slot| (Page::Inspect, slot));
    let others = Page::ALL.into_iter().filter(|p| !p.own() && *p != Page::Inspect).map(|p| (p, 0));
    others.chain(inspects).find(|(page, slot)| match slot {
        0 => own == page.name(),
        n => own.strip_prefix(page.name()).and_then(|rest| rest.strip_prefix('-')) == Some(n.to_string().as_str()),
    })
}

pub fn is(label: &str) -> bool {
    parse(label).is_some()
}

// ------------------------------------------------------------ the records

/// How a window stands, as its page is told it.
#[derive(Debug, Clone, Copy, Default, PartialEq, Serialize)]
pub struct PopoutState {
    /// Up where you can see it: shown, and not minimised.
    showing: bool,
    /// The keys go to it (never while it isn't showing).
    focused: bool,
    maximized: bool,
    /// Kept on top, as chosen for the launcher.
    on_top: bool,
}

/// What a window's page is told as it asks who it is.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct PopoutStart {
    page: Page,
    name: &'static str,
    /// Which of the inspect page's windows (from 1 on; 0 for any other page's).
    slot: u8,
    /// Which making of the page this is, for it to say with being ready.
    load: u32,
    carried: Keys,
    state: PopoutState,
}

/// A window, from being asked for until it's to go.
#[derive(Debug)]
struct Out {
    page: Page,
    slot: u8,
    /// Which asking for a window this is: one made for an earlier is no use.
    id: u32,
    /// Which loading of its page this is, once that has asked.
    load: u32,
    asked: bool,
    /// Its window is being built (any earlier one of the label is gone), and is there.
    begun: bool,
    made_at: Option<Instant>,
    drawn: bool,
    /// Shown once: it comes up by itself only then.
    shown: bool,
    /// Its page has loaded, and hears what it's told.
    ready: bool,
    up: bool,
    focused: bool,
    /// On top for now, over the overlay, though not chosen.
    lifted: bool,
    /// Since when it's to go, and whether its page is then to be shown in the launcher.
    going: Option<(Instant, bool)>,
    /// The smallest it was last told it can be.
    least: Option<(f64, f64)>,
    place: Option<Placement>,
    /// The page the launcher turned to by itself as this one left it.
    turned: Option<Page>,
    waiting: Vec<Word>,
    /// Where its page was, until it's told.
    carried: Keys,
    told: Option<PopoutState>,
}

/// What asking a window to go comes to.
#[derive(Debug, PartialEq)]
enum Asked {
    /// Its page is to say where it was.
    Page,
    /// It can't, or was asked already: it goes as it is.
    Now,
}

/// The pages in windows of their own. The bits are set from the records, whenever those
/// change, for whoever asks on another thread or holding a lock.
pub struct Outs {
    /// By a page's number: a window of it can be seen; it's out (never the inspect page).
    up: AtomicU32,
    out: AtomicU32,
    /// By an inspect window's number: there's one.
    slots: AtomicU32,
    /// How many are lifted over the overlay.
    lifted: AtomicU32,
    /// How many windows and loadings there were, from a million on: never a frame's number.
    loads: AtomicU32,
    inner: Mutex<BTreeMap<String, Out>>,
    /// The labels of the windows being built this moment, wanted still or not: Tauri doesn't
    /// know of one till it's done, and would make another by the same label beside it.
    building: Mutex<BTreeSet<String>>,
}

impl Default for Outs {
    fn default() -> Self {
        let none = || AtomicU32::new(0);
        Self { up: none(), out: none(), slots: none(), lifted: none(), loads: AtomicU32::new(1_000_000), inner: Mutex::new(BTreeMap::new()), building: Mutex::new(BTreeSet::new()) }
    }
}

fn bit(n: u32) -> u32 {
    1 << n
}

impl Outs {
    /// The bits as the records are now.
    fn note(&self, all: &BTreeMap<String, Out>) {
        let bits = |of: &dyn Fn(&Out) -> Option<u32>| all.values().filter_map(of).fold(0, |bits, n| bits | bit(n));
        self.up.store(bits(&|o| o.up.then(|| o.page.number())), Ordering::SeqCst);
        self.out.store(bits(&|o| (o.slot == 0).then(|| o.page.number())), Ordering::SeqCst);
        self.slots.store(bits(&|o| (o.slot > 0).then(|| o.slot.into())), Ordering::SeqCst);
        self.lifted.store(all.values().filter(|o| o.lifted).count() as u32, Ordering::SeqCst);
    }

    /// Does something to a window's record, if there is one.
    fn with<T>(&self, label: &str, act: impl FnOnce(&mut Out) -> T) -> Option<T> {
        let mut all = lock(&self.inner);
        let done = all.get_mut(label).map(act);
        self.note(&all);
        done
    }

    /// There's no window of this kind at all.
    fn none(&self) -> bool {
        self.out.load(Ordering::SeqCst) == 0 && self.slots.load(Ordering::SeqCst) == 0
    }

    /// The page is out: it's in a window and not in the launcher. (Never the inspect page.)
    pub fn holds(&self, page: Page) -> bool {
        self.out.load(Ordering::SeqCst) & bit(page.number()) != 0
    }

    /// A window of the page can be seen.
    pub fn page_up(&self, page: Page) -> bool {
        self.up.load(Ordering::SeqCst) & bit(page.number()) != 0
    }

    /// The pages that are out, in the menu's order.
    pub fn out_pages(&self) -> Vec<Page> {
        Page::ALL.into_iter().filter(|p| self.holds(*p)).collect()
    }

    /// How many windows the inspect page has.
    pub fn inspects(&self) -> usize {
        self.slots.load(Ordering::SeqCst).count_ones() as usize
    }

    /// The lowest number an inspect window can have. None: they're all there.
    pub fn free_slot(&self) -> Option<u8> {
        let taken = self.slots.load(Ordering::SeqCst);
        (1..=INSPECTS).find(|slot| taken & bit((*slot).into()) == 0)
    }

    /// Puts down a window that's to be made. `turned`: the page the launcher went to for it.
    /// Answers with the number it's to be made by; none if there's such a window already.
    pub fn claim(&self, page: Page, slot: u8, carried: Keys, words: Vec<Word>, turned: Option<Page>) -> Option<u32> {
        let mut all = lock(&self.inner);
        let label = label(page, slot);
        if all.contains_key(&label) {
            return None;
        }
        let id = self.next();
        let out = Out {
            page,
            slot,
            id,
            load: id,
            asked: false,
            begun: false,
            made_at: None,
            drawn: false,
            shown: false,
            ready: false,
            up: false,
            focused: false,
            lifted: false,
            going: None,
            least: None,
            place: None,
            turned,
            waiting: words,
            carried,
            told: None,
        };
        all.insert(label, out);
        self.note(&all);
        Some(id)
    }

    fn next(&self) -> u32 {
        self.loads.fetch_add(1, Ordering::SeqCst) + 1
    }

    /// The window is about to be built. False: it's not wanted any more.
    fn begins(&self, label: &str, id: u32) -> bool {
        let wanted = self.with(label, |o| {
            o.begun |= o.id == id;
            o.id == id
        }) == Some(true);
        if wanted {
            lock(&self.building).insert(label.into());
        }
        wanted
    }

    /// It has been built, or couldn't be.
    fn built(&self, label: &str) {
        lock(&self.building).remove(label);
    }

    fn is_building(&self, label: &str) -> bool {
        lock(&self.building).contains(label)
    }

    /// The window is there. False: it was made for nothing, having been closed meanwhile.
    fn made(&self, label: &str, id: u32) -> bool {
        self.with(label, |o| {
            if o.id == id {
                o.made_at = Some(Instant::now());
            }
            o.id == id
        }) == Some(true)
    }

    fn is_made(&self, label: &str) -> bool {
        self.with(label, |o| o.made_at.is_some()) == Some(true)
    }

    /// Whether the making by this number still stands, and the page the launcher turned to
    /// for it.
    fn stands_for(&self, label: &str, id: u32) -> Option<Option<Page>> {
        self.with(label, |o| (o.id == id).then_some(o.turned)).flatten()
    }

    /// Its page asks who it is. Where it was is told once: asked again, it has loaded anew.
    fn start(&self, label: &str, on_top: bool) -> Option<PopoutStart> {
        let anew = self.next();
        self.with(label, |o| {
            if !o.begun {
                // (The page of a window of the same label that's on its way out.)
                return None;
            }
            if o.asked {
                o.load = anew;
                o.ready = false;
            }
            o.asked = true;
            // (Whatever it was told before this answer, it's told how it stands again after.)
            o.told = None;
            let state = PopoutState { showing: o.up, focused: o.up && o.focused, maximized: false, on_top };
            Some(PopoutStart { page: o.page, name: o.page.title(), slot: o.slot, load: o.load, carried: std::mem::take(&mut o.carried), state })
        })
        .flatten()
    }

    fn drawn(&self, label: &str) {
        self.with(label, |o| o.drawn |= o.begun);
    }

    /// Whether it's to come up now, for the first time: made, and drawn unless that's not to
    /// be waited for. True once.
    fn comes_up(&self, label: &str, as_it_is: bool) -> bool {
        self.with(label, |o| {
            let now = o.made_at.is_some() && (o.drawn || as_it_is) && !o.shown;
            o.shown |= now;
            now
        }) == Some(true)
    }

    fn is_shown(&self, label: &str) -> bool {
        self.with(label, |o| o.shown) == Some(true)
    }

    /// The windows that have been there this long and aren't drawn.
    fn late(&self, within: Duration) -> Vec<String> {
        self.labels_of(|o| !o.shown && o.made_at.is_some_and(|at| at.elapsed() >= within))
    }

    /// Its page has loaded and listens. False for one that's gone since.
    pub fn report(&self, label: &str, page: Page, load: u32) -> bool {
        self.with(label, |o| {
            let its = o.page == page && o.load == load;
            o.ready |= its;
            its
        }) == Some(true)
    }

    /// Keeps something for the page in this window until it can be told: the last of each
    /// kind. Given back: there's no such window.
    pub fn keep(&self, label: &str, word: Word) -> Option<Word> {
        let mut word = Some(word);
        self.with(label, |o| {
            if let Some(word) = word.take() {
                shell::keep_last(&mut o.waiting, word);
            }
        });
        word
    }

    pub fn waits(&self, label: &str, event: &str) -> bool {
        self.with(label, |o| o.waiting.iter().any(|w| w.event == event)) == Some(true)
    }

    pub fn told(&self, label: &str, event: &str) {
        self.with(label, |o| o.waiting.retain(|w| w.event != event));
    }

    /// What the page in this window is to be told now. (Nothing more once it was asked where it
    /// is: it has said that, or is about to, and what came after would go with the window. It
    /// goes to the launcher with the rest.)
    fn due(&self, label: &str) -> Vec<Word> {
        self.with(label, |o| if o.ready && o.up && o.going.is_none() { std::mem::take(&mut o.waiting) } else { Vec::new() }).unwrap_or_default()
    }

    /// There's a window by this label, or one being made, and it isn't on its way out.
    pub fn stays(&self, label: &str) -> bool {
        self.with(label, |o| o.going.is_none()) == Some(true)
    }

    /// The page is asked for while its window is on its way out: it's shown in the launcher
    /// then. False if the window isn't.
    fn comes_back(&self, label: &str) -> bool {
        self.with(label, |o| o.going.as_mut().map(|(_, show)| *show = true).is_some()) == Some(true)
    }

    /// The smallest it can be is this from now on (None: anything, while it's being placed).
    /// True if it was something else.
    fn held_to(&self, label: &str, least: Option<(f64, f64)>) -> bool {
        self.with(label, |o| std::mem::replace(&mut o.least, least) != least) == Some(true)
    }

    fn focus(&self, label: &str, on: bool) {
        self.with(label, |o| o.focused = on);
    }

    fn moved(&self, label: &str, place: Option<Placement>) {
        self.with(label, |o| o.place = place);
    }

    /// The window stands so now. Answers with what its page is to be told, if that changed.
    fn set_up(&self, label: &str, up: bool, maximized: bool, on_top: bool) -> Option<PopoutState> {
        self.with(label, |o| {
            o.up = up;
            let now = PopoutState { showing: up, focused: up && o.focused, maximized, on_top };
            let changed = o.told != Some(now);
            o.told = Some(now);
            changed.then_some(now)
        })
        .flatten()
    }

    /// It's on top for now. True if it wasn't.
    fn lift(&self, label: &str) -> bool {
        self.with(label, |o| !std::mem::replace(&mut o.lifted, true)) == Some(true)
    }

    /// It isn't any more. True if it was.
    fn unlift(&self, label: &str) -> bool {
        self.with(label, |o| std::mem::replace(&mut o.lifted, false)) == Some(true)
    }

    fn is_lifted(&self, label: &str) -> bool {
        self.with(label, |o| o.lifted) == Some(true)
    }

    /// The window is to go. None: there's no such window.
    fn ask(&self, label: &str, show: bool) -> Option<Asked> {
        self.with(label, |o| {
            if !o.drawn || o.going.is_some() {
                return Asked::Now;
            }
            o.going = Some((Instant::now(), show));
            Asked::Page
        })
    }

    /// The windows whose page was asked where it is this long ago and hasn't said, and whether
    /// each is then to be shown in the launcher.
    fn unanswered(&self, within: Duration) -> Vec<(String, bool)> {
        let all = lock(&self.inner);
        all.iter().filter_map(|(label, o)| o.going.filter(|(at, _)| at.elapsed() >= within).map(|(_, show)| (label.clone(), show))).collect()
    }

    fn remove(&self, label: &str) -> Option<Out> {
        let mut all = lock(&self.inner);
        let out = all.remove(label);
        self.note(&all);
        out
    }

    fn labels_of(&self, which: impl Fn(&Out) -> bool) -> Vec<String> {
        lock(&self.inner).iter().filter(|(_, o)| which(o)).map(|(label, _)| label.clone()).collect()
    }

    fn labels(&self) -> Vec<String> {
        self.labels_of(|_| true)
    }

    /// Where the ones that can be seen are.
    pub fn over(&self) -> Vec<Placement> {
        lock(&self.inner).values().filter(|o| o.up).filter_map(|o| o.place).collect()
    }
}

/// What's carried, kept to what can be a page's keys: so many, so long, and plain ones.
fn tidied(carried: Keys) -> Keys {
    let may = |k: &str| !k.is_empty() && k.chars().count() <= KEY_MOST && !k.chars().any(char::is_control);
    carried.into_iter().filter(|(k, v)| may(k) && v.chars().count() <= VALUE_MOST).take(KEYS_MOST).collect()
}

// ------------------------------------------------------------ sizes and places

/// A window's first size, in logical pixels, and the smallest it can be at the text size the
/// pages were drawn for (14).
fn sizes(page: Page) -> ((f64, f64), (f64, f64)) {
    match page {
        Page::Analysis => ((1060.0, 770.0), (700.0, 520.0)),
        Page::History => ((1000.0, 720.0), (660.0, 500.0)),
        Page::Attempts => ((820.0, 700.0), (620.0, 480.0)),
        Page::BossCasts => ((960.0, 720.0), (800.0, 500.0)),
        Page::Inspect => ((1000.0, 760.0), (720.0, 580.0)),
        Page::Arcana => ((960.0, 760.0), (640.0, 540.0)),
        Page::Collection => ((760.0, 720.0), (500.0, 480.0)),
        Page::Checklist => ((760.0, 700.0), (640.0, 480.0)),
        Page::PetMap => ((1000.0, 740.0), (700.0, 500.0)),
        Page::Legions => ((960.0, 720.0), (720.0, 500.0)),
        Page::Battles => ((1060.0, 770.0), (720.0, 560.0)),
        Page::Market => ((900.0, 720.0), (560.0, 540.0)),
        Page::BlackMarket => ((560.0, 680.0), (460.0, 460.0)),
        // (The launcher's own never have a window.)
        Page::Settings | Page::Home | Page::Widgets | Page::Themes => ((860.0, 720.0), (660.0, 500.0)),
    }
}

/// The text size the pages were drawn for.
const TEXT: f64 = 14.0;

/// The smallest a page's window can be: more for larger text, whose columns are wider.
pub fn least_for(page: Page, font_size: u8) -> (f64, f64) {
    let ((_, _), least) = sizes(page);
    let share = (f64::from(font_size) / TEXT).max(1.0);
    ((least.0 * share).round(), (least.1 * share).round())
}

/// The same on a screen with this much room, both in logical pixels: no more than that, or the
/// window would hang over the screen's edge and couldn't be made to fit it. (Battles at the
/// largest text is 720 high at least; 1920 x 1080 at 150% has room for 672.)
fn least_in(page: Page, font_size: u8, room: (f64, f64)) -> (f64, f64) {
    let least = least_for(page, font_size);
    (least.0.min(room.0.floor()), least.1.min(room.1.floor()))
}

/// The size a page's window first has.
fn first_for(page: Page, font_size: u8) -> (f64, f64) {
    let (first, least) = (sizes(page).0, least_for(page, font_size));
    (first.0.max(least.0), first.1.max(least.1))
}

/// How far a window goes down and right of the one it would otherwise lie on, in logical
/// pixels.
const STEP: f64 = 32.0;

/// Two windows lie on each other, as far as you can tell: their corners are this close.
fn close_by(a: (i32, i32), b: (i32, i32), by: i32) -> bool {
    (a.0 - b.0).abs() <= by / 2 && (a.1 - b.1).abs() <= by / 2
}

/// A place for one more window as large as `base`, down and right of it by steps of `by`, on
/// none of those `taken`. Off the edge of `area` the steps begin again at its top left; with
/// no room for steps both ways, along the way there is; with no room at all, the window is
/// made that much smaller.
pub fn free_step(taken: &[Rect], base: Rect, area: Rect, by: i32) -> Rect {
    let by = by.max(2);
    let base = crate::layout::keep_inside(base, area);
    let free = |x: i32, y: i32| !taken.iter().any(|t| close_by((t.x, t.y), (x, y), by));
    let fits = |x: i32, y: i32| x + base.w <= area.x + area.w && y + base.h <= area.y + area.h;
    let steps = |x: i32, y: i32| (0..).map(move |n| (x + n * by, y + n * by)).take_while(move |(x, y)| fits(*x, *y));
    let across = (0..).map(|n| area.x + n * by).take_while(|x| fits(*x, area.y));
    let anywhere = across.flat_map(|x| (0..).map(move |n| (x, area.y + n * by)).take_while(move |(x, y)| fits(*x, *y)));
    if let Some((x, y)) = steps(base.x + by, base.y + by).chain(steps(area.x, area.y)).chain(anywhere).find(|(x, y)| free(*x, *y)) {
        return Rect::new(x, y, base.w, base.h);
    }
    let mut inner = (1..).map(|n| (area.x + n * by, area.y + n * by)).take_while(|(x, y)| x + by < area.x + area.w && y + by < area.y + area.h);
    let (x, y) = inner.find(|(x, y)| free(*x, *y)).unwrap_or((area.x, area.y));
    Rect::new(x, y, base.w.min(area.x + area.w - x), base.h.min(area.y + area.h - y))
}

fn font_size(app: &AppState) -> u8 {
    lock(&app.settings).appearance.font_size
}

/// Where the other windows are that can be seen (with `inspects`, only the inspect page's).
fn others<R: Runtime>(handle: &AppHandle<R>, app: &AppState, label: &str, inspects: bool) -> Vec<Rect> {
    let which = app.shown.outs.labels_of(|o| o.shown && (!inspects || o.slot > 0));
    which.iter().filter(|l| *l != label).filter_map(|l| window(handle, app, l)).filter(|w| showing(w)).filter_map(|w| outer_rect(&w)).collect()
}

/// Puts the window a step from `base` where it lies on none of `taken`, on the screen `base`
/// is on. False when no screen has that.
fn step_from<R: Runtime>(w: &WebviewWindow<R>, base: Rect, taken: &[Rect]) -> bool {
    let monitors = w.available_monitors().unwrap_or_default();
    let on = monitors.iter().map(|m| (work_area(m), m.scale_factor())).max_by_key(|(area, _)| base.overlap(area));
    let Some((area, scale)) = on.filter(|(area, _)| base.overlap(area) > 0) else { return false };
    put(w, free_step(taken, base, area, (STEP * scale) as i32))
}

/// Puts the window there, at that size. (Twice: the first time may bring it to a screen of
/// another scale, which changes the size it was just given.)
fn put<R: Runtime>(w: &WebviewWindow<R>, r: Rect) -> bool {
    let there = Placement { x: r.x, y: r.y, width: r.w.max(1) as u32, height: r.h.max(1) as u32 };
    placement::restore(w, there, true) && placement::restore(w, there, true)
}

/// Before a window comes up: where it was left, brought onto its screen if it's partly off it;
/// else, one more of the inspect page's, a step from the first of them; else beside the
/// launcher. And never just over another: the inspect page's take the same places in turn, and
/// two pages first put beside the launcher would get the same place.
fn put_in_place<R: Runtime>(handle: &AppHandle<R>, app: &AppState, w: &WebviewWindow<R>, label: &str) {
    let Some((page, slot)) = parse(label) else { return };
    let text = font_size(app);
    let least = least_for(page, text);
    // (No least while it's being placed: the one for another screen would hold it to that.)
    let _ = w.set_min_size(None::<LogicalSize<f64>>);
    app.shown.outs.held_to(label, None);
    let saved = lock(&app.placements).get(label);
    let rect = |p: Placement| Rect::new(p.x, p.y, p.width as i32, p.height as i32);
    let back = saved.is_some_and(|p| put(w, rect(p)));
    let stepped = !back && slot > 1 && {
        // (Where they're kept to be: one that fills the screen isn't there now. The labels are
        // in the order of their numbers.)
        let open = app.shown.outs.labels_of(|o| o.shown && o.slot > 0).into_iter().find(|l| l != label);
        let base = lock(&app.placements).get(&open.unwrap_or_else(|| self::label(page, 1)));
        base.is_some_and(|base| step_from(w, rect(base), &others(handle, app, label, true)))
    };
    if !back && !stepped {
        let scale = anchor_monitor(handle).map_or(1.0, |m| m.scale_factor());
        let first = first_for(page, text);
        let size = saved.map_or(((first.0 * scale) as i32, (first.1 * scale) as i32), |p| (p.width as i32, p.height as i32));
        // (Twice, as in `put`.)
        for _ in 0..2 {
            place_beside(handle, w, size, least, &SIDES);
        }
    }
    hold(app, label, w);
    if back && slot == 0 {
        return;
    }
    let taken = others(handle, app, label, back);
    let by = (STEP * w.scale_factor().unwrap_or(1.0)) as i32;
    if let Some(now) = outer_rect(w).filter(|now| taken.iter().any(|t| close_by((t.x, t.y), (now.x, now.y), by))) {
        step_from(w, now, &taken);
    }
}

/// Where the window is now is where it opens next time (not while it's away or fills the
/// screen).
fn keep_place<R: Runtime>(app: &AppState, label: &str, w: &WebviewWindow<R>) {
    let window = w.as_ref().window();
    if shell::filling(&window) {
        return;
    }
    if let Some(p) = placement::current(&window) {
        lock(&app.placements).set(label, p);
    }
}

/// Holds the window to the smallest size its page can have, by the size of the text and the
/// screen it's on: as it's placed, and when either has changed since. One that's smaller is made
/// larger by it, and kept on its screen.
///
/// Not while it fills the screen, is minimised or is being dragged ([`tick`] catches up): the
/// window library sets its size again as it takes a new least one, which would bring it back
/// from filling the screen, or give it the size it has minimised.
fn hold<R: Runtime>(app: &AppState, label: &str, w: &WebviewWindow<R>) {
    if w.is_minimized().unwrap_or(false) || shell::filling(&w.as_ref().window()) || style::being_moved(w) {
        return;
    }
    let (Some((page, _)), Some(m)) = (parse(label), w.current_monitor().ok().flatten()) else { return };
    let (area, scale) = (work_area(&m), m.scale_factor());
    let least = least_in(page, font_size(app), (f64::from(area.w) / scale, f64::from(area.h) / scale));
    if !app.shown.outs.held_to(label, Some(least)) {
        return;
    }
    let before = outer_rect(w);
    let _ = w.set_min_size(Some(LogicalSize::new(least.0, least.1)));
    let (Some(before), Some(now)) = (before, outer_rect(w)) else { return };
    let there = crate::layout::keep_inside(now, area);
    if (now.w, now.h) != (before.w, before.h) && (there.x, there.y) != (now.x, now.y) {
        let _ = w.set_position(PhysicalPosition::new(there.x, there.y));
    }
}

/// The text may have another size now (from `restyle_windows`): so have the windows' smallest
/// sizes.
pub fn least_again<R: Runtime>(handle: &AppHandle<R>) {
    let app = handle.state::<Arc<AppState>>();
    each(handle, &app, |label, w| hold(&app, label, w));
}

// ------------------------------------------------------------ making one

/// The window with this label, if its record has it: one that's there without (an earlier one
/// on its way out, one still being made) is nobody's to touch.
fn window<R: Runtime>(handle: &AppHandle<R>, app: &AppState, label: &str) -> Option<WebviewWindow<R>> {
    app.shown.outs.is_made(label).then(|| handle.get_webview_window(label)).flatten()
}

/// Does something with each of the windows. With none, only looks at two numbers.
fn each<R: Runtime>(handle: &AppHandle<R>, app: &AppState, act: impl Fn(&str, &WebviewWindow<R>)) {
    if app.shown.outs.none() {
        return;
    }
    for label in app.shown.outs.labels() {
        if let Some(w) = window(handle, app, &label) {
            act(&label, &w);
        }
    }
}

/// Tells every one of the windows something.
pub fn tell_all<R: Runtime>(handle: &AppHandle<R>, app: &AppState, event: &str, payload: impl Serialize + Clone) {
    each(handle, app, |label, _| {
        let _ = handle.emit_to(label, event, payload.clone());
    });
}

/// Makes the window that was claimed as `id`, on a thread of its own, and shows it once its
/// page is drawn. Answers at once.
pub(crate) fn make<R: Runtime>(handle: &AppHandle<R>, app: &AppState, label: String, id: u32) {
    let Some((page, _)) = parse(&label) else { return };
    let text = font_size(app);
    let (first, least) = (first_for(page, text), least_for(page, text));
    let (own, its) = (handle.clone(), label.clone());
    let started = thread::Builder::new().name("popout".into()).spawn(move || {
        let app = Arc::clone(&own.state::<Arc<AppState>>());
        let outs = &app.shown.outs;
        let back = own.clone();
        // One that was closed a moment ago may still be going, or not even be built yet.
        let taken = || outs.is_building(&its) || own.get_webview_window(&its).is_some();
        let from = Instant::now();
        while taken() && from.elapsed() < FREE_IN {
            thread::sleep(Duration::from_millis(20));
        }
        if taken() {
            let _ = own.run_on_main_thread(move || failed(&back, &its, id));
            return;
        }
        if !outs.begins(&its, id) {
            return;
        }
        // (Not focused as it's made, or the launcher would lose the keys to a window nobody
        // sees yet.)
        let built = WebviewWindowBuilder::new(&own, &its, WebviewUrl::App("popout.html".into()))
            .title(format!("Glass Cannon: {}", page.title()))
            .inner_size(first.0, first.1)
            .min_inner_size(least.0, least.1)
            .decorations(false)
            .transparent(true)
            .shadow(false)
            .resizable(true)
            .maximizable(true)
            .minimizable(true)
            .skip_taskbar(false)
            .focused(false)
            .visible(false)
            .build();
        outs.built(&its);
        let _ = own.run_on_main_thread(move || match built {
            Ok(w) => made(&back, &its, id, w),
            Err(_) => failed(&back, &its, id),
        });
    });
    if started.is_err() {
        failed(handle, &label, id);
    }
}

/// The window is there, hidden (on the main thread).
fn made<R: Runtime>(handle: &AppHandle<R>, label: &str, id: u32, w: WebviewWindow<R>) {
    let app = handle.state::<Arc<AppState>>();
    if !app.shown.outs.made(label, id) {
        // Closed or put back while it was being made.
        gone(w);
        return;
    }
    style::launcher(&w);
    put_in_place(handle, &app, &w, label);
    if app.shown.pinned() {
        let _ = w.set_always_on_top(true);
    }
    show(handle, &app, label, false);
}

/// It couldn't be made: the page is the launcher's again, and shown there if it was and you
/// haven't gone elsewhere since.
fn failed<R: Runtime>(handle: &AppHandle<R>, label: &str, id: u32) {
    let app = handle.state::<Arc<AppState>>();
    let Some(turned) = app.shown.outs.stands_for(label, id) else { return };
    finish(handle, &app, label, None, turned == Some(app.shown.current()));
    let _ = handle.emit_to(LAUNCHER, "strip-said", json!({ "text": "Couldn't open the window" }));
}

/// Shows the window for the first time, if it's there and drawn (or `as_it_is`).
fn show<R: Runtime>(handle: &AppHandle<R>, app: &AppState, label: &str, as_it_is: bool) {
    if !app.shown.outs.comes_up(label, as_it_is) {
        return;
    }
    let Some(w) = window(handle, app, label) else { return };
    let _ = w.show();
    lift(app, label, &w);
    let _ = w.set_focus();
    keep_place(app, label, &w);
    tell_one(handle, app, label, &w);
}

/// Destroys a window. Never here and now: this may be one of its own messages.
fn gone<R: Runtime>(w: WebviewWindow<R>) {
    tauri::async_runtime::spawn_blocking(move || {
        let _ = w.destroy();
    });
}

// ------------------------------------------------------------ going

/// The window is to go: its page is asked where it is first, for that to go along. `show`:
/// its page is to be shown in the launcher then.
pub fn ask_to_go<R: Runtime>(handle: &AppHandle<R>, app: &AppState, label: &str, show: bool) {
    match app.shown.outs.ask(label, show) {
        Some(Asked::Page) => {
            let _ = handle.emit_to(label, "popout-closing", json!({ "show": show }));
        }
        Some(Asked::Now) => finish(handle, app, label, None, show),
        None => {}
    }
}

/// The window goes, and its page is the launcher's again: with what was waiting for it, and
/// where it was, if it said (`keys`).
fn finish<R: Runtime>(handle: &AppHandle<R>, app: &AppState, label: &str, keys: Option<Keys>, show: bool) {
    let w = window(handle, app, label);
    if let Some(w) = &w {
        keep_place(app, label, w);
    }
    let Some(out) = app.shown.outs.remove(label) else { return };
    // (Asked for since its window was closed, it's to be shown all the same.)
    let show = show || out.going.is_some_and(|(_, show)| show);
    // (A page that never came to ask where it was is still there.)
    let keys = keys.filter(|k| !k.is_empty()).unwrap_or(out.carried);
    // An inspect window is one beside the launcher's page: its character goes with it, or, put
    // back, into that page in place of whoever it was on (and was still to be told of).
    let beside = out.page == Page::Inspect;
    let who = beside.then(|| app.inspect.forget(label)).flatten();
    if beside && show {
        app.inspect.put_back(LAUNCHER, who);
        app.shown.told(Page::Inspect, inspect::SELECT);
        app.shown.let_go(Page::Inspect);
    }
    if show || !beside {
        for word in out.waiting {
            app.shown.keep_for(out.page, word);
        }
        if !keys.is_empty() {
            let _ = handle.emit_to(LAUNCHER, "page-carried", json!({ "page": out.page, "keys": keys }));
        }
    }
    if show {
        let _ = shell::come_to(handle, app, out.page);
    } else {
        shell::tell(handle);
    }
    // (Last: hidden first, it would leave the front to some other program for a moment.)
    if let Some(w) = w {
        let _ = w.hide();
        gone(w);
    }
}

// ------------------------------------------------------------ how they stand

/// Something happened to one of the windows (on the main thread, from the app's handler, after
/// it did its own part).
pub fn heard<R: Runtime>(handle: &AppHandle<R>, label: &str, event: &WindowEvent) {
    let app = handle.state::<Arc<AppState>>();
    // (Not an earlier one's that's going, nor one's that's still being made.)
    if !app.shown.outs.is_made(label) {
        return;
    }
    match event {
        WindowEvent::Focused(on) => {
            app.shown.outs.focus(label, *on);
            if let Some(w) = window(handle, &app, label) {
                if *on {
                    lift(&app, label, &w);
                }
                tell_one(handle, &app, label, &w);
            }
        }
        WindowEvent::Resized(_) => {
            if let Some(w) = window(handle, &app, label) {
                tell_one(handle, &app, label, &w);
            }
        }
        // By something else than this: its page isn't lost with it.
        WindowEvent::Destroyed => finish(handle, &app, label, None, false),
        _ => {}
    }
}

/// The window has moved (None: it's nowhere to be seen).
pub fn moved(app: &AppState, label: &str, place: Option<Placement>) {
    app.shown.outs.moved(label, place);
}

/// Tells a window's page how the window stands, if that changed, and then what was waiting
/// for it. The gates (`Shown::page_showing`) go by it before the page hears of it.
fn tell_one<R: Runtime>(handle: &AppHandle<R>, app: &AppState, label: &str, w: &WebviewWindow<R>) {
    // The window first, then any lock.
    let up = showing(w);
    let maximized = w.is_maximized().unwrap_or(false);
    app.shown.outs.moved(label, if up { shell::covers(&w.as_ref().window()) } else { None });
    if let Some(now) = app.shown.outs.set_up(label, up, maximized, app.shown.pinned()) {
        let _ = handle.emit_to(label, "popout-state", now);
    }
    deliver(handle, app, label);
}

/// Tells the page in this window what's waiting for it, if it can be seen and listens.
pub fn deliver<R: Runtime>(handle: &AppHandle<R>, app: &AppState, label: &str) {
    for word in app.shown.outs.due(label) {
        let _ = handle.emit_to(label, word.event, word.payload);
    }
}

/// Once a second, on the main thread: whatever changed without a word is caught up with, and
/// what's been waited for long enough isn't any longer.
pub fn tick<R: Runtime>(handle: &AppHandle<R>) {
    let app = handle.state::<Arc<AppState>>();
    if app.shown.outs.none() {
        return;
    }
    for label in app.shown.outs.late(DRAWN_IN) {
        show(handle, &app, &label, true);
    }
    for (label, show) in app.shown.outs.unanswered(ANSWER_IN) {
        finish(handle, &app, &label, None, show);
    }
    each(handle, &app, |label, w| {
        hold(&app, label, w);
        tell_one(handle, &app, label, w);
    });
}

// ------------------------------------------------------------ living with the game

/// As the launcher's (`shell::lift`): in front over the game, it's over the overlay too.
fn lift<R: Runtime>(app: &AppState, label: &str, w: &WebviewWindow<R>) {
    if !app.shown.pinned() && app.hud_shown.load(Ordering::SeqCst) && app.shown.outs.lift(label) {
        let _ = w.set_always_on_top(true);
    }
}

fn on_main<R: Runtime>(handle: &AppHandle<R>, act: impl FnOnce(&AppHandle<R>, &AppState) + Send + 'static) {
    let own = handle.clone();
    let _ = handle.run_on_main_thread(move || act(&own, &own.state::<Arc<AppState>>()));
}

/// The game is in front again, or the overlay gone (from `shell::lower`, many times a second):
/// what was only lifted goes behind what's in front.
pub fn lower<R: Runtime>(handle: &AppHandle<R>) {
    if handle.state::<Arc<AppState>>().shown.outs.lifted.load(Ordering::SeqCst) == 0 {
        return;
    }
    on_main(handle, |handle, app| {
        each(handle, app, |label, w| {
            // (Brought up since the game was last seen in front: it stays.)
            if style::in_front(w) || !app.shown.outs.unlift(label) {
                return;
            }
            if !app.shown.pinned() {
                let _ = w.set_always_on_top(false);
                style::behind_front(w);
            }
        });
    });
}

/// The launcher is kept on top, or not any more: so are these.
pub fn pin<R: Runtime>(handle: &AppHandle<R>, app: &AppState, on: bool) {
    each(handle, app, |label, w| {
        let _ = w.set_always_on_top(on);
        app.shown.outs.unlift(label);
        if showing(w) && style::in_front(w) {
            lift(app, label, w);
        }
        tell_one(handle, app, label, w);
    });
}

/// The overlay has just come up (after the launcher has seen to itself): whatever is in front
/// or kept on top goes over it again, and what's in front over the rest.
pub fn over_the_overlay<R: Runtime>(handle: &AppHandle<R>) {
    on_main(handle, |handle, app| {
        if app.shown.outs.none() {
            return;
        }
        let pinned = app.shown.pinned();
        each(handle, app, |label, w| {
            if showing(w) && (pinned || style::in_front(w)) {
                lift(app, label, w);
                style::to_top(w);
            }
        });
        let front = |w: &WebviewWindow<R>| {
            if style::in_front(w) {
                style::to_top(w);
            }
        };
        each(handle, app, |_, w| front(w));
        if let Some(w) = handle.get_webview_window(LAUNCHER) {
            front(&w);
        }
    });
}

/// The widgets are being arranged: a window lying over the game is put away.
pub fn make_way<R: Runtime>(handle: &AppHandle<R>) {
    on_main(handle, |handle, app| {
        each(handle, app, |label, w| {
            if app.hud_shown.load(Ordering::SeqCst) && in_sight(app, label, w) && !shell::clear_of_the_game(handle, w) {
                let _ = w.minimize();
                tell_one(handle, app, label, w);
            }
        });
    });
}

/// The window can really be seen, as `shell::in_sight` has it for the launcher.
fn in_sight<R: Runtime>(app: &AppState, label: &str, w: &WebviewWindow<R>) -> bool {
    showing(w) && (app.shown.pinned() || app.shown.outs.is_lifted(label) || style::in_front(w) || style::uncovered(w))
}

/// The page can really be seen in a window of its own.
pub fn seen<R: Runtime>(handle: &AppHandle<R>, app: &AppState, page: Page) -> bool {
    app.shown.outs.page_up(page) && app.shown.outs.labels_of(|o| o.page == page).iter().any(|label| window(handle, app, label).is_some_and(|w| in_sight(app, label, &w)))
}

// ------------------------------------------------------------ ways to one

/// Brings a window to the front: back from the taskbar, and into sight if its screen is gone.
/// (One that hasn't come up yet does so in front by itself; one on its way out goes, and its
/// page comes up in the launcher.)
pub fn forward<R: Runtime>(handle: &AppHandle<R>, app: &AppState, label: &str) {
    if app.shown.outs.comes_back(label) || !app.shown.outs.is_shown(label) {
        return;
    }
    let Some(w) = window(handle, app, label) else { return };
    let _ = w.show();
    let _ = w.unminimize();
    if !w.is_maximized().unwrap_or(false) && !placement::on_a_screen(&w) {
        put_in_place(handle, app, &w, label);
    }
    lift(app, label, &w);
    let _ = w.set_focus();
    tell_one(handle, app, label, &w);
}

/// A link to a page that's in this window, with what it's to show: as `shell::open` is for the
/// launcher. From the overlay again, with the same to show and that in sight, it's put away.
pub fn open<R: Runtime>(handle: &AppHandle<R>, app: &AppState, from: &str, label: &str, word: Option<Word>, same: bool) -> Result<(), String> {
    if from == hud::HUD && same {
        if let Some(w) = window(handle, app, label).filter(|w| in_sight(app, label, w)) {
            w.minimize().map_err(|e| e.to_string())?;
            tell_one(handle, app, label, &w);
            return Ok(());
        }
    }
    if let Some(word) = word {
        let _ = app.shown.outs.keep(label, word);
    }
    forward(handle, app, label);
    Ok(())
}

/// Puts a page in a window of its own, with where it was in the launcher (`carried`, see
/// ui/carry.js); one that is in one already comes forward. The inspect page stays, and a new
/// window is on who it's on. The window comes up a moment after this has answered.
#[tauri::command]
pub fn pop_out(handle: AppHandle, app: State<'_, Arc<AppState>>, page: Page, carried: Option<Keys>) -> Result<(), String> {
    if page.own() {
        return Err(format!("{} stays in the launcher", page.title()));
    }
    let carried = tidied(carried.unwrap_or_default());
    if page == Page::Inspect {
        return inspect::open_window(&handle, &app, None, carried);
    }
    let label = label(page, 0);
    if app.shown.outs.holds(page) {
        forward(&handle, &app, &label);
        return Ok(());
    }
    let was = app.shown.current();
    let words = app.shown.leave(page, shell::kept(&app));
    let turned = (was == page).then(|| app.shown.current());
    let Some(id) = app.shown.outs.claim(page, 0, carried, words, turned) else { return Ok(()) };
    shell::tell(&handle);
    shell::remember(&app);
    make(&handle, &app, label, id);
    Ok(())
}

/// Has a page that's in a window of its own come back to the launcher, and shows it there.
#[tauri::command]
pub fn put_page_back(handle: AppHandle, app: State<'_, Arc<AppState>>, page: Page) {
    // (On its way already: it's shown once its page has said where it was.)
    let label = label(page, 0);
    if app.shown.outs.holds(page) && !app.shown.outs.comes_back(&label) {
        ask_to_go(&handle, &app, &label, true);
    }
}

/// Which page the asking window is for, and where that was.
#[tauri::command]
pub fn popout_state(app: State<'_, Arc<AppState>>, from: WebviewWindow) -> Result<PopoutStart, String> {
    app.shown.outs.start(from.label(), app.shown.pinned()).ok_or_else(|| "this window isn't a page's".into())
}

/// The asking window has its colours and its page's frame: it can be seen.
#[tauri::command]
pub fn popout_drawn(handle: AppHandle, app: State<'_, Arc<AppState>>, from: WebviewWindow) {
    app.shown.outs.drawn(from.label());
    show(&handle, &app, from.label(), false);
}

/// The asking window goes, and its page is the launcher's again, with where it is now
/// (`carried`). `show`: the launcher comes up on it.
#[tauri::command]
pub fn put_back(handle: AppHandle, app: State<'_, Arc<AppState>>, from: WebviewWindow, carried: Option<Keys>, show: bool) {
    // (Not an earlier window's word for the one that has its label by now.)
    if app.shown.outs.is_made(from.label()) {
        finish(&handle, &app, from.label(), Some(tidied(carried.unwrap_or_default())), show);
    }
}

#[cfg(test)]
impl Outs {
    /// A window's whole way to being up with its page ready, as it goes when nothing's in the
    /// way (for the other parts' tests too).
    pub(crate) fn see(&self, label: &str, id: u32) {
        assert!(self.begins(label, id));
        let load = self.start(label, false).unwrap().load;
        self.drawn(label);
        assert!(self.made(label, id) && self.comes_up(label, false));
        self.stand(label, true);
        assert!(self.report(label, parse(label).unwrap().0, load));
    }

    pub(crate) fn stand(&self, label: &str, up: bool) {
        self.set_up(label, up, false, false);
    }

    /// What the window's page is told now.
    pub(crate) fn hears(&self, label: &str) -> Vec<Word> {
        self.due(label)
    }

    /// The window goes: what was still waiting for its page.
    pub(crate) fn close(&self, label: &str) -> Vec<Word> {
        self.remove(label).unwrap().waiting
    }

    pub(crate) fn put_at(&self, label: &str, place: Placement) {
        self.moved(label, Some(place));
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::Value;

    fn framed() -> impl Iterator<Item = Page> {
        Page::ALL.into_iter().filter(|p| !p.own())
    }

    fn none() -> Keys {
        Keys::new()
    }

    fn claim(outs: &Outs, page: Page, slot: u8) -> u32 {
        outs.claim(page, slot, none(), Vec::new(), None).unwrap()
    }

    #[test]
    fn a_label_says_whose_window_it_is() {
        let mut all = Vec::new();
        for page in framed().filter(|p| *p != Page::Inspect) {
            let label = label(page, 0);
            assert_eq!(label, format!("pop-{}", serde_json::to_value(page).unwrap().as_str().unwrap()));
            assert_eq!(parse(&label), Some((page, 0)));
            all.push(label);
        }
        for slot in 1..=INSPECTS {
            let label = label(Page::Inspect, slot);
            assert_eq!((label.as_str(), parse(&label)), (format!("pop-inspect-{slot}").as_str(), Some((Page::Inspect, slot))));
            all.push(label);
        }
        all.sort();
        all.dedup();
        assert_eq!(all.len(), 13 + 6);
        for not in ["launcher", "hud", "blackmarket", "history", "pop-", "pop-inspect", "pop-inspect-", "pop-inspect-0", "pop-inspect-7", "pop-inspect-02", "pop-inspect-1x", "pop-home", "pop-widgets", "pop-themes", "pop-history-1", "plate-0"] {
            assert_eq!(parse(not), None, "{not}");
            assert!(!is(not));
        }
    }

    /// The window's own title and its strip's are the menu's word for the page.
    #[test]
    fn a_window_is_called_what_the_menu_calls_its_page() {
        let html = include_str!("../ui/shell.html");
        for page in Page::ALL {
            let entry = html.split(&format!("data-page=\"{}\"", page.name())).nth(1).unwrap().split("</button>").next().unwrap();
            let word = entry.split("<span class=\"label\">").nth(1).unwrap().split("</span>").next().unwrap();
            assert_eq!(word.replace("&amp;", "&"), page.title());
        }
    }

    #[test]
    fn a_page_is_out_from_being_asked_for_till_it_goes() {
        let outs = Outs::default();
        assert!(outs.none() && outs.out_pages().is_empty() && outs.inspects() == 0);
        let id = claim(&outs, Page::Market, 0);
        // (Never a number a frame in the launcher has.)
        assert!(id > 1_000_000);
        assert!(outs.holds(Page::Market) && !outs.page_up(Page::Market) && !outs.none());
        assert_eq!(outs.claim(Page::Market, 0, none(), Vec::new(), None), None);
        claim(&outs, Page::History, 0);
        // The inspect page never is, whatever windows it has.
        claim(&outs, Page::Inspect, 1);
        assert!(!outs.holds(Page::Inspect));
        assert_eq!((outs.out_pages(), outs.inspects()), (vec![Page::History, Page::Market], 1));
        outs.see("pop-market", id);
        assert!(outs.page_up(Page::Market) && !outs.page_up(Page::History));
        outs.stand("pop-market", false);
        assert!(!outs.page_up(Page::Market) && outs.holds(Page::Market));
        outs.stand("pop-market", true);
        assert!(outs.remove("pop-market").is_some());
        assert!(!outs.holds(Page::Market) && !outs.page_up(Page::Market));
        outs.close("pop-history");
        outs.close("pop-inspect-1");
        assert!(outs.none());
    }

    #[test]
    fn there_are_six_inspect_windows_and_a_number_is_used_again() {
        let outs = Outs::default();
        for slot in 1..=INSPECTS {
            assert_eq!(outs.free_slot(), Some(slot));
            claim(&outs, Page::Inspect, slot);
        }
        assert_eq!((outs.free_slot(), outs.inspects()), (None, 6));
        outs.close("pop-inspect-5");
        outs.close("pop-inspect-3");
        assert_eq!((outs.free_slot(), outs.inspects()), (Some(3), 4));
        // One that can be seen is enough for the page to be asked things for; only then.
        let id = claim(&outs, Page::Inspect, 3);
        outs.see("pop-inspect-3", id);
        assert!(outs.page_up(Page::Inspect));
        outs.close("pop-inspect-3");
        assert!(!outs.page_up(Page::Inspect));
    }

    /// What's for one of them is told to that one only, and nothing to one that's away.
    #[test]
    fn two_inspect_windows_each_hear_their_own() {
        let outs = Outs::default();
        for slot in [1, 2] {
            let id = claim(&outs, Page::Inspect, slot);
            outs.see(&label(Page::Inspect, slot), id);
        }
        let word = |n: u32| Word::new("inspect-select", n);
        assert_eq!(outs.keep("pop-inspect-2", word(2)), None);
        assert!(outs.waits("pop-inspect-2", "inspect-select") && !outs.waits("pop-inspect-1", "inspect-select"));
        assert!(outs.due("pop-inspect-1").is_empty());
        assert_eq!(outs.due("pop-inspect-2"), [word(2)]);
        assert!(outs.due("pop-inspect-2").is_empty());
        outs.stand("pop-inspect-1", false);
        outs.keep("pop-inspect-1", word(1));
        assert!(outs.due("pop-inspect-1").is_empty());
        outs.told("pop-inspect-1", "inspect-select");
        outs.stand("pop-inspect-1", true);
        assert!(outs.due("pop-inspect-1").is_empty());
        // For a window that isn't there it's given back.
        assert_eq!(outs.keep("pop-inspect-3", word(3)), Some(word(3)));
    }

    /// The window and its page's word that it's drawn come in either order; it comes up once.
    #[test]
    fn it_comes_up_once_its_there_and_drawn() {
        let outs = Outs::default();
        let l = "pop-history";
        let id = claim(&outs, Page::History, 0);
        assert!(outs.begins(l, id));
        outs.drawn(l);
        assert!(!outs.comes_up(l, false));
        assert!(outs.made(l, id) && outs.comes_up(l, false) && !outs.comes_up(l, false));
        outs.close(l);
        let id = claim(&outs, Page::History, 0);
        assert!(outs.begins(l, id) && outs.made(l, id) && !outs.comes_up(l, false) && !outs.is_shown(l));
        // Its page has gone wrong and never says so: it comes up all the same, in time.
        assert!(outs.late(Duration::from_secs(60)).is_empty());
        assert_eq!(outs.late(Duration::ZERO), [l]);
        assert!(outs.comes_up(l, true) && outs.is_shown(l) && outs.late(Duration::ZERO).is_empty());
        outs.drawn(l);
        assert!(!outs.comes_up(l, false));
    }

    /// Closed while it's being made, and asked for again at once: what was made for the first
    /// asking is no use, and an earlier window's page has nothing of the new one's.
    #[test]
    fn a_window_made_for_nothing_is_told_from_one_thats_wanted() {
        let outs = Outs::default();
        let l = "pop-history";
        let first = claim(&outs, Page::History, 0);
        assert!(outs.begins(l, first));
        assert!(outs.remove(l).is_some() && outs.remove(l).is_none());
        assert!(!outs.made(l, first) && !outs.begins(l, first));
        assert_eq!(outs.stands_for(l, first), None);
        let carried = Keys::from([("history-tab".to_string(), "raids".to_string())]);
        let second = outs.claim(Page::History, 0, carried.clone(), Vec::new(), Some(Page::Home)).unwrap();
        assert_ne!(first, second);
        // The first is made only now, and its page still asks.
        assert!(!outs.made(l, first) && !outs.is_made(l));
        assert_eq!(outs.start(l, false), None);
        outs.drawn(l);
        assert!(outs.begins(l, second) && outs.made(l, second) && !outs.comes_up(l, false));
        assert_eq!(outs.stands_for(l, second), Some(Some(Page::Home)));
        assert_eq!(outs.start(l, false).unwrap().carried, carried);
        assert_eq!(outs.start("pop-market", false), None);
    }

    #[test]
    fn a_page_is_told_where_it_was_once() {
        let outs = Outs::default();
        let l = "pop-inspect-2";
        let carried = Keys::from([("inspect-kept".to_string(), "{}".to_string())]);
        let id = outs.claim(Page::Inspect, 2, carried, Vec::new(), None).unwrap();
        assert!(outs.begins(l, id));
        let start = outs.start(l, true).unwrap();
        assert_eq!(
            serde_json::to_value(&start).unwrap(),
            json!({
                "page": "inspect", "name": "Inspect", "slot": 2, "load": id, "carried": { "inspect-kept": "{}" },
                "state": { "showing": false, "focused": false, "maximized": false, "on_top": true }
            })
        );
        assert!(!outs.report(l, Page::Market, start.load) && !outs.report(l, Page::Inspect, start.load + 1));
        assert!(outs.report(l, Page::Inspect, start.load));
        // Loaded anew: another number, and not ready till it says so by that.
        let again = outs.start(l, true).unwrap();
        assert!(again.carried.is_empty() && again.load != start.load);
        outs.stand(l, true);
        outs.keep(l, Word::new("inspect-select", 1));
        assert!(!outs.report(l, Page::Inspect, start.load) && outs.due(l).is_empty());
        assert!(outs.report(l, Page::Inspect, again.load) && outs.due(l).len() == 1);
    }

    #[test]
    fn its_told_how_it_stands_when_that_changes() {
        let outs = Outs::default();
        let l = "pop-history";
        let id = claim(&outs, Page::History, 0);
        outs.see(l, id);
        let state = |showing, focused, maximized, on_top| Some(PopoutState { showing, focused, maximized, on_top });
        assert_eq!(outs.set_up(l, true, false, false), None);
        assert_eq!(outs.set_up(l, true, true, false), state(true, false, true, false));
        outs.focus(l, true);
        assert_eq!(outs.set_up(l, true, false, true), state(true, true, false, true));
        // Out of sight it has no focus either.
        assert_eq!(outs.set_up(l, false, false, true), state(false, false, false, true));
        assert_eq!(outs.set_up(l, false, false, true), None);
        assert_eq!(serde_json::to_value(PopoutState::default()).unwrap(), json!({ "showing": false, "focused": false, "maximized": false, "on_top": false }));
        // Asked who it is, it's told once more after the answer.
        outs.start(l, true);
        assert_eq!(outs.set_up(l, false, false, true), state(false, false, false, true));
    }

    #[test]
    fn its_asked_where_it_is_before_it_goes_and_goes_without_an_answer() {
        let outs = Outs::default();
        let l = "pop-history";
        assert_eq!(outs.ask(l, true), None);
        // Not drawn yet, there's nobody to ask.
        let id = claim(&outs, Page::History, 0);
        assert_eq!(outs.ask(l, true), Some(Asked::Now));
        outs.see(l, id);
        assert!(outs.unanswered(Duration::ZERO).is_empty());
        assert_eq!(outs.ask(l, true), Some(Asked::Page));
        assert!(outs.unanswered(Duration::from_secs(60)).is_empty());
        assert_eq!(outs.unanswered(Duration::ZERO), [(l.to_string(), true)]);
        // Closed again meanwhile: at once.
        assert_eq!(outs.ask(l, false), Some(Asked::Now));
    }

    /// Its page has said where it is by then: what it's told after that would go with it.
    #[test]
    fn a_window_on_its_way_out_is_told_nothing_more() {
        let outs = Outs::default();
        let l = "pop-legions";
        let id = claim(&outs, Page::Legions, 0);
        outs.see(l, id);
        assert!(outs.stays(l) && !outs.stays("pop-history"));
        outs.keep(l, Word::new("legions-open", 1));
        assert_eq!(outs.due(l).len(), 1);
        assert_eq!(outs.ask(l, false), Some(Asked::Page));
        outs.keep(l, Word::new("legions-open", 2));
        assert!(outs.due(l).is_empty() && !outs.stays(l));
        // It's there for the launcher.
        assert_eq!(outs.close(l), [Word::new("legions-open", 2)]);
    }

    /// Closed, and then asked for by a link before it has gone: its page is shown in the
    /// launcher, not lost with the window.
    #[test]
    fn asked_for_on_its_way_out_its_page_is_shown() {
        let outs = Outs::default();
        let l = "pop-history";
        assert!(!outs.comes_back(l));
        let id = claim(&outs, Page::History, 0);
        outs.see(l, id);
        assert!(!outs.comes_back(l));
        outs.ask(l, false);
        assert_eq!(outs.unanswered(Duration::ZERO), [(l.to_string(), false)]);
        assert!(outs.comes_back(l));
        assert_eq!(outs.unanswered(Duration::ZERO), [(l.to_string(), true)]);
        assert_eq!(outs.remove(l).unwrap().going.map(|(_, show)| show), Some(true));
    }

    /// Tauri knows of a window only once it's built: another by the same label, asked for in
    /// that time, has to wait for it, though the first isn't wanted any more.
    #[test]
    fn a_window_is_known_to_be_built_till_it_is() {
        let outs = Outs::default();
        let l = "pop-history";
        let first = claim(&outs, Page::History, 0);
        assert!(!outs.is_building(l) && outs.begins(l, first) && outs.is_building(l));
        // Closed meanwhile, and asked for again.
        outs.close(l);
        let second = claim(&outs, Page::History, 0);
        assert!(outs.is_building(l) && !outs.is_building("pop-market"));
        // One that isn't wanted isn't begun.
        assert!(!outs.begins("pop-market", second) && !outs.is_building("pop-market"));
        outs.built(l);
        assert!(!outs.is_building(l) && !outs.begins(l, first) && !outs.is_building(l));
        assert!(outs.begins(l, second) && outs.is_building(l));
        let code = include_str!("popout.rs").replace("\r\n", "\n");
        let made = code.split("pub(crate) fn make<").nth(1).unwrap().split("\n}\n").next().unwrap();
        let at = |what: &str| made.find(what).unwrap_or_else(|| panic!("{what}"));
        assert!(at("outs.is_building(&its) || own.get_webview_window(&its).is_some()") < at("if taken() {") && at("if taken() {") < at("outs.begins(&its, id)"));
        assert!(at("outs.begins(&its, id)") < at(".build();\n        outs.built(&its);"));
    }

    /// The window library gives a window its size again with each new least one: one that fills
    /// the screen would come back from that, and one that's minimised take that size.
    #[test]
    fn the_smallest_size_is_set_only_where_that_does_nothing_else() {
        let outs = Outs::default();
        let l = "pop-history";
        claim(&outs, Page::History, 0);
        assert!(outs.held_to(l, Some((660.0, 500.0))) && !outs.held_to(l, Some((660.0, 500.0))));
        assert!(outs.held_to(l, Some((849.0, 643.0))) && outs.held_to(l, None) && !outs.held_to(l, None));
        assert!(!outs.held_to("pop-market", None));
        let text = include_str!("popout.rs").replace("\r\n", "\n");
        let code = text.split("\n#[cfg(test)]\n").next().unwrap();
        assert_eq!(code.matches(".set_min_size(").count(), 2);
        let hold = code.split("fn hold<").nth(1).unwrap().split("\n}\n").next().unwrap();
        let guard = hold.find("if w.is_minimized().unwrap_or(false) || shell::filling(&w.as_ref().window()) || style::being_moved(w) {\n        return;").unwrap();
        assert!(guard < hold.find(".set_min_size(").unwrap());
    }

    /// No window is made larger than its screen by the least it can be, whatever the text's
    /// size and the screen's scale.
    #[test]
    fn a_window_can_always_be_made_to_fit_its_screen() {
        // 1920 x 1080 at 100% and at 150%, 1366 x 768, and 3840 x 2160 at 200%, less taskbars.
        for (w, h, scale) in [(1920, 1032, 1.0), (1920, 1008, 1.5), (1366, 720, 1.0), (3840, 2064, 2.0)] {
            let room = (f64::from(w) / scale, f64::from(h) / scale);
            for page in framed() {
                for text in 10..=18 {
                    let least = least_in(page, text, room);
                    assert!(least.0 * scale <= f64::from(w) && least.1 * scale <= f64::from(h), "{page:?} at {text} on {w} x {h}");
                    // With room for it, it's the page's own.
                    let own = least_for(page, text);
                    if own.0 <= room.0 && own.1 <= room.1 {
                        assert_eq!(least, own);
                    }
                }
            }
        }
        assert_eq!(least_in(Page::Battles, 18, (1280.0, 672.0)), (926.0, 672.0));
        assert_eq!(least_in(Page::Battles, 14, (1280.0, 672.0)), (720.0, 560.0));
    }

    /// A page's first window is wholly on the launcher's screen and no smaller than it may be
    /// there, beside the launcher or with that away; and so is one left at a size its screen
    /// hasn't room for. The least it can be never makes it larger again.
    #[test]
    fn a_first_window_fits_beside_the_launcher_at_every_scale() {
        for (w, h, scale) in [(2560, 1392, 1.0), (1920, 1032, 1.0), (1920, 1008, 1.5), (3840, 2088, 1.5), (3840, 2064, 2.0), (1366, 720, 1.0)] {
            let area = Rect::new(-1920, 40, w, h);
            let room = (f64::from(w) / scale, f64::from(h) / scale);
            // (The launcher at its size there or all there is, in the middle and in a corner.)
            let its = (((1280.0 * scale) as i32).min(w), ((780.0 * scale) as i32).min(h));
            let middle = Rect::new(area.x + (w - its.0) / 2, area.y + (h - its.1) / 2, its.0, its.1);
            for launcher in [Some(middle), Some(Rect::new(area.x, area.y, its.0, its.1)), None] {
                for page in framed() {
                    for text in [10, 14, 18] {
                        let (first, least) = (first_for(page, text), least_for(page, text));
                        for size in [((first.0 * scale) as i32, (first.1 * scale) as i32), (5000, 3000)] {
                            let r = crate::settings::beside_or_middle(area, scale, launcher, size, least, &SIDES);
                            assert!(r.inside(&area), "{page:?} at {text} on {w} x {h} at {scale}: {r:?}");
                            let held = least_in(page, text, room);
                            assert!(f64::from(r.w) + 1.0 >= held.0 * scale && f64::from(r.h) + 1.0 >= held.1 * scale, "{page:?} at {text} on {w} x {h} at {scale}: {r:?}, {held:?}");
                        }
                    }
                }
            }
        }
    }

    /// The scripts a page loads, by its html.
    fn scripts(html: &str) -> Vec<String> {
        let ui = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("ui");
        let read = |name: &str| std::fs::read_to_string(ui.join(name)).unwrap_or_else(|e| panic!("{name}: {e}"));
        read(html).split("<script src=\"").skip(1).map(|s| read(s.split('"').next().unwrap())).collect()
    }

    /// What a script names as it does something: `invoke("name"`, `listen("name"`.
    fn named<'a>(script: &'a str, does: &'a str) -> impl Iterator<Item = &'a str> {
        script.split(does).skip(1).filter_map(|s| s.split('"').next()).filter(|n| !n.is_empty() && n.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b"-_".contains(&b)))
    }

    /// The launcher and a page's window listen as themselves: what's said to the overlay only,
    /// they never hear (the Widgets page didn't hear of a widget turned on over the game). And
    /// what they ask for is there.
    #[test]
    fn the_pages_and_the_app_speak_of_the_same_things() {
        let mut rust = String::new();
        for file in std::fs::read_dir(concat!(env!("CARGO_MANIFEST_DIR"), "/src")).unwrap() {
            rust += &std::fs::read_to_string(file.unwrap().path()).unwrap();
        }
        let overlays: Vec<&str> = ["emit_to(HUD, \"", "emit_to(hud::HUD, \"", "emit_to(crate::hud::HUD, \""].into_iter().flat_map(|to| named(&rust, to)).collect();
        assert!(overlays.contains(&"meter-changed") && overlays.len() >= 5, "{overlays:?}");
        let commands = include_str!("main.rs").split("generate_handler![").nth(1).unwrap().split("])").next().unwrap();
        let commands: BTreeSet<&str> = commands.split(',').filter_map(|c| c.trim().rsplit("::").next()).collect();
        let mut htmls: Vec<String> = framed().map(|p| format!("{}.html", p.name())).collect();
        htmls.extend(["shell.html".into(), "popout.html".into()]);
        let (mut asked, mut heard) = (0, 0);
        for html in htmls {
            for script in scripts(&html) {
                for event in named(&script, "listen(\"") {
                    assert!(!overlays.contains(&event), "{html} listens for {event}, which only the overlay is told");
                    assert!(rust.contains(&format!("\"{event}\"")), "{html} listens for {event}, which nobody says");
                    heard += 1;
                }
                for command in named(&script, "invoke(\"") {
                    assert!(commands.contains(command), "{html} asks for {command}, which there isn't");
                    asked += 1;
                }
            }
        }
        assert!(asked > 100 && heard > 30, "{asked} {heard}");
    }

    #[test]
    fn each_window_is_lifted_by_itself() {
        let outs = Outs::default();
        claim(&outs, Page::History, 0);
        claim(&outs, Page::Market, 0);
        assert!(outs.lift("pop-history") && !outs.lift("pop-history"));
        assert_eq!((outs.lifted.load(Ordering::SeqCst), outs.is_lifted("pop-history"), outs.is_lifted("pop-market")), (1, true, false));
        assert!(!outs.unlift("pop-market") && outs.unlift("pop-history") && !outs.unlift("pop-history"));
        assert!(outs.lift("pop-market"));
        outs.close("pop-market");
        assert_eq!(outs.lifted.load(Ordering::SeqCst), 0);
        assert!(!outs.lift("pop-market"));
    }

    #[test]
    fn six_windows_on_one_screen_never_lie_on_each_other() {
        // (A large screen, a small one right of it, one with a window as large as itself, and
        // one that's only wide enough.)
        for (area, base) in [
            (Rect::new(0, 0, 2560, 1392), Rect::new(300, 200, 1000, 760)),
            (Rect::new(0, 0, 2560, 1392), Rect::new(1540, 620, 1000, 760)),
            (Rect::new(2560, -200, 1366, 720), Rect::new(2600, -200, 1000, 760)),
            (Rect::new(0, 0, 1366, 720), Rect::new(0, 0, 1366, 720)),
            (Rect::new(0, 0, 1100, 1900), Rect::new(50, 1100, 1090, 760)),
        ] {
            let by = 32;
            let mut taken = vec![crate::layout::keep_inside(base, area)];
            while taken.len() < usize::from(INSPECTS) {
                // (Each from the lowest there is, as they come.)
                let next = free_step(&taken, taken[0], area, by);
                assert!(next.inside(&area), "{next:?} in {area:?}");
                assert!(!taken.iter().any(|t| close_by((t.x, t.y), (next.x, next.y), by)), "{next:?} on one of {taken:?}");
                assert!(next.w >= 600 && next.h >= 400, "{next:?}");
                taken.push(next);
            }
        }
        // Down and right of it, at its size, past the ones there are.
        let area = Rect::new(0, 0, 2560, 1392);
        let base = Rect::new(300, 200, 1000, 760);
        assert_eq!(free_step(&[base], base, area, 32), Rect::new(332, 232, 1000, 760));
        assert_eq!(free_step(&[base, Rect::new(335, 230, 900, 700)], base, area, 32), Rect::new(364, 264, 1000, 760));
        // Past the edge: from the screen's top left.
        assert_eq!(free_step(&[], Rect::new(1550, 620, 1000, 760), area, 32), Rect::new(0, 0, 1000, 760));
    }

    #[test]
    fn the_smallest_size_goes_by_the_text() {
        assert_eq!(least_for(Page::History, 14), (660.0, 500.0));
        assert_eq!(least_for(Page::History, 10), (660.0, 500.0));
        assert_eq!(least_for(Page::History, 18), (849.0, 643.0));
        assert_eq!(least_for(Page::Inspect, 14), (720.0, 580.0));
        for page in framed() {
            let (first, least) = sizes(page);
            assert!(first.0 >= least.0 && first.1 >= least.1 && least.0 >= 400.0 && least.1 >= 400.0, "{page:?}");
            // And at any size of text it opens no smaller than it may be.
            for text in 10..=18 {
                let (first, least) = (first_for(page, text), least_for(page, text));
                assert!(first.0 >= least.0 && first.1 >= least.1, "{page:?} at {text}");
            }
        }
    }

    #[test]
    fn whats_carried_is_kept_to_what_a_page_has() {
        let one = |k: &str, v: String| tidied(Keys::from([(k.to_string(), v)])).len();
        assert_eq!((one("history-tab", "raids".into()), one("map.picked", String::new())), (1, 1));
        assert_eq!((one("", "x".into()), one(&"k".repeat(65), "x".into()), one("a\u{7}b", "x".into())), (0, 0, 0));
        assert_eq!((one(&"k".repeat(64), "x".into()), one("k", "é".repeat(VALUE_MOST)), one("k", "x".repeat(VALUE_MOST + 1))), (1, 1, 0));
        let many: Keys = (0..100).map(|n| (format!("k{n}"), "x".to_string())).collect();
        assert_eq!(tidied(many).len(), KEYS_MOST);
    }

    /// A page in a window can't hide it, destroy it or keep it on top; and nothing of what
    /// these may do reaches another window.
    #[test]
    fn a_pages_window_may_do_no_more_than_it_needs() {
        let read = |text: &str| -> Value { serde_json::from_str(text).unwrap() };
        let own = read(include_str!("../capabilities/popout.json"));
        assert_eq!(own["windows"], json!(["pop-*"]));
        assert_eq!(
            own["permissions"],
            json!([
                "core:default",
                "core:window:allow-start-dragging",
                "core:window:allow-start-resize-dragging",
                "core:window:allow-close",
                "core:window:allow-minimize",
                "core:window:allow-toggle-maximize",
                "core:window:allow-set-title"
            ])
        );
        let others = [read(include_str!("../capabilities/default.json")), read(include_str!("../capabilities/small-window.json"))];
        for windows in others.iter().map(|c| c["windows"].as_array().unwrap()) {
            assert!(windows.iter().all(|w| !w.as_str().unwrap().contains(PREFIX) && !w.as_str().unwrap().contains('*')));
        }
        // None of them is declared: they'd be made as the app starts.
        let conf = read(include_str!("../tauri.conf.json"));
        assert!(conf["app"]["windows"].as_array().unwrap().iter().all(|w| !is(w["label"].as_str().unwrap())));
    }

    /// The ways this could stop the app for good, or make a window nobody asked for, read out
    /// of the source: no test can run them.
    #[test]
    fn a_window_is_built_and_destroyed_only_where_that_cant_hang() {
        let text = include_str!("popout.rs").replace("\r\n", "\n");
        let code = text.split("\n#[cfg(test)]\n").next().unwrap();
        let once = |what: &str| {
            assert_eq!(code.matches(what).count(), 1, "{what}");
            code.find(what).unwrap()
        };
        let (thread, built, end) = (once(".spawn(move || {"), once("WebviewWindowBuilder::new("), once("if started.is_err()"));
        assert!(thread < built && built < once(".build();") && once(".build();") < end);
        assert!(code[..once(".destroy()")].ends_with("spawn_blocking(move || {\n        let _ = w"));
        // A command of this kind would run beside the main thread, and find things half done.
        assert!(!code.contains("async fn "));
        // Each is told by its label: said to all, an inspect window would hear another's.
        assert!(!code.contains("handle.emit(") && code.contains("handle.emit_to("));
        // The records' lock is taken by the records alone.
        let after = code.split("// ------------------------------------------------------------ sizes and places").nth(1).unwrap();
        assert!(!after.contains("outs.inner"));

        let main = include_str!("main.rs").replace("\r\n", "\n");
        let setup = main.split(".setup(move |app| {").nth(1).unwrap().split(".on_window_event(").next().unwrap();
        assert!(setup.contains("shell::start(") && !setup.contains("popout"));
        for command in ["popout::pop_out", "popout::put_page_back", "popout::popout_state", "popout::popout_drawn", "popout::put_back", "settings::open_settings"] {
            assert!(main.contains(&format!("            {command},\n")), "{command}");
        }
    }
}
