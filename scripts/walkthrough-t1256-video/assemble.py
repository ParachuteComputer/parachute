"""Assemble the T-1256 walkthrough: <work>/slides/<id>.png (slides.mjs) + <work>/audio/<id>.mp3 (narration.json, one line
per slide, from the local TTS) into one 1920x1080 30fps film. usage: python3 assemble.py <work> <out.mp4>"""
import json, os, subprocess, sys

work, out = sys.argv[1], sys.argv[2]
FADE, LEAD, TAIL, END = 0.4, 0.3, 0.35, 1.4
items = json.load(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), 'narration.json')))

def dur(p):
    return float(subprocess.run(['ffprobe', '-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', p], capture_output=True, text=True, check=True).stdout)

segs = []
for i, (sid, _) in enumerate(items):
    a = dur(f'{work}/audio/{sid}.mp3')
    d = LEAD + a + TAIL + FADE + (END if i == len(items) - 1 else 0)
    segs.append((sid, a, d))

args = ['ffmpeg', '-y', '-v', 'error']
for sid, a, d in segs:
    args += ['-loop', '1', '-framerate', '30', '-t', f'{d:.3f}', '-i', f'{work}/slides/{sid}.png']
for sid, a, d in segs:
    args += ['-i', f'{work}/audio/{sid}.mp3']
n = len(segs)
f = []
for i, (sid, a, d) in enumerate(segs):
    f.append(f'[{i}:v]scale=1920:1080,format=yuv420p,setsar=1,fps=30[v{i}]')
# crossfade chain
prev, off = 'v0', 0.0
for i in range(1, n):
    off += segs[i - 1][2] - FADE
    f.append(f'[{prev}][v{i}]xfade=transition=fade:duration={FADE}:offset={off:.3f}[x{i}]')
    prev = f'x{i}'
f.append(f'[{prev}]fade=t=in:st=0:d=0.4,fade=t=out:st={off + segs[-1][2] - 0.6:.3f}:d=0.6[vout]')
# each voice line starts LEAD after the dissolve into its slide begins (the last 0.1s of the 0.4s fade), and fills its
# slide's share of the timeline
for i, (sid, a, d) in enumerate(segs):
    share = d - FADE if i < n - 1 else d
    f.append(f'[{n + i}:a]aresample=48000,aformat=channel_layouts=mono,adelay={int(LEAD * 1000)}:all=1,apad,atrim=0:{share:.3f}[a{i}]')
f.append(''.join(f'[a{i}]' for i in range(n)) + f'concat=n={n}:v=0:a=1,highpass=f=70,loudnorm=I=-16:TP=-1.5:LRA=11,aresample=48000,aformat=channel_layouts=stereo[aout]')
args += ['-filter_complex', ';'.join(f), '-map', '[vout]', '-map', '[aout]', '-r', '30',
         '-map_metadata', '-1', '-map_chapters', '-1', '-fflags', '+bitexact', '-flags:v', '+bitexact', '-flags:a', '+bitexact',
         '-metadata:s:v', 'handler_name=', '-metadata:s:a', 'handler_name=', '-c:v', 'libx264', '-x264-params', 'no-info=1',
         '-preset', 'veryfast', '-crf', '22', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '128k', '-movflags', '+faststart', out]
subprocess.run(args, check=True)
t = 0.0
for i, (sid, a, d) in enumerate(segs):
    print(f'{sid:14s} slide at {t:6.2f}s  voice {a:5.2f}s')
    t += d - FADE
print('expected length', round(sum(d for _, _, d in segs) - FADE * (n - 1), 2))
