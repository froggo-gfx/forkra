# Forkra

![Forkra Icon](forkra-icon.svg)

**Forkra** is a fork of the [Fontra](https://github.com/fontra/fontra) type design app with expanded feature set and reworked user interface.

---

## Using the app

[Forkra Pak](https://github.com/froggo-gfx/forkra-pak) is a Forkra server + client package, that supports both standalone and browser modes.

### Install from source code

- Python 3.11 or higher
- Node.js 24 or higher

### Setup

```bash
git clone https://github.com/froggo-gfx/forkra.git
cd forkra
python -m venv venv --prompt=forkra
venv\Scripts\activate
pip install --upgrade pip
pip install -r requirements.txt
pip install -e .
```

### Run

```bash
fontra --launch filesystem /path/to/a/folder
```

---

## New features

### Ribbon Pen

Centerline-based generated geometry similar to LTTR.INK and FontLab expanding stroke with variable width and terminal styles.
This feature is integrated into standard Fontra pipeline and is quasi-backwards-compatible (generated contours show up in non-supported editor as standard geometry).

#### Basic Concepts

| Control            | What it does                                                                                                                                                                                                           |
| ------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Centerline         | Master geometry on the basis of which contours are generated                                                                                                                                                           |
| Generated contours | Expand on the centerline with handles' angle fixed by the master geometry angle.<br>Generated on-curves can be shifted or interpolated along the tangent line.<br>Handle length can be adjusted with persistent delta. |
| Width control      | Available via panel input or in-canvas control                                                                                                                                                                         |
| Generation side    | By default, Ribbon Pen is set up with a single-sided mode but can be switched into true-centerline mode if necessary.<br>Already placed geometry also supports side switch with an option to keep all the shapes.      |
| Presets            | An editable set of master-wide widths and terminal styles                                                                                                                                                              |

**To shift generated on-curves and adjust handles hold Z. To adjust terminal-side handle angles hold Shift+Z**

#### Caps

| Cap     | What it does                                                                                                                   |
| ------- | ------------------------------------------------------------------------------------------------------------------------------ |
| Flat    | No extension of the centerline                                                                                                 |
| Rounded | Rounded corners of generated geometry                                                                                          |
| Sharp   | Can extend or retract into centerline or change the terminal angle                                                             |
| Ball    | A droplet-like terminal for lowercase serif-style letters                                                                      |
| Serif   | Serif generator with the fine control of the overall shape.<br>Tries to keep the point count constant regardless of the shape. |

### Geometry tools

_Most applicable for both standard and ribbon geometry_

| Tool                      | What it does                                                                                                                                                                                                                                    |
| ------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Curvature control         | Drag the control point at the apex of a curve to change the curvature.<br>Ctrl+Shift+Click to balance handles.<br>Alt+drag for free adjust.                                                                                                     |
| Harmonize                 | Set G2- or G3-continuity on a smooth point                                                                                                                                                                                                      |
| Curvature-aware transform | C-drag to compress or expand smooth points' handles in the direction of a drag while preserving tensions.<br>X-drag to compress or expand only adjacent curved segments.<br>Alt+C/X-drag to preserve segment aspect ratio (for tangent points). |
| Normal expansion          | S/D-drag Expand or Compress selected contour in the direction of its normal.<br>For Ribbon: S is compress, D is expand.                                                                                                                         |
| Anchored width adjust     | A-drag on Ribbon centerline to adjust stem width with generated geometry locked in place                                                                                                                                                        |
| Balance handles           | Equalize handle tension of a segment                                                                                                                                                                                                            |
| Slide                     | V-drag to slide a point along the contour with geometry intact                                                                                                                                                                                  |
| Handle length             | B-drag a handle to keep its angle locked                                                                                                                                                                                                        |
| Equalize handles          | Alt-drag on the smooth point's handle to equalize the opposite handle length                                                                                                                                                                    |

### Measure and inspect

| Tool                           | What it does                                                                                 |
| ------------------------------ | -------------------------------------------------------------------------------------------- |
| Real-time info                 | Hold Q on the hovered point to see its parameters (depends on the point type)                |
| Segment distance and length    | Hold Q over the segment to see X/Y-distance.<br>Hold Alt+Q to see direct distance and angle. |
| Distance from geometry         | Hold Q/Alt+Q over the object with geometry selected                                          |
| Markers, dimensions and rulers | Persistent measurements tool with the dedicated panel                                        |
| SpeedPunk                      | Draws a curvature comb over curved segments                                                  |
| Split-screen                   | Separate an editor window into two independent panes                                         |

### Grid and snapping

#### Coarse grid

Coarse grid for faster blockouts. Hold ctrl to snap to grid.

#### Snapping and smart guides

Snapping to metrics, guides, points and segments. T snaps to curve extensions only, and Y snaps to diagonals only

### Spacing and kerning

#### Letterspacer

Port of the [HT-Letterspacer](https://github.com/huertatipografica/HTLetterspacer) V1 with bulk apply option.
Feature is placed in Metrics panel and can be turned off.

#### Sidebearing metric variables

Persistent variables across all masters with an override option and expression support.
Type =n into the sidebearing input to set up a variable, =n! for the opposite side value.
Stale value refresh is manual.

#### Kerning view

A workspace for spacing and kerning with a port of [Halfkern](https://github.com/behdad/halfkern) as an attempt at autokerning.
For manual kerning the view has a kerning table and classes pane.

### Composition and mark preview

Auto-compose for individual glyphs and in bulk mode. Mark cloud for quick preview.

---

## Keyboard reference

All keys can be changed in Application settings › Shortcuts.

### Hold during a drag

| Key          | Where                                    | Action                                                   |
| ------------ | ---------------------------------------- | -------------------------------------------------------- |
| Z            | Ribbon edge point                        | Slide the edge point along its tangent, with its handles |
| Z + Alt      | Ribbon edge point                        | Interpolatethe edge point                                |
| Shift+Z      | Generated handle at a corner or terminal | Change the angle                                         |
| D            | Ribbon                                   | Normal expand                                            |
| S            | Ribbon                                   | Normal compress                                          |
| D or S       | Basic contour                            | Expand or compress along the normal                      |
| A            | Dobule-sided ribbon                      | Change distribution                                      |
| A            | Single-sided ribbon                      | Anchored width adjust                                    |
| X            | Any curve                                | Keep curve tension                                       |
| C            | Any curve                                | Stretch curves                                           |
| Alt + X or C | Any curve                                | Keep the curve proportions                               |
| V            | Any on-curve point                       | Slide along contour                                      |
| B            | Handle                                   | Change handle length with fixed angle                    |
| Alt          | Handle at a smooth point                 | Equalize the opposite handle length                      |
| Ctrl         | Any drag                                 | Snap to the coarse grid                                  |
| T            | Any drag                                 | Snap to curve extensions only                            |
| Y            | Any drag                                 | Snap to diagonals only                                   |

### Curvature controls

| Key                | Action               |
| ------------------ | -------------------- |
| Drag               | Change the curvature |
| Alt + drag         | Free adjust          |
| Alt+Shift + drag   | Harmonic move        |
| Ctrl+Shift + click | Balance handles      |

### Hold to measure

| Key   | Action                                             |
| ----- | -------------------------------------------------- |
| Q     | Measure under the cursor                           |
| Alt+Q | Measure point to point (direct distance and angle) |

### Commands

| Key              | Action                |
| ---------------- | --------------------- |
| Ctrl+Shift+B     | Harmonize curves (G2) |
| Ctrl+Shift+Alt+B | Harmonize curves (G3) |
| F                | Decrease grid spacing |
| G                | Increase grid spacing |
| Ctrl+Alt+Shift+L | Split-screen          |

---

## Your font files

Forkra stores its own data in custom data, so other tools ignore it.

| Data                  | Target                                                 | In a compiled font |
| --------------------- | ------------------------------------------------------ | ------------------ |
| Ribbon                | `.ribbon (FONTRA_INTERNAL_SECTIONS.RIBBON)`, per layer | No                 |
| Markers               | `customData`, per layer                                | No                 |
| Letterspacer settings | `fontra.internal`                                      | No                 |
| Metrics variables     | `fontra.internal`, per glyph and layer                 | No                 |
| Kerning junk marks    | `fontra.autokernJunkPairs`                             | No                 |
| Kerning class colors  | `fontra.autokernClassColors`                           | No                 |
| Generated contours    | The normal glyph outline                               | Yes                |

---

Full notices: [THIRD-PARTY-NOTICES.md](src/fontra/licenses/THIRD-PARTY-NOTICES.md) · [Authors](AUTHORS.txt) · [Contributors](CONTRIBUTORS.txt)
