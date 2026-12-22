"""A PC without an NVIDIA GPU, end to end, on a machine without one either.

The real speech engine process (transcribe_worker.main, started the way
speech_engine starts it), the real SpeechEngine and the real Backend's model
messages. Only CTranslate2 and faster-whisper are stand-ins, and they behave
like on such a PC: no CUDA device, and the processor refuses the GPU compute
types (float16, int8_float16) the way CTranslate2 does. What else a machine
does is in its machine.json, which every new process reads:

  cuda      0: no NVIDIA GPU. "error": asking for CUDA devices raises (no
            driver, a CUDA DLL that does not load). "hang": it never comes
            back. "crash": importing CTranslate2 ends the process with an
            illegal instruction (a processor without AVX).
  reject    compute types the processor refuses on top of the GPU ones
  offline   the model is not downloaded yet and the download fails
"""

import json
import logging
import os
import sys
import time
import types

import numpy as np
import pytest

import speech_engine
from speech_engine import SpeechEngine, load_failure_code

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

DRIVER = r"""
import importlib.abc, json, os, signal, sys, time, types
sys.path.insert(0, sys.argv[1])
here = sys.argv[2]
with open(os.path.join(here, "machine.json"), encoding="utf-8") as f:
    machine = json.load(f)

def note(line):   # what this process did, for the test to read
    with open(os.path.join(here, "calls.txt"), "a", encoding="utf-8") as f:
        f.write(line + "\n")

note("start")
if machine.get("cuda") == "crash":
    class IllegalInstruction(importlib.abc.MetaPathFinder):
        def find_spec(self, name, path=None, target=None):
            if name == "ctranslate2":
                os.kill(os.getpid(), signal.SIGILL)
    sys.meta_path.insert(0, IllegalInstruction())
else:
    def cuda_devices():
        note("cuda?")
        if machine.get("cuda") == "hang":
            time.sleep(3600)
        if machine.get("cuda") == "error":
            raise RuntimeError("CUDA driver version is insufficient for CUDA runtime version")
        return 0
    ct2 = types.ModuleType("ctranslate2")
    ct2.__version__ = "4.5.0"
    ct2.get_cuda_device_count = cuda_devices
    ct2.get_supported_compute_types = lambda device: {"int8", "int8_float32", "float32"}
    sys.modules["ctranslate2"] = ct2

GPU_ONLY = ("float16", "int8_float16", "bfloat16", "int8_bfloat16")

class WhisperModel:
    def __init__(self, source, device, compute_type):
        note(f"load {device} {compute_type}")
        if device != "cpu":
            raise RuntimeError("CUDA failed with error no CUDA-capable device is detected")
        if compute_type in GPU_ONLY or compute_type in machine.get("reject", []):
            raise ValueError(f"Requested {compute_type} compute type, but the target device "
                             f"or backend do not support efficient {compute_type} computation.")

    def transcribe(self, audio, **options):
        note(f"transcribe {len(audio) / 16000:.0f}s")
        segment = types.SimpleNamespace(start=0.0, end=1.0, text=" Hallo Welt", seek=0,
                                        avg_logprob=-0.2, no_speech_prob=0.01,
                                        compression_ratio=1.1)
        return iter([segment]), types.SimpleNamespace(language="de", language_probability=1.0)

def download_model(repo, local_files_only=False):
    if machine.get("offline"):
        if local_files_only:
            raise FileNotFoundError("not in the cache")
        raise OSError("Name or service not known")
    return os.path.join(here, "model")

fw = types.ModuleType("faster_whisper")
fw.__version__ = "1.1.1"
fw.WhisperModel = WhisperModel
fw.utils = types.ModuleType("faster_whisper.utils")
fw.utils.download_model = download_model
fw.vad = types.ModuleType("faster_whisper.vad")
fw.vad.get_vad_model = lambda: note("vad")
fw.vad.VadOptions = lambda **options: options
sys.modules.update({"faster_whisper": fw, "faster_whisper.utils": fw.utils,
                    "faster_whisper.vad": fw.vad})
import transcribe_worker
transcribe_worker.main()
"""


