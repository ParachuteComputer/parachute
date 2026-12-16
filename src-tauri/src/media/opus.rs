//! Opus in WebM or Ogg, a browser's or Android's voice note. Stock Buzz takes neither, so the recording is checked and
//! rebuilt here first, failing closed on any element it doesn't know (only what's listed here reaches the rebuilt file,
//! the audio blocks copied byte for byte), then its packets ([`packets`]) go to the AAC encoder (`aac.rs`). A file that
//! wouldn't rebuild is refused before anything is decoded.
//!
//! Ported from the Uni app (unforcedagi/uni-app, crates/uni-core/src/media/normalize/opus.rs, Apache-2.0).
use super::{damaged, refuse, Error, Result};

const EBML: u32 = 0x1a45_dfa3;
const SEGMENT: u32 = 0x1853_8067;
const INFO: u32 = 0x1549_a966;
const TRACKS: u32 = 0x1654_ae6b;
const CLUSTER: u32 = 0x1f43_b675;
const SEEK_HEAD: u32 = 0x114d_9b74;
const CUES: u32 = 0x1c53_bb6b;
const TAGS: u32 = 0x1254_c367;
const CHAPTERS: u32 = 0x1043_a770;
const ATTACHMENTS: u32 = 0x1941_a469;
const TIMECODE_SCALE: u32 = 0x2a_d7b1;
const DURATION: u32 = 0x4489;
const TIMECODE: u32 = 0xe7;
const SIMPLE_BLOCK: u32 = 0xa3;
const BLOCK_GROUP: u32 = 0xa0;
const BLOCK: u32 = 0xa1;
/// What a killed recorder can leave unreadable at the end of a file: part of one block or page. More than this that won't
/// read is damage, and what lies past it would be lost without a word.
const CUT_SLACK: usize = 4096;

struct Element<'a> {
    id: u32,
    body: &'a [u8],
    unknown: bool,
    /// Its size runs past what's there: a recording cut short.
    cut: bool,
}

/// One element at `at`, its body running to the end of `b` if its size is unknown or overruns (a recording cut short).
fn element<'a>(b: &'a [u8], at: usize) -> Option<(Element<'a>, usize)> {
    let first = *b.get(at)?;
    let id_len = first.leading_zeros() as usize + 1;
    if id_len > 4 {
        return None;
    }
    let id = b
        .get(at..at + id_len)?
        .iter()
        .fold(0u32, |v, x| (v << 8) | u32::from(*x));
    let size_at = at + id_len;
    let first_size = *b.get(size_at)?;
    let size_len = first_size.leading_zeros() as usize + 1;
    if size_len > 8 {
        return None;
    }
    let mut size = u64::from(first_size) & (0xffu64 >> size_len);
    for x in b.get(size_at + 1..size_at + size_len)? {
        size = (size << 8) | u64::from(*x);
    }
    let unknown = size == (1u64 << (7 * size_len)) - 1;
    let start = size_at + size_len;
    let declared = if unknown {
        b.len()
    } else {
        start.checked_add(usize::try_from(size).ok()?)?
    };
    let end = declared.min(b.len());
    Some((
        Element {
            id,
            body: b.get(start..end)?,
            unknown,
            cut: declared > b.len(),
        },
        end,
    ))
}

fn elements(b: &[u8]) -> Vec<Element<'_>> {
    let mut out = Vec::new();
    let mut at = 0;
    while let Some((e, end)) = element(b, at) {
        out.push(e);
        at = end;
    }
    out
}

/// Write an element with a known size.
fn put(out: &mut Vec<u8>, id: u32, body: &[u8]) {
    let bytes = id.to_be_bytes();
    let skip = bytes.iter().take_while(|b| **b == 0).count();
    out.extend_from_slice(&bytes[skip..]);
    let size = body.len() as u64;
    if size < 0x7f {
        out.push(0x80 | size as u8);
    } else {
        out.push(0x01);
        out.extend_from_slice(&size.to_be_bytes()[1..]);
    }
    out.extend_from_slice(body);
}

