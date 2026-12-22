//! Images and voice notes you share lose their hidden metadata (media.rs). Each picture here is built the way a device makes it, with
//! its metadata, and held to the strictest media server we know, one that refuses any metadata at all (stock Buzz's
//! `buzz_media::validation`, block/buzz b396029f): refused as made, taken once cleaned. Voice notes in Opus are
//! converted to AAC beside a still frame and held to its video path. The broker tests send pictures through `Broker::upload` to a fake Blossom server
//! on loopback: the bytes go as given (cleaning is the applet's call, `clean_image`); only when the applet asks to fit
//! the server is it asked first (BUD-06), and then a picture shrinks only when the server says it is too large.
#[path = "support/http_server.rs"]
mod http_server;
#[path = "support/images.rs"]
mod images;

use std::io::Cursor;

use http_server::{reply, serve};
use image::{AnimationDecoder, Rgb, RgbImage, RgbaImage};
use images::{exif_tiff, gradient, macos_png, plain_png, png_chunk, png_chunks, zlib_stored};
use nostr::base64::engine::general_purpose::STANDARD as B64;
use nostr::base64::Engine;
use nostr::Keys;
use parachute_lib::media::clean;
use parachute_lib::services::{clean_image, sha256_hex, Applet, Broker};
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
    let clean = clean(raw.clone()).unwrap();
    assert_eq!(relay_takes(&clean), Ok("image/png".into()));
    let kinds: Vec<[u8; 4]> = png_chunks(&clean).into_iter().map(|c| c.0).collect();
    assert_eq!(kinds, vec![*b"IHDR", *b"IDAT", *b"IEND"]);
    // lossless: the same pixels
    assert_eq!(image::load_from_memory(&clean).unwrap().to_rgba8(), gradient(64, 40, 0));
}

/// A 32x16 JPEG, red on the left and blue on the right, with EXIF that says turn it a quarter clockwise (6), as a phone
/// saves a photo taken sideways.
fn exif_jpeg() -> Vec<u8> {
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
    raw
}

#[test]
fn an_exif_jpeg_is_taken_and_stands_upright() {
    // EXIF turns it a quarter clockwise, so it stands 16x32 with red on top
    let raw = exif_jpeg();
    assert!(relay_takes(&raw).is_err(), "the relay refuses EXIF");

    let clean = clean(raw).unwrap();
    assert_eq!(relay_takes(&clean), Ok("image/jpeg".into()));
    let out = image::load_from_memory(&clean).unwrap().to_rgb8();
    assert_eq!(out.dimensions(), (16, 32), "turned");
    let (top, bottom) = (out.get_pixel(8, 8), out.get_pixel(8, 24));
    assert!(top[0] > 150 && top[2] < 100, "red on top: {top:?}");
    assert!(bottom[2] > 150 && bottom[0] < 100, "blue below: {bottom:?}");
}

