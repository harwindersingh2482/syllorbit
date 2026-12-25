"""Checks that the installed audio decoder is our LGPL build and reads audio."""
import importlib.metadata
import pathlib
import sys

import av
from av._core import library_meta

problems = []
for name, info in sorted(library_meta.items()):
    print(name, ".".join(map(str, info["version"])), "-", info["license"])
    if info["license"] != "LGPL version 2.1 or later":
        problems.append(f"{name} says its licence is {info['license']}")
    for word in ("--enable-gpl", "--enable-nonfree", "--enable-version3", "--enable-lib"):
        if word in info["configuration"]:
            problems.append(f"{name} was built with {word}")
for file in importlib.metadata.files("av") or []:
    if file.suffix in (".dll", ".dylib"):
        print("  ships", file.name, pathlib.Path(file.locate()).stat().st_size)
        if not file.name.removeprefix("lib").startswith(("avcodec", "avdevice", "avfilter", "avformat", "avutil", "swresample", "swscale")):
            problems.append(f"unexpected library {file.name}")
if len(sys.argv) > 1:
    with av.open(sys.argv[1]) as sound:
        samples = sum(frame.samples for frame in sound.decode(audio=0))
    print("decoded samples", samples)
    if not samples:
        problems.append("no sound was decoded")
if problems:
    sys.exit("NOT OK: " + "; ".join(problems))
print("OK", av.__version__)
