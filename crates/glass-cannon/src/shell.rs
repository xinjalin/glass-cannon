//! The launcher's window and the page it shows.
//!
//! The app has one window with pages in it (`ui/shell.html`): its own ones (home, widgets,
//! themes) and the former windows', each in a frame made when it's first opened. Which page
//! shows is kept here and changed only here, because the app itself goes by it: what asks
//! another site for anything does so only while its page can be seen ([`Shown::page_showing`]).
//!
//! Ways to a page:
//! - [`visit_page`], the menu: the page as you left it;
//! - [`open`], a link with something to show (a fight, a person, a legion), from another
//!   page or from the overlay. What it's to show waits here until the page has reported that
//!   it's loaded and listening ([`page_ready`]);
//! - [`page_back`] (Esc in a page): where you came from.
//!
//! The launcher's page is told how things stand in one event, "shell-state" ([`ShellState`]):
//! whether its window can be seen (a hidden window's page still says it's visible), the page,
//! and which pages' frames to have. It draws what it's told and decides none of it.
//!
//! A page's commands that go online refuse while it can't be seen ([`Shown::must_show`]),
//! whatever the page itself does; and what they had yet to ask when it was left isn't asked
//! (each request looks again as its turn comes: connection.rs's `Still`). Whether there's a
//! newer release is no page's: it's asked as the launcher comes up, by update.rs.
//!
//! Closing the window ends the app, so while the overlay is on it's asked about first
//! ([`may_end`]), whatever closed it.
//!
//! A page in a frame can be put in a window of its own (popout.rs). While it's out it isn't the
//! launcher's: it has no frame here, every way to it goes to its window, and what it's told is
//! told there. The inspect page is the exception: it stays, and can have windows besides.
//!
//! Locks: [`Shown`]'s own is never held while a window is asked or told anything, an event is
//! sent, or another lock is taken. What touches the window runs on the main thread.

use std::collections::{BTreeMap, BTreeSet};
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use serde::{Deserialize, Deserializer, Serialize};
use serde_json::Value;
use tauri::{AppHandle, Emitter, LogicalSize, Manager, Monitor, PhysicalPosition, PhysicalSize, Runtime, State, WebviewWindow, Window, WindowEvent};

use crate::layout::{keep_inside, Rect};
use crate::placement::Placement;
use crate::settings::{fully_on_screen, outer_rect, showing, work_area};
use crate::{hud, lock, popout, AppState, LAUNCHER};

// ------------------------------------------------------------ the pages

/// The launcher's pages, by the names the menu has (and the frames' files).
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Page {
    #[default]
    Home,
    Analysis,
    History,
    Attempts,
    BossCasts,
    Inspect,
    Arcana,
    Collection,
    Checklist,
    PetMap,
    Legions,
    Battles,
    Market,
    BlackMarket,
    Widgets,
    Themes,
    Settings,
}

impl Page {
    /// In the order they're declared in: a page's place here is its number.
    pub const ALL: [Page; 17] = [
        Page::Home,
        Page::Analysis,
        Page::History,
        Page::Attempts,
        Page::BossCasts,
        Page::Inspect,
        Page::Arcana,
        Page::Collection,
        Page::Checklist,
        Page::PetMap,
        Page::Legions,
        Page::Battles,
        Page::Market,
        Page::BlackMarket,
        Page::Widgets,
        Page::Themes,
        Page::Settings,
    ];

    pub(crate) fn number(self) -> u32 {
        self as u32
    }

    /// What it's called: its name everywhere in the app (as serde has it), and the menu's word.
    fn words(self) -> (&'static str, &'static str) {
        match self {
            Page::Home => ("home", "Home"),
            Page::Analysis => ("analysis", "Analysis"),
            Page::History => ("history", "History"),
            Page::Attempts => ("attempts", "Attempts"),
            Page::BossCasts => ("bosscasts", "Boss casts"),
            Page::Inspect => ("inspect", "Inspect"),
            Page::Arcana => ("arcana", "Arcana"),
            Page::Collection => ("collection", "Collection"),
            Page::Checklist => ("checklist", "Checklist"),
            Page::PetMap => ("petmap", "Map & pets"),
            Page::Legions => ("legions", "Legions"),
            Page::Battles => ("battles", "Battles"),
            Page::Market => ("market", "Market"),
            Page::BlackMarket => ("blackmarket", "Black market"),
            Page::Widgets => ("widgets", "Widgets"),
            Page::Themes => ("themes", "Themes"),
            Page::Settings => ("settings", "Settings"),
        }
    }

    pub fn name(self) -> &'static str {
        self.words().0
    }

    /// What the menu calls it.
    pub fn title(self) -> &'static str {
        self.words().1
    }

    fn numbered(n: u32) -> Page {
        Page::ALL.get(n as usize).copied().unwrap_or(Page::Home)
    }

    /// Part of the launcher's own page: there from its start, never in a frame (nor in a
    /// window of its own).
    pub(crate) fn own(self) -> bool {
        matches!(self, Page::Home | Page::Widgets | Page::Themes)
    }

    /// Asks another site for something once it's seen. The app never starts on one: nothing
    /// is asked of anyone at start.
    pub fn goes_online(self) -> bool {
        matches!(self, Page::Inspect | Page::Arcana | Page::Legions | Page::Battles | Page::Market)
    }
}

/// The page as the settings have it. One this version doesn't know is home: a word it can't
/// read would otherwise lose every setting in the file.
pub fn page_read<'de, D: Deserializer<'de>>(from: D) -> Result<Page, D::Error> {
    Ok(serde_json::from_value(Value::deserialize(from)?).unwrap_or_default())
}

/// Something for a page: an event it listens for, and what goes with it.
#[derive(Debug, Clone, PartialEq)]
pub struct Word {
    pub(crate) event: &'static str,
    pub(crate) payload: Value,
}

impl Word {
    pub fn new(event: &'static str, payload: impl Serialize) -> Self {
        Self { event, payload: serde_json::to_value(payload).unwrap_or_default() }
    }
}

/// A page whose frame is there (or being made), and which making of it this is: what an
/// earlier frame of the same page still says is let be.
#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
pub struct Frame {
    page: Page,
    load: u32,
}

/// Where Esc goes.
#[derive(Debug, Clone, Copy, PartialEq)]
enum Step {
    Page(Page),
    /// The launcher was out of sight before: back is putting it away again.
    Away,
}

/// How many steps back are kept.
const TRAIL: usize = 20;
/// How many pages' frames stay beside the one shown; while the game's up, fewer.
const KEPT: usize = 2;
const KEPT_IN_GAME: usize = 1;

/// What a page's command answers when it would go online for a page nobody can see (the
/// pages know it by these words: it's to be asked again once the page shows).
pub const NOT_SHOWING: &str = "this page isn't showing";

/// The bit of [`Shown::now`] over the page's number: the window can be seen.
const UP: u32 = 1 << 16;

/// What the launcher shows.
pub struct Shown {
    /// The page's number, with [`UP`] while the window is up. One number, so that neither is
    /// ever read without the other.
    now: AtomicU32,
    /// Kept on top, as saved.
    pinned: AtomicBool,
    /// The menu is folded, as saved.
    menu_shut: AtomicBool,
    /// The pages in windows of their own. (It has a lock of its own, never taken with `inner`
    /// held.)
    pub(crate) outs: popout::Outs,
    inner: Mutex<Inner>,
}

#[derive(Default)]
struct Inner {
    trail: Vec<Step>,
    /// The frames there are, the one shown last at the end, and how many were ever made.
    frames: Vec<Frame>,
    loads: u32,
    /// The pages that have reported ready: a frame's until it goes.
    ready: BTreeSet<Page>,
    waiting: BTreeMap<Page, Vec<Word>>,
    /// Since when the question about closing stands.
    asked: Option<Instant>,
    /// Where the window is.
    place: Option<Placement>,
    /// What went wrong in pages as they loaded (kept for the page walk, see walk.rs).
    problems: Vec<(Page, String)>,
}

impl Default for Shown {
    fn default() -> Self {
        Self { now: AtomicU32::new(Page::Home.number()), pinned: AtomicBool::new(false), menu_shut: AtomicBool::new(false), outs: popout::Outs::default(), inner: Mutex::new(Inner::default()) }
    }
}

impl Shown {
    /// The page on the launcher, whether or not that can be seen.
    pub fn current(&self) -> Page {
        Page::numbered(self.now.load(Ordering::SeqCst) & !UP)
    }

    /// The page can be seen: the launcher is up, not minimised, and on it, or a window of the
    /// page's own is up. Takes no lock and asks no window, so any thread may ask at any time,
    /// holding anything.
    pub fn page_showing(&self, page: Page) -> bool {
        self.on_launcher(page) || self.outs.page_up(page)
    }

    /// The page can be seen on the launcher.
    fn on_launcher(&self, page: Page) -> bool {
        self.now.load(Ordering::SeqCst) == UP | page.number()
    }

    /// The same, for a command to go no further without it.
    pub fn must_show(&self, page: Page) -> Result<(), String> {
        if self.page_showing(page) {
            Ok(())
        } else {
            Err(NOT_SHOWING.into())
        }
    }

    /// The launcher can be seen, on whichever page.
    pub fn is_up(&self) -> bool {
        self.now.load(Ordering::SeqCst) & UP != 0
    }

    fn set_up(&self, up: bool) {
        if up {
            self.now.fetch_or(UP, Ordering::SeqCst);
        } else {
            self.now.fetch_and(!UP, Ordering::SeqCst);
            // The question about closing went with the window: the next close asks again.
            lock(&self.inner).asked = None;
        }
    }

    fn set_page(&self, page: Page) {
        // (Only ever changed on the main thread: nothing comes between the two.)
        let up = self.now.load(Ordering::SeqCst) & UP;
        self.now.store(up | page.number(), Ordering::SeqCst);
    }

    /// The page the app starts on, before anything has loaded.
    fn start_on(&self, page: Page, pinned: bool, menu_shut: bool) {
        self.pinned.store(pinned, Ordering::SeqCst);
        self.menu_shut.store(menu_shut, Ordering::SeqCst);
        self.set_page(page);
        lock(&self.inner).settle(page, KEPT);
    }

