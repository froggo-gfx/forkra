// Drawn scrollbars (pages cannot fully style native ones; Firefox has no hover colour or arrows). The box scrolls natively with its own bars hidden.

const MIN_THUMB = 16;
const RAIL = 8;
const ARROW_STEP = 40;
// Firefox wheel delta mode 1, in pixels.
const WHEEL_LINE = 16;
const ARROW_REPEAT_DELAY = 300;
const ARROW_REPEAT_INTERVAL = 50;
const REVEAL_DELAY = 500;

// Thumb length is the visible share (at least MIN_THUMB), positioned by the scroll; hidden when everything fits.
export function scrollbarThumb(scroll, scrollSize, clientSize, trackLength) {
  const range = scrollSize - clientSize;
  if (range <= 1 || trackLength <= 0) {
    return { visible: false, length: 0, offset: 0 };
  }
  const length = Math.min(
    trackLength,
    Math.max(MIN_THUMB, (trackLength * clientSize) / scrollSize)
  );
  const travel = trackLength - length;
  const offset =
    travel > 0 ? (Math.min(Math.max(scroll, 0), range) / range) * travel : 0;
  return { visible: true, length, offset };
}

export function scrollForThumbOffset(offset, scrollSize, clientSize, trackLength) {
  const range = scrollSize - clientSize;
  const { length } = scrollbarThumb(0, scrollSize, clientSize, trackLength);
  const travel = trackLength - length;
  if (range <= 0 || travel <= 0) {
    return 0;
  }
  return Math.min(Math.max(offset / travel, 0), 1) * range;
}

// Adds vertical and horizontal bars beside `box`. reveal "hover" shows them after the pointer rests. setReserve(px) keeps a strip under the content for the horizontal bar.
export function attachScrollbars(box, { reveal = "always", reserve = 0 } = {}) {
  // One pair per box; repeated calls return it.
  const attached = attachedScrollbars.get(box);
  if (attached) {
    if (reveal === "hover") {
      attached.revealOnRest();
    }
    return attached;
  }
  box.classList.add("drawn-scrollbars");
  const bars = [makeBar(box, "vertical"), makeBar(box, "horizontal")];
  let reserved = 0;
  let positionedHolder = null;

  const updateNow = () => {
    const parent = box.parentNode;
    if (!parent || !box.isConnected) {
      return;
    }
    for (const bar of bars) {
      if (bar.rail.parentNode !== parent) {
        parent.insertBefore(bar.rail, box.nextSibling);
      }
    }
    const holder = parent instanceof ShadowRoot ? parent.host : parent;
    if (holder !== positionedHolder) {
      positionedHolder = holder;
      if (getComputedStyle(holder).position === "static") {
        holder.style.position = "relative";
      }
    }
    const [vertical, horizontal] = bars;
    const both =
      box.scrollHeight - box.clientHeight > 1 && box.scrollWidth - box.clientWidth > 1;
    vertical.place(both ? reserved || RAIL : 0);
    horizontal.place(both ? RAIL : 0, reserved);
  };

  // Scroll, resize and content changes request one placement per frame.
  let frame = 0;
  const update = () => {
    if (!frame) {
      frame = requestAnimationFrame(() => {
        frame = 0;
        updateNow();
      });
    }
  };

  let revealing = false;
  const revealOnRest = () => {
    if (!revealing) {
      revealing = true;
      for (const bar of bars) {
        bar.revealOnRest();
      }
    }
  };
  if (reveal === "hover") {
    revealOnRest();
  }

  box.addEventListener("scroll", update, { passive: true });
  // Place from resize callbacks, after layout; from a frame callback it would force a layout every frame while a view fills.
  const resizeObserver = new ResizeObserver(updateNow);
  resizeObserver.observe(box);
  const observeChildren = () => {
    for (const child of box.children) {
      resizeObserver.observe(child);
    }
  };
  observeChildren();
  new MutationObserver((records) => {
    let removed = false;
    for (const record of records) {
      for (const child of record.removedNodes) {
        if (child.nodeType === Node.ELEMENT_NODE) {
          resizeObserver.unobserve(child);
          removed = true;
        }
      }
    }
    // Removed children do not trigger the resize observer, so they request placement.
    observeChildren();
    if (removed) {
      update();
    }
  }).observe(box, { childList: true });

  const setReserve = (px) => {
    reserved = px;
    box.style.paddingBottom = px ? `${px}px` : "";
    bars[1].rail.classList.toggle("reserved", !!px);
    update();
  };
  setReserve(reserve);

  const handle = { update, setReserve, revealOnRest };
  attachedScrollbars.set(box, handle);
  return handle;
}

