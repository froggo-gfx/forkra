// Table data as number columns, pair rows then class-rule rows. Filters and sorts read the columns; row objects are built only for visible rows.
// Each step reruns only when its input changes.
// shortcut: glyph pair tables are N * N, fine up to a few thousand glyphs (autokern is N * N too).

import { pairEnvelopesCanTouch } from "@fontra/core/autokern-cache.js";
import { iterChanges } from "@fontra/core/changes.js";

const JUNK = 1;
const STALE = 2;
const MEASURED = 4;
const MEMBER_PAIR = 8;
const CANDIDATE = 16;
const EXPLICIT = 32;

// Past these, a full rebuild is cheaper.
const MAX_CLASS_MOVES = 16;
const MAX_PENDING_PAIRS = 2000;

const RELATIONSHIPS = ["exceptions", "class-class", "class-unique", "unique-unique"];

// Whole units: one counting pass sorts them.
const VALUE_OFFSET = 32768;
const VALUE_RANGE = 65536;

const RADIX_BITS = 11;
const RADIX_SIZE = 1 << RADIX_BITS;
// 1/16 unit resolution.
const KEY_SCALE = 16;

// Addresses a change writes, or null if it is more than single addresses. Class membership changes add none.
export function kerningAddressesFromChange(change) {
  if (!change) {
    return null;
  }
  const addresses = [];
  for (const { path, change: leaf } of iterChanges(change)) {
    if (path[0] !== "kerning" || path.length < 2) {
      return null;
    }
    const field = path[2];
    if (field === "groupsSide1" || field === "groupsSide2") {
      continue;
    }
    if (field !== "values") {
      return null;
    }
    if (path.length >= 5) {
      addresses.push([path[3], path[4]]);
    } else if (path.length === 4 && (leaf.f === "=" || leaf.f === "d")) {
      addresses.push([path[3], leaf.a[0]]);
    } else if (
      path.length === 3 &&
      leaf.f === "=" &&
      Object.keys(leaf.a[1] ?? {}).length === 0
    ) {
    } else {
      return null;
    }
  }
  return addresses;
}

export class PairTable {
  constructor() {
    this._storedChanged = true;
    this._pendingAddresses = [];
  }

  // Values changed; class proposals (from measurements) survive.
  markStoredChanged() {
    this._storedChanged = true;
  }

  markAddressesChanged(addresses) {
    this._pendingAddresses.push(...addresses);
    if (this._pendingAddresses.length > MAX_PENDING_PAIRS) {
      this._storedChanged = true;
    }
  }

  // Enough for class proposals, which ignore stored kerning.
  ensureProposals({
    cache,
    fontEnvelopes,
    reach,
    leftMapping,
    rightMapping,
    groupThreshold,
    kernData,
  }) {
    this._kernData = kernData;
    let changed = false;
    if (
      cache !== this._cache ||
      fontEnvelopes !== this._fontEnvelopes ||
      reach !== this._reach
    ) {
      this._cache = cache;
      this._fontEnvelopes = fontEnvelopes;
      this._reach = reach;
      this._buildMeasurements();
      changed = true;
    }
    if (
      changed ||
      leftMapping !== this._leftMapping ||
      rightMapping !== this._rightMapping
    ) {
      this._leftMapping = leftMapping;
      this._rightMapping = rightMapping;
      if (
        changed ||
        groupThreshold !== this.groupThreshold ||
        !this._applyClassMoves()
      ) {
        this._buildClasses();
        changed = true;
      }
    }
    if (changed || groupThreshold !== this.groupThreshold) {
      this.groupThreshold = groupThreshold;
      this._buildProposals();
      this._storedChanged = true;
    }
  }

  ensure(input) {
    this.ensureProposals(input);
    if (this._storedChanged || input.sourceIdentifier !== this._sourceIdentifier) {
      this._storedChanged = false;
      this._pendingAddresses = [];
      this._sourceIdentifier = input.sourceIdentifier;
      this._buildStored();
    } else if (this._pendingAddresses.length) {
      const addresses = this._pendingAddresses;
      this._pendingAddresses = [];
      for (const [left, right] of addresses) {
        this._refreshAddress(left, right);
      }
    }
  }

