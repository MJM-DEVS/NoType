"""Audio files: recordings, voice messages and videos turned into text.

A file is read bit by bit and cut at quiet spots, so an hour of audio needs no
more memory than a minute. The transcript is saved after every piece: NoType
can be closed in between and goes on where it was. Dictating always goes
first, the file waits meanwhile.

The audio itself is only read, never copied. What is stored is the transcript,
one JSON file each in %APPDATA%\\NoType\\audio-files.
"""

import json
import logging
import os
import re
import threading
import time
import uuid

import numpy as np

logger = logging.getLogger("NoType.AudioFiles")

RATE = 16000
PIECE = 60 * RATE           # as long as a piece gets
LOOK_BACK = 20 * RATE       # where in its end the quiet spot may be
QUIET = RATE // 5           # a pause worth cutting at
TINY = RATE // 4            # too short to hold a word
SILENCE = 0.002
TARGET, MAX_GAIN = 0.3, 8.0
TRIES = 3
WAITING, RUNNING, DONE, FAILED = "waiting", "running", "done", "failed"


class NoAudio(Exception):
    """The file holds nothing to listen to, or can't be read."""


def blocks(path: str):
    """(seconds or None, generator of float32 mono at 16 kHz)."""
    import av

    try:
        try:
            box = av.open(path, metadata_errors="ignore")
        except TypeError:       # PyAV 19 has no such switch any more, broken tags are no error there
            box = av.open(path)
    except (OSError, ValueError) as e:      # av's own errors are one of these
        raise NoAudio(type(e).__name__) from e
    if not box.streams.audio:
        box.close()
        raise NoAudio("no audio track")
    stream = box.streams.audio[0]
    stream.thread_type = "AUTO"
    seconds = None
    if stream.duration and stream.time_base:
        seconds = float(stream.duration * stream.time_base)
    elif box.duration:
        seconds = box.duration / 1_000_000

    def read():
        resampler = av.AudioResampler(format="flt", layout="mono", rate=RATE)
        with box:
            packets = box.demux(stream)
            broken = 0
            while True:
                try:
                    packet = next(packets, None)
                    frames = packet.decode() if packet is not None else []
                except (OSError, ValueError):
                    # A damaged spot, the rest may be fine. A file that is
                    # nothing but damage ends here.
                    broken += 1
                    if broken > 100:
                        return
                    continue
                for frame in frames:
                    frame.pts = None
                    for out in resampler.resample(frame):
                        yield out.to_ndarray().reshape(-1)
                if packet is None:
                    break
            for out in resampler.resample(None):
                yield out.to_ndarray().reshape(-1)

    return seconds, read()


def cut_at(audio: np.ndarray) -> int:
    """Where a full piece ends: the middle of the quietest spot near its end."""
    tail = audio[-LOOK_BACK:]
    step = QUIET // 4
    power = np.array([np.mean(tail[i:i + QUIET] ** 2) for i in range(0, len(tail) - QUIET, step)])
    return len(audio) - len(tail) + int(np.argmin(power)) * step + QUIET // 2


def pieces(source, skip: int = 0):
    """(audio, position after it) for each piece, from sample `skip` on."""
    held, size, pos = [], 0, skip
    for block in source:
        if skip:
            drop = min(skip, len(block))
            skip, block = skip - drop, block[drop:]
        if not len(block):
            continue
        held.append(block)
        size += len(block)
        while size >= PIECE:
            audio = np.concatenate(held)
            cut = cut_at(audio[:PIECE])
            pos += cut
            yield audio[:cut], pos
            held, size = [audio[cut:]], len(audio) - cut
    if size:
        yield np.concatenate(held), pos + size


def louder(audio: np.ndarray) -> np.ndarray:
    """Quiet speech up to a level the model hears well."""
    level = float(np.percentile(np.abs(audio), 99.5))
    gain = min(MAX_GAIN, TARGET / level) if level > 0 else 1.0
    return np.clip(audio * gain, -0.99, 0.99) if gain > 1 else audio


