// 战斗结算积分计算与配色
// 基础分 1000，按命中/击杀/伤害/存活正向计分，被命中/死亡/低速被鱼雷击沉/误伤反向扣分。

export interface ScoreInput {
  kills: number;
  shellHitsDealt: number;
  torpHitsDealt: number;
  shellHitsTaken: number;
  torpHitsTaken: number;
  damageDealt: number;
  portDamageDealt?: number;
  portKills?: number;
  damageTaken: number;
  survivalTime: number;
  alive: boolean;
  deathSpeedFactor: number | null;
  friendlyFireHits: number;
  friendlyFireDamage: number;
  won: boolean;
}

/** 5 档配色：从高到低 */
// 金
// 绿
// 浅蓝
// 浅红
// 红
export const SCORE_COLORS: { min: number; color: string; grade: string }[] = [
  { min: 1100, color: "#fbbf24", grade: "S" },
  { min: 850, color: "#86efac", grade: "A" },
  { min: 650, color: "#d9ecfa", grade: "B" },
  { min: 450, color: "#fca5a5", grade: "C" },
  { min: -Infinity, color: "#f87171", grade: "D" },
];

export function scoreColor(score: number): string {
  for (const tier of SCORE_COLORS) {
    if (score >= tier.min) return tier.color;
  }
  // 兜底最低档
  return SCORE_COLORS.at(-1)!.color;
}

export function scoreGrade(score: number): string {
  for (const tier of SCORE_COLORS) {
    if (score >= tier.min) return tier.grade;
  }
  // 兜底最低档
  return SCORE_COLORS.at(-1)!.grade;
}

export type ScoreBreakdownKey =
  | "base"
  | "shellHitsDealt"
  | "torpHitsDealt"
  | "kills"
  | "damageDealt"
  | "portDamageDealt"
  | "portKills"
  | "survivalTime"
  | "aliveBonus"
  | "winBonus"
  | "shellHitsTaken"
  | "torpHitsTaken"
  | "damageTaken"
  | "deathPenalty"
  | "lowSpeedDeath"
  | "friendlyFire";

export interface ScoreBreakdownItem {
  key: ScoreBreakdownKey;
  delta: number;
  count?: number;
}

export interface ScoreBreakdown {
  total: number;
  items: ScoreBreakdownItem[];
}

function lowSpeedPenalty(speedFactor: number | null): number {
  if (speedFactor === null) return 0;
  if (speedFactor >= 1.2) return 0;
  if (speedFactor >= 0.9) return -100;
  if (speedFactor >= 0.6) return -200;
  return -300;
}

/** 计算积分及各项明细，供结算总分与悬浮提示共用同一套权重 */
export function computeScoreBreakdown(input: ScoreInput): ScoreBreakdown {
  const items: ScoreBreakdownItem[] = [{ key: "base", delta: 1000 }];
  let raw = 1000;

  const add = (key: ScoreBreakdownKey, delta: number, count?: number) => {
    if (delta === 0) return;
    raw += delta;
    items.push({ key, delta: Math.round(delta), count });
  };

  add("shellHitsDealt", 20 * input.shellHitsDealt, input.shellHitsDealt);
  add("torpHitsDealt", 50 * input.torpHitsDealt, input.torpHitsDealt);
  add("kills", 300 * input.kills, input.kills);
  add("damageDealt", 2 * input.damageDealt, Math.round(input.damageDealt));
  if (input.portDamageDealt) add("portDamageDealt", 0.3 * input.portDamageDealt, Math.round(input.portDamageDealt));
  if (input.portKills) add("portKills", 400 * input.portKills, input.portKills);
  add("survivalTime", Math.min(input.survivalTime * 5, 300), Math.round(input.survivalTime));
  if (input.alive) add("aliveBonus", 200);
  if (input.won) add("winBonus", 200);

  add("shellHitsTaken", -50 * input.shellHitsTaken, input.shellHitsTaken);
  add("torpHitsTaken", -200 * input.torpHitsTaken, input.torpHitsTaken);
  add("damageTaken", -0.5 * input.damageTaken, Math.round(input.damageTaken));
  if (!input.alive) add("deathPenalty", -300);
  add("lowSpeedDeath", lowSpeedPenalty(input.deathSpeedFactor));
  add("friendlyFire", -(200 * input.friendlyFireHits + input.friendlyFireDamage), input.friendlyFireHits);

  return { total: Math.round(raw), items };
}

export function computeScore(input: ScoreInput): number {
  return computeScoreBreakdown(input).total;
}

export interface ScoreResult {
  score: number;
  color: string;
  grade: string;
  // "MVP" | "SVP" | ""
  label: string;
}

/** 找出指定下标集合里唯一最高分的下标；并列第一或集合为空时返回 null */
function uniqueTopIndex(scores: readonly number[], indices: readonly number[]): number | null {
  let best = -Infinity;
  let bestIndex: number | null = null;
  let tied = false;

  for (const index of indices) {
    const score = scores[index];
    if (score > best) {
      best = score;
      bestIndex = index;
      tied = false;
    } else if (score === best) {
      tied = true;
    }
  }

  return bestIndex === null || tied ? null : bestIndex;
}

/**
 * 按分数与阵营生成结算标签：
 * - MVP：获胜方最高分（同分队内并列时不标）；
 * - SVP：战败方最高分；
 * - 平局（双方全灭）时，MVP 取全场最高分，SVP 取另一阵营的最高分。
 * 队伍信息用于避免把 SVP 错发给胜利方的第二名。
 */
export function rankScores(scores: readonly number[], teams: readonly ("red" | "blue")[], winnerTeam: "red" | "blue" | null): ScoreResult[] {
  const results: ScoreResult[] = scores.map((score) => ({ score, color: scoreColor(score), grade: scoreGrade(score), label: "" }));
  const redIndices = teams.map((team, index) => (team === "red" ? index : -1)).filter((index) => index >= 0);
  const blueIndices = teams.map((team, index) => (team === "blue" ? index : -1)).filter((index) => index >= 0);

  let mvpIndex: number | null = null;
  let svpIndex: number | null = null;

  if (winnerTeam === null) {
    // 平局：没有明确的胜败方，按全场最高分 / 另一阵营最高分标注
    mvpIndex = uniqueTopIndex(
      scores,
      scores.map((_, index) => index),
    );
    if (mvpIndex === null) {
      svpIndex = null;
    } else {
      const otherIndices = teams[mvpIndex] === "red" ? blueIndices : redIndices;
      svpIndex = uniqueTopIndex(scores, otherIndices);
    }
  } else {
    const winnerIndices = winnerTeam === "red" ? redIndices : blueIndices;
    const loserIndices = winnerTeam === "red" ? blueIndices : redIndices;
    mvpIndex = uniqueTopIndex(scores, winnerIndices);
    svpIndex = uniqueTopIndex(scores, loserIndices);
  }

  if (mvpIndex !== null) results[mvpIndex].label = "MVP";
  if (svpIndex !== null) results[svpIndex].label = "SVP";
  return results;
}
