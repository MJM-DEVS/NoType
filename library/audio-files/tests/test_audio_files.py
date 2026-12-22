import importlib.util
import json
import os
import time
import wave

import numpy as np
import pytest

HERE = os.path.dirname(os.path.abspath(__file__))
spec = importlib.util.spec_from_file_location("library_audio_files",
                                              os.path.join(HERE, "..", "backend", "audio_files.py"))
af = importlib.util.module_from_spec(spec)
spec.loader.exec_module(af)


def tone(seconds, rate=16000, level=0.2):
    t = np.arange(int(seconds * rate)) / rate
    return (np.sin(2 * np.pi * 220 * t) * level).astype(np.float32)


def write(path, audio, rate=16000, channels=1):
    with wave.open(str(path), "wb") as f:
        f.setnchannels(channels)
        f.setsampwidth(2)
        f.setframerate(rate)
        data = np.repeat(audio, channels) if channels > 1 else audio
        f.writeframes((data * 32767).astype("<i2").tobytes())
    return str(path)


class Engine:
    """Says how much it heard. `busy`: how often it is taken before."""

    def __init__(self, busy=0, fail=0):
        self.busy, self.fail, self.heard = busy, fail, []
        self.ready = True

    def idle(self):
        return self.ready

    def when_idle(self, audio, opts):
        if self.busy:
            self.busy -= 1
            return None
        if self.fail:
            self.fail -= 1
            raise RuntimeError("engine")
        self.heard.append(len(audio))
        return {"segments": [(0.0, len(audio) / af.RATE, f" teil {len(self.heard)}")], "language": "de"}


@pytest.fixture
def make(tmp_path, monkeypatch):
    monkeypatch.setattr(af.time, "sleep", lambda s, real=time.sleep: real(min(s, 0.005)))
    running = []

    def go(engine=None, start=True):
        sent = []
        files = af.AudioFiles(lambda t, d: sent.append((t, d)), engine or Engine(), dict,
                              lambda text: text.replace("teil", "Teil"), str(tmp_path / "store"))
        files.sent = sent
        running.append(files)
        if start:
            files.start()
        return files
    yield go
    for files in running:
        files.shutdown()
        if files._thread:
            files._thread.join(5)


def until(check, seconds=10):
    end = time.monotonic() + seconds
    while time.monotonic() < end:
        if check():
            return True
        time.sleep(0.01)
    return False


def last(files):
    return [d for t, d in files.sent if t == "files_item"][-1]


def test_any_rate_and_channels_become_16k_mono(tmp_path):
    path = write(tmp_path / "a.wav", tone(2, 44100), 44100, channels=2)
    seconds, source = af.blocks(path)
    audio = np.concatenate(list(source))
    assert abs(seconds - 2) < 0.05 and abs(len(audio) - 32000) < 200
    assert 0.15 < np.max(np.abs(audio)) < 0.35      # two equal channels add up a little


def test_pieces_are_cut_in_the_pause_and_lose_nothing():
    audio = tone(130)
    audio[50 * 16000:51 * 16000] = 0
    got = list(af.pieces(iter(np.array_split(audio, 977))))
    assert 50 * 16000 < len(got[0][0]) < 51 * 16000
    assert all(len(a) <= af.PIECE for a, _ in got)
    assert np.array_equal(np.concatenate([a for a, _ in got]), audio)
    assert got[-1][1] == len(audio)
    rest = list(af.pieces(iter(np.array_split(audio, 977)), skip=got[0][1]))
    assert np.array_equal(rest[0][0], got[1][0]) and rest[-1][1] == len(audio)


def test_a_file_from_start_to_end(tmp_path, make):
    files = make()
    files.handle("files_add", {"paths": [write(tmp_path / "Sprachnachricht.wav", tone(70))]})
    assert until(lambda: any(t == "files_item" and d["state"] == "done" for t, d in files.sent))
    done = last(files)
    assert done["name"] == "Sprachnachricht.wav" and done["language"] == "de"
    assert abs(done["seconds"] - 70) < 0.1 and done["start"] == "Teil 1 Teil 2"
    files.handle("files_get", {"id": done["id"]})
    segments = files.sent[-1][1]["segments"]
    assert segments[0][0] == 0 and segments[1][0] == segments[0][1] and abs(segments[1][1] - 70) < 0.1


def test_a_dictation_goes_first(tmp_path, make):
    engine = Engine(busy=3)
    files = make(engine)
    files.dictation(True)
    files.add([write(tmp_path / "a.wav", tone(2))])
    time.sleep(0.1)
    assert not engine.heard and engine.busy == 3
    files.dictation(False)
    assert not engine.heard
    files.dictation_done()
    assert until(lambda: engine.heard)


def test_it_goes_on_where_it_was(tmp_path, make):
    path = write(tmp_path / "a.wav", tone(130))
    first = make(start=False)
    first.add([path])
    item = next(iter(first._items.values()))
    item.update(state="running", pos=60 * af.RATE, segments=[[0, 60, "Schon da"]])
    first.store.save(item)
    engine = Engine()
    again = make(engine)
    assert until(lambda: [d for t, d in again.sent if t == "files_item" and d["state"] == "done"])
    assert sum(engine.heard) == 70 * af.RATE
    assert last(again)["start"].startswith("Schon da Teil 1")


@pytest.mark.parametrize("content,error", [(b"not audio at all" * 50, "audio"), (None, "gone")])
def test_what_can_not_be_read(tmp_path, make, content, error):
    path = tmp_path / "kaputt.mp3"
    if content:
        path.write_bytes(content)
    files = make()
    files.add([str(path)])
    assert until(lambda: any(t == "files_item" and d["state"] == "failed" for t, d in files.sent))
    assert last(files)["error"] == error


def test_the_engine_gets_three_tries_then_a_new_one_by_hand(tmp_path, make):
    engine = Engine(fail=3)
    files = make(engine)
    files.add([write(tmp_path / "a.wav", tone(2))])
    assert until(lambda: any(t == "files_item" and d["state"] == "failed" for t, d in files.sent))
    assert last(files)["error"] == "engine"
    files.retry(last(files)["id"])
    assert until(lambda: last(files)["state"] == "done")


def test_removing_stops_and_deletes(tmp_path, make):
    engine = Engine()
    engine.ready = False
    files = make(engine)
    files.add([write(tmp_path / "a.wav", tone(2))])
    assert until(lambda: any(t == "files_item" and d["state"] == "running" for t, d in files.sent))
    files.remove(last(files)["id"])
    engine.ready = True
    time.sleep(0.1)
    assert not engine.heard and not os.listdir(files.store.folder)
    assert files.sent[-1] == ("files_items", {"items": []})


def test_silence_is_no_text(tmp_path, make):
    engine = Engine()
    files = make(engine)
    files.add([write(tmp_path / "a.wav", np.zeros(32000, np.float32))])
    assert until(lambda: any(t == "files_item" and d["state"] == "done" for t, d in files.sent))
    assert not engine.heard and last(files)["start"] == ""


def test_a_damaged_transcript_is_left_out(tmp_path, make):
    files = make(start=False)
    os.makedirs(files.store.folder)
    for name, content in (("0123456789ab.json", "{"), ("0123456789ac.json", json.dumps({"id": "x"})), ("notes.txt", "")):
        with open(os.path.join(files.store.folder, name), "w") as f:
            f.write(content)
    assert files.store.load() == []
    with pytest.raises(ValueError):
        files.store.delete("../../settings")
