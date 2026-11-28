import { dialog } from "@fontra/web-components/modal-dialog.js";
import { getGlyphMapProxy } from "./cmap.js";
import { translate } from "./localization.js";
import { ObservableController } from "./observable-object.ts";
import { getOPFS } from "./opfs.js";
import { parseGlyphSet, redirectGlyphSetURL } from "./parse-glyphset.js";
import {
  assert,
  disambiguateGlyphName,
  escapeHTMLCharacters,
  friendlyHttpStatus,
  sleepAsync,
} from "./utils.ts";

export const THIS_FONTS_GLYPHSET = "";
export const PROJECT_GLYPH_SETS_CUSTOM_DATA_KEY = "fontra.projectGlyphSets";

// Glyph set lists are downloaded once, with consent, into app storage (never the project), so opening a font needs no network.
// Desktop: files served by the host; browser: OPFS. The ⟳ button downloads again.
const GLYPH_SET_STORE_OPFS_DIR = ["glyph-sets"];
const downloadRequested = new Set(); // URLs the ⟳ button asked to download again
const declinedDownloads = new Set(); // URLs the user chose not to download, until ⟳
const downloads = new Map();

export function requestGlyphSetDownload(url) {
  declinedDownloads.delete(url);
  downloadRequested.add(url);
}

