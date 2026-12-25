"""Makes the source package that goes next to every Syllorbit download.

    python scripts/source/make-source-package.py <cache folder> <output folder> [--pin]

It holds the exact source of each GPL, LGPL and MPL part in the apps, the
scripts that build them, and the licence texts. Every file is checked against
sources.json. --pin writes the checksums of newly added sources.
"""
import concurrent.futures
import hashlib
import json
import pathlib
import sys
import tarfile
import urllib.request
import zipfile

HERE = pathlib.Path(__file__).resolve().parent
ROOT = HERE.parent.parent
LIST = HERE / "sources.json"
OWN = ["SOURCE_CODE.md", "THIRD_PARTY_NOTICES.md", "LICENSE", "electron/voice-parts.cjs", ".github/workflows/build-decoder.yml", ".github/workflows/verify-espeak.yml",
       *(str(p.relative_to(ROOT)).replace("\\", "/") for folder in ("scripts/decoder", "scripts/source", "licenses/texts") for p in sorted((ROOT / folder).iterdir()) if p.is_file())]


def digest(path, item):
    """The checksum of a file. Google packs its archive anew each time, so there the contents are summed up."""
    if not item.get("unstable"):
        return hashlib.sha256(path.read_bytes()).hexdigest()
    total = hashlib.sha256()
    with tarfile.open(path) as pack:
        for member in sorted((m for m in pack if m.isfile()), key=lambda m: m.name):
            total.update(member.name.encode() + b"\0" + hashlib.sha256(pack.extractfile(member).read()).digest())
    return "contents:" + total.hexdigest()


def fetch(item, cache):
    path = cache / item["file"]
    if not path.exists():
        path.parent.mkdir(parents=True, exist_ok=True)
        request = urllib.request.Request(item["url"], headers={"User-Agent": "source-package"})
        with urllib.request.urlopen(request, timeout=120) as reply:
            data = reply.read()
        part = path.with_name(path.name + ".part")
        part.write_bytes(data)
        part.replace(path)
    return digest(path, item)


def main():
    cache, output = (pathlib.Path(p).resolve() for p in sys.argv[1:3])
    pin = "--pin" in sys.argv[3:]
    listing = json.loads(LIST.read_text("utf8"))
    items = listing["sources"]
    with concurrent.futures.ThreadPoolExecutor(6) as pool:
        for item, found in zip(items, pool.map(lambda i: fetch(i, cache), items)):
            if pin and "sha256" not in item:
                item["sha256"] = found
            if item.get("sha256") != found:
                sys.exit(f"Wrong or missing checksum for {item['file']}: {found}")
            print("checked", item["file"], (cache / item["file"]).stat().st_size)
    if pin:
        body = ",\n".join("    " + json.dumps(i, ensure_ascii=False) for i in items)
        LIST.write_text('{\n  "note": ' + json.dumps(listing["note"]) + ',\n  "sources": [\n' + body + "\n  ]\n}\n", "utf8", newline="\n")
    version = json.loads((ROOT / "package.json").read_text("utf8"))["version"]
    name = f"Syllorbit-{version}-source-of-bundled-parts"
    output.mkdir(parents=True, exist_ok=True)
    target = output / f"{name}.zip"
    entries = [(f"sources/{i['file']}", (cache / i["file"]).read_bytes()) for i in items]
    for own in OWN:
        data = (ROOT / own).read_bytes()
        entries.append((f"syllorbit/{own}", data.replace(b"\r\n", b"\n")))
    entries.append(("README.md", (ROOT / "SOURCE_CODE.md").read_bytes().replace(b"\r\n", b"\n")))
    entries.append(("SHA256SUMS.txt", "".join(f"{hashlib.sha256(data).hexdigest()}  {path}\n" for path, data in entries).encode()))
    with zipfile.ZipFile(target, "w", zipfile.ZIP_DEFLATED) as pack:
        for path, data in entries:
            info = zipfile.ZipInfo(f"{name}/{path}", (2026, 1, 1, 0, 0, 0))
            info.compress_type = zipfile.ZIP_DEFLATED
            pack.writestr(info, data)
    print("made", target, target.stat().st_size, hashlib.sha256(target.read_bytes()).hexdigest())


main()
