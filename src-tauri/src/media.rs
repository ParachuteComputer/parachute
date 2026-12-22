//! A picture or a recording without its hidden metadata, for an applet about to share it (`services.cleanImage`). A photo can carry
//! where it was taken, the camera or phone, the time, the editing software and its settings; a screenshot carries the
//! display's colour profile and the system's own chunks. None of it stays. The shell doesn't clean on its own: an upload
//! sends the bytes it is given, since only the applet knows whether the file goes to other people (Rooms cleans) or
//! stays the person's own (a vault keeps every byte).
//!
//! PNG, WebP and GIF are cleaned structurally, so pixels and animation are untouched. JPEG is decoded and re-encoded,
//! since EXIF orientation has to be baked in before EXIF can go (and likewise a PNG or WebP that EXIF turns). Dropping
//! an ICC profile without converting the pixels leaves a wide-colour (Display P3) picture a little flatter: that is the
//! price of sending no profile.
//!
//! Sound and video are rebuilt into a new container written from an allowlist, so tags, the recorder's name, chapters, a
//! phone's GPS or timecode track can't come along. MP4, MOV and M4A (a Mac's or iPhone's) keep their samples byte for
//! byte and become `ftyp moov mdat` with one H.264 track and at most one AAC track; sound alone gains a one-frame picture
//! beside it, since Buzz takes no audio-only MP4 ([`iso`]). Opus in WebM or Ogg (a browser's or Android's voice note)
//! is the one thing re-encoded: stock Buzz takes neither container, nor Opus in an MP4, so it is checked and rebuilt
//! ([`opus`]), decoded and encoded as AAC-LC a frame at a time ([`aac`]), and wrapped the same way, a still frame beside
//! the sound ([`iso::wrap_aac`]). Only an upload does this (`services.cleanImage`, which Rooms calls before it sends): a
//! recording kept in a vault stays the Opus it was made as. These follow Buzz's rules (stock `buzz-media` validation),
//! since Buzz is where Rooms shares: what Buzz can't take (other codecs, MP3 or WAV, video in WebM, more than one track,
//! longer than it allows) is refused here in words, before the upload.
//!
//! Nothing here knows any server's size limits for pictures. An upload asked to fit the server (services.rs, `fitToServer`) asks it first
//! and, only if it says the file is too large, has [`scaled`] make it smaller, a step at a time, until it says it will
//! take it.
//!
//! Ported from the Uni app (unforcedagi/uni-app 9cf8e52f, crates/uni-core/src/media/normalize/image.rs, Apache-2.0);
//! sound and video from the same crate's `normalize.rs`, `opus.rs` and `iso.rs`.
//! A refusal is one plain line, ready to show as it is.

mod aac;
mod iso;
mod opus;

/// One plain line that says why a file can't be sent and, where there is one, what to do.
type Error = String;
type Result<T> = std::result::Result<T, Error>;

fn refuse(line: impl Into<String>) -> Error {
    line.into()
}

fn damaged() -> Error {
    refuse("This file is damaged or incomplete, so it can't be sent.")
}

// Buzz's limits for sound and video (stock `buzz-media` validation.rs and config.rs; our relay sets
// `BUZZ_MAX_VIDEO_DURATION_SECS=10800`). Everything sound or video goes to Buzz as MP4, so these are all there are.
/// Video, as MP4 (the relay's `max_video_bytes`), a converted voice note included.
const MAX_VIDEO_BYTES: u64 = 500 * 1024 * 1024;
/// Moving pictures (`BUZZ_MAX_VIDEO_DURATION_SECS=10800`; stock Buzz's default is 1800 s).
const MAX_VIDEO_SECONDS: f64 = 10_800.0;
/// Sound beside a still frame, an M4A's or a converted voice note's: the relay measures the still frame's length, which
/// is the sound's, against the same 3 hours.
const MAX_AUDIO_SECONDS: f64 = 10_800.0;
const MAX_VIDEO_WIDTH: u32 = 3840;
const MAX_VIDEO_HEIGHT: u32 = 2160;