  _buildMeasurements() {
    const entries = [...this._cache.values()];
    const envelopeNames = Object.keys(this._fontEnvelopes || {});
    this.names = [];
    this.glyphIds = new Map();
    const glyphId = (name) => {
      let id = this.glyphIds.get(name);
      if (id === undefined) {
        id = this.names.length;
        this.names.push(name);
        this.glyphIds.set(name, id);
      }
      return id;
    };
    for (const name of envelopeNames) {
      glyphId(name);
    }

    const measuredLeft = new Uint16Array(entries.length);
    const measuredRight = new Uint16Array(entries.length);
    let lastLeft = null;
    let lastLeftId = 0;
    for (let i = 0; i < entries.length; i++) {
      const { left, right } = entries[i];
      if (left !== lastLeft) {
        lastLeft = left;
        lastLeftId = glyphId(left);
      }
      measuredLeft[i] = lastLeftId;
      measuredRight[i] = glyphId(right);
    }

    const N = (this.glyphCount = this.names.length);
    const pairRow = (this.pairRow = new Int32Array(N * N).fill(-1));
    for (let i = 0; i < entries.length; i++) {
      pairRow[measuredLeft[i] * N + measuredRight[i]] = i;
    }

    // Unmeasured pairs are rows too.
    const unmeasured = new Uint32Array(N * N);
    let unmeasuredCount = 0;
    const envelopes = envelopeNames.map((name) => this._fontEnvelopes[name]);
    for (let l = 0; l < envelopes.length; l++) {
      for (let r = 0; r < envelopes.length; r++) {
        if (
          pairRow[l * N + r] < 0 &&
          pairEnvelopesCanTouch(
            envelopes[l],
            envelopes[r],
            this._reach,
            2 * this._reach
          )
        ) {
          unmeasured[unmeasuredCount++] = l * N + r;
        }
      }
    }

    const n = (this.pairCount = entries.length + unmeasuredCount);
    this.entries = entries;
    this.pairLeft = new Uint16Array(n);
    this.pairRight = new Uint16Array(n);
    this.pairLeft.set(measuredLeft);
    this.pairRight.set(measuredRight);
    for (let i = 0; i < unmeasuredCount; i++) {
      const row = entries.length + i;
      const key = unmeasured[i];
      this.pairLeft[row] = Math.floor(key / N);
      this.pairRight[row] = key % N;
      pairRow[key] = row;
    }

    const flags = (this.flags = new Uint8Array(n));
    const values = (this.values = new Float32Array(n).fill(NaN));
    const counts = new Uint32Array(VALUE_RANGE + 1);
    let measuredCount = 0;
    for (let i = 0; i < entries.length; i++) {
      const entry = entries[i];
      flags[i] = (entry.junk ? JUNK : 0) | (entry.stale ? STALE : 0);
      if (Number.isFinite(entry.value)) {
        flags[i] |= MEASURED;
        values[i] = entry.value;
        counts[valueBucket(entry.value) + 1]++;
        measuredCount++;
      }
    }
    for (let i = 0; i < VALUE_RANGE; i++) {
      counts[i + 1] += counts[i];
    }
    this.rowsByValue = new Uint32Array(measuredCount);
    for (let i = 0; i < entries.length; i++) {
      if (flags[i] & MEASURED) {
        this.rowsByValue[counts[valueBucket(values[i])]++] = i;
      }
    }
  }

