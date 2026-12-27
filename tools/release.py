"""Checks and packs a release, see RELEASING.md. The release workflow runs it,
and it works by hand too (Python 3.12, nothing to install):

    python tools/release.py version [v3.7.0]    the number is the same everywhere (and in the tag)
    python tools/release.py app dist/win-unpacked
    python tools/release.py zip                 dist/win-unpacked -> dist/NoType-<version>-portable.zip
    python tools/release.py assets dist         the four files of a release fit together
    python tools/release.py notes dist OUT.md   release notes with the checksums
    python tools/release.py title               headline of the release
    python tools/release.py uploaded dist       stdin: gh release view --json assets
    python tools/release.py try dist            CI only: installs NoType, starts it, loads a model

Every command ends with an error if something is wrong.
"""
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import time
import zipfile
from base64 import b64encode
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
GITHUB_LIMIT = 2 * 1024 ** 3        # per file of a release
UNINSTALLER = "Uninstall NoType.exe"

# Without one of these the app starts and then can't transcribe, or only on the
# processor (see backend.spec).
NEEDED = [
    "NoType.exe", "LICENSE.txt", "resources/app-update.yml", "resources/backend/backend.exe",
    *(f"resources/backend/_internal/{name}" for name in (
        "python312.dll", "ctranslate2/ctranslate2.dll", "ctranslate2/cudnn64_9.dll",
        "ctranslate2/cublas64_12.dll", "ctranslate2/cublasLt64_12.dll",
        "onnxruntime/capi/onnxruntime.dll", "_sounddevice_data/portaudio-binaries/libportaudio64bit.dll")),
]
# What Electron itself puts next to NoType.exe, and what may be in resources/.
ELECTRON_FILES = re.compile(r"NoType\.exe|LICENSE(\.electron)?\.txt|LICENSES\.chromium\.html|locales/[\w-]+\.pak"
                            r"|[\w-]+\.(dll|pak|bin|dat)|vk_swiftshader_icd\.json")
RESOURCES = re.compile(r"(app|library|backend)/.+|app-update\.yml|elevate\.exe")


class Wrong(Exception):
    pass


def need(ok, text):
    if not ok:
        raise Wrong(text)


def read_json(name):
    return json.loads((ROOT / name).read_text(encoding="utf-8"))


def version():
    return read_json("electron/package.json")["version"]


def names(v):
    setup = f"NoType-Setup-{v}.exe"
    return [setup, setup + ".blockmap", f"NoType-{v}-portable.zip", "latest.yml"]


def changes(v):
    """The section of this version in CHANGELOG.md, without its heading."""
    text = (ROOT / "CHANGELOG.md").read_text(encoding="utf-8")
    m = re.search(rf"^## \[{re.escape(v)}\] - \d{{4}}-\d\d-\d\d\n(.*?)(?=^## \[|\Z)", text, re.M | re.S)
    need(m and m[1].strip(), f"CHANGELOG.md has no dated section for {v}")
    return m[1].strip()


def check_version(tag=None):
    v = version()
    need(re.fullmatch(r"\d+\.\d+\.\d+", v), f"{v} is not a version for a release")
    lock = read_json("electron/package-lock.json")
    need(lock["version"] == v and lock["packages"][""]["version"] == v, "package-lock.json has another version")
    need(tag is None or tag == f"v{v}", f"the tag is {tag}, the version is {v}")
    changes(v)
    print(v)


# ── The packaged app ──

def tracked():
    """Every file of the commit with its git hash."""
    out = subprocess.run(["git", "-C", str(ROOT), "ls-files", "-s", "-z"], check=True, capture_output=True).stdout
    entries = (e.split("\t") for e in out.decode("utf-8").split("\0") if e)
    return {name: meta.split()[1] for meta, name in entries}


def same(path, blob):
    data = path.read_bytes()
    # A checkout on Windows may have turned the line ends.
    return any(hashlib.sha1(b"blob %d\0" % len(d) + d).hexdigest() == blob for d in (data, data.replace(b"\r\n", b"\n")))


