//! Images are cleaned before upload so the Buzz relay takes them (media.rs). Each picture here is built the way a device
//! makes it, with the metadata the relay refuses, and held to the relay's own upload check (buzz-media
//! `validation::validate_content`, at the rev the app's other Buzz crates pin): refused as made, taken once cleaned.
//! The broker test sends one through `Broker::upload` to a loopback server that checks it the same way.
#[path = "support/http_server.rs"]
mod http_server;
#[path = "support/images.rs"]
mod images;

use std::io::Cursor;

use http_server::{reply, serve};
use image::{AnimationDecoder, Rgb, RgbImage, RgbaImage};
use images::{exif_tiff, gradient, macos_png, plain_png, png_chunk, png_chunks};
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
    // as buzz-media answers: its error's words in JSON
    let (origin, _) = serve(|s: &http_server::Seen| match s.path.as_str() {
        p if p.starts_with("/.well-known/") => reply(404, &[], b""),
        "/upload" if s.body.len() < 150 => reply(422, &[], br#"{"error":"invalid image data"}"#),
        _ => reply(422, &[], br#"{"error":"media contains metadata or a non-canonical metadata channel"}"#),
    })
    .await;
    let k = Keys::generate();
    let b = broker("refused", &k, &origin.replace("http://", "ws://"));
    let e = b.upload(&k, "s", "r", &B64.encode(macos_png()), "image/png").await.unwrap_err();
    assert_eq!((e.code, e.message.as_str()), ("failed", "This image carries hidden details the chat server won't accept."));
    // refused as unreadable, it isn't blamed on metadata
    let e = b.upload(&k, "s", "r", &B64.encode(plain_png(&gradient(2, 2, 0))), "image/png").await.unwrap_err();
    assert_eq!((e.code, e.message.as_str()), ("failed", "The chat server can't read this image."));
    // a PNG whose first chunk isn't its IHDR is refused here
    let mut no_ihdr = b"\x89PNG\r\n\x1a\n".to_vec();
    no_ihdr.extend(png_chunk(b"IDAT", &[0; 13]));
    no_ihdr.extend(png_chunk(b"IEND", &[]));
    assert_eq!(b.upload(&k, "s", "r", &B64.encode(&no_ihdr), "image/png").await.unwrap_err().message, "This file is damaged or incomplete, so it can't be sent.");
    // and what can't be cleaned is refused here, in words, before anything is sent
    let e = b.upload(&k, "s", "r", &B64.encode(b"\x89PNG\r\n\x1a\n\0\0\0\x0dIHDR"), "image/png").await.unwrap_err();
    assert_eq!((e.code, e.message.as_str()), ("unsendable", "This file is damaged or incomplete, so it can't be sent."));
}

/// A two-frame 2x2 GIF with a comment, an XMP application extension and a loop, as an editor might save it.
fn gif() -> Vec<u8> {
    let mut g = b"GIF89a".to_vec();
    g.extend_from_slice(&[2, 0, 2, 0, 0x80, 0, 0]); // 2x2, a two-colour global table
    g.extend_from_slice(&[0, 0, 0, 255, 255, 255]);
    g.extend_from_slice(&[0x21, 0xff, 11]);
    g.extend_from_slice(b"NETSCAPE2.0");
    g.extend_from_slice(&[3, 1, 0, 0, 0]);
    g.extend_from_slice(&[0x21, 0xfe, 9]);
    g.extend_from_slice(b"Boulder!!");
    g.push(0);
    g.extend_from_slice(&[0x21, 0xff, 11]);
    g.extend_from_slice(b"XMP DataXMP");
    g.extend_from_slice(&[5]);
    g.extend_from_slice(b"<x:x>");
    g.push(0);
    for _ in 0..2 {
        g.extend_from_slice(&[0x21, 0xf9, 4, 0, 10, 0, 0, 0]); // 1/10 s
        g.extend_from_slice(&[0x2c, 0, 0, 0, 0, 2, 0, 2, 0, 0]);
        g.extend_from_slice(&[2, 2, 0x44, 0x01, 0]); // LZW: clear, four pixels of colour 0, end
    }
    g.push(0x3b);
    g
}

#[test]
fn a_gif_keeps_its_frames_and_loop_and_loses_its_comments() {
    let raw = gif();
    assert!(relay_takes(&raw).is_err(), "the relay refuses comments and XMP");
    let clean = sanitize_image_for_upload(raw).unwrap();
    assert_eq!(relay_takes(&clean), Ok("image/gif".into()));
    assert!(!clean.windows(7).any(|w| w == b"Boulder") && !clean.windows(3).any(|w| w == b"XMP"));
    assert!(clean.windows(11).any(|w| w == b"NETSCAPE2.0"), "it still loops");
    assert_eq!(clean.iter().filter(|&&b| b == 0x2c).count(), 2, "both frames");
}

#[test]
fn an_animated_webp_that_names_no_canvas_is_refused_here() {
    let img = gradient(8, 8, 1);
    let mut simple = Vec::new();
    image::codecs::webp::WebPEncoder::new_lossless(&mut simple).encode(&img, 8, 8, image::ExtendedColorType::Rgba8).unwrap();
    let mut frame = vec![0u8; 16];
    frame[6] = 7; // 8x8, minus one
    frame[9] = 7;
    frame.extend_from_slice(&simple[12..]);
    let mut body = b"WEBP".to_vec();
    body.extend(riff_chunk(b"ANIM", &[0; 6]));
    body.extend(riff_chunk(b"ANMF", &frame));
    let mut raw = b"RIFF".to_vec();
    raw.extend_from_slice(&(body.len() as u32).to_le_bytes());
    raw.extend(body);
    assert_eq!(sanitize_image_for_upload(raw), Err("This file is damaged or incomplete, so it can't be sent.".into()));
}