    /// The launcher's page is loading. Again, it has none of the frames there were. At the
    /// start, the one it starts with stands, by its number: it may have been told of that one
    /// already, and made it. (Its own pages are ready from its first answer on.)
    fn begin(&self) {
        let page = self.current();
        let mut s = lock(&self.inner);
        if s.ready.iter().any(|p| p.own()) {
            s.frames.clear();
            s.ready.clear();
        }
        s.asked = None;
        s.settle(page, KEPT);
    }

    /// Turns to a page. `away`: the launcher was out of sight, so back is there.
    fn turn(&self, page: Page, away: bool, kept: usize) {
        let was = self.current();
        {
            let mut s = lock(&self.inner);
            if away {
                s.trail = vec![Step::Away];
            } else if was != page {
                s.trail.push(Step::Page(was));
                let over = s.trail.len().saturating_sub(TRAIL);
                s.trail.drain(..over);
            }
            s.settle(page, kept);
        }
        self.set_page(page);
    }

    /// Goes back a step. None: there's nowhere to go back to.
    fn back(&self, kept: usize) -> Option<Step> {
        let was = self.current();
        let step = {
            let mut s = lock(&self.inner);
            let step = loop {
                match s.trail.pop()? {
                    Step::Page(p) if p == was || self.outs.holds(p) => {}
                    step => break step,
                }
            };
            if let Step::Page(p) = step {
                s.settle(p, kept);
            }
            step
        };
        if let Step::Page(p) = step {
            self.set_page(p);
        }
        Some(step)
    }

    /// The page goes into a window of its own: its frame goes, and so do the steps back to it.
    /// Was it the one shown, the launcher turns to the page before it, or home. Gives back what
    /// was waiting for it.
    pub(crate) fn leave(&self, page: Page, kept: usize) -> Vec<Word> {
        let was = self.current();
        let (to, words) = {
            let mut s = lock(&self.inner);
            s.drop_frame(page);
            s.trail.retain(|step| *step != Step::Page(page));
            let to = (was == page).then(|| match s.trail.pop() {
                Some(Step::Page(p)) => p,
                _ => {
                    s.trail.clear();
                    Page::Home
                }
            });
            // (A step to where it is by now is none.)
            while s.trail.last() == Some(&Step::Page(to.unwrap_or(was))) {
                s.trail.pop();
            }
            if let Some(to) = to {
                s.settle(to, kept);
            }
            (to, s.waiting.remove(&page).unwrap_or_default())
        };
        if let Some(to) = to {
            self.set_page(to);
        }
        words
    }

    /// The page's frame goes, for one made anew (what it's to show has changed under it).
    pub(crate) fn let_go(&self, page: Page) {
        let now = self.current();
        let mut s = lock(&self.inner);
        s.drop_frame(page);
        if now == page {
            s.settle(page, KEPT);
        }
    }

    /// Kept on top, as chosen (the pages' own windows go by it too).
    pub(crate) fn pinned(&self) -> bool {
        self.pinned.load(Ordering::SeqCst)
    }

    /// The page has its frame (what it had open is still there).
    #[cfg(test)]
    fn holds(&self, page: Page) -> bool {
        lock(&self.inner).frames.iter().any(|f| f.page == page)
    }

    /// A page has loaded and listens, or, said again later, something went wrong in it since.
    /// `load`: which making of its frame says so. False for a frame that's gone since.
    fn report(&self, page: Page, load: u32, problem: Option<String>) -> bool {
        let mut s = lock(&self.inner);
        if !page.own() && !s.frames.contains(&Frame { page, load }) {
            return false;
        }
        s.ready.insert(page);
        if let Some(problem) = problem {
            s.problems.push((page, problem));
        }
        true
    }

    /// As [`Self::report`], from the page in this window of its own.
    fn report_out(&self, label: &str, page: Page, load: u32, problem: Option<String>) -> bool {
        if !self.outs.report(label, page, load) {
            return false;
        }
        if let Some(problem) = problem {
            lock(&self.inner).problems.push((page, problem));
        }
        true
    }

    pub fn is_ready(&self, page: Page) -> bool {
        lock(&self.inner).ready.contains(&page)
    }

    /// The problems reported since the last time.
    pub fn take_problems(&self) -> Vec<(Page, String)> {
        std::mem::take(&mut lock(&self.inner).problems)
    }

    /// Keeps something for a page until it can be told, wherever the page is: the last of each
    /// kind.
    pub(crate) fn keep_for(&self, page: Page, word: Word) {
        let word = if self.outs.holds(page) { self.outs.keep(&popout::label(page, 0), word) } else { Some(word) };
        if let Some(word) = word {
            keep_last(lock(&self.inner).waiting.entry(page).or_default(), word);
        }
    }

    /// Something of this kind is waiting for the page.
    pub fn waits(&self, page: Page, event: &str) -> bool {
        if self.outs.holds(page) {
            return self.outs.waits(&popout::label(page, 0), event);
        }
        lock(&self.inner).waiting.get(&page).is_some_and(|words| words.iter().any(|w| w.event == event))
    }

    /// The same of the page as it is in one window, the launcher or one of its own (the
    /// inspect page can be in several at once).
    pub fn waits_at(&self, label: &str, page: Page, event: &str) -> bool {
        if popout::is(label) {
            self.outs.waits(label, event)
        } else {
            self.waits(page, event)
        }
    }

    /// The page has asked for it itself: it needn't be told.
    pub fn told(&self, page: Page, event: &str) {
        if self.outs.holds(page) {
            self.outs.told(&popout::label(page, 0), event);
            return;
        }
        let mut s = lock(&self.inner);
        if let Some(words) = s.waiting.get_mut(&page) {
            words.retain(|w| w.event != event);
        }
    }

    /// What the page that can be seen on the launcher is to be told now.
    fn due(&self) -> Vec<Word> {
        let page = self.current();
        if !self.on_launcher(page) {
            return Vec::new();
        }
        let mut s = lock(&self.inner);
        if !s.ready.contains(&page) {
            return Vec::new();
        }
        s.waiting.remove(&page).unwrap_or_default()
    }

    /// The launcher has moved (None: it's nowhere to be seen).
    pub fn moved(&self, place: Option<Placement>) {
        lock(&self.inner).place = place;
    }

    /// Where the launcher and the pages' own windows are while they're kept on top of the
    /// game: what's read off the screen there isn't the game's.
    pub fn over_the_game(&self) -> Vec<Placement> {
        if !self.pinned() {
            return Vec::new();
        }
        let mut all = self.outs.over();
        if self.is_up() {
            all.extend(lock(&self.inner).place);
        }
        all
    }

    fn state(&self, focused: bool, maximized: bool) -> ShellState {
        let (page, showing) = (self.current(), self.is_up());
        let (out, inspects) = (self.outs.out_pages(), self.outs.inspects());
        let s = lock(&self.inner);
        ShellState {
            showing,
            focused: showing && focused,
            maximized,
            on_top: self.pinned.load(Ordering::SeqCst),
            menu_shut: self.menu_shut.load(Ordering::SeqCst),
            page,
            back: !s.trail.is_empty(),
            frames: s.frames.clone(),
            out,
            inspects,
        }
    }
}

/// Adds a word to those waiting, in place of an earlier one of its kind.
pub(crate) fn keep_last(words: &mut Vec<Word>, word: Word) {
    words.retain(|w| w.event != word.event);
    words.push(word);
}

impl Inner {
    /// The page has no frame any more, nor what that had reported.
    fn drop_frame(&mut self, page: Page) {
        self.frames.retain(|f| f.page != page);
        self.ready.remove(&page);
    }

    /// The page's frame is the newest, and only `kept` others stay. One that goes takes what
    /// it had reported with it.
    fn settle(&mut self, page: Page, kept: usize) {
        if !page.own() {
            let frame = match self.frames.iter().position(|f| f.page == page) {
                Some(at) => self.frames.remove(at),
                None => {
                    self.loads += 1;
                    Frame { page, load: self.loads }
                }
            };
            self.frames.push(frame);
        }
        let most = kept + usize::from(!page.own());
        let over = self.frames.len().saturating_sub(most);
        for gone in self.frames.drain(..over) {
            self.ready.remove(&gone.page);
        }
    }
}

/// How the launcher stands, as its page is told it.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct ShellState {
    /// Up where you can see it: shown, and not minimised.
    pub showing: bool,
    /// The keys go to it (never while it isn't showing).
    pub focused: bool,
    maximized: bool,
    /// Kept on top, as chosen.
    on_top: bool,
    /// The menu is folded to its icons.
    menu_shut: bool,
    page: Page,
    /// Esc goes somewhere from here.
    back: bool,
    /// The frames to have: any other is let go.
    frames: Vec<Frame>,
    /// The pages in windows of their own, in the menu's order; and how many windows the
    /// inspect page has, which is never one of them.
    out: Vec<Page>,
    inspects: usize,
}

// ------------------------------------------------------------ telling the pages

/// Whether the window last said it had the keys (from its own events).
static FOCUSED: AtomicBool = AtomicBool::new(false);
/// What the page was last told.
static TOLD: Mutex<Option<ShellState>> = Mutex::new(None);
/// Placed and styled once in this run.
static PLACED: AtomicBool = AtomicBool::new(false);
/// The page is to be told again though nothing has changed since (see [`shell_state`]).
static AGAIN: AtomicBool = AtomicBool::new(false);
/// On top for now, over the overlay, though not chosen (see [`lift`]).
static LIFTED: AtomicBool = AtomicBool::new(false);
/// The room the window was last fitted to (see [`Room`]).
static FITTED: Mutex<Option<Room>> = Mutex::new(None);
/// The size it was given there, until you give it another (see [`note_size`]).
static GIVEN: Mutex<Option<(i32, i32)>> = Mutex::new(None);

