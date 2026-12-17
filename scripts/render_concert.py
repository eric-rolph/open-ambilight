"""Render a 3D Studio timeline to MP4 with local Chrome WebGL 2 and FFmpeg.

Requires Python Playwright, Chrome with WebGL 2, FFmpeg, ffprobe and npm ci.
python scripts/render_concert.py --template nightfall-showcase --audio "Nightfall full recording.wav" --output Showcase.mp4
python scripts/render_concert.py --template nightfall-redrocks --audio "Nightfall full recording.wav" --output RedRocks.mp4
python scripts/render_concert.py --template nightfall-extended --audio "Nightfall full recording.wav" --output Extended.mp4
python scripts/render_concert.py --output Nightfall.mp4 --wav Nightfall.wav --cameras scripts/nightfall.cameras.json --exposure 1
python scripts/render_concert.py --show show.json --audio song.wav --output concert.mp4
Optional --cameras shots.json uses [{ "time": 0, "yaw": 0, "elevation": 7,
"zoom": 1, "endZoom": 1.06 }]. Shots cut on absolute seconds and ease toward
optional endYaw, endElevation and endZoom over the duration of the shot.
Use --start and --length for a test clip. Playback stops at the end of the
recording or show, whichever comes first. The default uses the original two-minute
Nightfall mix. The three full-length templates require the matching 182.720 s
recording. Only nightfall-extended includes camera cuts by default. For a
seat-to-stage cut, see scripts/nightfall-seats.cameras.json.
Only the GPU stage view is supported. Single-strip Canvas 2D previews and live
input do not render. No physical fixture outputs are opened.
"""
import argparse
import json
import math
import shutil
import subprocess
import tempfile
from pathlib import Path

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
BUNDLE = """
import { build } from 'vite';
const result = await build({configFile:false, publicDir:false, logLevel:'warn',
  build:{write:false, target:'es2023', lib:{entry:'scripts/renderConcert.ts', formats:['iife'], name:'Render'}}});
const { output } = Array.isArray(result) ? result[0] : result;
const entry = output.find(chunk => chunk.isEntry);
if (!entry || entry.imports.length || entry.dynamicImports.length) throw Error('Incomplete render bundle.');
process.stdout.write(entry.code);
"""