/// A JPEG whose frame header claims 65535x65535 (about 12.9 GB of pixels) over a few hundred bytes of data: the size
/// is checked before any pixels are made, so it's refused in words instead of the app reserving gigabytes and dying.
#[test]
fn a_jpeg_that_claims_a_huge_size_is_refused_without_reserving_it() {
    let img = RgbImage::from_fn(32, 16, |x, y| Rgb([(x * 8) as u8, (y * 16) as u8, 90]));
    let mut raw = Vec::new();
    image::codecs::jpeg::JpegEncoder::new_with_quality(&mut raw, 90).encode_image(&img).unwrap();
    let sof = raw.windows(2).position(|w| w == [0xff, 0xc0]).expect("a baseline frame header");
    raw[sof + 5..sof + 9].copy_from_slice(&[0xff, 0xff, 0xff, 0xff]); // height, then width: 65535 each
    let said = "This image is too large for this device to prepare. Scale it down, then attach it again.";
    assert_eq!(clean(raw.clone()), Err(said.into()));
    assert_eq!(parachute_lib::media::scaled(&raw, 0.5), Err(said.into()));
    // A plain photo-shaped JPEG still goes.
    let mut photo = Vec::new();
    image::codecs::jpeg::JpegEncoder::new_with_quality(&mut photo, 90)
        .encode_image(&RgbImage::from_pixel(4032, 3024, Rgb([120, 130, 140])))
        .unwrap();
    let out = image::load_from_memory(&clean(photo).unwrap()).unwrap();
    assert_eq!((out.width(), out.height()), (4032, 3024));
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

    let clean = clean(raw).unwrap();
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
    let clean = clean(raw).unwrap();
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

/// Upload as an applet does by default: the bytes as given, no fitting to the server.
async fn upload(b: &Broker, k: &Keys, bytes: &[u8], kind: &str) -> Result<serde_json::Value, parachute_lib::services::Refusal> {
    b.upload(k, "s", "r", &B64.encode(bytes), kind, false).await
}

/// Upload asking to fit the server (`fitToServer`): asked first, and shrunk only as far as it says.
async fn fit(b: &Broker, k: &Keys, bytes: &[u8], kind: &str) -> Result<serde_json::Value, parachute_lib::services::Refusal> {
    b.upload(k, "s", "r", &B64.encode(bytes), kind, true).await
}

/// `services.cleanImage`, as the shell runs it.
async fn cleaned(bytes: &[u8]) -> Result<Vec<u8>, parachute_lib::services::Refusal> {
    clean_image(&B64.encode(bytes)).await.map(|b| B64.decode(b).unwrap())
}

/// A media server that takes anything and says what it got.
async fn takes_anything() -> (String, http_server::Log) {
    serve(|s: &http_server::Seen| {
        if s.path.starts_with("/.well-known/") {
            return reply(404, &[], b"");
        }
        let sha = sha256_hex(&s.body);
        reply(200, &[("content-type", "application/json")], json!({ "url": format!("http://x/{sha}"), "sha256": sha, "size": s.body.len() }).to_string().as_bytes())
    })
    .await
}

/// The upload sends the bytes it is given, byte for byte, named and signed by their own hash: a Mac screenshot keeps its
/// iCCP, eXIf, iTXt, iDOT and tIME, and a phone's JPEG its EXIF. Whether a picture is cleaned is the applet's call
/// (`services.cleanImage`), since only it knows where the file goes.
#[tokio::test(flavor = "multi_thread")]
async fn the_upload_sends_the_bytes_it_is_given() {
    let (origin, seen) = takes_anything().await;
    let k = Keys::generate();
    let b = broker("as-given", &k, &origin.replace("http://", "ws://"));
    let png = macos_png();
    let kinds: Vec<[u8; 4]> = png_chunks(&png).into_iter().map(|c| c.0).collect();
    for kind in [b"iCCP", b"eXIf", b"iTXt", b"iDOT", b"tIME"] {
        assert!(kinds.contains(kind), "the fixture has {}", String::from_utf8_lossy(kind));
    }
    for (raw, kind) in [(png, "image/png"), (exif_jpeg(), "image/jpeg")] {
        let d = upload(&b, &k, &raw, kind).await.unwrap();
        assert_eq!(d["sha256"], sha256_hex(&raw), "{kind}");
        let sent = of(&seen, "PUT");
        let last = sent.last().unwrap();
        assert!(last.body == raw, "{kind}: sent byte for byte ({} bytes given, {} sent)", raw.len(), last.body.len());
        assert_eq!(last.header("x-sha-256"), Some(sha256_hex(&raw).as_str()), "{kind}");
    }
    assert!(of(&seen, "HEAD").is_empty(), "no preflight unless the applet asks to fit the server");
}

/// What an applet that shares does (Rooms): `cleanImage`, then upload. What reaches the strictest media server is the
/// cleaned image, and the hash it is signed and named by is the hash of those bytes.
#[tokio::test(flavor = "multi_thread")]
async fn cleaned_then_uploaded_goes_under_its_own_hash() {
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
    assert_eq!(upload(&b, &k, &raw, "image/png").await.unwrap_err().code, "failed", "as made, the relay refuses it");
    let clean = cleaned(&raw).await.unwrap();
    assert_eq!(clean, parachute_lib::media::clean(raw).unwrap());
    let d = upload(&b, &k, &clean, "image/png").await.unwrap();
    assert_eq!(d["sha256"], sha256_hex(&clean));
    let sent = seen.lock().unwrap().iter().filter(|s| s.method == "PUT").cloned().collect::<Vec<_>>();
    assert_eq!(sent.len(), 2);
    assert_eq!(sent[1].body, clean);
    let auth: nostr::Event = serde_json::from_slice(&B64.decode(sent[1].header("authorization").unwrap().trim_start_matches("Nostr ")).unwrap()).unwrap();
    let x = auth.tags.iter().find(|t| t.as_slice()[0] == "x").map(|t| t.as_slice()[1].clone());
    assert_eq!(x, Some(sha256_hex(&clean)), "signed for the bytes that went");
}

/// A refusal reads as words, with the server's own reason, never a bare code.
#[tokio::test(flavor = "multi_thread")]
async fn a_refused_image_says_why_in_words() {
    let (origin, _) = serve(|s: &http_server::Seen| if s.path.starts_with("/.well-known/") { reply(404, &[], b"") } else { reply(422, &[], b"metadata") }).await;
    let k = Keys::generate();
    let b = broker("refused", &k, &origin.replace("http://", "ws://"));
    let e = upload(&b, &k, &macos_png(), "image/png").await.unwrap_err();
    assert_eq!((e.code, e.message.as_str()), ("failed", "The media server won't take this file as it is. It said: \u{201c}metadata\u{201d}"));
    // cleanImage refuses, in words, a PNG whose first chunk isn't its IHDR, and one cut short
    let mut no_ihdr = b"\x89PNG\r\n\x1a\n".to_vec();
    no_ihdr.extend(png_chunk(b"IDAT", &[0; 13]));
    no_ihdr.extend(png_chunk(b"IEND", &[]));
    for bad in [no_ihdr, b"\x89PNG\r\n\x1a\n\0\0\0\x0dIHDR".to_vec()] {
        let e = cleaned(&bad).await.unwrap_err();
        assert_eq!((e.code, e.message.as_str()), ("unsendable", "This file is damaged or incomplete, so it can't be sent."));
    }
    // and what isn't a picture comes back as it was
    assert_eq!(cleaned(b"hello").await.unwrap(), b"hello");
}

/// A screenshot with a lot of detail, so its size is mostly pixels, with a Mac's metadata on it.
fn busy_screenshot(w: u32, h: u32) -> Vec<u8> {
    let mut seed = 0x2545_f491_u32;
    let img = RgbaImage::from_fn(w, h, |_, _| {
        seed ^= seed << 13;
        seed ^= seed >> 17;
        seed ^= seed << 5;
        let b = seed.to_le_bytes();
        image::Rgba([b[0], b[1], b[2], 255])
    });
    images::macos_png_of(&img)
}

/// A fake Blossom server that answers BUD-06 (`HEAD /upload`) and takes files up to `limit` bytes.
async fn blossom(limit: usize) -> (String, http_server::Log) {
    serve(move |s: &http_server::Seen| {
        let size: usize = s.header("x-content-length").and_then(|v| v.parse().ok()).unwrap_or(usize::MAX);
        match (s.method.as_str(), s.path.as_str()) {
            (_, p) if p.starts_with("/.well-known/") => reply(404, &[], b""),
            ("HEAD", "/upload") if size > limit => reply(413, &[("x-reason", "File too large")], b""),
            ("HEAD", "/upload") => reply(200, &[], b""),
            ("PUT", "/upload") if s.body.len() > limit => reply(413, &[], b""),
            ("PUT", "/upload") => {
                let sha = sha256_hex(&s.body);
                reply(200, &[("content-type", "application/json")], json!({ "url": format!("http://x/{sha}.png"), "sha256": sha, "size": s.body.len(), "type": "image/png" }).to_string().as_bytes())
            }
            _ => reply(404, &[], b""),
        }
    })
    .await
}

fn of(seen: &http_server::Log, method: &str) -> Vec<http_server::Seen> {
    seen.lock().unwrap().iter().filter(|s| s.method == method).cloned().collect()
}

/// The server says the picture is too large: it shrinks a step at a time, asked again after each, and goes at the first
/// size the server says it takes, still clean.
#[tokio::test(flavor = "multi_thread")]
async fn a_server_that_says_too_large_gets_the_picture_scaled_only_as_far_as_it_needs() {
    let raw = busy_screenshot(199, 149);
    let whole = raw.clone();
    let limit = whole.len() / 2;
    let (origin, seen) = blossom(limit).await;
    let k = Keys::generate();
    let b = broker("too-large", &k, &origin.replace("http://", "ws://"));
    let d = fit(&b, &k, &raw, "image/png").await.unwrap();

    let asked = of(&seen, "HEAD");
    let sent = of(&seen, "PUT");
    assert_eq!(sent.len(), 1);
    let got = &sent[0].body;
    assert_eq!(d["sha256"], sha256_hex(got));
    assert!(got.len() <= limit, "within what the server takes");
    // every ask but the last was refused, and the last named exactly what went
    assert!(asked.len() >= 2, "it was asked again after shrinking");
    let sizes: Vec<usize> = asked.iter().map(|s| s.header("x-content-length").unwrap().parse().unwrap()).collect();
    assert_eq!(sizes[0], whole.len(), "first asked about the picture at its own size");
    assert!(sizes[..sizes.len() - 1].iter().all(|&n| n > limit), "it shrank only while the server said too large: {sizes:?}");
    assert_eq!(*sizes.last().unwrap(), got.len());
    assert_eq!(asked.last().unwrap().header("x-sha-256"), Some(sha256_hex(got).as_str()));
    // one step per refusal, each from the bytes given: 0.8 of each side per step
    let steps = (asked.len() - 1) as i32;
    let side = 0.8f64.powi(steps);
    assert_eq!(got, &parachute_lib::media::scaled(&whole, side).unwrap().unwrap(), "made from the original at 0.8^{steps}");
    let img = image::load_from_memory(got).unwrap();
    assert_eq!((img.width(), img.height()), ((199.0 * side).floor() as u32, (149.0 * side).floor() as u32));
    let kinds: Vec<[u8; 4]> = png_chunks(got).into_iter().map(|c| c.0).collect();
    assert!(kinds.iter().all(|k| matches!(k, b"IHDR" | b"IDAT" | b"IEND")), "a remade picture keeps no metadata: {kinds:?}");
}

/// Asked to fit, and the server says it takes the picture: it goes as given.
#[tokio::test(flavor = "multi_thread")]
async fn a_server_that_takes_it_gets_it_as_given() {
    let raw = busy_screenshot(200, 150);
    let whole = raw.clone();
    let (origin, seen) = blossom(usize::MAX).await;
    let k = Keys::generate();
    let b = broker("takes", &k, &origin.replace("http://", "ws://"));
    let d = fit(&b, &k, &raw, "image/png").await.unwrap();
    assert_eq!(d["sha256"], sha256_hex(&whole));
    let asked = of(&seen, "HEAD");
    assert_eq!(asked.len(), 1);
    assert_eq!(asked[0].header("x-content-length"), Some(whole.len().to_string().as_str()));
    assert_eq!(asked[0].header("x-content-type"), Some("image/png"));
    assert_eq!(asked[0].header("x-sha-256"), Some(sha256_hex(&whole).as_str()));
    assert!(asked[0].header("authorization").is_some_and(|a| a.starts_with("Nostr ")));
    let sent = of(&seen, "PUT");
    assert_eq!(sent.len(), 1);
    assert_eq!(sent[0].body, whole);
}

/// A server with no preflight (as upstream's relay today: no `HEAD /upload`, so 405) gets the picture as it is, and
/// its own refusal reads in plain words: so does every server when the applet didn't ask to fit it (then nothing is
/// asked first).
#[tokio::test(flavor = "multi_thread")]
async fn a_server_with_no_preflight_gets_it_as_it_is_and_its_refusal_reads_plainly() {
    let raw = busy_screenshot(200, 150);
    let whole = raw.clone();
    let limit = whole.len() / 2;
    let (origin, seen) = serve(move |s: &http_server::Seen| match s.method.as_str() {
        _ if s.path.starts_with("/.well-known/") => reply(404, &[], b""),
        "HEAD" => reply(405, &[], b""),
        _ if s.body.len() > limit => reply(413, &[("content-type", "application/json")], json!({ "error": format!("file too large: {} bytes (max {limit})", s.body.len()) }).to_string().as_bytes()),
        _ => {
            let sha = sha256_hex(&s.body);
            reply(200, &[("content-type", "application/json")], json!({ "sha256": sha, "size": s.body.len() }).to_string().as_bytes())
        }
    })
    .await;
    let k = Keys::generate();
    let b = broker("no-preflight", &k, &origin.replace("http://", "ws://"));
    let said = format!("This file is too large for the media server. It said: \u{201c}file too large: {} bytes (max {limit})\u{201d}", whole.len());
    for (asked, heads) in [(true, 1), (false, 1)] {
        let e = b.upload(&k, "s", "r", &B64.encode(&raw), "image/png", asked).await.unwrap_err();
        assert_eq!((e.code, &e.message), ("failed", &said), "fit: {asked}");
        assert_eq!(of(&seen, "HEAD").len(), heads, "asked first only when fitting (fit: {asked})");
    }
    let sent = of(&seen, "PUT");
    assert_eq!(sent.len(), 2, "no shrinking without the server saying so");
    assert!(sent.iter().all(|s| s.body == whole));

    // and a small one goes through as it is
    let small = busy_screenshot(20, 10);
    let d = upload(&b, &k, &small, "image/png").await.unwrap();
    assert_eq!(d["sha256"], sha256_hex(&small));
}

/// Too large and not something this device can shrink (a GIF, an animation, a WebP): the server's reason, and nothing
/// sent.
#[tokio::test(flavor = "multi_thread")]
async fn too_large_and_unshrinkable_says_so_and_sends_nothing() {
    let (origin, seen) = blossom(10).await;
    let k = Keys::generate();
    let b = broker("unshrinkable", &k, &origin.replace("http://", "ws://"));
    let mut webp = Vec::new();
    image::codecs::webp::WebPEncoder::new_lossless(&mut webp).encode(&gradient(48, 30, 9), 48, 30, image::ExtendedColorType::Rgba8).unwrap();
    for (bytes, kind) in [(gif(), "image/gif"), (apng().0, "image/png"), (webp, "image/webp")] {
        let e = fit(&b, &k, &bytes, kind).await.unwrap_err();
        assert_eq!((e.code, e.message.as_str()), ("failed", "This file is too large for the media server. It said: \u{201c}File too large\u{201d}"), "{kind}");
    }
    assert!(of(&seen, "PUT").is_empty());
    assert_eq!(of(&seen, "HEAD").len(), 3, "each asked about once, none remade");
}

/// A 48x30 picture of 256 colours as an indexed PNG, stored without compression: remade smaller it comes out as RGB, more
/// bytes per pixel, so the first steps are larger than the original.
fn palette_png() -> Vec<u8> {
    let mut seed = 0x9e37_79b9_u32;
    let mut next = || {
        seed ^= seed << 13;
        seed ^= seed >> 17;
        seed ^= seed << 5;
        seed
    };
    let mut ihdr = Vec::new();
    for v in [48u32, 30] {
        ihdr.extend_from_slice(&v.to_be_bytes());
    }
    ihdr.extend_from_slice(&[8, 3, 0, 0, 0]);
    let plte: Vec<u8> = (0..768).map(|_| next() as u8).collect();
    let mut rows = Vec::new();
    for _ in 0..30 {
        rows.push(0);
        rows.extend((0..48).map(|_| next() as u8));
    }
    let mut out = b"\x89PNG\r\n\x1a\n".to_vec();
    out.extend(png_chunk(b"IHDR", &ihdr));
    out.extend(png_chunk(b"PLTE", &plte));
    out.extend(png_chunk(b"IDAT", &zlib_stored(&rows)));
    out.extend(png_chunk(b"IEND", &[]));
    out
}

/// A step that comes out no smaller isn't asked about: every size asked is below the one before.
#[tokio::test(flavor = "multi_thread")]
async fn a_step_that_grows_is_skipped_not_asked() {
    let raw = palette_png();
    let (origin, seen) = blossom(raw.len() - 1).await;
    let k = Keys::generate();
    let b = broker("grows", &k, &origin.replace("http://", "ws://"));
    fit(&b, &k, &raw, "image/png").await.unwrap();
    let sizes: Vec<usize> = of(&seen, "HEAD").iter().map(|s| s.header("x-content-length").unwrap().parse().unwrap()).collect();
    assert!(sizes.len() >= 2 && sizes.windows(2).all(|w| w[1] < w[0]), "{sizes:?}");
}

/// A server's reason can't turn the app's own sentence around: bidi and zero-width characters go.
#[tokio::test(flavor = "multi_thread")]
async fn a_reason_loses_characters_that_hide_or_turn_text() {
    let (origin, _) = serve(|s: &http_server::Seen| match s.method.as_str() {
        _ if s.path.starts_with("/.well-known/") => reply(404, &[], b""),
        "HEAD" => reply(405, &[], b""),
        _ => reply(415, &[("content-type", "application/json")], json!({ "error": "not\u{202e}this\u{200b} type" }).to_string().as_bytes()),
    })
    .await;
    let k = Keys::generate();
    let b = broker("bidi", &k, &origin.replace("http://", "ws://"));
    let e = upload(&b, &k, b"hello", "text/plain").await.unwrap_err();
    assert_eq!(e.message, "The media server doesn't take this kind of file. It said: \u{201c}notthis type\u{201d}");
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
        g.extend_from_slice(&[2, 4, 4, 65, 16, 5, 0]); // LZW, 3-bit codes: (clear, colour 0) four times, end
    }
    g.push(0x3b);
    g
}

