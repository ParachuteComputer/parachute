//! Opus to AAC, for Buzz. Stock Buzz takes neither WebM nor Ogg, nor Opus inside an MP4, so a voice note recorded as
//! Opus goes to it as AAC-LC beside a still frame ([`super::iso::wrap_aac`]). libopus decodes each packet at 48 kHz and
//! the encoder takes the sound a frame (1024 samples) at a time, so only a frame and a packet of sound are ever held,
//! however long the recording: never the whole of it.
//!
//! 64 kbit/s a channel, mono kept mono and stereo kept stereo: past what a voice needs, so the second lossy step is not
//! heard. The recording's own lead-in and end padding are dropped, so the AAC plays exactly as long as the Opus did.

use super::opus::OpusStream;
use super::{refuse, Error, Result};
use oxideav_aac::encoder::{EncoderConfig, StreamEncoder};

/// The rate Opus always decodes to, and the AAC's.
pub(super) const RATE: u32 = 48_000;
/// Samples (per channel) in one AAC frame.
pub(super) const FRAME: usize = 1024;
/// The longest an Opus packet can decode to: 120 ms at 48 kHz.
const MAX_PACKET: usize = 5_760;
/// AAC's bit rate per channel.
const BITS_PER_CHANNEL: u32 = 64_000;

/// AAC frames ready to wrap, and what the container needs to say about them.
pub(super) struct Aac {
    /// The `AudioSpecificConfig` the frames need to be decoded.
    pub asc: Vec<u8>,
    /// Every frame's length, in order.
    pub sizes: Vec<u32>,
    /// The frames, one after another.
    pub data: Vec<u8>,
    pub channels: u8,
    /// Samples (per channel) the encoder put before the sound: one frame, which the edit list skips.
    pub priming: u64,
    /// Samples (per channel) the sound plays for, so the edit list stops where the recording did.
    pub samples: u64,
}

fn unreadable() -> Error {
    refuse("The sound in this recording can't be read, so it can't be sent. Record it again, or convert it to M4A.")
}

fn failed() -> Error {
    refuse("Couldn't prepare this recording on this device. Attach it again.")
}

/// The sound of `stream`, `samples` long, as AAC-LC.
pub(super) fn encode(stream: &OpusStream<'_>, samples: u64) -> Result<Aac> {
    encode_measured(stream, samples).map(|(aac, _)| aac)
}

