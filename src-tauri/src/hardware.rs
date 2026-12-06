//! Battery and speaker volume, for the notch's Home modules.

use serde::Serialize;
use windows::Win32::Media::Audio::Endpoints::IAudioEndpointVolume;
use windows::Win32::Media::Audio::{IMMDeviceEnumerator, MMDeviceEnumerator, eConsole, eRender};
use windows::Win32::System::Com::{CLSCTX_ALL, COINIT_MULTITHREADED, CoCreateInstance, CoInitializeEx};
use windows::Win32::System::Power::{GetSystemPowerStatus, SYSTEM_POWER_STATUS};

#[derive(Serialize)]
pub struct Battery {
    /// 0–100.
    percent: u8,
    charging: bool,
}

/// None on a desktop PC (no battery) or when Windows can't tell.
pub fn battery() -> Option<Battery> {
    let mut s = SYSTEM_POWER_STATUS::default();
    unsafe { GetSystemPowerStatus(&mut s).ok()? };
    // 128: no battery. 255: unknown.
    if s.BatteryFlag & 128 != 0 || s.BatteryLifePercent > 100 {
        return None;
    }
    Some(Battery {
        percent: s.BatteryLifePercent,
        charging: s.BatteryFlag & 8 != 0 || s.ACLineStatus == 1,
    })
}

fn endpoint() -> windows::core::Result<IAudioEndpointVolume> {
    unsafe {
        let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
        let devices: IMMDeviceEnumerator = CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL)?;
        devices
            .GetDefaultAudioEndpoint(eRender, eConsole)?
            .Activate::<IAudioEndpointVolume>(CLSCTX_ALL, None)
    }
}

#[derive(Serialize)]
pub struct Volume {
    /// 0.0–1.0.
    level: f32,
    muted: bool,
}

pub fn volume() -> Option<Volume> {
    let v = endpoint().ok()?;
    unsafe {
        Some(Volume {
            level: v.GetMasterVolumeLevelScalar().ok()?,
            muted: v.GetMute().ok()?.as_bool(),
        })
    }
}

pub fn set_volume(level: Option<f32>, muted: Option<bool>) -> Result<(), String> {
    let v = endpoint().map_err(|e| e.to_string())?;
    unsafe {
        if let Some(l) = level {
            v.SetMasterVolumeLevelScalar(l.clamp(0.0, 1.0), std::ptr::null())
                .map_err(|e| e.to_string())?;
        }
        if let Some(m) = muted {
            v.SetMute(m, std::ptr::null()).map_err(|e| e.to_string())?;
        }
    }
    Ok(())
}