const attachedScrollbars = new WeakMap();

// Never hold scrolling boxes; skipping them saves style lookups.
const NO_SCROLLERS_INSIDE = "glyph-cell, svg, canvas";

// Max wait for a new box's bars while busy, in ms.
const SCAN_IDLE_TIMEOUT = 200;

// Adds bars to every scrolling box in the page and open shadow roots, including later ones, found by computed overflow.
export function drawScrollbarsEverywhere(root = document) {
  const pendingWalk = new Set();
  const pendingCheck = new Set();
  let scheduled = false;
  const observer = new MutationObserver((records) => {
    for (const record of records) {
      if (record.target.closest?.(`.scrollbar-rail, ${NO_SCROLLERS_INSIDE}`)) {
        continue;
      }
      // An inline style affects only its element.
      if (record.type === "attributes" && record.attributeName === "style") {
        pendingCheck.add(record.target);
      } else if (record.type === "attributes") {
        pendingWalk.add(record.target);
      }
      for (const node of record.addedNodes) {
        if (node.nodeType === Node.ELEMENT_NODE && !node.matches(NO_SCROLLERS_INSIDE)) {
          pendingWalk.add(node);
        }
      }
    }
    scheduleScan();
  });
  const scheduleScan = () => {
    if (!scheduled && (pendingWalk.size || pendingCheck.size)) {
      scheduled = true;
      // Checks read computed style: cheap when idle, but double work before a frame.
      requestIdleCallback(
        () => {
          scheduled = false;
          for (const element of hiddenTrees) {
            if (!element.isConnected) {
              hiddenTrees.delete(element);
              shownObserver.unobserve(element);
            }
          }
          const plan = planScrollbarScan(pendingWalk, pendingCheck);
          pendingWalk.clear();
          pendingCheck.clear();
          for (const node of plan.walk) {
            if (node.isConnected) {
              walk(node);
            }
          }
          for (const element of plan.check) {
            if (element.isConnected && scrolls(element)) {
              attachScrollbars(element);
            }
          }
        },
        { timeout: SCAN_IDLE_TIMEOUT }
      );
    }
  };
  const observed = new WeakSet();
  const observe = (target) => {
    if (!observed.has(target)) {
      observed.add(target);
      observer.observe(target, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ["class", "style"],
      });
    }
  };
  // Hidden trees (display: none) are walked when they appear, since style lookups there are costly.
  // Not a ResizeObserver: on these trees it raises "ResizeObserver loop" errors.
  const hiddenTrees = new Set();
  const shownObserver = new IntersectionObserver((entries) => {
    for (const { target, isIntersecting } of entries) {
      if (isIntersecting && target.isConnected) {
        hiddenTrees.delete(target);
        shownObserver.unobserve(target);
        pendingWalk.add(target); // not walked here: placing bars now would resize more
      }
    }
    scheduleScan();
  });
  const isHidden = (element, isWalkRoot) => {
    if (!isWalkRoot) {
      return getComputedStyle(element).display === "none";
    }
    // Only checkVisibility detects a hidden ancestor; display: contents elements have no box.
    return (
      !element.checkVisibility() && getComputedStyle(element).display !== "contents"
    );
  };
  const walk = (node) => {
    const stack = [node];
    while (stack.length) {
      const element = stack.pop();
      if (element.nodeType === Node.ELEMENT_NODE) {
        if (element.matches(NO_SCROLLERS_INSIDE)) {
          continue;
        }
        if (isHidden(element, element === node)) {
          hiddenTrees.add(element);
          shownObserver.observe(element);
          continue;
        }
        if (scrolls(element)) {
          attachScrollbars(element);
        }
        if (element.shadowRoot) {
          observe(element.shadowRoot);
          stack.push(...element.shadowRoot.children);
        }
      }
      stack.push(...element.children);
    }
  };
  observe(root);
  walk(root.documentElement ?? root);
}