class Machine:
    """machine.json and what the processes on it did (calls.txt)."""

    def __init__(self, folder):
        self.folder = folder
        os.makedirs(os.path.join(folder, "model"), exist_ok=True)
        open(os.path.join(folder, "model", "model.bin"), "wb").close()

    def set(self, **machine):
        with open(os.path.join(self.folder, "machine.json"), "w", encoding="utf-8") as f:
            json.dump(machine, f)

    def calls(self, prefix=""):
        try:
            with open(os.path.join(self.folder, "calls.txt"), encoding="utf-8") as f:
                return [line.strip() for line in f if line.startswith(prefix)]
        except FileNotFoundError:
            return []


@pytest.fixture
def machine(monkeypatch, tmp_path):
    m = Machine(str(tmp_path))
    m.set(cuda=0)
    monkeypatch.setattr(speech_engine, "_worker_command",
                        lambda: [sys.executable, "-c", DRIVER, ROOT, str(tmp_path)])
    # The download's progress looks into the model cache: this one, not the user's.
    monkeypatch.setenv("HF_HOME", str(tmp_path / "hf"))
    return m


@pytest.fixture
def engine():
    """engine() → a SpeechEngine that records its callbacks (seen)."""
    engines = []

    def make():
        seen = types.SimpleNamespace(events=[], ready=[], failed=[], fallback=[])
        e = SpeechEngine(
            on_loading=lambda info: seen.events.append("loading"),
            on_ready=lambda info: (seen.events.append("ready"), seen.ready.append(info)),
            on_failed=lambda info: (seen.events.append("failed"), seen.failed.append(info)),
            on_fallback=seen.fallback.append)
        e.seen = seen
        engines.append(e)
        return e

    yield make
    for e in engines:
        e.stop()


DICTATION = dict(languages=[("de", 1.0)], allow_other=False, beam_size="auto",
                 vad_sensitivity=300, initial_prompt=None)


# ── The speech engine on the processor ──

def test_auto_without_cuda_runs_on_the_processor_with_int8(machine, engine, caplog):
    e = engine()
    with caplog.at_level(logging.INFO):
        e.load("small", "auto")
        assert e.seen.events == ["loading", "ready"]
        assert e.seen.ready[0]["device"] == "CPU (int8)"
        assert e.seen.ready[0]["compute_type"] == "int8"
        assert machine.calls("load") == ["load cpu int8"]
        assert machine.calls("vad") == ["vad"]       # the VAD loads with the model
        assert e.seen.fallback == []                # no "graphics card not answering" toast
        assert "cuda_devices=0" in caplog.text
        # A 31 s dictation: on the processor it runs, sequential (the batched
        # decoder is for the GPU).
        result = e.transcribe(np.zeros(16000 * 31, dtype=np.float32), DICTATION)
    assert result["text"] == "Hallo Welt"
    assert result["compute_type"] == "int8"
    assert "compute=int8" in caplog.text and ", batched" not in caplog.text


def test_a_saved_float16_becomes_int8_before_the_load(machine, engine, caplog):
    # What the settings window used to save for everyone.
    for saved in ("float16", "int8_float16"):
        e = engine()
        with caplog.at_level(logging.INFO):
            e.load("small", saved)
        assert e.seen.events == ["loading", "ready"], saved
        assert e.seen.ready[0]["device"] == "CPU (int8)"
        assert f"compute_type={saved} does not run on the processor, using int8" in caplog.text
    # Never even tried on the processor, and nothing gave up.
    assert machine.calls("load") == ["load cpu int8", "load cpu int8"]
    assert len(machine.calls("start")) == 2


def test_int8_refused_falls_back_to_float32_in_the_same_process(machine, engine):
    machine.set(cuda=0, reject=["int8"])
    e = engine()
    e.load("small", "float16")
    assert e.seen.events == ["loading", "ready"]
    assert e.seen.ready[0]["device"] == "CPU (float32)"
    assert machine.calls("load") == ["load cpu int8", "load cpu float32"]
    assert len(machine.calls("start")) == 1


