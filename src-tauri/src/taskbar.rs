//! A stand-in taskbar for the lyrics screen in full-screen mode, where the lyrics
//! cover Windows' own. Mirrors the real one: your pinned apps in their order,
//! then other open apps, each app's windows grouped under one button. It slides
//! up when the cursor touches the bottom of that screen.

use serde::Serialize;
use std::collections::HashMap;
use std::sync::Mutex;
use std::sync::atomic::{AtomicBool, AtomicIsize, Ordering};
use std::time::{Duration, Instant, SystemTime};
use tauri::{AppHandle, Emitter, Manager};
use windows::Win32::Foundation::{CloseHandle, HWND, LPARAM, POINT, RECT, WPARAM};
use windows::Win32::Graphics::Dwm::{
    DWM_THUMBNAIL_PROPERTIES, DWM_TNP_OPACITY, DWM_TNP_RECTDESTINATION, DWM_TNP_VISIBLE, DWMWA_CLOAKED,
    DwmGetWindowAttribute, DwmQueryThumbnailSourceSize, DwmRegisterThumbnail, DwmUnregisterThumbnail,
    DwmUpdateThumbnailProperties,
};
use windows::Win32::Graphics::Gdi::{MONITOR_DEFAULTTONEAREST, MonitorFromPoint, MonitorFromWindow};
use windows::Win32::System::Com::{
    CLSCTX_INPROC_SERVER, COINIT_MULTITHREADED, CoCreateInstance, CoInitializeEx, IPersistFile, STGM_READ,
};
use windows::Win32::System::Registry::{HKEY_CURRENT_USER, RRF_RT_REG_BINARY, RegGetValueW};
use windows::Win32::System::Threading::{
    GetCurrentProcessId, OpenProcess, PROCESS_NAME_WIN32, PROCESS_QUERY_LIMITED_INFORMATION, QueryFullProcessImageNameW,
};
use windows::Win32::UI::Input::KeyboardAndMouse::{KEYBD_EVENT_FLAGS, KEYEVENTF_KEYUP, VK_LWIN, keybd_event};
use windows::Win32::UI::Shell::{IShellLinkW, ShellExecuteW, ShellLink};
use windows::Win32::UI::WindowsAndMessaging::{
    EnumWindows, FindWindowExW, GW_OWNER, GWL_EXSTYLE, GetCursorPos, GetForegroundWindow, GetWindow, GetWindowLongPtrW,
    GetWindowTextLengthW, GetWindowTextW, GetWindowThreadProcessId, HWND_TOPMOST, IsIconic, IsWindowVisible,
    PostMessageW, SW_HIDE, SW_MINIMIZE, SW_RESTORE, SW_SHOWNA, SW_SHOWNOACTIVATE, SW_SHOWNORMAL, SWP_NOACTIVATE,
    SWP_NOMOVE, SWP_NOSIZE, SetForegroundWindow, SetWindowPos, ShowWindow, WM_CLOSE, WS_EX_APPWINDOW, WS_EX_TOOLWINDOW,
};
use windows::core::{HSTRING, Interface, PCWSTR, PWSTR, w};

/// Room above the bar for the hover previews, in logical px.
pub const PREVIEW_H: f64 = 190.0;

#[derive(Clone)]
struct Pin {
    /// The shortcut in the pinned folder.
    lnk: String,
    /// Its file name without ".lnk" ("Discord"), and that lower-case.
    name: String,
    stem: String,
    /// The program it opens, lower-case (empty for Store apps).
    target: String,
    icon: Option<String>,
}

#[derive(Default)]
pub struct Taskbar {
    /// The user's "show my own taskbar in full-screen mode" setting.
    pub on: AtomicBool,
    /// Where the bar goes (x, y, w, h in physical px), or None when it shouldn't show.
    pub area: Mutex<Option<(i32, i32, i32, i32)>>,
    /// Icons by exe path; extracting one takes a few ms, so each is read once.
    icons: Mutex<HashMap<String, Option<String>>>,
    /// Pinned apps, read again only when the pinned folder changes.
    pins: Mutex<Option<(SystemTime, Vec<Pin>)>>,
    /// The last app window in front that wasn't ours (clicking our bar takes the focus).
    last_front: AtomicIsize,
    /// The hover preview's area on screen (physical px): the bar stays up while the cursor is on it.
    pub preview: Mutex<Option<(i32, i32, i32, i32)>>,
    /// Live DWM thumbnails in the bar's window.
    thumbs: Mutex<Vec<isize>>,
}

