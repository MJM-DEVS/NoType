"""
NoType – Audio Recorder
Records audio from the microphone using sounddevice.
Provides amplitude data for the EQ visualizer via callback.
Supports pause/resume and device selection.
"""

import logging
import re
import threading
import time
import numpy as np
import sounddevice as sd

logger = logging.getLogger("NoType.AudioRecorder")

SAMPLE_RATE = 16000  # Whisper expects 16kHz
CHANNELS = 1
DTYPE = "float32"
BLOCK_SIZE = 512   # ~32ms chunks at 16kHz → ~31 visualizer updates/s
N_BANDS = 20       # spectrum bands sent to the overlay


class SpectrumAnalyzer:
    """Turns raw mic blocks into a level + N_BANDS log-spaced band levels
    (0..1) for the overlay visualizers, so the bars follow the actual voice
    instead of a synthetic sine. One 1024-point rFFT per block (~20 µs).

    Gain-independent: each band is shown as its distance above that band's
    own noise floor (a min-tracker that follows pauses down instantly and
    creeps up slowly), so a quiet headset and a hot studio mic both fill the
    display while steady room noise and fan hum stay flat."""

    FFT_SIZE = 1024          # 64 ms window, overlapping blocks
    SNR_RANGE_DB = 30.0      # SNR that fills a (low) band completely
    FLOOR_RISE_DB = 0.04     # floor creep per block (~1.2 dB/s)
    FLOOR_MIN_DB = -95.0     # digital silence must not make hiss look huge

    def __init__(self, n_bands: int = N_BANDS, fmin: float = 90.0, fmax: float = 7000.0):
        self._buf = np.zeros(self.FFT_SIZE, dtype=np.float32)
        self._win = np.hanning(self.FFT_SIZE).astype(np.float32)
        self._norm = float(self._win.sum() / 2) ** 2
        freqs = np.fft.rfftfreq(self.FFT_SIZE, 1.0 / SAMPLE_RATE)
        edges = np.geomspace(fmin, fmax, n_bands + 1)
        self._idx = []
        for lo, hi in zip(edges[:-1], edges[1:]):
            a = int(np.searchsorted(freqs, lo))
            b = max(a + 1, int(np.searchsorted(freqs, hi)))
            self._idx.append((a, b))
        nbins = np.array([b - a for a, b in self._idx], dtype=np.float32)
        # Noise in a band only a few bins wide flickers by ~10 dB above its
        # floor – narrow (low) bands need a bigger allowance than wide ones.
        self._offset = 4.0 + 8.0 / np.sqrt(nbins)
        # Voice energy falls off above a few hundred Hz: highs fill up with
        # less SNR so the display isn't just a bass hump.
        self._range = self.SNR_RANGE_DB - 12.0 * np.linspace(0.0, 1.0, n_bands)
        self._floor = None

    def process(self, block: np.ndarray) -> tuple[float, list[float]]:
        n = min(len(block), self.FFT_SIZE)
        self._buf[:-n] = self._buf[n:]
        self._buf[-n:] = block[-n:]

        rms = float(np.sqrt(np.mean(block ** 2)))
        # Legacy scale (typical mic RMS is 0-0.3) – the overlay's level meter.
        amplitude = min(1.0, rms * 5.0)

        power = np.abs(np.fft.rfft(self._buf * self._win)) ** 2 / self._norm
        db = np.array([10.0 * np.log10(power[a:b].mean() + 1e-12) for a, b in self._idx])

        if self._floor is None:
            self._floor = db.copy()
        self._floor = np.maximum(np.minimum(db, self._floor + self.FLOOR_RISE_DB),
                                 self.FLOOR_MIN_DB)
        snr = db - self._floor - self._offset
        v = np.clip(snr / self._range, 0.0, 1.0) ** 1.3
        return amplitude, [round(float(x), 2) for x in v]


