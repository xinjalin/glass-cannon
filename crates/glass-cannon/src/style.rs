//! Native window styling on Windows: the background effect, rounded corners, and a border
//! in the theme's colour; and the overlay's frosted plates.
//!
//! "Frosted" is Windows 11's acrylic backdrop. Windows switches acrylic off whenever a window
//! loses focus, which an overlay always does, so the windows are subclassed to always draw
//! as active (WM_NCACTIVATE is passed on as "active"); focus itself works as usual. On older
//! Windows, which has no backdrop attribute, the legacy acrylic accent is used instead.
//! (The plain blur-behind accent renders solid black on current Windows 11.)

use std::ffi::c_void;

use tauri::{Runtime, WebviewWindow, Window};

use crate::store::Appearance;

const DWMWA_WINDOW_CORNER_PREFERENCE: u32 = 33;
const DWMWA_BORDER_COLOR: u32 = 34;
const DWMWA_SYSTEMBACKDROP_TYPE: u32 = 38;
const DWMWCP_DONOTROUND: u32 = 1;
const DWMWCP_ROUNDSMALL: u32 = 3;
const DWMSBT_NONE: u32 = 1;
const DWMSBT_TRANSIENTWINDOW: u32 = 3;
/// DWMWA_COLOR_NONE: no border at all.
const NO_BORDER: u32 = 0xFFFF_FFFE;
const WM_NCACTIVATE: u32 = 0x0086;
const WCA_ACCENT_POLICY: u32 = 0x13;
const ACCENT_DISABLED: u32 = 0;
const ACCENT_ENABLE_BLURBEHIND: u32 = 3;
const ACCENT_ENABLE_ACRYLICBLURBEHIND: u32 = 4;

#[repr(C)]
struct AccentPolicy {
    state: u32,
    flags: u32,
    gradient: u32,
    animation: u32,
}

#[repr(C)]
struct CompositionData {
    attribute: u32,
    data: *mut c_void,
    size: usize,
}

type SubclassProc = unsafe extern "system" fn(isize, u32, usize, isize, usize, usize) -> isize;
type SetWindowCompositionAttribute = unsafe extern "system" fn(isize, *mut CompositionData) -> i32;

#[link(name = "dwmapi")]
extern "system" {
    fn DwmSetWindowAttribute(hwnd: isize, attribute: u32, value: *const u32, size: u32) -> i32;
}

#[link(name = "comctl32")]
extern "system" {
    fn SetWindowSubclass(hwnd: isize, proc: SubclassProc, id: usize, data: usize) -> i32;
    fn DefSubclassProc(hwnd: isize, msg: u32, wparam: usize, lparam: isize) -> isize;
}

#[link(name = "kernel32")]
extern "system" {
    fn GetModuleHandleA(name: *const u8) -> isize;
    fn GetProcAddress(module: isize, name: *const u8) -> *const c_void;
    fn GetCurrentThreadId() -> u32;
}

/// A place on screen, in physical pixels (Win32's POINT).
#[repr(C)]
#[derive(Clone, Copy)]
struct Point {
    x: i32,
    y: i32,
}

/// What a thread's windows are at (Win32's GUITHREADINFO).
#[repr(C)]
struct ThreadInfo {
    size: u32,
    flags: u32,
    active: isize,
    focus: isize,
    capture: isize,
    menu_owner: isize,
    move_size: isize,
    caret: isize,
    caret_at: [i32; 4],
}

#[link(name = "user32")]
extern "system" {
    fn SetWindowPos(hwnd: isize, after: isize, x: i32, y: i32, cx: i32, cy: i32, flags: u32) -> i32;
    fn ShowWindow(hwnd: isize, how: i32) -> i32;
    fn GetForegroundWindow() -> isize;
    fn IsZoomed(hwnd: isize) -> i32;
    fn WindowFromPoint(at: Point) -> isize;
    fn GetAncestor(hwnd: isize, which: u32) -> isize;
    fn GetGUIThreadInfo(thread: u32, info: *mut ThreadInfo) -> i32;
}