fn opus_head_ok(b: &[u8]) -> bool {
    b.len() == 19 && b.starts_with(b"OpusHead\x01") && (1..=2).contains(&b[9]) && b[18] == 0
}

fn not_opus_audio() -> Error {
    refuse("This recording isn't Opus audio, the only sound in WebM or Ogg this device can send to Buzz. Convert it to M4A (AAC), then attach it again.")
}

fn too_many_channels() -> Error {
    refuse("This Opus audio isn't plain mono or stereo, which is all Buzz takes. Convert it, then attach it again.")
}

/// A Matroska or WebM file as the relay's single Opus track, or why it can't be.
pub(super) fn normalize_webm(b: &[u8]) -> Result<Vec<u8>> {
    let (header, after_header) = element(b, 0).ok_or_else(damaged)?;
    if header.id != EBML {
        return Err(damaged());
    }
    let (segment, _) = element(b, after_header).ok_or_else(damaged)?;
    if segment.id != SEGMENT {
        return Err(damaged());
    }
    let (mut info, mut tracks) = (None, None);
    let mut clusters: Vec<Vec<u8>> = Vec::new();
    let mut at = 0;
    while let Some((e, end)) = element(segment.body, at) {
        match e.id {
            // Half a header can't tell what the file is. A cluster can be cut: its whole blocks still play.
            INFO | TRACKS if e.cut => return Err(damaged()),
            // Not a cluster, running off the end with more than a cut would leave, or claiming everything after it: a bad
            // size, with audio lost behind it.
            id if (e.cut || e.unknown) && id != CLUSTER && e.body.len() > CUT_SLACK => return Err(damaged()),
            INFO if info.is_none() => info = Some(clean_info(e.body)),
            TRACKS if tracks.is_none() => tracks = Some(clean_tracks(e.body)?),
            CLUSTER => {
                let (cluster, consumed) = clean_cluster(e.body, e.unknown)?;
                if !cluster.is_empty() {
                    clusters.push(cluster);
                }
                if e.unknown {
                    let start = segment.body.len() - e.body.len();
                    at = start + consumed;
                    continue;
                }
            }
            _ => {} // the index, tags, chapters, attachments, padding, anything else
        }
        at = end;
    }
    if segment.body.len().saturating_sub(at) > CUT_SLACK {
        return Err(damaged());
    }
    let (Some(info), Some(tracks)) = (info, tracks) else {
        return Err(damaged());
    };
    if clusters.is_empty() {
        return Err(damaged());
    }
    let mut body = Vec::with_capacity(b.len());
    put(&mut body, INFO, &info);
    put(&mut body, TRACKS, &tracks);
    for c in &clusters {
        put(&mut body, CLUSTER, c);
    }
    let mut ebml = Vec::new();
    for (id, value) in [(0x4286u32, 1u8), (0x42f7, 1), (0x42f2, 4), (0x42f3, 8)] {
        put(&mut ebml, id, &[value]);
    }
    put(&mut ebml, 0x4282, b"webm");
    put(&mut ebml, 0x4287, &[4]);
    put(&mut ebml, 0x4285, &[2]);
    let mut out = Vec::with_capacity(body.len() + 64);
    put(&mut out, EBML, &ebml);
    put(&mut out, SEGMENT, &body);
    Ok(out)
}

/// The clock and the length; a writing app's name is the only other thing the relay allows, and nobody needs it.
fn clean_info(b: &[u8]) -> Vec<u8> {
    let mut out = Vec::new();
    for e in elements(b) {
        let keep = match e.id {
            TIMECODE_SCALE => (1..=8).contains(&e.body.len()),
            DURATION => e.body.len() == 4 || e.body.len() == 8,
            _ => false,
        };
        if keep {
            put(&mut out, e.id, e.body);
        }
    }
    out
}