  _buildClasses() {
    const N = this.glyphCount;
    const n = this.pairCount;
    this.names.length = N;
    this._nameRanks = null;
    const { pairLeft, pairRight, flags, values } = this;

    const classSide = (mapping) => {
      const classIndex = new Map();
      const classOf = new Int32Array(N).fill(-1);
      for (let g = 0; g < N; g++) {
        const className = mapping?.[this.names[g]];
        if (className) {
          if (!classIndex.has(className)) {
            classIndex.set(className, classIndex.size);
          }
          classOf[g] = classIndex.get(className);
        }
      }
      return { classIndex, classOf };
    };
    const left = classSide(this._leftMapping);
    const right = classSide(this._rightMapping);
    this.leftClasses = left;
    this.rightClasses = right;

    // One key per glyph side: its class, or the glyph.
    const leftKey = (this._leftKey = new Int32Array(N));
    const rightKey = (this._rightKey = new Int32Array(N));
    for (let g = 0; g < N; g++) {
      leftKey[g] = left.classOf[g] >= 0 ? left.classOf[g] : left.classIndex.size + g;
      rightKey[g] =
        right.classOf[g] >= 0 ? right.classOf[g] : right.classIndex.size + g;
    }
    const keyStride = (this._keyStride = right.classIndex.size + N);
    const groupOfKey = (this._groupOfKey = new Int32Array(
      (left.classIndex.size + N) * keyStride
    ).fill(-1));

    const classNameIds = new Map();
    const classNameId = (className) => {
      let id = classNameIds.get(className);
      if (id === undefined) {
        id = this.names.length;
        this.names.push("@" + className);
        classNameIds.set(className, id);
      }
      return id;
    };
    const leftNameIds = (this._leftNameIds = [...left.classIndex.keys()].map(
      classNameId
    ));
    const rightNameIds = (this._rightNameIds = [...right.classIndex.keys()].map(
      classNameId
    ));
    const membersOf = ({ classOf, classIndex }) => {
      const members = Array.from({ length: classIndex.size }, () => []);
      for (let g = 0; g < N; g++) {
        if (classOf[g] >= 0) members[classOf[g]].push(g);
      }
      return members;
    };
    this._leftMembers = membersOf(left);
    this._rightMembers = membersOf(right);

    const groupOf = (this.groupOf = new Int32Array(n));
    const groupLeftIds = [];
    const groupRightIds = [];
    for (let i = 0; i < n; i++) {
      const l = pairLeft[i];
      const r = pairRight[i];
      const leftClass = left.classOf[l];
      const rightClass = right.classOf[r];
      if (leftClass < 0 && rightClass < 0) {
        groupOf[i] = -1;
        continue;
      }
      const key = leftKey[l] * keyStride + rightKey[r];
      let group = groupOfKey[key];
      if (group < 0) {
        group = groupOfKey[key] = groupLeftIds.length;
        groupLeftIds.push(leftClass >= 0 ? leftNameIds[leftClass] : l);
        groupRightIds.push(rightClass >= 0 ? rightNameIds[rightClass] : r);
      }
      groupOf[i] = group;
    }

    const G = (this.groupCount = groupLeftIds.length);
    this.rowCount = n + G;
    // Room for groups a class move adds.
    const capacity = (this._groupCapacity = G + 1024);
    this.left = new Uint16Array(n + capacity);
    this.right = new Uint16Array(n + capacity);
    this.left.set(pairLeft);
    this.right.set(pairRight);
    this.left.set(groupLeftIds, n);
    this.right.set(groupRightIds, n);

    const groupStale = (this.groupStale = new Uint8Array(capacity));
    for (let i = 0; i < n; i++) {
      if (groupOf[i] >= 0 && flags[i] & STALE) groupStale[groupOf[i]] = 1;
    }
    this._groupValuesStale = true;
  }

  // Sorted, so each group arrives sorted.
  _buildGroupValues() {
    const G = this.groupCount;
    const { groupOf, values, flags, pairCount: n } = this;
    const valueStart = (this._valueStart = new Uint32Array(G + 1));
    for (let i = 0; i < n; i++) {
      if (groupOf[i] >= 0 && flags[i] & MEASURED) valueStart[groupOf[i] + 1]++;
    }
    for (let g = 0; g < G; g++) {
      valueStart[g + 1] += valueStart[g];
    }
    const groupValues = (this._groupValues = new Float32Array(valueStart[G]));
    const valueFill = valueStart.slice(0, G);
    for (let j = 0; j < this.rowsByValue.length; j++) {
      const i = this.rowsByValue[j];
      const group = groupOf[i];
      if (group >= 0) groupValues[valueFill[group]++] = values[i];
    }
    this._groupValuesStale = false;
  }

  _buildProposals() {
    if (this._groupValuesStale) {
      this._buildGroupValues();
    }
    const G = this.groupCount;
    const threshold = this.groupThreshold;
    const { _valueStart: start, _groupValues: sorted } = this;
    const proposals = (this.proposals = new Float32Array(this._groupCapacity));
    for (let g = 0; g < G; g++) {
      proposals[g] = sortedProposal(
        sorted,
        start[g],
        start[g + 1] - start[g],
        threshold
      );
    }
  }

  // KerningController.getGlyphPairValueForSource's cascade per pair: most specific writes last.
  _buildStored() {
    const kernData = this._kernData;
    const N = this.glyphCount;
    const n = this.pairCount;
    const G = this.groupCount;
    const resolved = new Float32Array(N * N);
    const explicit = new Uint8Array(N * N);
    const source = (kernData.sourceIdentifiers || []).indexOf(this._sourceIdentifier);
    const values = kernData.values || {};
    const { leftClasses, rightClasses } = this;
    const { left, right } = this;
    const rules = [[], [], [], []];
    for (const leftName of Object.keys(values)) {
      const row = values[leftName];
      const leftIsClass = leftName.startsWith("@");
      for (const rightName of Object.keys(row)) {
        const rightIsClass = rightName.startsWith("@");
        if (!leftIsClass && !rightIsClass) {
          const l = this.glyphIds.get(leftName);
          const r = this.glyphIds.get(rightName);
          if (l !== undefined && r !== undefined) explicit[l * N + r] = 1;
        }
        const value = source < 0 ? null : row[rightName]?.[source];
        if (value != undefined) {
          const specificity = leftIsClass
            ? rightIsClass
              ? 0
              : 1
            : rightIsClass
              ? 2
              : 3;
          rules[specificity].push([leftName, rightName, value]);
        }
      }
    }
    for (const rule of rules) {
      for (const [leftName, rightName, value] of rule) {
        const lefts = this._sideGlyphs(leftName, leftClasses, this._leftMembers);
        const rights = this._sideGlyphs(rightName, rightClasses, this._rightMembers);
        for (const l of lefts) {
          for (const r of rights) {
            resolved[l * N + r] = value;
          }
        }
      }
    }

    const capacity = n + this._groupCapacity;
    this.current = new Float32Array(capacity);
    this.delta = new Float32Array(capacity);
    this.derived = new Uint8Array(capacity);
    this.relationship = new Uint8Array(capacity);
    for (let i = 0; i < n; i++) {
      const key = left[i] * N + right[i];
      this._refreshRow(i, resolved[key], explicit[key] === 1);
    }
    for (let g = 0; g < G; g++) {
      this._refreshGroupRow(g);
    }
  }

