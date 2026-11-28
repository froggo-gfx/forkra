import {
  computeMarkerSignature,
  markerIndicesChanged,
  markerIsStale,
  nearestOnCurvePlace,
  nearestOnCurvePoint,
  nearestPlaceOnRibbon,
  refreshedMarkers,
  resolveMarkerEnd,
  withAnchorPosition,
} from "@fontra/core/marker-model.js";
import { VarPackedPath } from "@fontra/core/var-path.js";
import { expect } from "chai";

function squarePath() {
  const path = new VarPackedPath();
  path.appendUnpackedContour({
    points: [
      { x: 0, y: 0 },
      { x: 100, y: 0 },
      { x: 100, y: 100 },
      { x: 0, y: 100 },
    ],
    isClosed: true,
  });
  return path;
}

function rayEndOn(path, contourIndex = 0, segmentIndex = 0, t = 0.5) {
  return withAnchorPosition(
    { kind: "pathSegment", contourIndex, segmentIndex, t },
    path
  );
}

function markerWith(end, path = squarePath()) {
  return {
    id: "m1",
    ends: [end, { kind: "cast" }],
    signature: computeMarkerSignature(path),
  };
}

function resolveAgainst(end, path, marker = markerWith(end)) {
  return resolveMarkerEnd(end, {
    path,
    indicesChanged: markerIndicesChanged(marker, path),
  });
}

describe("marker anchoring — the three cases", () => {
  it("remembers where the anchor was, so it can be checked later", () => {
    const end = rayEndOn(squarePath());
    expect(end.at).to.deep.include({ x: 50, y: 0 });
  });

  it("rides geometry that moved without changing the point count", () => {
    const end = rayEndOn(squarePath());
    const moved = squarePath();
    moved.coordinates[2] = 200;
    const resolved = resolveAgainst(end, moved);
    expect(resolved.verdict).to.equal("ok");
    expect(resolved.point.x).to.be.closeTo(100, 0.001);
    expect(markerIsStale(markerWith(end), moved)).to.equal(false);
  });

  it("survives an inserted point when the outline is unchanged", () => {
    const end = rayEndOn(squarePath(), 0, 1);
    const before = resolveAgainst(end, squarePath());

    const grown = squarePath();
    grown.insertPoint(0, 1, { x: 50, y: 0 });

    const after = resolveAgainst(end, grown);
    expect(after.verdict).to.equal("ok");
    expect(after.point.x).to.be.closeTo(before.point.x, 0.001);
    expect(after.point.y).to.be.closeTo(before.point.y, 0.001);
    expect(after.end.segmentIndex).to.not.equal(end.segmentIndex);
    expect(markerIsStale(markerWith(end), grown)).to.equal(false);
  });

  it("survives a whole new contour appearing elsewhere", () => {
    const end = rayEndOn(squarePath());
    const more = squarePath();
    more.appendUnpackedContour({
      points: [
        { x: 300, y: 0 },
        { x: 400, y: 0 },
        { x: 400, y: 100 },
      ],
      isClosed: true,
    });
    expect(markerIsStale(markerWith(end), more)).to.equal(false);
    expect(resolveAgainst(end, more).verdict).to.equal("ok");
  });

  it("stales in place when the geometry under it is gone", () => {
    const end = rayEndOn(squarePath(), 0, 1);
    const wrecked = squarePath();
    wrecked.deletePoint(0, 1);
    wrecked.deletePoint(0, 1);

    const resolved = resolveAgainst(end, wrecked);
    expect(resolved.verdict).to.equal("stale");
    expect(resolved.point).to.deep.include({ x: end.at.x, y: end.at.y });
    expect(markerIsStale(markerWith(end), wrecked)).to.equal(true);
  });

  it("comes back when the geometry is restored, which is the undo property", () => {
    const end = rayEndOn(squarePath(), 0, 1);
    const wrecked = squarePath();
    wrecked.deletePoint(0, 1);
    wrecked.deletePoint(0, 1);
    expect(markerIsStale(markerWith(end), wrecked)).to.equal(true);
    expect(markerIsStale(markerWith(end), squarePath())).to.equal(false);
  });

  it("reversing a contour leaves the marker where it was", () => {
    const end = rayEndOn(squarePath(), 0, 1);
    const before = resolveAgainst(end, squarePath());

    const reversed = new VarPackedPath();
    reversed.appendUnpackedContour({
      points: [
        { x: 0, y: 100 },
        { x: 100, y: 100 },
        { x: 100, y: 0 },
        { x: 0, y: 0 },
      ],
      isClosed: true,
    });
    const after = resolveAgainst(end, reversed);
    expect(after.verdict).to.equal("ok");
    expect(after.point.x).to.be.closeTo(before.point.x, 0.001);
    expect(after.point.y).to.be.closeTo(before.point.y, 0.001);
  });
});