fn clean_tracks(b: &[u8]) -> Result<Vec<u8>> {
    let entries: Vec<_> = elements(b).into_iter().filter(|e| e.id == 0xae).collect();
    let is_video = |e: &Element<'_>| {
        elements(e.body)
            .iter()
            .any(|f| f.id == 0x83 && f.body == [1])
    };
    if entries.iter().any(is_video) {
        return Err(refuse("This video is WebM or MKV; Buzz only takes MP4 with H.264. Convert it, then attach it again."));
    }
    if entries.is_empty() {
        return Err(damaged());
    }
    if entries.len() != 1 {
        return Err(refuse("This recording has more than one audio track, and Buzz takes one. Convert it, then attach it again."));
    }
    let (mut codec, mut head) = (None, None);
    let mut body = Vec::new();
    put(&mut body, 0xd7, &[1]);
    put(&mut body, 0x83, &[2]);
    for f in elements(entries[0].body) {
        match f.id {
            0x86 => codec = Some(f.body),
            0x63a2 => head = Some(f.body),
            0x73c5 | 0x56aa | 0x56bb | 0x23e383 if (1..=8).contains(&f.body.len()) => {
                put(&mut body, f.id, f.body)
            }
            0xe1 => {
                let mut audio = Vec::new();
                for a in elements(f.body) {
                    if matches!(a.id, 0xb5 | 0x9f | 0x6264) && (1..=8).contains(&a.body.len()) {
                        put(&mut audio, a.id, a.body);
                    }
                }
                put(&mut body, 0xe1, &audio);
            }
            _ => {} // a title, a language, a writer's own elements
        }
    }
    if codec != Some(b"A_OPUS".as_slice()) {
        return Err(not_opus_audio());
    }
    let head = head.ok_or_else(damaged)?;
    if head.len() >= 19 && head.starts_with(b"OpusHead") && (head[9] > 2 || head[18] != 0) {
        return Err(too_many_channels());
    }
    if !opus_head_ok(head) {
        return Err(damaged());
    }
    put(&mut body, 0x86, b"A_OPUS");
    put(&mut body, 0x63a2, head);
    let mut out = Vec::new();
    put(&mut out, 0xae, &body);
    Ok(out)
}

/// Blocks must say track 1 and carry no lacing. Rewrites the track number when it's one byte, as Opus's always is.
fn clean_block(b: &[u8]) -> Result<Vec<u8>> {
    let first = *b.first().ok_or_else(damaged)?;
    if first & 0x80 == 0 || b.len() <= 4 || b[3] & 0x06 != 0 {
        return Err(damaged());
    }
    let mut out = b.to_vec();
    out[0] = 0x81;
    Ok(out)
}

/// A cluster's time and blocks. With an unknown size it ends at the next segment-level element; returns where.
fn clean_cluster(b: &[u8], unknown: bool) -> Result<(Vec<u8>, usize)> {
    let mut out = Vec::new();
    let mut has_block = false;
    let mut timecode = false;
    let mut at = 0;
    while at < b.len() {
        let Some((e, end)) = element(b, at) else {
            if b.len() - at > CUT_SLACK {
                return Err(damaged());
            }
            break;
        };
        if unknown
            && matches!(
                e.id,
                CLUSTER | CUES | TAGS | INFO | TRACKS | SEEK_HEAD | CHAPTERS | ATTACHMENTS
            )
        {
            break;
        }
        // A recorder killed partway: the blocks before the cut stand, and half a block would only fail in the decoder.
        if (e.cut || e.unknown) && matches!(e.id, SIMPLE_BLOCK | BLOCK_GROUP) {
            if e.body.len() > CUT_SLACK {
                return Err(damaged());
            }
            break;
        }
        match e.id {
            TIMECODE if !timecode && (1..=8).contains(&e.body.len()) => {
                timecode = true;
                put(&mut out, TIMECODE, e.body);
            }
            // No sound in it, which the relay refuses and nothing misses.
            SIMPLE_BLOCK if e.body.len() <= 4 => {}
            SIMPLE_BLOCK => {
                put(&mut out, SIMPLE_BLOCK, &clean_block(e.body)?);
                has_block = true;
            }
            BLOCK_GROUP => {
                let mut group = Vec::new();
                let mut holds_block = false;
                for f in elements(e.body) {
                    match f.id {
                        BLOCK if f.body.len() <= 4 => {}
                        BLOCK => {
                            put(&mut group, BLOCK, &clean_block(f.body)?);
                            holds_block = true;
                        }
                        0x9b | 0xfb | 0x75a2 if (1..=8).contains(&f.body.len()) => {
                            put(&mut group, f.id, f.body)
                        }
                        _ => {}
                    }
                }
                if holds_block {
                    put(&mut out, BLOCK_GROUP, &group);
                    has_block = true;
                }
            }
            _ => {} // position, previous size, a writer's own elements
        }
        at = end;
    }
    Ok((
        if has_block && timecode {
            out
        } else {
            Vec::new()
        },
        at,
    ))
}

