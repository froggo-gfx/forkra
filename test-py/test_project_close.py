import asyncio
import pathlib
import shutil

import pytest

from fontra.filesystem.projectmanager import FileSystemProjectManager

commonFontsDir = pathlib.Path(__file__).parent.parent / "test-common" / "fonts"


@pytest.fixture
def projectPath(tmp_path):
    srcPath = commonFontsDir / "MutatorSans.fontra"
    dstPath = tmp_path / "MutatorSans.fontra"
    shutil.copytree(srcPath, dstPath)
    return dstPath


class FakeConnection:
    clientUUID = "c1"


async def test_reopen_waits_for_a_slow_close_instead_of_a_second_backend(projectPath):
    manager = FileSystemProjectManager(rootPath=projectPath.parent)
    identifier = projectPath.name

    handler = await manager.getRemoteSubject(identifier, "token")
    firstBackend = handler.backend

    entered, release = asyncio.Event(), asyncio.Event()

    async def slowFinish():
        entered.set()
        await release.wait()

    handler.finishWriting = slowFinish

    async def disconnect():
        async with handler.useConnection(FakeConnection()):
            pass

    disconnectTask = asyncio.create_task(disconnect())
    await entered.wait()
    assert identifier in manager._closingHandlers

    reopenTask = asyncio.create_task(manager.getRemoteSubject(identifier, "token"))
    await asyncio.sleep(0)
    assert not reopenTask.done()
    assert manager.fontHandlers[identifier] is handler
    assert handler.backend is firstBackend

    release.set()
    await disconnectTask
    newHandler = await reopenTask

    assert identifier not in manager._closingHandlers
    assert newHandler is not handler
    assert newHandler.backend is not firstBackend
    assert manager.fontHandlers[identifier] is newHandler

    await manager.aclose()


async def test_a_failed_close_keeps_the_live_handler_visible_to_server_cleanup(
    projectPath,
):
    manager = FileSystemProjectManager(rootPath=projectPath.parent)
    identifier = projectPath.name

    handler = await manager.getRemoteSubject(identifier, "token")

    async def failingFinish():
        raise OSError("disk is full")

    handler.finishWriting = failingFinish

    with pytest.raises(OSError):
        async with handler.useConnection(FakeConnection()):
            pass

    assert manager.fontHandlers[identifier] is handler
    assert handler._closed is False

    del handler.finishWriting
    await manager.aclose()
    assert handler._closed is True
