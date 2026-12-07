mod audio;
mod fullscreen;
mod hardware;
mod icons;
mod media;
mod notify;
mod system;
mod taskbar;

use media::Artwork;
use serde::Deserialize;
use std::fs;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use tauri::{
    AppHandle, Emitter, Manager, PhysicalPosition, PhysicalSize, WebviewWindow,
    menu::{Menu, MenuItem, PredefinedMenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
};

fn data_dir(app: &AppHandle, sub: &str) -> Result<PathBuf, String> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?.join(sub);
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir)
}

/// Cache keys come from the frontend as hashes; refuse anything that could escape the folder.
fn safe_key(key: &str) -> Result<&str, String> {
    if !key.is_empty() && key.len() <= 64 && key.chars().all(|c| c.is_ascii_alphanumeric() || c == '-') {
        Ok(key)
    } else {
        Err("bad cache key".into())
    }
}

#[tauri::command]
fn cache_get(app: AppHandle, key: String) -> Result<Option<String>, String> {
    let path = data_dir(&app, "cache")?.join(format!("{}.json", safe_key(&key)?));
    Ok(fs::read_to_string(path).ok())
}

#[tauri::command]
fn cache_put(app: AppHandle, key: String, value: String) -> Result<(), String> {
    let path = data_dir(&app, "cache")?.join(format!("{}.json", safe_key(&key)?));
    fs::write(path, value).map_err(|e| e.to_string())
}

/// Looks for `<Artist> - <Title>.{ttml,elrc,lrc}` in the app's `lyrics` folder (case-insensitive).
/// Returns `[extension, content]`.
#[tauri::command]
fn local_lyrics(app: AppHandle, artist: String, title: String) -> Result<Option<(String, String)>, String> {
    let dir = data_dir(&app, "lyrics")?;
    let want = format!("{} - {}", artist, title).to_lowercase();
    let files: Vec<PathBuf> = fs::read_dir(&dir)
        .map_err(|e| e.to_string())?
        .flatten()
        .map(|e| e.path())
        .collect();
    for ext in ["ttml", "elrc", "lrc"] {
        let hit = files.iter().find(|p| {
            p.extension().is_some_and(|x| x.eq_ignore_ascii_case(ext))
                && p.file_stem()
                    .is_some_and(|s| s.to_string_lossy().to_lowercase() == want)
        });
        if let Some(p) = hit {
            let text = fs::read_to_string(p).map_err(|e| e.to_string())?;
            return Ok(Some((ext.to_string(), text)));
        }
    }
    Ok(None)
}