describe("marker anchoring — a dimension's ends", () => {
  function pointEndOn(path, contourIndex, pointIndex) {
    return withAnchorPosition({ kind: "pathPoint", contourIndex, pointIndex }, path);
  }

  function dimensionWith(end, path) {
    return {
      id: "m1",
      ends: [end, { kind: "pathPoint", contourIndex: 0, pointIndex: 0 }],
      signature: computeMarkerSignature(path),
    };
  }

  function fivePointPath() {
    const path = squarePath();
    path.insertPoint(0, 1, { x: 50, y: 0 });
    return path;
  }

  it("survives a point deleted from its own contour", () => {
    const start = fivePointPath();
    const end = pointEndOn(start, 0, 3);
    const marker = dimensionWith(end, start);

    const shrunk = fivePointPath();
    shrunk.deletePoint(0, 1);

    const resolved = resolveMarkerEnd(end, {
      path: shrunk,
      indicesChanged: markerIndicesChanged(marker, shrunk),
    });
    expect(resolved.verdict).to.equal("ok");
    expect(resolved.point).to.deep.include({ x: 100, y: 100 });
    expect(resolved.end.pointIndex).to.equal(2);
    expect(markerIsStale(marker, shrunk)).to.equal(false);
  });

  it("survives a point inserted on its own contour", () => {
    const start = squarePath();
    const end = pointEndOn(start, 0, 2);
    const marker = dimensionWith(end, start);

    const grown = squarePath();
    grown.insertPoint(0, 1, { x: 50, y: 0 });

    expect(markerIsStale(marker, grown)).to.equal(false);
    const resolved = resolveMarkerEnd(end, {
      path: grown,
      indicesChanged: markerIndicesChanged(marker, grown),
    });
    expect(resolved.point).to.deep.include({ x: 100, y: 100 });
  });

  it("stales when its own point is the one deleted", () => {
    const start = fivePointPath();
    const end = pointEndOn(start, 0, 1);
    const marker = dimensionWith(end, start);

    const shrunk = fivePointPath();
    shrunk.deletePoint(0, 1);

    expect(markerIsStale(marker, shrunk)).to.equal(true);
  });

  it("does not slide onto the nearest place on a segment", () => {
    const start = fivePointPath();
    const end = pointEndOn(start, 0, 1);
    const marker = dimensionWith(end, start);
    const shrunk = fivePointPath();
    shrunk.deletePoint(0, 1);

    const resolved = resolveMarkerEnd(end, {
      path: shrunk,
      indicesChanged: markerIndicesChanged(marker, shrunk),
    });
    expect(resolved.verdict).to.equal("stale");
  });
});

describe("marker anchoring — the centerline", () => {
  const ribbonData = {
    contours: [
      {
        id: "c1",
        closed: false,
        points: [
          { id: "p1", x: 0, y: 50 },
          { id: "p2", x: 100, y: 50 },
        ],
      },
    ],
  };

  it("finds the place on a centerline nearest a point", () => {
    const found = nearestPlaceOnRibbon(ribbonData, { x: 40, y: 55 });
    expect(found.end.kind).to.equal("ribbonPoint");
    expect(found.end.contourId).to.equal("c1");
    expect(found.end.pointId).to.equal("p1");
    expect(found.point.x).to.be.closeTo(40, 0.001);
    expect(found.point.y).to.be.closeTo(50, 0.001);
    expect(found.distance).to.be.closeTo(5, 0.001);
  });

  it("reports nothing when there is no ribbon", () => {
    expect(nearestPlaceOnRibbon(null, { x: 0, y: 0 })).to.equal(undefined);
    expect(nearestPlaceOnRibbon({ contours: [] }, { x: 0, y: 0 })).to.equal(undefined);
  });

  it("resolves the end it produced", () => {
    const found = nearestPlaceOnRibbon(ribbonData, { x: 40, y: 55 });
    const resolved = resolveMarkerEnd(found.end, { path: squarePath(), ribbonData });
    expect(resolved.verdict).to.equal("ok");
    expect(resolved.point.x).to.be.closeTo(40, 0.001);
  });

  it("never stales, because a ribbon point carries a stable id", () => {
    const found = nearestPlaceOnRibbon(ribbonData, { x: 40, y: 55 });
    const marker = {
      id: "m1",
      ends: [found.end, { kind: "cast" }],
      signature: computeMarkerSignature(squarePath()),
    };
    const wrecked = squarePath();
    wrecked.deleteContour(0);
    expect(markerIsStale(marker, wrecked, ribbonData)).to.equal(false);
  });
});