/// "3 hours", "10 minutes": a length limit in words, for messages.
fn limit_words(seconds: f64) -> String {
    let s = seconds.round() as u64;
    let unit = |n: u64, one: &str| format!("{n} {one}{}", if n == 1 { "" } else { "s" });
    if s >= 7200 && s % 3600 == 0 {
        unit(s / 3600, "hour")
    } else if s >= 60 && s % 60 == 0 {
        unit(s / 60, "minute")
    } else {
        unit(s, "second")
    }
}

/// "1:02:05" or "35:05", for messages. Rounded up, so a length just over a limit never reads as the limit.
fn clock(seconds: f64) -> String {
    let s = seconds.ceil() as u64;
    if s >= 3600 {
        format!("{}:{:02}:{:02}", s / 3600, s / 60 % 60, s % 60)
    } else {
        format!("{}:{:02}", s / 60, s % 60)
    }
}

/// Sound past Buzz's limit for it, in one line.
fn audio_too_long(seconds: f64, limit: f64) -> Error {
    refuse(format!(
        "This audio is {} long; Buzz takes audio up to {}. Trim it, then attach it again.",
        clock(seconds),
        limit_words(limit)
    ))
}

/// Moving pictures past Buzz's limit for video, in one line.
fn video_too_long(seconds: f64) -> Error {
    refuse(format!(
        "This video is {} long; Buzz takes video up to {}. Trim it, then attach it again.",
        clock(seconds),
        limit_words(MAX_VIDEO_SECONDS)
    ))
}

/// "612 MB", for messages.
fn megabytes(bytes: u64) -> String {
    format!("{} MB", bytes.div_ceil(1024 * 1024))
}

/// A voice note in Opus (WebM or Ogg) as Buzz takes it: checked and rebuilt, measured from its packets and refused past
/// 3 hours before anything is encoded, then AAC-LC beside a still frame in an MP4.
fn voice_note(bytes: &[u8]) -> Result<Vec<u8>> {
    let clean = if is_webm(bytes) {
        opus::normalize_webm(bytes)?
    } else {
        opus::normalize_ogg(bytes)?
    };
    let stream = opus::packets(&clean)?;
    let samples = stream.samples()?;
    if samples == 0 {
        return Err(damaged());
    }
    if samples > MAX_AUDIO_SECONDS as u64 * u64::from(aac::RATE) {
        return Err(audio_too_long(samples as f64 / f64::from(aac::RATE), MAX_AUDIO_SECONDS));
    }
    let mp4 = iso::wrap_aac(&aac::encode(&stream, samples)?, aac::RATE);
    // Buzz's limit, or what the shell carries back to the applet and up to the server, whichever is less.
    let limit = MAX_VIDEO_BYTES.min(crate::services::MAX_MEDIA_BYTES as u64);
    if mp4.len() as u64 > limit {
        return Err(refuse(format!(
            "This recording is {} once converted, and up to {} can be sent. Trim it, then attach it again.",
            megabytes(mp4.len() as u64),
            megabytes(limit)
        )));
    }
    Ok(mp4)
}

/// Sound Buzz refuses outright, by its first bytes exactly as Buzz sniffs them (`infer` 0.19's audio matchers; its
/// file path turns away anything they name): the format's name, for the refusal. M4A and Ogg aren't here: those are made
/// into what Buzz takes.
fn other_audio(bytes: &[u8]) -> Option<&'static str> {
    match bytes {
        [b'I', b'D', b'3', ..] | [0xff, 0xfb, ..] => Some("MP3"),
        [0xff, 0xf1 | 0xf9, ..] => Some("AAC without a container"),
        [b'R', b'I', b'F', b'F', _, _, _, _, b'W', b'A', b'V', b'E', ..] => Some("WAV"),
        [b'f', b'L', b'a', b'C', ..] => Some("FLAC"),
        [b'F', b'O', b'R', b'M', _, _, _, _, b'A', b'I', b'F', b'F', ..] => Some("AIFF"),
        [b'#', b'!', b'A', b'M', b'R', b'\n', _, _, _, _, _, _, ..] => Some("AMR"),
        [b'M', b'T', b'h', b'd', ..] => Some("MIDI"),
        [b'D', b'S', b'D', b' ', _, ..] => Some("DSD"),
        [b'M', b'A', b'C', b' ', _, ..] => Some("Monkey's Audio"),
        _ => None,
    }
}

