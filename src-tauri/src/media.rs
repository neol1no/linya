//! Watches the Windows media session (GSMTC) and reports what is playing.
//!
//! Polling every 400 ms is simpler and more reliable than GSMTC's change
//! events, which go quiet when the active session switches between apps.

use base64::Engine;
use serde::Serialize;
use std::sync::{Arc, Mutex};
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter};
use windows::Media::Control::{
    GlobalSystemMediaTransportControlsSession as Session, GlobalSystemMediaTransportControlsSessionManager as Manager,
    GlobalSystemMediaTransportControlsSessionPlaybackStatus as Status,
};
use windows::Storage::Streams::DataReader;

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

/// The latest album art: `(track id, data URL)`. Track ids match `trackId()` in src/media.ts.
#[derive(Default, Clone)]
pub struct Artwork(pub Arc<Mutex<Option<(String, String)>>>);

pub fn track_id(s: &MediaState) -> String {
    format!("{}|{}|{}", s.source, s.artist, s.title)
}

/// Reads the session's thumbnail as a data URL. Players often set it a moment after the title.
fn read_artwork(s: &Session) -> windows::core::Result<Option<String>> {
    let props = s.TryGetMediaPropertiesAsync()?.join()?;
    let Ok(thumb) = props.Thumbnail() else { return Ok(None) };
    data_url(&thumb)
}

/// Reads an image stream (album art, an app's logo) into a data URL.
pub fn data_url(
    image: &windows::Storage::Streams::IRandomAccessStreamReference,
) -> windows::core::Result<Option<String>> {
    let stream = image.OpenReadAsync()?.join()?;
    let size = stream.Size()? as u32;
    if size == 0 || size > 8 * 1024 * 1024 {
        return Ok(None);
    }
    let reader = DataReader::CreateDataReader(&stream)?;
    reader.LoadAsync(size)?.join()?;
    let mut buf = vec![0u8; size as usize];
    reader.ReadBytes(&mut buf)?;
    let mime = stream.ContentType().map(|m| m.to_string_lossy()).unwrap_or_default();
    let mime = if mime.starts_with("image/") {
        mime
    } else {
        "image/png".into()
    };
    let b64 = base64::engine::general_purpose::STANDARD.encode(&buf);
    Ok(Some(format!("data:{mime};base64,{b64}")))
}

pub fn spawn_watcher(app: AppHandle, artwork: Artwork) {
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
        // Track id whose artwork we're still looking for, and how many more tries it gets.
        let mut art_for = String::new();
        let mut art_tries = 0;
        loop {
            let session = pick_session(&manager);
            let state = session.as_ref().and_then(|s| read_session(s).ok());

            if let (Some(sess), Some(st)) = (&session, &state) {
                let id = track_id(st);
                if id != art_for {
                    art_for = id.clone();
                    art_tries = 15; // ~6 s
                    *artwork.0.lock().unwrap() = None;
                }
                if art_tries > 0 {
                    art_tries -= 1;
                    if let Ok(Some(url)) = read_artwork(sess) {
                        if cfg!(debug_assertions) {
                            eprintln!("media: artwork {} KB for {}", url.len() * 3 / 4 / 1024, st.title);
                        }
                        *artwork.0.lock().unwrap() = Some((id, url));
                        art_tries = 0;
                    }
                }
            }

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

/// Play/pause, skip or seek on whatever `pick_session` would report.
pub fn control(action: &str, position_ms: Option<f64>) -> windows::core::Result<()> {
    let m = Manager::RequestAsync()?.join()?;
    let Some(s) = pick_session(&m) else { return Ok(()) };
    match action {
        "toggle" => {
            s.TryTogglePlayPauseAsync()?.join()?;
        }
        "next" => {
            s.TrySkipNextAsync()?.join()?;
        }
        "prev" => {
            s.TrySkipPreviousAsync()?.join()?;
        }
        "seek" => {
            let start = s.GetTimelineProperties()?.StartTime()?.duration;
            let ticks = (position_ms.unwrap_or(0.0).max(0.0) * 10_000.0) as i64;
            s.TryChangePlaybackPositionAsync(start + ticks)?.join()?;
        }
        _ => {}
    }
    Ok(())
}