/// Tells the launcher's page how things stand, if that changed, and then the page shown what
/// was waiting for it. On the main thread only, so what it says is never overtaken by an
/// older answer. The gates ([`Shown::page_showing`]) go by the new state before the page
/// hears of it.
pub fn tell<R: Runtime>(handle: &AppHandle<R>) {
    let Some(w) = handle.get_webview_window(LAUNCHER) else { return };
    let app = handle.state::<Arc<AppState>>();
    // The window first, then any lock.
    let up = showing(&w);
    let maximized = w.is_maximized().unwrap_or(false);
    app.shown.set_up(up);
    let now = app.shown.state(FOCUSED.load(Ordering::SeqCst), maximized);
    let before = lock(&TOLD).replace(now.clone());
    if AGAIN.swap(false, Ordering::SeqCst) || before.as_ref() != Some(&now) {
        let _ = handle.emit_to(LAUNCHER, "shell-state", now);
    }
    deliver(handle, &app);
    crate::update::launcher(handle, &app, up);
}

fn deliver<R: Runtime>(handle: &AppHandle<R>, app: &AppState) {
    for word in app.shown.due() {
        let _ = handle.emit_to(LAUNCHER, word.event, word.payload);
    }
}

/// Tells a page something, wherever it is: now if it can be seen, else once it is.
pub fn say<R: Runtime>(handle: &AppHandle<R>, app: &AppState, page: Page, word: Word) {
    app.shown.keep_for(page, word);
    if app.shown.outs.holds(page) {
        popout::deliver(handle, app, &popout::label(page, 0));
    } else {
        deliver(handle, app);
    }
}

/// Once a second, on the main thread: whatever changed without a word is caught up with (a
/// gate is never wrong for longer), and the size, when the launcher is on another screen by
/// now, or its screen's size or scale changed. (Minimised, maximised or being dragged, that
/// waits.)
pub fn tick<R: Runtime>(handle: &AppHandle<R>) {
    if let Some(w) = handle.get_webview_window(LAUNCHER).filter(|w| showing(w) && !w.is_maximized().unwrap_or(false)) {
        let now = screen(&w).map(|m| room(&m));
        let fitted = *lock(&FITTED);
        if now.is_some() && now != fitted && !crate::style::being_moved(&w) {
            fit(&handle.state::<Arc<AppState>>(), &w);
            zoom(&w);
        }
    }
    tell(handle);
    popout::tick(handle);
}

/// Something happened to the launcher's window (on the main thread, from the app's handler,
/// after it did its own part).
pub fn heard<R: Runtime>(handle: &AppHandle<R>, event: &WindowEvent) {
    match event {
        WindowEvent::Focused(on) => {
            FOCUSED.store(*on, Ordering::SeqCst);
            if *on {
                if let Some(w) = handle.get_webview_window(LAUNCHER) {
                    lift(&handle.state::<Arc<AppState>>(), &w);
                }
            }
        }
        // Minimised, maximised and brought back all come as a new size, as resizing it does.
        WindowEvent::Resized(_) => {
            if let Some(w) = handle.get_webview_window(LAUNCHER) {
                note_size(&handle.state::<Arc<AppState>>(), &w);
                zoom(&w);
            }
        }
        // (Another scale isn't one of them: the window is given its new size once this returns,
        // and [`tick`] fits it.)
        _ => return,
    }
    tell(handle);
}

// ------------------------------------------------------------ the window

// You size the launcher as you like, from SIZE up, and that size is kept in the page's own
// pixels. On a screen with no room for SIZE the whole launcher is drawn smaller, by one share
// for the window, the least it can be there and the page's zoom: so the page is laid out the
// same on every screen that has room for it, and comes back so from one that hasn't.

/// The launcher's size until you give it another, and the least it has, in the page's pixels:
/// always this much of it is laid out.
const SIZE: (f64, f64) = (1280.0, 780.0);
/// What the size you gave it is kept as, beside the windows' places (the window's own entry is
/// where it is now, which on a small screen isn't the size to come back to). Only its width
/// and height are used.
const SIZE_KEPT: &str = "launcher size";
/// Space kept free around it on a screen it has to be made smaller for.
const MARGIN: f64 = 8.0;
/// The smallest it's drawn, as a share of its size.
const SMALLEST: f64 = 0.5;

/// How much of its size the launcher gets on a screen with this much room.
fn share_of(room: (f64, f64)) -> f64 {
    let share = |w: f64, h: f64| (w / SIZE.0).min(h / SIZE.1);
    if share(room.0, room.1) >= 1.0 {
        return 1.0;
    }
    share(room.0 - 2.0 * MARGIN, room.1 - 2.0 * MARGIN).clamp(SMALLEST, 1.0)
}

/// How far the page is zoomed for a window this big inside: out until the whole of it fits,
/// never in.
fn zoom_for(inside: (f64, f64)) -> f64 {
    let share = (inside.0 / SIZE.0).min(inside.1 / SIZE.1);
    // (A window's size is whole pixels: a hair under is its full size.)
    if share > 0.995 {
        1.0
    } else {
        ((share * 1000.0).floor() / 1000.0).max(SMALLEST)
    }
}

/// What there is of a screen for the window: its size less the taskbar in physical pixels,
/// and its scale.
type Room = (i32, i32, f64);

fn room(m: &Monitor) -> Room {
    let area = work_area(m);
    (area.w, area.h, m.scale_factor())
}

/// The screen the window is on, or most of it.
fn screen<R: Runtime>(w: &WebviewWindow<R>) -> Option<Monitor> {
    w.current_monitor().ok().flatten().or_else(|| w.primary_monitor().ok().flatten())
}

/// How much of its size it gets there, as [`share_of`] has it.
fn share_in((w, h, scale): Room) -> f64 {
    share_of((f64::from(w) / scale, f64::from(h) / scale))
}

/// The least it can be resized to there, before the screen's scale.
fn least_in(room: Room) -> (f64, f64) {
    let (share, (w, h, scale)) = (share_in(room), room);
    ((SIZE.0 * share).min(f64::from(w) / scale), (SIZE.1 * share).min(f64::from(h) / scale))
}

/// The same size, but for rounding (Windows has its own, at another scale).
fn same_size(a: (i32, i32), b: (i32, i32)) -> bool {
    (a.0 - b.0).abs() <= 1 && (a.1 - b.1).abs() <= 1
}

/// Where a window that's `now` there goes on a screen with this work area, at the size it gets
/// there, which is the one `wanted` (in the page's pixels) as far as there's room: onto it
/// whole. None: it has that size already and is on it, so it stays where it is (left half off
/// a screen, it was left so; and `settled`, on the screen it was on before, made larger than
/// that has room for, it was made so).
fn fitted(now: Rect, area: Rect, scale: f64, wanted: (f64, f64), settled: bool) -> Option<Rect> {
    let share = share_in((area.w, area.h, scale));
    let px = |v: f64| (v * share * scale).round() as i32;
    let whole = (px(wanted.0), px(wanted.1));
    let (w, h) = (whole.0.min(area.w), whole.1.min(area.h));
    let has = |size| same_size((now.w, now.h), size);
    if (has((w, h)) || settled && has(whole)) && now.overlap(&area) > 0 {
        return None;
    }
    Some(keep_inside(Rect::new(now.x, now.y, w, h), area))
}

/// The size you've just given it, in the page's pixels, by the window's `now` in this room.
/// None: it's the one the app gave it.
fn asked_for(now: (i32, i32), given: Option<(i32, i32)>, room: Room) -> Option<(f64, f64)> {
    if given.is_some_and(|g| same_size(now, g)) {
        return None;
    }
    let page = share_in(room) * room.2;
    let of = |v: i32, least: f64| (f64::from(v) / page).round().max(least);
    Some((of(now.0, SIZE.0), of(now.1, SIZE.1)))
}

/// The size you last gave it.
fn wanted(app: &AppState) -> (f64, f64) {
    let kept = lock(&app.placements).get(SIZE_KEPT);
    kept.map_or(SIZE, |p| (f64::from(p.width).max(SIZE.0), f64::from(p.height).max(SIZE.1)))
}

/// The window has another size: kept, if you gave it that. (Not maximised or minimised, and
/// not on its way to another screen, whose scale changes it, before it's fitted there.)
fn note_size<R: Runtime>(app: &AppState, w: &WebviewWindow<R>) {
    if !showing(w) || filling(&w.as_ref().window()) {
        return;
    }
    let (Some(m), Ok(size), Ok(scale)) = (screen(w), w.inner_size(), w.scale_factor()) else { return };
    let here = room(&m);
    let settled = *lock(&FITTED);
    if settled != Some(here) || scale != here.2 {
        return;
    }
    let given = *lock(&GIVEN);
    if let Some((width, height)) = asked_for((size.width as i32, size.height as i32), given, here) {
        // (From here on every size is yours, the one it was given too.)
        *lock(&GIVEN) = None;
        lock(&app.placements).set(SIZE_KEPT, Placement { x: 0, y: 0, width: width as u32, height: height as u32 });
    }
}

/// Gives the window its size on the screen it's on: smaller where it doesn't fit, the one you
/// gave it again where it does.
fn fit<R: Runtime>(app: &AppState, w: &WebviewWindow<R>) {
    if w.is_minimized().unwrap_or(false) || w.is_maximized().unwrap_or(false) {
        return;
    }
    let Some(m) = screen(w) else { return };
    let here = room(&m);
    let before = lock(&FITTED).replace(here);
    let settled = before == Some(here);
    // (Its inside: that's what's given a size, and it has no frame of its own.)
    let (Ok(at), Ok(size)) = (w.outer_position(), w.inner_size()) else { return };
    let now = Rect::new(at.x, at.y, size.width as i32, size.height as i32);
    let to = fitted(now, work_area(&m), here.2, wanted(app), settled);
    if settled && to.is_none() {
        return;
    }
    let size = to.unwrap_or(now);
    *lock(&GIVEN) = Some((size.w, size.h));
    // (No least while it changes: the last screen's would hold it to that.)
    let _ = w.set_min_size(None::<PhysicalSize<u32>>);
    if let Some(to) = to {
        let _ = w.set_size(PhysicalSize::new(to.w.max(1) as u32, to.h.max(1) as u32));
        let _ = w.set_position(PhysicalPosition::new(to.x, to.y));
    }
    let least = least_in(here);
    let _ = w.set_min_size(Some(LogicalSize::new(least.0, least.1)));
}