/// PNG ancillary chunks that affect only rendering or animation. Everything else ancillary (eXIf, iCCP, iTXt/tEXt/zTXt,
/// pHYs, tIME, vendor chunks such as Apple's iDOT) can carry details about the picture, its maker or its device.
const PNG_KEEP_ANCILLARY: [&[u8; 4]; 11] = [
    b"cHRM", b"gAMA", b"sBIT", b"sRGB", b"bKGD", b"hIST", b"tRNS", b"sPLT", b"acTL", b"fcTL",
    b"fdAT",
];

/// Remove metadata from PNG structurally: keep critical chunks and the
/// rendering/animation chunks above, drop the rest and anything after IEND.
/// Pixels (and APNG frames) are untouched, so this is lossless and cheap even
/// for large screenshots. Returns None when the bytes aren't a well-formed PNG.
fn strip_png_metadata(bytes: &[u8]) -> Option<Vec<u8>> {
    const SIG: &[u8] = b"\x89PNG\r\n\x1a\n";
    if !bytes.starts_with(SIG) {
        return None;
    }
    let mut out = Vec::with_capacity(bytes.len());
    out.extend_from_slice(SIG);
    let mut i = SIG.len();
    loop {
        let header = bytes.get(i..i + 8)?;
        let len = u32::from_be_bytes(header[..4].try_into().ok()?) as usize;
        let kind: &[u8; 4] = header[4..8].try_into().ok()?;
        let end = i.checked_add(12)?.checked_add(len)?;
        if end > bytes.len() {
            return None;
        }
        let ancillary = kind[0] & 0x20 != 0;
        if !ancillary || PNG_KEEP_ANCILLARY.contains(&kind) {
            out.extend_from_slice(&bytes[i..end]);
        }
        if kind == b"IEND" {
            return Some(out);
        }
        i = end;
    }
}

fn png_is_animated(png: &[u8]) -> bool {
    let mut i = 8;
    while let Some(header) = png.get(i..i + 8) {
        if &header[4..8] == b"acTL" {
            return true;
        }
        if &header[4..8] == b"IDAT" {
            return false;
        }
        let Ok(len) = <[u8; 4]>::try_from(&header[..4]) else {
            return false;
        };
        i += 12 + u32::from_be_bytes(len) as usize;
    }
    false
}

fn webp_chunks(body: &[u8]) -> Option<Vec<([u8; 4], &[u8])>> {
    let mut out = Vec::new();
    let mut i = 0usize;
    while i < body.len() {
        // Stray bytes shorter than a chunk header, or a chunk that overruns, end the image: what follows isn't part of it.
        let Some(header) = body.get(i..i + 8) else {
            break;
        };
        let kind: [u8; 4] = header[..4].try_into().ok()?;
        let len = u32::from_le_bytes(header[4..8].try_into().ok()?) as usize;
        let start = i + 8;
        let Some(data) = body.get(start..start.checked_add(len)?) else {
            break;
        };
        out.push((kind, data));
        i = start + len + (len & 1);
    }
    Some(out)
}

fn webp_chunk(out: &mut Vec<u8>, kind: &[u8; 4], data: &[u8]) {
    out.extend_from_slice(kind);
    out.extend_from_slice(&(data.len() as u32).to_le_bytes());
    out.extend_from_slice(data);
    if data.len() & 1 == 1 {
        out.push(0);
    }
}