  // Row numbers depending on stored kerning or class proposals.
  _refreshRow(i, c, isExplicit) {
    const leftClassed = this.leftClasses.classOf[this.left[i]] >= 0;
    const rightClassed = this.rightClasses.classOf[this.right[i]] >= 0;
    const classed = leftClassed || rightClassed;
    const answeredByClass = classed && !isExplicit;
    this.current[i] = c;
    this.relationship[i] =
      isExplicit && classed ? 0 : leftClassed && rightClassed ? 1 : classed ? 2 : 3;
    let bits = (isExplicit ? EXPLICIT : 0) | (answeredByClass ? MEMBER_PAIR : 0);
    const flag = this.flags[i];
    if (flag & MEASURED) {
      const value = this.values[i];
      if (answeredByClass && Math.abs(value - c) >= this.groupThreshold)
        bits |= CANDIDATE;
      // As effectiveSuggestion: stale pairs keep their own number.
      const proposal = answeredByClass ? this.proposals[this.groupOf[i]] : NaN;
      const suggestion = flag & STALE || proposal !== proposal ? value : proposal;
      this.delta[i] = suggestion - c;
    } else {
      this.delta[i] = NaN;
    }
    this.derived[i] = bits;
  }

  _refreshGroupRow(g) {
    const row = this.pairCount + g;
    const N = this.glyphCount;
    const source = this._storedSource();
    const leftId = this.left[row];
    const rightId = this.right[row];
    const c =
      this._kernData.values?.[this.names[leftId]]?.[this.names[rightId]]?.[source] ?? 0;
    this.current[row] = c;
    this.delta[row] = this.proposals[g] - c;
    this.relationship[row] = leftId >= N && rightId >= N ? 1 : 2;
  }

  _storedSource() {
    return (this._kernData.sourceIdentifiers || []).indexOf(this._sourceIdentifier);
  }

  _sideGlyphs(name, classes, members) {
    if (name.startsWith("@")) {
      const index = classes.classIndex.get(name.slice(1));
      return index === undefined ? [] : members[index];
    }
    const id = this.glyphIds.get(name);
    return id === undefined ? [] : [id];
  }

  _refreshPairFromStored(i) {
    const values = this._kernData.values || {};
    const source = this._storedSource();
    const l = this.left[i];
    const r = this.right[i];
    const leftName = this.names[l];
    const rightName = this.names[r];
    const leftClass = this.leftClasses.classOf[l];
    const rightClass = this.rightClasses.classOf[r];
    const leftGroup = leftClass >= 0 ? this.names[this._leftNameIds[leftClass]] : null;
    const rightGroup =
      rightClass >= 0 ? this.names[this._rightNameIds[rightClass]] : null;
    const value =
      values[leftName]?.[rightName]?.[source] ??
      (rightGroup && values[leftName]?.[rightGroup]?.[source]) ??
      (leftGroup && values[leftGroup]?.[rightName]?.[source]) ??
      (leftGroup && rightGroup && values[leftGroup]?.[rightGroup]?.[source]) ??
      0;
    this._refreshRow(i, value || 0, values[leftName]?.[rightName] !== undefined);
  }

  _refreshAddress(leftName, rightName) {
    const N = this.glyphCount;
    const lefts = this._sideGlyphs(leftName, this.leftClasses, this._leftMembers);
    const rights = this._sideGlyphs(rightName, this.rightClasses, this._rightMembers);
    for (const l of lefts) {
      for (const r of rights) {
        const i = this.pairRow[l * N + r];
        if (i >= 0) this._refreshPairFromStored(i);
      }
    }
    if (leftName.startsWith("@") || rightName.startsWith("@")) {
      const group = this.rowOf(leftName, rightName) - this.pairCount;
      if (group >= 0) this._refreshGroupRow(group);
    }
  }