fn zoom<R: Runtime>(w: &WebviewWindow<R>) {
    if w.is_minimized().unwrap_or(false) {
        return;
    }
    let (Ok(size), Ok(scale)) = (w.inner_size(), w.scale_factor()) else { return };
    let size = size.to_logical::<f64>(scale);
    let _ = w.set_zoom(zoom_for((size.width, size.height)));
}

/// The window fills its screen: that isn't where you left it. (Asked of Windows: the
/// window library hears of it only after the move there.)
pub fn filling<R: Runtime>(window: &Window<R>) -> bool {
    crate::style::zoomed(window)
}

/// What the window covers: its inside. (Maximised, a window that can be resized has its frame
/// lie past the screen's edges, on the one beside it, though this one has none to draw there.)
pub fn covers<R: Runtime>(window: &Window<R>) -> Option<Placement> {
    let (at, size) = (window.inner_position().ok()?, window.inner_size().ok()?);
    Some(Placement { x: at.x, y: at.y, width: size.width, height: size.height })
}

/// How the launcher comes up as the app starts.
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Comes {
    InFront,
    /// On the taskbar only: Windows started the app as you signed in.
    Minimised,
    /// Not at all (for scripted checks).
    Not,
}

/// The app's start: the launcher as you left it, shown as `comes` says.
pub fn start(handle: &AppHandle, app: &AppState, comes: Comes) -> Result<(), String> {
    let (page, pinned, menu_shut) = {
        let s = lock(&app.settings);
        (s.launcher_page, s.launcher_on_top, s.launcher_menu_shut)
    };
    app.shown.start_on(if page.goes_online() { Page::Home } else { page }, pinned, menu_shut);
    if let Some(w) = handle.get_webview_window(LAUNCHER).filter(|_| pinned) {
        let _ = w.set_always_on_top(true);
    }
    match comes {
        Comes::InFront => come_up(handle, app),
        Comes::Minimised => come_down(handle, app),
        Comes::Not => Ok(()),
    }
}

/// Before the window comes up: the first time, its look and where you last left it, else the
/// middle of the screen; later only if it's off the screens (one was unplugged).
fn put_in_place<R: Runtime>(app: &AppState, w: &WebviewWindow<R>) {
    if !PLACED.swap(true, Ordering::SeqCst) {
        crate::style::launcher(w);
        let saved = lock(&app.placements).get(LAUNCHER);
        let restore = || saved.is_some_and(|p| crate::placement::restore(w, p, false));
        // There first, for its size to go by that screen, then at that size.
        let there = restore();
        fit(app, w);
        if !(there && restore()) {
            let _ = w.center();
        }
        zoom(w);
        return;
    }
    // (Minimised, it's off every screen until it's brought back, and is fitted then;
    // maximised, it's where Windows put it.)
    if w.is_minimized().unwrap_or(false) || w.is_maximized().unwrap_or(false) || fully_on_screen(w) {
        return;
    }
    fit(app, w);
    let _ = w.center();
}

/// Brings the launcher up in front, on the page it's on.
fn come_up<R: Runtime>(handle: &AppHandle<R>, app: &AppState) -> Result<(), String> {
    let w = handle.get_webview_window(LAUNCHER).ok_or("no launcher")?;
    let away = !showing(&w);
    if away {
        put_in_place(app, &w);
    }
    w.show().map_err(|e| e.to_string())?;
    let _ = w.unminimize();
    if away {
        // Its screen may be another by now, or gone.
        fit(app, &w);
        zoom(&w);
    }
    lift(app, &w);
    let focused = w.set_focus().map_err(|e| e.to_string());
    tell(handle);
    focused
}

/// Its first coming up, minimised: placed, sized and styled while nobody sees it, and then
/// there on the taskbar as if it had been put away ([`put_down`]). Never [`come_up`] and then
/// that: it would be seen for a moment, and take the keys from what's in front.
fn come_down<R: Runtime>(handle: &AppHandle<R>, app: &AppState) -> Result<(), String> {
    let w = handle.get_webview_window(LAUNCHER).ok_or("no launcher")?;
    put_in_place(app, &w);
    crate::style::show_minimised(&w);
    tell(handle);
    Ok(())
}

/// The app was started again while it runs (see onecopy.rs): the launcher that's there comes
/// up instead, on the page it's on.
pub fn called_up(handle: &AppHandle) {
    let own = handle.clone();
    let _ = handle.run_on_main_thread(move || {
        let _ = come_up(&own, &own.state::<Arc<AppState>>());
    });
}

/// Minimises it: the way it's put away (it has a taskbar button, and closing ends the app).
fn put_down<R: Runtime>(handle: &AppHandle<R>) -> Result<(), String> {
    let w = handle.get_webview_window(LAUNCHER).ok_or("no launcher")?;
    w.minimize().map_err(|e| e.to_string())?;
    tell(handle);
    Ok(())
}

/// The overlay is on top of everything, so its widgets would be drawn over a launcher that
/// isn't, and take its clicks. So while the launcher is in front over the game it's on top
/// too, whatever's chosen; [`lower`] takes that back.
fn lift<R: Runtime>(app: &AppState, w: &WebviewWindow<R>) {
    let chosen = app.shown.pinned.load(Ordering::SeqCst);
    if !chosen && app.hud_shown.load(Ordering::SeqCst) && !LIFTED.swap(true, Ordering::SeqCst) {
        let _ = w.set_always_on_top(true);
    }
}

/// The game is in front again, or the overlay gone (see `hud::watch`): a launcher that was
/// only lifted goes behind what's in front, as any window would have. So do the pages' own
/// windows, each by itself.
pub fn lower<R: Runtime>(handle: &AppHandle<R>) {
    popout::lower(handle);
    if !LIFTED.load(Ordering::SeqCst) {
        return;
    }
    on_main(handle, |handle, w| {
        // (Brought up since the game was last seen in front: it stays.)
        if crate::style::in_front(w) || !LIFTED.swap(false, Ordering::SeqCst) {
            return;
        }
        if !handle.state::<Arc<AppState>>().shown.pinned.load(Ordering::SeqCst) {
            let _ = w.set_always_on_top(false);
            crate::style::behind_front(w);
        }
    });
}

/// Keeps the launcher on top of other windows, or not, and the pages' own windows with it
/// (saving it is the caller's).
pub fn pin(handle: &AppHandle, app: &AppState, on: bool) -> Result<(), String> {
    let w = handle.get_webview_window(LAUNCHER).ok_or("no launcher")?;
    w.set_always_on_top(on).map_err(|e| e.to_string())?;
    app.shown.pinned.store(on, Ordering::SeqCst);
    LIFTED.store(false, Ordering::SeqCst);
    if showing(&w) && crate::style::in_front(&w) {
        lift(app, &w);
    }
    tell(handle);
    popout::pin(handle, app, on);
    Ok(())
}

/// The overlay has just come up (see `hud::watch`), over whatever was there. A launcher
/// that's in front, or kept on top, goes over it again: else its widgets would be drawn on
/// the launcher, and take its clicks, until it was next clicked.
pub fn over_the_overlay<R: Runtime>(handle: &AppHandle<R>) {
    on_main(handle, |handle, w| {
        let app = handle.state::<Arc<AppState>>();
        if !showing(w) || !(app.shown.pinned.load(Ordering::SeqCst) || crate::style::in_front(w)) {
            return;
        }
        lift(&app, w);
        crate::style::to_top(w);
    });
    popout::over_the_overlay(handle);
}

/// The widgets are being arranged: a launcher lying over the game is put away, or it would
/// cover the widgets it's arranging. Beside the game, or on another screen, it stays. The
/// pages' own windows do the same.
pub fn make_way<R: Runtime>(handle: &AppHandle<R>) {
    popout::make_way(handle);
    on_main(handle, |handle, w| {
        let app = handle.state::<Arc<AppState>>();
        if app.hud_shown.load(Ordering::SeqCst) && in_sight(&app, w) && !clear_of_the_game(handle, w) {
            let _ = put_down(handle);
        }
    });
}

/// The window covers nothing of the game's picture. (The overlay lies exactly over that.)
pub(crate) fn clear_of_the_game<R: Runtime>(handle: &AppHandle<R>, w: &WebviewWindow<R>) -> bool {
    let game = handle.get_webview_window(hud::HUD).and_then(|h| outer_rect(&h));
    match (covers(&w.as_ref().window()), game) {
        (Some(p), Some(game)) => Rect::new(p.x, p.y, p.width as i32, p.height as i32).overlap(&game) == 0,
        _ => true,
    }
}

/// The launcher can really be seen: up, and either over everything, in front, or with nothing
/// over it (the game, or any other window).
fn in_sight<R: Runtime>(app: &AppState, w: &WebviewWindow<R>) -> bool {
    showing(w) && (app.shown.pinned.load(Ordering::SeqCst) || LIFTED.load(Ordering::SeqCst) || crate::style::in_front(w) || crate::style::uncovered(w))
}

/// The page can really be seen, not only behind the game or something else: on the launcher,
/// or in a window of its own.
pub fn seen<R: Runtime>(handle: &AppHandle<R>, app: &AppState, page: Page) -> bool {
    let here = app.shown.on_launcher(page) && handle.get_webview_window(LAUNCHER).is_some_and(|w| in_sight(app, &w));
    here || popout::seen(handle, app, page)
}

fn on_main<R: Runtime>(handle: &AppHandle<R>, act: impl FnOnce(&AppHandle<R>, &WebviewWindow<R>) + Send + 'static) {
    let own = handle.clone();
    let _ = handle.run_on_main_thread(move || {
        if let Some(w) = own.get_webview_window(LAUNCHER) {
            act(&own, &w);
        }
    });
}

// ------------------------------------------------------------ going to a page

pub(crate) fn kept(app: &AppState) -> usize {
    if app.game_found.load(Ordering::SeqCst) {
        KEPT_IN_GAME
    } else {
        KEPT
    }
}