fn number(b: &[u8]) -> u64 {
    b.iter().fold(0u64, |v, x| (v << 8) | u64::from(*x))
}

// ── Ogg ─────────────────────────────────────────────────────────────────
const OGG_CRC_TABLE: [u32; 256] = {
    let mut table = [0u32; 256];
    let mut i = 0;
    while i < 256 {
        let mut crc = (i as u32) << 24;
        let mut bit = 0;
        while bit < 8 {
            crc = (crc << 1)
                ^ if crc & 0x8000_0000 != 0 {
                    0x04c1_1db7
                } else {
                    0
                };
            bit += 1;
        }
        table[i] = crc;
        i += 1;
    }
    table
};

fn ogg_crc(b: &[u8]) -> u32 {
    b.iter().fold(0u32, |crc, byte| {
        (crc << 8) ^ OGG_CRC_TABLE[((crc >> 24) as u8 ^ *byte) as usize]
    })
}

fn ogg_page(
    out: &mut Vec<u8>,
    flags: u8,
    granule: [u8; 8],
    serial: [u8; 4],
    seq: u32,
    lacing: &[u8],
    body: &[u8],
) {
    let start = out.len();
    out.extend_from_slice(b"OggS\0");
    out.push(flags);
    out.extend_from_slice(&granule);
    out.extend_from_slice(&serial);
    out.extend_from_slice(&seq.to_le_bytes());
    out.extend_from_slice(&[0; 4]);
    out.push(lacing.len() as u8);
    out.extend_from_slice(lacing);
    out.extend_from_slice(body);
    let crc = ogg_crc(&out[start..]);
    out[start + 22..start + 26].copy_from_slice(&crc.to_le_bytes());
}

struct Page<'a> {
    granule: [u8; 8],
    serial: [u8; 4],
    lacing: &'a [u8],
    body: &'a [u8],
}

/// The file's whole pages, and where they stop.
fn pages(b: &[u8]) -> (Vec<Page<'_>>, usize) {
    let mut out = Vec::new();
    let mut at = 0;
    while let Some(head) = b.get(at..at + 27) {
        if &head[..4] != b"OggS" || head[4] != 0 {
            break;
        }
        let n = head[26] as usize;
        let Some(lacing) = b.get(at + 27..at + 27 + n) else {
            break;
        };
        let len: usize = lacing.iter().map(|v| *v as usize).sum();
        let Some(body) = b.get(at + 27 + n..at + 27 + n + len) else {
            break;
        };
        out.push(Page {
            granule: head[6..14].try_into().unwrap_or_default(),
            serial: head[14..18].try_into().unwrap_or_default(),
            lacing,
            body,
        });
        at += 27 + n + len;
    }
    (out, at)
}