def test_a_failing_cuda_query_takes_the_processor(machine, engine, caplog):
    machine.set(cuda="error")
    e = engine()
    with caplog.at_level(logging.INFO):
        e.load("small", "auto")
    assert e.seen.events == ["loading", "ready"]
    assert e.seen.ready[0]["device"] == "CPU (int8)"
    assert "CUDA check failed, using the processor: RuntimeError: CUDA driver version" in caplog.text
    # The log line tells a CUDA problem apart from a broken install.
    assert "ctranslate2=4.5.0, cuda_devices=error (RuntimeError: " in caplog.text
    assert "cpu_types=float32/int8/int8_float32" in caplog.text


def test_a_hanging_cuda_query_moves_on_to_the_processor(machine, engine, monkeypatch, caplog):
    # 120 s in NoType; the same rule, shorter.
    monkeypatch.setattr(speech_engine, "LOAD_LIMIT", {"cuda": 3.0, "cpu": 60})
    machine.set(cuda="hang")
    e = engine()
    started = time.monotonic()
    with caplog.at_level(logging.INFO):
        e.load("small", "auto")
    assert time.monotonic() - started < 30
    assert e.seen.events == ["loading", "ready"]   # one load, it ended
    assert e.seen.ready[0]["device"] == "CPU (int8)"
    assert "Loading the model got stuck" in caplog.text
    # The second process is told it runs on the processor and asks CUDA nothing.
    assert len(machine.calls("start")) == 2
    assert machine.calls("cuda?") == ["cuda?"]
    assert e.seen.fallback == []


@pytest.mark.skipif(sys.platform.startswith("win"), reason="plays the crash with a POSIX signal")
def test_a_crash_on_import_is_a_clear_failure_not_endless_loading(machine, engine):
    machine.set(cuda="crash")
    e = engine()
    e.load("small", "auto")
    assert e.seen.events == ["loading", "failed"]
    failure = e.seen.failed[0]
    assert failure["message"] == "Speech engine ended while loading (exit code -4)"
    assert load_failure_code(failure["message"]) == "cpu_unsupported"
    assert e._settled.is_set() and not e.is_loaded
    assert len(machine.calls("start")) == 2   # the processor got its one try


def test_all_types_refused_gives_up_once_then_try_again_loads(machine, engine):
    machine.set(cuda=0, reject=["int8", "float32"])
    e = engine()
    e.load("small", "auto")
    assert e.seen.events == ["loading", "failed"]
    assert e.seen.failed[0]["device"] == "cpu"
    assert "tried int8, float32" in e.seen.failed[0]["message"]
    # No second, identical try on the processor.
    assert machine.calls("load") == ["load cpu int8", "load cpu float32"]
    machine.set(cuda=0)
    assert e.retry() is True
    assert e.seen.events == ["loading", "failed", "loading", "ready"]
    assert e.seen.ready[0]["device"] == "CPU (int8)"
    assert e.retry() is False   # loaded: nothing to try again


# ── The backend's messages (what Electron sees) ──

class Sent(list):
    def __call__(self, kind, data=None):
        self.append((kind, data))

    def kinds(self):
        return [kind for kind, _ in self]

    def of(self, kind):
        return [data for k, data in self if k == kind]


# Windows-only at import time; the model messages don't touch them.
WINDOWS_ONLY = {
    "text_output": ["insert_text", "copy_selection", "copy_text"],
    "escape_hook": ["EscapeHook"],
    "context_capture": ["ContextCapture", "classify_foreground", "foreground_window",
                        "insert_with_context"],
    "output_mute": ["OutputMuter"],
    "correction_watch": ["CorrectionWatcher"],
}


class _StandIn:
    def __init__(self, *args, **kwargs):
        pass

    def __call__(self, *args, **kwargs):
        return None