/// The page to start on next time.
pub(crate) fn remember(app: &AppState) {
    let page = app.shown.current();
    let mut s = lock(&app.settings);
    if s.launcher_page != page {
        s.launcher_page = page;
        s.save(&app.config_dir);
    }
}

/// To a page from the menu: as you left it. On it already, nothing changes. One in a window of
/// its own comes forward there, and the launcher stays where it is.
pub fn visit(handle: &AppHandle, app: &AppState, page: Page) {
    if app.shown.outs.holds(page) {
        popout::forward(handle, app, &popout::label(page, 0));
        return;
    }
    if app.shown.current() == page {
        return;
    }
    app.shown.turn(page, false, kept(app));
    tell(handle);
    remember(app);
}

/// A link to a page (every `open_*` command), with what it's to show, if anything. From the
/// overlay it brings the launcher up on it; pressed again there with the same to show
/// (`same`), and that in sight, it puts the launcher away. From a page of the launcher it
/// only goes there. All of that is its window's instead, for a page that has one of its own.
pub fn open(handle: &AppHandle, app: &AppState, from: &WebviewWindow, page: Page, word: Option<Word>, same: bool) -> Result<(), String> {
    if app.shown.outs.holds(page) {
        return popout::open(handle, app, from.label(), &popout::label(page, 0), word, same);
    }
    let w = handle.get_webview_window(LAUNCHER).ok_or("no launcher")?;
    if from.label() == hud::HUD && same && in_sight(app, &w) && app.shown.current() == page {
        return put_down(handle);
    }
    if let Some(word) = word {
        app.shown.keep_for(page, word);
    }
    come_to(handle, app, page)
}

/// The launcher in front, on this page (which is the launcher's own to show).
pub(crate) fn come_to<R: Runtime>(handle: &AppHandle<R>, app: &AppState, page: Page) -> Result<(), String> {
    let w = handle.get_webview_window(LAUNCHER).ok_or("no launcher")?;
    app.shown.turn(page, !in_sight(app, &w), kept(app));
    remember(app);
    // (Shown, it's told of the page, and the page of the rest.)
    come_up(handle, app)
}

/// To a page: from the menu, as [`visit`] has it; from another window, with the launcher
/// brought up on it.
#[tauri::command]
pub fn visit_page(handle: AppHandle, app: State<'_, Arc<AppState>>, from: WebviewWindow, page: Page) {
    if from.label() == LAUNCHER {
        visit(&handle, &app, page);
        return;
    }
    let _ = open(&handle, &app, &from, page, None, false);
}

/// Back to where you came from (Esc in a page, and its close): the page before, or, when the
/// launcher was brought up for this one, away again. Never ends the app.
#[tauri::command]
pub fn page_back(handle: AppHandle, app: State<'_, Arc<AppState>>) -> Result<(), String> {
    match app.shown.back(kept(&app)) {
        Some(Step::Page(_)) => {
            tell(&handle);
            remember(&app);
            Ok(())
        }
        Some(Step::Away) => put_down(&handle),
        None => Ok(()),
    }
}

/// A page has loaded, and hears what it's told: what was waiting for it comes now. `load` is
/// its frame's, as the launcher's page was told it (0 for a page that isn't in one);
/// `problem`, an error while it loaded. In a window of its own, it's that window's page.
#[tauri::command]
pub fn page_ready(handle: AppHandle, app: State<'_, Arc<AppState>>, from: WebviewWindow, page: Page, load: u32, problem: Option<String>) {
    let problem = problem.map(|p| p.chars().filter(|c| !c.is_control()).take(300).collect());
    if popout::is(from.label()) {
        if app.shown.report_out(from.label(), page, load, problem) {
            popout::deliver(&handle, &app, from.label());
        }
    } else if app.shown.report(page, load, problem) {
        deliver(&handle, &app);
    }
}

/// How the launcher stands: its page asks once, as it loads, and after that it's told.
#[tauri::command]
pub fn shell_state(handle: AppHandle, app: State<'_, Arc<AppState>>) -> Result<ShellState, String> {
    let w = handle.get_webview_window(LAUNCHER).ok_or("no launcher")?;
    app.shown.begin();
    app.shown.set_up(showing(&w));
    let now = app.shown.state(FOCUSED.load(Ordering::SeqCst), w.is_maximized().unwrap_or(false));
    let before = lock(&TOLD).replace(now.clone());
    // Told something else just before, the page takes that for the newer of the two: it's told
    // this once more, with the next [`tick`].
    AGAIN.store(before.is_some_and(|b| b != now), Ordering::SeqCst);
    Ok(now)
}

// ------------------------------------------------------------ closing

/// What closing the launcher does while the overlay is on.
pub const CLOSES: [&str; 3] = ["ask", "end", "minimise"];
/// A second close this soon after the first is the same press (a double click on the x).
const SAME_PRESS: Duration = Duration::from_millis(700);

#[derive(Debug, Clone, Copy, PartialEq)]
enum Close {
    End,
    PutDown,
    Ask,
    /// The question was only just asked.
    Wait,
}

/// What a close does. `asked`: how long the question has stood, if it does. A second close
/// is an answer: the page may be stuck, and there must be a way out. So must there be with
/// "minimise" kept: with the overlay off, or minimised already, closing ends the app.
fn on_close(overlay_on: bool, close: &str, minimised: bool, asked: Option<Duration>) -> Close {
    match asked {
        Some(stood) if stood < SAME_PRESS => Close::Wait,
        Some(_) => Close::End,
        None if !overlay_on => Close::End,
        None => match close {
            "end" => Close::End,
            "minimise" if minimised => Close::End,
            "minimise" => Close::PutDown,
            _ => Close::Ask,
        },
    }
}

/// The launcher's window was asked to close: by its x, Alt+F4 or the taskbar, all of which
/// come here. True if the app is to end now; else what's to happen instead has.
pub fn may_end(handle: &AppHandle, app: &AppState) -> bool {
    let minimised = handle.get_webview_window(LAUNCHER).is_some_and(|w| w.is_minimized().unwrap_or(false));
    let (overlay_on, close) = {
        let s = lock(&app.settings);
        (s.overlay_on, s.launcher_close.clone())
    };
    let asked = lock(&app.shown.inner).asked.map(|at| at.elapsed());
    match on_close(overlay_on, &close, minimised, asked) {
        Close::End => return true,
        Close::Wait => {}
        Close::PutDown => {
            let _ = put_down(handle);
        }
        Close::Ask => {
            // Where it can be seen (closed from the taskbar, it may be minimised).
            let _ = come_up(handle, app);
            lock(&app.shown.inner).asked = Some(Instant::now());
            let _ = handle.emit_to(LAUNCHER, "close-asked", ());
        }
    }
    false
}

/// Ends the app: where the windows were and the fights not saved yet are kept first. (Pages'
/// own windows go with it, asked nothing: every page is the launcher's at the next start.)
pub fn end(handle: &AppHandle, app: &AppState) {
    crate::placement::save(&app.placements);
    crate::flush(app);
    handle.exit(0);
}

/// What closing does from now on, after this answer: only ending and minimising can be kept,
/// and only when that was asked for. None: as before.
fn kept_answer(answer: &str, remember: bool) -> Option<&'static str> {
    CLOSES[1..].iter().copied().find(|c| remember && *c == answer)
}

/// The answer to the question about closing: "end", "minimise" or "stay". With `remember`,
/// the first two are what closing does from now on (settings → general changes it back).
#[tauri::command]
pub fn close_answer(handle: AppHandle, app: State<'_, Arc<AppState>>, answer: String, remember: bool) -> Result<(), String> {
    lock(&app.shown.inner).asked = None;
    if let Some(close) = kept_answer(&answer, remember) {
        let mut s = lock(&app.settings);
        s.launcher_close = close.into();
        s.save(&app.config_dir);
    }
    match answer.as_str() {
        "end" => end(&handle, &app),
        "minimise" => return put_down(&handle),
        _ => {}
    }
    Ok(())
}

/// What closing the launcher does (settings → general): one of [`CLOSES`].
#[tauri::command]
pub fn set_launcher_close(app: State<'_, Arc<AppState>>, close: String) -> Result<(), String> {
    if !CLOSES.contains(&close.as_str()) {
        return Err(format!("closing can't do that: {close}"));
    }
    let mut s = lock(&app.settings);
    s.launcher_close = close;
    s.save(&app.config_dir);
    Ok(())
}