#[test]
fn a_gif_keeps_its_frames_and_loop_and_loses_its_comments() {
    let raw = gif();
    assert!(relay_takes(&raw).is_err(), "the relay refuses comments and XMP");
    let clean = clean(raw).unwrap();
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
    assert_eq!(clean(raw), Err("This file is damaged or incomplete, so it can't be sent.".into()));
}

// ── Voice notes ─────────────────────────────────────────────────────────
// A voice note is Opus in WebM (Chrome, WebKit on Linux, Android's WebView) or Ogg (Android's own recorder), or AAC in an
// M4A (a Mac or an iPhone). Stock Buzz takes sound only as an MP4 beside a picture, so every one is held to its video
// path, `buzz_media::validate_video_file` (block/buzz b396029f), where it sends anything starting with `ftyp`: Opus is
// converted to AAC beside a still frame, an M4A rebuilt with its own AAC.

fn fixture(name: &str) -> Vec<u8> {
    std::fs::read(format!("{}/tests/fixtures/audio/{name}", env!("CARGO_MANIFEST_DIR"))).unwrap()
}

/// Stock Buzz's video path, with the 3 hours our relay sets (`BUZZ_MAX_VIDEO_DURATION_SECS=10800`), on a file as it
/// would stream one to disk.
fn relay_takes_mp4(bytes: &[u8]) -> Result<buzz_media::VideoMeta, String> {
    let config: buzz_media::MediaConfig = serde_json::from_value(json!({
        "s3_endpoint": "", "s3_access_key": "", "s3_secret_key": "", "s3_bucket": "",
        "max_image_bytes": 50u64 * 1024 * 1024, "max_gif_bytes": 10u64 * 1024 * 1024, "public_base_url": "",
        "max_video_duration_secs": 10_800,
    }))
    .unwrap();
    // one file per call: tests run side by side and may check the same bytes
    static CALLS: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);
    let n = CALLS.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
    let path = std::env::temp_dir().join(format!("parachute-media-relay-{}-{n}.mp4", std::process::id()));
    std::fs::write(&path, bytes).unwrap();
    let r = buzz_media::validate_video_file(&path, &config).map_err(|e| e.to_string());
    let _ = std::fs::remove_file(&path);
    r
}

