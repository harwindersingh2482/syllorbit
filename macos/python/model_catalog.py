import hashlib
from pathlib import Path


# Local Whisper models. "repo" is the Hugging Face repository faster-whisper
# downloads for that name; the cache folder is derived from it. Keep in sync
# with electron/local-models.cjs.
# "revision", "bytes" and "sha256" name the exact model.bin that is accepted,
# so a changed or renamed repository cannot replace it unnoticed.
MODEL_SPECS = {
    "tiny": {"approximateGb": 0.08, "repo": "Systran/faster-whisper-tiny", "label": "Tiny · fastest, lowest accuracy",
        "revision": "d90ca5fe260221311c53c58e660288d3deb8d356", "bytes": 75538270,
        "sha256": "dcb76c6586fc06cbdac6dd21f14cfd129cc4cdd9dce19bf4ffa62e59cbe6e6d1"},
    "base": {"approximateGb": 0.15, "repo": "Systran/faster-whisper-base", "label": "Base · fast, basic accuracy",
        "revision": "ebe41f70d5b6dfa9166e2c581c45c9c0cfc57b66", "bytes": 145217532,
        "sha256": "d01c3014881c9c6f3133c182f3d2887eb6ca1c789a7538c5c007196857a0a6a9"},
    "small": {"approximateGb": 0.5, "repo": "Systran/faster-whisper-small", "label": "Small · good balance",
        "revision": "536b0662742c02347bc0e980a01041f333bce120", "bytes": 483546902,
        "sha256": "3e305921506d8872816023e4c273e75d2419fb89b24da97b4fe7bce14170d671"},
    "small.en": {"approximateGb": 0.5, "repo": "Systran/faster-whisper-small.en", "label": "Small English · better for English only",
        "revision": "d1d751a5f8271d482d14ca55d9e2deeebbae577f", "bytes": 483545366,
        "sha256": "62b2a45b05ee59acb4a5341b33ee35e041395d378d418a18acfe4c9e768ee37a"},
    "medium": {"approximateGb": 1.5, "repo": "Systran/faster-whisper-medium", "label": "Medium · accurate, slower",
        "revision": "08e178d48790749d25932bbc082711ddcfdfbc4f", "bytes": 1527906378,
        "sha256": "9b45e1009dcc4ab601eff815b61d80e60ce3fd8c74c1a14f4a282258286b51ae"},
    "medium.en": {"approximateGb": 1.5, "repo": "Systran/faster-whisper-medium.en", "label": "Medium English · accurate English only",
        "revision": "a29b04bd15381511a9af671baec01072039215e3", "bytes": 1527904330,
        "sha256": "11b220779aea4c6f3ce9d2549c8a95ea869ed84066864b999531ef53e594fe5b"},
    "distil-large-v3": {"approximateGb": 1.5, "repo": "Systran/faster-distil-whisper-large-v3", "label": "Distil large v3 · near-best English, fast",
        "revision": "c3058b475261292e64a0412df1d2681c06260fab", "bytes": 1512927867,
        "sha256": "b79368e19b6623813609431a6e5ee309a71506701ebc49fd7820e692dec7c5f5"},
    "large-v3-turbo": {"approximateGb": 1.6, "repo": "mobiuslabsgmbh/faster-whisper-large-v3-turbo", "label": "Large v3 Turbo · best accuracy, all languages",
        "revision": "0a363e9161cbc7ed1431c9597a8ceaf0c4f78fcf", "bytes": 1617884929,
        "sha256": "e76620f83d5f5b69efd3d87e3dc180c1bd21df9fbebacfd4335e5e1efcc018da"},
}


def model_cache_dir(model_dir: Path, model_id: str) -> Path:
    return Path(model_dir) / ("models--" + MODEL_SPECS[model_id]["repo"].replace("/", "--"))


def is_model_cached(model_dir: Path, model_id: str) -> bool:
    """Return true only when a complete faster-whisper snapshot is present."""
    if model_id not in MODEL_SPECS:
        return False
    folder = model_cache_dir(model_dir, model_id)
    snapshots = folder / "snapshots"
    if not snapshots.is_dir() or (folder / CHECKING).exists():
        return False
    for snapshot in snapshots.iterdir():
        if not snapshot.is_dir() or not all((snapshot / name).is_file() for name in ("config.json", "model.bin")):
            continue
        # A cut-off file is noticed without reading it. Only the pinned revision has a known size.
        if snapshot.name == MODEL_SPECS[model_id]["revision"] and (snapshot / "model.bin").stat().st_size != MODEL_SPECS[model_id]["bytes"]:
            continue
        return True
    return False


# This file exists from the start of a download until the model has been checked.
CHECKING = ".syllorbit-checking"


def install_model(model_dir: Path, model_id: str, fetch, try_decode, progress=lambda message: None):
    """Download the pinned revision, check it, try it, and only then mark it
    ready. A file that fails the check is removed so it can be fetched again.
    An interrupted download continues where it stopped."""
    spec = MODEL_SPECS[model_id]
    folder = model_cache_dir(model_dir, model_id)
    folder.mkdir(parents=True, exist_ok=True)
    (folder / CHECKING).touch()
    snapshot = Path(fetch(spec["repo"], spec["revision"]))
    weights = snapshot / "model.bin"
    progress("Checking the downloaded files")
    if not weights.is_file() or weights.stat().st_size != spec["bytes"] or _sha256(weights) != spec["sha256"]:
        discard = weights.resolve()
        weights.unlink(missing_ok=True)
        discard.unlink(missing_ok=True)
        raise RuntimeError("The downloaded model was damaged, so it was removed. Try the download again.")
    progress("Trying the model")
    try:
        try_decode(str(snapshot))
    except Exception as exc:
        raise RuntimeError(f"The model was downloaded but could not be used: {exc}") from exc
    # The app opens models by name, which means the revision written here.
    (folder / "refs").mkdir(exist_ok=True)
    (folder / "refs" / "main").write_text(spec["revision"], encoding="utf8")
    (folder / CHECKING).unlink(missing_ok=True)


def _sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with open(path, "rb") as source:
        while block := source.read(1 << 20):
            digest.update(block)
    return digest.hexdigest()


def supported_models(model_dir: Path):
    return [
        {"id": model_id, "approximateGb": spec["approximateGb"], "label": spec["label"], "downloaded": is_model_cached(model_dir, model_id)}
        for model_id, spec in MODEL_SPECS.items()
    ]