/// One button: an app, pinned or not, with its open windows.
#[derive(Serialize)]
pub struct Group {
    key: String,
    title: String,
    icon: Option<String>,
    /// The shortcut to start it from, if it's pinned.
    pin: Option<String>,
    windows: Vec<isize>,
    /// Their titles, in the same order (for the hover previews).
    titles: Vec<String>,
    /// The window of this app that's in front, if any.
    front: Option<isize>,
}

unsafe extern "system" fn collect(hwnd: HWND, out: LPARAM) -> windows::core::BOOL {
    unsafe { (*(out.0 as *mut Vec<HWND>)).push(hwnd) };
    true.into()
}

fn exe_of(pid: u32) -> Option<String> {
    unsafe {
        let h = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid).ok()?;
        let mut buf = [0u16; 1024];
        let mut len = buf.len() as u32;
        let ok = QueryFullProcessImageNameW(h, PROCESS_NAME_WIN32, PWSTR(buf.as_mut_ptr()), &mut len).is_ok();
        let _ = CloseHandle(h);
        ok.then(|| String::from_utf16_lossy(&buf[..len as usize]))
    }
}

/// Windows that would get a button on Windows' own taskbar.
fn shows_on_taskbar(hwnd: HWND, own_pid: u32) -> Option<(String, u32)> {
    unsafe {
        if !IsWindowVisible(hwnd).as_bool() || GetWindow(hwnd, GW_OWNER).is_ok_and(|o| !o.is_invalid()) {
            return None;
        }
        let ex = GetWindowLongPtrW(hwnd, GWL_EXSTYLE) as u32;
        if ex & WS_EX_TOOLWINDOW.0 != 0 && ex & WS_EX_APPWINDOW.0 == 0 {
            return None;
        }
        // Store apps keep hidden ("cloaked") windows around; so do other desktops' windows.
        let mut cloaked = 0u32;
        let _ = DwmGetWindowAttribute(hwnd, DWMWA_CLOAKED, (&mut cloaked as *mut u32).cast(), 4);
        if cloaked != 0 {
            return None;
        }
        let len = GetWindowTextLengthW(hwnd);
        if len == 0 {
            return None;
        }
        let mut buf = vec![0u16; len as usize + 1];
        let n = GetWindowTextW(hwnd, &mut buf);
        let mut pid = 0;
        GetWindowThreadProcessId(hwnd, Some(&mut pid));
        (pid != own_pid).then(|| (String::from_utf16_lossy(&buf[..n as usize]), pid))
    }
}

fn pinned_dir() -> Option<std::path::PathBuf> {
    Some(
        std::path::PathBuf::from(std::env::var_os("APPDATA")?)
            .join(r"Microsoft\Internet Explorer\Quick Launch\User Pinned\TaskBar"),
    )
}

/// The program a shortcut opens.
fn link_target(lnk: &str) -> Option<String> {
    unsafe {
        let link: IShellLinkW = CoCreateInstance(&ShellLink, None, CLSCTX_INPROC_SERVER).ok()?;
        link.cast::<IPersistFile>()
            .ok()?
            .Load(&HSTRING::from(lnk), STGM_READ)
            .ok()?;
        let mut buf = [0u16; 1024];
        link.GetPath(&mut buf, std::ptr::null_mut(), 0).ok()?;
        let n = buf.iter().position(|&c| c == 0).unwrap_or(buf.len());
        Some(String::from_utf16_lossy(&buf[..n]))
    }
}

/// Windows keeps the pinned order in a registry blob that embeds each shortcut's name.
/// We search the blob for names instead of parsing it, so a pin missing from it goes last.
fn pin_order() -> Vec<u8> {
    let key = w!(r"Software\Microsoft\Windows\CurrentVersion\Explorer\Taskband");
    let mut len = 0u32;
    unsafe {
        if RegGetValueW(
            HKEY_CURRENT_USER,
            key,
            w!("Favorites"),
            RRF_RT_REG_BINARY,
            None,
            None,
            Some(&mut len),
        )
        .is_err()
        {
            return Vec::new();
        }
        let mut buf = vec![0u8; len as usize];
        if RegGetValueW(
            HKEY_CURRENT_USER,
            key,
            w!("Favorites"),
            RRF_RT_REG_BINARY,
            None,
            Some(buf.as_mut_ptr().cast()),
            Some(&mut len),
        )
        .is_err()
        {
            return Vec::new();
        }
        buf.truncate(len as usize);
        buf
    }
}

