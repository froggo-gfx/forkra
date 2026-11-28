// Gizmos reveal after the cursor rests near them and fade in and out. Knows only keys, points and colours.

// Screen pixels and ms; read live for the debug panel.
export const GIZMO_TUNING_DEFAULTS = {
  revealRadius: 28,
  clickRadius: 10,
  revealDelay: 200,
  fadeDuration: 180,
  hoverDuration: 140,
};
export const GIZMO_TUNING = { ...GIZMO_TUNING_DEFAULTS };

// Recently dropped gizmos return without delay or fade.
const RECENT_REARM_MS = 500;

function ease(progress, rising) {
  return rising ? 1 - (1 - progress) ** 3 : progress ** 3;
}

// One armed gizmo at a time takes clicks. Alpha (shown) and hot (hover) ease per key.
// Each hover event is a pass: a tool that never calls hover() disarms the gizmo.
export class GizmoReveal {
  constructor(requestUpdate) {
    this._requestUpdate = requestUpdate;
    this._armedKey = null;
    this._hotKey = null;
    this._draggedKey = null;
    this._pendingKey = null;
    this._timer = null;
    this._tweens = new Map();
    this._frame = null;
    this._hoveredThisPass = false;
    this._lastHot = false;
  }

  beginHoverPass() {
    this._hoveredThisPass = false;
  }

  endHoverPass() {
    if (!this._hoveredThisPass) {
      this.hover(null);
    }
  }

  hover(key, { hot = false, delay = GIZMO_TUNING.revealDelay } = {}) {
    this._hoveredThisPass = true;
    this._lastHot = hot;
    if (key === this._armedKey) {
      this._cancelPending();
    } else if (!key || key !== this._pendingKey) {
      this._cancelPending();
      if (this._armedKey) {
        this._tweenTo("alpha", this._armedKey, 0);
        this._recentKey = this._armedKey;
        this._recentAt = performance.now();
        this._armedKey = null;
      }
      // Returns at once: an edit rebuilding the glyph can drop it for one pass.
      if (
        key &&
        key === this._recentKey &&
        performance.now() - this._recentAt < RECENT_REARM_MS
      ) {
        this._armedKey = key;
        this._setNow("alpha", key, 1);
      } else if (key) {
        this._pendingKey = key;
        this._timer = setTimeout(() => {
          this._pendingKey = null;
          this._timer = null;
          this._armedKey = key;
          this._tweenTo("alpha", key, 1);
          this._setHot(this._lastHot ? key : null);
        }, delay);
      }
    }
    this._setHot(hot && key === this._armedKey ? key : null);
  }

  isArmed(key) {
    return !!key && key === this._armedKey;
  }

  alpha(key, now = performance.now()) {
    return this._value("alpha", key, now);
  }

  hotness(key, now = performance.now()) {
    return this._value("hot", key, now);
  }

  setDragged(key) {
    if (key === this._draggedKey) {
      return;
    }
    if (this._draggedKey) {
      this._tweenTo("drag", this._draggedKey, 0);
    }
    this._draggedKey = key;
    if (key) {
      // Full strength immediately, so drags start at once.
      this._setNow("drag", key, 1);
    }
  }

  draggedKeys(now = performance.now()) {
    const keys = [];
    for (const tween of this._tweens.values()) {
      if (tween.channel !== "drag") {
        continue;
      }
      const alpha = this._value("drag", tween.key, now);
      if (alpha > 0) {
        keys.push({ key: tween.key, alpha });
      }
    }
    return keys;
  }

  _setHot(key) {
    if (key === this._hotKey) {
      return;
    }
    if (this._hotKey) {
      this._tweenTo("hot", this._hotKey, 0);
    }
    this._hotKey = key;
    if (key) {
      this._tweenTo("hot", key, 1);
    }
  }

  // `slow` tweens are defined by subclasses.
  _duration(channel, slow = false) {
    return Math.max(
      channel === "hot" ? GIZMO_TUNING.hoverDuration : GIZMO_TUNING.fadeDuration,
      1
    );
  }

  _linger(slow) {
    return 0;
  }