@pytest.fixture(scope="module")
def backend_module():
    """A fresh backend.py with stand-ins for its Windows-only modules (here
    and on Windows alike), taken out again afterwards."""
    names = [*WINDOWS_ONLY, "backend", "sounddevice"]
    saved = {name: sys.modules.get(name) for name in names}
    for name, attrs in WINDOWS_ONLY.items():
        module = types.ModuleType(name)
        for attr in attrs:
            setattr(module, attr, _StandIn)
        sys.modules[name] = module
    try:
        import sounddevice  # noqa: F401
    except (ImportError, OSError):
        sys.modules["sounddevice"] = types.ModuleType("sounddevice")
    sys.modules.pop("backend", None)
    import backend
    yield backend
    for name, module in saved.items():
        if module is None:
            sys.modules.pop(name, None)
        else:
            sys.modules[name] = module


@pytest.fixture
def cpu_backend(backend_module, machine, monkeypatch):
    monkeypatch.setattr(backend_module.Backend, "_gpu_info", classmethod(lambda cls: None))
    backends = []

    def make(**config):
        b = backend_module.Backend()
        b.config.update(config)
        b.send = Sent()
        monkeypatch.setattr(backend_module, "save_config", lambda config: None)
        backends.append(b)
        return b

    yield make
    for b in backends:
        b.engine.stop()


def until(check, seconds=30):
    end = time.monotonic() + seconds
    while time.monotonic() < end:
        if check():
            return True
        time.sleep(0.05)
    return False


def test_backend_a_failed_load_says_so_and_try_again_loads(cpu_backend, machine):
    machine.set(cuda=0, offline=True)
    b = cpu_backend(model_size="small")
    b.load_model()
    kinds = b.send.kinds()
    assert "model_ready" not in kinds
    # loading, then failed, then the old error: in this order, once each.
    assert [k for k in kinds if k.startswith("model_") or k == "error"] == \
        ["model_loading", "model_failed", "error"]
    failed = b.send.of("model_failed")[0]
    assert failed["code"] == "download" and failed["device"] == "cpu" and failed["gpu"] is None
    assert failed["hint"].startswith("No NVIDIA GPU found, NoType runs on the processor.")
    assert b.send.of("error")[0]["message"].startswith("Model load failed: Model download failed")
    assert b._model_failed is True
    assert len(machine.calls("start")) == 1   # a download is not tried again on the CPU

    # "Try again" (retry_model) once the internet is back.
    machine.set(cuda=0)
    before = len(b.send)
    b.handle_retry_model()
    assert until(lambda: "model_ready" in b.send.kinds()[before:])
    after = [k for k in b.send.kinds()[before:] if k.startswith("model_")]
    assert after == ["model_loading", "model_ready"]
    assert b.send.of("model_ready")[-1] == {"device": "CPU (int8)", "model": "small"}
    assert b._model_failed is False


def test_backend_retry_while_loaded_does_nothing(cpu_backend, machine, caplog):
    b = cpu_backend(model_size="small")
    b.load_model()
    assert b.send.kinds().count("model_ready") == 1
    with caplog.at_level(logging.INFO):
        b.handle_retry_model()
        assert until(lambda: "Retry ignored" in caplog.text, 5)
    assert b.send.kinds().count("model_loading") == 1


def test_backend_saving_the_model_settings_after_a_failure_is_the_retry(cpu_backend, machine):
    machine.set(cuda=0, offline=True)
    b = cpu_backend(model_size="small")
    b.load_model()
    assert b._model_failed
    machine.set(cuda=0)
    # What the settings window sends on Save: always model and quantization.
    b.handle_save_config({"model_size": "small", "compute_type": "auto"})
    assert until(lambda: "model_ready" in b.send.kinds())
    assert b.send.kinds().count("model_loading") == 2


def test_backend_keeps_the_users_saved_compute_type(cpu_backend, machine):
    # float16 saved (by hand, or by an older settings window): it loads with
    # int8 on this PC, and the setting itself stays as the user left it.
    b = cpu_backend(model_size="small", compute_type="float16")
    b.load_model()
    assert b.send.of("model_ready") == [{"device": "CPU (int8)", "model": "small"}]
    assert b.config["compute_type"] == "float16"
