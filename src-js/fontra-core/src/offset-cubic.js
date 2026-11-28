import { buildHandleDomain, solveNaturalHandles } from "./natural-handle-solver.js";
import { shiftTensionsToMean } from "./tunni-calculations.js";

// The generator's floor holds only for its own answer. Hand-placed handles may sit on their point (zero is legal); below that, emission slides the drawn point.
function clamp(value, minimum, maximum) {
  return Math.min(Math.max(value, minimum), maximum);
}

function lengthsToTensions(handles, domain) {
  return {
    start: handles.startLength / domain.startReach,
    end: handles.endLength / domain.endReach,
  };
}

function tensionsToLengths(tensions, domain) {
  return {
    startLength: tensions.start * domain.startReach,
    endLength: tensions.end * domain.endReach,
  };
}

function constrain(handles, domain, { startByHand = false, endByHand = false } = {}) {
  const tensions = lengthsToTensions(handles, domain);
  return tensionsToLengths(
    {
      start: clamp(
        tensions.start,
        startByHand ? 0 : domain.minStartTension,
        domain.maxStartTension
      ),
      end: clamp(
        tensions.end,
        endByHand ? 0 : domain.minEndTension,
        domain.maxEndTension
      ),
    },
    domain
  );
}

// Authored handles resolve on the grid so placed points stay put; the solver stays in floating point.
function placedLength(anchor, direction, adjustment, baseLength = 0) {
  const base = {
    x: anchor.x + direction.x * baseLength,
    y: anchor.y + direction.y * baseLength,
  };
  const placed = {
    x: Math.round(base.x + (adjustment.x || 0)),
    y: Math.round(base.y + (adjustment.y || 0)),
  };
  return (placed.x - anchor.x) * direction.x + (placed.y - anchor.y) * direction.y;
}

// Requested length below zero: the construction floors at zero and emission slides the on-curve by the rest.
function slideBelowFloor(requestedLength, anchor, direction, floorTension, reach) {
  if (requestedLength >= 0) {
    return null;
  }
  const length = Math.max(requestedLength, Math.min(floorTension * reach, 0));
  if (!(length < 0)) {
    return null;
  }
  // Measure from the rounded edge point, as emission rounds it before adding the slide.
  const rounded = { x: Math.round(anchor.x), y: Math.round(anchor.y) };
  return {
    length,
    displacement: {
      x: anchor.x + direction.x * length - rounded.x,
      y: anchor.y + direction.y * length - rounded.y,
    },
  };
}

function applyAttachedAdjustments(handles, request, domain) {
  const byHand = (adjustment) => !!adjustment && !adjustment.detached;
  const attached = (adjustment, anchor, direction, length) =>
    !byHand(adjustment) ? length : placedLength(anchor, direction, adjustment, length);
  const requested = {
    startLength: attached(
      request.startAdjustment,
      request.q0,
      request.u0,
      handles.startLength
    ),
    endLength: attached(
      request.endAdjustment,
      request.q3,
      request.u1,
      handles.endLength
    ),
  };
  return {
    lengths: constrain(requested, domain, {
      startByHand: byHand(request.startAdjustment),
      endByHand: byHand(request.endAdjustment),
    }),
    startSlide: byHand(request.startAdjustment)
      ? slideBelowFloor(
          requested.startLength,
          request.q0,
          request.u0,
          domain.handFloorStartTension,
          domain.startReach
        )
      : null,
    endSlide: byHand(request.endAdjustment)
      ? slideBelowFloor(
          requested.endLength,
          request.q3,
          request.u1,
          domain.handFloorEndTension,
          domain.endReach
        )
      : null,
  };
}