class Store:
    """The transcripts, a JSON file each."""

    def __init__(self, folder: str):
        self.folder = folder

    def _path(self, id: str) -> str:
        if not re.fullmatch(r"[0-9a-f]{12}", id):
            raise ValueError("bad id")
        return os.path.join(self.folder, id + ".json")

    def load(self) -> list:
        items = []
        try:
            names = os.listdir(self.folder)
        except OSError:
            return items
        for name in names:
            if not re.fullmatch(r"[0-9a-f]{12}\.json", name):
                continue
            try:
                with open(os.path.join(self.folder, name), encoding="utf-8") as f:
                    item = json.load(f)
                if item["id"] + ".json" == name and isinstance(item["segments"], list):
                    items.append(item)
            except (OSError, ValueError, KeyError, TypeError) as e:
                logger.warning(f"A transcript could not be read: {type(e).__name__}")
        return sorted(items, key=lambda item: item.get("added", 0))

    def save(self, item: dict):
        os.makedirs(self.folder, exist_ok=True)
        path = self._path(item["id"])
        with open(path + ".new", "w", encoding="utf-8") as f:
            json.dump(item, f, ensure_ascii=False)
        os.replace(path + ".new", path)

    def delete(self, id: str):
        try:
            os.remove(self._path(id))
        except FileNotFoundError:
            pass


