import { PathHitTester } from "@fontra/core/path-hit-tester.js";
import { insertPoint } from "@fontra/core/path-functions.js";
import {
  getRibbonPointHalfWidth,
  makeRibbonPoint,
  splitRibbonContourAtPoint,
} from "@fontra/core/ribbon-model.js";
import { VarPackedPath } from "@fontra/core/var-path.js";

export function ribbonKnifePath(data) {
  return VarPackedPath.fromUnpackedContours(
    (data?.contours || []).map((contour) => ({
      isClosed: contour.closed,
      points: contour.points.map((point) => ({ ...point, attrs: { ribbon: point } })),
    }))
  );
}

export function sliceRibbon(data, intersections) {
  const path = ribbonKnifePath(data);
  const tester = new PathHitTester(path);
  tester._ensureAllContoursAreLoaded();
  const groups = new Map();
  for (const hit of intersections) {
    const key = `${hit.contourIndex}/${hit.segmentIndex}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push({
      ...hit,
      segment: tester.contours[hit.contourIndex].segments[hit.segmentIndex],
    });
  }
  const cuts = [];
  const ordered = [...groups.values()].sort(
    (a, b) =>
      b[0].contourIndex - a[0].contourIndex || b[0].segmentIndex - a[0].segmentIndex
  );
  for (const hits of ordered) {
    hits.sort((a, b) => a.t - b.t);
    const { selectedPointIndices } = insertPoint(path, ...hits);
    for (const [i, index] of selectedPointIndices.entries()) {
      const point = path.getPoint(index);
      const hit = hits[i];
      const contour = data.contours[hit.contourIndex];
      const parents = hit.segment.parentPoints;
      const halfWidth = (side) => {
        const a = getRibbonPointHalfWidth(
          parents[0].attrs.ribbon,
          contour.defaultWidth,
          side
        );
        const b = getRibbonPointHalfWidth(
          parents.at(-1).attrs.ribbon,
          contour.defaultWidth,
          side
        );
        return a + (b - a) * hit.t;
      };
      const left = halfWidth("left"),
        right = halfWidth("right");
      const ribbon =
        point.attrs?.ribbon ||
        makeRibbonPoint(
          {
            ...point,
            width: { left, right, linked: left === right },
          },
          data
        );
      path.setPointAttrs(index, { ribbon, knifeCut: true });
    }
  }
  for (const [ci, contour] of path.unpackedContours().entries()) {
    data.contours[ci].points = contour.points.map((point) => {
      const { attrs, ...geometry } = point;
      const result = attrs?.ribbon
        ? { ...attrs.ribbon, ...geometry }
        : makeRibbonPoint(geometry, data);
      if (attrs?.knifeCut) cuts.push(result.id);
      return result;
    });
  }
  for (const id of new Set(cuts)) {
    const contour = data.contours.find((c) => c.points.some((p) => p.id === id));
    splitRibbonContourAtPoint(data, contour.id, id);
  }
}
