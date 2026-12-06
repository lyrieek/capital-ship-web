// 寒带玄武岩火山风：深黑火山砾滩、冷灰苔藓、玄武岩峭壁、冷杉与暗色碎浪
import { TerrainStyle, hexToRgb, type TerrainPalette, type TerrainStyleProfile } from "./style";

export class BorealVolcanicStyle extends TerrainStyle {
  readonly id = "boreal-volcanic";

  readonly palette: TerrainPalette = {
    wetSand: hexToRgb("#2d3439"),
    sand: hexToRgb("#4b5257"),
    soil: hexToRgb("#4a423b"),
    grassLight: hexToRgb("#4d6255"),
    grassDark: hexToRgb("#314239"),
    rock: hexToRgb("#2c3238"),
    rockPeak: hexToRgb("#576069"),

    shoalFoam: hexToRgb("#9fc5cf"),
    shoalMid: hexToRgb("#265d73"),
    shoalEdge: hexToRgb("#113447"),
    shoalEmissiveHex: "#0e2938",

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
