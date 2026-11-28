import asyncio
import logging
import pathlib
import shutil
from contextlib import aclosing

import pytest

from fontra.backends.designspace import DesignspaceBackend
from fontra.core.fonthandler import FontHandler
from fontra.filesystem.projectmanager import FileSystemProjectManager

mutatorSansDir = pathlib.Path(__file__).resolve().parent / "data" / "mutatorsans"

dsFileName = "MutatorSans.designspace"
mutatorFiles = [
    dsFileName,
    "MutatorSans.designspace",
    "MutatorSansBoldCondensed.ufo",
    "MutatorSansBoldWide.ufo",
    "MutatorSansLightCondensed.ufo",
    "MutatorSansLightCondensedItalic.ufo",
    "MutatorSansLightWide.ufo",
    "MutatorSans_features.fea",
]


@pytest.fixture(scope="session")
def testFontPath(tmp_path_factory):
    tmpDir = tmp_path_factory.mktemp("font")
    for fn in mutatorFiles:
        srcPath = mutatorSansDir / fn
        dstPath = tmpDir / fn
        if srcPath.is_dir():
            shutil.copytree(srcPath, dstPath)
        else:
            shutil.copy(srcPath, dstPath)
    return tmpDir / dsFileName


@pytest.fixture
async def testFontHandler(testFontPath):
    assert testFontPath.exists(), testFontPath
    backend = DesignspaceBackend.fromPath(testFontPath)
    return FontHandler(
        backend=backend,
        projectIdentifier="dummy",
        metaInfoProvider=FileSystemProjectManager(),
    )


class MockRemoteObjectConnection:
    pass


@pytest.mark.asyncio
async def test_fontHandler_basic(testFontHandler):
    async with aclosing(testFontHandler):
        await testFontHandler.startTasks()
        glyph = await testFontHandler.getGlyph(
            "A", connection=MockRemoteObjectConnection()
        )

    layerName, layer = firstLayerItem(glyph)
    assert "light-condensed" == layerName
    assert 32 == len(layer.glyph.path.coordinates)
    assert 20 == layer.glyph.path.coordinates[0]


@pytest.mark.asyncio
async def test_fontHandler_externalChange(testFontHandler):
    async with aclosing(testFontHandler):
        # Fetch features before starting the background tasks, to avoid
        # timing issue with restarting the watcher when the included .fea
        # paths are added
        features = await testFontHandler.getFeatures()
        await testFontHandler.startTasks()
        glyph = await testFontHandler.getGlyph("A")
        layerName, layer = firstLayerItem(glyph)
        assert 20 == layer.glyph.path.coordinates[0]
        fontInfo = await testFontHandler.getFontInfo()
        assert "License same as MutatorMath" in fontInfo.copyright
        assert "# testing external write" not in features.text

        dsDoc = testFontHandler.backend.dsDoc
        ufoPath = pathlib.Path(dsDoc.sources[0].path)
        glifPath = ufoPath / "glyphs" / "A_.glif"
        glifData = glifPath.read_text()
        glifData = glifData.replace('x="20"', 'x="-100"')
        glifPath.write_text(glifData)
        includedFeaturePath = ufoPath.parent / "MutatorSans_features.fea"
        includedFeaturePath.write_text("# testing external write\n")

        fontInfoPath = ufoPath / "fontinfo.plist"
        fontInfoData = fontInfoPath.read_text()
        fontInfoData = fontInfoData.replace("License same as MutatorMath", "-----")
        fontInfoPath.write_text(fontInfoData)

        # We should see the "before", as it's cached
        glyph = await testFontHandler.getGlyph("A")
        layerName, layer = firstLayerItem(glyph)
        assert 20 == layer.glyph.path.coordinates[0]
        fontInfo = await testFontHandler.getFontInfo()
        assert "License same as MutatorMath" in fontInfo.copyright
        features = await testFontHandler.getFeatures()
        assert "# testing external write" not in features.text

        await asyncio.sleep(0.3)

        # We should see the "after", because the external change
        # watcher cleared the cache
        glyph = await testFontHandler.getGlyph("A")
        layerName, layer = firstLayerItem(glyph)
        assert -100 == layer.glyph.path.coordinates[0]
        fontInfo = await testFontHandler.getFontInfo()
        assert "License same as MutatorMath" not in fontInfo.copyright
        features = await testFontHandler.getFeatures()
        assert "# testing external write" in features.text


