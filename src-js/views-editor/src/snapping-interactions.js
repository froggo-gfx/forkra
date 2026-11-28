import {
  eventMatchesActionShortCut,
  makeHoldKeyRelease,
} from "@fontra/core/actions.js";
import {
  getRibbonData,
  getRibbonPointAddress,
  getRibbonEdgePointEndpoints,
  resolveGeneratedPointProvenance,
} from "@fontra/core/ribbon-model.js";
import {
  KIND,
  SNAP_PARAMETERS,
  candidatePull,
  collectCandidates,
  makeLineCandidate,
  resolveSnap,
  resolveSnapForPoints,
  roundSnapped,
} from "@fontra/core/snapping.js";
import { parseSelection } from "@fontra/core/utils.ts";
import { constrainHorVer, constrainHorVerDiag } from "./edit-behavior.js";

function segmentAngle(from, to) {
  return (Math.atan2(to.y - from.y, to.x - from.x) * 180) / Math.PI;
}

// Segment records: straights give a direction, curves their end tangents.
function* iterPathSegments(path) {
  for (let contourIndex = 0; contourIndex < path.numContours; contourIndex++) {
    for (const segment of path.iterContourSegmentPointIndices(contourIndex)) {
      const pointIndices = segment.pointIndices;
      if (segment.type === "quadBlob" || pointIndices.length < 2) {
        continue;
      }
      const points = pointIndices.map((i) => path.getPoint(i));
      if (points.some((point) => !point)) {
        continue;
      }
      if (segment.type === "line") {
        yield {
          pointIndices,
          candidate: {
            type: "line",
            x: points[0].x,
            y: points[0].y,
            angle: segmentAngle(points[0], points[1]),
          },
        };
        continue;
      }
      const last = points.length - 1;
      if (points.length === 4) {
        yield {
          pointIndices,
          curve: { points: points.map((p) => ({ x: p.x, y: p.y })) },
        };
      }
      yield {
        pointIndices,
        candidate: {
          type: "tangent",
          x: points[0].x,
          y: points[0].y,
          angle: segmentAngle(points[0], points[1]),
        },
      };
      yield {
        pointIndices,
        candidate: {
          type: "tangent",
          x: points[last].x,
          y: points[last].y,
          angle: segmentAngle(points[last], points[last - 1]),
        },
      };
    }
  }
}

// Exclusion by provenance, not geometry.
function movedRibbonPointKeys(
  sceneController,
  movedPointIndices,
  { keepSelectedRibbonPoints = false } = {}
) {
  // Selected means moved, except for the pen, which keeps its anchor selected as a target.
  const moved = new Set(
    keepSelectedRibbonPoints
      ? []
      : parseSelection(sceneController.selection).ribbonPoint || []
  );
  const positionedGlyph = sceneController.sceneModel.getSelectedPositionedGlyph();
  const path = positionedGlyph?.glyph?.path;
  const ribbonData = getRibbonData(positionedGlyph?.glyph);
  if (!path || !ribbonData) {
    return moved;
  }
  for (const pointIndex of movedPointIndices) {
    const provenance = resolveGeneratedPointProvenance(ribbonData, path, pointIndex);
    if (provenance) {
      moved.add(`${provenance.contourId}/${provenance.pointId}`);
    }
  }
  return moved;
}

// `excluded` is the moving geometry; `ownGenerated` moves too but is weightless by default.
function partitionMovedPointIndices(sceneController, movedPointIndices, sceneOptions) {
  const excluded = new Set(movedPointIndices);
  const ownGenerated = new Set();
  const positionedGlyph = sceneController.sceneModel.getSelectedPositionedGlyph();
  const path = positionedGlyph?.glyph?.path;
  const ribbonData = getRibbonData(positionedGlyph?.glyph);
  if (!path || !ribbonData) {
    return { excluded, ownGenerated };
  }

  const movedRibbonPoints = movedRibbonPointKeys(
    sceneController,
    excluded,
    sceneOptions
  );
  if (!movedRibbonPoints.size) {
    return { excluded, ownGenerated };
  }

  for (let pointIndex = 0; pointIndex < path.numPoints; pointIndex++) {
    if (excluded.has(pointIndex)) {
      continue;
    }
    const provenance = resolveGeneratedPointProvenance(ribbonData, path, pointIndex);
    if (
      provenance &&
      movedRibbonPoints.has(`${provenance.contourId}/${provenance.pointId}`)
    ) {
      ownGenerated.add(pointIndex);
    }
  }
  return { excluded, ownGenerated };
}