/// Keep only the picture and animation chunks, clear the metadata flags and fix the RIFF size. None: not well-formed.
fn strip_webp_metadata(bytes: &[u8]) -> Option<Vec<u8>> {
    let declared = u32::from_le_bytes(bytes.get(4..8)?.try_into().ok()?) as usize;
    let end = declared.checked_add(8)?.min(bytes.len());
    let chunks = webp_chunks(bytes.get(12..end)?)?;
    let mut body = Vec::with_capacity(bytes.len());
    let mut has_image = false;
    for (kind, data) in chunks {
        match &kind {
            b"VP8X" => {
                let mut x = data.to_vec();
                *x.first_mut()? &= !(0x20 | 0x08 | 0x04);
                webp_chunk(&mut body, &kind, &x);
            }
            b"VP8 " | b"VP8L" | b"ALPH" | b"ANIM" => {
                has_image |= &kind != b"ANIM" && &kind != b"ALPH";
                webp_chunk(&mut body, &kind, data);
            }
            b"ANMF" => {
                // A frame's header, then only its picture chunks.
                let inner = webp_chunks(data.get(16..)?)?;
                let mut frame = data[..16].to_vec();
                for (k, d) in inner {
                    if matches!(&k, b"VP8 " | b"VP8L" | b"ALPH") {
                        webp_chunk(&mut frame, &k, d);
                    }
                }
                webp_chunk(&mut body, &kind, &frame);
                has_image = true;
            }
            _ => {} // ICCP, EXIF, XMP and anything unknown
        }
    }
    if !has_image {
        return None;
    }
    let mut out = Vec::with_capacity(body.len() + 12);
    out.extend_from_slice(b"RIFF");
    out.extend_from_slice(&((body.len() + 4) as u32).to_le_bytes());
    out.extend_from_slice(b"WEBP");
    out.extend_from_slice(&body);
    Some(out)
}

fn webp_is_animated(bytes: &[u8]) -> bool {
    webp_chunks(bytes.get(12..).unwrap_or(&[]))
        .is_some_and(|c| c.iter().any(|(k, _)| k == b"ANIM" || k == b"ANMF"))
}

/// Copy a GIF keeping only frames, their timing and the looping extension. None: not well-formed.
fn strip_gif_metadata(bytes: &[u8]) -> Option<Vec<u8>> {
    fn sub_blocks(bytes: &[u8], mut i: usize) -> Option<usize> {
        loop {
            let len = *bytes.get(i)? as usize;
            i = i.checked_add(1 + len)?;
            if len == 0 {
                return (i <= bytes.len()).then_some(i);
            }
            if i > bytes.len() {
                return None;
            }
        }
    }
    let packed = *bytes.get(10)?;
    let mut i = 13usize;
    if packed & 0x80 != 0 {
        i = i.checked_add(3usize << ((packed & 7) + 1))?;
    }
    let mut out = bytes.get(..i)?.to_vec();
    loop {
        match bytes.get(i).copied() {
            // Cut off after a whole block: end it where it stops, as a viewer would.
            None => break,
            Some(0x3b) => break,
            Some(0x2c) => {
                let image_packed = *bytes.get(i + 9)?;
                let mut end = i + 10;
                if image_packed & 0x80 != 0 {
                    end = end.checked_add(3usize << ((image_packed & 7) + 1))?;
                }
                let end = sub_blocks(bytes, end.checked_add(1)?)?;
                out.extend_from_slice(bytes.get(i..end)?);
                i = end;
            }
            Some(0x21) => {
                let label = *bytes.get(i + 1)?;
                match label {
                    0xf9 if bytes.get(i + 2) == Some(&4) && bytes.get(i + 7) == Some(&0) => {
                        out.extend_from_slice(bytes.get(i..i + 8)?);
                        i += 8;
                    }
                    0xff if bytes.get(i + 2) == Some(&11)
                        && matches!(
                            bytes.get(i + 3..i + 14),
                            Some(b"NETSCAPE2.0" | b"ANIMEXTS1.0")
                        )
                        && bytes.get(i + 14) == Some(&3)
                        && bytes.get(i + 15) == Some(&1)
                        && bytes.get(i + 18) == Some(&0) =>
                    {
                        out.extend_from_slice(bytes.get(i..i + 19)?);
                        i += 19;
                    }
                    _ => i = sub_blocks(bytes, i + 2)?, // comments, XMP, plain text, anything else
                }
            }
            Some(_) => return None,
        }
    }
    out.push(0x3b);
    Some(out)
}