class MicStream:
    """One opened microphone. Opening is what takes long, so one stream can
    serve several recordings (mic_ready.py); it is silent in between."""

    def __init__(self, device_index=None):
        self._sink = None
        kwargs = dict(
            samplerate=SAMPLE_RATE,
            channels=CHANNELS,
            dtype=DTYPE,
            blocksize=BLOCK_SIZE,
            callback=self._callback,
        )
        if device_index is not None:
            kwargs["device"] = device_index
        self._stream = sd.InputStream(**kwargs)

    def _callback(self, indata, frames, time_info, status):
        sink = self._sink
        if sink:
            sink(indata, frames, time_info, status)

    def start(self, sink):
        """Record; `sink` gets every block, on PortAudio's thread."""
        self._sink = sink
        self._stream.start()

    def stop(self) -> bool:
        """Stop recording. False when the stream can't be used again."""
        self._sink = None
        try:
            self._stream.stop()
            return True
        except Exception as e:   # e.g. unplugged in the middle of it
            logger.warning(f"Stream stop raised (ignored): {e}")
            return False

    def close(self):
        self._sink = None
        try:
            self._stream.close()
        except Exception as e:
            logger.warning(f"Stream close raised (ignored): {e}")


class AudioRecorder:
    # What counts as a voice in the spectrum: this many of the bands this far
    # above their own noise floor, in this many of the last blocks (~0.4 s).
    # Steady noise stays flat there, a click or a cough is too short.
    VOICE_LEVEL, VOICE_BANDS = 0.2, 5
    VOICE_BLOCKS, VOICE_WINDOW = 4, 12

    def __init__(self, on_amplitude=None, spool=None):
        """
        Args:
            on_amplitude: Optional callback(float, list[float]) called for each
                          audio block with the RMS amplitude 0.0-1.0 and
                          N_BANDS spectrum levels 0.0-1.0 (overlay visualizer).
            spool: Optional audio_spool.SpoolWriter, gets every recorded block.
        """
        self._on_amplitude = on_amplitude
        self._spool = spool
        self._analyzer = SpectrumAnalyzer()
        self._frames = []
        self._samples = 0
        self._recording = False
        self._paused = False
        self._stream = None
        self._lock = threading.Lock()
        self._recent_voice = 0        # the last blocks as bits, 1 = voice
        self._voice_at = 0.0          # monotonic time of the last voice
        self._voice_end = 0           # samples up to its end
        self._block_at = 0.0          # monotonic time of the last block

    def _audio_callback(self, indata, frames, time_info, status):
        """Called for each audio block during recording."""
        # Surface PortAudio status flags so e.g. an unplugged microphone shows
        # up in the log instead of silently emitting silence.
        if status:
            try:
                logger.warning(f"PortAudio status: {status}")
            except Exception:
                pass

        with self._lock:
            self._block_at = time.monotonic()
            recorded = self._recording and not self._paused
            if recorded:
                self._frames.append(indata.copy())
                self._samples += len(indata)
                if self._spool:
                    self._spool.write(indata)

        if not recorded:
            return
        # Level + spectrum for the overlay visualizer
        try:
            amplitude, bands = self._analyzer.process(indata[:, 0])
            self._note_voice(bands)
            if self._on_amplitude:
                self._on_amplitude(amplitude, bands)
        except Exception:
            pass

    def _note_voice(self, bands):
        voiced = sum(v >= self.VOICE_LEVEL for v in bands) >= self.VOICE_BANDS
        window = (1 << self.VOICE_WINDOW) - 1
        self._recent_voice = ((self._recent_voice << 1) | voiced) & window
        if voiced and bin(self._recent_voice).count("1") >= self.VOICE_BLOCKS:
            self._voice_at = time.monotonic()
            self._voice_end = self._samples

    def start(self, stream: MicStream):
        """Start recording from `stream`."""
        with self._lock:
            self._frames = []
            self._samples = 0
            self._recording = True
            self._paused = False
            self._block_at = self._voice_at = time.monotonic()
            self._voice_end = 0
        self._stream = stream
        try:
            stream.start(self._audio_callback)
        except Exception:
            self._recording = False
            raise

    def switch(self, stream: MicStream):
        """Go on from another microphone: the one so far fell silent."""
        self._stream = stream
        self._block_at = time.monotonic()
        stream.start(self._audio_callback)

    @property
    def silent_mic_for(self) -> float:
        """Seconds without a single block. A working microphone delivers one
        every 32 ms, also when nobody speaks."""
        return time.monotonic() - self._block_at if self._recording else 0.0

    @property
    def quiet_for(self) -> float:
        """Seconds since a voice was last heard (or since the start)."""
        return time.monotonic() - self._voice_at if self._recording else 0.0

    @property
    def voice_seconds(self) -> float:
        """Up to where in the recording there was a voice, 0 = none so far."""
        return self._voice_end / SAMPLE_RATE

    def get_recent_audio(self, max_seconds: float = 8.0) -> np.ndarray:
        """Snapshot of the most recent `max_seconds` of buffered audio.

        Used by the live-preview loop to feed Whisper a rolling window of audio
        while recording is still in progress. Thread-safe: takes a copy under
        the lock so the audio callback can keep appending in the background.
        """
        max_samples = int(max_seconds * SAMPLE_RATE)
        with self._lock:
            if not self._frames:
                return np.array([], dtype=np.float32)
            # Walk frames from the end until we have `max_samples` worth.
            accumulated = 0
            start_idx = 0
            for i in range(len(self._frames) - 1, -1, -1):
                accumulated += len(self._frames[i])
                if accumulated >= max_samples:
                    start_idx = i
                    break
            recent = self._frames[start_idx:]
            if not recent:
                return np.array([], dtype=np.float32)
            return np.concatenate(recent, axis=0).flatten()

    def stop(self) -> tuple[np.ndarray, bool]:
        """Stop recording.

        Returns:
            (audio, usable): float32 samples, 16 kHz mono, and whether the
            microphone's stream can record again.
        """
        with self._lock:
            self._recording = False
            self._paused = False

        stream, self._stream = self._stream, None
        usable = stream.stop() if stream else False

        with self._lock:
            if not self._frames:
                return np.array([], dtype=np.float32), usable
            audio = np.concatenate(self._frames, axis=0).flatten()
            self._frames = []

        return audio, usable

    def pause(self):
        """Pause recording (audio data is not captured while paused)."""
        with self._lock:
            self._paused = True

    def resume(self):
        """Resume recording after a pause."""
        with self._lock:
            self._paused = False

    @property
    def is_recording(self) -> bool:
        return self._recording

    @property
    def is_paused(self) -> bool:
        return self._paused

    @staticmethod
    def list_devices():
        """List available audio input devices."""
        return sd.query_devices()


