import hashlib
import json
import pathlib
import re
import shutil
import subprocess

from hatchling.builders.hooks.plugin.interface import BuildHookInterface

CLIENT = pathlib.Path("src/fontra/client")
VIEWS = ["editor", "fontoverview", "fontinfo", "applicationsettings"]
# Written by the desktop build after `npm run bundle`: SHA-256 of the bundle inputs and built
# assets.
MANIFEST = CLIENT / "desktop-build-manifest.json"
PREBUILT_FLAG = "FONTRA_USE_PREBUILT_CLIENT"


class RollupBuildHook(BuildHookInterface):
    def initialize(self, version, build_data):
        import os

        prepare_client(pathlib.Path(__file__).resolve().parent.parent, os.environ)


def prepare_client(root, environ):
    """Bundle the client, or with FONTRA_USE_PREBUILT_CLIENT=1 verify the existing
    bundle against its manifest. A missing or stale asset fails the install.
    """
    if environ.get(PREBUILT_FLAG) == "1":
        verify_prebuilt_client(root)
        return
    path = root / CLIENT / "third-party"
    if path.exists():
        shutil.rmtree(path)
    subprocess.check_output("npm install", shell=True)
    subprocess.check_output("npm run bundle", shell=True)


def verify_prebuilt_client(root):
    manifestPath = root / MANIFEST
    if not manifestPath.is_file():
        raise RuntimeError(f"{PREBUILT_FLAG}=1 but {MANIFEST.as_posix()} is missing")
    manifest = json.loads(manifestPath.read_text(encoding="utf-8"))
    for group in ["inputs", "assets"]:
        for relative, expected in manifest[group].items():
            path = root / relative
            if not path.is_file():
                raise RuntimeError(f"prebuilt client: {relative} is missing")
            if _sha256(path) != expected:
                raise RuntimeError(f"prebuilt client: {relative} is stale")
    for view in VIEWS:
        html = root / CLIENT / f"{view}.html"
        if not html.is_file():
            raise RuntimeError(f"prebuilt client: {view}.html is missing")
        for reference in _localReferences(html.read_text(encoding="utf-8")):
            if not (root / CLIENT / reference).is_file():
                raise RuntimeError(
                    f"prebuilt client: {view}.html refers to missing {reference}"
                )


def _localReferences(html):
    for match in re.finditer(r'(?:src|href)="([^"#?]+)', html):
        reference = match.group(1)
        if re.match(r"[a-z]+:|//", reference):
            continue
        yield reference.lstrip("/")


def _sha256(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()