fn read_pins(tb: &Taskbar) -> Vec<Pin> {
    let Some(dir) = pinned_dir() else { return Vec::new() };
    let changed = std::fs::metadata(&dir)
        .and_then(|m| m.modified())
        .unwrap_or(SystemTime::UNIX_EPOCH);
    let mut cache = tb.pins.lock().unwrap();
    if let Some((at, pins)) = cache.as_ref()
        && *at == changed
    {
        return pins.clone();
    }
    let blob = pin_order();
    let mut found: Vec<(usize, Pin)> = std::fs::read_dir(&dir)
        .into_iter()
        .flatten()
        .flatten()
        .filter(|e| e.path().extension().is_some_and(|x| x.eq_ignore_ascii_case("lnk")))
        .map(|e| {
            let path = e.path();
            let lnk = path.to_string_lossy().into_owned();
            let name = e.file_name().to_string_lossy().into_owned();
            let utf16: Vec<u8> = name.encode_utf16().flat_map(|c| c.to_le_bytes()).collect();
            let at = blob
                .windows(utf16.len().max(1))
                .position(|win| win == utf16.as_slice())
                .unwrap_or(usize::MAX);
            let name = path
                .file_stem()
                .map(|s| s.to_string_lossy().into_owned())
                .unwrap_or_default();
            let stem = name.to_lowercase();
            let target = link_target(&lnk).unwrap_or_default().to_lowercase();
            let icon = crate::icons::shell_icon(&lnk, 64);
            (
                at,
                Pin {
                    lnk,
                    name,
                    stem,
                    target,
                    icon,
                },
            )
        })
        .collect();
    found.sort_by_key(|(at, p)| (*at, p.stem.clone()));
    let pins: Vec<Pin> = found.into_iter().map(|(_, p)| p).collect();
    *cache = Some((changed, pins.clone()));
    pins
}

pub fn list(tb: &Taskbar) -> Vec<Group> {
    unsafe {
        let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
    }
    let own = unsafe { GetCurrentProcessId() };
    let front = unsafe { GetForegroundWindow() };
    let mut all: Vec<HWND> = Vec::new();
    unsafe {
        let _ = EnumWindows(Some(collect), LPARAM(&mut all as *mut _ as isize));
    }
    let wins: Vec<(HWND, String, u32)> = all
        .into_iter()
        .filter_map(|h| shows_on_taskbar(h, own).map(|(t, p)| (h, t, p)))
        .collect();
    if wins.iter().any(|(h, _, _)| *h == front) {
        tb.last_front.store(front.0 as isize, Ordering::Relaxed);
    }
    let active = tb.last_front.load(Ordering::Relaxed);

    let mut groups: Vec<Group> = read_pins(tb)
        .into_iter()
        .map(|p| Group {
            key: p.lnk.to_lowercase(),
            title: p.name.clone(),
            icon: p.icon,
            pin: Some(p.lnk),
            windows: vec![],
            titles: vec![],
            front: None,
        })
        .collect();
    let pins = tb
        .pins
        .lock()
        .unwrap()
        .as_ref()
        .map(|(_, p)| p.clone())
        .unwrap_or_default();
    let mut icons = tb.icons.lock().unwrap();
    for (h, title, pid) in wins {
        let hwnd = h.0 as isize;
        let exe = exe_of(pid).unwrap_or_default();
        let lower = exe.to_lowercase();
        let stem = std::path::Path::new(&lower)
            .file_stem()
            .map(|s| s.to_string_lossy().into_owned())
            .unwrap_or_default();
        // A window belongs to a pin that opens its program, or one named after it ("Discord.lnk" starts Update.exe).
        // FIXME: Store apps all run in ApplicationFrameHost.exe, so theirs show apart from their pin.
        let at = pins
            .iter()
            .position(|p| (!p.target.is_empty() && p.target == lower) || (!stem.is_empty() && p.stem == stem));
        let idx = match at.or_else(|| groups.iter().position(|g| g.key == lower)) {
            Some(i) => i,
            None => {
                let icon = icons
                    .entry(exe.clone())
                    .or_insert_with(|| crate::icons::shell_icon(&exe, 64))
                    .clone();
                groups.push(Group {
                    key: lower.clone(),
                    title: title.clone(),
                    icon,
                    pin: None,
                    windows: vec![],
                    titles: vec![],
                    front: None,
                });
                groups.len() - 1
            }
        };
        let g = &mut groups[idx];
        if g.windows.is_empty() {
            g.title = title.clone();
        }
        g.windows.push(hwnd);
        g.titles.push(title);
        if hwnd == active {
            g.front = Some(hwnd);
        }
    }
    groups
}