/// Ogg Opus with the comment packet replaced by an empty one, pages renumbered and their checksums redone.
pub(super) fn normalize_ogg(b: &[u8]) -> Result<Vec<u8>> {
    let (pages, read_to) = pages(b);
    // Unreadable bytes past the last page: a page cut short, if that's all; otherwise damage. A whole page that didn't
    // read (another version, say) is damage too: the audio after it would be lost without a word.
    let tail = &b[read_to..];
    let cut_page = tail.starts_with(b"OggS")
        && match tail.get(26) {
            None => true,
            Some(n) => tail.get(27..27 + *n as usize).map_or(true, |lacing| {
                tail.len() < 27 + *n as usize + lacing.iter().map(|v| *v as usize).sum::<usize>()
            }),
        };
    let whole_bad_page = tail.starts_with(b"OggS") && !cut_page;
    if whole_bad_page || (tail.len() > CUT_SLACK && !cut_page) {
        return Err(damaged());
    }
    let first = pages.first().ok_or_else(damaged)?;
    if pages.iter().any(|p| p.serial != first.serial) {
        return Err(refuse("This recording holds more than one stream, and Buzz takes one. Convert it, then attach it again."));
    }
    if !first.body.starts_with(b"OpusHead") {
        return Err(not_opus_audio());
    }
    // Walk the packets until the comment packet ends; the audio starts on the next page.
    let mut packets: Vec<Vec<u8>> = vec![Vec::new()];
    let mut audio_from = None;
    'walk: for (i, p) in pages.iter().enumerate() {
        let mut at = 0;
        for (s, len) in p.lacing.iter().enumerate() {
            let size = *len as usize;
            let last = packets.last_mut().ok_or_else(damaged)?;
            // Enough to recognise each: a head is 19 bytes, and comments (which can hold cover art) are thrown away.
            let room = 64usize.saturating_sub(last.len());
            last.extend_from_slice(&p.body[at..at + size.min(room)]);
            at += size;
            if size < 255 {
                if packets.len() == 2 {
                    if s + 1 != p.lacing.len() {
                        return Err(damaged()); // audio sharing the comment's page: Opus forbids it
                    }
                    audio_from = Some(i + 1);
                    break 'walk;
                }
                packets.push(Vec::new());
            }
        }
    }
    let audio_from = audio_from.ok_or_else(damaged)?;
    let head = &packets[0];
    if head.len() >= 19 && (head[9] > 2 || head[18] != 0) {
        return Err(too_many_channels());
    }
    if !opus_head_ok(head) {
        return Err(damaged());
    }
    if !packets[1].starts_with(b"OpusTags") {
        return Err(damaged());
    }
    // Each audio page's lacing without empty packets (a 0 that doesn't close a run of 255s): the relay refuses them, and
    // they carry no sound. A page left with no packet end has no position, unless it is left with nothing at all: then it
    // goes if it sits inside a packet, where the relay can't take it; as the last page, its position (an end trim) moves
    // to the page before when that keeps the positions in order; otherwise it stays as it is.
    let pre_skip = u64::from(u16::from_le_bytes([head[10], head[11]]));
    let mut audio: Vec<(&Page<'_>, Vec<u8>, [u8; 8])> = Vec::new();
    let mut open = false;
    let last_page = pages.len() - 1;
    for (index, p) in pages.iter().enumerate().skip(audio_from) {
        let mut lacing = Vec::with_capacity(p.lacing.len());
        for v in p.lacing {
            if *v == 0 && !open {
                continue;
            }
            lacing.push(*v);
            open = *v == 255;
        }
        if lacing.is_empty() {
            if open {
                continue;
            }
            let at = |g: &[u8; 8]| u64::from_le_bytes(*g);
            let n = audio.len();
            if index == last_page && n > 0 && p.granule != [0xff; 8] && audio[n - 1].2 != [0xff; 8] {
                let earlier = audio[..n - 1].iter().map(|a| a.2).filter(|g| *g != [0xff; 8]).map(|g| at(&g)).max();
                let floor = earlier.unwrap_or(0).max(pre_skip);
                if (floor..=at(&audio[n - 1].2)).contains(&at(&p.granule)) {
                    audio[n - 1].2 = p.granule;
                    continue;
                }
            }
            audio.push((p, lacing, p.granule));
            continue;
        }
        let granule = if lacing.iter().any(|v| *v < 255) { p.granule } else { [0xff; 8] };
        audio.push((p, lacing, granule));
    }
    // Cut off with a packet left open: back to the last page that closes one, since end-of-stream can't close it.
    while audio.last().is_some_and(|(_, l, _)| l.last() == Some(&255)) {
        audio.pop();
    }
    if !audio.iter().any(|(_, l, _)| l.iter().any(|v| *v < 255)) {
        return Err(damaged());
    }
    let mut out = Vec::with_capacity(b.len());
    ogg_page(&mut out, 2, [0; 8], first.serial, 0, &[19], head);
    let mut tags = b"OpusTags".to_vec();
    tags.extend_from_slice(&7u32.to_le_bytes());
    tags.extend_from_slice(b"libopus");
    tags.extend_from_slice(&0u32.to_le_bytes());
    ogg_page(
        &mut out,
        0,
        [0; 8],
        first.serial,
        1,
        &[tags.len() as u8],
        &tags,
    );
    // The continuation bit is worked out from the pages as written, not trusted.
    let mut open = false;
    for (i, (p, lacing, granule)) in audio.iter().enumerate() {
        let is_last = i + 1 == audio.len();
        let flags = u8::from(open) | if is_last { 4 } else { 0 };
        ogg_page(&mut out, flags, *granule, p.serial, i as u32 + 2, lacing, p.body);
        open = lacing.last() == Some(&255);
    }
    Ok(out)
}

