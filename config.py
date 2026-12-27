"""
NoType – Configuration Management
Loads and saves user settings from/to %APPDATA%/NoType/settings.json (Windows)
or ~/.config/notype/settings.json elsewhere. Falls back to the script directory
in dev/portable mode.

The user-data directory matches what Electron writes via `app.getPath('userData')`,
so backend and frontend share one settings file.
"""

import codecs
import json
import os
import shutil
import time

APP_NAME = "NoType"
# os.replace() onto a file a virus scanner, the search indexer or a sync
# client has open fails on Windows for a moment (PermissionError); waits
# between the tries, in seconds.
REPLACE_RETRY_DELAYS = (0.05, 0.1, 0.2, 0.4, 0.8)


def _user_data_dir() -> str:
    """%APPDATA%/NoType on Windows, ~/.config/NoType elsewhere."""
    appdata = os.environ.get("APPDATA")  # Windows
    if appdata:
        return os.path.join(appdata, APP_NAME)
    xdg = os.environ.get("XDG_CONFIG_HOME") or os.path.join(os.path.expanduser("~"), ".config")
    return os.path.join(xdg, APP_NAME)


CONFIG_DIR = _user_data_dir()
os.makedirs(CONFIG_DIR, exist_ok=True)
CONFIG_FILE = os.path.join(CONFIG_DIR, "settings.json")


def _migrate_from_legacy_path() -> None:
    """One-shot: copy a pre-existing settings.json from older locations
    (script directory, PyInstaller _internal/) into the new user-data dir."""
    if os.path.exists(CONFIG_FILE):
        return
    here = os.path.dirname(os.path.abspath(__file__))
    candidates = [
        os.path.join(here, "settings.json"),
        os.path.join(os.path.dirname(here), "settings.json"),  # one level up
    ]
    for src in candidates:
        if os.path.exists(src):
            try:
                shutil.copy(src, CONFIG_FILE)
                return
            except Exception:
                pass


_migrate_from_legacy_path()

DEFAULT_CONFIG = {
    "language": "de",  # any Whisper language code – the UI offers all 99
    # "languages": [{"code": "de", "share": 80}, …] – the languages the user
    # speaks; not defaulted, a config without it reads as `language` at 100 %
    "app_language": "de",  # UI language: de | en
    "model_size": "small",
    "hotkey": "ctrl+shift+space",
    "mode": "hold_to_speak",  # "hold_to_speak" or "press_to_speak"
    "autostart": False,
    "update_check": True,            # ask GitHub for a newer release (Electron side)
    "auto_language_detect": True,    # also recognize languages outside `languages`
    "spoken_punctuation": True,      # "Fragezeichen", "neue Zeile" … become characters
    "overlay_enabled": True,
    "overlay_style": "pill",         # pill | chip | pulseline | cursor | vu | amoled | matrix | island | halo | line | neon | radio | polly | buddy | slime | dragon | mimic (retired ids are migrated by the Electron app)
    "overlay_position": "bottom",    # bottom | top | center – applies to every style
    "overlay_accent": "mint",        # mint | mono | aurora | blue | violet | red | amber | custom
    "overlay_color": "#ff5c8a",      # the color for "custom", as #rrggbb
    "overlay_size": "normal",        # small | normal | large
    "overlay_radio_case": "auto",    # the Radio style: auto | walnut | white (auto: black in the dark design, white in Frosted Light)
    "overlay_sounds": True,          # start/stop chimes
    "initial_prompt": "",            # custom-vocab bias for Whisper
    "dictionary": [],                # learned corrections [{"from": heard, "to": meant}]
    "learn_corrections": True,       # offer fixes typed right after a dictation
    "keep_dictations": True,         # keep dictations for 30 days (main window); off: nothing on disk
    "command_enabled": True,         # command mode: rewrite the selection by voice
    "command_hotkey": "ctrl+alt+space",
    "agent_enabled": False,          # agent hotkey: POST the dictation to agent_url instead of typing it
    "agent_hotkey": "ctrl+shift+alt+space",
    "agent_url": "",
    "agent_token": "",               # sent as "Authorization: Bearer …" when set
    "agent_send_context": True,      # include app name + window title in the request
    "cleanup_mode": "fast",          # off | fast (rules) | ai (local LLM via Ollama)
    "llm_model": "qwen3:4b-instruct",  # Ollama model for cleanup_mode="ai"
    "llm_min_words": 8,              # below this, "ai" mode uses rules only (latency)
    "insert_method": "auto",         # auto (Ctrl+V, fallback typing) | type
    "mic_device_name": None,         # input device by name, None = system default (replaces mic_device_index)
    "mic_keep_ready": True,          # keep the mic opened (not recording) between dictations: starts at once
    "mute_while_dictating": False,   # mute the speakers while recording
    "ai_context": True,              # copies around a dictation into an AI app/terminal go along
    "live_preview_enabled": True,    # rolling transcript in the overlay while recording
    "rescue_audio": True,            # keep a copy on disk until a dictation came out as text
    "success_toast": False,          # popup after successful dictation (errors always show)
    "gpu_safe_mode": False,          # disable HW acceleration (flaky-driver escape hatch)
    "extensions_library": [],        # ids of the extensions switched on from the library that comes with NoType
    "extensions_off": [],            # ids of installed extensions that stay unloaded
    "first_run_complete": False,
}

