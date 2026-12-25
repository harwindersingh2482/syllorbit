"""Puts LLVM's OpenMP runtime where CTranslate2 carries Intel's.

usage: replace.py <folder with the files of the ctranslate2 package>

Intel's file comes with terms Syllorbit cannot show to be met. LLVM's is under
Apache-2.0 with the LLVM exception and has the same functions. CTranslate2
itself, its Intel MKL and its NVIDIA support stay exactly as published.

Windows: LLVM's libomp.dll, and adapter.c as libiomp5md.dll in front of it.
Intel Mac: LLVM's libomp.dylib; the CTranslate2 library is told its new name.
Apple Silicon: CTranslate2 has no OpenMP there, so nothing changes.

Every step stops the build when something is not as expected. Needs the parts
in tools.txt, and pefile on Windows (PyInstaller brings it).
"""
import hashlib
import io
import os
import re
import subprocess
import sys
import tarfile
import tempfile
import urllib.request
import zipfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
LICENCE = HERE.parents[1] / "licenses" / "vendor" / "LLVM-OpenMP-LICENSE.txt"
# LLVM's own build is taken from conda-forge: Microsoft's copy may not be passed
# on, and Homebrew has none for Intel Macs.
BASE = "https://conda.anaconda.org/conda-forge/"
WINDOWS = ("win-64/llvm-openmp-23.1.7-ha52be66_0.conda", "1061b2e62b871b6b4849ec434ebd0f51381a399bf74ee83af57cefd4acd947a5")
MAC = ("osx-64/llvm-openmp-23.1.7-h6158462_0.conda", "127c799086f485fb6d742cd15d6c0645b490d5ceb49da0a007a6822578f38fc1")


def sha256(data):
    return hashlib.sha256(data).hexdigest()


def fetch(package, *wanted):
    import zstandard

    name, expected = package
    with urllib.request.urlopen(urllib.request.Request(BASE + name, headers={"User-Agent": "app-build"}), timeout=120) as reply:
        data = reply.read()
    if sha256(data) != expected:
        raise SystemExit(f"FAIL {name}: SHA-256 is {sha256(data)}, expected {expected}")
    found = {}
    with zipfile.ZipFile(io.BytesIO(data)) as pack:
        for part in pack.namelist():
            if part.endswith(".tar.zst"):
                with zstandard.ZstdDecompressor().stream_reader(io.BytesIO(pack.read(part))) as raw, tarfile.open(fileobj=io.BytesIO(raw.read())) as archive:
                    found.update((m.name, archive.extractfile(m).read()) for m in archive if m.isfile() and m.name in (*wanted, "info/licenses/openmp/LICENSE.TXT"))
    licence = found.pop("info/licenses/openmp/LICENSE.TXT", b"").replace(b"\r\n", b"\n")
    if licence != LICENCE.read_bytes().replace(b"\r\n", b"\n"):
        raise SystemExit(f"FAIL {LICENCE.name} is not the licence that comes with {name}")
    return [found[name] for name in wanted]


def windows(folder):
    import pefile

    library, link = fetch(WINDOWS, "Library/bin/libomp.dll", "Library/lib/libomp.lib")
    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as work:
        work = Path(work)
        (work / "libomp.dll").write_bytes(library)
        (work / "libomp.lib").write_bytes(link)
        env = dict(os.environ, ZIG_GLOBAL_CACHE_DIR=str(work / "cache"), ZIG_LOCAL_CACHE_DIR=str(work / "cache"))

        def compile(*arguments):
            subprocess.run([sys.executable, "-m", "ziglang", "cc", "-target", "x86_64-windows-gnu", "-O2", "-Wall", *map(str, arguments)], cwd=work, env=env, check=True)

        for name in ("adapter.c", "adapter.def", "adapter-test.c"):
            (work / name).write_bytes((HERE / name).read_bytes().replace(b"\r\n", b"\n"))
        compile("-shared", "-nostdlib", "-s", "-o", "libiomp5md.dll", "adapter.c", "adapter.def", "libomp.lib", "-lkernel32")
        compile("-Wno-deprecated-declarations", "-o", "adapter-test.exe", "adapter-test.c", "adapter.lib", "libomp.lib")
        subprocess.run([work / "adapter-test.exe"], cwd=work, check=True, timeout=60)
        adapter = (work / "libiomp5md.dll").read_bytes()

    needed = {f.name for entry in pefile.PE(str(folder / "ctranslate2.dll")).DIRECTORY_ENTRY_IMPORT if entry.dll.lower() == b"libiomp5md.dll" for f in entry.imports}
    offered = {f.name: f.forwarder for f in pefile.PE(data=adapter).DIRECTORY_ENTRY_EXPORT.symbols}
    real = {f.name for f in pefile.PE(data=library).DIRECTORY_ENTRY_EXPORT.symbols}
    if not needed or needed != set(offered) or any(f and f.removeprefix(b"libomp.") not in real for f in offered.values()):
        raise SystemExit(f"FAIL functions do not match: {sorted(needed ^ set(offered))}")
    (folder / "libiomp5md.dll").write_bytes(adapter)
    (folder / "libomp.dll").write_bytes(library)
    subprocess.run([sys.executable, "-I", "-c", "import ctypes, os, sys; os.add_dll_directory(sys.argv[1]); ctypes.CDLL(os.path.join(sys.argv[1], 'ctranslate2.dll'))", str(folder.resolve())], check=True)
    print("adapter", sha256(adapter), "| libomp.dll", sha256(library))


def mac(folder):
    libraries = folder / ".dylibs"
    old = libraries / "libiomp5.dylib"
    if not old.exists():
        print("no Intel OpenMP here, nothing to replace")
        return
    [speech] = libraries.glob("libctranslate2.*.dylib")
    [library] = fetch(MAC, "lib/libomp.dylib")
    run = lambda *command: subprocess.run([*map(str, command)], check=True, capture_output=True, text=True).stdout
    asked = lambda: re.findall(r"^\s+(\S*omp\S*\.dylib) ", run("otool", "-L", speech), re.M)
    if asked() != ["@loader_path/libiomp5.dylib"]:
        raise SystemExit(f"FAIL {speech.name} asks for {asked()}")
    new = libraries / "libomp.dylib"
    new.write_bytes(library)
    needed = set(re.findall(r"^\s*(\S+) \(from libiomp5\)$", run("nm", "-m", "-u", speech).replace("(undefined) external ", ""), re.M))
    offered = set(re.findall(r"^\S+ T (\S+)$", run("nm", "-g", "-U", new), re.M))
    if not needed or needed - offered:
        raise SystemExit(f"FAIL functions do not match: needs {len(needed)}, missing {sorted(needed - offered)}")
    run("install_name_tool", "-id", "@loader_path/libomp.dylib", new)
    run("install_name_tool", "-change", "@loader_path/libiomp5.dylib", "@loader_path/libomp.dylib", speech)
    for file in (new, speech):
        run("codesign", "--force", "--sign", "-", file)
    if asked() != ["@loader_path/libomp.dylib"]:
        raise SystemExit(f"FAIL {speech.name} still asks for {asked()}")
    old.unlink()
    print(f"libomp.dylib {sha256(library)} as published, {len(needed)} functions used")


(windows if sys.platform == "win32" else mac)(Path(sys.argv[1]))
for left in Path(sys.argv[1]).rglob("*omp*"):
    if left.is_file() and b"Intel(R) OMP" in left.read_bytes():
        raise SystemExit(f"FAIL {left.name} is still Intel's")
print("PASS LLVM's OpenMP runtime is in place")