fn decoded(bytes: &[u8], format: image::ImageFormat) -> Result<image::DynamicImage> {
    use image::ImageDecoder as _;
    let bad = || {
        refuse("This image is damaged or in a form this device can't read, so it can't be sent.")
    };
    let mut decoder = image::ImageReader::with_format(std::io::Cursor::new(bytes), format)
        .into_decoder()
        .map_err(|_| bad())?;
    // `image` checks its byte cap (512 MiB) for PNG and WebP but not JPEG, whose header alone can claim 65535x65535
    // (12.9 GB): the size is checked here, before any pixels are reserved. That still takes a colour photo of up to about 170 megapixels.
    let limits = image::Limits::default();
    if decoder.total_bytes() > limits.max_alloc.unwrap_or(u64::MAX) {
        return Err(too_big_to_decode());
    }
    decoder.set_limits(limits).map_err(|_| too_big_to_decode())?;
    let orientation = decoder.orientation().map_err(|_| bad())?;
    let mut img = image::DynamicImage::from_decoder(decoder).map_err(|e| match e {
        image::ImageError::Limits(_) => too_big_to_decode(),
        _ => bad(),
    })?;
    img.apply_orientation(orientation);
    Ok(img)
}

fn too_big_to_decode() -> Error {
    refuse(
        "This image is too large for this device to prepare. Scale it down, then attach it again.",
    )
}

fn encoded(img: &image::DynamicImage, format: image::ImageFormat) -> Result<Vec<u8>> {
    let failed = || refuse("Couldn't prepare this image on this device. Attach it again.");
    let mut out = std::io::Cursor::new(Vec::new());
    if format == image::ImageFormat::Jpeg {
        let enc = image::codecs::jpeg::JpegEncoder::new_with_quality(&mut out, 92);
        img.to_rgb8()
            .write_with_encoder(enc)
            .map_err(|_| failed())?;
    } else {
        img.write_to(&mut out, format).map_err(|_| failed())?;
    }
    Ok(out.into_inner())
}

/// Does EXIF say to turn this picture?
fn turned(bytes: &[u8], format: image::ImageFormat) -> bool {
    use image::ImageDecoder as _;
    image::ImageReader::with_format(std::io::Cursor::new(bytes), format)
        .into_decoder()
        .and_then(|mut d| d.orientation())
        .is_ok_and(|o| o != image::metadata::Orientation::NoTransforms)
}

fn is_png(bytes: &[u8]) -> bool {
    bytes.starts_with(b"\x89PNG\r\n\x1a\n")
}

fn is_jpeg(bytes: &[u8]) -> bool {
    bytes.starts_with(&[0xff, 0xd8, 0xff])
}

fn is_gif(bytes: &[u8]) -> bool {
    bytes.starts_with(b"GIF87a") || bytes.starts_with(b"GIF89a")
}

fn is_webp(bytes: &[u8]) -> bool {
    bytes.len() >= 12 && bytes.starts_with(b"RIFF") && &bytes[8..12] == b"WEBP"
}

fn is_webm(bytes: &[u8]) -> bool {
    bytes.starts_with(&[0x1a, 0x45, 0xdf, 0xa3])
}

fn is_ogg(bytes: &[u8]) -> bool {
    bytes.starts_with(b"OggS")
}

