//! Listens to what the speakers are playing (WASAPI loopback) and reports a
//! small spectrum, loudness and beats ~60 times a second for the edge light.

use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
use rustfft::{FftPlanner, num_complex::Complex};
use serde::Serialize;
use std::collections::VecDeque;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter};

const N: usize = 2048;
pub const BANDS: usize = 32;

#[derive(Serialize, Clone)]
pub struct Frame {
    /// 0..1 per band, low to high, log-spaced 40 Hz – 16 kHz, auto-levelled.
    pub bands: Vec<f32>,
    /// 0..1 kick-drum range energy.
    pub bass: f32,
    /// 0..1 overall loudness.
    pub level: f32,
    /// True on the frame a beat (bass onset) is detected.
    pub beat: bool,
}

/// Starts capturing on its own thread; set the returned flag to false to stop.
pub fn start(app: AppHandle) -> Arc<AtomicBool> {
    let run = Arc::new(AtomicBool::new(true));
    let r = run.clone();
    std::thread::spawn(move || {
        if let Err(e) = capture(app, r) {
            eprintln!("audio: {e}");
        }
    });
    run
}

fn capture(app: AppHandle, run: Arc<AtomicBool>) -> Result<(), Box<dyn std::error::Error>> {
    // TODO: follow default device changes; for now toggle the light after switching speakers.
    let dev = cpal::default_host().default_output_device().ok_or("no output device")?;
    let cfg = dev.default_output_config()?;
    if cfg.sample_format() != cpal::SampleFormat::F32 {
        return Err(format!("unsupported sample format {:?}", cfg.sample_format()).into());
    }
    let ch = cfg.channels() as usize;
    let rate = cfg.sample_rate().0 as f32;

    let buf = Arc::new(Mutex::new(VecDeque::<f32>::with_capacity(N * 2)));
    let fresh = Arc::new(AtomicU64::new(0));
    let (b2, f2) = (buf.clone(), fresh.clone());
    // On WASAPI an input stream on an output device captures what it plays.
    let stream = dev.build_input_stream(
        &cfg.into(),
        move |data: &[f32], _| {
            let mut b = b2.lock().unwrap();
            for frame in data.chunks(ch) {
                b.push_back(frame.iter().sum::<f32>() / ch as f32);
            }
            while b.len() > N {
                b.pop_front();
            }
            f2.fetch_add(1, Ordering::Relaxed);
        },
        |e| eprintln!("audio: {e}"),
        None,
    )?;
    stream.play()?;

    let fft = FftPlanner::<f32>::new().plan_fft_forward(N);
    let hann: Vec<f32> = (0..N)
        .map(|i| 0.5 - 0.5 * (2.0 * std::f32::consts::PI * i as f32 / N as f32).cos())
        .collect();
    // Bin range per band, log-spaced.
    let bin = |hz: f32| ((hz / rate * N as f32) as usize).clamp(1, N / 2 - 1);
    let edges: Vec<usize> = (0..=BANDS)
        .map(|i| bin(40.0 * (16000.0f32 / 40.0).powf(i as f32 / BANDS as f32)))
        .collect();

    let mut peak = 1e-3f32;
    let mut level_peak = 1e-3f32;
    let mut bass_avg = 0f32;
    let mut last_beat = Instant::now();
    let mut seen = 0u64;
    let mut quiet_since = Instant::now();
    let mut smooth = vec![0f32; BANDS];
    let mut spec = vec![Complex::new(0f32, 0f32); N];

    while run.load(Ordering::Relaxed) {
        std::thread::sleep(Duration::from_millis(16));
        // WASAPI stops calling back during silence; treat that as zero.
        let now_seen = fresh.load(Ordering::Relaxed);
        if now_seen != seen {
            seen = now_seen;
            quiet_since = Instant::now();
        }
        let silent = quiet_since.elapsed() > Duration::from_millis(150);
        {
            let b = buf.lock().unwrap();
            if b.len() < N {
                continue;
            }
            for (i, s) in b.iter().enumerate() {
                spec[i] = Complex::new(if silent { 0.0 } else { s * hann[i] }, 0.0);
            }
        }
        let rms = (spec.iter().map(|c| c.re * c.re).sum::<f32>() / N as f32).sqrt();
        fft.process(&mut spec);

        let raw: Vec<f32> = (0..BANDS)
            .map(|i| {
                let (a, b) = (edges[i], edges[i + 1].max(edges[i] + 1));
                spec[a..b].iter().map(|c| c.norm()).sum::<f32>() / (b - a) as f32
            })
            .collect();
        // Auto-level: follow the loudest band, decaying slowly so quiet songs still move.
        let top = raw.iter().cloned().fold(0f32, f32::max);
        peak = (peak * 0.997).max(top).max(1e-3);
        level_peak = (level_peak * 0.997).max(rms).max(1e-4);
        for (s, r) in smooth.iter_mut().zip(&raw) {
            let v = (r / peak).powf(0.7).min(1.0);
            // Fast attack, slower release.
            *s = if v > *s { v } else { *s * 0.82 + v * 0.18 };
        }
        let bass_raw = raw[..4].iter().sum::<f32>() / 4.0;
        let bass = (bass_raw / peak).powf(0.7).min(1.0);
        let beat = bass_raw > bass_avg * 1.45 && bass > 0.35 && last_beat.elapsed() > Duration::from_millis(260);
        if beat {
            last_beat = Instant::now();
        }
        bass_avg = bass_avg * 0.93 + bass_raw * 0.07;

        let _ = app.emit_to(
            "glow",
            "audio",
            Frame {
                bands: smooth.clone(),
                bass,
                level: (rms / level_peak).min(1.0),
                beat,
            },
        );
    }
    drop(stream);
    Ok(())
}