/// Brings a window forward, or minimises it if it was already in front (like the real taskbar).
pub fn activate(tb: &Taskbar, hwnd: isize) {
    let h = HWND(hwnd as _);
    unsafe {
        if tb.last_front.load(Ordering::Relaxed) == hwnd && !IsIconic(h).as_bool() {
            let _ = ShowWindow(h, SW_MINIMIZE);
            tb.last_front.store(0, Ordering::Relaxed);
        } else {
            if IsIconic(h).as_bool() {
                let _ = ShowWindow(h, SW_RESTORE);
            }
            let _ = SetForegroundWindow(h);
            tb.last_front.store(hwnd, Ordering::Relaxed);
        }
    }
}

/// Starts a pinned app from its shortcut.
pub fn launch(tb: &Taskbar, lnk: &str) {
    // Only shortcuts we listed, so the page can't make us open anything else.
    let known = tb
        .pins
        .lock()
        .unwrap()
        .as_ref()
        .is_some_and(|(_, p)| p.iter().any(|p| p.lnk == lnk));
    if known {
        unsafe {
            ShellExecuteW(None, w!("open"), &HSTRING::from(lnk), None, None, SW_SHOWNORMAL);
        }
    }
}

/// Opens Start, as if the Windows key was pressed.
pub fn start_menu() {
    unsafe {
        keybd_event(VK_LWIN.0 as u8, 0, KEYBD_EVENT_FLAGS(0), 0);
        keybd_event(VK_LWIN.0 as u8, 0, KEYEVENTF_KEYUP, 0);
    }
}

/// Slides the bar up while the cursor rests on the bottom edge of the lyrics screen,
/// and away again shortly after it leaves.
/// ShellExecute with a verb ("open"), a file or program, and optional arguments.
pub fn shell_open(verb: &str, file: &str, args: Option<&str>) {
    unsafe {
        let args = args.map(HSTRING::from);
        ShellExecuteW(
            None,
            &HSTRING::from(verb),
            &HSTRING::from(file),
            args.as_ref().map_or(PCWSTR::null(), |a| PCWSTR(a.as_ptr())),
            PCWSTR::null(),
            SW_SHOWNORMAL,
        );
    }
}

/// A window to preview: where its live thumbnail goes, in client px of the bar's window.
#[derive(serde::Deserialize)]
pub struct Thumb {
    pub hwnd: isize,
    pub x: i32,
    pub y: i32,
    pub w: i32,
    pub h: i32,
}

/// Shows live thumbnails of other windows inside `host` (DWM draws them over the page), each
/// fitted into its box without stretching. An empty list clears them.
pub fn set_thumbs(tb: &Taskbar, host: HWND, items: &[Thumb]) {
    let mut live = tb.thumbs.lock().unwrap();
    for t in live.drain(..) {
        unsafe { _ = DwmUnregisterThumbnail(t) };
    }
    for it in items {
        unsafe {
            let Ok(t) = DwmRegisterThumbnail(host, HWND(it.hwnd as _)) else {
                continue;
            };
            let (mut x, mut y, mut w, mut h) = (it.x, it.y, it.w, it.h);
            if let Ok(src) = DwmQueryThumbnailSourceSize(t)
                && src.cx > 0
                && src.cy > 0
            {
                let k = (w as f64 / src.cx as f64).min(h as f64 / src.cy as f64).min(1.0);
                let (fw, fh) = ((src.cx as f64 * k) as i32, (src.cy as f64 * k) as i32);
                (x, y, w, h) = (x + (w - fw) / 2, y + (h - fh) / 2, fw, fh);
            }
            let props = DWM_THUMBNAIL_PROPERTIES {
                dwFlags: DWM_TNP_RECTDESTINATION | DWM_TNP_VISIBLE | DWM_TNP_OPACITY,
                rcDestination: RECT {
                    left: x,
                    top: y,
                    right: x + w,
                    bottom: y + h,
                },
                opacity: 255,
                fVisible: true.into(),
                ..Default::default()
            };
            _ = DwmUpdateThumbnailProperties(t, &props);
            live.push(t);
        }
    }
}

/// Asks a window to close, as its own close button would.
pub fn close(hwnd: isize) {
    unsafe {
        _ = PostMessageW(Some(HWND(hwnd as _)), WM_CLOSE, WPARAM(0), LPARAM(0));
    }
}

/// Native taskbars we hid, so they can be put back.
static HIDDEN: Mutex<Vec<isize>> = Mutex::new(Vec::new());