/// The picture or recording without its hidden metadata (a picture upright, at its own size); or why it can't be sent.
/// The bytes decide what it is, never a name or a type. Opus in WebM or Ogg comes back as an MP4 ([`voice_note`]); MP3,
/// WAV and the other sound Buzz turns away ([`other_audio`]) are refused in words. Anything that isn't a PNG, JPEG, GIF, WebP, WebM, Ogg or an ISO media file
/// (MP4, MOV, M4A) passes through as it is.
pub fn clean(bytes: Vec<u8>) -> Result<Vec<u8>> {
    if is_webm(&bytes) || is_ogg(&bytes) {
        return voice_note(&bytes);
    }
    if let Some(kind) = other_audio(&bytes) {
        return Err(refuse(format!(
            "This audio is {kind}, which Buzz doesn't take. Convert it to M4A (AAC), then attach it again."
        )));
    }
    if iso::looks_like(&bytes) {
        if bytes.len() as u64 > MAX_VIDEO_BYTES {
            return Err(refuse(format!(
                "This video is {}; Buzz takes up to {}. Trim it, then attach it again.",
                megabytes(bytes.len() as u64),
                megabytes(MAX_VIDEO_BYTES)
            )));
        }
        // None: only bytes 4..8 looked like a box name, and nothing says it's media: an ordinary file.
        return Ok(iso::rewrite(&bytes)?.map_or(bytes, |r| r.bytes));
    }
    if is_png(&bytes) {
        let clean = strip_png_metadata(&bytes).ok_or_else(damaged)?;
        // A PNG opens with its IHDR; one that doesn't is malformed, whatever follows.
        if clean.get(8..16) != Some(b"\0\0\0\x0dIHDR".as_slice()) {
            return Err(damaged());
        }
        // EXIF is rare in a PNG, but where it turns the image that has to be baked in before it goes.
        if !png_is_animated(&clean) && turned(&bytes, image::ImageFormat::Png) {
            let upright = decoded(&bytes, image::ImageFormat::Png)?;
            return encoded(&upright, image::ImageFormat::Png);
        }
        return Ok(clean);
    }
    if is_jpeg(&bytes) {
        let upright = decoded(&bytes, image::ImageFormat::Jpeg)?;
        return encoded(&upright, image::ImageFormat::Jpeg);
    }
    if is_gif(&bytes) {
        return strip_gif_metadata(&bytes).ok_or_else(damaged);
    }
    if is_webp(&bytes) {
        let clean = strip_webp_metadata(&bytes).ok_or_else(damaged)?;
        if webp_is_animated(&clean) {
            // An animation opens with its canvas (VP8X: ten bytes, the animation flag set); one that doesn't is
            // malformed. (Here only: the Uni app's copy lets one without through.)
            let first = webp_chunks(&clean[12..]).and_then(|c| c.into_iter().next().map(|(k, d)| (k, d.to_vec())));
            match first {
                Some((k, d)) if &k == b"VP8X" && d.len() == 10 && d[0] & 0x02 != 0 => {}
                _ => return Err(damaged()),
            }
            return Ok(clean);
        }
        // Only a turned picture needs its pixels: the rest keep their compressed bytes, with no loss and no growth.
        if turned(&bytes, image::ImageFormat::WebP) {
            let upright = decoded(&bytes, image::ImageFormat::WebP)?;
            return encoded(&upright, image::ImageFormat::WebP);
        }
        return Ok(clean);
    }
    Ok(bytes)
}

/// A still PNG or JPEG (upright, without metadata: a remade picture keeps none) with its width and height times `side` (between 0 and 1), in its own format; None when
/// it can't be made smaller here: an animation, a GIF, a WebP (this device writes WebP only losslessly, which makes a
/// photo larger, not smaller), anything not a picture, or one already a pixel wide.
pub fn scaled(picture: &[u8], side: f64) -> Result<Option<Vec<u8>>> {
    let format = if is_png(picture) && !png_is_animated(picture) {
        image::ImageFormat::Png
    } else if is_jpeg(picture) {
        image::ImageFormat::Jpeg
    } else {
        return Ok(None);
    };
    let img = decoded(picture, format)?;
    let shrink = |n: u32| ((f64::from(n) * side).floor() as u32).clamp(1, n);
    let (w, h) = (shrink(img.width()), shrink(img.height()));
    if (w, h) == (img.width(), img.height()) {
        return Ok(None);
    }
    encoded(&img.thumbnail_exact(w, h), format).map(Some)
}