/// Shows a window over the others without taking the focus (the game keeps its keys), where
/// it is, as it is. It's shown by the window library, which keeps track of it (shown behind
/// its back, its hide did nothing: the window wouldn't close), while it can't take the
/// focus; then it's raised and can again, for a click to give it the keys.
pub fn show_quietly<R: Runtime>(window: &WebviewWindow<R>) {
    const HWND_TOP: isize = 0;
    const SWP_NOSIZE: u32 = 0x0001;
    const SWP_NOMOVE: u32 = 0x0002;
    const SWP_NOACTIVATE: u32 = 0x0010;
    let _ = window.set_focusable(false);
    let _ = window.show();
    if let Ok(hwnd) = window.hwnd() {
        let hwnd = hwnd.0 as isize;
        // SAFETY: a plain z-order change on our own window.
        unsafe { SetWindowPos(hwnd, HWND_TOP, 0, 0, 0, 0, SWP_NOSIZE | SWP_NOMOVE | SWP_NOACTIVATE) };
    }
    let _ = window.set_focusable(true);
}

/// Shows a window that hasn't been shown yet as a minimised one: its button is on the taskbar,
/// it's never seen itself, and what's in front stays there. The window library has no word for
/// that (its minimise and its show each bring the focus along), so Windows is asked in one go;
/// the library is told after, and finds it's so already: minimised first, or its show would
/// take that off the window.
pub fn show_minimised<R: Runtime>(window: &WebviewWindow<R>) {
    const SW_SHOWMINNOACTIVE: i32 = 7;
    if let Ok(hwnd) = window.hwnd() {
        // SAFETY: a plain change to our own window.
        unsafe { ShowWindow(hwnd.0 as isize, SW_SHOWMINNOACTIVE) };
    }
    let _ = window.minimize();
    let _ = window.show();
}

/// The window is the one in front.
pub fn in_front<R: Runtime>(window: &WebviewWindow<R>) -> bool {
    // SAFETY: a plain question; the handle is only compared.
    window.hwnd().is_ok_and(|h| h.0 as isize == unsafe { GetForegroundWindow() })
}

/// Nothing lies over the window's middle: it's there to be seen, whatever is in front. (What
/// clicks go through, as the overlay where it has no widget, is nothing.)
pub fn uncovered<R: Runtime>(window: &WebviewWindow<R>) -> bool {
    const GA_ROOT: u32 = 2;
    let (Ok(hwnd), Some(r)) = (window.hwnd(), crate::settings::outer_rect(window)) else { return false };
    // SAFETY: plain questions; the handles are only compared.
    let there = unsafe { GetAncestor(WindowFromPoint(Point { x: r.x + r.w / 2, y: r.y + r.h / 2 }), GA_ROOT) };
    there == hwnd.0 as isize
}

/// The window is being dragged now. (Asked on the main thread, whose windows they are.)
pub fn being_moved<R: Runtime>(window: &WebviewWindow<R>) -> bool {
    let mut info = ThreadInfo { size: std::mem::size_of::<ThreadInfo>() as u32, flags: 0, active: 0, focus: 0, capture: 0, menu_owner: 0, move_size: 0, caret: 0, caret_at: [0; 4] };
    // SAFETY: a plain question about our own thread; the struct is laid out as Windows has it
    // and says its size.
    let known = unsafe { GetGUIThreadInfo(GetCurrentThreadId(), &mut info) } != 0;
    known && window.hwnd().is_ok_and(|h| h.0 as isize == info.move_size)
}

/// The window fills its screen, as Windows has it now.
pub fn zoomed<R: Runtime>(window: &Window<R>) -> bool {
    // SAFETY: a plain question about our own window.
    window.hwnd().is_ok_and(|h| unsafe { IsZoomed(h.0 as isize) } != 0)
}

