//! Watches the Windows media session (GSMTC) and reports what is playing.
//!
//! Polling every 400 ms is simpler and more reliable than GSMTC's change
//! events, which go quiet when the active session switches between apps.

use serde::Serialize;
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter};
use windows::Media::Control::{
    GlobalSystemMediaTransportControlsSession as Session, GlobalSystemMediaTransportControlsSessionManager as Manager,
    GlobalSystemMediaTransportControlsSessionPlaybackStatus as Status,
};

#[derive(Serialize, Clone, Default, Debug)]
#[serde(rename_all = "camelCase")]
pub struct MediaState {
    pub title: String,
    pub artist: String,
    pub album: String,
    pub duration_ms: f64,
    /// Position at `sampled_at`, already advanced past GSMTC's last update.
    pub position_ms: f64,
    pub playing: bool,
    pub source: String,
    /// Unix time in ms when `position_ms` was true.
    pub sampled_at: f64,
}

/// 100 ns ticks between 1601-01-01 (WinRT DateTime) and 1970-01-01.
const EPOCH_DIFF_TICKS: i64 = 116_444_736_000_000_000;

fn now_ms() -> f64 {
    SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_secs_f64() * 1000.0
}

fn read_session(s: &Session) -> windows::core::Result<MediaState> {
    let props = s.TryGetMediaPropertiesAsync()?.join()?;
    let playing = s.GetPlaybackInfo()?.PlaybackStatus()? == Status::Playing;
    let tl = s.GetTimelineProperties()?;

    let ticks_to_ms = |t: i64| t as f64 / 10_000.0;
    let duration_ms = ticks_to_ms(tl.EndTime()?.duration - tl.StartTime()?.duration).max(0.0);
    let mut position_ms = ticks_to_ms(tl.Position()?.duration);

    let now = now_ms();
    let updated = tl.LastUpdatedTime()?.universal_time;
    if playing && updated > 0 {
        let updated_ms = ticks_to_ms(updated - EPOCH_DIFF_TICKS);
        // Some players never refresh LastUpdatedTime; ignore absurd gaps.
        let elapsed = now - updated_ms;
        if (0.0..6.0 * 3_600_000.0).contains(&elapsed) {
            position_ms += elapsed;
        }
    }
    if duration_ms > 0.0 {
        position_ms = position_ms.min(duration_ms);
    }

    Ok(MediaState {
        title: props.Title()?.to_string_lossy(),
        artist: props.Artist()?.to_string_lossy(),
        album: props.AlbumTitle()?.to_string_lossy(),
        duration_ms,
        position_ms,
        playing,
        source: s.SourceAppUserModelId()?.to_string_lossy(),
        sampled_at: now,
    })
}

/// The current session, but a playing one wins over a paused "current" one.
fn pick_session(m: &Manager) -> Option<Session> {
    let current = m.GetCurrentSession().ok();
    let is_playing = |s: &Session| {
        s.GetPlaybackInfo()
            .and_then(|i| i.PlaybackStatus())
            .map(|st| st == Status::Playing)
            .unwrap_or(false)
    };
    if let Some(c) = &current
        && is_playing(c)
    {
        return current;
    }
    if let Ok(all) = m.GetSessions() {
        for s in all {
            if is_playing(&s) {
                return Some(s);
            }
        }
    }
    current
}

pub fn spawn_watcher(app: AppHandle) {
    std::thread::spawn(move || {
        unsafe {
            let _ = windows::Win32::System::WinRT::RoInitialize(windows::Win32::System::WinRT::RO_INIT_MULTITHREADED);
        }
        let manager = loop {
            match Manager::RequestAsync().and_then(|op| op.join()) {
                Ok(m) => break m,
                Err(e) => {
                    eprintln!("media: session manager unavailable: {e}");
                    std::thread::sleep(Duration::from_secs(5));
                }
            }
        };
        let mut last = String::new();
        loop {
            let session = pick_session(&manager);
            let state = session.as_ref().and_then(|s| read_session(s).ok());

            if cfg!(debug_assertions) {
                let now = state.as_ref().map_or("nothing".into(), |s| {
                    format!(
                        "{} | {} | {:.0}s | playing={}",
                        s.source,
                        s.title,
                        s.duration_ms / 1000.0,
                        s.playing
                    )
                });
                if now != last {
                    eprintln!("media: {now}");
                    last = now;
                }
            }
            let _ = app.emit("media", state);
            std::thread::sleep(Duration::from_millis(400));
        }
    });
}
