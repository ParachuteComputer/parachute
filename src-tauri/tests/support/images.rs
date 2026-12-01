//! Pictures as devices make them, metadata and all, for the media tests (media_relay.rs, services_real.rs).
#![allow(dead_code)]

use image::{ImageEncoder, Rgba, RgbaImage};

pub fn crc32(bytes: &[u8]) -> u32 {
    let mut c = 0xffff_ffffu32;
    for &b in bytes {
        c ^= u32::from(b);
        for _ in 0..8 {
            c = if c & 1 != 0 { 0xedb8_8320 ^ (c >> 1) } else { c >> 1 };
        }
    }
    !c
}

pub fn png_chunk(kind: &[u8; 4], data: &[u8]) -> Vec<u8> {
    let mut out = (data.len() as u32).to_be_bytes().to_vec();
    let start = out.len();
    out.extend_from_slice(kind);
    out.extend_from_slice(data);
    let crc = crc32(&out[start..]);
    out.extend_from_slice(&crc.to_be_bytes());
    out
}

/// A PNG's chunks, in order.
pub fn png_chunks(png: &[u8]) -> Vec<([u8; 4], Vec<u8>)> {
    let mut out = Vec::new();
    let mut i = 8;
    while i + 8 <= png.len() {
        let len = u32::from_be_bytes(png[i..i + 4].try_into().unwrap()) as usize;
        let kind: [u8; 4] = png[i + 4..i + 8].try_into().unwrap();
        out.push((kind, png[i + 8..i + 8 + len].to_vec()));
        i += 12 + len;
    }
    out
}

/// zlib with one stored block, as an iCCP profile is carried.
pub fn zlib_stored(data: &[u8]) -> Vec<u8> {
    let mut out = vec![0x78, 0x01, 0x01];
    out.extend_from_slice(&(data.len() as u16).to_le_bytes());
    out.extend_from_slice(&(!(data.len() as u16)).to_le_bytes());
    out.extend_from_slice(data);
    let (mut a, mut b) = (1u32, 0u32);
    for &x in data {
        a = (a + u32::from(x)) % 65521;
        b = (b + a) % 65521;
    }
    out.extend_from_slice(&((b << 16) | a).to_be_bytes());
    out
}

/// TIFF (little-endian) with one Orientation entry, as EXIF carries it.
pub fn exif_tiff(orientation: u16) -> Vec<u8> {
    let mut t = b"II*\0".to_vec();
    t.extend_from_slice(&8u32.to_le_bytes());
    t.extend_from_slice(&1u16.to_le_bytes());
    t.extend_from_slice(&0x0112u16.to_le_bytes());
    t.extend_from_slice(&3u16.to_le_bytes());
    t.extend_from_slice(&1u32.to_le_bytes());
    t.extend_from_slice(&orientation.to_le_bytes());
    t.extend_from_slice(&[0, 0]);
    t.extend_from_slice(&0u32.to_le_bytes());
    t
}

pub fn plain_png(img: &RgbaImage) -> Vec<u8> {
    let mut out = Vec::new();
    image::codecs::png::PngEncoder::new(&mut out).write_image(img, img.width(), img.height(), image::ExtendedColorType::Rgba8).unwrap();
    out
}

pub fn gradient(w: u32, h: u32, shift: u8) -> RgbaImage {
    RgbaImage::from_fn(w, h, |x, y| Rgba([(x * 255 / w) as u8 ^ shift, (y * 255 / h) as u8, shift, 255]))
}

/// A screenshot as macOS saves one: iCCP, pHYs and Apple's iDOT before the pixels, here also eXIf, iTXt (XMP) and tIME.
pub fn macos_png() -> Vec<u8> {
    macos_png_of(&gradient(64, 40, 0))
}

/// `img` as macOS would save it as a screenshot.
pub fn macos_png_of(img: &RgbaImage) -> Vec<u8> {
    let chunks = png_chunks(&plain_png(img));
    let mut idot = Vec::new();
    for v in [2u32, 0, 20, 20, 40, 20, 0x6000, 20, 0x6000] {
        idot.extend_from_slice(&v.to_be_bytes());
    }
    let mut iccp = b"Display P3\0\0".to_vec();
    iccp.extend(zlib_stored(&[7u8; 300]));
    let mut out = b"\x89PNG\r\n\x1a\n".to_vec();
    for (kind, data) in chunks {
        out.extend(png_chunk(&kind, &data));
        if &kind == b"IHDR" {
            out.extend(png_chunk(b"iCCP", &iccp));
            out.extend(png_chunk(b"eXIf", &exif_tiff(1)));
            out.extend(png_chunk(b"pHYs", &[0, 0, 0x16, 0x25, 0, 0, 0x16, 0x25, 1]));
            out.extend(png_chunk(b"iTXt", b"XML:com.adobe.xmp\0\0\0\0\0<x:xmpmeta><exif:UserComment>Screenshot</exif:UserComment></x:xmpmeta>"));
            out.extend(png_chunk(b"iDOT", &idot));
            out.extend(png_chunk(b"tIME", &[0x07, 0xea, 12, 1, 9, 30, 0]));
        }
    }
    out
}