_config = None


def decode_settings(raw: bytes) -> str:
    """The text of settings.json. NoType writes UTF-8, but a file edited by
    hand can come back with a BOM (Notepad), as UTF-16 (PowerShell's `>` and
    Out-File) or in the ANSI code page (Set-Content in Windows PowerShell),
    read as cp1252, the Western European one. Raises ValueError for UTF-16
    of odd length (broken). electron/lib/settings-decode.js decodes the same."""
    if raw.startswith((codecs.BOM_UTF16_LE, codecs.BOM_UTF16_BE)):
        return raw.decode("utf-16")
    try:
        return raw.decode("utf-8-sig")
    except UnicodeDecodeError:
        return raw.decode("cp1252", errors="replace")


def _replace(src: str, dst: str) -> None:
    """os.replace(), tried again while Windows says the target is in use."""
    for delay in REPLACE_RETRY_DELAYS:
        try:
            os.replace(src, dst)
            return
        except PermissionError:
            time.sleep(delay)
    os.replace(src, dst)


def load_config() -> dict:
    """Load config from file, falling back to rolling backups on corruption."""
    global _config

    def _try_read(path: str):
        """The settings in `path`; None when the file is broken, False when it
        can't be read (still locked after a few tries: a virus scanner or a
        sync client has it open)."""
        for delay in (*REPLACE_RETRY_DELAYS, None):
            try:
                with open(path, "rb") as f:
                    raw = f.read()
                break
            except PermissionError:
                if delay is None:
                    return False
                time.sleep(delay)
            except OSError:
                return False
        try:
            data = json.loads(decode_settings(raw))
        except ValueError:
            return None
        return data if isinstance(data, dict) and "hotkey" in data else None

    candidates = [
        CONFIG_FILE,
        CONFIG_FILE + ".bak1",
        CONFIG_FILE + ".bak2",
        CONFIG_FILE + ".bak3",
        CONFIG_FILE + ".bak",   # legacy single-backup name
    ]
    promote = True
    for path in candidates:
        if not os.path.exists(path):
            continue
        data = _try_read(path)
        if data is False and path == CONFIG_FILE:
            # Locked, not broken: a backup helps for now, but must not
            # overwrite the newer file.
            promote = False
        if isinstance(data, dict):
            if path != CONFIG_FILE and promote:
                # main file was bad – promote the recovered backup
                try:
                    shutil.copy(path, CONFIG_FILE)
                except Exception:
                    pass
            _config = {**DEFAULT_CONFIG, **data}
            return _config

    _config = DEFAULT_CONFIG.copy()
    return _config


def save_config(config: dict) -> None:
    """Save config dict to settings.json atomically with 3 rolling backups.

    Sequence:
      1. write to settings.json.tmp + fsync
      2. rotate backups (.bak2 -> .bak3, .bak1 -> .bak2, current -> .bak1)
      3. atomic rename .tmp -> settings.json

    Even with a power-loss between steps you keep up to 3 previous-known-good
    generations under settings.json.bak1/.bak2/.bak3. The atomic rename in
    step 3 means settings.json itself is never half-written.
    """
    global _config
    _config = config

    # Not settings.json.tmp: Electron writes that one, and while _replace()
    # waits for a locked target the two could take each other's file.
    tmp = f"{CONFIG_FILE}.{os.getpid()}.tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(config, f, indent=2, ensure_ascii=False)
        f.flush()
        try:
            os.fsync(f.fileno())
        except Exception:
            pass

    # Rotate backups: .bak2 -> .bak3, .bak1 -> .bak2, current -> .bak1
    try:
        bak1 = CONFIG_FILE + ".bak1"
        bak2 = CONFIG_FILE + ".bak2"
        bak3 = CONFIG_FILE + ".bak3"
        if os.path.exists(bak2):
            shutil.copy(bak2, bak3)
        if os.path.exists(bak1):
            shutil.copy(bak1, bak2)
        if os.path.exists(CONFIG_FILE):
            shutil.copy(CONFIG_FILE, bak1)
    except Exception:
        pass  # backup failure must not block the actual save

    try:
        _replace(tmp, CONFIG_FILE)
    except OSError:
        try:
            os.remove(tmp)
        except OSError:
            pass
        raise


def _try_restore_from_backup():
    """If settings.json is missing or empty, try the rolling backups."""
    for suffix in (".bak1", ".bak2", ".bak3", ".bak"):
        candidate = CONFIG_FILE + suffix
        if os.path.exists(candidate) and os.path.getsize(candidate) > 10:
            try:
                shutil.copy(candidate, CONFIG_FILE)
                return True
            except Exception:
                continue
    return False


def get_config() -> dict:
    """Get current config, loading if necessary."""
    if _config is None:
        return load_config()
    return _config


def update_config(**kwargs) -> dict:
    """Update specific config values and save."""
    config = get_config()
    config.update(kwargs)
    save_config(config)
    return config


def is_first_run() -> bool:
    """Check if this is the first time the app is launched."""
    config = get_config()
    return not config.get("first_run_complete", False)