/// Puts a window that's kept on top over the others that are (the overlay, come up since).
pub fn to_top<R: Runtime>(window: &WebviewWindow<R>) {
    const HWND_TOPMOST: isize = -1;
    const SWP_NOSIZE: u32 = 0x0001;
    const SWP_NOMOVE: u32 = 0x0002;
    const SWP_NOACTIVATE: u32 = 0x0010;
    let Ok(hwnd) = window.hwnd() else { return };
    // SAFETY: a plain z-order change on our own window.
    unsafe {
        SetWindowPos(hwnd.0 as isize, HWND_TOPMOST, 0, 0, 0, 0, SWP_NOSIZE | SWP_NOMOVE | SWP_NOACTIVATE);
    }
}

/// Puts the window just behind the one in front (the game, when it comes back to it).
pub fn behind_front<R: Runtime>(window: &WebviewWindow<R>) {
    const SWP_NOSIZE: u32 = 0x0001;
    const SWP_NOMOVE: u32 = 0x0002;
    const SWP_NOACTIVATE: u32 = 0x0010;
    let Ok(hwnd) = window.hwnd() else { return };
    let hwnd = hwnd.0 as isize;
    // SAFETY: a plain z-order change on our own window; the one in front is only named, as
    // the place to go, and nothing is done to it.
    unsafe {
        let front = GetForegroundWindow();
        if front != 0 && front != hwnd {
            SetWindowPos(hwnd, front, 0, 0, 0, 0, SWP_NOSIZE | SWP_NOMOVE | SWP_NOACTIVATE);
        }
    }
}

/// Keeps the window's frame (and so its acrylic) in the active state.
unsafe extern "system" fn always_active(
    hwnd: isize,
    msg: u32,
    wparam: usize,
    lparam: isize,
    _id: usize,
    _data: usize,
) -> isize {
    let wparam = if msg == WM_NCACTIVATE { 1 } else { wparam };
    DefSubclassProc(hwnd, msg, wparam, lparam)
}

/// The undocumented accent API; looked up at runtime because user32.lib doesn't export it.
fn set_accent(hwnd: isize, state: u32) {
    // Acrylic needs a non-zero tint alpha to show; the page draws the real tint.
    set_accent_tinted(hwnd, state, 0x0100_0000);
}

/// The accent API with its tint (0xAABBGGRR).
fn set_accent_tinted(hwnd: isize, state: u32, gradient: u32) {
    // SAFETY: both names are NUL-terminated, and the function's signature is stable since
    // Windows 7. The policy outlives the call.
    unsafe {
        let user32 = GetModuleHandleA(c"user32.dll".as_ptr().cast());
        let f = GetProcAddress(user32, c"SetWindowCompositionAttribute".as_ptr().cast());
        if f.is_null() {
            return;
        }
        let f: SetWindowCompositionAttribute = std::mem::transmute(f);
        let mut policy = AccentPolicy { state, flags: 0, gradient, animation: 0 };
        let mut data = CompositionData {
            attribute: WCA_ACCENT_POLICY,
            data: &mut policy as *mut AccentPolicy as *mut c_void,
            size: std::mem::size_of::<AccentPolicy>(),
        };
        f(hwnd, &mut data);
    }
}

/// A muted version of each theme's accent for the window border, as `0xRRGGBB`.
fn border_rgb(theme: &str) -> u32 {
    match theme {
        // Night's frame is as quiet as its panels.
        "night" => 0x2c2f37,
        "lavender" => 0x9c88cf,
        "mint" => 0x6fb592,
        "sky" => 0x6fa3cc,
        "amber" => 0xc99a52,
        "mono" => 0xa8a8a8,
        "seafoam" => 0x5f8c84,
        "seafoam-light" => 0x76ada3,
        "scarlet" => 0xb52a1d,
        "teal" => 0x598392,
        "indigo" => 0x4a5591,
        "tier1" => 0x8f7230,
        // Pale gold, violet enamel, and the silver of dusk between the two.
        "elyos" => 0x8f8356,
        "asmodian" => 0x6a56a8,
        "daeva" => 0x6f7690,
        hex if hex.len() == 7 && hex.starts_with('#') => match u32::from_str_radix(&hex[1..], 16) {
            // A picked colour, made readable as the pages make it, a little darker (as the
            // built-in themes' frames are than their accents).
            Ok(rgb) => darker(readable(rgb)),
            Err(_) => 0xc98a86,
        },
        _ => 0xc98a86, // rose
    }
}

