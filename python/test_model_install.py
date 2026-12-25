import hashlib
import tempfile
import unittest
from pathlib import Path
from unittest import mock

import model_catalog
from model_catalog import CHECKING, MODEL_SPECS, install_model, is_model_cached, model_cache_dir

GOOD = b"synthetic weights" * 10


class ModelInstallTests(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name)
        spec = {**MODEL_SPECS["base"], "bytes": len(GOOD), "sha256": hashlib.sha256(GOOD).hexdigest()}
        patched = mock.patch.dict(model_catalog.MODEL_SPECS, {"base": spec})
        patched.start()
        self.addCleanup(patched.stop)

    def fetch(self, content):
        def run(repo, revision):
            self.assertEqual((repo, revision), (MODEL_SPECS["base"]["repo"], MODEL_SPECS["base"]["revision"]))
            snapshot = model_cache_dir(self.root, "base") / "snapshots" / revision
            snapshot.mkdir(parents=True, exist_ok=True)
            (snapshot / "config.json").write_text("{}", encoding="utf8")
            (snapshot / "model.bin").write_bytes(content)
            self.assertFalse(is_model_cached(self.root, "base"), "a model must not look ready before it is checked")
            return str(snapshot)
        return run

    def test_a_checked_and_tried_model_becomes_ready(self):
        tried = []
        install_model(self.root, "base", self.fetch(GOOD), tried.append)
        self.assertEqual(len(tried), 1)
        self.assertTrue(is_model_cached(self.root, "base"))
        self.assertEqual((model_cache_dir(self.root, "base") / "refs" / "main").read_text(), MODEL_SPECS["base"]["revision"])

    def test_a_damaged_file_is_removed_and_can_be_fetched_again(self):
        for damaged in (GOOD[:-1], b"x" * len(GOOD)):
            with self.assertRaisesRegex(RuntimeError, "damaged"):
                install_model(self.root, "base", self.fetch(damaged), lambda folder: self.fail("a damaged model was opened"))
            self.assertFalse(is_model_cached(self.root, "base"))
            self.assertEqual(list(self.root.rglob("model.bin")), [])
        install_model(self.root, "base", self.fetch(GOOD), lambda folder: None)
        self.assertTrue(is_model_cached(self.root, "base"))

    def test_a_model_that_cannot_decode_or_was_interrupted_is_not_ready(self):
        def broken(folder):
            raise ValueError("bad weights")
        with self.assertRaisesRegex(RuntimeError, "could not be used"):
            install_model(self.root, "base", self.fetch(GOOD), broken)
        self.assertTrue((model_cache_dir(self.root, "base") / CHECKING).exists())
        self.assertFalse(is_model_cached(self.root, "base"))

    def test_a_cut_off_file_is_noticed_later(self):
        install_model(self.root, "base", self.fetch(GOOD), lambda folder: None)
        next(self.root.rglob("model.bin")).write_bytes(GOOD[:20])
        self.assertFalse(is_model_cached(self.root, "base"))


if __name__ == "__main__":
    unittest.main()