@pytest.mark.asyncio
async def test_fontHandler_editGlyph(testFontHandler):
    async with aclosing(testFontHandler):
        await testFontHandler.startTasks()
        glyph = await testFontHandler.getGlyph(
            "A", connection=MockRemoteObjectConnection()
        )
        layerName, layer = firstLayerItem(glyph)
        assert 0 == layer.glyph.path.coordinates[1]

        change = {
            "p": ["glyphs", "A", "layers", layerName, "glyph", "path"],
            "f": "=xy",
            "a": [0, 20, 55],
        }
        rollbackChange = {
            "p": ["glyphs", "A", "layers", layerName, "glyph", "path"],
            "f": "=xy",
            "a": [0, 20, 0],
        }

        await testFontHandler.editFinal(
            change,
            rollbackChange,
            "Test edit",
            False,
            connection=MockRemoteObjectConnection(),
        )

        glyph = await testFontHandler.getGlyph(
            "A", connection=MockRemoteObjectConnection()
        )
        layerName, layer = firstLayerItem(glyph)
        assert [20, 55] == layer.glyph.path.coordinates[:2]

        # give the write queue the opportunity to complete
        await testFontHandler.finishWriting()

        dsDoc = testFontHandler.backend.dsDoc
        ufoPath = pathlib.Path(dsDoc.sources[0].path)
        glifPath = ufoPath / "glyphs" / "A_.glif"
        glifData = glifPath.read_text()
        expectedLine = """<point x="20" y="55" type="line"/>"""
        assert expectedLine in glifData

    # give the event loop a moment to clean up
    await asyncio.sleep(0)


@pytest.mark.asyncio
async def test_fontHandler_editGlyph_delete_layer(testFontHandler):
    async with aclosing(testFontHandler):
        await testFontHandler.startTasks()
        glyph = await testFontHandler.getGlyph(
            "A", connection=MockRemoteObjectConnection()
        )

        sourceIndex = 3
        source = glyph.sources[sourceIndex]
        layerName = source.layerName

        dsDoc = testFontHandler.backend.dsDoc
        ufoPath = pathlib.Path(dsDoc.sources[3].path)
        glifPath = ufoPath / "glyphs" / "A_.glif"
        assert glifPath.exists()

        change = {
            "p": ["glyphs", "A"],
            "c": [
                {"p": ["sources"], "f": "-", "a": [sourceIndex]},
                {"p": ["layers"], "f": "d", "a": [layerName]},
            ],
        }
        rollbackChange = {}  # dummy

        await testFontHandler.editFinal(
            change,
            rollbackChange,
            "Test edit",
            False,
            connection=MockRemoteObjectConnection(),
        )

        # give the write queue the opportunity to complete
        await testFontHandler.finishWriting()

        assert not glifPath.exists()

    # give the event loop a moment to clean up
    await asyncio.sleep(0)


@pytest.mark.asyncio
async def test_fontHandler_getData(testFontHandler):
    async with aclosing(testFontHandler):
        await testFontHandler.startTasks()
        unitsPerEm = await testFontHandler.getData("unitsPerEm")
        assert 1000 == unitsPerEm


@pytest.mark.asyncio
async def test_fontHandler_setData(testFontHandler, caplog):
    caplog.set_level(logging.INFO)
    async with aclosing(testFontHandler):
        await testFontHandler.startTasks()
        glyphMap = await testFontHandler.getData("glyphMap")
        assert [65, 97] == glyphMap["A"]
        change = {
            "p": ["glyphMap"],
            "f": "=",
            "a": ["A", [97]],
        }
        rollbackChange = {
            "p": ["glyphMap"],
            "f": "=",
            "a": ["A", [65, 97]],
        }
        await testFontHandler.editFinal(
            change,
            rollbackChange,
            "Test edit",
            False,
            connection=MockRemoteObjectConnection(),
        )

        glyphMap = await testFontHandler.getData("glyphMap")
        assert [97] == glyphMap["A"]
    assert "write to backend -- _putData glyphMap" == caplog.records[0].message


