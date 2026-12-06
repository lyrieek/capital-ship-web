// 热带海岛风：暖白沙滩、红棕土壤、翠绿椰林与青绿浅滩
import { TerrainStyle, hexToRgb, type TerrainPalette, type TerrainStyleProfile } from "./style";

export class TropicalIslandStyle extends TerrainStyle {
  readonly id = "tropical";

  readonly palette: TerrainPalette = {
    wetSand: hexToRgb("#b5a074"),
    sand: hexToRgb("#e7d8ab"),
    soil: hexToRgb("#8d6b47"),
    grassLight: hexToRgb("#5b8a57"),
    grassDark: hexToRgb("#3d6844"),
    rock: hexToRgb("#737871"),
    rockPeak: hexToRgb("#94988f"),

    shoalFoam: hexToRgb("#c2ecee"),
    shoalMid: hexToRgb("#2ea3a4"),
    shoalEdge: hexToRgb("#146e82"),
    shoalEmissiveHex: "#164652",

    boulderWet: hexToRgb("#4f524c"),
    boulderMid: hexToRgb("#7c7e74"),
    boulderDry: hexToRgb("#a8a79b"),
    soilMound: hexToRgb("#8a6845"),

    foliageKind: "palm",
    treeTrunkBase: hexToRgb("#705639"),
    treeTrunkTop: hexToRgb("#997a54"),
    treeLeafInner: hexToRgb("#2f683a"),
    treeLeafOuter: hexToRgb("#4d9654"),
    bushInner: hexToRgb("#326639"),
    bushOuter: hexToRgb("#548f4f"),

    minimapLand: "#4f7d52",
    minimapShore: "#e7d8ab",
  };

  readonly profile: TerrainStyleProfile = {
    ridgeAmp: 0.4,
    terraceStrength: 0.14,
    rockSlopeBias: 0.0,
    soilBandWidth: 0.16,
    boulderDensity: 0.85,
    soilMoundDensity: 1.0,
    treeDensity: 1.0,
    bushDensity: 1.0,
  };
}

export const TROPICAL_STYLE = new TropicalIslandStyle();
