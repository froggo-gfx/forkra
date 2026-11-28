// Builds shaper fonts away from the page's main thread. See shaper-controller.js.
import { buildShaperFont } from "build-shaper-font";

onmessage = ({ data: { id, unitsPerEm, glyphOrder, options } }) => {
  try {
    postMessage({ id, result: buildShaperFont(unitsPerEm, glyphOrder, options) });
  } catch (error) {
    postMessage({ id, error: error?.message ?? String(error) });
  }
};
