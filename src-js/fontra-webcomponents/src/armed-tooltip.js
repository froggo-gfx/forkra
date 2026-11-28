import { getShortCutRepresentationFromActionIdentifier } from "@fontra/core/actions.js";

// Top layer, so panels cannot clip it; fixed position, so it looks the same from a shadow root.
const TOOLTIP_DELAY = 600;
const GAP = 6; // Includes the arrow's 4px.
const MARGIN = 4;
const OPPOSITE = { top: "bottom", bottom: "top", left: "right", right: "left" };

function makeTooltip(message, title, hotkey) {
  const tooltip = document.createElement("div");
  tooltip.className = "fontra-tooltip";
  tooltip.popover = "manual";
  if (title) {
    const heading = document.createElement("div");
    heading.className = "fontra-tooltip-title";
    heading.textContent = title;
    tooltip.append(heading);
  }
  tooltip.append(message);
  if (hotkey) {
    const hotkeyLine = document.createElement("div");
    hotkeyLine.className = "fontra-tooltip-hotkey";
    hotkeyLine.textContent = hotkey;
    tooltip.append(hotkeyLine);
  }
  document.body.appendChild(tooltip);
  tooltip.showPopover();
  return tooltip;
}

// `side` is "top", "bottom", "left" or "right"; a side without room flips.
function placeTooltip(tooltip, anchor, side) {
  const a = anchor.getBoundingClientRect();
  const { width, height } = tooltip.getBoundingClientRect();
  const fits = {
    top: a.top - GAP - height >= MARGIN,
    bottom: a.bottom + GAP + height <= window.innerHeight - MARGIN,
    left: a.left - GAP - width >= MARGIN,
    right: a.right + GAP + width <= window.innerWidth - MARGIN,
  };
  if (!fits[side] && fits[OPPOSITE[side]]) {
    side = OPPOSITE[side];
  }
  const clamp = (value, size, limit) =>
    Math.min(limit - size - MARGIN, Math.max(MARGIN, value));
  const centerX = a.left + a.width / 2;
  const centerY = a.top + a.height / 2;
  let left, top;
  if (side === "top" || side === "bottom") {
    left = clamp(centerX - width / 2, width, window.innerWidth);
    top = side === "top" ? a.top - GAP - height : a.bottom + GAP;
  } else {
    left = side === "left" ? a.left - GAP - width : a.right + GAP;
    top = clamp(centerY - height / 2, height, window.innerHeight);
  }
  left = Math.round(left);
  top = Math.round(top);
  Object.assign(tooltip.style, { left: `${left}px`, top: `${top}px` });
  tooltip.dataset.side = side;
  // The arrow points at the anchor's middle, even when the tooltip is clamped.
  tooltip.style.setProperty("--tooltip-arrow-x", `${Math.round(centerX - left)}px`);
  tooltip.style.setProperty("--tooltip-arrow-y", `${Math.round(centerY - top)}px`);
}

// Shows data-tooltip after the pointer rests. data-tooltiptitle adds a heading, data-tooltipaction shows that action's hotkey,
// data-tooltipposition sets the side or a corner ("top-left"). Call once per page.
export function showTooltipsEverywhere() {
  let anchor = null;
  let tooltip = null;
  let timer = null;

  const hide = () => {
    clearTimeout(timer);
    timer = null;
    tooltip?.remove();
    tooltip = null;
  };

  const show = () => {
    const message = anchor?.isConnected && anchor.getAttribute("data-tooltip");
    if (!message) {
      return;
    }
    tooltip = makeTooltip(
      message,
      anchor.getAttribute("data-tooltiptitle"),
      getShortCutRepresentationFromActionIdentifier(
        anchor.getAttribute("data-tooltipaction")
      )
    );
    const side = (anchor.getAttribute("data-tooltipposition") || "bottom").split(
      "-"
    )[0];
    placeTooltip(tooltip, anchor, side);
  };

  // pointermove: a panel redrawn under a still pointer gets no pointerover.
  document.addEventListener(
    "pointermove",
    (event) => {
      let found = null;
      for (const node of event.composedPath()) {
        if (!(node instanceof Element)) {
          continue;
        }
        if (node.hasAttribute("data-tooltip")) {
          found = node;
          break;
        }
        // The dropdown card is inside its button but is not the button.
        if (node.matches(":popover-open")) {
          break;
        }
      }
      if (found === anchor) {
        return;
      }
      hide();
      anchor = found;
      if (anchor) {
        timer = setTimeout(show, TOOLTIP_DELAY);
      }
    },
    true
  );
  document.addEventListener("pointerout", (event) => {
    if (!event.relatedTarget) {
      hide();
      anchor = null;
    }
  });
  for (const type of ["pointerdown", "wheel", "keydown"]) {
    window.addEventListener(type, hide, true);
  }
}

// A warning beside an icon. Returns a function that removes it.
export function showArmedTooltip(anchor, message) {
  if (!anchor || !message) {
    return () => {};
  }
  const tooltip = makeTooltip(message);
  placeTooltip(tooltip, anchor, "left");
  return () => tooltip.remove();
}

// Disarms on a press elsewhere. `anchor` may be a function, for controls redrawn while armed. Arming another control stops watching the last; `disarm` must be idempotent.
let stopWatchingClickAway = null;

export function disarmOnClickAway(anchor, disarm) {
  stopWatchingClickAway?.();
  const onPointerDown = (event) => {
    const element = typeof anchor === "function" ? anchor() : anchor;
    if (element && event.composedPath().includes(element)) {
      return;
    }
    stop();
    disarm();
  };
  const stop = () => {
    window.removeEventListener("pointerdown", onPointerDown, true);
    if (stopWatchingClickAway === stop) {
      stopWatchingClickAway = null;
    }
  };
  window.addEventListener("pointerdown", onPointerDown, true);
  stopWatchingClickAway = stop;
}