# ── Input devices ────────────────────────────────────────────────────
# PortAudio numbers devices in the order it found them when it started, so an
# index stops meaning the same mic as soon as a USB headset or a Bluetooth
# device comes or goes. The settings store the mic by NAME and it is looked
# up again for every dictation.

def refresh_devices():
    """Rescan devices. PortAudio only enumerates at init, so a mic plugged in
    after the backend started is invisible until this runs. It ends every open
    stream, so only mic_ready.py calls it, which knows about them."""
    try:
        sd._terminate()
        sd._initialize()
    except Exception as e:
        logger.warning(f"Device rescan failed: {e}")


def _clean_name(name: str) -> str:
    try:
        return name.encode("utf-8", errors="replace").decode("utf-8")
    except Exception:
        return name.encode("ascii", errors="replace").decode("ascii")


def input_devices() -> list[dict]:
    """Input devices as the UI lists them: one entry per name, the first
    PortAudio entry wins (the same rule `find_input_device` resolves with)."""
    devices = sd.query_devices()
    try:
        default_input = sd.default.device[0]
        if default_input is None or default_input < 0:
            default_input = sd.query_hostapis(0)["default_input_device"]
    except Exception:
        default_input = -1
    out, seen = [], set()
    for i, d in enumerate(devices):
        if d["max_input_channels"] <= 0:
            continue
        name = _clean_name(d["name"])
        if name in seen:
            continue
        seen.add(name)
        out.append({
            "index": i,
            "name": name,
            "channels": d["max_input_channels"],
            "default": i == default_input,
        })
    return out


_PORT_PREFIX = re.compile(r"\(\d+- ")


def name_key(name: str) -> str:
    # Windows numbers same-model USB devices per port ("Mikrofon (4- Auna
    # Mic CM900)"), and the number changes when the device is replugged.
    return _PORT_PREFIX.sub("(", name).strip().lower()


def find_input_device(name: str):
    """PortAudio index of the input device called `name`, or None."""
    if not name:
        return None
    devices = input_devices()
    for d in devices:
        if d["name"] == name:
            return d["index"]
    key = name_key(name)
    for d in devices:
        if name_key(d["name"]) == key:
            return d["index"]
    # MME cuts names off at 31 characters: match a cut name against a full one.
    for d in devices:
        short, full = sorted((name_key(d["name"]), key), key=len)
        if len(short) >= 20 and full.startswith(short):
            return d["index"]
    return None


def input_device_name(index) -> str | None:
    """Name of the input device at `index` (migrating index-based settings)."""
    try:
        d = sd.query_devices(index)
        if d["max_input_channels"] > 0:
            return _clean_name(d["name"])
    except Exception:
        pass
    return None
