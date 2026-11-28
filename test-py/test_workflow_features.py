import io

from fontTools.feaLib.parser import Parser

from fontra.workflow.features import LayoutHandling, mergeFeatures, subsetFeatures

mergeFeatureTextA = """\
languagesystem DFLT dflt;

@group_A = [A A.alt];

# comment 1

feature calt {
    sub A by A.alt;
    sub @group_A by A.alt;
} calt;
"""

mergeFeatureTextB = """\
languagesystem latn dflt;

@group_B = [B B.alt C];

# comment 2

feature calt {
    sub B by B.alt;
    sub @group_B by C;
} calt;
"""

expectedMergeFeatureText = """\
languagesystem DFLT dflt;
languagesystem latn dflt;
@group_A = [A A.alt];
# comment 1
feature calt {
    sub A by A.alt;
    sub @group_A by A.alt;
} calt;

# comment 2
feature calt {
    sub B by B.alt;
    sub [B B.alt C] by [C C C];
} calt;
"""


def test_mergeFeatures():
    glyphMapA = makeGlyphMap(["A", "A.alt"])
    glyphMapB = makeGlyphMap(["B", "B.alt", "C"])

    mergedFeatureText, glyphMap = mergeFeatures(
        mergeFeatureTextA, glyphMapA, mergeFeatureTextB, glyphMapB
    )
    assert ["A", "A.alt", "B", "B.alt", "C"] == sorted(glyphMap)
    assert expectedMergeFeatureText == mergedFeatureText


mergeFeatureTextSameGlyphsA = """\
languagesystem DFLT dflt;
feature calt {
    sub A by A.alt;
} calt;
"""

mergeFeatureTextSameGlyphsB = """\
languagesystem latn dflt;
feature calt {
    sub A by B;
} calt;
"""

expectedMergeFeatureTextSameGlyphs = """\
languagesystem DFLT dflt;
languagesystem latn dflt;
feature calt {
    sub A by A.alt;
} calt;

feature calt {
    sub A by B;
} calt;
"""


def test_mergeFeatures_sameGlyphs():
    glyphMap = makeGlyphMap(["A", "A.alt", "B"])

    mergedFeatureText, glyphMap = mergeFeatures(
        mergeFeatureTextSameGlyphsA, glyphMap, mergeFeatureTextSameGlyphsB, glyphMap
    )
    assert ["A", "A.alt", "B"] == sorted(glyphMap)
    assert expectedMergeFeatureTextSameGlyphs == mergedFeatureText


expectedSubsettedFeatureText = """\
languagesystem DFLT dflt;
languagesystem latn dflt;
# comment 1
feature calt {
    sub A by A.alt;
    sub [A A.alt] by [A.alt A.alt];
} calt;

# comment 2\
"""


def test_subsetFeatures():
    glyphMap = makeGlyphMap(["A", "A.alt", "B", "B.alt", "C"])
    subsettedFeatureText, subsettedGlyphMap = subsetFeatures(
        expectedMergeFeatureText,
        glyphMap,
        keepGlyphNames=["A", "A.alt"],
        layoutHandling=LayoutHandling.SUBSET,
    )
    assert ["A", "A.alt"] == sorted(subsettedGlyphMap)
    assert expectedSubsettedFeatureText == subsettedFeatureText

    subsettedFeatureText, subsettedGlyphMap = subsetFeatures(
        expectedMergeFeatureText,
        glyphMap,
        keepGlyphNames=["A"],
        layoutHandling=LayoutHandling.CLOSURE,
    )
    assert ["A", "A.alt"] == sorted(subsettedGlyphMap)
    assert expectedSubsettedFeatureText == subsettedFeatureText


def test_subsetFeatures_glyphClassDef():
    featureText = """\
@MARKS = [M M.unused];
table GDEF {
    GlyphClassDef [A A.unused], [], @MARKS, [];
} GDEF;
"""
    subsettedFeatureText, subsettedGlyphMap = subsetFeatures(
        featureText,
        makeGlyphMap(["A", "A.unused", "M", "M.unused"]),
        keepGlyphNames=["A", "M"],
        layoutHandling=LayoutHandling.CLOSURE,
    )
    assert ["A", "M"] == sorted(subsettedGlyphMap)
    assert "unused" not in subsettedFeatureText
    Parser(io.StringIO(subsettedFeatureText), glyphNames={"A", "M"}).parse()


def test_subsetFeatures_markToBase():
    featureText = """\
markClass M <anchor 0 0> @TOP;
feature mark {
    pos base A <anchor 100 700> mark @TOP;
    pos base A.unused <anchor 100 700> mark @TOP;
} mark;
"""
    subsettedFeatureText, subsettedGlyphMap = subsetFeatures(
        featureText,
        makeGlyphMap(["A", "A.unused", "M"]),
        keepGlyphNames=["A", "M"],
        layoutHandling=LayoutHandling.CLOSURE,
    )
    assert ["A", "M"] == sorted(subsettedGlyphMap)
    assert "unused" not in subsettedFeatureText
    assert "pos base A\n" in subsettedFeatureText


def makeGlyphMap(glyphNames):
    return {glyphName: [] for glyphName in glyphNames}