function* iterRibbonCurves(contour) {
  const points = contour.points || [];
  const onCurveIndices = [];
  for (let i = 0; i < points.length; i++) {
    if (!points[i].type) {
      onCurveIndices.push(i);
    }
  }
  const pairs = [];
  for (let i = 0; i < onCurveIndices.length - 1; i++) {
    pairs.push([onCurveIndices[i], onCurveIndices[i + 1]]);
  }
  if (contour.closed && onCurveIndices.length > 1) {
    pairs.push([onCurveIndices.at(-1), points.length + onCurveIndices[0]]);
  }
  for (const [startIndex, endIndex] of pairs) {
    const span = [];
    for (let i = startIndex; i <= endIndex; i++) {
      span.push(points[i % points.length]);
    }
    if (span.length !== 4) {
      continue;
    }
    yield {
      points: span.map((point) => ({ x: point.x, y: point.y })),
      pointIds: span.map((point) => point.id),
    };
  }
}

function isOrthogonalAngle({ x, y }) {
  return Math.abs(x) < 1e-9 || Math.abs(y) < 1e-9;
}

// Shift constrains to a line through the anchor; `orthogonal` allows only horizontal or vertical.
export function constraintLineForDelta(delta, anchor, { orthogonal = false } = {}) {
  if (!anchor) {
    return null;
  }
  const constrained = (orthogonal ? constrainHorVer : constrainHorVerDiag)(delta);
  if (!constrained.x && !constrained.y) {
    return null;
  }
  return makeLineCandidate({
    x: anchor.x,
    y: anchor.y,
    angle: (Math.atan2(constrained.y, constrained.x) * 180) / Math.PI,
    // A held constraint's kind matters only at crossings.
    kind: isOrthogonalAngle(constrained) ? KIND.ORTHOGONAL : KIND.DIAGONAL,
    source: { x: anchor.x, y: anchor.y },
  });
}

export function selectedPointIndices(sceneController) {
  return parseSelection(sceneController.selection).point || [];
}

// On-curves only, except a handle drag asks about its own handle.
export function draggedSnapPositions(sceneController, layerGlyph) {
  const path = layerGlyph?.path;
  const positions = [];
  if (path) {
    const selected = selectedPointIndices(sceneController);
    const onCurves = selected.filter((i) => !path.getPoint(i)?.type);
    for (const i of onCurves.length ? onCurves : selected) {
      const point = path.getPoint(i);
      if (point) {
        positions.push({ x: point.x, y: point.y, key: i });
      }
    }
  }

  const ribbonData = getRibbonData(layerGlyph);
  for (const key of parseSelection(sceneController.selection).ribbonPoint || []) {
    const [contourId, pointId] = key.split("/").map(Number);
    const address = getRibbonPointAddress(ribbonData, contourId, pointId);
    if (address?.point) {
      positions.push({ x: address.point.x, y: address.point.y, key });
    }
  }
  return positions;
}

// Rules can hold a point back (a one-handle smooth point keeps its straight), so snapping asks where each anchor lands. Points the rules do not place follow the pointer.
export function landedSnapAnchors(starts, rawDelta, positionsForDelta) {
  const landed = positionsForDelta(rawDelta);
  const stepX = positionsForDelta({ x: rawDelta.x + 1, y: rawDelta.y });
  const stepY = positionsForDelta({ x: rawDelta.x, y: rawDelta.y + 1 });
  return starts.map((start) => {
    const at = landed.get(start.key);
    if (!at) {
      return { x: start.x + rawDelta.x, y: start.y + rawDelta.y };
    }
    return { ...at, ...anchorTravel(at, stepX.get(start.key), stepY.get(start.key)) };
  });
}