/// Lightness every picked colour is raised to, keeping its hue (theme.js does the same).
const MIN_LIGHTNESS: f64 = 0.62;

fn readable(rgb: u32) -> u32 {
    let [r, g, b] = [rgb >> 16 & 0xff, rgb >> 8 & 0xff, rgb & 0xff].map(|c| f64::from(c) / 255.0);
    let (max, min) = (r.max(g).max(b), r.min(g).min(b));
    let l = (max + min) / 2.0;
    if l >= MIN_LIGHTNESS {
        return rgb;
    }
    let d = max - min;
    let s = if d == 0.0 { 0.0 } else { d / (1.0 - (2.0 * l - 1.0).abs()) };
    let h = if d == 0.0 {
        0.0
    } else if max == r {
        ((g - b) / d).rem_euclid(6.0)
    } else if max == g {
        (b - r) / d + 2.0
    } else {
        (r - g) / d + 4.0
    };
    let c = (1.0 - (2.0 * MIN_LIGHTNESS - 1.0).abs()) * s;
    let x = c * (1.0 - (h % 2.0 - 1.0).abs());
    let m = MIN_LIGHTNESS - c / 2.0;
    let (r1, g1, b1) = match h as u32 % 6 {
        0 => (c, x, 0.0),
        1 => (x, c, 0.0),
        2 => (0.0, c, x),
        3 => (0.0, x, c),
        4 => (x, 0.0, c),
        _ => (c, 0.0, x),
    };
    let to = |v: f64| ((v + m) * 255.0).round().clamp(0.0, 255.0) as u32;
    to(r1) << 16 | to(g1) << 8 | to(b1)
}

fn darker(rgb: u32) -> u32 {
    let to = |c: u32| (f64::from(c) * 0.83).round() as u32;
    to(rgb >> 16 & 0xff) << 16 | to(rgb >> 8 & 0xff) << 8 | to(rgb & 0xff)
}

/// Styles the black market's small window for the given appearance: solid (its page has its
/// own background, whatever the background chosen for the overlay), small rounded corners, a
/// shadow, and a border in the theme's colour.
pub fn apply<R: Runtime>(window: &WebviewWindow<R>, a: &Appearance) {
    let _ = window.set_shadow(true);
    // Lines of your own colour make the frame too.
    let border = match u32::from_str_radix(a.line_color.trim_start_matches('#'), 16) {
        Ok(rgb) if a.line_color.len() == 7 => rgb,
        _ => border_rgb(&a.theme),
    };
    frame(window, false, DWMWCP_ROUNDSMALL, colorref(border));
}

/// A blur plate under an overlay widget: Windows' light blur (through the accent API; the
/// newer system backdrop is a heavier frost), small rounded corners (as the widgets'), no
/// border, kept on while the window isn't active (it never is).
pub fn plate<R: Runtime>(window: &WebviewWindow<R>) {
    let _ = window.set_shadow(false);
    frame(window, false, DWMWCP_ROUNDSMALL, NO_BORDER);
    let Ok(hwnd) = window.hwnd() else { return };
    let hwnd = hwnd.0 as isize;
    let _ = window.run_on_main_thread(move || set_accent_tinted(hwnd, ACCENT_ENABLE_BLURBEHIND, 0));
}

