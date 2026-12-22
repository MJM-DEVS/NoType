"""The diagnostics the speech engine process writes to notype.log at every
start: enough to tell why a model doesn't load on a machine nobody here can
look at, and nothing personal (no host or user name, no paths)."""

import getpass
import os
import platform
import re
import sys
import types

from transcribe_worker import engine_info, format_info, scrub_home, system_info, warm_vad

SYSTEM_KEYS = {"os", "arch", "python", "cpu_threads", "avx", "avx2", "avx512", "ram_gb"}


def personal_values():
    """What must not end up in the log (where long enough to search for)."""
    values = [platform.node(), os.path.expanduser("~")]
    try:
        values.append(getpass.getuser())
    except Exception:
        pass
    return [v for v in values if v and len(v) >= 4]


def test_system_info_says_what_runs_where():
    info = system_info()
    assert {"os", "arch", "python", "cpu_threads"} <= set(info)
    assert info["python"] == platform.python_version()
    assert info["cpu_threads"] == os.cpu_count()
    if sys.platform.startswith("linux"):
        assert isinstance(info["avx"], bool) and isinstance(info["avx2"], bool)
        assert info["ram_gb"] > 0


def test_system_info_has_nothing_personal():
    info = system_info()
    assert set(info) <= SYSTEM_KEYS   # no host name, user name or folder
    text = format_info(info)
    for value in personal_values():
        assert value not in text


def fake_ctranslate2(cuda_devices=0, error=None):
    def count():
        if error:
            raise error
        return cuda_devices

    types_by_device = {"cpu": {"int8", "float32", "int8_float32", "int16"},
                       "cuda": {"float16", "int8_float16", "int8", "float32"}}
    return types.SimpleNamespace(__version__="4.5.0", get_cuda_device_count=count,
                                 get_supported_compute_types=lambda device: types_by_device[device])


def test_engine_info_on_a_machine_without_cuda(monkeypatch):
    monkeypatch.setitem(sys.modules, "ctranslate2", fake_ctranslate2())
    info = engine_info()
    assert info["ctranslate2"] == "4.5.0"
    assert info["cuda_devices"] == 0
    assert info["cpu_types"] == "float32/int16/int8/int8_float32"
    assert "cuda_types" not in info


def test_engine_info_with_a_gpu_lists_its_compute_types(monkeypatch):
    monkeypatch.setitem(sys.modules, "ctranslate2", fake_ctranslate2(cuda_devices=1))
    info = engine_info()
    assert info["cuda_types"] == "float16/float32/int8/int8_float16"


def test_engine_info_for_the_processor_leaves_cuda_alone(monkeypatch):
    # The CPU process is the fallback for a CUDA start that hung: asking for
    # CUDA devices there could hang it as well.
    def hangs():
        raise AssertionError("CUDA was asked")

    fake = fake_ctranslate2()
    fake.get_cuda_device_count = hangs
    monkeypatch.setitem(sys.modules, "ctranslate2", fake)
    info = engine_info("cpu")
    assert info["cuda_devices"] == "not checked"
    assert info["cpu_types"] == "float32/int16/int8/int8_float32"


def test_engine_info_when_ctranslate2_does_not_load(monkeypatch):
    # A missing DLL: the reason is in the log before anything else fails.
    monkeypatch.setitem(sys.modules, "ctranslate2", None)
    info = engine_info()
    assert re.match(r"unavailable \((ModuleNotFound|Import)Error: ", info["ctranslate2"])
    assert "faster_whisper" in info


def test_engine_info_keeps_the_home_folder_out(monkeypatch):
    home = os.path.expanduser("~")
    error = OSError(f"cannot load {home}/AppData/Local/NoType/cudart64_12.dll")
    monkeypatch.setitem(sys.modules, "ctranslate2", fake_ctranslate2(error=error))
    info = engine_info()
    assert home not in format_info(info)
    assert "~/AppData/Local/NoType/cudart64_12.dll" in info["cuda_devices"]


def test_a_failed_cuda_query_is_no_missing_ctranslate2(monkeypatch):
    # No NVIDIA driver, or a CUDA DLL that does not load: CTranslate2 is
    # there and the model runs on the processor. The log must not read like
    # a broken install ("ctranslate2=unavailable"), and still list what the
    # processor can do.
    error = RuntimeError("CUDA driver version is insufficient for CUDA runtime version")
    monkeypatch.setitem(sys.modules, "ctranslate2", fake_ctranslate2(error=error))
    info = engine_info()
    assert info["ctranslate2"] == "4.5.0"
    assert info["cuda_devices"] == ("error (RuntimeError: CUDA driver version is insufficient "
                                    "for CUDA runtime version)")
    assert info["cpu_types"] == "float32/int16/int8/int8_float32"
    assert "cuda_types" not in info


def test_scrub_home_in_both_spellings(monkeypatch):
    monkeypatch.setattr(os.path, "expanduser", lambda path: r"C:\Users\Max")
    assert scrub_home(r"C:\Users\Max\.cache\model.bin") == r"~\.cache\model.bin"
    assert scrub_home("c:/users/max/.cache/model.bin") == "~/.cache/model.bin"
    assert scrub_home(r"D:\Models\small") == r"D:\Models\small"
    assert scrub_home(OSError("no file")) == "no file"
    # How Windows OSErrors print their file name: repr, backslashes doubled.
    error = PermissionError(13, "in use", r"C:\Users\Max\.cache\x.incomplete")
    assert "Max" in str(error)
    assert scrub_home(error) == r"[Errno 13] in use: '~\\.cache\\x.incomplete'"


def test_scrub_home_without_a_usable_home(monkeypatch):
    for home in ("", "~", "/"):
        monkeypatch.setattr(os.path, "expanduser", lambda path, home=home: home)
        assert scrub_home("/models/small") == "/models/small"


