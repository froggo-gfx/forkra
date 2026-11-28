import { ObservableController } from "./observable-object.ts";

export const applicationSettingsController = new ObservableController({
  clipboardFormat: "glif",
  rectSelectLiveModifierKeys: false,
  glyphSourcesSortOptions: "by-axis-value",
  alwaysShowGlobalAxesInComponentLocation: false,
  sortComponentLocationGlyphAxes: true,
  disableAdHocMarks: false,
  shapingDebuggerShowIneffectiveItems: false,
  coarseGridCustom: false,
  coarseGridBase: 5,
  coarseGridIncrement: 5,
  coarseGridDefaultSpacing: 10,
  // Secondary grid: every Nth crossing, with custom spacing.
  coarseGridSecondaryMultiplier: 0,
  coarseGridPresets: [],
  coarseGridPresetPick: null,
  coarseGridPresetBond: null,
  // Screen pixels; cross arms reach gridCrossArmLength from the crossing.
  gridFineColor: "#f2f2f2",
  gridCoarseColor: "#ebebeb",
  gridSize: 3,
  gridCrossArmLength: 4,
  speedPunkPeakHeightUpm: 24,
  speedPunkReferenceTurnDegrees: 90,
  speedPunkColorFlatTurnDegrees: 40,
  speedPunkColorTightTurnDegrees: 140,
  speedPunkSharpness: 1.3,
  speedPunkOpacity: 0.5,
  harmonizeG3: false,
  harmonizeOtherSources: true,
  harmonizePreserveCurvature: false,
  harmonizeMoveOnCurve: false,
  // Finish with one balance and one repair.
  harmonizeEqualize: true,
  // Off: the centerline holds still and the letter moves.
  ribbonSideModeKeepsForm: false,
  ribbonSideModeKeepsEdits: false,
  // Shift+Z on a corner or terminal handle turns its angle and keeps the fitted length. Off: lengths are refit too.
  ribbonHandTurnKeepsLength: false,
  // These remove points: glyphs written with them on and off do not interpolate.
  ribbonRemoveCollapsedPoints: false,
  ribbonSimplifyEasing: false,
  // Off: terminal handles keep the ribbon's angle instead of turning with the width.
  ribbonTerminalAutoTurn: true,
  // New contour side and width: "custom" or a preset name.
  ribbonPenSide: "left",
  ribbonPenWidthChoice: "custom",
  ribbonPenCustomWidth: 60,
  // Off: a straight across the scaled axis stays put. Slanted straights always travel.
  slideBothTensionPoints: false,
  simplifyMastersTogether: true,
  pathOperationsWholeGlyphWithoutSelection: false,
  compositionMarkCloudOn: false,
  relatedGlyphsLivePreviews: false,
  relatedGlyphsOnlyAddedGlyphSets: true,
  relatedGlyphsOnlyWithAnchors: false,
  compositionMarkCloudSets: {},
  showLabelsDistance: true,
  showLabelsTension: true,
  showLabelsAngle: false,
  showRibbonLabelsDistance: true,
  showRibbonLabelsTension: true,
  showRibbonLabelsAngle: false,
  tunniLabelsAlwaysVisible: false,
  // Off: the generated outline is hidden, and SpeedPunk can draw on the centerline. Widths in screen pixels.
  ribbonShowGeneratedGeometry: true,
  ribbonSpeedPunk: false,
  ribbonCenterlineWidth: 1.5,
  ribbonCenterlineWidthUngenerated: 3,
  // Percent; 0 hides the edge point lines.
  ribbonEdgePointsOpacity: 100,
  // Keys not declared here are never written to storage and are lost on reload.
  labelTuning: {},
  tunniGizmoTuning: {},
  snapDebugParameters: {},
  contrastTheme: false,
  plugins: [],
  outputGlyphsShowKerningForAdvance: true,
  arrowKeyNudgeValue: 1,
  arrowKeyNudgeValueShift: 10,
  arrowKeyNudgeValueShiftControl: 100,
});

export const applicationSettings = applicationSettingsController.model;

// Node tests import this module and Node has no localStorage.
if (typeof localStorage !== "undefined") {
  applicationSettingsController.synchronizeWithLocalStorage(
    "fontra-application-settings-"
  );
}