def capture(args, video, pcm):
    code = subprocess.check_output(['node', '--input-type=module', '-e', BUNDLE], cwd=ROOT)
    options = dict(template=args.template, recording=bool(args.audio), start=args.start,
                   length=args.length, fps=args.fps, width=args.width, height=args.height,
                   bitrate=args.bitrate * 1000000, exposure=args.exposure)
    for key in ['show', 'cameras']:
        path = getattr(args, key)
        if path:
            options[key] = json.loads(path.read_text(encoding='utf-8-sig'))

    with sync_playwright() as pw, video.open('wb') as stream:
        browser = pw.chromium.launch(channel='chrome', headless=True, args=[
            '--mute-audio', '--enable-gpu', '--disable-software-rasterizer',
            '--disable-background-timer-throttling', '--disable-renderer-backgrounding',
        ])
        page = browser.new_page(device_scale_factor=1)
        page.on('console', lambda msg: print(msg.text, flush=True))
        page.on('pageerror', lambda e: print(e, flush=True))

        # All browser requests terminate here. No listener, served files or network output.
        origin = 'http://127.0.0.1'

        def intercept(route):
            request = route.request
            if request.url == origin + '/':
                return route.fulfill(content_type='text/html; charset=utf-8', body='<script src="/render"></script>')
            if request.url == origin + '/render':
                return route.fulfill(content_type='text/javascript; charset=utf-8', body=code)
            if request.url == origin + '/recording' and args.audio:
                return route.fulfill(path=args.audio)
            if request.method == 'POST' and request.url == origin + '/video':
                stream.write(request.post_data_buffer)
            elif request.method == 'POST' and request.url == origin + '/pcm':
                pcm.write_bytes(request.post_data_buffer)
            else:
                return route.abort()
            route.fulfill(status=204)

        page.route('**/*', intercept)
        page.goto(origin)
        report = page.evaluate('options => window.renderConcert(options)', options)
        browser.close()
        return report


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    source = parser.add_mutually_exclusive_group()
    source.add_argument('--show', type=Path)
    source.add_argument('--template', default='nightfall')
    parser.add_argument('--audio', type=Path)
    parser.add_argument('--output', type=Path, required=True)
    parser.add_argument('--cameras', type=Path)
    parser.add_argument('--exposure', type=float, default=0, help='Light exposure offset in stops (-2..2)')
    parser.add_argument('--wav', type=Path, help='Also export the complete Nightfall stereo mix, 32-bit float')
    parser.add_argument('--fps', type=int, choices=[24, 25, 30, 50, 60], default=60)
    parser.add_argument('--width', type=int, default=1920)
    parser.add_argument('--height', type=int, default=1080)
    parser.add_argument('--bitrate', type=int, default=36, help='H.264 Mbps')
    parser.add_argument('--start', type=float, default=0)
    parser.add_argument('--length', type=float)
    args = parser.parse_args()
    if args.template in ('nightfall-extended', 'nightfall-showcase', 'nightfall-redrocks'):
        if not args.audio:
            parser.error('Supply the full 182.720 s Nightfall recording with --audio.')
        if not args.cameras and args.template == 'nightfall-extended':
            args.cameras = ROOT / 'scripts/nightfall-extended.cameras.json'
    for tool in ['node', 'ffmpeg', 'ffprobe']:
        if not shutil.which(tool):
            parser.error(f'{tool} must be on the PATH.')
    for path in [args.show, args.audio, args.cameras]:
        if path and not path.is_file():
            parser.error(f'Missing file: {path}')
    if not args.output.resolve().parent.is_dir() or (args.wav and not args.wav.resolve().parent.is_dir()):
        parser.error('Choose an existing output directory.')
    if args.output.exists():
        parser.error('Choose a new output path.')
    if args.output.suffix.lower() != '.mp4':
        parser.error('Use an .mp4 output path.')
    if args.wav and (args.audio or args.wav.suffix.lower() != '.wav' or args.wav.exists()):
        parser.error('Choose an unused .wav path for the built-in Nightfall mix only.')
    if not -2 <= args.exposure <= 2 or not 1 <= args.bitrate <= 60:
        parser.error('Require -2..2 exposure and 1..60 Mbps.')
    if (not 2 <= args.width <= 4096 or not 2 <= args.height <= 4096 or
            args.width % 2 or args.height % 2 or args.width * args.height > 2400000):
        parser.error('Use even dimensions up to 2.4 megapixels, e.g. 1920x1080.')
    if (not math.isfinite(args.start) or args.start < 0 or
            (args.length is not None and (not math.isfinite(args.length) or args.length <= 0))):
        parser.error('Require non-negative start and positive length.')
    with tempfile.TemporaryDirectory(dir=args.output.parent) as folder:
        video, pcm, movie = (Path(folder) / name for name in ['video.h264', 'audio.raw', 'concert.mp4'])
        report = capture(args, video, pcm)
        raw = [] if args.audio else ['-f', 'f32le', '-ar', str(report['rate']), '-ac', '2']
        # Specify both packet duration and timestamps. Without -framerate the
        # raw H.264 demuxer may give the last packet a default 40 ms duration.
        subprocess.run([
            'ffmpeg', '-loglevel', 'error', '-framerate', str(args.fps), '-r', str(args.fps), '-i', video,
            *raw, '-ss', str(args.start), '-i', args.audio or pcm,
            '-map', '0:v:0', '-map', '1:a:0', '-c:v', 'copy', '-c:a', 'aac', '-b:a', '320k',
            '-ar', '48000', '-movflags', '+faststart', '-t', str(report['duration']), movie,
        ], check=True)
        probe = subprocess.check_output([
            'ffprobe', '-v', 'error', '-show_entries', 'stream=start_time,duration,nb_frames,avg_frame_rate',
            '-of', 'json', movie,
        ])
        picture, audio = json.loads(probe)['streams']
        if (int(picture['nb_frames']) != report['count'] or picture['avg_frame_rate'] != f'{args.fps}/1'
                or float(picture['start_time']) != 0 or float(audio['start_time']) != 0
                or abs(float(audio['duration']) - report['duration']) > 0.002
                or abs(float(picture['duration']) - report['duration']) > 1 / args.fps + 1e-6):
            raise ValueError(f'Unexpected timing after muxing: {probe!r}')
        if args.wav:
            subprocess.run(['ffmpeg', '-loglevel', 'error', '-n', *raw, '-i', pcm,
                            '-c:a', 'pcm_f32le', args.wav], check=True)
        movie.rename(args.output)
        print(f"Saved {report['count']} frames to {args.output}")


if __name__ == '__main__':
    main()