class AudioFiles:
    def __init__(self, send, engine, opts, spell, folder):
        self._send = send
        self._engine = engine
        self._opts = opts           # () -> options for a piece
        self._spell = spell
        self.store = Store(folder)
        self._items = {}
        self._lock = threading.RLock()
        self._wake = threading.Event()
        self._closing = False
        self._dictating = False     # from the first word until its text is out
        self._thread = None

    # ── NoType's hooks ──
    def start(self):
        self._thread = threading.Thread(target=self._run, daemon=True, name="audio-files")
        self._thread.start()

    def shutdown(self):
        self._closing = True
        self._wake.set()

    def dictation(self, speaking):
        if speaking:
            self._dictating = True

    def dictation_done(self):
        self._dictating = False

    def handle(self, cmd, data):
        what = cmd[len("files_"):]
        if what == "list":
            self._send_all()
        elif what == "add":
            self.add(data.get("paths") or [])
        elif what == "get":
            self._send_text(str(data.get("id")))
        elif what == "remove":
            self.remove(str(data.get("id")))
        elif what == "retry":
            self.retry(str(data.get("id")))

    # ── What the window asks for ──
    def add(self, paths):
        for path in paths:
            path = str(path)
            with self._lock:
                if any(i["path"] == path and i["state"] in (WAITING, RUNNING) for i in self._items.values()):
                    continue
                item = {"id": uuid.uuid4().hex[:12], "path": path, "name": os.path.basename(path),
                        "added": time.time(), "state": WAITING, "seconds": None, "pos": 0,
                        "segments": [], "language": None, "error": ""}
                self._items[item["id"]] = item
                self._keep(item)
        self._send_all()
        self._wake.set()

    def remove(self, id):
        with self._lock:
            if self._items.pop(id, None):
                self.store.delete(id)
        self._send_all()

    def retry(self, id):
        with self._lock:
            item = self._items.get(id)
            if not item or item["state"] != FAILED:
                return
            item.update(state=WAITING, error="")
            self._keep(item)
        self._send_all()
        self._wake.set()

    # ── The work ──
    def _run(self):
        with self._lock:
            for item in self.store.load():
                if item["state"] == RUNNING:
                    item["state"] = WAITING
                self._items.setdefault(item["id"], item)
        self._send_all()
        while not self._closing:
            self._wake.clear()
            item = self._next()
            if item is None:
                self._wake.wait()
                continue
            try:
                self._transcribe(item)
            except NoAudio as e:
                logger.warning(f"A file can't be read: {e}")
                self._fail(item, "audio" if os.path.exists(item["path"]) else "gone")
            except Exception as e:
                logger.error(f"A file failed: {type(e).__name__}", exc_info=True)
                self._fail(item, "engine")

    def _next(self):
        with self._lock:
            waiting = [i for i in self._items.values() if i["state"] == WAITING]
            return min(waiting, key=lambda i: i["added"]) if waiting else None

    def _there(self, item) -> bool:
        return not self._closing and self._items.get(item["id"]) is item

    def _transcribe(self, item):
        item["state"] = RUNNING
        self._send_item(item)
        started, before = time.monotonic(), item["pos"]
        seconds, source = blocks(item["path"])
        item["seconds"] = seconds
        self._send_item(item)
        for audio, pos in pieces(source, item["pos"]):
            start = item["pos"] / RATE
            result = self._piece(item, audio)
            if not self._there(item):
                return      # removed, or NoType is closing: what is done is saved
            lines = [[round(start + a, 2), round(start + b, 2), self._spell(text).strip()]
                     for a, b, text in (result or {}).get("segments") or []]
            with self._lock:
                item["segments"] += [line for line in lines if line[2]]
                item["pos"] = pos
                item["language"] = item["language"] or (result or {}).get("language")
                self._keep(item)
            self._send_item(item)
        if not item["pos"]:
            raise NoAudio("empty")
        item["seconds"] = item["pos"] / RATE
        item["state"] = DONE
        with self._lock:
            if self._there(item):
                self._keep(item)
        self._send_item(item)
        took = time.monotonic() - started
        logger.info(f"File transcribed: {(item['pos'] - before) / RATE:.0f}s of audio in {took:.0f}s")

    def _piece(self, item, audio):
        if len(audio) < TINY or float(np.max(np.abs(audio))) < SILENCE:
            return None
        failed = 0
        while self._there(item):
            if self._dictating or not self._engine.idle():
                time.sleep(0.2)
                continue
            try:
                result = self._engine.when_idle(louder(audio), self._opts())
            except Exception as e:
                failed += 1
                logger.warning(f"A piece failed ({failed}): {type(e).__name__}")
                if failed >= TRIES:
                    raise
                time.sleep(2 * failed)
                continue
            if result is not None:
                return result
            time.sleep(0.2)     # a dictation came first
        return None

    def _fail(self, item, error):
        with self._lock:
            if not self._there(item):
                return
            item.update(state=FAILED, error=error)
            self._keep(item)
        self._send_item(item)

    def _keep(self, item):
        try:
            self.store.save(item)
        except OSError as e:
            logger.error(f"A transcript could not be saved: {type(e).__name__}")

    # ── What the window gets ──
    @staticmethod
    def _shown(item) -> dict:
        shown = {k: item[k] for k in ("id", "name", "path", "added", "state", "seconds", "language", "error")}
        shown["done"] = item["pos"] / RATE
        shown["start"] = " ".join(s[2] for s in item["segments"][:3])[:160]
        return shown

    def _send_all(self):
        with self._lock:
            items = [self._shown(i) for i in self._items.values()]
        self._send("files_items", {"items": sorted(items, key=lambda i: -i["added"])})

    def _send_item(self, item):
        if self._there(item):
            self._send("files_item", self._shown(item))

    def _send_text(self, id):
        with self._lock:
            item = self._items.get(id)
            segments = list(item["segments"]) if item else []
        self._send("files_text", {"id": id, "segments": segments})


def activate(host):
    def opts():
        # A file can take its time: as careful as a dictation, not as fast as
        # someone talking.
        return {**host.piece_opts(), "beam_size": host.config.get("beam_size", "auto")}
    return AudioFiles(send=host.send, engine=host.engine, opts=opts, spell=host.spell,
                      folder=os.path.join(host.data_dir, "audio-files"))
