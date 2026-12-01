//! Images are cleaned before upload so the Buzz relay takes them (media.rs). Each picture here is built the way a device
//! makes it, with the metadata the relay refuses, and held to the relay's own upload check (buzz-media
//! `validation::validate_content`, at the rev the app's other Buzz crates pin): refused as made, taken once cleaned.
//! The broker test sends one through `Broker::upload` to a loopback server that checks it the same way.
#[path = "support/http_server.rs"]
mod http_server;

use std::io::Cursor;

use http_server::{reply, serve};
use image::{AnimationDecoder, ImageEncoder, Rgb, RgbImage, Rgba, RgbaImage};
use nostr::base64::engine::general_purpose::STANDARD as B64;
use nostr::base64::Engine;
use nostr::Keys;
use parachute_lib::media::sanitize_image_for_upload;
use parachute_lib::services::{sha256_hex, Applet, Broker};
use serde_json::json;

/// The relay's check, with its default limits.
fn relay_takes(bytes: &[u8]) -> Result<String, String> {
    let config: buzz_media::MediaConfig = serde_json::from_value(json!({
        "s3_endpoint": "", "s3_access_key": "", "s3_secret_key": "", "s3_bucket": "",
        "max_image_bytes": 50u64 * 1024 * 1024, "max_gif_bytes": 10u64 * 1024 * 1024, "public_base_url": "",
    }))
    .unwrap();
    buzz_media::validation::validate_content(bytes, &config).map_err(|e| e.to_string())
}

fn crc32(bytes: &[u8]) -> u32 {
    let mut c = 0xffff_ffffu32;
    for &b in bytes {
        c ^= u32::from(b);
        for _ in 0..8 {
            c = if c & 1 != 0 { 0xedb8_8320 ^ (c >> 1) } else { c >> 1 };
        }
    }
    !c
}

fn png_chunk(kind: &[u8; 4], data: &[u8]) -> Vec<u8> {
    let mut out = (data.len() as u32).to_be_bytes().to_vec();
    let start = out.len();
    out.extend_from_slice(kind);
    out.extend_from_slice(data);
    let crc = crc32(&out[start..]);
    out.extend_from_slice(&crc.to_be_bytes());
    out
}