  _value(channel, key, now) {
    const tween = this._tweens.get(`${channel}:${key}`);
    if (!tween) {
      return 0;
    }
    // A delayed tween holds its value.
    const progress = Math.min(
      Math.max((now - tween.start) / this._duration(channel, tween.slow), 0),
      1
    );
    const rising = tween.to > tween.from;
    return tween.from + (tween.to - tween.from) * ease(progress, rising);
  }

  _cancelPending() {
    clearTimeout(this._timer);
    this._timer = null;
    this._pendingKey = null;
  }

  _setNow(channel, key, value) {
    this._tweens.set(`${channel}:${key}`, {
      channel,
      key,
      slow: false,
      from: value,
      to: value,
      start: performance.now(),
    });
    this._animate();
  }

  _tweenTo(channel, key, to, slow = false) {
    const now = performance.now();
    const linger = to === 0 ? this._linger(slow) : 0;
    this._tweens.set(`${channel}:${key}`, {
      channel,
      key,
      slow,
      from: this._value(channel, key, now),
      to,
      start: now + linger,
    });
    this._animate();
  }

  _animate() {
    if (this._frame !== null) {
      return;
    }
    this._frame = requestAnimationFrame(() => {
      this._frame = null;
      const now = performance.now();
      let moving = false;
      for (const [id, tween] of this._tweens) {
        if (now - tween.start < this._duration(tween.channel, tween.slow)) {
          moving = true;
        } else if (tween.to === 0) {
          this._tweens.delete(id);
        }
      }
      this._requestUpdate();
      if (moving) {
        this._animate();
      }
    });
  }
}

// Draws one gizmo at its reveal opacity: a small outlined fill at rest; shown, a filled circle (a square on its chord for on-curve gizmos).
// The clickable one grows with a 2px halo. `before` draws underneath at the same opacity.
const HOVER_GROWTH = 0.45;
const REST_SIZE = 0.75;
const HALO_WIDTH = 2;
const HOVER_OUTLINE_ALPHA = 0.4;

export function drawGizmo(
  context,
  reveal,
  key,
  point,
  parameters,
  { shape = "circle", chord = null, before = null, hint = false } = {}
) {
  const alpha = reveal?.alpha(key) ?? 0;
  const pixel = parameters.pixel ?? 1;
  const angle = chord
    ? Math.atan2(chord[1].y - chord[0].y, chord[1].x - chord[0].x)
    : Math.PI / 4;
  const tracePath = (traceSize) => {
    context.beginPath();
    if (shape === "diamond") {
      const half = traceSize / 2;
      const cos = Math.cos(angle);
      const sin = Math.sin(angle);
      for (const [u, v] of [
        [-half, -half],
        [half, -half],
        [half, half],
        [-half, half],
      ]) {
        context.lineTo(point.x + u * cos - v * sin, point.y + u * sin + v * cos);
      }
      context.closePath();
    } else {
      context.arc(point.x, point.y, traceSize / 2, 0, 2 * Math.PI);
    }
  };
  // The rest token has its own opacity; reveal fades it further.
  if (hint && alpha < 1) {
    context.save();
    context.globalAlpha = 1 - alpha;
    context.fillStyle = parameters.gizmoRestColor || "rgba(51, 51, 51, 0.1)";
    context.strokeStyle = "rgba(51, 51, 51, 0.15)";
    context.lineWidth = pixel;
    // Preserve the outside-outline footprint when centering the stroke.
    const size = parameters.gizmoSize * REST_SIZE + pixel;
    tracePath(size);
    context.fill();
    context.stroke();
    context.restore();
  }
  if (!(alpha > 0)) {
    return;
  }
  const hot = reveal?.hotness(key) ?? 0;
  const size = parameters.gizmoSize * (1 + HOVER_GROWTH * hot);
  const halo = HALO_WIDTH * pixel;
  context.save();
  context.globalAlpha = alpha;
  before?.();
  context.fillStyle = parameters.gizmoColor;
  tracePath(size);
  context.fill();
  if (hot > 0) {
    context.globalAlpha =
      alpha * (parameters.gizmoHaloColor ? 1 : HOVER_OUTLINE_ALPHA) * hot;
    context.strokeStyle = parameters.gizmoHaloColor || parameters.gizmoColor;
    context.lineWidth = halo;
    // Centred half a halo out, so it meets the fill.
    tracePath(size + halo);
    context.stroke();
  }
  context.restore();
}
