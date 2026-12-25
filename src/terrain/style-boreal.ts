// 寒带玄武岩火山风：深黑火山砾滩、冷灰苔藓、玄武岩峭壁、冷杉与暗色碎浪
import { TerrainStyle, hexToRgb, type TerrainPalette, type TerrainStyleProfile } from "./style";

export class BorealVolcanicStyle extends TerrainStyle {
  readonly id = "boreal-volcanic";

  readonly palette: TerrainPalette = {
    wetSand: hexToRgb("#3c464d"),
    sand: hexToRgb("#626c73"),
    soil: hexToRgb("#5a5148"),
    grassLight: hexToRgb("#607b6a"),
    grassDark: hexToRgb("#3d5448"),
    rock: hexToRgb("#39424a"),
    rockPeak: hexToRgb("#6f7b86"),

    shoalFoam: hexToRgb("#d0edf2"),
    shoalMid: hexToRgb("#2c7c92"),
    shoalEdge: hexToRgb("#124156"),
    shoalEmissiveHex: "#103242",

    boulderWet: hexToRgb("#1e2429"),
    boulderMid: hexToRgb("#373f47"),
    boulderDry: hexToRgb("#5e6770"),
    soilMound: hexToRgb("#4f463e"),

    foliageKind: "pine",
    treeTrunkBase: hexToRgb("#3e3127"),
    treeTrunkTop: hexToRgb("#574638"),
    treeLeafInner: hexToRgb("#213d32"),
    treeLeafOuter: hexToRgb("#34594a"),
    bushInner: hexToRgb("#273b31"),
    bushOuter: hexToRgb("#3e5446"),

    minimapLand: "#3b4944",
    minimapShore: "#687278",
  };

  readonly profile: TerrainStyleProfile = {
    ridgeAmp: 0.52,
    terraceStrength: 0.34,
    rockSlopeBias: 0.12,
    soilBandWidth: 0.2,
    boulderDensity: 1.45,
    soilMoundDensity: 0.9,
    treeDensity: 0.85,
    bushDensity: 0.75,
  };
}

export const BOREAL_VOLCANIC_STYLE = new BorealVolcanicStyle();
