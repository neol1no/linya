mod media;

use serde::Deserialize;
use tauri::{
    AppHandle, Manager, PhysicalPosition, PhysicalSize,
    menu::{Menu, MenuItem, PredefinedMenuItem},
    tray::TrayIconBuilder,
};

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

/// Places the lyrics window. Returns `(chosen monitor index, monitor count)`.
#[tauri::command]
fn apply_layout(app: AppHandle, layout: Layout) -> Result<(usize, usize), String> {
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
    // Click-through.
    win.set_ignore_cursor_events(true).map_err(e)?;
    win.show().map_err(e)?;
    Ok((idx, monitors.len()))
}

fn toggle_overlay(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("overlay") {
        if w.is_visible().unwrap_or(false) {
            let _ = w.hide();
        } else {
            let _ = w.show();
        }
    }
}

fn build_tray(app: &AppHandle) -> tauri::Result<()> {
    let toggle = MenuItem::with_id(app, "toggle", "Show / hide lyrics", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", "Quit", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&toggle, &PredefinedMenuItem::separator(app)?, &quit])?;

    TrayIconBuilder::with_id("main")
        .icon(app.default_window_icon().unwrap().clone())
        .tooltip("Linya")
        .menu(&menu)
        .on_menu_event(|app, e| match e.id().as_ref() {
            "toggle" => toggle_overlay(app),
            "quit" => app.exit(0),
            _ => {}
        })
        .build(app)?;
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_http::init())
        .invoke_handler(tauri::generate_handler![
            apply_layout,
        ])
        .setup(|app| {
            // The frontend calls apply_layout with the saved settings once it has loaded.
            build_tray(app.handle())?;
            media::spawn_watcher(app.handle().clone());
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
