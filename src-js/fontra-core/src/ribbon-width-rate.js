// Width eases between on-curves; each owns a rate both neighbouring segments share. w0/w1 widths, m0/m1 rates per unit t.
export function easedWidth(w0, w1, m0, m1, t) {
  const t2 = t * t;
  const t3 = t2 * t;
  return (
    (2 * t3 - 3 * t2 + 1) * w0 +
    (t3 - 2 * t2 + t) * m0 +
    (-2 * t3 + 3 * t2) * w1 +
    (t3 - t2) * m1
  );
}

export function easedWidthRate(w0, w1, m0, m1, t) {
  const t2 = t * t;
  return (
    (6 * t2 - 6 * t) * w0 +
    (3 * t2 - 4 * t + 1) * m0 +
    (-6 * t2 + 6 * t) * w1 +
    (3 * t2 - 2 * t) * m1
  );
}

// Harmonic mean: zero if either side is flat, at most twice the smaller, so no overshoot.
export function jointWidthRate(arriving, leaving) {
  if (!(arriving * leaving > 0)) {
    return 0;
  }
  return (2 * arriving * leaving) / (arriving + leaving);
}

// Edge turn off the ribbon direction: the edge runs along T (1 + w k) + n w'; capped at a quarter turn where 1 + w k reaches zero.
export function edgeTiltAngle(rate, signedWidth, curvature) {
  if (!rate) {
    return 0;
  }
  return Math.atan2(rate, Math.max(1 + signedWidth * curvature, 0));
}
