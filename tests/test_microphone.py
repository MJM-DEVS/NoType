"""The microphone between and during recordings: kept ready (mic_ready.py),
the recorder that uses it, and what the backend does when a microphone goes
away or nobody stops the recording."""

import sys
import time
import types

import numpy as np
import pytest

try:
    import sounddevice  # noqa: F401
except (ImportError, OSError):  # not installed, or no PortAudio
    sys.modules["sounddevice"] = types.ModuleType("sounddevice")

from audio_recorder import BLOCK_SIZE, SAMPLE_RATE, AudioRecorder
from mic_ready import ReadyMic, may_stay_open

from test_backend_start import Sent, backend, needs_backend

LAPTOP, USB, HEADSET = "{laptop}", "{usb}", "{headset}"
NAMES = {LAPTOP: ("Mikrofonarray (Intel Smart Sound)", False),
         USB: ("Mikrofon (4- Auna Mic CM900)", False),
         HEADSET: ("Kopfhörer (Buds)", True)}


class FakeStream:
    def __init__(self, index=None):
        self.index, self.sink, self.closed, self.works = index, None, False, True

    def start(self, sink):
        if not self.works or self.closed:
            raise RuntimeError("Unanticipated host error")
        self.sink = sink

    def stop(self):
        self.sink = None
        return self.works

    def close(self):
        self.closed = True

    def speak(self, blocks, seed=0):
        t = np.arange(blocks * BLOCK_SIZE) / SAMPLE_RATE
        tone = sum(np.sin(2 * np.pi * f * t) for f in (150, 300, 600, 1200, 2400, 4800))
        self._send(0.1 * tone + self._room(len(t), seed))

    def quiet(self, blocks, seed=1):
        self._send(self._room(blocks * BLOCK_SIZE, seed))

    @staticmethod
    def _room(n, seed):
        return 0.001 * np.random.default_rng(seed).standard_normal(n)

    def _send(self, samples):
        for i in range(0, len(samples), BLOCK_SIZE):
            self.sink(samples[i:i + BLOCK_SIZE].astype(np.float32).reshape(-1, 1), BLOCK_SIZE, None, None)


class Pc:
    """A PC with microphones that come and go, and a ReadyMic on it."""

    def __init__(self, *present, default=LAPTOP, wanted=None, enabled=True):
        self.present, self.default = set(present) or {LAPTOP}, default
        self.wanted, self.enabled = wanted, enabled
        self.opened, self.rescans = [], 0
        self.mic = ReadyMic(lambda: self.wanted, lambda: self.enabled, look=self.look,
                            open_stream=self.open, find=self.find, rescan=self.rescan)

    def look(self):
        return self.default, {g: NAMES[g] for g in self.present}

    def open(self, index=None):
        self.opened.append(FakeStream(index))
        return self.opened[-1]

    def find(self, name):
        return next((i for i, g in enumerate((LAPTOP, USB, HEADSET))
                     if g in self.present and NAMES[g][0] == name), None)

    def rescan(self):
        # What PortAudio really does: every open stream dies.
        assert all(s.closed for s in self.opened)
        self.rescans += 1


def test_the_microphone_is_opened_once_for_many_dictations():
    pc = Pc()
    pc.mic.prepare()
    for _ in range(3):
        stream = pc.mic.take()
        pc.mic.release()
        pc.mic.prepare()
    assert pc.opened == [stream] and not stream.closed


@pytest.mark.parametrize("change", [
    lambda pc: pc.present.add(USB),
    lambda pc: setattr(pc, "default", USB),
    lambda pc: setattr(pc, "wanted", NAMES[USB][0]),
])
def test_another_microphone_means_opening_anew(change):
    pc = Pc(LAPTOP)
    pc.mic.prepare()
    change(pc)
    stream = pc.mic.take()
    assert len(pc.opened) == 2 and pc.opened[0].closed and stream is pc.opened[1]


def test_the_default_records_when_the_chosen_microphone_is_gone():
    pc = Pc(LAPTOP, USB, wanted=NAMES[USB][0])
    assert pc.mic.take().index == 1 and not pc.mic.fallback
    pc.mic.release()
    pc.present.remove(USB)
    assert pc.mic.take().index is None and pc.mic.fallback


def test_bluetooth_is_never_kept_open():
    pc = Pc(LAPTOP, HEADSET, default=HEADSET)
    pc.mic.prepare()
    assert not pc.opened
    stream = pc.mic.take()
    pc.mic.release()
    assert stream.closed
    devices = pc.look()
    assert may_stay_open(devices, NAMES[LAPTOP][0])
    assert not may_stay_open(devices, None) and not may_stay_open(None, None)
    # MME only knows the first 31 characters, the USB port number changes.
    assert may_stay_open((USB, {USB: NAMES[USB]}), "Mikrofon (2- Auna Mic CM900)")
    assert may_stay_open((HEADSET, {LAPTOP: NAMES[LAPTOP], HEADSET: NAMES[HEADSET]}), NAMES[LAPTOP][0][:31])


def test_switched_off_or_broken_it_is_closed_after_the_dictation():
    pc = Pc(enabled=False)
    pc.mic.prepare()
    assert not pc.opened
    first = pc.mic.take()
    pc.mic.release()
    assert first.closed
    pc.enabled = True
    second = pc.mic.take()
    pc.mic.release(usable=False)
    assert second.closed