// Per-frame batch of trees to walk and elements to check; nodes inside walked trees (through shadow hosts) are dropped.
export function planScrollbarScan(walkNodes, checkNodes) {
  const insideWalked = (node) => {
    for (let up = node.parentNode ?? node.host; up; up = up.parentNode ?? up.host) {
      if (walkNodes.has(up)) return true;
    }
    return false;
  };
  const walk = [...walkNodes].filter((node) => !insideWalked(node));
  const check = [...checkNodes].filter(
    (node) => !walkNodes.has(node) && !insideWalked(node)
  );
  return { walk, check };
}

// Not the page itself, controls that draw their own, or rail holders.
const NO_DRAWN_BARS = new Set(["HTML", "BODY", "INPUT", "SELECT", "TEXTAREA"]);

function scrolls(element) {
  if (
    NO_DRAWN_BARS.has(element.tagName) ||
    element.classList.contains("scrollbar-rail") ||
    attachedScrollbars.has(element)
  ) {
    return false;
  }
  const style = getComputedStyle(element);
  // Boxes that hide bars on purpose keep them hidden.
  if (style.scrollbarWidth === "none") {
    return false;
  }
  return /(auto|scroll)/.test(style.overflowY + " " + style.overflowX);
}

function makeBar(box, axis) {
  const vertical = axis === "vertical";
  const rail = document.createElement("div");
  rail.className = `scrollbar-rail ${axis}`;
  rail.hidden = true;
  const back = document.createElement("div");
  back.className = "scrollbar-arrow back";
  const track = document.createElement("div");
  track.className = "scrollbar-track";
  const thumb = document.createElement("div");
  thumb.className = "scrollbar-thumb";
  const forward = document.createElement("div");
  forward.className = "scrollbar-arrow forward";
  track.appendChild(thumb);
  rail.append(back, track, forward);

  const scrollPos = () => (vertical ? box.scrollTop : box.scrollLeft);
  const scrollSize = () => (vertical ? box.scrollHeight : box.scrollWidth);
  const clientSize = () => (vertical ? box.clientHeight : box.clientWidth);
  const trackLength = () => (vertical ? track.clientHeight : track.clientWidth);
  const scrollTo = (value) => {
    if (vertical) {
      box.scrollTop = value;
    } else {
      box.scrollLeft = value;
    }
  };

  const bar = {
    rail,
    // Along the inner edge, stopping `corner` short of the other bar; the horizontal bar uses the reserved strip if any.
    place(corner = 0, strip = 0) {
      const thumbBox = scrollbarThumb(
        scrollPos(),
        scrollSize(),
        clientSize(),
        Math.max(0, (vertical ? box.clientHeight : box.clientWidth) - corner - 16)
      );
      rail.hidden = !thumbBox.visible;
      if (!thumbBox.visible) {
        return;
      }
      const left = box.offsetLeft + box.clientLeft;
      const top = box.offsetTop + box.clientTop;
      if (vertical) {
        rail.style.left = `${left + box.clientWidth - rail.offsetWidth}px`;
        rail.style.top = `${top}px`;
        rail.style.height = `${box.clientHeight - corner}px`;
      } else {
        const height = strip || rail.offsetHeight;
        rail.style.left = `${left}px`;
        rail.style.top = `${top + box.clientHeight - height}px`;
        rail.style.width = `${box.clientWidth - corner}px`;
      }
      const thumbNow = scrollbarThumb(
        scrollPos(),
        scrollSize(),
        clientSize(),
        trackLength()
      );
      thumb.style[vertical ? "top" : "left"] = `${thumbNow.offset}px`;
      thumb.style[vertical ? "height" : "width"] = `${thumbNow.length}px`;
    },
    // Shown after resting REVEAL_DELAY; hidden on leave unless dragging.
    revealOnRest() {
      rail.classList.add("reveal");
      let timer;
      rail.addEventListener("pointerenter", () => {
        clearTimeout(timer);
        timer = setTimeout(() => rail.classList.add("shown"), REVEAL_DELAY);
      });
      rail.addEventListener("pointerleave", () => {
        clearTimeout(timer);
        if (!thumb.classList.contains("dragging")) {
          rail.classList.remove("shown");
        }
      });
    },
  };

  thumb.addEventListener("pointerdown", (event) => {
    if (event.button !== 0) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    const start = vertical ? event.clientY : event.clientX;
    const startOffset = parseFloat(thumb.style[vertical ? "top" : "left"]) || 0;
    thumb.setPointerCapture(event.pointerId);
    thumb.classList.add("dragging");
    const onMove = (moveEvent) => {
      const delta = (vertical ? moveEvent.clientY : moveEvent.clientX) - start;
      scrollTo(
        scrollForThumbOffset(
          startOffset + delta,
          scrollSize(),
          clientSize(),
          trackLength()
        )
      );
    };
    const onEnd = () => {
      thumb.removeEventListener("pointermove", onMove);
      thumb.removeEventListener("pointerup", onEnd);
      thumb.removeEventListener("lostpointercapture", onEnd);
      thumb.classList.remove("dragging");
      if (!rail.matches(":hover")) {
        rail.classList.remove("shown");
      }
    };
    thumb.addEventListener("pointermove", onMove);
    thumb.addEventListener("pointerup", onEnd);
    thumb.addEventListener("lostpointercapture", onEnd);
  });

  // The wheel over a bar scrolls the box; over the horizontal bar both directions scroll sideways.
  rail.addEventListener(
    "wheel",
    (event) => {
      event.preventDefault();
      const unit =
        event.deltaMode === 1 ? WHEEL_LINE : event.deltaMode === 2 ? clientSize() : 1;
      if (vertical) {
        smoothScrollBy(box, event.deltaX * unit, event.deltaY * unit);
      } else {
        smoothScrollBy(box, (event.deltaX || event.deltaY) * unit, 0);
      }
    },
    { passive: false }
  );

  track.addEventListener("pointerdown", (event) => {
    if (event.target !== track || event.button !== 0) {
      return;
    }
    event.preventDefault();
    const rect = thumb.getBoundingClientRect();
    const at = vertical ? event.clientY : event.clientX;
    const before = at < (vertical ? rect.top : rect.left);
    scrollTo(scrollPos() + (before ? -1 : 1) * clientSize() * 0.9);
  });

  for (const [arrow, sign] of [
    [back, -1],
    [forward, 1],
  ]) {
    arrow.addEventListener("pointerdown", (event) => {
      if (event.button !== 0) {
        return;
      }
      event.preventDefault();
      const step = () => scrollTo(scrollPos() + sign * ARROW_STEP);
      step();
      let interval;
      const delay = setTimeout(() => {
        interval = setInterval(step, ARROW_REPEAT_INTERVAL);
      }, ARROW_REPEAT_DELAY);
      const stop = () => {
        clearTimeout(delay);
        clearInterval(interval);
        window.removeEventListener("pointerup", stop);
      };
      window.addEventListener("pointerup", stop);
    });
  }

  return bar;
}

