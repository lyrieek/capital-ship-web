// 行动模式入口：按舰种选择默认行为。
// 控制优先级：玩家手动指令 > 鱼雷规避 > ActionMode > 默认巡航。
import type { ShipClassId } from "../ship";
import type { ShipActionType } from "../ship-class";
import type { ActionMode } from "./ActionMode";
import { DestroyerAction } from "./DestroyerAction";
import { FrigateAction } from "./FrigateAction";
import { HeavyCruiserAction } from "./HeavyCruiserAction";
import { TorpedoBoatAction } from "./TorpedoBoatAction";

export { ActionMode } from "./ActionMode";
export type { ActionDisplayState, ActionIntent } from "./ActionMode";
export { DestroyerAction } from "./DestroyerAction";
export { FrigateAction } from "./FrigateAction";
export { HeavyCruiserAction } from "./HeavyCruiserAction";
export { SmallShipAction } from "./SmallShipAction";
export { TorpedoBoatAction } from "./TorpedoBoatAction";

/**
 * 按舰种创建默认行动模式：
 * - 鱼雷艇：环绕炮战 + 局部以少打多时「甩雷后撤」；
 * - 护航舰 / 轻巡：更远距离的保守炮战，保持友舰间距，对远处目标有概率观望；
 * - 驱逐舰：前出护航己方主力舰、优先猎杀敌方鱼雷艇、抓时机雷击突击并在放雷后脱离回防；
 * - 重巡洋舰：中远程抢 T 字横头与 75° 摆角全齐射，沉稳少掉头，残血时舰尾拖刀还击。
 */
export function createDefaultActionMode(actionType: ShipActionType | ShipClassId): ActionMode {
  if (actionType === "heavyCruiser") return new HeavyCruiserAction();
  if (actionType === "destroyer") return new DestroyerAction();
  if (actionType === "frigate") return new FrigateAction();
  return new TorpedoBoatAction();
}
