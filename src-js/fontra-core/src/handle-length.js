// Index of the on-curve a handle grows from, or -1. A handle between two on-curves belongs to both; inside a quadratic chain, to neither.
export function handleOwnerIndex(points, isClosed, index) {
  const count = points.length;
  if (!points[index]?.type) {
    return -1;
  }
  const neighbour = (offset) => {
    const at = index + offset;
    if (at >= 0 && at < count) {
      return at;
    }
    return isClosed ? (at + count) % count : -1;
  };
  const isOnCurve = (at) => at >= 0 && !points[at].type;
  const previous = neighbour(-1);
  const next = neighbour(1);
  const previousOn = isOnCurve(previous);
  const nextOn = isOnCurve(next);
  if (previousOn === nextOn) {
    return -1;
  }
  return previousOn ? previous : next;
}

// Only motion along the handle changes its length. Stops at the on-curve rather than flipping through it.
export function slideHandleAlongItself(owner, handle, delta) {
  const dx = handle.x - owner.x;
  const dy = handle.y - owner.y;
  const length = Math.hypot(dx, dy);
  if (!length) {
    return { x: handle.x, y: handle.y };
  }
  const ux = dx / length;
  const uy = dy / length;
  const newLength = Math.max(0, length + delta.x * ux + delta.y * uy);
  return { x: owner.x + ux * newLength, y: owner.y + uy * newLength };
}
