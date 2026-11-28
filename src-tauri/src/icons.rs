//! App icons as PNG data URLs, through the shell's own image cache (the icons Start
//! and Explorer show). Works for Store apps and ordinary programs alike.

use base64::Engine;
use windows::Win32::Foundation::SIZE;
use windows::Win32::Graphics::Gdi::{
    BI_RGB, BITMAPINFO, BITMAPINFOHEADER, DIB_RGB_COLORS, DeleteObject, GetDC, GetDIBits, HGDIOBJ, ReleaseDC,
};
use windows::Win32::UI::Shell::{
    IShellItemImageFactory, SHCreateItemFromParsingName, SIIGBF_BIGGERSIZEOK, SIIGBF_ICONONLY,
};
use windows::core::HSTRING;

/// `name`: a file path (an .exe) or `shell:AppsFolder\<app id>`. The thread must have COM initialised.
pub fn shell_icon(name: &str, size: i32) -> Option<String> {
    unsafe {
        let factory: IShellItemImageFactory = SHCreateItemFromParsingName(&HSTRING::from(name), None).ok()?;
        let bmp = factory
            .GetImage(SIZE { cx: size, cy: size }, SIIGBF_ICONONLY | SIIGBF_BIGGERSIZEOK)
            .ok()?;
        let mut info = BITMAPINFO {
            bmiHeader: BITMAPINFOHEADER {
                biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
                biWidth: size,
                biHeight: -size, // top-down rows
                biPlanes: 1,
                biBitCount: 32,
                biCompression: BI_RGB.0,
                ..Default::default()
            },
            ..Default::default()
        };
        let mut px = vec![0u8; (size * size * 4) as usize];
        let dc = GetDC(None);
        let rows = GetDIBits(
            dc,
            bmp,
            0,
            size as u32,
            Some(px.as_mut_ptr().cast()),
            &mut info,
            DIB_RGB_COLORS,
        );
        ReleaseDC(None, dc);
        let _ = DeleteObject(HGDIOBJ(bmp.0));
        if rows == 0 {
            return None;
        }
        // BGRA, premultiplied → RGBA, straight alpha.
        for p in px.as_chunks_mut::<4>().0 {
            let a = p[3] as u32;
            let (b, g, r) = (p[0] as u32, p[1] as u32, p[2] as u32);
            let un = |c: u32| (c * 255).checked_div(a).map_or(0, |v| v.min(255) as u8);
            p[0] = un(r);
            p[1] = un(g);
            p[2] = un(b);
        }
        let mut out = Vec::new();
        let mut enc = png::Encoder::new(&mut out, size as u32, size as u32);
        enc.set_color(png::ColorType::Rgba);
        enc.set_depth(png::BitDepth::Eight);
        enc.write_header().ok()?.write_image_data(&px).ok()?;
        Some(format!(
            "data:image/png;base64,{}",
            base64::engine::general_purpose::STANDARD.encode(out)
        ))
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn notepad_has_an_icon() {
        unsafe {
            let _ =
                windows::Win32::System::Com::CoInitializeEx(None, windows::Win32::System::Com::COINIT_MULTITHREADED);
        }
        let url = super::shell_icon(r"C:\Windows\System32\notepad.exe", 64).expect("icon");
        assert!(url.starts_with("data:image/png;base64,") && url.len() > 500);
    }
}
