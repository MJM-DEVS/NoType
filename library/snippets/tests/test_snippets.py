import datetime
import importlib.util
import os

HERE = os.path.dirname(os.path.abspath(__file__))
spec = importlib.util.spec_from_file_location("library_snippets", os.path.join(HERE, "..", "backend", "snippets.py"))
snippets = importlib.util.module_from_spec(spec)
spec.loader.exec_module(snippets)

NOW = datetime.datetime(2026, 12, 22, 14, 5)
SIGNATURE = "Viele Grüße\nMaria Muster"


def make(*entries, lang="de"):
    return snippets.Snippets(list(entries), lang)


def test_a_phrase_in_a_sentence():
    s = make(("meine Mailadresse", "maria@example.com"))
    assert s.apply("Schreib mir an meine Mailadresse, danke.") == "Schreib mir an maria@example.com, danke."


def test_however_it_was_written():
    s = make(("Kalender Link", "https://example.com/termin"))
    for spoken in ("Kalenderlink", "kalender-link", "Kalender Link", "KALENDER LINK"):
        assert s.apply(f"Hier ist mein {spoken} für dich.") == "Hier ist mein https://example.com/termin für dich."


def test_alone_it_drops_the_full_stop():
    s = make(("Signatur", SIGNATURE), ("Slogan", "Alles lokal"))
    assert s.apply("Signatur.") == SIGNATURE
    assert s.apply("Slogan.") == "Alles lokal"


def test_the_full_stop_at_the_end():
    s = make(("meine Signatur", SIGNATURE), ("meine Seite", "example.com"), ("mein Satz", "Bis dann!"),
             ("mein Ort", "Bad Homburg"))
    assert s.apply("Bis morgen. Meine Signatur.") == "Bis morgen. " + SIGNATURE
    assert s.apply("Schau auf meine Seite.") == "Schau auf example.com"
    assert s.apply("Danke, mein Satz.") == "Danke, Bis dann!"
    assert s.apply("Ich wohne in mein Ort.") == "Ich wohne in Bad Homburg."


def test_only_whole_words():
    s = make(("Uhr", "Armbanduhr"))
    assert s.apply("Die Uhrzeit und der Aufruhr.") == "Die Uhrzeit und der Aufruhr."
    assert s.apply("Die Uhr tickt.") == "Die Armbanduhr tickt."


def test_the_longest_phrase_wins_and_nothing_is_replaced_twice():
    s = make(("Signatur", "kurz"), ("lange Signatur", "lang mit Signatur"))
    assert s.apply("Hier die lange Signatur und die Signatur dazu.") == "Hier die lang mit Signatur und die kurz dazu."


def test_placeholders():
    assert snippets.fill("Stand {datum}, {uhrzeit}, {Wochentag}", "de", NOW) == "Stand 22.12.2026, 14:05, Dienstag"
    assert snippets.fill("As of {date}, {weekday}", "en", NOW) == "As of December 22, 2026, Tuesday"
    assert snippets.fill("{name} bleibt", "de", NOW) == "{name} bleibt"


def test_special_characters_stay_what_they_are():
    s = make(("C++ Vorlage", r"\1 {x} $&"), ("(Klammer)", "ok"))
    assert s.apply("Nimm die C++ Vorlage hier") == r"Nimm die \1 {x} $& hier"


def test_broken_entries_do_no_harm():
    assert snippets.entries_of(None) == []
    assert snippets.entries_of([{"say": "", "text": "x"}, {"say": "a"}, "nope", {"say": "...", "text": "x"},
                                {"say": " ok ", "text": "y"}]) == [("ok", "y")]
    assert make().apply("Nichts zu tun.") == "Nichts zu tun."


def test_the_extension_follows_the_settings():
    class Host:
        config = {"snippets_list": []}
        lang = staticmethod(lambda: "de")
    e = snippets.activate(Host)
    assert e.text("Signatur.", {}) == "Signatur."
    Host.config["snippets_list"] = [{"say": "Signatur", "text": SIGNATURE}]
    e.config_changed()
    assert e.text("Signatur.", {}) == SIGNATURE
