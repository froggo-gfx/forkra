import hashlib
import importlib.util
import json
import pathlib
import sys
import types

import pytest

HOOK = pathlib.Path(__file__).resolve().parent.parent / "scripts/bundler_build_hook.py"
VIEWS = ["editor", "fontoverview", "fontinfo", "applicationsettings"]


@pytest.fixture
def hook(monkeypatch):
    # The hook subclasses hatchling's interface; the tests need no hatchling.
    interface = types.ModuleType("hatchling.builders.hooks.plugin.interface")
    interface.BuildHookInterface = object
    for name in ["hatchling", "hatchling.builders", "hatchling.builders.hooks"]:
        monkeypatch.setitem(sys.modules, name, types.ModuleType(name))
    monkeypatch.setitem(sys.modules, "hatchling.builders.hooks.plugin", interface)
    monkeypatch.setitem(
        sys.modules, "hatchling.builders.hooks.plugin.interface", interface
    )
    spec = importlib.util.spec_from_file_location("bundler_build_hook", HOOK)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    calls = []
    monkeypatch.setattr(
        module.subprocess, "check_output", lambda *a, **k: calls.append(a[0])
    )
    module.npm_calls = calls
    return module


def _sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


@pytest.fixture
def checkout(tmp_path):
    client = tmp_path / "src/fontra/client"
    (client / "js").mkdir(parents=True)
    (client / "third-party").mkdir()
    (client / "js/app.js").write_text("app")
    for view in VIEWS:
        (client / f"{view}.html").write_text(
            '<link href="/css/x.css"><script src="js/app.js"></script>'
            '<a href="https://example.com/">x</a>'
        )
    (client / "css").mkdir()
    (client / "css/x.css").write_text("x")
    (tmp_path / "src-js").mkdir()
    (tmp_path / "src-js/main.js").write_text("source")
    (tmp_path / "package-lock.json").write_text("{}")
    inputs = ["package-lock.json", "src-js/main.js"]
    assets = [
        p.relative_to(tmp_path).as_posix()
        for p in client.rglob("*")
        if p.is_file() and "third-party" not in p.parts
    ]
    manifest = {
        "inputs": {p: _sha(tmp_path / p) for p in inputs},
        "assets": {p: _sha(tmp_path / p) for p in assets},
    }
    (client / "desktop-build-manifest.json").write_text(json.dumps(manifest))
    return tmp_path


def test_default_route_still_bundles(hook, checkout):
    hook.prepare_client(checkout, {})
    assert hook.npm_calls == ["npm install", "npm run bundle"]
    assert not (checkout / "src/fontra/client/third-party").exists()


def test_prebuilt_route_verifies_and_skips_npm(hook, checkout):
    hook.prepare_client(checkout, {"FONTRA_USE_PREBUILT_CLIENT": "1"})
    assert hook.npm_calls == []
    assert (checkout / "src/fontra/client/third-party").exists()


@pytest.mark.parametrize(
    "damage",
    [
        lambda root: (root / "src/fontra/client/js/app.js").unlink(),
        lambda root: (root / "src/fontra/client/css/x.css").write_text("changed"),
        lambda root: (root / "src-js/main.js").write_text("edited source"),
        lambda root: (root / "src/fontra/client/desktop-build-manifest.json").unlink(),
        lambda root: (root / "src/fontra/client/fontinfo.html").write_text(
            '<script src="js/missing.js"></script>'
        ),
    ],
)
def test_prebuilt_route_rejects_missing_or_stale(hook, checkout, damage):
    damage(checkout)
    with pytest.raises(RuntimeError):
        hook.prepare_client(checkout, {"FONTRA_USE_PREBUILT_CLIENT": "1"})
    assert hook.npm_calls == []