def check_app(folder, installed=False):
    """`folder` has all of NoType and nothing that isn't in the repository."""
    folder = Path(folder)
    files = {p.relative_to(folder).as_posix() for p in folder.rglob("*") if p.is_file()}
    missing = [n for n in NEEDED if n not in files]
    if not any(re.fullmatch(r"resources/backend/_internal/faster_whisper/assets/silero_vad\w*\.onnx", n) for n in files):
        missing.append("the Silero VAD model of faster-whisper")
    need(not missing, "missing: " + ", ".join(missing))
    # The app updates itself only with the uninstaller next to it (electron/main.js).
    need((UNINSTALLER in files) == installed, f"{UNINSTALLER} is " + ("missing" if installed else "in the folder"))

    repo = tracked()
    modules = {n.split("node_modules/", 1)[1] for n, p in read_json("electron/package-lock.json")["packages"].items()
               if n and not p.get("dev")}
    # What has to be in there: main process, pages and assets, and the library.
    wanted = {n for n in repo if n.startswith(("electron/", "library/"))
              and not n.startswith("electron/test/") and not re.match(r"library/[^/]+/tests/", n)
              and n not in ("electron/package.json", "electron/package-lock.json", "electron/installer.nsh")}
    found, odd = set(), []
    for name in sorted(files - {UNINSTALLER} if installed else files):
        if not name.startswith("resources/"):
            if not ELECTRON_FILES.fullmatch(name) and not (installed and name == "uninstallerIcon.ico"):
                odd.append(name)
            continue
        inner = name.removeprefix("resources/")
        if not RESOURCES.fullmatch(inner):
            odd.append(name)
        elif inner.startswith("app/node_modules/"):
            if not any(inner.startswith(f"app/node_modules/{m}/") for m in modules):
                odd.append(name)
        elif inner == "app/package.json":
            v = json.loads((folder / name).read_text(encoding="utf-8"))["version"]
            need(v == version(), f"the packaged app is version {v}")
        elif inner.startswith(("app/", "library/")):
            source = re.sub("^app/", "electron/", inner)
            if source in wanted and same(folder / name, repo[source]):
                found.add(source)
            else:
                odd.append(name)
    need(not odd, "not from this commit: " + ", ".join(odd[:20]))
    need(found == wanted, "not packaged: " + ", ".join(sorted(wanted - found)))
    print(f"{folder}: {len(files)} files, complete, {len(found)} of them as in the commit")


def make_zip():
    """Everything in one folder, like every portable ZIP before."""
    source, top = ROOT / "dist/win-unpacked", f"NoType-{version()}"
    target = ROOT / f"dist/{top}-portable.zip"
    check_app(source)
    target.unlink(missing_ok=True)
    # Electron's own files are dated 1980, in some time zones a little earlier.
    with zipfile.ZipFile(target, "w", zipfile.ZIP_DEFLATED, strict_timestamps=False) as z:
        z.write(source, top)
        for p in sorted(source.rglob("*")):
            z.write(p, f"{top}/{p.relative_to(source).as_posix()}")
    print(f"{target.name}: {target.stat().st_size} bytes")


# ── The files of the release ──

def digest(path, kind="sha256"):
    with open(path, "rb") as f:
        return hashlib.file_digest(f, kind)


def check_assets(folder):
    folder, v = Path(folder), version()
    setup = names(v)[0]
    for name in names(v):
        need((folder / name).is_file(), f"{name} is missing")
        need(0 < (folder / name).stat().st_size < GITHUB_LIMIT, f"{name} is empty or too large for GitHub")
    feed = (folder / "latest.yml").read_text(encoding="utf-8")
    sha = b64encode(digest(folder / setup, "sha512").digest()).decode()
    size = (folder / setup).stat().st_size

    def says(pattern, wanted):
        got = [value.strip("'\"") for value in re.findall(rf"^{pattern}: (.+?)\s*$", feed, re.M)]
        need(got == [str(wanted)], f"latest.yml has {got} for {pattern.strip(' -')}, not {wanted}")
    says("version", v)
    says("path", setup)
    says("  - url", setup)
    says("sha512", sha)
    says("    sha512", sha)
    says("    size", size)

    with zipfile.ZipFile(folder / names(v)[2]) as z:
        inside = z.namelist()
    need(all(n.startswith(f"NoType-{v}/") for n in inside), "the portable ZIP is not one folder")
    need({f"NoType-{v}/{n}" for n in NEEDED} <= set(inside), "the portable ZIP is not complete")
    need(f"NoType-{v}/{UNINSTALLER}" not in inside, "the portable ZIP has an uninstaller")
    print(f"The four files of {v} fit together, the installer has {size} bytes")


def check_uploaded(folder, listing):
    """What GitHub got is what was built: `listing` is its answer for the release."""
    there = {a["name"]: (a["size"], a.get("digest")) for a in json.loads(listing)["assets"]}
    here = {n: ((Path(folder) / n).stat().st_size, "sha256:" + digest(Path(folder) / n).hexdigest())
            for n in names(version())}
    need(there == here, f"GitHub has {there}, built was {here}")
    print("GitHub has exactly the four files")


# ── Release notes ──

DOWNLOAD = """\
The full list is in the [changelog](https://github.com/MJM-DEVS/NoType/blob/main/CHANGELOG.md).

## Download

| File | For |
|---|---|
| **`{setup}`** | Most people. Run it and click through. No admin rights needed. |
| **`{portable}`** | No installation. Unzip anywhere and start `NoType.exe`. |

`latest.yml` and the `.blockmap` file are for the built-in updater. You don't need to download them.

**Requirements:** Windows 11 (64-bit). An NVIDIA graphics card is recommended for instant results; without one, NoType runs on the processor with a smaller model.

> **"Windows protected your PC"?** NoType is free and not code-signed, so SmartScreen warns on first launch. Click **More info → Run anyway**. For the ZIP, right-click it first, choose **Properties**, tick **Unblock** and then extract it.

**Updating:** NoType 2.9.0 and newer offer this update by themselves, one click and your settings and dictionary stay as they are. Coming from an older version, run the new installer once by hand.

<details>
<summary>SHA-256 checksums</summary>

```
{sums}
```

</details>
"""