def test_format_info_reads_as_one_line():
    assert format_info({"os": "Windows 10", "avx": True, "avx2": False, "cuda_devices": 0}) == \
        "os=Windows 10, avx=yes, avx2=no, cuda_devices=0"


def test_every_worker_log_line_leaves_the_home_folder_out(monkeypatch):
    """Not only the diagnostics: warnings with an exception in them and
    tracebacks (exc_info) carry paths below the home folder, too."""
    import logging
    from transcribe_worker import _LogToParent
    monkeypatch.setattr(os.path, "expanduser", lambda path: r"C:\Users\Max")
    sent = []
    handler = _LogToParent(sent.append)
    handler.setFormatter(logging.Formatter("%(message)s"))
    try:
        raise PermissionError(13, "in use", r"C:\Users\Max\.cache\huggingface\hub\blobs\x.incomplete")
    except PermissionError as e:
        record = logging.LogRecord("NoType.Transcriber", logging.WARNING, __file__, 1,
                                   f"Download: a file is in use: {e}", None, sys.exc_info())
    handler.emit(record)
    assert "Max" not in sent[0]["msg"]
    assert r"in use: '~\\.cache\\huggingface" in sent[0]["msg"]
    assert "Traceback" in sent[0]["msg"]


def test_native_crash_reports_leave_the_home_folder_out(monkeypatch, caplog):
    import logging
    import speech_engine
    monkeypatch.setattr(os.path, "expanduser", lambda path: r"C:\Users\Max")
    worker = speech_engine._Worker.__new__(speech_engine._Worker)
    worker.proc = types.SimpleNamespace(stderr=[
        b'  File "C:\\Users\\Max\\AppData\\Local\\Programs\\NoType\\x.py", line 1\n', b"\n"])
    with caplog.at_level(logging.WARNING, logger="NoType.Engine"):
        worker._read_stderr()
    lines = [r.getMessage() for r in caplog.records]
    assert lines == [r'Speech engine:   File "~\AppData\Local\Programs\NoType\x.py", line 1']


# ── The VAD (onnxruntime): loaded with the model, not at the first dictation ──

def test_engine_info_names_the_onnxruntime(monkeypatch):
    monkeypatch.setitem(sys.modules, "ctranslate2", fake_ctranslate2())
    monkeypatch.setitem(sys.modules, "onnxruntime", types.SimpleNamespace(__version__="1.20.1"))
    assert engine_info()["onnxruntime"] == "1.20.1"
    monkeypatch.setitem(sys.modules, "onnxruntime", None)   # its DLL does not load
    assert re.match(r"unavailable \((ModuleNotFound|Import)Error: ", engine_info()["onnxruntime"])


def test_warm_vad_loads_the_vad_model(monkeypatch):
    import faster_whisper.vad
    calls = []
    monkeypatch.setattr(faster_whisper.vad, "get_vad_model", lambda: calls.append(1), raising=False)
    warm_vad()
    assert calls == [1]
    monkeypatch.delattr(faster_whisper.vad, "get_vad_model")
    warm_vad()   # a faster-whisper without it: nothing to warm


WORKER_DRIVER = r"""
import os, sys, types
sys.path.insert(0, sys.argv[1])
model_dir = sys.argv[2]
open(os.path.join(model_dir, "model.bin"), "wb").close()
ct2 = types.ModuleType("ctranslate2")
ct2.__version__ = "4.5.0"
ct2.get_cuda_device_count = lambda: 0
ct2.get_supported_compute_types = lambda device: {"int8", "float32"}
sys.modules["ctranslate2"] = ct2

class WhisperModel:
    def __init__(self, source, device, compute_type):
        pass

def get_vad_model():
    # What faster-whisper raises when onnxruntime does not import.
    raise RuntimeError("Applying the VAD filter requires the onnxruntime package")

fw = types.ModuleType("faster_whisper")
fw.WhisperModel = WhisperModel
fw.utils = types.ModuleType("faster_whisper.utils")
fw.utils.download_model = lambda repo, local_files_only=False: model_dir
fw.vad = types.ModuleType("faster_whisper.vad")
fw.vad.get_vad_model = get_vad_model
sys.modules.update({"faster_whisper": fw, "faster_whisper.utils": fw.utils,
                    "faster_whisper.vad": fw.vad, "onnxruntime": None})
import transcribe_worker
transcribe_worker.main()
"""


def test_a_vad_that_does_not_load_fails_the_load(tmp_path):
    """A real worker process: the model loads, the VAD does not. Before, it
    said "ready" and then failed every dictation; now the load fails with a
    reason that reads as a broken install (runtime)."""
    import subprocess
    from speech_engine import load_failure_code
    from transcribe_worker import read_frame, write_frame

    repo = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    proc = subprocess.Popen([sys.executable, "-c", WORKER_DRIVER, repo, str(tmp_path)],
                            stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                            stderr=subprocess.DEVNULL)
    try:
        write_frame(proc.stdin, {"t": "init", "model_size": "small", "device": "auto",
                                 "compute_type": "auto"})
        messages = []
        while True:
            msg = read_frame(proc.stdout)
            if msg is None:
                break
            messages.append(msg)
            if msg["t"] in ("ready", "load_failed"):
                break
    finally:
        proc.kill()
        proc.wait(timeout=10)
    logs = [m["msg"] for m in messages if m["t"] == "log"]
    assert any("onnxruntime=unavailable" in line for line in logs)
    end = messages[-1]
    assert end["t"] == "load_failed"
    assert end["device"] == "cpu" and end["compute_type"] == "int8"
    assert load_failure_code(end["error"]) == "runtime"