#[tauri::command]
fn open_lyrics_folder(app: AppHandle) -> Result<(), String> {
    let dir = data_dir(&app, "lyrics")?;
    std::process::Command::new("explorer")
        .arg(dir)
        .spawn()
        .map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
fn get_artwork(art: tauri::State<Artwork>) -> Option<(String, String)> {
    art.0.lock().unwrap().clone()
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Layout {
    /// "stage": fills a whole monitor, kept behind other windows like a wallpaper.
    /// "overlay": transparent, on top of everything, along the bottom of the screen.
    mode: String,
    /// "strip" gets a short overlay; the bigger styles get a tall one.
    style: String,
    /// Index into the monitor list; None picks a second monitor for the stage if there is one.
    monitor: Option<usize>,
    /// Overlay only: where you arranged it, as (x, y) from the monitor's top-left and (w, h), physical px.
    #[serde(default)]
    rect: Option<(i32, i32, u32, u32)>,
}

/// Set while you've switched the lyrics off; a re-layout (say, the taskbar toggle) must not bring them back.
static LYRICS_OFF: AtomicBool = AtomicBool::new(false);

/// Places the lyrics window. Returns `(chosen monitor index, monitor count)`.
#[tauri::command]
async fn apply_layout(app: AppHandle, layout: Layout) -> Result<(usize, usize), String> {
    let win = app.get_webview_window("overlay").ok_or("no window")?;
    let e = |x: tauri::Error| x.to_string();
    let monitors = win.available_monitors().map_err(e)?;
    if monitors.is_empty() {
        return Err("no monitors".into());
    }
    let primary = win.primary_monitor().map_err(e)?;
    let is_primary = |m: &tauri::Monitor| primary.as_ref().is_some_and(|p| p.position() == m.position());
    let idx = match layout.monitor {
        Some(i) => i % monitors.len(),
        None if layout.mode == "stage" => monitors.iter().position(|m| !is_primary(m)).unwrap_or(0),
        None => monitors.iter().position(is_primary).unwrap_or(0),
    };
    let mon = &monitors[idx];

    if layout.mode == "stage" {
        win.set_always_on_top(false).map_err(e)?;
        win.set_always_on_bottom(true).map_err(e)?;
        win.set_size(*mon.size()).map_err(e)?;
        win.set_position(*mon.position()).map_err(e)?;
    } else {
        win.set_always_on_bottom(false).map_err(e)?;
        win.set_always_on_top(true).map_err(e)?;
        let area = mon.work_area();
        let scale = mon.scale_factor();
        let w = (area.size.width as f64 * if layout.style == "strip" { 0.7 } else { 0.8 }) as u32;
        let h = if layout.style == "strip" {
            (190.0 * scale) as u32
        } else {
            (area.size.height as f64 * 0.45) as u32
        };
        let margin = (40.0 * scale) as i32;
        let (mx, my) = (mon.position().x, mon.position().y);
        let (msw, msh) = (mon.size().width, mon.size().height);
        // Your own arrangement, if it still fits on this screen.
        match layout.rect.filter(|&(x, y, rw, rh)| {
            x >= 0 && y >= 0 && rw >= 200 && rh >= 80 && x as u32 + rw <= msw && y as u32 + rh <= msh
        }) {
            Some((x, y, rw, rh)) => {
                win.set_size(PhysicalSize::new(rw, rh)).map_err(e)?;
                win.set_position(PhysicalPosition::new(mx + x, my + y)).map_err(e)?;
            }
            None => {
                win.set_size(PhysicalSize::new(w, h)).map_err(e)?;
                win.set_position(PhysicalPosition::new(
                    area.position.x + (area.size.width as i32 - w as i32) / 2,
                    area.position.y + area.size.height as i32 - h as i32 - margin,
                ))
                .map_err(e)?;
            }
        }
    }
    // Click-through, unless you're arranging it (spawn_overlay_hover opens up the album card's controls).
    win.set_ignore_cursor_events(
        !app.state::<OverlayHit>()
            .arranging
            .load(std::sync::atomic::Ordering::Relaxed),
    )
    .map_err(e)?;
    let lyrics_off = LYRICS_OFF.load(Ordering::Relaxed);
    if !lyrics_off {
        win.show().map_err(e)?;
    }
    // Full-screen lyrics cover Windows' taskbar on that screen, so bring our own (if wanted).
    // With the lyrics off nothing covers it, so the native one stays.
    let tb = app.state::<taskbar::Taskbar>();
    if layout.mode == "stage" && !lyrics_off && tb.on.load(std::sync::atomic::Ordering::Relaxed) {
        let bar = spawn_window(&app, "taskbar").map_err(e)?;
        // Placed here, hidden; taskbar::spawn_reveal shows it when the cursor reaches the bottom edge.
        let h = (48.0 * mon.scale_factor()) as u32;
        // Taller than the bar itself: the hover previews rise into the extra room.
        let tall = h + (taskbar::PREVIEW_H * mon.scale_factor()) as u32;
        let (x, y) = (mon.position().x, mon.position().y + mon.size().height as i32 - h as i32);
        bar.set_size(PhysicalSize::new(mon.size().width, tall)).map_err(e)?;
        bar.set_position(PhysicalPosition::new(x, y + h as i32 - tall as i32))
            .map_err(e)?;
        bar.set_always_on_top(true).map_err(e)?;
        *tb.area.lock().unwrap() = Some((x, y, mon.size().width as i32, h as i32));
    } else {
        *tb.area.lock().unwrap() = None;
        close_window(&app, "taskbar");
    }
    // The edge light moves with the lyrics.
    if let Some(g) = app.get_webview_window("glow")
        && g.is_visible().unwrap_or(false)
    {
        fit_glow(&g, mon).map_err(e)?;
    }
    Ok((idx, monitors.len()))
}

/// Media keys for the notch. Async so the blocking WinRT calls stay off the main thread.
#[tauri::command]
async fn media_control(action: String, position_ms: Option<f64>) -> Result<(), String> {
    media::control(&action, position_ms).map_err(|e| e.to_string())
}

/// Windows that exist only while they're in use: each one is a whole WebView2 process,
/// so the edge light, mini player and stand-in taskbar are built on demand (`"create": false`).
fn spawn_window(app: &AppHandle, label: &str) -> tauri::Result<WebviewWindow> {
    if let Some(w) = app.get_webview_window(label) {
        return Ok(w);
    }
    let cfg = app
        .config()
        .app
        .windows
        .iter()
        .find(|w| w.label == label)
        .ok_or(tauri::Error::WindowNotFound)?;
    let w = tauri::WebviewWindowBuilder::from_config(app, cfg)?.build()?;
    if label == "glow" {
        no_activate(&w);
    }
    Ok(w)
}

fn close_window(app: &AppHandle, label: &str) {
    if let Some(w) = app.get_webview_window(label) {
        let _ = w.destroy();
    }
}

// async: building a window inside a sync command deadlocks WebView2 on Windows.
#[tauri::command]
async fn player_enable(app: AppHandle, on: bool) -> Result<(), String> {
    if on {
        spawn_window(&app, "player").map(|_| ()).map_err(|e| e.to_string())
    } else {
        close_window(&app, "player");
        Ok(())
    }
}

/// The shell's icon for a file or folder the user dropped on the notch.
#[tauri::command]
async fn file_icon(path: String) -> Option<String> {
    use windows::Win32::System::Com::{COINIT_MULTITHREADED, CoInitializeEx};
    unsafe {
        let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
    }
    icons::shell_icon(&path, 64)
}

#[tauri::command]
fn open_path(path: String) -> Result<(), String> {
    if !std::path::Path::new(&path).exists() {
        return Err("it's gone".into());
    }
    taskbar::shell_open("open", &path, None);
    Ok(())
}

#[tauri::command]
fn battery() -> Option<hardware::Battery> {
    hardware::battery()
}

// async: Core Audio wants a COM thread of its own, not the main one.
#[tauri::command]
async fn volume_get() -> Option<hardware::Volume> {
    hardware::volume()
}

#[tauri::command]
async fn volume_set(level: Option<f32>, muted: Option<bool>) -> Result<(), String> {
    hardware::set_volume(level, muted)
}

/// Opens a release page in the browser. Only this project's GitHub pages: the URL comes from a web response.
#[tauri::command]
fn open_url(url: String) -> Result<(), String> {
    if !url.starts_with("https://github.com/neol1no/linya/") {
        return Err("not a Linya page".into());
    }
    taskbar::shell_open("open", &url, None);
    Ok(())
}

#[tauri::command]
fn reveal_path(path: String) -> Result<(), String> {
    if !std::path::Path::new(&path).exists() {
        return Err("it's gone".into());
    }
    taskbar::shell_open("open", "explorer.exe", Some(&format!("/select,\"{path}\"")));
    Ok(())
}

/// The notch window never changes size (resizing a transparent window flickers).
/// Instead it is click-through except over the black blob, whose size the page
/// reports here in logical px.
#[derive(Default)]
struct NotchHit(Mutex<(f64, f64)>);

/// `width` and `height` (logical px, before `zoom`) leave room for the open panel; `zoom` is the
/// notch's size setting; `monitor` indexes Windows' monitor list, None for the main screen.
#[tauri::command]
fn notch_place(
    app: AppHandle,
    visible: bool,
    width: f64,
    height: f64,
    zoom: f64,
    monitor: Option<usize>,
) -> Result<(), String> {
    let win = app.get_webview_window("notch").ok_or("no notch window")?;
    let e = |x: tauri::Error| x.to_string();
    if !visible {
        return win.hide().map_err(e);
    }
    let monitors = win.available_monitors().map_err(e)?;
    let mon = match monitor.and_then(|i| monitors.get(i)) {
        Some(m) => m.clone(),
        None => win.primary_monitor().map_err(e)?.ok_or("no monitor")?,
    };
    let scale = mon.scale_factor();
    let k = scale * zoom.clamp(0.5, 2.0);
    let (w, h) = ((width * k) as u32, (height * k) as u32);
    win.set_size(PhysicalSize::new(w, h)).map_err(e)?;
    win.set_position(PhysicalPosition::new(
        mon.position().x + (mon.size().width as i32 - w as i32) / 2,
        mon.position().y,
    ))
    .map_err(e)?;
    if !win.is_visible().unwrap_or(false) {
        win.set_always_on_top(true).map_err(e)?;
        win.show().map_err(e)?;
    }
    Ok(())
}

/// Monitors for the settings' screen picker, in the order apply_layout counts them.
#[derive(serde::Serialize)]
struct MonitorInfo {
    x: i32,
    y: i32,
    w: u32,
    h: u32,
    primary: bool,
}

#[tauri::command]
fn monitors_info(app: AppHandle) -> Result<Vec<MonitorInfo>, String> {
    let win = app.get_webview_window("overlay").ok_or("no window")?;
    let primary = win.primary_monitor().map_err(|e| e.to_string())?;
    Ok(win
        .available_monitors()
        .map_err(|e| e.to_string())?
        .iter()
        .map(|m| MonitorInfo {
            x: m.position().x,
            y: m.position().y,
            w: m.size().width,
            h: m.size().height,
            primary: primary.as_ref().is_some_and(|p| p.position() == m.position()),
        })
        .collect())
}

/// The lyrics window is click-through, except over a part the page asks for (the album
/// card's controls), or everywhere while you arrange it from the settings.
#[derive(Default)]
struct OverlayHit {
    /// (x, y, w, h) in logical px within the window.
    rect: Mutex<Option<(f64, f64, f64, f64)>>,
    arranging: AtomicBool,
}

#[tauri::command]
fn overlay_hit(hit: tauri::State<OverlayHit>, rect: Option<(f64, f64, f64, f64)>) {
    *hit.rect.lock().unwrap() = rect;
}

#[tauri::command]
fn overlay_arrange(app: AppHandle, hit: tauri::State<OverlayHit>, on: bool) -> Result<(), String> {
    hit.arranging.store(on, std::sync::atomic::Ordering::Relaxed);
    let win = app.get_webview_window("overlay").ok_or("no window")?;
    win.set_resizable(on).map_err(|e| e.to_string())?;
    win.set_ignore_cursor_events(!on).map_err(|e| e.to_string())
}

fn spawn_overlay_hover(app: AppHandle) {
    std::thread::spawn(move || {
        let mut ignoring = true;
        loop {
            let hit = app.state::<OverlayHit>();
            let rect = *hit.rect.lock().unwrap();
            // Only the album card has controls to hover; every other style can sleep.
            std::thread::sleep(std::time::Duration::from_millis(if rect.is_some() { 40 } else { 250 }));
            if hit.arranging.load(std::sync::atomic::Ordering::Relaxed) {
                ignoring = false;
                continue;
            }
            let Some(win) = app.get_webview_window("overlay") else {
                continue;
            };
            let inside = match (rect, win.cursor_position(), win.inner_position(), win.scale_factor()) {
                (Some((x, y, w, h)), Ok(c), Ok(p), Ok(s)) if win.is_visible().unwrap_or(false) => {
                    let (cx, cy) = ((c.x - p.x as f64) / s, (c.y - p.y as f64) / s);
                    cx >= x && cx <= x + w && cy >= y && cy <= y + h && !fullscreen::app_has_cursor()
                }
                _ => false,
            };
            if ignoring == inside {
                ignoring = !inside;
                let _ = win.set_ignore_cursor_events(ignoring);
            }
        }
    });
}

#[tauri::command]
fn taskbar_enabled(tb: tauri::State<taskbar::Taskbar>, on: bool) {
    tb.on.store(on, std::sync::atomic::Ordering::Relaxed);
}

// async: enumerating windows and reading icons stays off the main thread.
#[tauri::command]
async fn taskbar_windows(app: AppHandle) -> Vec<taskbar::Group> {
    taskbar::list(&app.state::<taskbar::Taskbar>())
}

#[tauri::command]
fn taskbar_activate(tb: tauri::State<taskbar::Taskbar>, hwnd: isize) {
    taskbar::activate(&tb, hwnd);
}

#[tauri::command]
fn taskbar_launch(tb: tauri::State<taskbar::Taskbar>, lnk: String) {
    taskbar::launch(&tb, &lnk);
}

#[tauri::command]
fn taskbar_close(hwnd: isize) {
    taskbar::close(hwnd);
}

/// Live thumbnails for the hover preview. `items` sit at client px in the bar's window; `area` is the whole
/// preview as (x, y, w, h) in the same px, or None to clear it all.
#[tauri::command]
fn taskbar_preview(
    app: AppHandle,
    tb: tauri::State<taskbar::Taskbar>,
    items: Vec<taskbar::Thumb>,
    area: Option<(f64, f64, f64, f64)>,
) -> Result<(), String> {
    let win = app.get_webview_window("taskbar").ok_or("no taskbar")?;
    let s = win.scale_factor().map_err(|e| e.to_string())?;
    let origin = win.inner_position().map_err(|e| e.to_string())?;
    let px = |v: i32| (v as f64 * s) as i32;
    let items: Vec<_> = items
        .into_iter()
        .map(|t| taskbar::Thumb {
            x: px(t.x),
            y: px(t.y),
            w: px(t.w),
            h: px(t.h),
            ..t
        })
        .collect();
    let hwnd = win.hwnd().map_err(|e| e.to_string())?;
    taskbar::set_thumbs(&tb, windows::Win32::Foundation::HWND(hwnd.0 as _), &items);
    *tb.preview.lock().unwrap() = area.map(|(x, y, w, h)| {
        (
            origin.x + (x * s) as i32,
            origin.y + (y * s) as i32,
            (w * s) as i32,
            (h * s) as i32,
        )
    });
    Ok(())
}

#[tauri::command]
fn taskbar_start() {
    taskbar::start_menu();
}

#[tauri::command]
fn system_stats(prev: tauri::State<system::CpuTimes>) -> Result<system::Stats, String> {
    system::read(&prev).map_err(|e| e.to_string())
}

/// Which key, held, lets the notch work while a full-screen app has the cursor: "off", "alt", "ctrl" or "shift".
#[tauri::command]
fn notch_game_key(key: String) {
    fullscreen::set_override_key(&key);
}

#[tauri::command]
fn notch_hit(hit: tauri::State<NotchHit>, width: f64, height: f64) {
    *hit.0.lock().unwrap() = (width, height);
}

/// Lets clicks through the notch window everywhere but the blob (top centre).
fn spawn_notch_hover(app: AppHandle) {
    std::thread::spawn(move || {
        let mut ignoring = None;
        let mut latched = false;
        loop {
            let Some(win) = app.get_webview_window("notch") else {
                std::thread::sleep(std::time::Duration::from_millis(500));
                continue;
            };
            // Hidden: nothing to hover, so look only now and then.
            if !win.is_visible().unwrap_or(false) {
                std::thread::sleep(std::time::Duration::from_millis(300));
                continue;
            }
            std::thread::sleep(std::time::Duration::from_millis(25));
            let (Ok(c), Ok(p), Ok(sz), Ok(scale)) = (
                win.cursor_position(),
                win.outer_position(),
                win.outer_size(),
                win.scale_factor(),
            ) else {
                continue;
            };
            let (bw, bh) = *app.state::<NotchHit>().0.lock().unwrap();
            let cx = p.x as f64 + sz.width as f64 / 2.0;
            // A game in front owns the cursor: a stray flick over the notch mustn't grab the click.
            // Holding the chosen key lifts that, and the notch then stays usable until the cursor leaves it.
            let over = (c.x - cx).abs() <= bw * scale / 2.0 && c.y >= p.y as f64 && c.y <= p.y as f64 + bh * scale;
            let inside = over && (latched || !fullscreen::app_has_cursor());
            latched = inside;
            if ignoring != Some(!inside) {
                ignoring = Some(!inside);
                let _ = win.set_ignore_cursor_events(!inside);
            }
        }
    });
}

/// Clicking a window with this style doesn't take focus from the app you're in.
fn no_activate(win: &tauri::WebviewWindow) {
    use windows::Win32::Foundation::HWND;
    use windows::Win32::UI::WindowsAndMessaging::{
        GWL_EXSTYLE, GetWindowLongPtrW, SetWindowLongPtrW, WS_EX_NOACTIVATE,
    };
    if let Ok(h) = win.hwnd() {
        let hwnd = HWND(h.0 as _);
        unsafe {
            let ex = GetWindowLongPtrW(hwnd, GWL_EXSTYLE);
            SetWindowLongPtrW(hwnd, GWL_EXSTYLE, ex | WS_EX_NOACTIVATE.0 as isize);
        }
    }
}

/// The edge light: a click-through layer over the whole primary monitor.
#[tauri::command]
async fn glow_place(app: AppHandle, audio: tauri::State<'_, AudioRun>, visible: bool) -> Result<(), String> {
    let e = |x: tauri::Error| x.to_string();
    if let Some(r) = audio.0.lock().unwrap().take() {
        r.store(false, std::sync::atomic::Ordering::Relaxed);
    }
    if !visible {
        close_window(&app, "glow");
        return Ok(());
    }
    let win = spawn_window(&app, "glow").map_err(e)?;
    let mut run = audio.0.lock().unwrap();
    *run = Some(audio::start(app.clone()));
    // Light up the screen the lyrics are on.
    let mon = app
        .get_webview_window("overlay")
        .and_then(|o| o.current_monitor().ok().flatten())
        .or(win.primary_monitor().map_err(e)?)
        .ok_or("no monitor")?;
    fit_glow(&win, &mon).map_err(e)?;
    win.set_ignore_cursor_events(true).map_err(e)?;
    win.set_always_on_top(true).map_err(e)?;
    win.show().map_err(e)
}

fn fit_glow(win: &tauri::WebviewWindow, mon: &tauri::Monitor) -> tauri::Result<()> {
    win.set_size(*mon.size())?;
    win.set_position(*mon.position())
}

#[derive(Default)]
struct AudioRun(Mutex<Option<Arc<AtomicBool>>>);

#[tauri::command]
// async: building a window inside a sync command deadlocks WebView2 on Windows (a blank white window).
async fn open_settings(app: AppHandle) -> Result<(), String> {
    show_settings(&app).map_err(|e| e.to_string())
}

fn show_settings(app: &AppHandle) -> tauri::Result<()> {
    if let Some(w) = app.get_webview_window("settings") {
        w.unminimize()?;
        w.show()?;
        return w.set_focus();
    }
    tauri::WebviewWindowBuilder::new(app, "settings", tauri::WebviewUrl::App("settings.html".into()))
        .additional_browser_args(
            "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection --renderer-process-limit=1",
        )
        .title("Linya")
        .inner_size(1000.0, 720.0)
        .min_inner_size(760.0, 540.0)
        // The page draws its own title bar over the album-art backdrop.
        .decorations(false)
        .center()
        .build()?;
    Ok(())
}

#[tauri::command]
fn lyrics_visible(app: AppHandle, visible: Option<bool>) -> bool {
    let Some(w) = app.get_webview_window("overlay") else {
        return false;
    };
    if let Some(on) = visible {
        set_lyrics(&app, &w, on);
    }
    w.is_visible().unwrap_or(false)
}

/// Shows or hides the lyrics, and asks the page to lay out again so the stand-in taskbar follows.
fn set_lyrics(app: &AppHandle, w: &WebviewWindow, on: bool) {
    LYRICS_OFF.store(!on, Ordering::Relaxed);
    let _ = if on { w.show() } else { w.hide() };
    let _ = app.emit("taskbar-enabled", ());
}

fn toggle_overlay(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("overlay") {
        set_lyrics(app, &w, !w.is_visible().unwrap_or(false));
    }
}

fn build_tray(app: &AppHandle) -> tauri::Result<()> {
    let settings = MenuItem::with_id(app, "settings", "Settings…", true, None::<&str>)?;
    let toggle = MenuItem::with_id(app, "toggle", "Show / hide lyrics", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", "Quit", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&settings, &toggle, &PredefinedMenuItem::separator(app)?, &quit])?;

    TrayIconBuilder::with_id("main")
        .icon(tray_image())
        .tooltip("Linya")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, e| match e.id().as_ref() {
            "settings" => {
                let _ = show_settings(app);
            }
            "toggle" => toggle_overlay(app),
            "quit" => app.exit(0),
            _ => {}
        })
        .on_tray_icon_event(|tray, e| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = e
            {
                let _ = show_settings(tray.app_handle());
            }
        })
        .build(app)?;
    Ok(())
}

/// The tray icon at exactly the size Windows shows it (16 px × display scale), so it isn't
/// blurred by scaling. Sizes are pre-rendered in icons/tray-*.png.
fn tray_image() -> tauri::image::Image<'static> {
    let dpi = unsafe { windows::Win32::UI::HiDpi::GetDpiForSystem() };
    let want = 16 * dpi / 96;
    let (_, bytes): (u32, &[u8]) = *[
        (16, &include_bytes!("../icons/tray-16.png")[..]),
        (20, &include_bytes!("../icons/tray-20.png")[..]),
        (24, &include_bytes!("../icons/tray-24.png")[..]),
        (32, &include_bytes!("../icons/tray-32.png")[..]),
        (40, &include_bytes!("../icons/tray-40.png")[..]),
        (48, &include_bytes!("../icons/tray-48.png")[..]),
        (64, &include_bytes!("../icons/tray-64.png")[..]),
    ]
    .iter()
    .find(|(n, _)| *n >= want)
    .unwrap_or(&(64, &include_bytes!("../icons/tray-64.png")[..]));
    let mut reader = png::Decoder::new(std::io::Cursor::new(bytes))
        .read_info()
        .expect("tray png");
    let mut buf = vec![0; reader.output_buffer_size()];
    let info = reader.next_frame(&mut buf).expect("tray png frame");
    buf.truncate(info.buffer_size());
    tauri::image::Image::new_owned(buf, info.width, info.height)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        // Managed here, not in setup: the lyrics window asks for these while it's still being built.
        .manage(OverlayHit::default())
        .manage(taskbar::Taskbar::default())
        .plugin(tauri_plugin_http::init())
        .invoke_handler(tauri::generate_handler![
            cache_get,
            cache_put,
            local_lyrics,
            open_lyrics_folder,
            get_artwork,
            apply_layout,
            player_enable,
            file_icon,
            open_path,
            reveal_path,
            open_url,
            battery,
            volume_get,
            volume_set,
            media_control,
            notch_place,
            notch_hit,
            notch_game_key,
            system_stats,
            glow_place,
            open_settings,
            lyrics_visible,
            taskbar_enabled,
            taskbar_windows,
            taskbar_activate,
            taskbar_launch,
            taskbar_start,
            taskbar_close,
            taskbar_preview,
            monitors_info,
            overlay_hit,
            overlay_arrange,
        ])
        .setup(|app| {
            // The frontend calls apply_layout with the saved settings once it has loaded.
            let artwork = Artwork::default();
            app.manage(artwork.clone());
            app.manage(NotchHit(Mutex::new((200.0, 34.0))));
            app.manage(AudioRun::default());
            app.manage(system::CpuTimes::default());
            if let Some(w) = app.get_webview_window("notch") {
                no_activate(&w);
            }
            spawn_notch_hover(app.handle().clone());
            taskbar::spawn_reveal(app.handle().clone());
            spawn_overlay_hover(app.handle().clone());
            build_tray(app.handle())?;
            media::spawn_watcher(app.handle().clone(), artwork);
            notify::spawn(app.handle().clone());
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while building tauri application")
        .run(|_, event| {
            if let tauri::RunEvent::Exit = event {
                taskbar::restore_native_bar();
            }
        });
}