/// [`encode`], and the most sound (in samples, all channels) it held at once.
fn encode_measured(stream: &OpusStream<'_>, samples: u64) -> Result<(Aac, usize)> {
    let ch = usize::from(stream.channels);
    let layout = match stream.channels {
        1 => ::opus::Channels::Mono,
        2 => ::opus::Channels::Stereo,
        _ => return Err(unreadable()),
    };
    let mut decoder = ::opus::Decoder::new(RATE, layout).map_err(|_| failed())?;
    if stream.gain != 0 {
        decoder.set_gain(i32::from(stream.gain)).map_err(|_| unreadable())?;
    }
    let config = EncoderConfig::new(RATE, stream.channels, BITS_PER_CHANNEL * u32::from(stream.channels));
    let mut encoder = StreamEncoder::new(config).map_err(|_| failed())?;
    let asc = encoder.audio_specific_config().map_err(|_| failed())?;
    let hop = FRAME * ch;
    let frames = samples.div_ceil(FRAME as u64) + 1;
    let mut out = Aac {
        asc,
        sizes: Vec::with_capacity(usize::try_from(frames).unwrap_or(0)),
        data: Vec::new(),
        channels: stream.channels,
        priming: encoder.priming_samples() as u64,
        samples,
    };
    let push = |au: Vec<u8>, out: &mut Aac| -> Result<()> {
        out.sizes.push(u32::try_from(au.len()).map_err(|_| failed())?);
        out.data.extend_from_slice(&au);
        Ok(())
    };

    let mut decoded = vec![0f32; MAX_PACKET * ch];
    let mut pending: Vec<f64> = Vec::with_capacity(hop + MAX_PACKET * ch);
    let mut peak = 0usize;
    let mut skip = stream.pre_skip;
    let mut left = samples;
    for packet in &stream.packets {
        if left == 0 {
            break;
        }
        let n = decoder.decode_float(packet, &mut decoded, false).map_err(|_| unreadable())?;
        let mut from = 0usize;
        if skip > 0 {
            let dropped = skip.min(n as u64);
            skip -= dropped;
            from = dropped as usize;
        }
        let take = ((n - from) as u64).min(left) as usize;
        left -= take as u64;
        pending.extend(decoded[from * ch..(from + take) * ch].iter().map(|s| f64::from(*s)));
        peak = peak.max(pending.len());
        let whole = pending.len() / hop * hop;
        for frame in pending[..whole].chunks_exact(hop) {
            push(encoder.encode_access_unit_f64(frame).map_err(|_| failed())?, &mut out)?;
        }
        pending.drain(..whole);
    }
    if left > 0 {
        // The packets ran out before the length they promised: a file that doesn't add up.
        return Err(unreadable());
    }
    if !pending.is_empty() {
        push(encoder.encode_access_unit_f64(&pending).map_err(|_| failed())?, &mut out)?;
    }
    push(encoder.finish_access_unit().map_err(|_| failed())?, &mut out)?;
    debug_assert_eq!(out.sizes.len() as u64, frames);
    Ok((out, peak))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::borrow::Cow;

    /// `seconds` of a 440 Hz tone as 20 ms Opus packets, made by libopus.
    fn tone_packets(seconds: u64, channels: u8) -> Vec<Vec<u8>> {
        let layout = if channels == 1 { ::opus::Channels::Mono } else { ::opus::Channels::Stereo };
        let mut enc = ::opus::Encoder::new(RATE, layout, ::opus::Application::Audio).unwrap();
        let per = 960usize;
        let ch = usize::from(channels);
        (0..seconds * 50)
            .map(|i| {
                let pcm: Vec<f32> = (0..per * ch)
                    .map(|k| {
                        let t = (i as usize * per + k / ch) as f32 / RATE as f32;
                        0.3 * (2.0 * std::f32::consts::PI * 440.0 * t).sin()
                    })
                    .collect();
                enc.encode_vec_float(&pcm, 4000).unwrap()
            })
            .collect()
    }

    fn stream(packets: &[Vec<u8>], channels: u8) -> OpusStream<'_> {
        OpusStream {
            channels,
            pre_skip: 312,
            end_trim: 100,
            gain: 0,
            packets: packets.iter().map(|p| Cow::Borrowed(p.as_slice())).collect(),
        }
    }

    #[test]
    fn a_long_recording_is_encoded_a_frame_at_a_time() {
        // Ten minutes of stereo: held whole, that would be 57.6 million samples. Never more than a frame and the
        // longest packet are held at once.
        let one = tone_packets(1, 2);
        let packets: Vec<Vec<u8>> = one.iter().cycle().take(one.len() * 600).cloned().collect();
        let s = stream(&packets, 2);
        let samples = s.samples().unwrap();
        assert_eq!(samples, 600 * 48_000 - 312 - 100);
        let (aac, peak) = encode_measured(&s, samples).unwrap();
        assert!(peak <= (FRAME + MAX_PACKET) * 2, "held {peak} samples at once");
        assert_eq!(aac.sizes.len() as u64, samples.div_ceil(FRAME as u64) + 1, "one frame per 1024 samples, and the flush");
        assert_eq!(aac.data.len() as u64, aac.sizes.iter().map(|s| u64::from(*s)).sum::<u64>());
        assert_eq!((aac.priming, aac.samples, aac.channels), (1024, samples, 2));
        // 64 kbit/s a channel, give or take the rate loop
        let kbps = aac.data.len() as f64 * 8.0 / 600.0 / 1000.0;
        assert!(kbps < 2.0 * 64.0 * 1.1, "{kbps} kbit/s");
    }

    #[test]
    fn mono_stays_mono_and_a_short_count_of_packets_is_refused() {
        let packets = tone_packets(2, 1);
        let s = stream(&packets, 1);
        let aac = encode(&s, s.samples().unwrap()).unwrap();
        assert_eq!(aac.channels, 1);
        assert_eq!(aac.asc, vec![0x11, 0x88], "AAC-LC, 48 kHz, one channel");
        // more sound promised than the packets hold
        assert!(encode(&s, s.samples().unwrap() + 48_000).is_err());
    }
}