// ── The sound itself, for a converter (aac.rs) ──────────────────────────
/// The Opus packets of a recording [`normalize_ogg`] or [`normalize_webm`] has already passed, in the order they play,
/// with what a player needs to play them as the recording meant: how many to drop at the start (the encoder's lead-in)
/// and at the end (the last packet's padding).
pub(super) struct OpusStream<'a> {
    /// 1 or 2.
    pub channels: u8,
    /// Samples (per channel, at 48 kHz) to drop from the start of the decoded sound.
    pub pre_skip: u64,
    /// Samples to drop from the end, past what the recording says it lasts.
    pub end_trim: u64,
    /// The head's output gain, in 1/256 dB, as the decoder takes it.
    pub gain: i16,
    /// Each packet whole. A packet split across Ogg pages is joined; the rest borrow the file's bytes.
    pub packets: Vec<std::borrow::Cow<'a, [u8]>>,
}

impl OpusStream<'_> {
    /// How many samples (per channel, at 48 kHz) the sound plays for, from the packets' own headers: decoded, less the
    /// lead-in and the end trim. Errs on a packet that doesn't read as Opus.
    pub(super) fn samples(&self) -> Result<u64> {
        let mut total = 0u64;
        for p in &self.packets {
            total += samples_in(p)?;
        }
        Ok(total.saturating_sub(self.pre_skip).saturating_sub(self.end_trim))
    }
}

/// Samples (per channel, at 48 kHz) one packet decodes to.
pub(super) fn samples_in(packet: &[u8]) -> Result<u64> {
    match ::opus::packet::get_nb_samples(packet, 48_000) {
        Ok(n) if n > 0 => Ok(n as u64),
        _ => Err(damaged()),
    }
}

fn head_fields(head: &[u8]) -> Result<(u8, u64, i16)> {
    if !opus_head_ok(head) {
        return Err(damaged());
    }
    Ok((head[9], u64::from(u16::from_le_bytes([head[10], head[11]])), i16::from_le_bytes([head[16], head[17]])))
}

/// The packets of a cleaned recording, Ogg or WebM by its first bytes.
pub(super) fn packets(clean: &[u8]) -> Result<OpusStream<'_>> {
    if clean.starts_with(b"OggS") {
        ogg_packets(clean)
    } else {
        webm_packets(clean)
    }
}