/// The menu folded to its icons, or not; saved for next time.
#[tauri::command]
pub fn set_launcher_menu(app: State<'_, Arc<AppState>>, shut: bool) {
    app.shown.menu_shut.store(shut, Ordering::SeqCst);
    let mut s = lock(&app.settings);
    s.launcher_menu_shut = shut;
    s.save(&app.config_dir);
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    /// On a page that has loaded, up where it can be seen.
    fn up_on(page: Page) -> Shown {
        let s = Shown::default();
        s.start_on(page, false, false);
        s.begin();
        s.set_up(true);
        arrive(&s);
        s
    }

    /// The page shown reports ready, as its frame would.
    fn arrive(s: &Shown) {
        let page = s.current();
        let load = lock(&s.inner).frames.iter().find(|f| f.page == page).map_or(0, |f| f.load);
        assert!(s.report(page, load, None));
    }

    fn frames(s: &Shown) -> Vec<Page> {
        lock(&s.inner).frames.iter().map(|f| f.page).collect()
    }

    #[test]
    fn every_page_has_its_number_and_the_menus_name() {
        for (n, page) in Page::ALL.into_iter().enumerate() {
            assert_eq!((page.number() as usize, Page::numbered(page.number())), (n, page));
        }
        let names: Vec<String> = Page::ALL.iter().map(|p| serde_json::to_value(p).unwrap().as_str().unwrap().to_string()).collect();
        assert_eq!(names, Page::ALL.map(Page::name));
        // The launcher's page has a menu entry for each, and one that's in a frame has a file.
        let html = include_str!("../ui/shell.html");
        for (page, name) in Page::ALL.iter().zip(&names) {
            assert!(html.contains(&format!("data-page=\"{name}\"")), "no menu entry for {name}");
            let file = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join(format!("ui/{name}.html"));
            assert_eq!(file.is_file(), !page.own(), "{name}");
        }
        assert_eq!(html.matches("data-page=\"").count(), names.len());
    }

    impl Shown {
        /// Up on this page (for the other parts' tests).
        pub(crate) fn see(&self, page: Page) {
            self.set_page(page);
            self.set_up(true);
        }
    }

    #[test]
    fn a_page_shows_only_while_its_the_one_and_the_window_is_up() {
        let s = up_on(Page::Market);
        assert!(s.page_showing(Page::Market) && !s.page_showing(Page::Home));
        // Minimised: nothing is asked for it, though it's still the page.
        s.set_up(false);
        assert!(!s.page_showing(Page::Market));
        assert_eq!(s.current(), Page::Market);
        s.set_up(true);
        s.turn(Page::History, false, KEPT);
        assert!(!s.page_showing(Page::Market) && s.page_showing(Page::History));
        // Its frame is still there, and its commands get nothing.
        assert!(s.holds(Page::Market));
        assert_eq!((s.must_show(Page::Market), s.must_show(Page::History)), (Err(NOT_SHOWING.into()), Ok(())));
        s.set_up(false);
        assert!(Page::ALL.into_iter().all(|p| s.must_show(p).is_err()) && !s.is_up());
    }

    /// What asks another site for something runs off the main thread, as an async command.
    /// Each of them asks first whether its page can be seen; a new one has to, or be named
    /// here as one that isn't a page's.
    #[test]
    fn every_command_that_goes_online_asks_for_its_page_first() {
        // The overlay's pinned prices have a widget of their own to be seen in; the
        // shortcuts and Windows' own settings stay on this computer.
        const NO_PAGE: [&str; 3] = ["market_pins_refresh", "create_shortcuts", "open_windows_startup_settings"];
        let mut found = 0;
        for file in std::fs::read_dir(concat!(env!("CARGO_MANIFEST_DIR"), "/src")).unwrap() {
            let path = file.unwrap().path();
            let text = std::fs::read_to_string(&path).unwrap().replace("\r\n", "\n");
            for after in text.split("#[tauri::command]\npub async fn ").skip(1) {
                let name = after.split('(').next().unwrap();
                let body = after.split("\n}\n").next().unwrap();
                if NO_PAGE.contains(&name) {
                    continue;
                }
                let asks = ["may_ask(&app)?", "may_read(&app)?", "must_show(", "ready(&handle, &app, "].iter().any(|gate| body.contains(gate));
                assert!(asks, "{name} ({}) goes online whether or not its page can be seen", path.display());
                found += 1;
            }
        }
        assert_eq!(found, 15);
        // Looking ahead goes online too, though it isn't one of them: it answers nothing.
        let text = include_str!("inspect.rs").replace("\r\n", "\n");
        let body = text.split("pub fn inspect_look_ahead(").nth(1).unwrap().split("\n}\n").next().unwrap();
        let gate = body.find("if may(&app).is_err() {\n        return;").expect("it asks first");
        assert!(body.contains("may_look_ahead(on, &app.shown, page)") && gate < body.find(".lookup(").unwrap());
    }

    #[test]
    fn what_a_page_is_to_show_waits_till_it_listens() {
        let s = up_on(Page::Home);
        s.turn(Page::Legions, false, KEPT);
        s.keep_for(Page::Legions, Word::new("legions-open", json!({ "server": 1301, "legion": "Testlegion" })));
        // Its frame is still loading: nothing's lost on it.
        assert!(s.due().is_empty() && s.waits(Page::Legions, "legions-open"));
        arrive(&s);
        assert_eq!(s.due(), [Word { event: "legions-open", payload: json!({ "server": 1301, "legion": "Testlegion" }) }]);
        // Once.
        assert!(s.due().is_empty() && !s.waits(Page::Legions, "legions-open"));
        // Nothing for another page, or for a window nobody sees; the last of a kind counts.
        s.keep_for(Page::Analysis, Word::new("analysis-select", 1));
        s.keep_for(Page::Legions, Word::new("legions-open", 1));
        s.set_up(false);
        s.keep_for(Page::Legions, Word::new("legions-open", 2));
        assert!(s.due().is_empty());
        s.set_up(true);
        assert_eq!(s.due(), [Word::new("legions-open", 2)]);
        // What the page asked for itself isn't told again.
        s.told(Page::Analysis, "analysis-select");
        s.turn(Page::Analysis, false, KEPT);
        arrive(&s);
        assert!(s.due().is_empty());
    }

    #[test]
    fn the_last_pages_stay_loaded_and_fewer_in_game() {
        let s = up_on(Page::Home);
        for page in [Page::History, Page::Checklist, Page::Attempts] {
            s.turn(page, false, KEPT);
            arrive(&s);
        }
        assert_eq!(frames(&s), [Page::History, Page::Checklist, Page::Attempts]);
        // Seen again, it's the newest.
        s.turn(Page::History, false, KEPT);
        assert_eq!(frames(&s), [Page::Checklist, Page::Attempts, Page::History]);
        assert!(s.is_ready(Page::History));
        s.turn(Page::Collection, false, KEPT);
        assert_eq!(frames(&s), [Page::Attempts, Page::History, Page::Collection]);
        assert!(!s.is_ready(Page::Checklist) && !s.is_ready(Page::Collection));
        // The launcher's own pages take none of the places.
        s.turn(Page::Home, false, KEPT);
        assert_eq!(frames(&s), [Page::History, Page::Collection]);
        s.turn(Page::Market, false, KEPT_IN_GAME);
        assert_eq!(frames(&s), [Page::Collection, Page::Market]);
    }

    #[test]
    fn a_frame_thats_gone_isnt_heard() {
        let s = up_on(Page::Home);
        s.turn(Page::Market, false, 0);
        let first = lock(&s.inner).frames[0].load;
        s.turn(Page::Home, false, 0);
        assert!(frames(&s).is_empty());
        assert!(!s.report(Page::Market, first, None));
        // There again, in a frame of its own: the old one's word isn't taken for it.
        s.turn(Page::Market, false, 0);
        assert!(!s.report(Page::Market, first, None) && !s.is_ready(Page::Market));
        arrive(&s);
        assert!(s.is_ready(Page::Market));
        // The launcher's page loaded again: every frame anew.
        s.begin();
        assert_eq!(frames(&s), [Page::Market]);
        assert!(!s.is_ready(Page::Market));
    }

    /// The app tells the page how things stand while it starts, maybe before the page has
    /// asked: both are the same frame, or the word of the one it made would go unheard.
    #[test]
    fn the_page_it_starts_on_is_the_one_it_was_told_of() {
        let s = Shown::default();
        s.start_on(Page::History, false, false);
        s.set_up(true);
        let told = s.state(true, false);
        s.begin();
        assert_eq!(s.state(true, false), told);
        assert!(s.report(Page::History, told.frames[0].load, None) && s.is_ready(Page::History));
        for own in [Page::Home, Page::Widgets, Page::Themes] {
            assert!(s.report(own, 0, None));
        }
        // Loaded again, the page has none of it: made anew, by another number.
        s.begin();
        assert!(!s.is_ready(Page::History) && !s.report(Page::History, told.frames[0].load, None));
    }

    /// Something that goes wrong in a page after it said it was ready is taken too.
    #[test]
    fn a_page_can_say_later_what_went_wrong() {
        let s = up_on(Page::History);
        let load = lock(&s.inner).frames[0].load;
        assert!(s.take_problems().is_empty());
        assert!(s.report(Page::History, load, Some("it came to nothing".into())));
        assert_eq!(s.take_problems(), [(Page::History, "it came to nothing".to_string())]);
        assert!(s.is_ready(Page::History) && s.take_problems().is_empty());
    }

    #[test]
    fn back_is_where_you_came_from() {
        let s = up_on(Page::Home);
        assert_eq!(s.back(KEPT), None);
        // A list, someone in it, their legion, and all the way back.
        s.turn(Page::Legions, false, KEPT);
        s.turn(Page::Inspect, false, KEPT);
        s.turn(Page::Legions, false, KEPT);
        assert_eq!(s.back(KEPT), Some(Step::Page(Page::Inspect)));
        assert_eq!(s.back(KEPT), Some(Step::Page(Page::Legions)));
        assert_eq!((s.back(KEPT), s.current()), (Some(Step::Page(Page::Home)), Page::Home));
        assert_eq!(s.back(KEPT), None);
        // The same page again is no step.
        s.turn(Page::History, false, KEPT);
        s.turn(Page::History, false, KEPT);
        assert_eq!((s.back(KEPT), s.back(KEPT)), (Some(Step::Page(Page::Home)), None));
        // Brought up from the game: back is away, and what was before is forgotten.
        s.turn(Page::History, false, KEPT);
        s.turn(Page::Analysis, true, KEPT);
        s.turn(Page::History, false, KEPT);
        assert_eq!(s.back(KEPT), Some(Step::Page(Page::Analysis)));
        assert_eq!((s.back(KEPT), s.current()), (Some(Step::Away), Page::Analysis));
        assert_eq!(s.back(KEPT), None);
        // Not for ever.
        for _ in 0..TRAIL {
            s.turn(Page::Home, false, KEPT);
            s.turn(Page::History, false, KEPT);
        }
        assert_eq!(lock(&s.inner).trail.len(), TRAIL);
    }

    /// Puts a page in a window of its own, as `popout::pop_out` does. Answers with its label and
    /// the number its window is made by.
    fn pop_out(s: &Shown, page: Page) -> (String, u32) {
        let words = s.leave(page, KEPT);
        let id = s.outs.claim(page, 0, popout::Keys::new(), words, None).unwrap();
        (popout::label(page, 0), id)
    }

    #[test]
    fn a_page_put_in_a_window_leaves_the_launcher() {
        let s = up_on(Page::Home);
        for page in [Page::History, Page::Market, Page::History, Page::Market] {
            s.turn(page, false, KEPT);
            arrive(&s);
        }
        pop_out(&s, Page::Market);
        // To the page before it, and never back onto it.
        assert_eq!(s.current(), Page::History);
        assert!(!s.holds(Page::Market) && !s.is_ready(Page::Market) && s.holds(Page::History));
        assert_eq!((s.back(KEPT), s.current()), (Some(Step::Page(Page::Home)), Page::Home));
        assert_eq!(s.back(KEPT), None);
        // One that isn't shown goes, and the launcher stays where it is; a step that was only
        // over that page is none any more.
        let s = up_on(Page::Home);
        for page in [Page::Market, Page::Home] {
            s.turn(page, false, KEPT);
        }
        pop_out(&s, Page::Market);
        assert_eq!((s.current(), s.state(true, false).back), (Page::Home, false));
        // Brought up from the game on it, with nothing before: home.
        let s = up_on(Page::Home);
        s.turn(Page::Market, true, KEPT);
        pop_out(&s, Page::Market);
        assert_eq!((s.current(), s.back(KEPT)), (Page::Home, None));
        // One gone meanwhile is passed over, should a step to it be left.
        let s = up_on(Page::Home);
        s.turn(Page::Market, false, KEPT);
        s.turn(Page::History, false, KEPT);
        s.outs.claim(Page::Market, 0, popout::Keys::new(), Vec::new(), None).unwrap();
        assert_eq!(s.back(KEPT), Some(Step::Page(Page::Home)));
    }

    #[test]
    fn a_page_in_a_window_shows_while_that_can_be_seen() {
        let s = up_on(Page::Market);
        let (label, id) = pop_out(&s, Page::Market);
        assert!(!s.page_showing(Page::Market) && s.must_show(Page::Market).is_err());
        s.outs.see(&label, id);
        assert!(s.page_showing(Page::Market) && s.page_showing(Page::Home));
        // The launcher put away is nothing to it, nor the other way round.
        s.set_up(false);
        assert_eq!((s.must_show(Page::Market), s.must_show(Page::Home)), (Ok(()), Err(NOT_SHOWING.into())));
        s.set_up(true);
        s.outs.stand(&label, false);
        assert!(!s.page_showing(Page::Market) && s.page_showing(Page::Home));
        s.outs.close(&label);
        assert!(!s.page_showing(Page::Market));
        s.turn(Page::Market, false, KEPT);
        assert!(s.page_showing(Page::Market));
    }

    /// Whatever moment it's said at, a page is told it once, where it is by then.
    #[test]
    fn nothing_said_is_lost_as_a_page_moves() {
        let say = |s: &Shown, n: u32| s.keep_for(Page::Legions, Word::new("legions-open", n));
        let said = |n: u32| [Word::new("legions-open", n)];
        // Before it's put in a window, with it not even loaded.
        let s = up_on(Page::Home);
        say(&s, 1);
        let (label, id) = pop_out(&s, Page::Legions);
        assert!(s.waits(Page::Legions, "legions-open") && s.outs.hears(&label).is_empty());
        s.outs.see(&label, id);
        assert_eq!(s.outs.hears(&label), said(1));
        assert!(s.outs.hears(&label).is_empty() && !s.waits(Page::Legions, "legions-open"));
        // While it's there, once; and the last of a kind only.
        say(&s, 2);
        say(&s, 3);
        assert!(s.due().is_empty());
        assert_eq!(s.outs.hears(&label), said(3));
        // While its window is away, and then goes: it's the launcher's to tell, as it opens there.
        s.outs.stand(&label, false);
        say(&s, 4);
        assert!(s.outs.hears(&label).is_empty() && s.waits(Page::Legions, "legions-open"));
        for word in s.outs.close(&label) {
            s.keep_for(Page::Legions, word);
        }
        assert!(s.waits(Page::Legions, "legions-open"));
        s.turn(Page::Legions, false, KEPT);
        assert!(s.due().is_empty());
        arrive(&s);
        assert_eq!(s.due(), said(4));
        assert!(s.due().is_empty());
        // Said while its window is being made; and what the page asks for itself needn't be said.
        let (label, id) = pop_out(&s, Page::Legions);
        say(&s, 5);
        s.outs.see(&label, id);
        assert_eq!(s.outs.hears(&label), said(5));
        say(&s, 6);
        s.told(Page::Legions, "legions-open");
        assert!(s.outs.hears(&label).is_empty());
    }

    /// The launcher's inspect page and its windows beside it are told apart.
    #[test]
    fn the_inspect_page_hears_none_of_its_windows_words() {
        let s = up_on(Page::Inspect);
        let id = s.outs.claim(Page::Inspect, 1, popout::Keys::new(), Vec::new(), None).unwrap();
        let label = popout::label(Page::Inspect, 1);
        s.outs.see(&label, id);
        let word = |n: u32| Word::new("inspect-select", n);
        s.outs.keep(&label, word(1));
        assert!(s.waits_at(&label, Page::Inspect, "inspect-select") && !s.waits_at(LAUNCHER, Page::Inspect, "inspect-select"));
        assert!(s.due().is_empty());
        s.keep_for(Page::Inspect, word(2));
        assert!(s.waits_at(LAUNCHER, Page::Inspect, "inspect-select"));
        assert_eq!((s.outs.hears(&label), s.due()), (vec![word(1)], vec![word(2)]));
        // The launcher minimised: its page isn't told for the window being in sight.
        s.set_up(false);
        s.keep_for(Page::Inspect, word(3));
        assert!(s.page_showing(Page::Inspect) && s.due().is_empty());
        s.set_up(true);
        assert_eq!(s.due(), [word(3)]);
        // A window put back on it: its frame is made anew, and it stays the page.
        let before = lock(&s.inner).frames[0].load;
        s.let_go(Page::Inspect);
        assert_eq!((s.current(), frames(&s), s.is_ready(Page::Inspect)), (Page::Inspect, vec![Page::Inspect], false));
        assert_ne!(lock(&s.inner).frames[0].load, before);
        s.turn(Page::Home, false, KEPT);
        s.let_go(Page::Inspect);
        assert!(frames(&s).is_empty());
    }

    #[test]
    fn whats_kept_over_the_game_is_all_of_it() {
        let at = |x: i32| Placement { x, y: 0, width: 800, height: 600 };
        let s = up_on(Page::Home);
        s.moved(Some(at(0)));
        let (label, id) = pop_out(&s, Page::Market);
        s.outs.see(&label, id);
        s.outs.put_at(&label, at(900));
        assert!(s.over_the_game().is_empty());
        s.pinned.store(true, Ordering::SeqCst);
        assert_eq!(s.over_the_game(), [at(900), at(0)]);
        s.set_up(false);
        assert_eq!(s.over_the_game(), [at(900)]);
        s.outs.stand(&label, false);
        assert!(s.over_the_game().is_empty());
    }

    #[test]
    fn whats_wrong_in_a_window_is_kept_as_a_frames_is() {
        let s = up_on(Page::Home);
        let (label, id) = pop_out(&s, Page::Market);
        s.outs.see(&label, id);
        assert!(!s.report_out(&label, Page::Market, 1, Some("an earlier one's".into())) && s.take_problems().is_empty());
        assert!(s.report_out(&label, Page::Market, id, Some("it came to nothing".into())));
        assert_eq!(s.take_problems(), [(Page::Market, "it came to nothing".to_string())]);
    }

    #[test]
    fn closing_asks_and_always_has_a_way_out() {
        let late = Some(Duration::from_secs(2));
        assert_eq!(on_close(true, "ask", false, None), Close::Ask);
        assert_eq!(on_close(true, "ask", true, None), Close::Ask);
        // Nothing to lose with the overlay off.
        assert_eq!(on_close(false, "ask", false, None), Close::End);
        assert_eq!(on_close(true, "end", false, None), Close::End);
        assert_eq!(on_close(true, "minimise", false, None), Close::PutDown);
        // Kept on "minimise", the app can still be closed.
        assert_eq!(on_close(false, "minimise", false, None), Close::End);
        assert_eq!(on_close(true, "minimise", true, None), Close::End);
        // A second close ends it, whatever the page does; a double click doesn't.
        assert_eq!(on_close(true, "ask", false, Some(Duration::from_millis(200))), Close::Wait);
        assert_eq!(on_close(true, "ask", false, late), Close::End);
        // Something else in the settings asks.
        assert_eq!(on_close(true, "", false, None), Close::Ask);
        // Minimised, the question is gone.
        let s = up_on(Page::Home);
        lock(&s.inner).asked = Some(Instant::now());
        s.set_up(false);
        assert!(lock(&s.inner).asked.is_none());
    }

    #[test]
    fn an_answer_is_kept_only_when_asked_to_be() {
        assert_eq!((kept_answer("end", true), kept_answer("minimise", true)), (Some("end"), Some("minimise")));
        assert_eq!((kept_answer("end", false), kept_answer("minimise", false)), (None, None));
        // Cancelling isn't something to do every time, nor is a word that's no answer.
        for other in ["stay", "ask", "", "explode"] {
            assert_eq!(kept_answer(other, true), None, "{other}");
        }
        // Kept, it's what the next close does, asking nothing.
        for (answer, then) in [("end", Close::End), ("minimise", Close::PutDown)] {
            assert_eq!(on_close(true, kept_answer(answer, true).unwrap(), false, None), then);
        }
    }

    #[test]
    fn it_fits_the_screen_whole() {
        // A 1920 x 1080 screen at 100%, less its taskbar.
        assert_eq!(share_of((1920.0, 1032.0)), 1.0);
        assert_eq!(share_of(SIZE), 1.0);
        // At 150%, and a small laptop's: all of it, smaller, the page zoomed as much.
        for room in [(1280.0, 672.0), (1366.0, 720.0)] {
            let share = share_of(room);
            assert!(share < 1.0 && SIZE.0 * share <= room.0 && SIZE.1 * share <= room.1, "{room:?} {share}");
            let zoom = zoom_for((SIZE.0 * share, SIZE.1 * share));
            assert!(zoom <= share && share - zoom < 0.002, "{share} {zoom}");
        }
        assert_eq!(share_of((400.0, 300.0)), SMALLEST);
        // Maximised it's never zoomed in; a hair under its size is its size.
        assert_eq!(zoom_for((2560.0, 1392.0)), 1.0);
        assert_eq!(zoom_for((1279.5, 780.0)), 1.0);
        // Maximised on a screen that's wide enough and too low.
        assert_eq!(zoom_for((1366.0, 720.0)), 0.923);
    }

    #[test]
    fn on_another_screen_it_gets_the_size_that_one_has_room_for() {
        // A 1920 x 1080 screen and a 1366 x 768 one right of it, both at 100%, less taskbars.
        let (large, small) = (Rect::new(0, 0, 1920, 1032), Rect::new(1920, 0, 1366, 720));
        let fitted = |now, area, scale| super::fitted(now, area, scale, SIZE, false);
        // On the large one at its size, it stays where it is, half off it too.
        assert_eq!(fitted(Rect::new(300, 100, 1280, 780), large, 1.0), None);
        assert_eq!(fitted(Rect::new(-200, 600, 1280, 780), large, 1.0), None);
        // Dragged to the small one: smaller, and all of it on it. Then it's left there.
        let there = fitted(Rect::new(2100, 60, 1280, 780), small, 1.0).unwrap();
        assert!(there.inside(&small) && there.w < 1280 && there.h < 780, "{there:?}");
        assert_eq!(fitted(there, small, 1.0), None);
        // Back again: whole again.
        let back = fitted(Rect::new(400, 200, there.w, there.h), large, 1.0).unwrap();
        assert_eq!((back.w, back.h, back.inside(&large)), (1280, 780, true));
        // The same screen at 150%: as large as it has room for, in its own pixels.
        let large_150 = fitted(back, large, 1.5).unwrap();
        assert!(large_150.inside(&large) && large_150.h > 900);
        // Its screen is gone: onto the one there is.
        assert!(fitted(Rect::new(5000, 100, 1280, 780), large, 1.0).unwrap().inside(&large));
    }

    #[test]
    fn the_size_you_give_it_is_the_one_it_comes_back_to() {
        let (large, small) = (Rect::new(0, 0, 1920, 1032), Rect::new(1920, 0, 1366, 720));
        let room = |area: Rect, scale| (area.w, area.h, scale);
        // Resized on the large screen, with nothing but its place given by the app before.
        let wanted = asked_for((1700, 900), Some((1280, 780)), room(large, 1.0)).unwrap();
        assert_eq!(wanted, (1700.0, 900.0));
        // Started again there, on a window as it's made: that size, all of it on the screen.
        let again = fitted(Rect::new(600, 200, 1280, 780), large, 1.0, wanted, false).unwrap();
        assert_eq!((again.w, again.h, again.inside(&large)), (1700, 900, true));
        // To the small one: as much of it as there's room for. The app gave it that: it isn't
        // what you asked for, and on the large one it's as it was.
        let there = fitted(Rect::new(2000, 0, 1700, 900), small, 1.0, wanted, false).unwrap();
        assert!(there.inside(&small));
        assert_eq!(asked_for((there.w, there.h), Some((there.w, there.h)), room(small, 1.0)), None);
        let back = fitted(Rect::new(100, 50, there.w, there.h), large, 1.0, wanted, false).unwrap();
        assert_eq!((back.w, back.h), (1700, 900));
        // The same number of the page's pixels at 150%, on a screen with room for it.
        let wide = Rect::new(0, 0, 3840, 2088);
        let at_150 = fitted(back, wide, 1.5, wanted, false).unwrap();
        assert_eq!((at_150.w, at_150.h), (2550, 1350));
        assert_eq!(asked_for((2550, 1350), None, room(wide, 1.5)), Some(wanted));
        // Back to the size it once was given is a size you give it too (nothing is "given" then).
        assert_eq!(asked_for((1280, 780), None, room(large, 1.0)), Some(SIZE));
    }

    #[test]
    fn a_size_with_no_room_for_it_is_brought_into_sight() {
        let area = Rect::new(0, 0, 1920, 1032);
        let (wanted, now) = ((2400.0, 1300.0), Rect::new(-200, -100, 2400, 1300));
        // Started again on a smaller screen than it was made on.
        assert_eq!(fitted(now, area, 1.0, wanted, false), Some(area));
        assert_eq!(fitted(Rect::new(9000, 9000, 1280, 780), area, 1.0, wanted, false), Some(area));
        // Made so large here, over two screens, it stays so while it's on this one; and off it,
        // it's brought back whatever it was.
        assert_eq!(fitted(now, area, 1.0, wanted, true), None);
        assert_eq!(fitted(Rect::new(9000, 9000, 2400, 1300), area, 1.0, wanted, true), Some(area));
    }

    #[test]
    fn on_a_small_screen_your_size_and_the_zoom_go_together() {
        // 1366 x 768 at 100%, 1920 x 1080 at 150%, and one with room for hardly anything.
        for (w, h, scale) in [(1366, 720, 1.0), (1920, 1032, 1.5), (400, 300, 1.0)] {
            let (area, room) = (Rect::new(0, 0, w, h), (w, h, scale));
            let least = least_in(room);
            let first = fitted(Rect::new(0, 0, 1, 1), area, scale, SIZE, false).unwrap();
            // What the app gives it is never under the least it may have, which Windows would
            // make larger again; and it's left alone there.
            assert!(f64::from(first.w) + 1.0 >= least.0 * scale && f64::from(first.h) + 1.0 >= least.1 * scale, "{first:?} {least:?}");
            assert_eq!(fitted(first, area, scale, SIZE, false), None);
        }
        // As wide as the small screen, you have more of the page, not a larger one: the zoom
        // goes by the side with the least room, and all of SIZE is laid out.
        let (area, room) = (Rect::new(0, 0, 1366, 720), (1366, 720, 1.0));
        let wide = asked_for((1366, 704), None, room).unwrap();
        assert!(wide.0 > 1500.0 && wide.1 == SIZE.1, "{wide:?}");
        assert_eq!(fitted(Rect::new(0, 0, 1366, 704), area, 1.0, wide, false), None);
        let zoom = zoom_for((1366.0, 704.0));
        assert!(1366.0 / zoom >= SIZE.0 && 704.0 / zoom >= SIZE.1 && zoom < 1.0);
        // With room for SIZE, that's the least, and there's no zoom at any size.
        assert_eq!(least_in((1920, 1032, 1.0)), SIZE);
        for size in [SIZE, (1500.0, 900.0), (1280.0, 1100.0), (3840.0, 2160.0)] {
            assert_eq!(zoom_for(size), 1.0);
        }
    }

    #[test]
    fn it_starts_on_no_page_that_goes_online() {
        for page in Page::ALL {
            let gated = ["inspect", "arcana", "legions", "battles", "market"].contains(&serde_json::to_value(page).unwrap().as_str().unwrap());
            assert_eq!(page.goes_online(), gated, "{page:?}");
        }
    }

    #[test]
    fn the_page_reads_the_state_by_these_names() {
        let s = up_on(Page::Home);
        s.turn(Page::History, false, KEPT);
        assert_eq!(
            serde_json::to_value(s.state(true, false)).unwrap(),
            json!({ "showing": true, "focused": true, "maximized": false, "on_top": false, "menu_shut": false, "page": "history", "back": true, "frames": [{ "page": "history", "load": 1 }], "out": [], "inspects": 0 })
        );
        // The pages in windows of their own, in the menu's order; the inspect page's, how many.
        for page in [Page::Market, Page::History] {
            pop_out(&s, page);
        }
        for slot in [1, 2] {
            s.outs.claim(Page::Inspect, slot, popout::Keys::new(), Vec::new(), None).unwrap();
        }
        let state = serde_json::to_value(s.state(true, false)).unwrap();
        assert_eq!((&state["out"], &state["inspects"], &state["page"]), (&json!(["history", "market"]), &json!(2), &json!("home")));
        // Out of sight it has no focus either.
        s.set_up(false);
        let state = s.state(true, false);
        assert!(!state.showing && !state.focused);
    }

    /// The windows are wired where a miss would say nothing.
    #[test]
    fn the_windows_are_declared_as_the_app_expects_them() {
        let conf: Value = serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        let windows = conf["app"]["windows"].as_array().unwrap();
        let labels: Vec<&str> = windows.iter().filter_map(|w| w["label"].as_str()).collect();
        assert_eq!(labels, [LAUNCHER, crate::BLACK_MARKET, hud::HUD]);
        let launcher = &windows[0];
        assert_eq!((launcher["url"].as_str(), launcher["width"].as_f64(), launcher["height"].as_f64()), (Some("shell.html"), Some(SIZE.0), Some(SIZE.1)));
        assert_eq!((&launcher["visible"], &launcher["decorations"], &launcher["resizable"], &launcher["maximizable"]), (&json!(false), &json!(false), &json!(true), &json!(true)));
        assert_eq!((launcher["minWidth"].as_f64(), launcher["minHeight"].as_f64()), (Some(SIZE.0), Some(SIZE.1)));
        // (No window goes by the name its size is kept under.)
        assert!(!labels.contains(&SIZE_KEPT));
        // Its own corners need a see-through window without Windows' shadow.
        assert_eq!((&launcher["transparent"], &launcher["shadow"]), (&json!(true), &json!(false)));

        // Each may talk to the app; and only the small window may hide itself: a launcher
        // hidden by a page would leave the app running with no way back to it.
        let capability = |text: &str| -> Value { serde_json::from_str(text).unwrap() };
        let has = |c: &Value, list: &str, what: &str| c[list].as_array().unwrap().iter().any(|x| x == what);
        let all = capability(include_str!("../capabilities/default.json"));
        let small = capability(include_str!("../capabilities/small-window.json"));
        for label in &labels {
            assert!(has(&all, "windows", label), "{label}");
        }
        assert_eq!(small["windows"], json!([crate::BLACK_MARKET]));
        for own in ["core:window:allow-hide", "core:window:allow-set-always-on-top"] {
            assert!(!has(&all, "permissions", own) && has(&small, "permissions", own), "{own}");
        }
    }
}
