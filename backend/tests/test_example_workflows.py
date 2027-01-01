"""The example workflows that the guides offer to import."""

import importlib.util
import unittest
from hashlib import sha256
from pathlib import Path

from app.services.workflows import exchange

ROOT = Path(__file__).parents[2]


def _packer():
    spec = importlib.util.spec_from_file_location("pack_example_workflows", ROOT / "scripts/pack_example_workflows.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


class ExampleWorkflowTests(unittest.TestCase):
    def test_each_can_be_imported_with_all_its_files(self) -> None:
        packer = _packer()
        packed = dict(packer.pack(folder) for folder in packer.SOURCES.iterdir())
        self.assertEqual(set(packed), {path.name for path in packer.PACKED.iterdir()})
        for name, content in packed.items():
            with self.subTest(name):
                hint = "run python scripts/pack_example_workflows.py"
                self.assertEqual((packer.PACKED / name).read_bytes().replace(b"\r\n", b"\n"), content, hint)
                definition, files = exchange.read(name, content)
                self.assertEqual(
                    {file.name: file.sha256 for file in definition.files},
                    {file: sha256(text).hexdigest() for file, text in files.items()},
                )


if __name__ == "__main__":
    unittest.main()