/// Windows' own taskbar sits above the lyrics screen. While the stand-in owns that
/// screen (`area`), hide the native bar on it; with `None`, put back what we hid.
fn sync_native_bar(area: Option<(i32, i32, i32, i32)>) {
    let mut hidden = HIDDEN.lock().unwrap();
    let Some((x, y, w, h)) = area else {
        for hw in hidden.drain(..) {
            unsafe { _ = ShowWindow(HWND(hw as _), SW_SHOWNA) };
        }
        return;
    };
    unsafe {
        let screen = MonitorFromPoint(
            POINT {
                x: x + w / 2,
                y: y + h / 2,
            },
            MONITOR_DEFAULTTONEAREST,
        );
        for class in [w!("Shell_TrayWnd"), w!("Shell_SecondaryTrayWnd")] {
            let mut prev = None;
            while let Ok(hw) = FindWindowExW(None, prev, class, None) {
                prev = Some(hw);
                if IsWindowVisible(hw).as_bool() && MonitorFromWindow(hw, MONITOR_DEFAULTTONEAREST) == screen {
                    _ = ShowWindow(hw, SW_HIDE);
                    hidden.push(hw.0 as isize);
                }
            }
        }
    }
}

/// Call on exit so a quit never leaves the native bar hidden.
pub fn restore_native_bar() {
    sync_native_bar(None);
}

pub fn spawn_reveal(app: AppHandle) {
    std::thread::spawn(move || {
        let mut shown = false;
        let mut tick = 0u32;
        let mut left_at: Option<Instant> = None;
        let mut ignoring: Option<bool> = None;
        loop {
            let area = *app.state::<Taskbar>().area.lock().unwrap();
            // No bar to reveal (not in full-screen mode): look only now and then.
            std::thread::sleep(Duration::from_millis(if area.is_some() { 30 } else { 300 }));
            tick = tick.wrapping_add(1);
            // Once a second while active; Explorer can bring its bar back (display changes, restarts).
            if area.is_some() && tick % 33 == 1 || area.is_none() && !HIDDEN.lock().unwrap().is_empty() {
                sync_native_bar(area);
            }
            let Some(bar) = app.get_webview_window("taskbar") else {
                shown = false;
                continue;
            };
            let Some((x, y, w, h)) = area else {
                if shown {
                    shown = false;
                    let _ = bar.hide();
                }
                continue;
            };
            let mut pt = POINT::default();
            if unsafe { GetCursorPos(&mut pt) }.is_err() {
                continue;
            }
            let over_x = pt.x >= x && pt.x < x + w;
            let on_preview = app
                .state::<Taskbar>()
                .preview
                .lock()
                .unwrap()
                .is_some_and(|(px, py, pw, ph)| pt.x >= px && pt.x < px + pw && pt.y >= py && pt.y < py + ph);
            if !shown {
                if over_x && pt.y >= y + h - 3 && pt.y < y + h && !crate::fullscreen::app_has_cursor() {
                    shown = true;
                    left_at = None;
                    if let Ok(hw) = bar.hwnd() {
                        let hw = HWND(hw.0 as _);
                        unsafe {
                            // Above every other always-on-top layer (the edge light), without taking the focus.
                            let _ = SetWindowPos(
                                hw,
                                Some(HWND_TOPMOST),
                                0,
                                0,
                                0,
                                0,
                                SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE,
                            );
                            let _ = ShowWindow(hw, SW_SHOWNOACTIVATE);
                        }
                    }
                    let _ = bar.emit_to("taskbar", "reveal", true);
                }
            } else if on_preview || over_x && pt.y >= y - h / 4 {
                left_at = None;
            } else if left_at.get_or_insert_with(Instant::now).elapsed() > Duration::from_millis(400) {
                shown = false;
                let _ = bar.emit_to("taskbar", "reveal", false);
                std::thread::sleep(Duration::from_millis(220)); // let it slide away
                let _ = bar.hide();
            }
            // The window is taller than the bar, to hold the previews: only the bar and a preview take the mouse.
            if shown {
                let inside = on_preview || over_x && pt.y >= y && pt.y < y + h;
                if ignoring != Some(!inside) {
                    ignoring = Some(!inside);
                    let _ = bar.set_ignore_cursor_events(!inside);
                }
            } else {
                ignoring = None;
            }
        }
    });
}

#[cfg(test)]
mod tests {
    #[test]
    fn lists_without_crashing() {
        let tb = super::Taskbar::default();
        for g in super::list(&tb) {
            assert!(g.pin.is_some() || !g.windows.is_empty());
            println!("{} pinned={} windows={}", g.title, g.pin.is_some(), g.windows.len());
        }
    }
}