/// Ogg: the head on the first page, the tags on the second, then the sound; the last page's position says where the
/// sound ends, so whatever the last packet decodes past it is padding.
fn ogg_packets(clean: &[u8]) -> Result<OpusStream<'_>> {
    use std::borrow::Cow;
    let (pages, _) = pages(clean);
    let (channels, pre_skip, gain) = head_fields(pages.first().ok_or_else(damaged)?.body)?;
    let mut packets: Vec<Cow<'_, [u8]>> = Vec::new();
    let mut open: Option<Vec<u8>> = None;
    // Samples decoded so far; where the sound starts as positions count (zero, unless the recording was picked up
    // partway), and the last position given.
    let (mut decoded, mut start, mut end) = (0u64, None::<u64>, None::<u64>);
    for p in pages.iter().skip(2) {
        let (mut at, mut from, mut ended) = (0, 0, false);
        for len in p.lacing {
            at += *len as usize;
            if *len == 255 {
                continue;
            }
            let piece = &p.body[from..at];
            let packet = match open.take() {
                Some(mut joined) => {
                    joined.extend_from_slice(piece);
                    Cow::Owned(joined)
                }
                None => Cow::Borrowed(piece),
            };
            decoded += samples_in(&packet)?;
            packets.push(packet);
            from = at;
            ended = true;
        }
        if from < at {
            open.get_or_insert_with(Vec::new).extend_from_slice(&p.body[from..at]);
        }
        let granule = u64::from_le_bytes(p.granule);
        // Only a page that ends a packet places the sound. An empty last page's end trim was moved to the page before
        // by [`normalize_ogg`] wherever it trims within that page; one it left would trim more than the page holds,
        // which RFC 7845 calls invalid, so it is not followed.
        if granule != u64::MAX && ended {
            start.get_or_insert(granule.saturating_sub(decoded));
            end = Some(granule);
        }
    }
    if packets.is_empty() {
        return Err(damaged());
    }
    let length = match (start, end) {
        (Some(start), Some(end)) => end.saturating_sub(start),
        _ => decoded,
    };
    Ok(OpusStream { channels, pre_skip, end_trim: decoded.saturating_sub(length), gain, packets })
}

/// WebM: the head in the track's private data, the lead-in as its codec delay (in nanoseconds), and the last block's
/// discard padding as the end trim.
fn webm_packets(clean: &[u8]) -> Result<OpusStream<'_>> {
    use std::borrow::Cow;
    let (_, after_header) = element(clean, 0).ok_or_else(damaged)?;
    let (segment, _) = element(clean, after_header).ok_or_else(damaged)?;
    let ns_to_samples = |ns: u64| ((u128::from(ns) * 48_000 + 500_000_000) / 1_000_000_000) as u64;
    let mut head = None;
    let mut codec_delay = None;
    let mut packets: Vec<Cow<'_, [u8]>> = Vec::new();
    let mut last_padding = 0u64;
    for e in elements(segment.body) {
        match e.id {
            TRACKS => {
                for entry in elements(e.body).into_iter().filter(|t| t.id == 0xae) {
                    for f in elements(entry.body) {
                        match f.id {
                            0x63a2 => head = Some(f.body),
                            0x56aa => codec_delay = Some(number(f.body)),
                            _ => {}
                        }
                    }
                }
            }
            CLUSTER => {
                for f in elements(e.body) {
                    match f.id {
                        SIMPLE_BLOCK => {
                            packets.push(Cow::Borrowed(f.body.get(4..).ok_or_else(damaged)?));
                            last_padding = 0;
                        }
                        BLOCK_GROUP => {
                            let mut padding = 0u64;
                            let mut block = None;
                            for g in elements(f.body) {
                                match g.id {
                                    BLOCK => block = Some(g.body.get(4..).ok_or_else(damaged)?),
                                    // Signed; a negative padding means nothing to trim.
                                    0x75a2 => {
                                        let bits = (g.body.len() * 8) as u32;
                                        let raw = number(g.body);
                                        let signed = if bits < 64 && raw >> (bits - 1) & 1 == 1 {
                                            raw as i64 - (1i64 << bits)
                                        } else {
                                            raw as i64
                                        };
                                        padding = ns_to_samples(signed.max(0) as u64);
                                    }
                                    _ => {}
                                }
                            }
                            if let Some(b) = block {
                                packets.push(Cow::Borrowed(b));
                                last_padding = padding;
                            }
                        }
                        _ => {}
                    }
                }
            }
            _ => {}
        }
    }
    let (channels, head_skip, gain) = head_fields(head.ok_or_else(damaged)?)?;
    if packets.is_empty() {
        return Err(damaged());
    }
    // The codec delay is what a Matroska player trusts for the lead-in; a file without one leaves it to the head.
    let pre_skip = codec_delay.map_or(head_skip, ns_to_samples);
    Ok(OpusStream { channels, pre_skip, end_trim: last_padding, gain, packets })
}
