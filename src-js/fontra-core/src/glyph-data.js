import {
  assert,
  enumerate,
  getCharFromCodePoint,
  splitGlyphNameExtension,
} from "./utils.ts";

let glyphDataCSV;

if (typeof process !== "undefined") {
  // Node.js
  const fs = await import("fs");
  const { dirname, join } = await import("path");
  const { fileURLToPath } = await import("url");

  const path = join(
    dirname(dirname(fileURLToPath(import.meta.url))),
    "assets",
    "data",
    "glyph-data.csv"
  );
  glyphDataCSV = fs.readFileSync(path, "utf8");
} else {
  // Browser
  const response = await fetch("/data/glyph-data.csv");
  glyphDataCSV = await response.text();
}

glyphDataCSV = glyphDataCSV.replaceAll("\r\n", "\n");

// Rows are parsed lazily: the table has ~34,000 rows and a view looks up a few hundred.
let attributeNames;
let rowsByName;
let rowsByCodePoint;

function parseGlyphDataCSV() {
  if (rowsByName) {
    return;
  }
  const [license, data] = glyphDataCSV.split("\n\n");
  const lines = data.split("\n");
  const header = lines.shift();

  attributeNames = header.split(";");
  assert(attributeNames[0] === "unicode");
  assert(attributeNames[1] === "name");

  rowsByName = new Map();
  rowsByCodePoint = new Map();
  for (const line of lines) {
    if (!line) {
      // skip blank line
      continue;
    }
    const nameStart = line.indexOf(";") + 1;
    const name = line.slice(nameStart, line.indexOf(";", nameStart));
    assert(name);
    const row = { line, info: undefined };
    rowsByName.set(name, row);
    const unicode = nameStart > 1 ? parseInt(line.slice(0, nameStart - 1), 16) : 0;
    if (unicode) {
      rowsByCodePoint.set(unicode, row);
    }
  }
}

function rowInfo(row) {
  if (row && row.info === undefined) {
    const fields = row.line.split(";");
    const glyphInfo = {};
    for (const [i, attrName] of enumerate(attributeNames)) {
      const fieldValue = fields[i];
      if (fieldValue !== undefined && fieldValue !== "") {
        glyphInfo[attrName] =
          attrName === "unicode" ? parseInt(fieldValue, 16) : fieldValue;
      }
    }
    row.info = glyphInfo;
    row.line = undefined;
  }
  return row?.info;
}

export function getSuggestedGlyphName(codePoint) {
  parseGlyphDataCSV();

  const glyphInfo = rowInfo(rowsByCodePoint.get(codePoint));
  if (glyphInfo) {
    return glyphInfo.name;
  }

  return codePoint >= 0x10000
    ? `u${codePoint.toString(16).toUpperCase()}`
    : `uni${codePoint.toString(16).toUpperCase().padStart(4, "0")}`;
}

export function getCodePointFromGlyphName(glyphName) {
  parseGlyphDataCSV();

  const glyphInfo = rowInfo(rowsByName.get(glyphName));

  let codePoint = null;

  if (glyphInfo) {
    codePoint = glyphInfo.unicode || null;
  } else if (/^uni[A-F0-9]{4,5}$/.test(glyphName)) {
    const uniStr = glyphName.slice(3);
    codePoint = parseInt(uniStr, 16);
  } else if (/^u[A-F0-9]{5,6}$/.test(glyphName)) {
    const uniStr = glyphName.slice(1);
    codePoint = parseInt(uniStr, 16);
    if (codePoint > 0x10ffff) {
      codePoint = null;
    }
  }

  assert(!isNaN(codePoint));

  return codePoint;
}

export function getGlyphInfoFromCodePoint(codePoint) {
  parseGlyphDataCSV();
  return rowInfo(rowsByCodePoint.get(codePoint));
}

export function getGlyphInfoFromGlyphName(glyphName) {
  parseGlyphDataCSV();
  return rowInfo(rowsByName.get(glyphName));
}

export function guessGlyphPlaceholderString(codePoints, glyphName) {
  let glyphString = "";
  let direction = undefined;

  if (codePoints?.[0]) {
    glyphString = getCharFromCodePoint(codePoints[0]);
    direction = getGlyphInfoFromCodePoint(codePoints[0])?.direction?.toLowerCase();
  }

  if (!glyphString && glyphName) {
    const [baseGlyphName, extension] = splitGlyphNameExtension(glyphName);

    let baseGlyphNames = [baseGlyphName];
    if (baseGlyphName.indexOf("_") != -1) {
      const [base, suffix] = splitGlyphNameExtension(baseGlyphName, "-");
      baseGlyphNames = base.split("_").map((name) => name + suffix);
    }

    const codePoints = baseGlyphNames
      .map((name) => getCodePointFromGlyphName(name))
      .filter((item) => item);
    if (codePoints.length == baseGlyphNames.length) {
      glyphString = codePoints
        .map((codePoint) => getCharFromCodePoint(codePoint))
        .join("");
      direction = getGlyphInfoFromCodePoint(codePoints[0])?.direction?.toLowerCase();

      if (extension) {
        const ZWJ = "\u200D";
        switch (extension) {
          case ".isol":
            break;
          case ".init":
            glyphString = glyphString + ZWJ;
            break;
          case ".medi":
            glyphString = ZWJ + glyphString + ZWJ;
            break;
          case ".fina":
            glyphString = ZWJ + glyphString;
            break;
          default:
            break;
        }
      }
    }
  }

  if (direction == "bidi") {
    direction = undefined;
  }

  return { glyphString, direction };
}

export function guessDirectionFromCodePoints(codePoints) {
  for (const codePoint of codePoints) {
    const info = getGlyphInfoFromCodePoint(codePoint);
    if (info?.category === "Letter") {
      return info.direction === "RTL" ? "rtl" : "ltr";
    }
  }
  return undefined;
}