// Pins are harmonic-mean Tunni tensions. The reach is a stable scale, so rescale onto the tangent intersection, shift, and rescale back.
function applyPinnedTension(handles, pinnedTension, domain) {
  if (!Number.isFinite(pinnedTension)) {
    return handles;
  }
  // The gizmo's unit is the tangent intersection, not the ceiling (which moves with emission slides).
  const startUnit = domain.intersectionStartTension ?? domain.maxStartTension;
  const endUnit = domain.intersectionEndTension ?? domain.maxEndTension;
  const tensions = lengthsToTensions(handles, domain);
  const shifted = shiftTensionsToMean(
    {
      start: tensions.start / startUnit,
      end: tensions.end / endUnit,
    },
    pinnedTension,
    1
  );
  return constrain(
    tensionsToLengths(
      {
        start: shifted.start * startUnit,
        end: shifted.end * endUnit,
      },
      domain
    ),
    domain,
    // A pin may take either handle down to zero.
    { startByHand: true, endByHand: true }
  );
}

// Detached handles are absolute and reach below zero through emission, like attached ones.
function applyDetachedHandles(handles, slides, request, domain) {
  const place = (
    adjustment,
    anchor,
    direction,
    floorTension,
    reach,
    length,
    detachedAnchor = anchor
  ) => {
    if (!adjustment?.detached) {
      return { length, slide: null };
    }
    // Placed from the edge point before slides, then expressed as a length from the construction end.
    const requested =
      placedLength(detachedAnchor, direction, adjustment) +
      (detachedAnchor.x - anchor.x) * direction.x +
      (detachedAnchor.y - anchor.y) * direction.y;
    return {
      length: Math.max(requested, 0),
      slide: slideBelowFloor(requested, anchor, direction, floorTension, reach),
    };
  };
  const start = place(
    request.startAdjustment,
    request.q0,
    request.u0,
    domain.handFloorStartTension,
    domain.startReach,
    handles.startLength,
    request.startDetachedAnchor
  );
  const end = place(
    request.endAdjustment,
    request.q3,
    request.u1,
    domain.handFloorEndTension,
    domain.endReach,
    handles.endLength,
    request.endDetachedAnchor
  );
  return {
    lengths: { startLength: start.length, endLength: end.length },
    startSlide: request.startAdjustment?.detached ? start.slide : slides.startSlide,
    endSlide: request.endAdjustment?.detached ? end.slide : slides.endSlide,
  };
}

export function offsetCubicSide(request) {
  const domain = buildHandleDomain(request.q0, request.q3, request.u0, request.u1, {
    startNudge: request.startHandleNudge || 0,
    endNudge: request.endHandleNudge || 0,
    startOnCurveSlide: request.startOnCurveSlide || 0,
    endOnCurveSlide: request.endOnCurveSlide || 0,
  });
  const natural = solveNaturalHandles({
    ribbonControlPoints: [request.p0, request.p1, request.p2, request.p3],
    startSignedWidth: request.d0,
    endSignedWidth: request.d3,
    startWidthRate: request.startWidthRate,
    endWidthRate: request.endWidthRate,
    startOutlinePoint: request.q0,
    endOutlinePoint: request.q3,
    startHandleDirection: request.u0,
    endHandleDirection: request.u1,
    handleDomain: domain,
  });
  // Attached and detached adjustments place handles; the pin applies last.
  const attached = applyAttachedAdjustments(natural, request, domain);
  const placed = applyDetachedHandles(attached.lengths, attached, request, domain);
  // Granted part of each attached adjustment after the ceiling, so callers can trim stored requests. Slides below the floor count as fully granted.
  const granted = (slide) => slide?.length ?? 0;
  return {
    ...applyPinnedTension(placed.lengths, request.pinnedTension, domain),
    startSlide: placed.startSlide?.displacement ?? null,
    endSlide: placed.endSlide?.displacement ?? null,
    honoredStartAdjustment:
      attached.lengths.startLength + granted(placed.startSlide) - natural.startLength,
    honoredEndAdjustment:
      attached.lengths.endLength + granted(placed.endSlide) - natural.endLength,
  };
}
