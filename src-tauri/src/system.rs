//! CPU and memory load for the notch's System tab, straight from Win32.

use serde::Serialize;
use std::sync::Mutex;
use windows::Win32::Foundation::FILETIME;
use windows::Win32::System::SystemInformation::{GlobalMemoryStatusEx, MEMORYSTATUSEX};
use windows::Win32::System::Threading::GetSystemTimes;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Stats {
    /// 0..1 busy share of all cores since the previous call.
    pub cpu: f64,
    /// 0..1 physical memory in use.
    pub memory: f64,
    pub memory_used_gb: f64,
    pub memory_total_gb: f64,
}

/// (idle, kernel + user) from the previous call; CPU load is the change between calls.
#[derive(Default)]
pub struct CpuTimes(pub Mutex<Option<(u64, u64)>>);

fn ticks(f: FILETIME) -> u64 {
    ((f.dwHighDateTime as u64) << 32) | f.dwLowDateTime as u64
}

pub fn read(prev: &CpuTimes) -> windows::core::Result<Stats> {
    let (mut idle, mut kernel, mut user) = (FILETIME::default(), FILETIME::default(), FILETIME::default());
    unsafe { GetSystemTimes(Some(&mut idle), Some(&mut kernel), Some(&mut user))? };
    // Kernel time includes idle time.
    let now = (ticks(idle), ticks(kernel) + ticks(user));
    let mut last = prev.0.lock().unwrap();
    let cpu = match *last {
        Some((i0, t0)) if now.1 > t0 => 1.0 - (now.0 - i0) as f64 / (now.1 - t0) as f64,
        _ => 0.0,
    };
    *last = Some(now);

    let mut mem = MEMORYSTATUSEX {
        dwLength: size_of::<MEMORYSTATUSEX>() as u32,
        ..Default::default()
    };
    unsafe { GlobalMemoryStatusEx(&mut mem)? };
    let gb = |b: u64| b as f64 / 1024f64.powi(3);
    let total = gb(mem.ullTotalPhys);
    let used = total - gb(mem.ullAvailPhys);
    Ok(Stats {
        cpu: cpu.clamp(0.0, 1.0),
        memory: if total > 0.0 { used / total } else { 0.0 },
        memory_used_gb: used,
        memory_total_gb: total,
    })
}

#[cfg(test)]
mod tests {
    #[test]
    fn reads_sane_numbers() {
        let prev = super::CpuTimes::default();
        super::read(&prev).unwrap();
        std::thread::sleep(std::time::Duration::from_millis(200));
        let s = super::read(&prev).unwrap();
        assert!((0.0..=1.0).contains(&s.cpu));
        assert!(s.memory > 0.0 && s.memory < 1.0 && s.memory_total_gb > 0.5);
    }
}