  // Only moved glyphs' rows and affected groups change; false when a full rebuild is needed (new class or many moves).
  _applyClassMoves() {
    if (this._storedChanged || !this.current || !this.leftClasses) {
      return false;
    }
    const N = this.glyphCount;
    const moves = [];
    for (let g = 0; g < N; g++) {
      for (const isLeft of [true, false]) {
        const classes = isLeft ? this.leftClasses : this.rightClasses;
        const mapping = isLeft ? this._leftMapping : this._rightMapping;
        const className = mapping?.[this.names[g]];
        const index = className ? classes.classIndex.get(className) : -1;
        if (index === undefined) return false;
        if (index !== classes.classOf[g]) moves.push({ glyph: g, isLeft, index });
      }
    }
    if (moves.length > MAX_CLASS_MOVES) {
      return false;
    }
    for (const move of moves) {
      this._moveGlyph(move);
    }
    if (moves.length) {
      this._groupValuesStale = true;
    }
    return true;
  }

  _moveGlyph({ glyph, isLeft, index }) {
    const N = this.glyphCount;
    const classes = isLeft ? this.leftClasses : this.rightClasses;
    const members = isLeft ? this._leftMembers : this._rightMembers;
    const keys = isLeft ? this._leftKey : this._rightKey;
    const otherKeys = isLeft ? this._rightKey : this._leftKey;
    const stride = this._keyStride;
    const oldIndex = classes.classOf[glyph];
    if (oldIndex >= 0) {
      members[oldIndex] = members[oldIndex].filter((g) => g !== glyph);
    }
    if (index >= 0) {
      members[index] = [...members[index], glyph].sort((a, b) => a - b);
    }
    const oldKey = keys[glyph];
    classes.classOf[glyph] = index;
    keys[glyph] = index >= 0 ? index : classes.classIndex.size + glyph;

    for (let other = 0; other < N; other++) {
      const i = this.pairRow[isLeft ? glyph * N + other : other * N + glyph];
      if (i >= 0) this.groupOf[i] = this._groupOfRow(i);
    }
    const seen = new Set();
    for (let other = 0; other < N; other++) {
      const otherKey = otherKeys[other];
      if (seen.has(otherKey)) continue;
      seen.add(otherKey);
      for (const key of oldKey === keys[glyph] ? [oldKey] : [oldKey, keys[glyph]]) {
        const group =
          this._groupOfKey[isLeft ? key * stride + otherKey : otherKey * stride + key];
        if (group >= 0) this._refreshGroupMembers(group);
      }
    }
    for (let other = 0; other < N; other++) {
      const i = this.pairRow[isLeft ? glyph * N + other : other * N + glyph];
      if (i >= 0) this._refreshPairFromStored(i);
    }
  }

  _groupOfRow(i) {
    const l = this.left[i];
    const r = this.right[i];
    const leftClass = this.leftClasses.classOf[l];
    const rightClass = this.rightClasses.classOf[r];
    if (leftClass < 0 && rightClass < 0) {
      return -1;
    }
    const key = this._leftKey[l] * this._keyStride + this._rightKey[r];
    let group = this._groupOfKey[key];
    if (group < 0) {
      group = this._groupOfKey[key] = this.groupCount;
      if (group >= this._groupCapacity) this._growGroups();
      this.groupCount++;
      this.rowCount++;
      const row = this.pairCount + group;
      this.left[row] = leftClass >= 0 ? this._leftNameIds[leftClass] : l;
      this.right[row] = rightClass >= 0 ? this._rightNameIds[rightClass] : r;
    }
    return group;
  }

  _growGroups() {
    this._groupCapacity *= 2;
    const size = this.pairCount + this._groupCapacity;
    for (const name of [
      "left",
      "right",
      "current",
      "delta",
      "derived",
      "relationship",
    ]) {
      const bigger = new this[name].constructor(size);
      bigger.set(this[name]);
      this[name] = bigger;
    }
    for (const name of ["proposals", "groupStale"]) {
      const bigger = new this[name].constructor(this._groupCapacity);
      bigger.set(this[name]);
      this[name] = bigger;
    }
  }

  _groupMemberRows(group) {
    const row = this.pairCount + group;
    const N = this.glyphCount;
    const leftId = this.left[row];
    const rightId = this.right[row];
    const lefts =
      leftId >= N
        ? this._sideGlyphs(this.names[leftId], this.leftClasses, this._leftMembers)
        : [leftId];
    const rights =
      rightId >= N
        ? this._sideGlyphs(this.names[rightId], this.rightClasses, this._rightMembers)
        : [rightId];
    const rows = [];
    for (const l of lefts) {
      for (const r of rights) {
        const i = this.pairRow[l * N + r];
        if (i >= 0) rows.push(i);
      }
    }
    return rows;
  }

