"""Say each line of narration.json with the local TTS (127.0.0.1:8890, voice Hadley) into <work>/audio/<id>.mp3.
usage: python3 speak.py <work>"""
import json, os, sys, urllib.request

work = sys.argv[1]
os.makedirs(f'{work}/audio', exist_ok=True)
for sid, text in json.load(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), 'narration.json'))):
    req = urllib.request.Request('http://127.0.0.1:8890/v1/audio/speech', data=json.dumps({'input': text, 'voice': 'Hadley'}).encode(),
                                 headers={'Content-Type': 'application/json'})
    with urllib.request.urlopen(req, timeout=300) as r, open(f'{work}/audio/{sid}.mp3', 'wb') as f:
        f.write(r.read())
    print(sid)