const METADATA: &str = "media contains metadata or a non-canonical metadata channel";

/// Every Opus recording a browser or Android makes, with its channels and how many samples it plays for, counted by
/// another decoder (ffmpeg, which drops the lead-in and the end trim): `ffmpeg -i F -f s16le - | wc -c`.
const OPUS_FIXTURES: [(&str, u16, u64); 6] = [
    ("voice_chrome_mediarecorder.webm", 2, 129_600),
    ("voice_webkit_mediarecorder.webm", 1, 48_648),
    ("voice_tagged.webm", 1, 48_000),
    ("voice_webkit_tagged.webm", 1, 48_648),
    ("voice_tagged.ogg", 1, 48_000),
    ("voice_encoder.ogg", 1, 48_000),
];

/// A box's body, at the first place its name appears.
fn find<'a>(b: &'a [u8], kind: &[u8; 4]) -> Option<&'a [u8]> {
    let at = b.windows(4).position(|w| w == kind)?;
    let size = u32::from_be_bytes(b[at - 4..at].try_into().unwrap()) as usize;
    b.get(at + 4..at - 4 + size)
}

#[test]
fn every_opus_voice_note_goes_to_stock_buzz_as_aac_beside_a_still_frame() {
    for (name, channels, samples) in OPUS_FIXTURES {
        let raw = fixture(name);
        let mp4 = clean(raw.clone()).unwrap_or_else(|e| panic!("{name}: {e}"));
        assert_eq!(&mp4[4..12], b"ftypisom", "{name}: an MP4");
        let meta = relay_takes_mp4(&mp4).unwrap_or_else(|e| panic!("{name}: stock Buzz refuses it: {e}"));
        assert!(meta.has_audio, "{name}: the sound is there");
        assert_eq!((meta.width, meta.height), (640, 360), "{name}: the still frame");
        // as long as the recording, to the millisecond Buzz counts in
        let secs = samples as f64 / 48_000.0;
        assert!((meta.duration_secs - secs).abs() < 0.001, "{name}: {} s, not {secs} s", meta.duration_secs);
        // AAC-LC at 48 kHz, the recording's channels
        let mp4a = find(&mp4, b"mp4a").expect("an mp4a entry");
        assert_eq!(u16::from_be_bytes([mp4a[16], mp4a[17]]), channels, "{name}: channels");
        // esds: version and flags, the ES descriptor (no optional fields), the decoder config naming MPEG-4 audio, then
        // the two-byte AudioSpecificConfig: AAC-LC, 48 kHz, the recording's channels
        let esds = find(&mp4, b"esds").expect("an esds");
        assert_eq!((esds[4], esds[9], esds[11], esds[12]), (0x03, 0x04, 0x40, 0x15), "{name}: esds as mp4 0.14 reads it");
        assert_eq!((esds[24], esds[25]), (0x05, 2), "{name}: a two-byte AudioSpecificConfig");
        let asc = &esds[26..28];
        assert_eq!(asc[0] >> 3, 2, "{name}: AAC-LC");
        assert_eq!((asc[0] & 7) << 1 | asc[1] >> 7, 3, "{name}: 48 kHz");
        assert_eq!(u16::from(asc[1] >> 3 & 0x0f), channels, "{name}: channel configuration");
        for gone in [&b"40.0"[..], b"LOCATION", b"Home", b"Lavf", b"WebKit", b"OpusHead", b"OpusTags", b"udta", b"meta"] {
            assert!(!mp4.windows(gone.len()).any(|w| w == gone), "{name}: {:?} survived", String::from_utf8_lossy(gone));
        }
        // what goes to Buzz cleans again to something it still takes
        assert!(relay_takes_mp4(&clean(mp4.clone()).unwrap()).is_ok(), "{name}: cleaned twice");
    }
}

