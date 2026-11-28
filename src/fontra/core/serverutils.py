from types import FunctionType

from .classes import structure, unstructure
from .path import PackedPath

# Imported lazily: clipboard loads the UFO backend.

apiFunctions: dict[str, FunctionType] = {}


def api(func):
    apiFunctions[func.__name__] = func
    return func


@api
def parseClipboard(data):
    from . import clipboard

    return unstructure(clipboard.parseClipboard(data))


@api
def unionPath(path):
    from . import pathops

    return unstructure(pathops.unionPath(structure(path, PackedPath)))


@api
def subtractPath(pathA, pathB):
    from . import pathops

    pathA = structure(pathA, PackedPath)
    pathB = structure(pathB, PackedPath)
    return unstructure(pathops.subtractPath(pathA, pathB))


@api
def intersectPath(pathA, pathB):
    from . import pathops

    pathA = structure(pathA, PackedPath)
    pathB = structure(pathB, PackedPath)
    return unstructure(pathops.intersectPath(pathA, pathB))


@api
def excludePath(pathA, pathB):
    from . import pathops

    pathA = structure(pathA, PackedPath)
    pathB = structure(pathB, PackedPath)
    return unstructure(pathops.excludePath(pathA, pathB))