// Eases toward the wheel target like native scrolling; notches accumulate into one target.
const SMOOTH_SCROLL_EASE = 0.3;
const smoothScrolls = new WeakMap();

function smoothScrollBy(box, dx, dy) {
  let state = smoothScrolls.get(box);
  if (!state) {
    state = { x: box.scrollLeft, y: box.scrollTop, frame: 0 };
    smoothScrolls.set(box, state);
  }
  if (!state.frame) {
    state.x = box.scrollLeft;
    state.y = box.scrollTop;
  }
  const clamp = (value, max) => Math.min(Math.max(value, 0), Math.max(max, 0));
  state.x = clamp(state.x + dx, box.scrollWidth - box.clientWidth);
  state.y = clamp(state.y + dy, box.scrollHeight - box.clientHeight);
  if (state.frame) {
    return;
  }
  // At least a whole pixel, since the box may round its scroll.
  const toward = (from, to) => {
    const left = to - from;
    const move = left * SMOOTH_SCROLL_EASE;
    return Math.abs(move) >= 1
      ? from + move
      : from + Math.sign(left) * Math.min(Math.abs(left), 1);
  };
  const step = () => {
    const left = toward(box.scrollLeft, state.x);
    const top = toward(box.scrollTop, state.y);
    box.scrollTo({ left, top, behavior: "instant" });
    const done =
      Math.abs(state.x - box.scrollLeft) < 1 && Math.abs(state.y - box.scrollTop) < 1;
    state.frame = done ? 0 : requestAnimationFrame(step);
  };
  state.frame = requestAnimationFrame(step);
}