/// Mono PCM from a mono MP4's AAC track, decoded by symphonia (not the code under test), with the edit list's priming
/// left in: symphonia hands back every decoded frame.
fn symphonia_decode(mp4: &[u8]) -> Vec<f32> {
    use symphonia::core::audio::SampleBuffer;
    use symphonia::core::codecs::{DecoderOptions, CODEC_TYPE_AAC};
    use symphonia::core::formats::FormatOptions;
    use symphonia::core::io::MediaSourceStream;
    use symphonia::core::meta::MetadataOptions;
    use symphonia::core::probe::Hint;
    let mss = MediaSourceStream::new(Box::new(Cursor::new(mp4.to_vec())), Default::default());
    let probed = symphonia::default::get_probe()
        .format(&Hint::new(), mss, &FormatOptions::default(), &MetadataOptions::default())
        .expect("symphonia reads the MP4");
    let mut format = probed.format;
    let track = format.tracks().iter().find(|t| t.codec_params.codec == CODEC_TYPE_AAC).expect("an AAC track").clone();
    let mut decoder = symphonia::default::get_codecs().make(&track.codec_params, &DecoderOptions::default()).expect("an AAC decoder");
    let mut out = Vec::new();
    while let Ok(packet) = format.next_packet() {
        if packet.track_id() != track.id {
            continue;
        }
        let decoded = decoder.decode(&packet).expect("each frame decodes");
        let mut buf = SampleBuffer::<f32>::new(decoded.capacity() as u64, *decoded.spec());
        buf.copy_interleaved_ref(decoded);
        out.extend_from_slice(buf.samples());
    }
    out
}

/// An Ogg Opus file's packets, joined across pages, with its pre-skip and its last position.
fn ogg_opus_packets(b: &[u8]) -> (Vec<Vec<u8>>, usize, u64) {
    let (mut at, mut packets, mut open, mut granule) = (0, Vec::new(), Vec::new(), 0);
    while at + 27 <= b.len() {
        let n = b[at + 26] as usize;
        let lacing = &b[at + 27..at + 27 + n];
        let mut from = at + 27 + n;
        for len in lacing {
            open.extend_from_slice(&b[from..from + *len as usize]);
            from += *len as usize;
            if *len < 255 {
                packets.push(std::mem::take(&mut open));
            }
        }
        granule = u64::from_le_bytes(b[at + 6..at + 14].try_into().unwrap());
        at = from;
    }
    let pre_skip = u16::from_le_bytes([packets[0][10], packets[0][11]]) as usize;
    (packets.split_off(2), pre_skip, granule)
}

#[test]
fn a_tone_sounds_the_same_after_conversion() {
    // the Opus as libopus plays it: lead-in dropped, cut at its last position
    let raw = fixture("tone.ogg");
    let (packets, pre_skip, end) = ogg_opus_packets(&raw);
    let mut dec = opus::Decoder::new(48_000, opus::Channels::Mono).unwrap();
    let mut reference = Vec::new();
    let mut buf = vec![0f32; 5760];
    for p in &packets {
        let n = dec.decode_float(p, &mut buf, false).unwrap();
        reference.extend_from_slice(&buf[..n]);
    }
    reference.drain(..pre_skip);
    reference.truncate(end as usize - pre_skip);
    assert_eq!(reference.len(), 144_000, "three seconds");

    let mp4 = clean(raw).unwrap();
    let meta = relay_takes_mp4(&mp4).unwrap();
    assert!((meta.duration_secs - 3.0).abs() < 0.001, "{}", meta.duration_secs);
    let decoded = symphonia_decode(&mp4);
    // one frame of priming, then the sound, then the rest of the last frame and the flush
    assert_eq!(decoded.len(), (144_000usize.div_ceil(1024) + 1) * 1024);
    let snr = |lag: usize| {
        let (mut signal, mut noise) = (0f64, 0f64);
        // the edges are where a codec's windows start and stop: measure the sound between
        for (i, r) in reference.iter().enumerate().skip(2048).take(reference.len() - 4096) {
            let d = decoded[i + lag];
            signal += f64::from(*r).powi(2);
            noise += f64::from(*r - d).powi(2);
        }
        10.0 * (signal / noise).log10()
    };
    let (best, db) = (0..=2048).map(|lag| (lag, snr(lag))).max_by(|a, b| a.1.total_cmp(&b.1)).unwrap();
    assert_eq!(best, 1024, "the sound starts after exactly one frame of priming, which the edit list skips");
    assert!(db >= 30.0, "SNR {db:.1} dB");
    eprintln!("tone.ogg → AAC: SNR {db:.1} dB at the edit list's 1024-sample offset");
}

/// A page with its sequence number set and its checksum redone (Ogg's CRC-32, polynomial 0x04c11db7, no reflection).
fn resealed(mut page: Vec<u8>, seq: u32) -> Vec<u8> {
    page[18..22].copy_from_slice(&seq.to_le_bytes());
    page[22..26].copy_from_slice(&[0; 4]);
    let crc = page.iter().fold(0u32, |crc, byte| {
        (0..8).fold(crc ^ (u32::from(*byte) << 24), |c, _| if c & 0x8000_0000 != 0 { (c << 1) ^ 0x04c1_1db7 } else { c << 1 })
    });
    page[22..26].copy_from_slice(&crc.to_le_bytes());
    page
}

/// An Ogg Opus recording `seconds` long: tone.ogg's head, then 60 ms packets of near-silence, as a long recording
/// left running in a quiet room.
fn long_ogg(seconds: u64) -> Vec<u8> {
    let tone = fixture("tone.ogg");
    let n = tone[26] as usize;
    let head = tone[27 + n..27 + n + tone[27..27 + n].iter().map(|v| *v as usize).sum::<usize>()].to_vec();
    let pre_skip = u64::from(u16::from_le_bytes([head[10], head[11]]));
    // A set bit rate keeps the packet small and the same on every platform's libopus (at its default, macOS's made a
    // 60 ms packet past 255 bytes); the lacing below takes any length all the same.
    let mut enc = opus::Encoder::new(48_000, opus::Channels::Mono, opus::Application::Voip).unwrap();
    enc.set_bitrate(opus::Bitrate::Bits(16_000)).unwrap();
    let hum: Vec<f32> = (0..2880).map(|i| 0.001 * (i as f32 * 0.05).sin()).collect();
    let packet = enc.encode_vec_float(&hum, 4000).unwrap();
    // Ogg lacing: a packet is runs of 255 and the rest (a 0 when it is a whole number of 255s)
    let lacing = |len: usize| {
        let mut l = vec![255u8; len / 255];
        l.push((len % 255) as u8);
        l
    };
    let page = |flags: u8, granule: u64, packets: &[&[u8]]| {
        let table: Vec<u8> = packets.iter().flat_map(|x| lacing(x.len())).collect();
        assert!(table.len() <= 255, "a page holds at most 255 lacing values");
        let mut p = b"OggS\0".to_vec();
        p.push(flags);
        p.extend_from_slice(&granule.to_le_bytes());
        p.extend_from_slice(&7u32.to_le_bytes());
        p.extend_from_slice(&[0; 8]);
        p.push(table.len() as u8);
        p.extend(table);
        for x in packets {
            p.extend_from_slice(x);
        }
        p
    };
    let per_page = (255 / lacing(packet.len()).len()).min(200) as u64;
    let mut out = resealed(page(2, 0, &[&head]), 0);
    let tags = b"OpusTags\x07\0\0\0libopus\0\0\0\0";
    out.extend(resealed(page(0, 0, &[tags]), 1));
    let total = seconds * 48_000 + pre_skip;
    let packets = total.div_ceil(2880);
    let (mut written, mut seq) = (0u64, 2u32);
    while written < packets {
        let k = (packets - written).min(per_page);
        written += k;
        let last = written == packets;
        let granule = if last { total } else { written * 2880 };
        out.extend(resealed(page(if last { 4 } else { 0 }, granule, &vec![packet.as_slice(); k as usize]), seq));
        seq += 1;
    }
    out
}