  _refreshGroupMembers(group) {
    const rows = this._groupMemberRows(group);
    const measured = new Float32Array(rows.length);
    let count = 0;
    let stale = 0;
    for (const i of rows) {
      if (this.flags[i] & MEASURED) measured[count++] = this.values[i];
      if (this.flags[i] & STALE) stale = 1;
    }
    this.groupStale[group] = stale;
    const sorted = measured.subarray(0, count).sort();
    this.proposals[group] = sortedProposal(sorted, 0, count, this.groupThreshold);
    this._refreshGroupRow(group);
    for (const i of rows) {
      this._refreshRow(i, this.current[i], (this.derived[i] & EXPLICIT) !== 0);
    }
  }

  filter(query) {
    const n = this.pairCount;
    const G = this.groupCount;
    const N = this.glyphCount;
    const { left, right, flags, derived, current, delta, relationship, groupOf } = this;
    const { glyphFilter, side, typeMatches, glyphset, exposedNames, previewPairs } =
      query;
    const { showHidden, onlyMarked, showIndividualMembers, tab } = query;
    const { minDelta, maxDelta, hideZeroCurrent } = query;

    const focusLeft = new Uint8Array(N);
    const focusRight = new Uint8Array(N);
    const types = new Uint8Array(N);
    const inGlyphset = new Uint8Array(N);
    const exposed = new Uint8Array(N);
    for (let g = 0; g < N; g++) {
      const name = this.names[g];
      focusLeft[g] = glyphFilter.left?.has(name) ? 1 : 0;
      focusRight[g] = glyphFilter.right?.has(name) ? 1 : 0;
      types[g] = typeMatches(name) ? 1 : 0;
      inGlyphset[g] = !glyphset || glyphset.has(name) ? 1 : 0;
      exposed[g] = exposedNames.has(name) ? 1 : 0;
    }
    const noFocus = !glyphFilter.count;
    const bothFocus = glyphFilter.count > 1;
    const oneFocus = glyphFilter.count === 1;
    const leftSide = side !== "right";
    const rightSide = side !== "left";
    const noPairMatches = !!glyphFilter.error;

    const relationshipAllowed = RELATIONSHIPS.map((name) =>
      query.relationships.has(name) ? 1 : 0
    );

    let previewKeys = null;
    if (previewPairs.length) {
      previewKeys = new Set();
      for (const [l, r] of previewPairs) {
        const leftId = this.glyphIds.get(l);
        const rightId = this.glyphIds.get(r);
        if (leftId !== undefined && rightId !== undefined) {
          previewKeys.add(leftId * N + rightId);
        }
      }
    }

    const marked = onlyMarked ? this.markRows(query.marks) : null;
    const hiddenRules = this.markRows(query.hiddenClassRuleIds);
    const appliedRules = new Uint8Array(this.rowCount);
    for (const [l, r] of query.appliedPairs) {
      const row = this.rowOf(l, r);
      if (row >= 0) appliedRules[row] = 1;
    }

    const passesNumeric = (c, d, isStale) => {
      if (hideZeroCurrent && c === 0) return false;
      if (c !== 0 || isStale || d !== d) return true;
      const magnitude = Math.abs(d);
      return magnitude >= minDelta && (maxDelta == null || magnitude <= maxDelta);
    };

    const rows = new Uint32Array(this.rowCount);
    const groupHit = new Uint8Array(G);
    let count = 0;
    let potentialCount = 0;
    const potentialTab = tab === "potential";
    for (let i = 0; i < n; i++) {
      const l = left[i];
      const r = right[i];
      if (noPairMatches) continue;
      const inScope = noFocus
        ? true
        : bothFocus
          ? focusLeft[l] && focusRight[r]
          : (leftSide && focusLeft[l]) || (rightSide && focusRight[r]);
      if (!inScope) continue;
      if (previewKeys && !previewKeys.has(l * N + r)) continue;
      const typesPass = oneFocus
        ? (leftSide && focusLeft[l] && types[r]) ||
          (rightSide && focusRight[r] && types[l])
        : types[l] && types[r];
      if (!typesPass || !(inGlyphset[l] || inGlyphset[r])) continue;
      const group = groupOf[i];
      if (group >= 0) groupHit[group] = 1;

      const flag = flags[i];
      if (flag & JUNK && !showHidden) continue;
      if (marked && !marked[i] && !(group >= 0 && marked[n + group])) continue;
      if (!relationshipAllowed[relationship[i]]) continue;
      if (!passesNumeric(current[i], delta[i], flag & STALE)) continue;

      const bits = derived[i];
      if (bits & CANDIDATE) potentialCount++;
      if (potentialTab) {
        if (!(bits & CANDIDATE)) continue;
      } else if (
        bits & MEMBER_PAIR &&
        !(marked && marked[i]) &&
        !showIndividualMembers &&
        !exposed[l] &&
        !exposed[r]
      ) {
        continue;
      }
      rows[count++] = i;
    }
    if (!potentialTab) {
      for (let g = 0; g < G; g++) {
        const row = n + g;
        if (
          groupHit[g] &&
          relationshipAllowed[relationship[row]] &&
          (appliedRules[row] ||
            passesNumeric(current[row], delta[row], this.groupStale[g])) &&
          (!marked || marked[row]) &&
          (showHidden || !hiddenRules[row])
        ) {
          rows[count++] = row;
        }
      }
    }
    return { rows: rows.subarray(0, count), potentialCount };
  }

