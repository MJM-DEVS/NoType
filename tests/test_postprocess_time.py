"""The AI cleanup's time budget: it grows with the text, and a text that can't
be done in time isn't waited for."""

import time

import pytest

import postprocess


@pytest.fixture(autouse=True)
def nothing_measured(monkeypatch):
    monkeypatch.setattr(postprocess, "_llm_speed", (0.0, "", 0.0))


def test_a_long_dictation_gets_more_time():
    assert postprocess._llm_budget(50, "m") == postprocess.LLM_TIMEOUT_S
    assert postprocess._llm_budget(600, "m") == pytest.approx(5.5)
    assert postprocess._llm_budget(20_000, "m") == postprocess.LLM_TIMEOUT_MAX_S


def test_what_cannot_be_done_in_time_is_not_started(monkeypatch):
    calls = []
    text = "Das ist ein ganz normaler Satz mit ein paar Wörtern. " * 100
    monkeypatch.setattr(postprocess, "_chat", lambda payload, timeout: calls.append(timeout))
    monkeypatch.setattr(postprocess, "_llm_speed", (time.monotonic(), "m", 370.0))
    assert postprocess._llm_clean(text, "m") is None and not calls
    # Another model, or a measurement from long ago, says nothing.
    assert postprocess._llm_budget(len(text), "other") > 0
    monkeypatch.setattr(postprocess, "_llm_speed", (time.monotonic() - 3600, "m", 370.0))
    assert postprocess._llm_budget(len(text), "m") > 0


def test_every_answer_measures_the_speed(monkeypatch):
    text = "Das ist ein ganz normaler Satz mit ein paar Wörtern. " * 4
    monkeypatch.setattr(postprocess, "_chat",
                        lambda payload, timeout: time.sleep(0.05) or {"message": {"content": text}})
    assert postprocess._llm_clean(text, "m") == text
    _, model, speed = postprocess._llm_speed
    assert model == "m" and 500 < speed < 5000
