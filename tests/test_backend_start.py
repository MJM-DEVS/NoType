"""The backend on Windows: a start that fails says why in notype.log, and a
settings.json that can't be written costs neither the model nor the text."""

import contextlib
import os
import subprocess
import sys
import time
import types

import pytest

import extensions

try:
    import sounddevice  # noqa: F401
except (ImportError, OSError):  # not installed, or no PortAudio
    sys.modules["sounddevice"] = types.ModuleType("sounddevice")

try:
    import backend
except Exception as e:  # off Windows: text_output & co. need ctypes.windll at import
    backend = None
    NO_BACKEND = f"backend.py only imports on Windows ({type(e).__name__}: {e})"
else:
    NO_BACKEND = ""
needs_backend = pytest.mark.skipif(backend is None, reason=NO_BACKEND)

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
# Python hands an exception nobody caught to sys.excepthook; the windowed
# PyInstaller build (console=False) shows it in a modal dialog instead, and
# the process only ends once someone clicks it away.
UNHANDLED_MARKER = "sys.excepthook = lambda *exc: sys.stderr.write('UNHANDLED\\n')\n"


def test_a_failed_import_lands_in_the_log(tmp_path):
    """Before: the traceback went to stderr, which only Electron's console
    sees; notype.log said nothing about a backend that never started."""
    home = os.path.dirname(REPO)   # the traceback's paths are below it
    code = ("import runpy, sys\n"
            "sys.modules['sounddevice'] = None   # like a PortAudio DLL that is missing\n"
            f"{UNHANDLED_MARKER}"
            f"runpy.run_path({os.path.join(REPO, 'backend.py')!r}, run_name='__main__')\n")
    env = {**os.environ, "APPDATA": str(tmp_path), "HOME": home, "USERPROFILE": home}
    done = subprocess.run([sys.executable, "-c", code], env=env, cwd=str(tmp_path),
                          stdin=subprocess.DEVNULL, capture_output=True, timeout=60)
    # A plain exit, no unhandled exception (see UNHANDLED_MARKER).
    assert done.returncode == 1
    assert b"UNHANDLED" not in done.stderr
    assert b"ModuleNotFoundError: import of sounddevice halted" in done.stderr
    assert b"Traceback" in done.stderr and done.stderr.count(b"Traceback") == 1
    log = (tmp_path / "NoType" / "notype.log").read_text(encoding="utf-8")
    assert "CRITICAL: Backend failed to start:" in log
    assert "ModuleNotFoundError: import of sounddevice halted" in log
    assert home not in log and "~" in log   # no user name from the install path


def test_a_failing_speech_engine_process_exits_without_a_dialog(tmp_path):
    """backend.exe --transcribe-worker: an exception that leaves main() goes
    to stderr (the backend logs it) and ends the process with 1."""
    code = ("import runpy, sys\n"
            f"sys.path.insert(0, {REPO!r})\n"
            "import transcribe_worker\n"
            "def main():\n"
            "    raise ZeroDivisionError('in the speech engine')\n"
            "transcribe_worker.main = main\n"
            f"{UNHANDLED_MARKER}"
            "sys.argv = ['backend.py', '--transcribe-worker']\n"
            f"runpy.run_path({os.path.join(REPO, 'backend.py')!r}, run_name='__main__')\n")
    done = subprocess.run([sys.executable, "-c", code], env={**os.environ, "APPDATA": str(tmp_path)},
                          cwd=str(tmp_path), stdin=subprocess.DEVNULL, capture_output=True,
                          timeout=60)
    assert done.returncode == 1
    assert b"ZeroDivisionError: in the speech engine" in done.stderr
    assert b"UNHANDLED" not in done.stderr


class Sent(list):
    def __call__(self, kind, data=None):
        self.append((kind, data))

    def kinds(self):
        return [kind for kind, _ in self]


@pytest.fixture
def bare(monkeypatch):
    """A Backend without its hardware: just config, send() and what the
    paths below touch. save_config fails like a settings.json a virus
    scanner holds open."""
    b = backend.Backend.__new__(backend.Backend)
    b.config = {"cleanup_mode": "off", "learn_corrections": False, "spoken_punctuation": False,
                "ai_context": False, "dictionary": []}
    b.send = Sent()
    b._model_failed = True
    b._cancel_requested = False
    b.esc_hook = types.SimpleNamespace(disarm=lambda: None)
    b.context = types.SimpleNamespace(own_writes=contextlib.nullcontext)
    b.extensions = extensions.Extensions([], None, b.config)
    saves = []

    def locked(config):
        saves.append(dict(config))
        raise PermissionError(5, "Access is denied")

    monkeypatch.setattr(backend, "save_config", locked)
    monkeypatch.setattr(backend.Backend, "_gpu_info", classmethod(lambda cls: None))
    b.saves = saves
    return b