@pytest.mark.asyncio
async def test_fontHandler_setData_unitsPerEm(testFontHandler, caplog):
    caplog.set_level(logging.INFO)
    async with aclosing(testFontHandler):
        await testFontHandler.startTasks()
        unitsPerEm = await testFontHandler.getData("unitsPerEm")
        assert 1000 == unitsPerEm
        change = {
            "f": "=",
            "a": ["unitsPerEm", 2000],
        }
        rollbackChange = {
            "f": "=",
            "a": ["unitsPerEm", 1000],
        }
        await testFontHandler.editFinal(
            change,
            rollbackChange,
            "Test edit",
            False,
            connection=MockRemoteObjectConnection(),
        )

        unitsPerEm = await testFontHandler.getData("unitsPerEm")
        assert 2000 == unitsPerEm

    assert 2000 == await testFontHandler.backend.getUnitsPerEm()
    assert "write to backend -- _putData unitsPerEm" == caplog.records[0].message


@pytest.mark.asyncio
async def test_fontHandler_new_glyph(testFontHandler):
    async with aclosing(testFontHandler):
        await testFontHandler.startTasks()

        newGlyphName = "testglyph"

        dsDoc = testFontHandler.backend.dsDoc
        ufoPath = pathlib.Path(dsDoc.sources[0].path)
        glifPath = ufoPath / "glyphs" / f"{newGlyphName}.glif"
        assert not glifPath.exists()

        newGlyph = {
            "name": newGlyphName,
            "axes": [],
            "sources": [
                {
                    "location": {},
                    "name": "LightCondensed",
                    "layerName": "LightCondensed/foreground",
                }
            ],
            "layers": {
                "LightCondensed/foreground": {
                    "glyph": {
                        "xAdvance": 170,
                        "yAdvance": None,
                        "verticalOrigin": None,
                        "path": {
                            "contourInfo": [{"endPoint": 3, "isClosed": True}],
                            "coordinates": [60, 0, 110, 0, 110, 120, 60, 120],
                            "pointTypes": [0, 0, 0, 0],
                        },
                        "components": [],
                    },
                },
            },
        }

        glyph = await testFontHandler.getGlyph(newGlyphName)
        assert glyph is None
        change = {
            "p": ["glyphs"],
            "f": "=",
            "a": [newGlyphName, newGlyph],
        }
        rollbackChange = {
            "p": ["glyphs"],
            "f": "-",
            "a": [newGlyphName, 1000],
        }

        await testFontHandler.editFinal(
            change,
            rollbackChange,
            "Test edit",
            False,
            connection=MockRemoteObjectConnection(),
        )

        await testFontHandler.finishWriting()
        assert glifPath.exists()


async def test_getBackgroundImage(testFontHandler):
    glyph = await testFontHandler.getGlyph("C")
    bgImage = None
    for layer in glyph.layers.values():
        if layer.glyph.backgroundImage is not None:
            bgImage = layer.glyph.backgroundImage
    assert bgImage is not None

    imageData = await testFontHandler.getBackgroundImage(bgImage.identifier)

    assert imageData["type"] == "png"
    assert len(imageData["data"]) == 81308
    assert isinstance(imageData["data"], str)


async def test_getFeatures(testFontHandler):
    features = await testFontHandler.getFeatures(
        connection=MockRemoteObjectConnection()
    )
    assert features.language == "fea"


async def test_getKerning(testFontHandler):
    kerning = await testFontHandler.getKerning(connection=MockRemoteObjectConnection())
    assert "kern" in kerning


def firstLayerItem(glyph):
    return next(iter(glyph.layers.items()))


class MockProxy:
    def __init__(self):
        self.messages = []

    async def messageFromServer(self, title, message):
        self.messages.append((title, message))


class MockConnectionWithProxy:
    def __init__(self, clientUUID="client-1"):
        self.clientUUID = clientUUID
        self.proxy = MockProxy()


async def test_flush_waits_for_scheduled_write(testFontHandler):
    async with aclosing(testFontHandler):
        handler = testFontHandler
        await handler.startTasks()
        entered, release = asyncio.Event(), asyncio.Event()

        async def write():
            entered.set()
            await release.wait()

        await handler.scheduleDataWrite("fontInfo", write, None)
        await entered.wait()
        flushing = asyncio.create_task(handler.flushChanges())
        await asyncio.sleep(0)
        assert not flushing.done()
        release.set()
        assert (await flushing)["ok"] is True