describe("marker anchoring — off the geometry", () => {
  it("stales a marker that names no geometry", () => {
    const end = { kind: "free", x: 500, y: 500 };
    const resolved = resolveAgainst(end, squarePath());
    expect(resolved.verdict).to.equal("stale");
    expect(resolved.point).to.deep.include({ x: 500, y: 500 });
    expect(markerIsStale(markerWith(end), squarePath())).to.equal(true);
  });
});

describe("marker anchoring — on-curve points", () => {
  it("skips the off-curve points when looking for the nearest point", () => {
    const path = new VarPackedPath();
    path.appendUnpackedContour({
      points: [
        { x: 0, y: 0 },
        { x: 30, y: 90, type: "cubic" },
        { x: 70, y: 90, type: "cubic" },
        { x: 100, y: 0 },
      ],
      isClosed: true,
    });
    const found = nearestOnCurvePoint(path, { x: 32, y: 88 });
    expect(found.pointIndex).to.equal(0);
  });

  it("finds nothing on a path with no points", () => {
    expect(nearestOnCurvePoint(new VarPackedPath(), { x: 0, y: 0 })).to.equal(
      undefined
    );
  });

  it("names an on-curve point as a place on the outline", () => {
    const place = nearestOnCurvePlace(squarePath(), { x: 2, y: 3 });
    expect(place.distance).to.be.closeTo(Math.hypot(2, 3), 0.001);
    expect(place.point).to.deep.include({ x: 0, y: 0 });
    expect(place.end.kind).to.equal("pathSegment");
    expect(resolveAgainst(place.end, squarePath()).point).to.deep.include({
      x: 0,
      y: 0,
    });
  });

  it("names an on-curve point on a later contour", () => {
    const path = squarePath();
    path.appendUnpackedContour({
      points: [
        { x: 200, y: 0 },
        { x: 300, y: 0 },
        { x: 300, y: 100 },
      ],
      isClosed: true,
    });
    const place = nearestOnCurvePlace(path, { x: 298, y: 97 });
    expect(place.end).to.include({ contourIndex: 1, segmentIndex: 2, t: 0 });
    expect(resolveAgainst(place.end, path).point).to.deep.include({
      x: 300,
      y: 100,
    });
  });
});

describe("marker anchoring - the remembered position goes out of date", () => {
  function ridingMarker() {
    const end = rayEndOn(squarePath(), 0, 0, 0.5);
    const marker = markerWith(end);
    const moved = squarePath();
    moved.coordinates[1] = -40;
    moved.coordinates[3] = -40;
    return { marker, moved };
  }

  it("breaks a riding marker when a point is inserted, if the memory is left alone", () => {
    const { marker, moved } = ridingMarker();
    const grown = moved.copy();
    grown.insertPoint(0, 1, { x: 50, y: -40 });
    expect(markerIsStale(marker, grown)).to.equal(true);
  });

  it("survives the same insertion once the memory is brought up to date", () => {
    const { marker, moved } = ridingMarker();
    const refreshed = refreshedMarkers([marker], moved, null);
    expect(refreshed[0].ends[0].at).to.deep.include({ x: 50, y: -40 });
    const grown = moved.copy();
    grown.insertPoint(0, 1, { x: 50, y: -40 });
    expect(markerIsStale(refreshed[0], grown)).to.equal(false);
  });

  it("leaves a stale marker exactly as it is", () => {
    const end = rayEndOn(squarePath(), 0, 0, 0.5);
    const marker = markerWith(end);
    const shrunk = squarePath();
    shrunk.deleteContour(0);
    expect(refreshedMarkers([marker], shrunk, null)).to.equal(null);
  });

  it("writes nothing when nothing moved", () => {
    const marker = markerWith(rayEndOn(squarePath()));
    expect(refreshedMarkers([marker], squarePath(), null)).to.equal(null);
  });
});
