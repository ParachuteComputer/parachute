Voice notes, a tone and a video for `tests/media_relay.rs`.

- `voice_chrome_mediarecorder.webm`, `voice_webkit_mediarecorder.webm`, `voice_webkit_tagged.webm`, `voice_tagged.webm`,
  `voice_tagged.ogg`, `voice_encoder.ogg`: the relay's own test recordings (unforcedagi/buzz `uni/upload-cap` 57f5d5c9,
  crates/buzz-media/src/testdata, Apache-2.0). Chrome's and WebKit's are real `MediaRecorder` output; the tagged ones carry
  a place name or coordinates in their tags. Stock Buzz takes none of them as they are: each is converted to AAC beside a
  still frame and held to stock Buzz's video check (block/buzz b396029f). The test pins how many samples each plays for,
  as ffmpeg counts them: `ffmpeg -i F -f s16le - | wc -c`.
- `tone.ogg`: three seconds of a 440 Hz tone in Ogg Opus, mono, for the fidelity check (the converted AAC, decoded by
  symphonia, against the Opus decoded by libopus). Made with `ffmpeg -f lavfi -i "sine=frequency=440:sample_rate=48000:duration=3"
  -af volume=0.5 -c:a libopus -b:a 64k -ac 1 -map_metadata -1 -fflags +bitexact -flags:a +bitexact tone.ogg`.
- `voice_webkit_fragmented.m4a`: AAC in a fragmented MP4 (`moov` with `mvex`, then `moof`/`mdat` pairs), the shape a Mac's
  or iPhone's `MediaRecorder` writes for `audio/mp4`, with a title, an encoder and a location in `udta/meta`. Made with
  `ffmpeg -f lavfi -i "sine=f=440:d=1.5:r=24000" -ac 1 -c:a aac -b:a 24k -metadata title="Voice note"
  -metadata location="+40.0150-105.2705/" -movflags +frag_keyframe+empty_moov+default_base_moof -frag_duration 500000 -f mp4`.
- `voice_memo.m4a`: AAC in a plain M4A (brand `M4A `) with a title, a date and a location, as a voice-memo app saves one.
  Made with `ffmpeg -f lavfi -i "sine=f=330:d=1.5:r=24000" -ac 1 -c:a aac -b:a 24k -metadata title="New Recording"
  -metadata location="+40.0150-105.2705/" -metadata date="2026-12-08" -f ipod`.

All coordinates are made up (central Boulder).
- `portrait_4k.mp4`: one second of H.264 at 2160x3840 (a phone held upright), with a location. Made with
  `ffmpeg -f lavfi -i "color=c=blue:s=2160x3840:d=0.2:r=5" -c:v libx264 -preset ultrafast -pix_fmt yuv420p
  -metadata location="+40.0150-105.2705/" -f mp4`.