/// The launcher draws its own corners (6 px: Windows only has about 4 or 8) and edge in its
/// see-through window, so Windows' own are off; its shadow goes with them, as it would
/// follow the window's square and not what's drawn.
pub fn launcher<R: Runtime>(window: &WebviewWindow<R>) {
    let _ = window.set_shadow(false);
    frame(window, false, DWMWCP_DONOTROUND, NO_BORDER);
}

/// 0xRRGGBB as Windows' COLORREF (0x00BBGGRR).
fn colorref(rgb: u32) -> u32 {
    (rgb & 0xff) << 16 | (rgb & 0xff00) | (rgb >> 16 & 0xff)
}

/// Puts the backdrop (frosted or none), corners and border on a window, kept as if active.
fn frame<R: Runtime>(window: &WebviewWindow<R>, frosted: bool, corners: u32, border: u32) {
    let Ok(hwnd) = window.hwnd() else { return };
    let hwnd = hwnd.0 as isize;
    // Subclassing has to happen on the thread that owns the window.
    let _ = window.run_on_main_thread(move || {
        // SAFETY: plain DWM and subclass calls on our own window with 4-byte values.
        unsafe {
            SetWindowSubclass(hwnd, always_active, 1, 0);
            let backdrop = if frosted { DWMSBT_TRANSIENTWINDOW } else { DWMSBT_NONE };
            let modern = DwmSetWindowAttribute(hwnd, DWMWA_SYSTEMBACKDROP_TYPE, &backdrop, 4) == 0;
            if !modern {
                set_accent(hwnd, if frosted { ACCENT_ENABLE_ACRYLICBLURBEHIND } else { ACCENT_DISABLED });
            }
            DwmSetWindowAttribute(hwnd, DWMWA_WINDOW_CORNER_PREFERENCE, &corners, 4);
            DwmSetWindowAttribute(hwnd, DWMWA_BORDER_COLOR, &border, 4);
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Windows refuses the question for a struct of any other size.
    #[test]
    fn what_a_threads_windows_are_at_is_asked_as_windows_has_it() {
        assert_eq!(std::mem::size_of::<ThreadInfo>(), 72);
        let mut info = ThreadInfo { size: 72, flags: 0, active: 0, focus: 0, capture: 0, menu_owner: 0, move_size: 0, caret: 0, caret_at: [0; 4] };
        // SAFETY: as in `being_moved`; this thread has no windows.
        unsafe { GetGUIThreadInfo(GetCurrentThreadId(), &mut info) };
        assert_eq!(info.move_size, 0);
    }

    #[test]
    fn picked_colours_frame_the_window_readably() {
        // As theme.js makes them: #102040 -> #648bd8, #202020 -> #9e9e9e; light ones stay.
        assert_eq!(readable(0x102040), 0x648bd8);
        assert_eq!(readable(0x202020), 0x9e9e9e);
        assert_eq!(readable(0xf2a8a4), 0xf2a8a4);
        // Between red and magenta (more blue than green), where theme.js once went wrong.
        assert_eq!(readable(0xeb0feb), 0xf349f3);
        assert_eq!(readable(0xeb0f58), 0xf34981);
        assert_eq!(border_rgb("#f2a8a4"), 0xc98b88);
        assert_eq!(border_rgb("rose"), 0xc98a86);
        assert_eq!(border_rgb("night"), 0x2c2f37);
        assert_eq!(border_rgb("tier1"), 0x8f7230);
        assert_eq!(border_rgb("elyos"), 0x8f8356);
        assert_eq!(border_rgb("asmodian"), 0x6a56a8);
        assert_eq!(border_rgb("daeva"), 0x6f7690);
        // Every theme has a frame of its own: rose's is also what an unknown name gets.
        for theme in crate::store::THEMES.iter().filter(|t| **t != "rose") {
            assert_ne!(border_rgb(theme), border_rgb("rose"), "{theme}");
        }
        let frames: std::collections::BTreeSet<u32> = crate::store::THEMES.iter().map(|t| border_rgb(t)).collect();
        assert_eq!(frames.len(), crate::store::THEMES.len());
    }
}
