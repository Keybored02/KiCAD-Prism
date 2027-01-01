"""Converting a STEP file sent by the page, compressed or not."""
from __future__ import annotations

import gzip
import io
import sys
import unittest
import zipfile
from pathlib import Path
from unittest.mock import patch

_BACKEND = Path(__file__).resolve().parents[1]
if str(_BACKEND) not in sys.path:
    sys.path.insert(0, str(_BACKEND))

from fastapi.testclient import TestClient

from app.api import model_previews
from app.core import errors
from app.main import app
from app.services import step_preview

STEP = _BACKEND.parent / "fixtures/release-studio/usb-pd/packages3D/796638-2.step"
URL = "/api/model-previews/step"


def _zip(**files: bytes) -> bytes:
    packed = io.BytesIO()
    with zipfile.ZipFile(packed, "w", zipfile.ZIP_DEFLATED) as archive:
        for name, data in files.items():
            archive.writestr(name, data)
    return packed.getvalue()


class StepPreviewTests(unittest.TestCase):
    def test_a_plain_a_gzipped_and_a_zipped_file_give_the_same_model(self):
        data = STEP.read_bytes()
        plain = step_preview.convert_step(data)
        self.assertTrue(plain.startswith(b"glTF"))
        for packed in (gzip.compress(data), _zip(part=data)):
            self.assertEqual(len(step_preview.convert_step(packed)), len(plain))

    def test_a_small_archive_cannot_unpack_past_the_limit(self):
        with patch.object(step_preview, "MAX_STEP_BYTES", 1000):
            for packed in (gzip.compress(bytes(100_000)), _zip(part=bytes(100_000)), bytes(1001)):
                with self.subTest(size=len(packed)), self.assertRaises(errors.BadRequest) as raised:
                    step_preview.convert_step(packed)
                self.assertEqual(raised.exception.status_code, 413)

    def test_a_damaged_archive_is_refused(self):
        for packed in (gzip.compress(b"ISO-10303-21;")[:-12], b"PK\x03\x04 not an archive"):
            with self.subTest(packed=packed[:4]), self.assertRaises(errors.BadRequest) as raised:
                step_preview.convert_step(packed)
            self.assertEqual(raised.exception.status_code, 422)


class StepPreviewRouteTests(unittest.TestCase):
    def setUp(self):
        self.client = TestClient(app)

    def test_converts_the_file_in_the_body(self):
        with patch.object(model_previews, "convert_step", return_value=b"glTF binary") as convert:
            answer = self.client.post(URL, content=b"ISO-10303-21;")
        self.assertEqual((answer.status_code, answer.content), (200, b"glTF binary"))
        self.assertEqual(answer.headers["content-type"], "model/gltf-binary")
        convert.assert_called_once_with(b"ISO-10303-21;")

    def test_stops_reading_a_body_past_the_limit(self):
        with patch.object(model_previews, "MAX_STEP_BYTES", 10), patch.object(model_previews, "convert_step") as convert:
            answer = self.client.post(URL, content=iter([b"12345678", b"12345678"]))
        self.assertEqual(answer.status_code, 413)
        convert.assert_not_called()


if __name__ == "__main__":
    unittest.main()