function anchorTravel(at, atStepX, atStepY) {
  const ax = atStepX.x - at.x;
  const ay = atStepX.y - at.y;
  const bx = atStepY.x - at.x;
  const by = atStepY.y - at.y;
  if (Math.abs(ax * by - ay * bx) > 1e-6) {
    return {};
  }
  const [dx, dy] = Math.hypot(ax, ay) >= Math.hypot(bx, by) ? [ax, ay] : [bx, by];
  if (Math.hypot(dx, dy) < 1e-6) {
    return { fixed: true };
  }
  return {
    constraint: makeLineCandidate({
      x: at.x,
      y: at.y,
      angle: (Math.atan2(dy, dx) * 180) / Math.PI,
      kind: isOrthogonalAngle({ x: dx, y: dy }) ? KIND.ORTHOGONAL : KIND.DIAGONAL,
      source: { x: at.x, y: at.y },
    }),
  };
}

export function draggedPointsAreCorners(sceneController, layerGlyph) {
  const selection = parseSelection(sceneController.selection);
  const points = [];
  const path = layerGlyph?.path;
  for (const index of selection.point || []) {
    points.push(path?.getPoint(index));
  }
  const ribbonData = getRibbonData(layerGlyph);
  for (const key of selection.ribbonPoint || []) {
    const [contourId, pointId] = key.split("/").map(Number);
    points.push(getRibbonPointAddress(ribbonData, contourId, pointId)?.point);
  }
  return (
    points.length > 0 && points.every((point) => point && !point.type && !point.smooth)
  );
}

// Only on-screen sources, except metrics and guides (infinite lines).
function makeOnScreenTest(sceneController, positionedGlyph) {
  const viewBox = sceneController.canvasController?.getViewBox?.();
  if (!viewBox) {
    return () => true;
  }
  const xMin = viewBox.xMin - positionedGlyph.x;
  const xMax = viewBox.xMax - positionedGlyph.x;
  const yMin = viewBox.yMin - positionedGlyph.y;
  const yMax = viewBox.yMax - positionedGlyph.y;
  return (point) =>
    point.x >= xMin && point.x <= xMax && point.y >= yMin && point.y <= yMax;
}

export function buildSnapScene(
  sceneController,
  excludePointIndices,
  sceneOptions = {}
) {
  const positionedGlyph = sceneController.sceneModel.getSelectedPositionedGlyph();
  const glyph = positionedGlyph?.glyph;
  if (!glyph) {
    return { metrics: [], guides: [], points: [], segments: [], curves: [] };
  }
  const { excluded, ownGenerated } = partitionMovedPointIndices(
    sceneController,
    excludePointIndices,
    sceneOptions
  );

  const metrics = [];
  const lineMetrics =
    sceneController.sceneModel.fontSourceInstance?.lineMetricsHorizontalLayout || {};
  for (const [name, metric] of Object.entries(lineMetrics)) {
    metrics.push({ name, value: metric.value, kind: "metric" });
    if (metric.zone) {
      metrics.push({
        name: `${name}Zone`,
        value: metric.value + metric.zone,
        kind: "band",
      });
    }
  }

  const guides = [
    ...(glyph.guidelines || []),
    ...(sceneController.sceneModel.fontSourceInstance?.guidelines || []),
  ].map((guideline, index) => ({
    id: `guide/${index}`,
    x: guideline.x,
    y: guideline.y,
    angle: guideline.angle || 0,
  }));

  const onScreen = makeOnScreenTest(sceneController, positionedGlyph);

  const points = [];
  const segments = [];
  const curves = [];
  const path = glyph.path;
  for (let i = 0; i < path.numPoints; i++) {
    if (excluded.has(i)) {
      continue;
    }
    const point = path.getPoint(i);
    if (!onScreen(point)) {
      continue;
    }
    // Off-curves are marked, not dropped, so the switch applies next frame without a rebuild.
    points.push({
      id: `point/${i}`,
      x: point.x,
      y: point.y,
      offCurve: !!point.type,
      kind: ownGenerated.has(i) ? KIND.OWN_GENERATED : undefined,
    });
  }
  for (const segment of iterPathSegments(path)) {
    if (segment.curve) {
      continue;
    }
    if (segment.pointIndices.some((i) => excluded.has(i) || ownGenerated.has(i))) {
      // Moved segments are not offered; their points are, weightless.
      continue;
    }
    if (!onScreen(segment.candidate)) {
      continue;
    }
    segments.push({
      ...segment.candidate,
      id: `${segment.candidate.type}/${segment.pointIndices.join("/")}`,
    });
  }
  // Projections for every cubic, moved ones too: the scene is a mouse-down snapshot.
  for (const segment of iterPathSegments(path)) {
    if (segment.curve && segment.curve.points.some(onScreen)) {
      curves.push({
        ...segment.curve,
        dragged: segment.pointIndices.some((i) => excluded.has(i)),
      });
    }
  }

  // Ribbon points and edge point ends are targets; centerline segments are not.
  const ribbonData = getRibbonData(glyph);
  const ribbonOutline = ribbonData ? { ribbonData, path: glyph?.path } : null;
  const movedRibbonPoints = movedRibbonPointKeys(
    sceneController,
    excluded,
    sceneOptions
  );
  for (const contour of ribbonData?.contours || []) {
    for (const point of contour.points || []) {
      if (movedRibbonPoints.has(`${contour.id}/${point.id}`)) {
        continue;
      }
      const source = {
        id: `ribbonPoint/${contour.id}/${point.id}`,
        x: point.x,
        y: point.y,
        offCurve: !!point.type,
      };
      if (onScreen(source)) {
        points.push(source);
      }
      if (point.type) {
        continue;
      }
      const edgePointEnds = getRibbonEdgePointEndpoints(contour, point, ribbonOutline);
      for (const side of ["left", "right"]) {
        const end = edgePointEnds[side];
        if (end && end !== point && onScreen(end)) {
          points.push({
            x: end.x,
            y: end.y,
            id: `${side}EdgePoint/${contour.id}/${point.id}`,
          });
        }
      }
    }
    // Centerline curves are offered for projection, except those holding a moved point.
    for (const curve of iterRibbonCurves(contour)) {
      if (curve.pointIds.some((id) => movedRibbonPoints.has(`${contour.id}/${id}`))) {
        continue;
      }
      if (!curve.points.some(onScreen)) {
        continue;
      }
      curves.push({ points: curve.points });
    }
  }

  return { metrics, guides, points, segments, curves };
}

