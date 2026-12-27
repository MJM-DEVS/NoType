# Releasing NoType

GitHub Actions builds and publishes a release when a version tag is pushed ([release-windows.yml](.github/workflows/release-windows.yml)). In short:

1. [Prepare](#1-prepare) the release on `main` and push it.
2. [Try the build](#2-try-the-build): start the workflow by hand and run its installer on a real PC.
3. [Push the tag](#3-push-the-tag). That ships it to every installed copy.

[Building by hand](#building-by-hand) still works, for when Actions is not available.

## 1. Prepare

- Make sure `main` contains everything for the release and the checks in [docs/development.md](docs/development.md#what-you-can-test-on-linux-or-macos) pass.
- Move the *Unreleased* entries in `CHANGELOG.md` under a new version heading with today's date and leave an empty *Unreleased* above it.
- Write `docs/release-notes/<version>.md`: the headline of the release, then what is new, with pictures by tag (`/v3.7.0/docs/assets/…`). `tools/release.py` adds the download table and the checksums. Without the file it takes the section of the changelog.
- Bump the version in its own commit, as in the history ("Bump version to x.y.z"). The version lives only in `electron/package.json` and `electron/package-lock.json`; this updates both without creating a tag:

  ```bat
  cd electron
  npm version 3.4.0 --no-git-tag-version
  ```

  The app reads its version from there (`app.getVersion()`), including the `User-Agent` of agent requests and the update check.

## 2. Try the build

**Actions → Release for Windows → Run workflow** on `main` does everything except publish. The four files are at the run for a week, as `release-files`. The workflow has no graphics card and nobody who looks at it, so on a Windows 11 PC, ideally without Python or a CUDA toolkit on `PATH`:

- Install over the previous version; settings and dictionary stay.
- First dictation works; on an NVIDIA card the backend reports CUDA, not CPU.
- Start the portable ZIP from another folder.

## 3. Push the tag

```bat
git tag v3.7.0
git push origin v3.7.0
```

The commit has to be on `main` already, and the tag has to be `v<version>`. The workflow then

1. checks that tag, `package.json`, lock file and changelog have the same version, and runs the tests,
2. builds the backend from `requirements-release.txt` and the installer with `--publish never`,
3. checks with `tools/release.py` that the packaged app is complete, CUDA DLLs included, and that every file of NoType in it is as in the commit; packs the portable ZIP,
4. installs the installer silently, starts NoType and waits until it has loaded a speech model,
5. creates a **draft** with the four files and the release notes, compares size and SHA-256 with what was built, and only then publishes it as the latest release.

If something fails, nobody sees a release. **Re-run failed jobs** goes on from there: within a day, a failed upload takes the same files and the same draft again, without a new build. If the mistake is in the commit, delete the draft and the tag, fix it on `main` and tag again. Once published, a version stays as it is; the workflow refuses to replace it. Take the next number.

Pushing changes to the workflow file needs a token with the `workflow` scope (`gh auth refresh -s workflow`).

## Building by hand

> [!NOTE]
> These steps were written from the configuration and have not been run one by one. Where it says *derived*, check against the previous release.

On a Windows 11 x64 PC, after [Prepare](#1-prepare).

### Build the backend

```bat
:: repository root, venv active
pip install --require-hashes -r requirements-release.txt
pyinstaller --noconfirm backend.spec
```

`requirements-release.txt` holds the exact versions a release ships, among them CTranslate2 and cuBLAS; how to raise them is written at its top.

This writes `dist\backend\backend.exe` with an `_internal\` folder. `backend.spec` stops if the cuBLAS DLLs from `nvidia-cublas-cu12` are missing, and generates the comtypes UI Automation wrappers, so it has to run on Windows.

Check that `dist\backend\backend.exe` exists before the next step. electron-builder copies `..\dist\backend` into `resources\backend\` (`extraResources`); without it the app has no backend.

### Build the installer

```bat
cd electron
npm ci
npm run build -- --publish never
```

Output in `dist\`:

| File | What it is |
|---|---|
| `NoType-Setup-<version>.exe` | NSIS installer (`win.artifactName`) |
| `NoType-Setup-<version>.exe.blockmap` | lets electron-updater download only changed blocks |
| `latest.yml` | update feed: version, file name, size and SHA-512 of the installer |
| `win-unpacked\` | the unpacked app, used for the portable ZIP |

> [!WARNING]
> **About `--publish`.** `package.json` has a GitHub publish target with `"releaseType": "release"`. `npm run build` alone passes no `--publish` flag, and electron-builder then decides by itself whether to upload, depending on the environment (for example a detected CI and a `GH_TOKEN`). Pass `--publish never` for local builds so nothing is uploaded by accident. With `--publish always` and a token, electron-builder would upload to a GitHub release for the tag and, because of `releaseType: release`, not as a draft. Every installed copy would then be offered that version on its next check. (*Derived* from the configuration and electron-builder's documented behavior; not tried.)

### Make the portable ZIP

The portable ZIP is **not** an electron-builder target; `win.target` only lists `nsis`. It is packed from `dist\win-unpacked\`, with everything in one folder `NoType-<version>\` as in the releases before:

```bat
:: from the repository root
python tools\release.py zip
python tools\release.py assets dist
```

`zip` first checks the unpacked app: the backend with its CUDA DLLs is there, and every file of NoType is as in the commit, with nothing else next to it. `assets` checks that the four files fit together, above all version, size and SHA-512 in `latest.yml`.

How the app tells the two apart (`electron/main.js`): it updates itself only when `Uninstall NoType.exe` sits next to `NoType.exe`. `win-unpacked` has no uninstaller, so the portable version only links to the release page. Don't add one to the ZIP.

### Tag and publish

Try the files as in [step 2](#2-try-the-build). Pushing the tag starts the workflow; switch it off first (**Actions → Release for Windows → Disable workflow**) if it should not publish its own build.

The tag has to be `v<version>`; electron-builder's GitHub provider looks for `v`-prefixed tags. Create a **draft** release for it, upload these four and then publish it as a normal release (not a pre-release):

- `NoType-Setup-<version>.exe`
- `NoType-Setup-<version>.exe.blockmap`
- `latest.yml`
- `NoType-<version>-portable.zip`

The headline and the release notes with the checksums come from:

```bat
python tools\release.py title
python tools\release.py notes dist release-notes.md
```

## How installed copies find the update

The installer ships `resources\app-update.yml`, which electron-builder writes from the `publish` block. 20 seconds after start (on the first run, after the setup guide) and every 6 hours (unless switched off), `electron-updater` asks GitHub for the newest **non-pre-release** release of `MJM-DEVS/NoType` and reads its `latest.yml`. If the version there is higher, NoType offers it; after a click it downloads the file named in `latest.yml`, checks its SHA-512, runs it silently and starts NoType again.

So:

- **`latest.yml` must be attached**, or nobody gets the update.
- Its file name and hash must match the uploaded installer. Don't rename the installer, and upload the `latest.yml` from the same build.
- Publishing a release is what ships it. As long as it is a draft, everything can still change; after, assume it is out.
- The installers are not code-signed. Windows SmartScreen warns on first start, and the updater has no publisher check.

## Afterwards

- Start a new *Unreleased* section in `CHANGELOG.md`.
- `SECURITY.md` and the issue templates say "latest release" instead of a version number; if you added a number anywhere, update it.
- If the README's download section or screenshots changed, check that its links still point at the right assets.