  // rowId strings: JSON of source, left, right.
  markRows(ids) {
    const marked = new Uint8Array(this.rowCount);
    for (const id of ids) {
      const [sourceIdentifier, l, r] = JSON.parse(id);
      if (sourceIdentifier === this._sourceIdentifier) {
        const row = this.rowOf(l, r);
        if (row >= 0) marked[row] = 1;
      }
    }
    return marked;
  }

  // Ascending, reversed for descending; missing delta counts as 0.
  sort(rows, column, direction) {
    const key = this._sortKeys ?? new Uint32Array(0);
    const keys = key.length >= this.rowCount ? key : new Uint32Array(this.rowCount);
    this._sortKeys = keys;
    const { left, right, current, delta } = this;
    const scaled = (value) =>
      Math.max(0, Math.round((value + VALUE_OFFSET) * KEY_SCALE));
    let bits;
    if (column === "left" || column === "glyph" || column === "right") {
      const ranks = this._ranks();
      const stride = this.names.length;
      const first = column === "right" ? right : left;
      const second = column === "right" ? left : right;
      for (let j = 0; j < rows.length; j++) {
        const i = rows[j];
        keys[i] = ranks[first[i]] * stride + ranks[second[i]];
      }
      bits = 32;
    } else if (column === "current") {
      for (let j = 0; j < rows.length; j++) {
        const i = rows[j];
        keys[i] = scaled(current[i]);
      }
      bits = 22;
    } else if (column === "proposed") {
      for (let j = 0; j < rows.length; j++) {
        const i = rows[j];
        const d = delta[i];
        keys[i] = scaled(current[i] + (d === d ? d : 0));
      }
      bits = 22;
    } else {
      for (let j = 0; j < rows.length; j++) {
        const i = rows[j];
        const d = delta[i];
        keys[i] = d === d ? Math.round(Math.abs(d) * KEY_SCALE) : 0;
      }
      bits = 22;
    }
    const sorted = radixSort(rows, keys, bits);
    return direction === "desc" ? sorted.reverse() : sorted;
  }

  _ranks() {
    if (!this._nameRanks) {
      const collator = new Intl.Collator();
      const order = this.names.map((_, id) => id);
      order.sort((a, b) => collator.compare(this.names[a], this.names[b]));
      this._nameRanks = new Uint32Array(this.names.length);
      order.forEach((id, rank) => (this._nameRanks[id] = rank));
    }
    return this._nameRanks;
  }

  // Junk and override change no numbers.
  replaceEntry(entry) {
    const row = this.rowOf(entry.left, entry.right);
    this.entries[row] = entry;
    this.flags[row] = (this.flags[row] & ~JUNK) | (entry.junk ? JUNK : 0);
  }

  hiddenPairCount() {
    let count = 0;
    for (let i = 0; i < this.entries.length; i++) {
      if (this.flags[i] & JUNK) count++;
    }
    return count;
  }

  isClassRow(row) {
    return row >= this.pairCount;
  }

  leftName(row) {
    return this.names[this.left[row]];
  }

  rightName(row) {
    return this.names[this.right[row]];
  }

  entryAt(row) {
    return (
      this.entries[row] ?? {
        left: this.leftName(row),
        right: this.rightName(row),
        value: null,
        unmeasured: true,
      }
    );
  }

  classGroupAt(row) {
    const left = this.leftName(row);
    const right = this.rightName(row);
    return {
      left,
      right,
      leftClassName: left.startsWith("@") ? left.slice(1) : undefined,
      rightClassName: right.startsWith("@") ? right.slice(1) : undefined,
      current: this.current?.[row],
      entries: this._groupMemberRows(row - this.pairCount).map((member) =>
        this.entryAt(member)
      ),
    };
  }