/// A PNG's chunks, in order.
fn png_chunks(png: &[u8]) -> Vec<([u8; 4], Vec<u8>)> {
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
fn zlib_stored(data: &[u8]) -> Vec<u8> {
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
fn exif_tiff(orientation: u16) -> Vec<u8> {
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

fn plain_png(img: &RgbaImage) -> Vec<u8> {
    let mut out = Vec::new();
    image::codecs::png::PngEncoder::new(&mut out).write_image(img, img.width(), img.height(), image::ExtendedColorType::Rgba8).unwrap();
    out
}

fn gradient(w: u32, h: u32, shift: u8) -> RgbaImage {
    RgbaImage::from_fn(w, h, |x, y| Rgba([(x * 255 / w) as u8 ^ shift, (y * 255 / h) as u8, shift, 255]))
}

/// A screenshot as macOS saves one: iCCP, pHYs and Apple's iDOT before the pixels, here also eXIf, iTXt (XMP) and tIME.
fn macos_png() -> Vec<u8> {
    let chunks = png_chunks(&plain_png(&gradient(64, 40, 0)));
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

#[test]
fn a_macos_screenshot_png_is_taken_once_cleaned() {
    let raw = macos_png();
    assert!(relay_takes(&raw).is_err(), "the relay refuses it as made");
    let clean = sanitize_image_for_upload(raw.clone()).unwrap();
    assert_eq!(relay_takes(&clean), Ok("image/png".into()));
    let kinds: Vec<[u8; 4]> = png_chunks(&clean).into_iter().map(|c| c.0).collect();
    assert_eq!(kinds, vec![*b"IHDR", *b"IDAT", *b"IEND"]);
    // lossless: the same pixels
    assert_eq!(image::load_from_memory(&clean).unwrap().to_rgba8(), gradient(64, 40, 0));
}

#[test]
fn an_exif_jpeg_is_taken_and_stands_upright() {
    // 32x16, red on the left and blue on the right; EXIF says turn it a quarter clockwise (6), so it stands 16x32 with
    // red on top
    let img = RgbImage::from_fn(32, 16, |x, _| if x < 16 { Rgb([230, 20, 20]) } else { Rgb([20, 20, 230]) });
    let mut jpeg = Vec::new();
    image::codecs::jpeg::JpegEncoder::new_with_quality(&mut jpeg, 95).encode_image(&img).unwrap();
    let tiff = exif_tiff(6);
    let mut app1 = vec![0xff, 0xe1];
    app1.extend_from_slice(&((tiff.len() + 8) as u16).to_be_bytes());
    app1.extend_from_slice(b"Exif\0\0");
    app1.extend(tiff);
    let mut raw = jpeg[..2].to_vec();
    raw.extend(app1);
    raw.extend_from_slice(&jpeg[2..]);
    assert!(relay_takes(&raw).is_err(), "the relay refuses EXIF");

    let clean = sanitize_image_for_upload(raw).unwrap();
    assert_eq!(relay_takes(&clean), Ok("image/jpeg".into()));
    let out = image::load_from_memory(&clean).unwrap().to_rgb8();
    assert_eq!(out.dimensions(), (16, 32), "turned");
    let (top, bottom) = (out.get_pixel(8, 8), out.get_pixel(8, 24));
    assert!(top[0] > 150 && top[2] < 100, "red on top: {top:?}");
    assert!(bottom[2] > 150 && bottom[0] < 100, "blue below: {bottom:?}");
}

fn riff_chunk(kind: &[u8; 4], data: &[u8]) -> Vec<u8> {
    let mut out = kind.to_vec();
    out.extend_from_slice(&(data.len() as u32).to_le_bytes());
    out.extend_from_slice(data);
    if data.len() & 1 == 1 {
        out.push(0);
    }
    out
}

#[test]
fn a_webp_with_xmp_is_taken_once_cleaned() {
    let img = gradient(48, 30, 9);
    let mut simple = Vec::new();
    image::codecs::webp::WebPEncoder::new_lossless(&mut simple).encode(&img, 48, 30, image::ExtendedColorType::Rgba8).unwrap();
    assert_eq!(&simple[12..16], b"VP8L");
    let vp8l = &simple[12..];
    // extended form: VP8X with the XMP flag, the picture, then the XMP itself
    let mut vp8x = vec![0x04 | 0x10, 0, 0, 0];
    vp8x.extend_from_slice(&(47u32.to_le_bytes()[..3]));
    vp8x.extend_from_slice(&(29u32.to_le_bytes()[..3]));
    let mut body = b"WEBP".to_vec();
    body.extend(riff_chunk(b"VP8X", &vp8x));
    body.extend_from_slice(vp8l);
    body.extend(riff_chunk(b"XMP ", b"<x:xmpmeta><photoshop:City>Boulder</photoshop:City></x:xmpmeta>"));
    let mut raw = b"RIFF".to_vec();
    raw.extend_from_slice(&(body.len() as u32).to_le_bytes());
    raw.extend(body);
    assert!(relay_takes(&raw).is_err(), "the relay refuses XMP");

    let clean = sanitize_image_for_upload(raw).unwrap();
    assert_eq!(relay_takes(&clean), Ok("image/webp".into()));
    assert!(!clean.windows(4).any(|w| w == b"XMP "), "no XMP left");
    assert_eq!(image::load_from_memory(&clean).unwrap().to_rgba8(), img, "the same pixels");
}

/// A two-frame APNG with a tEXt and an iCCP, as an editor might save it.
fn apng() -> (Vec<u8>, [RgbaImage; 2]) {
    let frames = [gradient(24, 16, 0), gradient(24, 16, 0x80)];
    let idat = |img: &RgbaImage| png_chunks(&plain_png(img)).into_iter().filter(|c| &c.0 == b"IDAT").flat_map(|c| c.1).collect::<Vec<u8>>();
    let ihdr = png_chunks(&plain_png(&frames[0])).remove(0).1;
    let fctl = |seq: u32| {
        let mut f = seq.to_be_bytes().to_vec();
        for v in [24u32, 16, 0, 0] {
            f.extend_from_slice(&v.to_be_bytes());
        }
        f.extend_from_slice(&[0, 1, 0, 10, 0, 0]); // 1/10 s, no dispose, source blend
        f
    };
    let mut out = b"\x89PNG\r\n\x1a\n".to_vec();
    out.extend(png_chunk(b"IHDR", &ihdr));
    out.extend(png_chunk(b"acTL", &[0, 0, 0, 2, 0, 0, 0, 0]));
    out.extend(png_chunk(b"tEXt", b"Software\0Some Editor"));
    out.extend(png_chunk(b"fcTL", &fctl(0)));
    out.extend(png_chunk(b"IDAT", &idat(&frames[0])));
    out.extend(png_chunk(b"fcTL", &fctl(1)));
    let mut fdat = 2u32.to_be_bytes().to_vec();
    fdat.extend(idat(&frames[1]));
    out.extend(png_chunk(b"fdAT", &fdat));
    out.extend(png_chunk(b"IEND", &[]));
    (out, frames)
}

#[test]
fn an_apng_keeps_its_frames() {
    let (raw, frames) = apng();
    assert!(relay_takes(&raw).is_err(), "the relay refuses tEXt");
    let clean = sanitize_image_for_upload(raw).unwrap();
    assert_eq!(relay_takes(&clean), Ok("image/png".into()));
    let kinds: Vec<[u8; 4]> = png_chunks(&clean).into_iter().map(|c| c.0).collect();
    assert_eq!(kinds, vec![*b"IHDR", *b"acTL", *b"fcTL", *b"IDAT", *b"fcTL", *b"fdAT", *b"IEND"]);
    let decoded: Vec<RgbaImage> = image::codecs::png::PngDecoder::new(Cursor::new(&clean)).unwrap().apng().unwrap().into_frames().map(|f| f.unwrap().into_buffer()).collect();
    assert_eq!(decoded, frames.to_vec(), "both frames, as they were");
}

fn broker(name: &str, keys: &Keys, relay: &str) -> Broker {
    let _ = rustls::crypto::ring::default_provider().install_default();
    let d = std::env::temp_dir().join(format!("parachute-media-relay-{name}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&d);
    std::fs::create_dir_all(&d).unwrap();
    let b = Broker::new(d).unwrap();
    b.open(keys, "s", &Applet { name: "Rooms".into(), subject: "vault:home/rooms@1".into() }, &[json!({ "id": "r", "kind": "nostr-relay", "url": relay, "media": true })], &[]).unwrap();
    b
}

/// The upload path itself: what reaches the media server is the cleaned image, and the hash it is signed and named by
/// is the hash of those bytes.
#[tokio::test(flavor = "multi_thread")]
async fn the_upload_sends_the_cleaned_bytes_under_their_own_hash() {
    let (origin, seen) = serve(|s: &http_server::Seen| {
        if s.path.starts_with("/.well-known/") {
            return reply(404, &[], b"");
        }
        let sha = sha256_hex(&s.body);
        match relay_takes(&s.body) {
            Err(e) => reply(422, &[], e.as_bytes()),
            Ok(_) if s.header("x-sha-256") != Some(sha.as_str()) => reply(400, &[], b"hash"),
            Ok(m) => reply(200, &[("content-type", "application/json")], json!({ "url": format!("http://x/{sha}.png"), "sha256": sha, "size": s.body.len(), "type": m }).to_string().as_bytes()),
        }
    })
    .await;
    let k = Keys::generate();
    let b = broker("upload", &k, &origin.replace("http://", "ws://"));
    let raw = macos_png();
    let d = b.upload(&k, "s", "r", &B64.encode(&raw), "image/png").await.unwrap();
    let clean = sanitize_image_for_upload(raw).unwrap();
    assert_eq!(d["sha256"], sha256_hex(&clean));
    let sent = seen.lock().unwrap().iter().filter(|s| s.method == "PUT").cloned().collect::<Vec<_>>();
    assert_eq!(sent.len(), 1);
    assert_eq!(sent[0].body, clean);
    let auth: nostr::Event = serde_json::from_slice(&B64.decode(sent[0].header("authorization").unwrap().trim_start_matches("Nostr ")).unwrap()).unwrap();
    let x = auth.tags.iter().find(|t| t.as_slice()[0] == "x").map(|t| t.as_slice()[1].clone());
    assert_eq!(x, Some(sha256_hex(&clean)), "signed for the bytes that went");
}

/// A refusal the cleaner couldn't prevent reads as words, not a bare code.
#[tokio::test(flavor = "multi_thread")]
async fn a_refused_image_says_why_in_words() {
    let (origin, _) = serve(|s: &http_server::Seen| if s.path.starts_with("/.well-known/") { reply(404, &[], b"") } else { reply(422, &[], b"metadata") }).await;
    let k = Keys::generate();
    let b = broker("refused", &k, &origin.replace("http://", "ws://"));
    let e = b.upload(&k, "s", "r", &B64.encode(macos_png()), "image/png").await.unwrap_err();
    assert_eq!((e.code, e.message.as_str()), ("failed", "This image carries hidden details the chat server won't accept."));
    // and what can't be cleaned is refused here, in words, before anything is sent
    let e = b.upload(&k, "s", "r", &B64.encode(b"\x89PNG\r\n\x1a\n\0\0\0\x0dIHDR"), "image/png").await.unwrap_err();
    assert_eq!((e.code, e.message.as_str()), ("unsendable", "This file is damaged or incomplete, so it can't be sent."));
}