function standingKey({ id, x, y, angle, points }) {
  const position = points ? points.flatMap((p) => [p.x, p.y]) : [x, y, angle ?? 0];
  return `${id}:${position.map((value) => value.toFixed(2)).join()}`;
}

// Held keys narrow to one kind; here because pens need them too.
const SNAP_MODE_KEYS = [
  { action: "action.realtime.snap-diagonals-only", property: "snapDiagonalOnly" },
  { action: "action.realtime.snap-curvature-only", property: "snapCurvatureOnly" },
];

export function handleSnapModeKeyDown(tool, event) {
  const mode = SNAP_MODE_KEYS.find(({ action }) =>
    eventMatchesActionShortCut(action, event)
  );
  if (!mode) {
    return false;
  }
  const sceneModel = tool.sceneController.sceneModel;
  if (sceneModel[mode.property]) {
    return true;
  }
  sceneModel[mode.property] = true;
  // Key-up on the window, plus blur, so releases are never missed.
  const isRelease = makeHoldKeyRelease(mode.action, event);
  const release = (releaseEvent) => {
    if (isRelease(releaseEvent)) {
      endSnapModeKey(tool, mode.property);
    }
  };
  const blur = () => endSnapModeKey(tool, mode.property);
  snapModeReleases.set(mode.property, { release, blur });
  window.addEventListener("keyup", release);
  window.addEventListener("blur", blur);
  tool.canvasController.requestUpdate();
  return true;
}

const snapModeReleases = new Map();

function endSnapModeKey(tool, property) {
  const handlers = snapModeReleases.get(property);
  if (handlers) {
    window.removeEventListener("keyup", handlers.release);
    window.removeEventListener("blur", handlers.blur);
    snapModeReleases.delete(property);
  }
  tool.sceneController.sceneModel[property] = false;
  tool.canvasController.requestUpdate();
}

export function forceRefreshSnapping(sceneController) {
  const sceneModel = sceneController.sceneModel;
  sceneModel.snapSceneEpoch = (sceneModel.snapSceneEpoch || 0) + 1;
  sceneModel.snapHeldCandidates = [];
  sceneModel.snapSuggestion = null;
  sceneModel.snapIndicator = null;
  sceneModel.snapDebugReadout = null;
}