async function glyphSetStoreKey(url) {
  const digest = await crypto.subtle.digest("SHA-1", new TextEncoder().encode(url));
  return [...new Uint8Array(digest)]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

async function readStoredGlyphSet(url) {
  try {
    const key = await glyphSetStoreKey(url);
    if (globalThis.window?.fontraDesktopHost) {
      const response = await fetch(`/glyphset-cache?key=${key}`, { cache: "no-store" });
      return response.ok ? await response.text() : null;
    }
    const opfs = await getOPFS();
    const file = await opfs.readFile([...GLYPH_SET_STORE_OPFS_DIR, `${key}.txt`]);
    return await file.text();
  } catch (e) {
    return null;
  }
}

async function storeGlyphSet(url, text) {
  const key = await glyphSetStoreKey(url);
  if (globalThis.window?.fontraDesktopHost) {
    const response = await fetch(`/glyphset-cache?key=${key}`, {
      method: "PUT",
      body: text,
    });
    if (!response.ok) {
      throw new Error(`the host refused it: ${response.status}`);
    }
    return;
  }
  const opfs = await getOPFS();
  await opfs.createDirectory(GLYPH_SET_STORE_OPFS_DIR);
  await opfs.writeFile([...GLYPH_SET_STORE_OPFS_DIR, `${key}.txt`], new Blob([text]));
}

// Returns { text } or { error }. `fresh` bypasses the HTTP cache.
function downloadGlyphSet(url, fresh) {
  let download = downloads.get(url);
  if (!download) {
    download = (async () => {
      try {
        const response = await fetch(
          redirectGlyphSetURL(url),
          fresh ? { cache: "reload" } : {}
        );
        if (!response.ok) {
          return {
            error: `Could not fetch glyph set: ${friendlyHttpStatus[response.status]} (${
              response.status
            })`,
          };
        }
        const text = await response.text();
        try {
          await storeGlyphSet(url, text);
        } catch (e) {
          console.error(`could not store glyph set ${url}`, e);
        }
        return { text };
      } catch (e) {
        console.error(`could not fetch ${url}`, e);
        return { error: `Could not fetch glyph set: ${e.toString()}` };
      } finally {
        downloads.delete(url);
      }
    })();
    downloads.set(url, download);
  }
  return download;
}

// Asks before downloading; sets requested together share one question.
let pendingQuestion = null;

function askToDownload(glyphSetInfo) {
  if (!pendingQuestion) {
    const question = { glyphSets: [] };
    question.answer = sleepAsync(0).then(async () => {
      pendingQuestion = null;
      // The message is HTML and the names come from font files.
      const list = question.glyphSets
        .map(({ name, url }) =>
          escapeHTMLCharacters(`• ${name} (${new URL(url).host})`)
        )
        .join("\n");
      const answer = await dialog(
        "Download glyph sets from the internet?",
        `These glyph sets are not on this computer yet:\n\n${list}\n\n` +
          "Their lists are downloaded once and kept on this computer. " +
          "The ⟳ button next to a glyph set downloads it again.",
        [
          { title: "Not now", resultValue: false, isCancelButton: true },
          { title: "Download", resultValue: true, isDefaultButton: true },
        ]
      );
      return answer === true;
    });
    pendingQuestion = question;
  }
  pendingQuestion.glyphSets.push(glyphSetInfo);
  return pendingQuestion.answer;
}

export class GlyphSetsController {
  constructor(fontController, settingsController) {
    this.fontController = fontController;
    this.settingsController = settingsController;
    this.settings = settingsController.model;
    this.myGlyphSetsController = getMyGlyphSetsController();

    this._loadedGlyphSets = {};

    this.setupProjectGlyphSetsDependencies();
    this.setupMyGlyphSetsDependencies();
  }

  async getCombinedGlyphMap(fontGlyphItemList) {
    /*
      Merge selected glyph sets.

      When multiple glyph sets define a character but the glyph name does not
      match:
      - If the font defines this character, take the font's glyph name for it
      - Else take the glyph name from the first glyph set that defines the
        character
      The latter is arbitrary, but should still be deterministic, as glyph sets
      should be sorted.
      If the conflicting glyph name references multiple code points, we bail,
      as it is not clear how to resolve.

      When a glyph set defines a glyph name, and a glyph by that name exists in
      the font, but the code points do not match between them:
      - Disambiguate the glyph name by adding a suffix: .alt, .alt1, .alt2 etc.
    */
    const fontCharacterMap = this.fontController.characterMap;
    const fontGlyphMap = this.fontController.glyphMap;
    const combinedCharacterMap = {};
    const combinedGlyphMap = getGlyphMapProxy({}, combinedCharacterMap);

    const glyphSetKeys = [
      ...new Set([
        ...this.settings.projectGlyphSetSelection,
        ...this.settings.myGlyphSetSelection,
      ]),
    ];
    glyphSetKeys.sort();

    const glyphSets = (
      await Promise.all(
        glyphSetKeys.map((glyphSetKey) =>
          glyphSetKey ? this.loadGlyphSet(glyphSetKey) : fontGlyphItemList
        )
      )
    ).filter((glyphSet) => glyphSet);

    for (const glyphSet of glyphSets) {
      for (let { glyphName, codePoints } of glyphSet) {
        const singleCodePoint = codePoints.length === 1 ? codePoints[0] : null;

        glyphName =
          singleCodePoint !== null
            ? (combinedCharacterMap[singleCodePoint] ??
              fontCharacterMap[singleCodePoint] ??
              glyphName)
            : glyphName;

        if (
          singleCodePoint !== null &&
          glyphName in fontGlyphMap &&
          fontCharacterMap[singleCodePoint] != glyphName
        ) {
          // The glyph exists in the font, but it is encoded differently than in the
          // current glyph set. We need to change the glyph name to prevent confusion.
          glyphName = disambiguateGlyphName(glyphName, fontGlyphMap);
        }

        if (this.settings.createdGlyphsOnly && !(glyphName in fontGlyphMap)) {
          continue;
        }

        if (!combinedGlyphMap[glyphName]) {
          combinedGlyphMap[glyphName] = codePoints;
        }
      }
    }

    // When overlaying multiple glyph sets, the glyph map should be sorted,
    // or else we may end up with a garbled mess of ordering
    return {
      combinedGlyphMap,
      combinedCharacterMap,
      shouldSort: glyphSetKeys.length > 1,
    };
  }

  async loadGlyphSet(glyphSetKey) {
    assert(glyphSetKey);
    await sleepAsync(0);

    const glyphSetInfo =
      this.settings.projectGlyphSets[glyphSetKey] ||
      this.settings.myGlyphSets[glyphSetKey];

    if (!glyphSetInfo) {
      // console.log(`can't find glyph set info for ${glyphSetKey}`);
      return;
    }

    return await this.fetchGlyphSet(glyphSetInfo);
  }

  async fetchGlyphSet(glyphSetInfo) {
    assert(glyphSetInfo.url);

    let glyphSet = this._loadedGlyphSets[glyphSetInfo.url];
    if (!glyphSet) {
      this.setErrorMessageForGlyphSet(glyphSetInfo.url, "...");
      const glyphSetData = await this.glyphSetData(glyphSetInfo);

      if (glyphSetData) {
        try {
          glyphSet = parseGlyphSet(glyphSetData, glyphSetInfo.dataFormat, {
            commentChars: glyphSetInfo.commentChars,
            hasHeader: glyphSetInfo.hasHeader,
            glyphNameColumn: glyphSetInfo.glyphNameColumn,
            codePointColumn: glyphSetInfo.codePointColumn,
            codePointIsDecimal: glyphSetInfo.codePointIsDecimal,
          });
        } catch (e) {
          this.setErrorMessageForGlyphSet(
            glyphSetInfo.url,
            `Could not parse glyph set: ${e.toString()}`
          );
          console.error(e);
        }
      }

      if (glyphSet) {
        this._loadedGlyphSets[glyphSetInfo.url] = glyphSet;
      }
    }

    return glyphSet || [];
  }

  // The stored copy, else a consented download. After ⟳, always download, falling back to the stored copy.
  async glyphSetData(glyphSetInfo) {
    const url = glyphSetInfo.url;
    const fresh = downloadRequested.delete(url);
    if (!fresh) {
      const stored = await readStoredGlyphSet(url);
      if (stored !== null) {
        this.setErrorMessageForGlyphSet(url, null);
        return stored;
      }
      if (declinedDownloads.has(url) || !(await askToDownload(glyphSetInfo))) {
        declinedDownloads.add(url);
        this.setErrorMessageForGlyphSet(
          url,
          "Not downloaded yet. The ⟳ button next to it downloads it."
        );
        return null;
      }
    }
    const { text, error } = await downloadGlyphSet(url, fresh);
    if (text !== undefined) {
      this.setErrorMessageForGlyphSet(url, null);
      return text;
    }
    const before = fresh ? await readStoredGlyphSet(url) : null;
    this.setErrorMessageForGlyphSet(
      url,
      before === null ? error : `${error}. Showing the copy downloaded before.`
    );
    return before;
  }

  setErrorMessageForGlyphSet(url, message) {
    const glyphSetErrors = { ...this.settings.glyphSetErrors };
    if (message) {
      glyphSetErrors[url] = message;
    } else {
      delete glyphSetErrors[url];
    }

    this.settings.glyphSetErrors = glyphSetErrors;
  }

  setupProjectGlyphSetsDependencies() {
    this.fontController.addChangeListener(
      { customData: { [PROJECT_GLYPH_SETS_CUSTOM_DATA_KEY]: null } },
      (change, isExternalChange) => {
        if (isExternalChange) {
          this.settingsController.setItem(
            "projectGlyphSets",
            readProjectGlyphSets(this.fontController),
            { sentFromExternalChange: true }
          );
        }
      }
    );

    this.settingsController.addKeyListener("projectGlyphSets", async (event) => {
      if (event.senderInfo?.sentFromExternalChange) {
        return;
      }
      this.updateLoadedGlyphSets(event.oldValue, event.newValue);

      if (event.senderInfo?.sentFromInitializer || event.senderInfo?.glyphSetDownload) {
        return;
      }

      const changes = await this.fontController.performEdit(
        "edit glyph sets",
        "customData",
        (root) => {
          const projectGlyphSets = Object.values(event.newValue).filter(
            (glyphSet) => glyphSet.url !== THIS_FONTS_GLYPHSET
          );
          if (projectGlyphSets.length) {
            root.customData[PROJECT_GLYPH_SETS_CUSTOM_DATA_KEY] = projectGlyphSets;
          } else if (root.customData[PROJECT_GLYPH_SETS_CUSTOM_DATA_KEY]) {
            delete root.customData[PROJECT_GLYPH_SETS_CUSTOM_DATA_KEY];
          }
        },
        this
      );

      this.settings.projectGlyphSetSelection =
        this.settings.projectGlyphSetSelection.filter((name) => !!event.newValue[name]);
    });
  }

  setupMyGlyphSetsDependencies() {
    // This synchronizes the myGlyphSets object with local storage
    this.settingsController.addKeyListener("myGlyphSets", (event) => {
      this.updateLoadedGlyphSets(event.oldValue, event.newValue);

      if (!event.senderInfo?.sentFromLocalStorage) {
        this.myGlyphSetsController.setItem("settings", event.newValue, {
          sentFromSettings: true,
        });

        this.settings.myGlyphSetSelection = this.settings.myGlyphSetSelection.filter(
          (name) => !!event.newValue[name]
        );
      }
    });

    this.myGlyphSetsController.addKeyListener("settings", (event) => {
      if (!event.senderInfo?.sentFromSettings) {
        this.settingsController.setItem("myGlyphSets", event.newValue, {
          sentFromLocalStorage: true,
        });
      }
    });
  }

  updateLoadedGlyphSets(oldGlyphSets, newGlyphSets) {
    const oldAndNewGlyphSets = { ...oldGlyphSets, ...newGlyphSets };

    for (const key of Object.keys(oldAndNewGlyphSets)) {
      if (oldGlyphSets[key] !== newGlyphSets[key]) {
        if (oldGlyphSets[key]) {
          delete this._loadedGlyphSets[oldGlyphSets[key].url];
        }
        if (newGlyphSets[key]) {
          delete this._loadedGlyphSets[newGlyphSets[key].url];
        }
      }
    }
  }
}

export function readProjectGlyphSets(fontController) {
  return Object.fromEntries(
    [
      {
        name: translate("glyph-organizing.this-fonts-glyphs"),
        url: THIS_FONTS_GLYPHSET,
      },
      ...(fontController.customData[PROJECT_GLYPH_SETS_CUSTOM_DATA_KEY] || []),
    ].map((glyphSet) => [glyphSet.url, glyphSet])
  );
}

const myGlyphSetsController = new ObservableController({ settings: {} });
myGlyphSetsController.synchronizeWithLocalStorage("fontra-my-glyph-sets-");

function getMyGlyphSetsController() {
  return myGlyphSetsController;
}

export function getMyGlyphSets() {
  return myGlyphSetsController.model.settings;
}