@needs_backend
def test_model_ready_although_the_fallback_cannot_be_saved(bare):
    bare._on_engine_ready({"device": "CUDA (float16)", "model": "small",
                           "compute_type": "float16", "compute_fallback": True})
    assert bare.send.kinds() == ["model_ready"]
    assert bare.config["compute_type"] == "float16" and len(bare.saves) == 1
    assert bare._model_failed is False


@needs_backend
def test_the_dictation_is_inserted_although_the_fallback_cannot_be_saved(monkeypatch, bare):
    """Before: save_config() raised in the middle of _stop_and_transcribe, the
    finished text was never inserted and the dictation counted as failed."""
    inserted = []
    monkeypatch.setattr(backend, "insert_text", lambda text, method: inserted.append(text) or True)
    bare.engine = types.SimpleNamespace(transcribe=lambda audio, opts, **kw: {
        "text": "Hallo Welt", "beam": 1, "compute_type": "float16", "duration": 1.0,
        "compute_fallback": True, "language": "de"})
    take = {"audio": [0.0] * 16000, "context": None, "command": False, "agent": False,
            "version": "", "auto": "", "seconds": 1.0, "window": backend._foreground_hwnd(),
            "stopped_at": time.monotonic()}
    bare._stop_and_transcribe(take, {})
    assert inserted == ["Hallo Welt"]
    assert ("transcription_done", {"text": "Hallo Welt", "beam": 1, "compute_type": "float16",
                                   "duration": 1.0, "language": "de", "cleanup": "off",
                                   "cleanup_ms": 0}) in bare.send
    assert bare.config["compute_type"] == "float16" and len(bare.saves) == 1


@needs_backend
def test_a_dictation_an_extension_takes_is_not_typed(monkeypatch, bare):
    inserted = []
    monkeypatch.setattr(backend, "insert_text", lambda text, method: inserted.append(text) or True)
    bare.engine = types.SimpleNamespace(transcribe=lambda audio, opts, **kw: {
        "text": "Notiz Milch kaufen", "beam": 1, "compute_type": "float16", "duration": 1.0, "language": "de"})
    bare.extensions = types.SimpleNamespace(edit=lambda text, info: (text, extensions.Taken("Notiert")))
    take = {"audio": [0.0] * 16000, "context": None, "command": False, "agent": False,
            "version": "", "auto": "", "seconds": 1.0, "window": backend._foreground_hwnd(),
            "stopped_at": time.monotonic()}
    bare._stop_and_transcribe(take, {})
    assert not inserted
    done = [m for m in bare.send if m[0] == "transcription_done"][-1][1]
    assert done["text"] == "Notiz Milch kaufen" and done["taken"] == "Notiert"


@needs_backend
def test_the_held_hotkey_after_the_stop_button(bare, monkeypatch):
    """The take ended with the button in the overlay: `hotkey_up` comes once
    all keys are up, also while no recording runs any more."""
    down = {0x11, 0x20}   # Ctrl and Space
    user32 = types.SimpleNamespace(GetAsyncKeyState=lambda vk: 0x8000 if vk in down else 0)
    monkeypatch.setattr(backend.ctypes, "windll", types.SimpleNamespace(user32=user32), raising=False)
    monkeypatch.setattr(backend.sys, "platform", "win32")
    bare._running = True
    bare.recorder = None
    bare.handle_watch_hotkey_up("ctrl+space")
    time.sleep(0.05)
    down.discard(0x20)
    time.sleep(0.05)
    assert bare.send.kinds() == []
    down.clear()
    for _ in range(100):
        if bare.send.kinds():
            break
        time.sleep(0.01)
    assert bare.send.kinds() == ["hotkey_up"]


@needs_backend
def test_a_hotkey_it_cannot_watch_says_nothing(bare, monkeypatch):
    monkeypatch.setattr(backend.sys, "platform", "linux")
    bare._running = True
    bare.handle_watch_hotkey_up("ctrl+space")
    assert bare.send.kinds() == []
