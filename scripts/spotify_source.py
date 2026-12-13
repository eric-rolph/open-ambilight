"""Local spectrum feed. No audio file, mixer changes, microphone or speaker fallback."""
import json
from pathlib import Path
import subprocess
import threading
import time

METER = Path(__file__).with_name("spotify_meter.exe")


def spotify_pid():
    import psutil

    # Query parents and timestamps only for Spotify. Asking every process for
    # these details can take longer than the first audio handshake.
    matches = {}
    for p in psutil.process_iter(["name"]):
        if (p.info["name"] or "").lower() == "spotify.exe":
            try:
                matches[p.pid] = (p.ppid(), p.create_time())
            except psutil.Error:
                continue
    roots = [pid for pid, (parent, _) in matches.items() if parent not in matches]
    if not roots:
        raise RuntimeError("Start Spotify Desktop on this PC and press Play in Studio.")
    return min(roots, key=lambda pid: matches[pid][1])


def start_meter():
    if not METER.is_file():
        raise RuntimeError("Build the Windows Spotify input with scripts/build_spotify.ps1 first.")
    return subprocess.Popen(
        [str(METER), str(spotify_pid())],
        stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
        stderr=subprocess.DEVNULL, creationflags=subprocess.CREATE_NO_WINDOW,
    )


class SpotifySource:
    """One meter shared by local tabs. Release it when polling stops, even on crashes."""
    def __init__(self, start=start_meter, clock=time.monotonic):
        self.start = start
        self.clock = clock
        self.lock = threading.Condition()
        self.proc = None
        self.last_request = 0
        self.latest = None
        self.last_frame = 0
        self.error = ""

    def _read(self, proc):
        try:
            with proc.stdout as out:
                for line in out:
                    bins = json.loads(line)
                    if not isinstance(bins, list) or len(bins) != 256 or any(type(x) is not int or not 0 <= x <= 255 for x in bins):
                        break
                    with self.lock:
                        if self.proc is not proc:
                            return
                        self.latest = bins
                        self.last_frame = self.clock()
                        self.lock.notify_all()
        except (OSError, ValueError):
            pass
        finally:
            with self.lock:
                if self.proc is proc:
                    self.error = "Spotify input stopped. Check Spotify Desktop and press Play in Studio."
                    self._close()

    def _close(self):
        proc, self.proc = self.proc, None
        self.latest = None
        if proc is not None:
            if proc.poll() is None:
                proc.terminate()
            try:
                proc.wait(timeout=0.5)
            except subprocess.TimeoutExpired:
                proc.kill()
        self.lock.notify_all()

    def reap(self, force=False):
        with self.lock:
            if self.proc is not None and (force or self.clock() - self.last_request > 2):
                self._close()

    def read(self):
        with self.lock:
            self.last_request = self.clock()
            if self.proc is None:
                self.error = ""
                try:
                    self.proc = self.start()
                except (OSError, ImportError, RuntimeError) as exc:
                    return {"active": False, "bins": [], "error": str(exc)}
                self.last_request = self.clock()
                threading.Thread(target=self._read, args=(self.proc,), daemon=True).start()
            proc = self.proc
            ready = self.lock.wait_for(lambda: self.latest is not None or self.proc is not proc, timeout=2)
            if not ready or self.proc is not proc or self.clock() - self.last_frame > 0.6:
                if self.proc is proc:
                    self._close()
                return {"active": False, "bins": [], "error": self.error or "No Spotify data. Check playback on this PC."}
            self.last_request = self.clock()
            return {"active": True, "bins": self.latest, "device": "Spotify Desktop"}