def written_notes():
    """docs/release-notes/<version>.md: a headline, then what is new. Without
    that file the section of the changelog has to do."""
    v = version()
    path = ROOT / f"docs/release-notes/{v}.md"
    if not path.exists():
        return f"NoType {v}", f"## What's new in {v}\n\n{changes(v)}"
    head, _, body = path.read_text(encoding="utf-8").partition("\n")
    need(head.startswith(f"# NoType {v}"), f"{path.name} has to begin with # NoType {v}")
    return head[2:].strip(), body.strip()


def notes(folder, out):
    setup, _, portable, _ = names(version())
    sums = "\n".join(f"{digest(Path(folder) / n).hexdigest()}  {n}" for n in (setup, portable))
    text = written_notes()[1] + "\n\n" + DOWNLOAD.format(setup=setup, portable=portable, sums=sums)
    Path(out).write_text(text, encoding="utf-8", newline="\n")


# ── Does it run? ──

# What an installed NoType finds when it starts for the test: the smallest speech
# model, no setup guide, no update check. The hotkey has to be in there, without
# one NoType takes the file for broken and starts with its defaults.
TRY_SETTINGS = {"hotkey": "ctrl+shift+space", "model_size": "tiny", "first_run_complete": True, "update_check": False}


def started(backend_log, main_log):
    """True once the speech model of TRY_SETTINGS is loaded, False while not yet."""
    need("Config unreadable" not in main_log, "NoType doesn't accept the settings of this test")
    need("CRITICAL" not in backend_log + main_log, "NoType reports a crash")
    model = re.search(r"Speech engine ready: (\S+) on ", backend_log)
    need(model is None or model[1] == TRY_SETTINGS["model_size"], f"NoType loaded another model: {model and model[1]}")
    return model is not None


def try_it(folder):
    """Installs like the updater does, starts NoType and waits until its backend
    has loaded the smallest speech model (about 75 MB from Hugging Face)."""
    need(sys.platform == "win32" and os.environ.get("CI"), "only for a Windows PC in CI: it installs NoType and ends every running one")
    home = Path(os.environ["RUNNER_TEMP"]) / "NoType"
    data = Path(os.environ["APPDATA"]) / "NoType"
    need(not home.exists() and not data.exists(), "NoType is on this PC already")
    # /D has to be last and without quotes, NSIS wants it that way.
    setup = Path(folder).resolve() / names(version())[0]
    subprocess.run(f'"{setup}" /S /currentuser /D={home}', check=True, timeout=900)
    check_app(home, installed=True)

    data.mkdir(parents=True)
    (data / "settings.json").write_text(json.dumps(TRY_SETTINGS), encoding="utf-8")
    logs = [data / "notype.log", data / "main.log"]

    def log(path):
        return path.read_text(encoding="utf-8", errors="replace") if path.exists() else ""
    app = subprocess.Popen([home / "NoType.exe"])
    try:
        until = time.monotonic() + 420
        while not started(*map(log, logs)):
            need(app.poll() is None, f"NoType ended by itself ({app.returncode})")
            need(time.monotonic() < until, "no speech model after seven minutes")
            time.sleep(2)
        time.sleep(5)
        need(app.poll() is None, f"NoType ended by itself ({app.returncode})")
        started(*map(log, logs))        # nothing went wrong right afterwards
        print("Installed, started, speech model loaded")
    finally:
        for path in logs:
            print(f"── {path.name}\n{log(path)[-6000:]}")
        for exe in ("NoType.exe", "backend.exe"):
            subprocess.run(["taskkill", "/F", "/T", "/IM", exe], capture_output=True)
        time.sleep(3)
        shutil.rmtree(home, ignore_errors=True)


COMMANDS = {
    "version": check_version, "app": check_app, "zip": make_zip, "assets": check_assets, "notes": notes,
    "title": lambda: print(written_notes()[0]),
    "uploaded": lambda folder: check_uploaded(folder, sys.stdin.read()),
    "try": try_it,
}


def main(argv):
    if not argv or argv[0] not in COMMANDS:
        sys.exit(__doc__)
    if hasattr(sys.stdout, "reconfigure"):      # cp1252 in a Windows pipe
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    try:
        COMMANDS[argv[0]](*argv[1:])
    except Wrong as e:
        sys.exit(f"release.py {argv[0]}: {e}")


if __name__ == "__main__":
    main(sys.argv[1:])