def test_nothing_touches_a_microphone_in_use():
    pc = Pc()
    stream = pc.mic.take()
    before = pc.rescans
    pc.mic.prepare(), pc.mic.drop(), pc.mic.rescan()
    assert not stream.closed and pc.rescans == before
    pc.mic.release()
    pc.mic.drop()
    assert stream.closed


def test_the_recorder_knows_until_when_somebody_spoke():
    rec, stream = AudioRecorder(), FakeStream()
    rec.start(stream)
    stream.quiet(30)
    assert rec.voice_seconds == 0
    stream.speak(30)
    end = rec.voice_seconds
    assert 1.6 < end < 2.1
    stream.quiet(60)
    assert rec.voice_seconds < end + 0.2     # the room is no voice
    audio, usable = rec.stop()
    assert usable and len(audio) == 120 * BLOCK_SIZE
    assert rec.quiet_for == rec.silent_mic_for == 0.0


def test_a_recording_goes_on_with_another_microphone():
    rec, first, second = AudioRecorder(), FakeStream(), FakeStream()
    rec.start(first)
    first.quiet(10)
    rec._block_at -= 5
    assert rec.silent_mic_for >= 5
    rec.switch(second)
    assert rec.silent_mic_for < 1
    second.quiet(10)
    audio, _ = rec.stop()
    assert len(audio) == 20 * BLOCK_SIZE


# ── What the backend makes of it ─────────────────────────────────────

@pytest.fixture
def desk(monkeypatch):
    """A Backend that can record on a fake PC, and nothing else."""
    b = backend.Backend.__new__(backend.Backend)
    b.config = {"mic_device_name": None, "cleanup_mode": "off", "dictionary": []}
    b.send, b._running, b.recorder, b._mic_missing = Sent(), True, None, None
    b.pc = Pc()
    b.mic = b.pc.mic
    b._on_amplitude = None
    b._prepare_mic = b.mic.prepare   # not on a thread
    monkeypatch.setattr(backend.time, "sleep", lambda s: None)
    return b


@needs_backend
def test_a_microphone_that_died_while_waiting_is_opened_again(desk):
    desk.mic.prepare()
    desk.pc.opened[0].works = False
    rec = desk._open_recorder()
    assert rec.is_recording and len(desk.pc.opened) == 2 and desk.pc.opened[0].closed


@needs_backend
def test_no_microphone_at_all_is_an_error(desk):
    desk.pc.open = lambda index=None: (_ for _ in ()).throw(RuntimeError("no device"))
    desk.mic._open = desk.pc.open
    with pytest.raises(RuntimeError):
        desk._open_recorder()


@needs_backend
def test_the_missing_microphone_is_told_once(desk):
    desk.config["mic_device_name"] = desk.pc.wanted = NAMES[USB][0]
    for _ in range(2):
        desk.recorder = desk._open_recorder()
        desk._stop_recorder()
    assert desk.send == [("mic_fallback", {"name": NAMES[USB][0]})]


@needs_backend
def test_a_microphone_lost_while_recording_is_replaced(desk):
    desk.recorder = desk._open_recorder()
    desk.recorder._block_at -= 5

    def look(rec=desk.recorder):
        if len(desk.pc.opened) == 2:
            desk._running = False
        return Pc.look(desk.pc)
    desk.mic._look = look
    real = desk.mic.reopen

    def reopen():
        stream = real()
        desk._running = False
        return stream
    desk.mic.reopen = reopen
    desk._watch_take(desk.recorder)
    assert len(desk.pc.opened) == 2 and desk.pc.opened[1].sink and desk.recorder.is_recording


@needs_backend
def test_a_forgotten_recording_ends(desk):
    desk.recorder = desk._open_recorder()
    desk.recorder._voice_at -= backend.QUIET_LIMIT_S + 1
    desk._watch_take(desk.recorder)
    assert desk.send == [("auto_stop", {"reason": "quiet"})]
    assert desk.recorder.is_recording      # Electron stops it, like a hotkey


@needs_backend
def test_the_text_of_a_forgotten_recording_is_kept_not_typed(monkeypatch, desk):
    import contextlib
    kept = []
    monkeypatch.setattr(backend, "insert_text", lambda *a: pytest.fail("typed into some window"))
    monkeypatch.setattr(backend, "copy_text", lambda text: kept.append(text) or True)
    desk._cancel_requested = False
    desk.esc_hook = types.SimpleNamespace(disarm=lambda: None)
    desk.context = types.SimpleNamespace(own_writes=contextlib.nullcontext)
    desk._send_to_agent = lambda *a, **kw: pytest.fail("sent to the agent")
    desk.engine = types.SimpleNamespace(transcribe=lambda audio, opts, **kw: {
        "text": "Hallo Welt", "beam": 1, "compute_type": "float16", "duration": 1.0, "language": "de"})
    take = {"audio": np.zeros(SAMPLE_RATE, dtype=np.float32), "context": None, "command": False,
            "agent": True, "version": "", "auto": "quiet", "seconds": 400.0, "window": None,
            "stopped_at": time.monotonic()}
    desk._stop_and_transcribe(take, {})
    assert kept == ["Hallo Welt"]
    kind, data = desk.send[-1]
    assert kind == "transcription_done" and data["auto"] == "quiet" and data["clipboard"] is True
    assert data["text"] == "Hallo Welt"

    # A command for a selection from long ago isn't even transcribed.
    desk.engine = None
    desk.extensions = types.SimpleNamespace(call=lambda *a: None)
    desk._process_take({**take, "agent": False, "command": True}, None)
    assert desk.send[-1] == ("transcription_done",
                             {"text": "", "empty": True, "command": True, "auto": "quiet"})
