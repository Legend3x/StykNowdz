"""Stage Rhubarb Lip Sync (the program that hears the mouth shapes of a voice clip) and its speech data for this platform.

The release archive is pinned by its checksum. Only the program, its data and its license are kept: build/lip-sync."""
from __future__ import annotations
import argparse
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import platform
import shutil
import subprocess
import tempfile
import urllib.request
import wave
import zipfile

ROOT = Path(__file__).resolve().parent.parent
VERSION = "1.14.0"
RELEASES = "https://github.com/DanielSWolf/rhubarb-lip-sync/releases"
SYSTEMS = {"Windows": ("win32", "rhubarb.exe"), "Linux": ("linux", "rhubarb")}
SHA256 = {
    "Windows": "62fa416a8d5e382a3828ee4bef358ce520d0b4cabdeaea75a7ac266d098d1fe3",
    "Linux": "a9a9074862cff47b2d59b8bf399a678a3b0b74f9452ad6ad94cb292913dd8667",
}


def fetch(system: str, source: Path | None) -> bytes:
    if source:
        data = source.expanduser().resolve().read_bytes()
    else:
        with urllib.request.urlopen(f"{RELEASES}/download/v{VERSION}/Rhubarb-Lip-Sync-{VERSION}-{system}.zip", timeout=180) as response:
            data = response.read()
    actual = hashlib.sha256(data).hexdigest()
    if actual != SHA256[system]:
        raise RuntimeError(f"The Rhubarb Lip Sync {VERSION} archive for {system} is not the pinned one: its SHA-256 is {actual} ({len(data)} bytes).")
    return data


def unpack(data: bytes, executable: str, destination: Path) -> None:
    with tempfile.TemporaryDirectory() as folder:
        archive = Path(folder) / "release.zip"
        archive.write_bytes(data)
        with zipfile.ZipFile(archive) as release:
            names = [name for name in release.namelist() if not name.endswith("/")]
            program = min((name for name in names if PurePosixPath(name).name == executable), key=len)
            top = PurePosixPath(program).parent
            for name in names:
                path = PurePosixPath(name)
                if top != PurePosixPath(".") and top not in path.parents:
                    continue
                relative = path.relative_to(top)
                if ".." in relative.parts or not (relative.parts[0] == "res" or str(relative) in (executable, "LICENSE.md")):
                    continue
                target = destination.joinpath(*relative.parts)
                target.parent.mkdir(parents=True, exist_ok=True)
                target.write_bytes(release.read(name))


def listen(program: Path) -> None:
    """The staged program runs and finds its data: a second of silence is one closed, resting mouth."""
    with tempfile.TemporaryDirectory() as folder:
        silence = Path(folder) / "silence.wav"
        with wave.open(str(silence), "wb") as sound:
            sound.setparams((1, 2, 16000, 16000, "NONE", "not compressed"))
            sound.writeframes(bytes(32000))
        for recognizer in ("pocketSphinx", "phonetic"):
            # Its cues go to a file, as the app has them: on Windows it loses what it prints.
            heard = Path(folder) / f"{recognizer}.json"
            result = subprocess.run([str(program), "--quiet", "--output", heard.name, "--exportFormat", "json", "--recognizer", recognizer, silence.name], cwd=folder, capture_output=True, text=True,
                                    encoding="utf-8", errors="replace", timeout=120, creationflags=0x08000000 if os.name == "nt" else 0)
            if result.returncode or not heard.is_file() or {cue["value"] for cue in json.loads(heard.read_text(encoding="utf-8"))["mouthCues"]} != {"X"}:
                raise RuntimeError(f"The staged lip sync program could not hear a recording: {result.stderr[-2000:]}")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source", type=Path, help="The pinned release archive, already downloaded")
    args = parser.parse_args()
    system = platform.system()
    if system not in SYSTEMS or platform.machine().lower() not in ("amd64", "x86_64"):
        raise RuntimeError("Lip sync is staged for 64-bit Windows and Linux.")
    name, executable = SYSTEMS[system]
    data = fetch(system, args.source)
    destination = ROOT / "build" / "lip-sync"
    shutil.rmtree(destination, ignore_errors=True)
    destination.mkdir(parents=True)
    unpack(data, executable, destination)
    program = destination / executable
    program.chmod(0o755)
    listen(program)
    manifest = {"platform": name, "architecture": "x64", "executable": executable, "version": VERSION, "archiveSha256": hashlib.sha256(data).hexdigest(),
                "sha256": hashlib.sha256(program.read_bytes()).hexdigest(), "license": "MIT", "source": "https://github.com/DanielSWolf/rhubarb-lip-sync", "releases": RELEASES,
                "notice": "Runs as a separate process. LICENSE.md holds its license and those of what it is built from."}
    (destination / "build-info.json").write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    print(json.dumps({key: manifest[key] for key in ("platform", "version", "executable", "sha256")}, indent=2))


if __name__ == "__main__":
    main()