#[test]
fn an_opus_recording_up_to_3_hours_goes_and_past_3_hours_is_refused_before_encoding() {
    // 2 h 59 m: converted, and taken
    let started = std::time::Instant::now();
    let mp4 = clean(long_ogg(10_740)).unwrap();
    let took = started.elapsed();
    let meta = relay_takes_mp4(&mp4).unwrap();
    assert!((meta.duration_secs - 10_740.0).abs() < 0.001, "{}", meta.duration_secs);
    eprintln!("2 h 59 m of Opus → {} MB of MP4 in {took:.1?}", mp4.len() / 1_000_000);
    // 3 h 0 m 1 s: refused from the packets alone, before any of it is decoded
    let started = std::time::Instant::now();
    let err = clean(long_ogg(10_801)).unwrap_err();
    assert_eq!(err, "This audio is 3:00:01 long; Buzz takes audio up to 3 hours. Trim it, then attach it again.");
    assert!(started.elapsed() < took / 4, "refused without encoding: {:?}", started.elapsed());
}

/// The bytes of every top-level `mdat`, in order.
fn mdat_bytes(b: &[u8]) -> Vec<u8> {
    let (mut at, mut out) = (0, Vec::new());
    while at + 8 <= b.len() {
        let size = u32::from_be_bytes(b[at..at + 4].try_into().unwrap()) as usize;
        let size = if size == 0 { b.len() - at } else { size };
        if &b[at + 4..at + 8] == b"mdat" {
            out.extend_from_slice(&b[at + 8..at + size]);
        }
        at += size;
    }
    out
}