export class SnappingSession {
  constructor(
    sceneController,
    { excludePointIndices = [], keepSelectedRibbonPoints = false } = {}
  ) {
    this.sceneController = sceneController;
    this.excludePointIndices = excludePointIndices;
    this.sceneOptions = { keepSelectedRibbonPoints };
    this.scene = buildSnapScene(
      sceneController,
      excludePointIndices,
      this.sceneOptions
    );
    this.held = null;
    // Kept between frames to tell a passed guide from an approaching one.
    this.overrule = null;
    this.escape = null;
    // Per frame; gestures stating their own geometry turn snapping off.
    this.suppressed = false;
    // A narrower set from modified drags; held snap keys win.
    this.only = undefined;
    this._lastCursor = null;
    this._lastTime = 0;
    this._epoch = sceneController.sceneModel.snapSceneEpoch || 0;
  }

  // Frozen scene until a force refresh raises the epoch.
  _refreshIfStale() {
    const epoch = this.sceneController.sceneModel.snapSceneEpoch || 0;
    if (epoch !== this._epoch) {
      this._epoch = epoch;
      this.refresh();
    }
  }

  // Curvature wins when both keys are held.
  get _only() {
    const sceneModel = this.sceneController.sceneModel;
    if (sceneModel.snapCurvatureOnly) {
      return "curvature";
    }
    return sceneModel.snapDiagonalOnly ? "diagonal" : this.only;
  }

  // Screen px/s, zoom-independent; the first frame counts as settled.
  _speed(cursor) {
    const now = Date.now();
    const previous = this._lastCursor;
    const elapsed = now - this._lastTime;
    this._lastCursor = { x: cursor.x, y: cursor.y };
    this._lastTime = now;
    if (!previous || elapsed <= 0) {
      return 0;
    }
    const pixelUnit = this.sceneController.onePixelUnit || 1;
    const moved = Math.hypot(cursor.x - previous.x, cursor.y - previous.y) / pixelUnit;
    return (moved * 1000) / elapsed;
  }

  // Drags freeze the scene; the pen re-reads before each hover.
  refresh() {
    this.scene = buildSnapScene(
      this.sceneController,
      this.excludePointIndices,
      this.sceneOptions
    );
    this._epoch = this.sceneController.sceneModel.snapSceneEpoch || 0;
  }

  // Drags also move unselected geometry (neighbour ends); the frozen scene holds only their ghosts. Sources are compared to themselves, so this is still provenance.
  _standingScene() {
    const live = buildSnapScene(
      this.sceneController,
      this.excludePointIndices,
      this.sceneOptions
    );
    const standing = (entries, liveEntries) => {
      const keys = new Set(liveEntries.map(standingKey));
      return entries.filter(
        (entry) =>
          entry.dragged ||
          entry.kind === KIND.OWN_GENERATED ||
          keys.has(standingKey(entry))
      );
    };
    return {
      ...this.scene,
      points: standing(this.scene.points, live.points),
      segments: standing(this.scene.segments, live.segments),
      curves: standing(this.scene.curves, live.curves),
    };
  }

  get enabled() {
    return (
      !this.suppressed && (this.sceneController.sceneSettings.snappingEnabled ?? true)
    );
  }

  // Suppressed frames clear the last ring and guides.
  _clearPublished() {
    const sceneModel = this.sceneController.sceneModel;
    sceneModel.snapHeldCandidates = [];
    sceneModel.snapSuggestion = null;
    sceneModel.snapIndicator = null;
    sceneModel.snapDebugReadout = null;
    this.held = null;
    this.overrule = null;
    this.escape = null;
  }

