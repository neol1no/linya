//! Is a full-screen app (a game, a video) in front? Then the notch and the
//! stand-in taskbar keep out of the way: no hover, no clicks landing on them.

use std::sync::atomic::{AtomicU16, Ordering};
use windows::Win32::Foundation::RECT;
use windows::Win32::Graphics::Gdi::{GetMonitorInfoW, MONITOR_DEFAULTTONEAREST, MONITORINFO, MonitorFromWindow};
use windows::Win32::System::Threading::GetCurrentProcessId;
use windows::Win32::UI::Input::KeyboardAndMouse::{GetAsyncKeyState, VK_CONTROL, VK_MENU, VK_SHIFT};
use windows::Win32::UI::WindowsAndMessaging::{
    GetClassNameW, GetClipCursor, GetForegroundWindow, GetSystemMetrics, GetWindowRect, GetWindowThreadProcessId,
    SM_CXVIRTUALSCREEN, SM_CYVIRTUALSCREEN, SM_XVIRTUALSCREEN, SM_YVIRTUALSCREEN,
};

/// The key that lifts the full-screen lockout while held (virtual-key code; 0 is off).
static OVERRIDE_KEY: AtomicU16 = AtomicU16::new(0);

pub fn set_override_key(name: &str) {
    let vk = match name {
        "alt" => VK_MENU,
        "ctrl" => VK_CONTROL,
        "shift" => VK_SHIFT,
        _ => return OVERRIDE_KEY.store(0, Ordering::Relaxed),
    };
    OVERRIDE_KEY.store(vk.0, Ordering::Relaxed);
}

fn override_held() -> bool {
    let vk = OVERRIDE_KEY.load(Ordering::Relaxed);
    vk != 0 && unsafe { GetAsyncKeyState(vk.into()) } < 0
}

/// True while another app fills its whole screen, or holds the cursor inside a
/// rectangle (shooters clip it to their window to aim).
pub fn app_has_cursor() -> bool {
    if override_held() {
        return false;
    }
    unsafe {
        let mut clip = RECT::default();
        if GetClipCursor(&mut clip).is_ok() {
            let (x, y) = (GetSystemMetrics(SM_XVIRTUALSCREEN), GetSystemMetrics(SM_YVIRTUALSCREEN));
            let (w, h) = (
                GetSystemMetrics(SM_CXVIRTUALSCREEN),
                GetSystemMetrics(SM_CYVIRTUALSCREEN),
            );
            if clip.left > x || clip.top > y || clip.right < x + w || clip.bottom < y + h {
                return true;
            }
        }
        let fg = GetForegroundWindow();
        if fg.is_invalid() {
            return false;
        }
        let mut pid = 0;
        GetWindowThreadProcessId(fg, Some(&mut pid));
        if pid == GetCurrentProcessId() {
            return false;
        }
        // The desktop itself is "full-screen" too.
        let mut class = [0u16; 32];
        let n = GetClassNameW(fg, &mut class) as usize;
        if matches!(String::from_utf16_lossy(&class[..n]).as_str(), "Progman" | "WorkerW") {
            return false;
        }
        let mut r = RECT::default();
        let mut mi = MONITORINFO {
            cbSize: size_of::<MONITORINFO>() as u32,
            ..Default::default()
        };
        if GetWindowRect(fg, &mut r).is_err()
            || !GetMonitorInfoW(MonitorFromWindow(fg, MONITOR_DEFAULTTONEAREST), &mut mi).as_bool()
        {
            return false;
        }
        let m = mi.rcMonitor;
        r.left <= m.left && r.top <= m.top && r.right >= m.right && r.bottom >= m.bottom
    }
}
