"""
NoType – the microphone for the next dictation, opened ahead.

Opening a microphone takes Windows 200 to 500 ms, a USB one after a pause up
to a second. Starting one that is already open takes 40 ms. So NoType keeps
the microphone of the last dictation open but stopped: nothing is captured,
Windows doesn't show it as "in use" (checked on Windows 11: the taskbar icon
comes with the start, not with the opening), and the next hotkey only has to
start it.

An open microphone belongs to one device. Before it is used, the devices
Windows knows are compared with those from when it was opened: another default,
a headset plugged in or out, and it is opened anew. Bluetooth headsets are
never kept open, that could hold them in their call mode, where music sounds
like a phone.
"""

import logging
import sys
import threading

from audio_recorder import MicStream, find_input_device, name_key, refresh_devices

logger = logging.getLogger("NoType.MicReady")

_CAPTURE_KEY = r"SOFTWARE\Microsoft\Windows\CurrentVersion\MMDevices\Audio\Capture"
_DESCRIPTION = "{a45c254e-df1c-4efd-8020-67d146a850e0},2"    # "Mikrofon"
_ENUMERATOR = "{a45c254e-df1c-4efd-8020-67d146a850e0},24"    # "USB", "BTHHFENUM"
_INTERFACE = "{b3f8fa53-0004-438e-9003-51a46e139bfc},6"      # "Auna Mic CM900"
_ACTIVE = 1


def _active_microphones() -> dict:
    """{endpoint guid: (name, is Bluetooth)} of the microphones that can
    record right now, as Windows keeps them in the registry."""
    import winreg
    found = {}
    with winreg.OpenKey(winreg.HKEY_LOCAL_MACHINE, _CAPTURE_KEY) as root:
        for i in range(winreg.QueryInfoKey(root)[0]):
            guid = winreg.EnumKey(root, i)
            with winreg.OpenKey(root, guid) as key:
                if winreg.QueryValueEx(key, "DeviceState")[0] != _ACTIVE:
                    continue

            def prop(name):
                try:
                    with winreg.OpenKey(root, guid + r"\Properties") as key:
                        return str(winreg.QueryValueEx(key, name)[0])
                except OSError:
                    return ""

            interface = prop(_INTERFACE)
            bluetooth = (prop(_ENUMERATOR).upper().startswith("BTH")
                         or "bluetooth" in interface.lower())
            found[guid.lower()] = (f"{prop(_DESCRIPTION)} ({interface})", bluetooth)
    return found


def _default_microphone() -> str:
    """Endpoint guid of the Windows default microphone, "" when there is none."""
    import comtypes
    from output_mute import E_CAPTURE, E_CONSOLE, _interfaces
    try:
        comtypes.CoInitializeEx(comtypes.COINIT_MULTITHREADED)
    except OSError:
        pass  # this thread already has an apartment
    i = _interfaces()
    devices = comtypes.CoCreateInstance(i["clsid"], i["IMMDeviceEnumerator"],
                                        comtypes.CLSCTX_INPROC_SERVER)
    try:
        # "{0.0.1.00000000}.{guid}"
        return (devices.GetDefaultAudioEndpoint(E_CAPTURE, E_CONSOLE).GetId() or "").split(".")[-1].lower()
    except comtypes.COMError:
        return ""


def snapshot():
    """The microphones as they are now: (default, {guid: (name, bluetooth)}).
    None when Windows doesn't say; then nothing is kept open."""
    if not sys.platform.startswith("win"):
        return None
    try:
        return _default_microphone(), _active_microphones()
    except Exception as e:
        logger.debug(f"Reading the microphones failed: {e}")
        return None


def may_stay_open(devices, name) -> bool:
    """Whether the microphone a dictation would use (`name`, or the default)
    may be kept open. Only one we can point at and that isn't Bluetooth."""
    if not devices:
        return False
    default, active = devices
    if name:
        key = name_key(name)
        for full, bluetooth in active.values():
            short, long = sorted((name_key(full), key), key=len)
            # MME cuts names off at 31 characters.
            if short == long or (len(short) >= 20 and long.startswith(short)):
                return not bluetooth
        # Not there: the recording falls back to the default.
    entry = active.get(default)
    return bool(entry) and not entry[1]


class ReadyMic:
    """Hands out an opened microphone for a recording and takes it back.

    `lock` covers everything PortAudio does with devices: a rescan ends the
    library, and with it every stream that is open at that moment."""

    def __init__(self, wanted, enabled, look=snapshot, open_stream=MicStream,
                 find=find_input_device, rescan=refresh_devices):
        """`wanted()`: name of the chosen microphone or None, `enabled()`:
        whether one may be kept open at all. The rest is for the tests."""
        self.lock = threading.RLock()
        self._wanted, self._enabled = wanted, enabled
        self._look, self._open, self._find, self._rescan = look, open_stream, find, rescan
        self._stream = None
        self._devices = None    # what Windows had when it was opened
        self._name = None       # the chosen name it was opened for
        self._in_use = False    # a recording has it
        self.fallback = False   # the chosen microphone wasn't there

    def take(self) -> MicStream:
        """The microphone for a recording that starts now."""
        with self.lock:
            name, devices = self._wanted(), self._look()
            if self._stream is None or self._name != name or devices is None or self._devices != devices:
                self._reopen(name, devices)
            self._in_use = True
            return self._stream

    def release(self, usable: bool = True):
        """The recording is over and its microphone stopped."""
        with self.lock:
            self._in_use = False
            if not usable or not self._enabled() or not may_stay_open(self._devices, self._name):
                self._close()

    def reopen(self) -> MicStream:
        """The microphone in use went silent (unplugged, or lost while the PC
        slept): another one for the same recording."""
        with self.lock:
            self._reopen(self._wanted(), self._look())
            self._in_use = True
            return self._stream

    def prepare(self):
        """Open the microphone for the next dictation, if that is wanted and
        not done yet. Slow, runs on its own thread."""
        with self.lock:
            if self._in_use:
                return
            name, devices = self._wanted(), self._look()
            if not self._enabled() or not may_stay_open(devices, name):
                self._close()
                return
            if self._stream is not None and self._name == name and self._devices == devices:
                return
            try:
                self._reopen(name, devices)
            except Exception as e:
                logger.info(f"No microphone kept ready: {e}")

    def drop(self):
        """Close it unless a recording has it (standby, a setting, the end)."""
        with self.lock:
            if not self._in_use:
                self._close()

    def rescan(self):
        """Let PortAudio look for devices again, for the list in the settings."""
        with self.lock:
            if not self._in_use:
                self._close()
                self._rescan()

    def _close(self):
        stream, self._stream = self._stream, None
        if stream is not None:
            stream.close()

    def _reopen(self, name, devices):
        self._close()
        # PortAudio only looks for devices when it starts: without this a
        # headset plugged in later, or a new default, would stay invisible.
        self._rescan()
        self._name, self._devices, self.fallback = name, devices, False
        if name:
            index = self._find(name)
            if index is not None:
                try:
                    self._stream = self._open(index)
                    return
                except Exception as e:
                    logger.warning(f"Opening the chosen mic failed: {e}")
            logger.warning("Chosen mic not available, recording from the system default")
            self.fallback = True
        self._stream = self._open(None)