#[test]
fn m4a_voice_notes_are_taken_once_cleaned_and_keep_their_sound() {
    // a Mac's or iPhone's MediaRecorder (fragmented MP4) and a voice-memo M4A, each with a title, a date or a place
    assert_eq!(relay_takes_mp4(&fixture("voice_webkit_fragmented.m4a")).map(|_| ()), Err(METADATA.into()));
    for name in ["voice_webkit_fragmented.m4a", "voice_memo.m4a"] {
        let raw = fixture(name);
        // the metadata, or (the memo, saved with its index at the end) the order of its boxes, first
        let refused = relay_takes_mp4(&raw).map(|_| ()).unwrap_err();
        assert!(refused == METADATA || refused.starts_with("moov atom not at front"), "{name}: {refused}");
        let clean = clean(raw.clone()).unwrap();
        let meta = relay_takes_mp4(&clean).unwrap_or_else(|e| panic!("{name}: {e}"));
        assert!(meta.has_audio, "{name}: the sound is there");
        assert!((meta.duration_secs - 1.5).abs() < 0.1, "{name}: lasts as long as the sound ({})", meta.duration_secs);
        for gone in [&b"+40.0150"[..], b"Voice note", b"New Recording", b"2026-12-08", b"Lavf", b"udta", b"meta"] {
            assert!(!clean.windows(gone.len()).any(|w| w == gone), "{name}: {:?} survived", String::from_utf8_lossy(gone));
        }
        // the sound's bytes, all of them and in order, after the one still frame the relay needs beside them
        let (before, after) = (mdat_bytes(&raw), mdat_bytes(&clean));
        assert!(after.len() > before.len() && after.ends_with(&before), "{name}: the AAC frames are the recording's own");
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn a_voice_note_goes_through_clean_image_as_the_room_sends_it() {
    // Rooms calls services.cleanImage on every file it sends, a voice note included
    let raw = fixture("voice_webkit_tagged.webm");
    let clean = cleaned(&raw).await.unwrap();
    assert_eq!(clean, parachute_lib::media::clean(raw).unwrap());
    assert!(relay_takes_mp4(&clean).is_ok());
    let raw = fixture("voice_webkit_fragmented.m4a");
    assert!(relay_takes_mp4(&cleaned(&raw).await.unwrap()).is_ok());
}

#[test]
fn a_recording_buzz_cant_take_is_refused_in_words() {
    let damaged = "This file is damaged or incomplete, so it can't be sent.";
    // video in WebM, which Buzz takes only as MP4
    assert_eq!(clean(fixture("av.webm")).unwrap_err(), "This video is WebM or MKV; Buzz only takes MP4 with H.264. Convert it, then attach it again.");
    // a header and nothing after it
    for name in ["voice_chrome_mediarecorder.webm", "voice_tagged.ogg", "voice_webkit_fragmented.m4a", "voice_memo.m4a"] {
        assert_eq!(clean(fixture(name)[..40].to_vec()).unwrap_err(), damaged, "{name}");
    }
    // Vorbis in Ogg isn't Opus
    let mut vorbis = fixture("voice_encoder.ogg");
    let at = vorbis.windows(8).position(|w| w == b"OpusHead").unwrap();
    vorbis[at..at + 8].copy_from_slice(b"\x01vorbis\0");
    assert!(clean(vorbis).unwrap_err().contains("isn't Opus"));
    // Opus packets that don't decode: said plainly, not as a codec's error
    // (the first packet says it holds two frames, the first longer than the whole packet)
    let mut garbled = fixture("voice_encoder.ogg");
    let pages = ogg_pages(&garbled);
    let (a, _) = pages[2];
    let body = a + 27 + garbled[a + 26] as usize;
    assert!(garbled[a + 27] < 250);
    garbled[body] = (garbled[body] & 0xfc) | 2;
    garbled[body + 1] = 251;
    let mut out = Vec::new();
    for (i, (a, z)) in pages.iter().enumerate() {
        out.extend(resealed(garbled[*a..*z].to_vec(), i as u32));
    }
    assert_eq!(
        clean(out).unwrap_err(),
        "The sound in this recording can't be read, so it can't be sent. Record it again, or convert it to M4A."
    );
}

#[test]
fn mp3_and_wav_are_refused_in_plain_words() {
    // what Buzz sniffs as MP3 (an ID3 tag, or a frame's sync), and a WAV's RIFF header
    let mut wav = b"RIFF\x24\0\0\0WAVEfmt \x10\0\0\0\x01\0\x01\0\x80\xbb\0\0\0\x77\x01\0\x02\0\x10\0data\0\0\0\0".to_vec();
    wav.extend_from_slice(&[0; 64]);
    for (bytes, kind) in [
        (b"ID3\x04\0\0\0\0\0\0\xff\xfb\x90\x64".to_vec(), "MP3"),
        (b"\xff\xfb\x90\x64\0\0\0\0".to_vec(), "MP3"),
        (wav, "WAV"),
        (b"fLaC\0\0\0\x22".to_vec(), "FLAC"),
    ] {
        assert_eq!(
            clean(bytes).unwrap_err(),
            format!("This audio is {kind}, which Buzz doesn't take. Convert it to M4A (AAC), then attach it again.")
        );
    }
    // a JPEG's first bytes look a little like a frame's sync, and aren't one
    assert!(clean(exif_jpeg()).is_ok());
}

#[test]
fn damaged_recordings_never_panic() {
    for name in [
        "voice_chrome_mediarecorder.webm", "voice_webkit_mediarecorder.webm", "voice_tagged.webm", "voice_tagged.ogg",
        "voice_webkit_fragmented.m4a", "voice_memo.m4a",
    ] {
        let raw = fixture(name);
        for len in (0..raw.len()).step_by(29) {
            if let Ok(c) = clean(raw[..len].to_vec()) {
                // a recording cut short keeps what came before the cut, and the relay still takes it
                if len > 8 && c != raw[..len] {
                    let taken = relay_takes_mp4(&c).map(|_| ());
                    assert!(taken.is_ok(), "{name} cut at {len}: {taken:?}");
                }
            }
        }
        for at in (0..raw.len()).step_by(13) {
            for flip in [0x01u8, 0xff] {
                let mut bad = raw.clone();
                bad[at] ^= flip;
                let _ = clean(bad);
            }
        }
    }
}

// ── Bad bytes the cleaner must not wave through (review of T-652) ──────

/// Ogg pages at their offsets, as (start, end).
fn ogg_pages(b: &[u8]) -> Vec<(usize, usize)> {
    let (mut at, mut out) = (0, Vec::new());
    while at + 27 <= b.len() {
        let n = b[at + 26] as usize;
        let len: usize = b[at + 27..at + 27 + n].iter().map(|v| *v as usize).sum();
        out.push((at, at + 27 + n + len));
        at += 27 + n + len;
    }
    out
}


#[test]
fn an_ogg_with_an_empty_packet_or_a_wrong_continuation_bit_converts_as_the_recording_it_should_be() {
    let raw = fixture("voice_encoder.ogg");
    let pages = ogg_pages(&raw);
    let mut out = Vec::new();
    for (i, (a, z)) in pages.iter().enumerate() {
        let mut page = raw[*a..*z].to_vec();
        if i == 2 {
            // one more lacing value, 0: an empty packet, which the relay refuses
            let n = page[26] as usize;
            page.insert(27 + n, 0);
            page[26] += 1;
        }
        if i == 3 {
            page[5] |= 1; // says it continues a packet, which it doesn't
        }
        out.extend(resealed(page, i as u32));
    }
    let clean = clean(out).unwrap();
    assert!(relay_takes_mp4(&clean).is_ok(), "{:?}", relay_takes_mp4(&clean).map(|_| ()));
    assert_eq!(clean, parachute_lib::media::clean(raw).unwrap(), "the same sound as the recording without the flaws");
}

#[test]
fn an_ogg_page_that_wont_read_in_the_middle_is_damage_not_the_end() {
    let raw = fixture("voice_encoder.ogg");
    let pages = ogg_pages(&raw);
    let audio = raw[pages[2].0..pages[2].1].to_vec();
    let mut parts = vec![raw[pages[0].0..pages[0].1].to_vec(), raw[pages[1].0..pages[1].1].to_vec()];
    for _ in 0..3 {
        parts.push(audio.clone());
    }
    parts.push(raw[pages[3].0..pages[3].1].to_vec());
    let mut out = Vec::new();
    for (i, mut p) in parts.into_iter().enumerate() {
        if i == 3 {
            p[4] = 1; // a page of another Ogg version, which no reader takes
        }
        out.extend(resealed(p, i as u32));
    }
    assert_eq!(clean(out).unwrap_err(), "This file is damaged or incomplete, so it can't be sent.");
}

#[test]
fn a_fragment_that_points_past_the_end_in_the_middle_is_damage_not_the_end() {
    let mut raw = fixture("voice_webkit_fragmented.m4a");
    let truns: Vec<usize> = raw.windows(4).enumerate().filter(|(_, w)| *w == b"trun").map(|(i, _)| i).collect();
    assert_eq!(truns.len(), 4);
    // the third of four fragments says its sound starts far past the end of the file
    raw[truns[2] + 12..truns[2] + 16].copy_from_slice(&0x7fff_0000u32.to_be_bytes());
    assert_eq!(clean(raw).unwrap_err(), "This file is damaged or incomplete, so it can't be sent.");
}

#[test]
fn a_track_numbered_at_the_top_of_its_range_is_renumbered() {
    let mut raw = fixture("voice_memo.m4a");
    let tkhd = raw.windows(4).position(|w| w == b"tkhd").unwrap();
    raw[tkhd + 16..tkhd + 20].copy_from_slice(&u32::MAX.to_be_bytes());
    let clean = clean(raw).unwrap();
    assert!(relay_takes_mp4(&clean).is_ok(), "{:?}", relay_takes_mp4(&clean).map(|_| ()));
}

#[test]
fn a_portrait_4k_video_is_taken_as_the_relay_takes_it() {
    let raw = fixture("portrait_4k.mp4");
    let clean = clean(raw).unwrap();
    let meta = relay_takes_mp4(&clean).unwrap();
    assert_eq!((meta.width, meta.height), (2160, 3840));
}

#[test]
fn an_ogg_page_with_no_segments_inside_a_packet_is_left_out() {
    let raw = fixture("voice_encoder.ogg");
    let pages = ogg_pages(&raw);
    // a page with a lacing table and a body, its flags and granule from the page it stands for
    let page = |from: &[u8], flags: u8, lacing: &[u8], body: &[u8]| {
        let mut p = from[..26].to_vec();
        p[5] = flags;
        p.push(lacing.len() as u8);
        p.extend_from_slice(lacing);
        p.extend_from_slice(body);
        p
    };
    let audio = &raw[pages[2].0..pages[2].1];
    let ogg = |with_empty_page: bool| {
        let mut parts = vec![
            raw[pages[0].0..pages[0].1].to_vec(),
            raw[pages[1].0..pages[1].1].to_vec(),
            page(audio, 0, &[255], &[0xfc; 255]), // a packet that runs on
        ];
        if with_empty_page {
            parts.push(page(audio, 1, &[], &[])); // a page with nothing in it
        }
        parts.push(page(audio, 1, &[10], &[0xfc; 10])); // the packet's end
        parts.push(raw[pages[3].0..pages[3].1].to_vec());
        let mut out = Vec::new();
        for (i, p) in parts.into_iter().enumerate() {
            out.extend(resealed(p, i as u32));
        }
        out
    };
    let clean = clean(ogg(true)).unwrap();
    assert!(relay_takes_mp4(&clean).is_ok(), "{:?}", relay_takes_mp4(&clean).map(|_| ()));
    assert_eq!(clean, parachute_lib::media::clean(ogg(false)).unwrap(), "the packet that ran on is whole");
}

#[test]
fn a_fragmented_recording_cut_right_after_a_fragment_header_keeps_the_fragments_before() {
    let raw = fixture("voice_webkit_fragmented.m4a");
    let moofs: Vec<usize> = raw.windows(4).enumerate().filter(|(_, w)| *w == b"moof").map(|(i, _)| i - 4).collect();
    for m in &moofs[1..] {
        let end = m + u32::from_be_bytes(raw[*m..m + 4].try_into().unwrap()) as usize;
        for cut in [end, end + 4] {
            let clean = clean(raw[..cut].to_vec()).unwrap_or_else(|e| panic!("cut at {cut}: {e}"));
            assert!(relay_takes_mp4(&clean).is_ok(), "cut at {cut}");
        }
    }
}

#[test]
fn a_bad_fragment_in_a_recording_also_cut_short_is_still_damage() {
    let mut raw = fixture("voice_webkit_fragmented.m4a");
    let truns: Vec<usize> = raw.windows(4).enumerate().filter(|(_, w)| *w == b"trun").map(|(i, _)| i).collect();
    raw[truns[1] + 12..truns[1] + 16].copy_from_slice(&0x7fff_0000u32.to_be_bytes());
    let cut = raw.len() - 100;
    assert_eq!(clean(raw[..cut].to_vec()).unwrap_err(), "This file is damaged or incomplete, so it can't be sent.");
}

#[test]
fn a_whole_recording_whose_last_fragment_points_past_the_end_is_damage() {
    let mut raw = fixture("voice_webkit_fragmented.m4a");
    let truns: Vec<usize> = raw.windows(4).enumerate().filter(|(_, w)| *w == b"trun").map(|(i, _)| i).collect();
    let last = *truns.last().unwrap();
    raw[last + 12..last + 16].copy_from_slice(&0x7fff_0000u32.to_be_bytes());
    assert_eq!(clean(raw).unwrap_err(), "This file is damaged or incomplete, so it can't be sent.");
}

#[test]
fn an_ogg_end_trim_on_an_empty_last_page_moves_to_the_page_before() {
    let raw = fixture("voice_encoder.ogg");
    let pages = ogg_pages(&raw);
    let mut out = Vec::new();
    for (i, (a, z)) in pages.iter().enumerate() {
        let mut p = raw[*a..*z].to_vec();
        p[5] &= !4; // not the end any more
        out.extend(resealed(p, i as u32));
    }
    // an empty last page whose position trims 240 samples (5 ms) off the end, within the last page's own 312
    let last = &raw[pages[3].0..pages[3].1];
    let end = u64::from_le_bytes(last[6..14].try_into().unwrap()) - 240;
    let mut trim = last[..26].to_vec();
    trim[5] = 4;
    trim[6..14].copy_from_slice(&end.to_le_bytes());
    trim.push(0);
    out.extend(resealed(trim, pages.len() as u32));
    let before = relay_takes_mp4(&clean(raw).unwrap()).unwrap().duration_secs;
    let after = relay_takes_mp4(&clean(out).unwrap()).unwrap().duration_secs;
    assert_eq!((before, after), (1.0, 0.995), "trimmed by 5 ms");
}

#[test]
fn a_last_fragment_pointing_far_past_an_open_ended_mdat_is_damage() {
    let mut raw = fixture("voice_webkit_fragmented.m4a");
    let mdat = raw.windows(4).rposition(|w| w == b"mdat").unwrap() - 4;
    raw[mdat..mdat + 4].copy_from_slice(&0u32.to_be_bytes()); // "runs to the end of the file", as a recorder may leave it
    assert!(relay_takes_mp4(&clean(raw.clone()).unwrap()).is_ok(), "as it is, it cleans");
    let truns: Vec<usize> = raw.windows(4).enumerate().filter(|(_, w)| *w == b"trun").map(|(i, _)| i).collect();
    let last = *truns.last().unwrap();
    raw[last + 12..last + 16].copy_from_slice(&0x7fff_0000u32.to_be_bytes());
    assert_eq!(clean(raw).unwrap_err(), "This file is damaged or incomplete, so it can't be sent.");
}

/// Patch v0 `mvhd`, `tkhd`, and `mdhd` durations inside `voice_memo.m4a` to simulate a `secs`-long recording.
fn m4a_with_duration(secs: u32) -> Vec<u8> {
    let mut raw = fixture("voice_memo.m4a");
    let mvhd = raw.windows(4).position(|w| w == b"mvhd").unwrap();
    assert_eq!(raw[mvhd + 4], 0, "v0 mvhd");
    let movie_ts = u32::from_be_bytes(raw[mvhd + 16..mvhd + 20].try_into().unwrap());
    let movie_dur = secs * movie_ts;
    raw[mvhd + 20..mvhd + 24].copy_from_slice(&movie_dur.to_be_bytes());
    let tkhd = raw.windows(4).position(|w| w == b"tkhd").unwrap();
    assert_eq!(raw[tkhd + 4], 0, "v0 tkhd");
    raw[tkhd + 24..tkhd + 28].copy_from_slice(&movie_dur.to_be_bytes());
    let mdhd = raw.windows(4).position(|w| w == b"mdhd").unwrap();
    assert_eq!(raw[mdhd + 4], 0, "v0 mdhd");
    let audio_ts = u32::from_be_bytes(raw[mdhd + 16..mdhd + 20].try_into().unwrap());
    let audio_dur = secs * audio_ts;
    raw[mdhd + 20..mdhd + 24].copy_from_slice(&audio_dur.to_be_bytes());
    raw
}

#[test]
fn long_m4a_voice_notes_up_to_3_hours() {
    // 35 minutes and 2 h 59 m 59 s: cleaned, the metadata gone, every AAC byte kept, and stock Buzz (at the 3 hours our
    // relay sets) takes them, the still frame as long as the sound
    for secs in [2_100u32, 10_799] {
        let raw = m4a_with_duration(secs);
        let cleaned = clean(raw.clone()).unwrap_or_else(|e| panic!("{secs}s refused: {e}"));
        assert_eq!(&cleaned[4..8], b"ftyp", "{secs}s starts with ftyp");
        for gone in [&b"+40.0150"[..], b"Voice note", b"New Recording", b"2026-12-08", b"Lavf", b"udta", b"meta"] {
            assert!(!cleaned.windows(gone.len()).any(|w| w == gone), "{secs}s: {:?} survived", String::from_utf8_lossy(gone));
        }
        let (before, after) = (mdat_bytes(&raw), mdat_bytes(&cleaned));
        assert!(after.len() > before.len() && after.ends_with(&before), "{secs}s: AAC bytes preserved");
        let meta = relay_takes_mp4(&cleaned).unwrap_or_else(|e| panic!("{secs}s: {e}"));
        assert!(meta.has_audio);
        assert!((meta.duration_secs - f64::from(secs)).abs() < 0.01, "{secs}s: got {}", meta.duration_secs);
    }
    // over 3 hours (10801 s) is refused here, in words, before the upload
    let err = clean(m4a_with_duration(10_801)).unwrap_err();
    assert_eq!(err, "This audio is 3:00:01 long; Buzz takes audio up to 3 hours. Trim it, then attach it again.");
}
