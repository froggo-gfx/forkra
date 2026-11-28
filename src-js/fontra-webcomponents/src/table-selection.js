// Pure selection and reset-arming logic for <data-table>. State: `{selected}`, a Set of row ids.

// Click selects one row; `additive` (Ctrl/Cmd) toggles it.
export function selectRow(state, id, additive) {
  const selected = additive ? new Set(state.selected) : new Set();
  if (additive && selected.has(id)) {
    selected.delete(id);
  } else {
    selected.add(id);
  }
  return { selected };
}

// Shift-click selects anchor to target in drawn order, replacing the selection. Off-screen anchor or target: no change.
export function selectRange(state, anchorId, id, orderedIds) {
  const from = orderedIds.indexOf(anchorId);
  const to = orderedIds.indexOf(id);
  if (from < 0 || to < 0) {
    return { selected: new Set(state.selected) };
  }
  const [low, high] = from <= to ? [from, to] : [to, from];
  return { selected: new Set(orderedIds.slice(low, high + 1)) };
}

// Rows leaving the visible set (`ids`) are deselected.
export function retainVisible(state, ids) {
  return { selected: new Set([...state.selected].filter((id) => ids.has(id))) };
}

export function deselectAll() {
  return { selected: new Set() };
}

// Reset writes explicit 0 and needs two presses on the same set. armedKey is caller state (null when disarmed); a changed selection only re-arms.
export function pressReset(armedKey, targetIds) {
  if (!targetIds.length) {
    return { commit: false, armedKey: null };
  }
  const key = JSON.stringify([...new Set(targetIds)].sort());
  return key === armedKey
    ? { commit: true, armedKey: null }
    : { commit: false, armedKey: key };
}