async def test_flush_reports_a_reverted_write_until_acknowledged(testFontHandler):
    async with aclosing(testFontHandler):
        handler = testFontHandler
        await handler.startTasks()
        connection = MockConnectionWithProxy()

        async def failingWrite():
            raise OSError("disk is full")

        await handler.scheduleDataWrite(
            "fontInfo", failingWrite, connection, reloadPattern={"fontInfo": None}
        )
        await handler.finishWriting()
        assert connection.proxy.messages

        result = await handler.flushChanges(connection=connection)
        assert result["ok"] is False
        assert result["writeErrorSerial"] == 1
        assert "disk is full" in result["error"]

        await handler.acknowledgeWriteError(1, connection=connection)
        acknowledged = await handler.flushChanges(connection=connection)
        assert acknowledged["ok"] is True
        assert acknowledged["error"] is None

        await handler.scheduleDataWrite(
            "fontInfo", failingWrite, connection, reloadPattern={"fontInfo": None}
        )
        await handler.finishWriting()
        again = await handler.flushChanges(connection=connection)
        assert again["ok"] is False
        assert again["writeErrorSerial"] == 2


async def test_acknowledge_write_error_rejects_bad_serials(testFontHandler):
    async with aclosing(testFontHandler):
        handler = testFontHandler
        await handler.startTasks()
        connection = MockConnectionWithProxy()
        for bad in (-1, 1.5, True, "1"):
            with pytest.raises(ValueError):
                await handler.acknowledgeWriteError(bad, connection=connection)
        with pytest.raises(ValueError):
            await handler.acknowledgeWriteError(1, connection=connection)


async def test_aclose_drains_before_backend_close():
    events = []

    class Backend:
        async def aclose(self):
            events.append("backend-close")

    handler = FontHandler(
        backend=Backend(),
        projectIdentifier="test",
        metaInfoProvider=FileSystemProjectManager(),
    )

    async def finish():
        events.append("drain")

    handler.finishWriting = finish
    handler._processWritesTask = asyncio.create_task(asyncio.sleep(60))
    await handler.aclose()
    assert events == ["drain", "backend-close"]


async def test_aclose_is_idempotent_for_concurrent_callers():
    events = []

    class Backend:
        async def aclose(self):
            events.append("backend-close")

    handler = FontHandler(
        backend=Backend(),
        projectIdentifier="test",
        metaInfoProvider=FileSystemProjectManager(),
    )
    await asyncio.gather(handler.aclose(), handler.aclose(), handler.aclose())
    assert events == ["backend-close"]
    await handler.aclose()
    assert events == ["backend-close"]


async def test_aclose_propagates_a_drain_error_without_closing(testFontHandler):
    async with aclosing(testFontHandler):
        handler = testFontHandler
        await handler.startTasks()

        async def failingFinish():
            raise OSError("disk is full")

        handler.finishWriting = failingFinish
        with pytest.raises(OSError):
            await handler.aclose()
        assert handler._closed is False
        assert handler._closing is False

        del handler.finishWriting
        await handler.aclose()
        assert handler._closed is True


async def test_external_changes_admitted_before_closing_are_awaited(testFontHandler):
    async with aclosing(testFontHandler):
        handler = testFontHandler
        await handler.startTasks()
        entered, release = asyncio.Event(), asyncio.Event()
        order = []

        async def slowReload(reloadPattern):
            entered.set()
            await release.wait()
            order.append("external-change-done")

        handler.reloadData = slowReload
        # None forces the reload branch; an empty dict is falsy and would skip it.
        changeTask = asyncio.create_task(handler.processExternalChanges(None))
        await entered.wait()
        closeTask = asyncio.create_task(handler.aclose())
        await asyncio.sleep(0)
        assert not closeTask.done()
        release.set()
        await changeTask
        await closeTask
        order.append("closed")
        assert order == ["external-change-done", "closed"]

        late = []

        async def lateReload(pattern):
            late.append(pattern)

        handler.reloadData = lateReload
        await handler.processExternalChanges(None)
        assert late == []