  rowOf(left, right) {
    const leftIsClass = left.startsWith("@");
    const rightIsClass = right.startsWith("@");
    if (!leftIsClass && !rightIsClass) {
      const l = this.glyphIds.get(left);
      const r = this.glyphIds.get(right);
      if (l === undefined || r === undefined) return -1;
      return this.pairRow[l * this.glyphCount + r];
    }
    const group = this._groupOfAddress(left, right, leftIsClass, rightIsClass);
    return group < 0 ? -1 : this.pairCount + group;
  }

  _groupOfAddress(left, right, leftIsClass, rightIsClass) {
    let leftKey;
    if (leftIsClass) {
      leftKey = this.leftClasses.classIndex.get(left.slice(1));
    } else {
      const id = this.glyphIds.get(left);
      // Classed glyphs are never addressed literally beside a class.
      leftKey =
        id === undefined || this.leftClasses.classOf[id] >= 0
          ? undefined
          : this._leftKey[id];
    }
    let rightKey;
    if (rightIsClass) {
      rightKey = this.rightClasses.classIndex.get(right.slice(1));
    } else {
      const id = this.glyphIds.get(right);
      rightKey =
        id === undefined || this.rightClasses.classOf[id] >= 0
          ? undefined
          : this._rightKey[id];
    }
    if (leftKey === undefined || rightKey === undefined) return -1;
    return this._groupOfKey[leftKey * this._keyStride + rightKey];
  }

  proposalFor(left, right) {
    let group;
    if (left.startsWith("@") || right.startsWith("@")) {
      group = this.rowOf(left, right) - this.pairCount;
    } else {
      const row = this.rowOf(left, right);
      group = row < 0 ? -1 : this.groupOf[row];
    }
    if (group < 0) return undefined;
    const proposal = this.proposals[group];
    return Number.isNaN(proposal) ? undefined : proposal;
  }

  isGroupStale(left, right) {
    const group = this.rowOf(left, right) - this.pairCount;
    return group >= 0 && !!this.groupStale[group];
  }

  // From cache entries only.
  statusCounts(threshold) {
    const counts = {
      cached: this.entries.length,
      aboveThreshold: 0,
      junk: 0,
      classed: 0,
      flat: 0,
    };
    for (let i = 0; i < this.entries.length; i++) {
      if (this.flags[i] & JUNK) counts.junk++;
      if (Math.abs(this.delta[i]) >= threshold) counts.aboveThreshold++;
      if (
        this.leftClasses.classOf[this.left[i]] >= 0 &&
        this.rightClasses.classOf[this.right[i]] >= 0
      ) {
        counts.classed++;
      } else {
        counts.flat++;
      }
    }
    return counts;
  }
}

// medianDroppingOutliers on sorted values: inliers form one run around the middle.
function sortedProposal(sorted, from, count, threshold) {
  if (!count) {
    return NaN;
  }
  const medianOf = (start, length) => {
    const half = length >> 1;
    return length & 1
      ? sorted[start + half]
      : (sorted[start + half - 1] + sorted[start + half]) / 2;
  };
  const centre = Math.round(medianOf(from, count));
  let a = from;
  let b = from + count;
  while (a < b && Math.abs(sorted[a] - centre) >= threshold) a++;
  while (b > a && Math.abs(sorted[b - 1] - centre) >= threshold) b--;
  return Math.round(b > a ? medianOf(a, b - a) : medianOf(from, count));
}

function valueBucket(value) {
  const bucket = Math.round(value) + VALUE_OFFSET;
  return bucket < 0 ? 0 : bucket >= VALUE_RANGE ? VALUE_RANGE - 1 : bucket;
}

// Stable radix sort, 11 bits per pass.
function radixSort(rows, keys, bits) {
  let from = Uint32Array.from(rows);
  let to = new Uint32Array(rows.length);
  const counts = new Uint32Array(RADIX_SIZE);
  for (let shift = 0; shift < bits; shift += RADIX_BITS) {
    counts.fill(0);
    for (let i = 0; i < from.length; i++) {
      counts[(keys[from[i]] >>> shift) & (RADIX_SIZE - 1)]++;
    }
    let sum = 0;
    for (let i = 0; i < RADIX_SIZE; i++) {
      const count = counts[i];
      counts[i] = sum;
      sum += count;
    }
    for (let i = 0; i < from.length; i++) {
      const row = from[i];
      to[counts[(keys[row] >>> shift) & (RADIX_SIZE - 1)]++] = row;
    }
    const swap = from;
    from = to;
    to = swap;
  }
  return from;
}