  // Published every resolve, so empty frames clear the ring.
  _publish(candidates, cursor, result, position) {
    const sceneModel = this.sceneController.sceneModel;
    sceneModel.snapHeldCandidates = result.held;
    sceneModel.snapSuggestion =
      result.suggestion ||
      (!result.held.length ? result.near?.candidate : null) ||
      null;
    sceneModel.snapIndicator = result.held.length
      ? { x: position.x, y: position.y, snapped: true, strength: 1 }
      : result.near
        ? {
            x: result.near.position.x,
            y: result.near.position.y,
            snapped: false,
            strength: Math.min(1, result.near.pull / SNAP_PARAMETERS.noSnapPull),
          }
        : null;

    const byKind = {};
    for (const candidate of candidates) {
      const pull = candidatePull(candidate, cursor, {
        pixelUnit: this.sceneController.onePixelUnit,
        held: null,
      });
      if (pull > (byKind[candidate.kind] || 0)) {
        byKind[candidate.kind] = pull;
      }
    }
    const shown = result.held.length
      ? result.held
      : result.near
        ? [result.near.candidate]
        : [];
    sceneModel.snapDebugReadout = {
      candidateCount: candidates.length,
      winningPull: result.pull,
      winningKind: result.held[0]?.kind || null,
      target: shown.length > 1 ? "crossing" : shown[0]?.type || null,
      source:
        shown
          .map(
            (candidate) =>
              candidate.source.id || `${candidate.source.x}, ${candidate.source.y}`
          )
          .join(" + ") || null,
      freedom: result.freedom,
      byKind,
    };
  }

  resolve(point, { constraint } = {}) {
    if (!this.enabled) {
      this._clearPublished();
      return point;
    }
    this._refreshIfStale();
    const pixelUnit = this.sceneController.onePixelUnit;
    const candidates = collectCandidates(this._standingScene(), point, {
      pixelUnit,
      only: this._only,
    });
    const result = resolveSnap(candidates, point, {
      pixelUnit,
      held: this.held?.candidate || null,
      overrule: this.overrule,
      escape: this.escape,
      speed: this._speed(point),
      constraint,
    });
    this.overrule = result.overrule || null;
    this.escape = result.escape || null;
    this.held = result.held.length
      ? { pointIndex: 0, candidate: result.held[0] }
      : null;
    const rounded = roundSnapped(result, (value) => Math.round(value));
    this._publish(candidates, point, result, rounded);
    return rounded;
  }

  resolveSet(points, cursor, { constraint } = {}) {
    if (!this.enabled || !points.length) {
      this._clearPublished();
      return { x: 0, y: 0 };
    }
    this._refreshIfStale();
    const pixelUnit = this.sceneController.onePixelUnit;
    if (!this._startLeft) {
      this._startCursor ??= { x: cursor.x, y: cursor.y };
      const travel =
        Math.hypot(cursor.x - this._startCursor.x, cursor.y - this._startCursor.y) /
        (pixelUnit || 1);
      if (travel < SNAP_PARAMETERS.startTravelPixels) {
        this._speed(cursor);
        this._clearPublished();
        return { x: 0, y: 0 };
      }
      this._startLeft = true;
    }
    const scene = this._standingScene();
    const candidatesByPoint = new Map();
    const candidatesForPoint = (point, index) => {
      const candidates = collectCandidates(scene, point, {
        pixelUnit,
        only: this._only,
      });
      candidatesByPoint.set(index, candidates);
      return candidates;
    };
    const best = resolveSnapForPoints(candidatesForPoint, points, cursor, {
      pixelUnit,
      held: this.held,
      overrule: this.overrule,
      escape: this.escape,
      speed: this._speed(cursor),
      constraint,
    });
    this.overrule = best.overrule || null;
    this.escape = best.escape || null;
    const readoutIndex = best.pointIndex >= 0 ? best.pointIndex : best.near?.pointIndex;
    const candidates = candidatesByPoint.get(readoutIndex) || [];
    const anchor = points[readoutIndex] || cursor;
    if (best.pointIndex < 0) {
      this.held = null;
      this._publish(candidates, anchor, best, cursor);
      return { x: 0, y: 0 };
    }
    this.held = { pointIndex: best.pointIndex, candidate: best.held[0] };
    const winner = points[best.pointIndex];
    const rounded = roundSnapped(
      { position: best.position, held: best.held, freedom: best.freedom },
      (value) => Math.round(value)
    );
    this._publish(candidates, anchor, best, rounded);
    return { x: rounded.x - winner.x, y: rounded.y - winner.y };
  }

  end() {
    this.held = null;
    this.overrule = null;
    this.escape = null;
    this._lastCursor = null;
    this.sceneController.sceneModel.snapSuggestion = null;
    this.sceneController.sceneModel.snapHeldCandidates = [];
    this.sceneController.sceneModel.snapIndicator = null;
  }
}
