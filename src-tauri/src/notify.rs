//! Windows notifications for the notch: polls the user's toast list and sends
//! each new one (app name, logo, title, body) to the notch window. Nothing is stored.

use serde::Serialize;
use std::collections::HashSet;
use std::time::Duration;
use tauri::{AppHandle, Emitter};
use windows::Foundation::Size;
use windows::UI::Notifications::Management::{UserNotificationListener, UserNotificationListenerAccessStatus};
use windows::UI::Notifications::{KnownNotificationBindings, NotificationKinds, UserNotification};
use windows::core::Interface;

#[derive(Serialize, Clone)]
pub struct Toast {
    app: String,
    icon: Option<String>,
    title: String,
    body: String,
}

fn read(n: &UserNotification) -> windows::core::Result<Toast> {
    let info = n.AppInfo().ok();
    let (app, logo) = match info.as_ref().map(|a| a.DisplayInfo()) {
        Some(Ok(d)) => (
            d.DisplayName().map(|s| s.to_string_lossy()).unwrap_or_default(),
            // 128 px so the logo stays sharp on scaled screens.
            d.GetLogo(Size {
                Width: 128.0,
                Height: 128.0,
            })
            .and_then(|l| l.cast())
            .ok()
            .and_then(|l| crate::media::data_url(&l).ok().flatten()),
        ),
        _ => (String::new(), None),
    };
    // Ordinary programs (Discord, browsers…) give no logo: ask the shell for the icon behind their app id.
    let icon = logo.or_else(|| {
        let id = info.as_ref()?.AppUserModelId().ok()?.to_string_lossy();
        crate::icons::shell_icon(&format!("shell:AppsFolder\\{id}"), 96)
    });
    let binding = n
        .Notification()?
        .Visual()?
        .GetBinding(&KnownNotificationBindings::ToastGeneric()?)?;
    let texts: Vec<String> = binding
        .GetTextElements()?
        .into_iter()
        .filter_map(|t| t.Text().ok())
        .map(|t| t.to_string_lossy())
        .collect();
    let mut it = texts.into_iter();
    Ok(Toast {
        app,
        icon,
        title: it.next().unwrap_or_default(),
        body: it.collect::<Vec<_>>().join(" "),
    })
}

pub fn spawn(app: AppHandle) {
    std::thread::spawn(move || {
        unsafe {
            let _ = windows::Win32::System::WinRT::RoInitialize(windows::Win32::System::WinRT::RO_INIT_MULTITHREADED);
        }
        let Ok(listener) = UserNotificationListener::Current() else {
            eprintln!("notify: listener unavailable");
            return;
        };
        match listener.RequestAccessAsync().and_then(|op| op.join()) {
            Ok(UserNotificationListenerAccessStatus::Allowed) => {}
            other => {
                eprintln!(
                    "notify: no access to notifications ({:?}); allow it in Settings > Privacy > Notifications",
                    other.map(|s| s.0)
                );
                return;
            }
        }
        let mut seen: HashSet<u32> = HashSet::new();
        let mut first = true;
        loop {
            if let Ok(list) = listener
                .GetNotificationsAsync(NotificationKinds::Toast)
                .and_then(|op| op.join())
            {
                for n in list {
                    let Ok(id) = n.Id() else { continue };
                    // Ones already there at start-up are old news.
                    if seen.insert(id) && !first {
                        match read(&n) {
                            Ok(t) if !t.title.is_empty() || !t.body.is_empty() => {
                                let _ = app.emit_to("notch", "toast", t);
                            }
                            Ok(_) => {}
                            Err(e) => eprintln!("notify: unreadable toast: {e}"),
                        }
                    }
                }
            }
            first = false;
            std::thread::sleep(Duration::from_millis(800));
        }
    });
}
