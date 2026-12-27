# 舰船移动行为说明

本文说明 `src/ship/` 及相关模块下舰船“怎么走”：决策优先级、行动模式、规避状态机、统一运动层 `locomotion.ts` 的转向 / 加减速 / 地形 / 边界 / 卡位处理，以及帧末碰撞收敛。武器弹道与伤害不在本文范围内。

## 1. 总览

移动分成三层：

- **决策层**：只输出意图 `{ heading, speedFactor }`，不直接改坐标。
  - 玩家手动航行指令（`src/game/movement.ts`）。
  - 鱼雷规避 `EvasionBehavior`（`src/ship/evasion.ts`）。
  - 行动模式 `ActionMode`（`src/ship/action/`：环绕炮战、甩雷后撤、友舰编队 / 观望、对岸突击、无目标巡航）。
- **执行层**：`steerToHeading()` / `steerShip()`（`src/ship/locomotion.ts`）统一负责舵角惯性、方向性转向疲劳、平滑加减速、地形预避让、限制区边界、舰船互避、卡位脱困，并通过 `applyMotionStep()` 写回 `x / y / angle / vx / vy / dir`。
- **碰撞收敛层**：`resolveCollisions()`（`src/game/collision.ts`）在每帧所有舰船 `update()` 结束后执行 6 轮迭代收敛（舰船胶囊互推 → 地形推出 → 有效边界 clamp），防止船体穿插或压上陆地。

控制优先级（从高到低）：

```
玩家手动航行指令 > 鱼雷规避 > ActionMode（无目标时退化为默认巡航）
```

> `ShipImpl.update()` 每帧顺序：
>
> 1. 阵亡分支：推进下沉计时、`stopMotion()`、更新下沉特效后返回；
> 2. 存活分支：反馈衰减 / 受损冒烟 / 船坞支援（`updateDockSupport`）→ 鱼雷齐射队列（`updateTorpedoVolley`）；
> 3. 按上述优先级决定本帧移动（手动指令会恢复 `gunMode = "all"`；AI 行动模式会同步 `baseY = y`）；
> 4. 更新武器（`updateWeapons`：校射状态、各炮塔与鱼雷独立冷却、开火）。
>
> 武器逻辑不直接改写本帧位移，但**鱼雷发射会回调 `actionMode.onTorpedoLaunched()`**（鱼雷艇借此在后续帧转入“甩雷后撤”）。主炮各炮塔通过独立冷却（初始按 `GUN_SALVO_INTERVAL = 0.07s` 错峰）分别开火。

## 2. 有效边界与手动航行（最高优先级）

### 2.1 有效活动边界 `shipBounds()`

运动层、手动航行与碰撞求解统一通过 `src/ship/bounds.ts` 的 `shipBounds(ship)` 读取可航行范围：

- 有效边界 = **限制区边界 ∩ 世界边界**（世界边界为 `x ∈ [0, W]`，`y ∈ [P.yMin, P.yMax]`）。
- `ship.bounds` 为 `null` 或与世界无交集时退化为世界边界；限制区随战局扩张时实时生效，无需逐船回写。

### 2.2 手动航行 `src/game/movement.ts`

**下达指令 `issueSailOrder()`**

- 目标点先夹到 `shipBounds(ship)`（X / Y 两轴均受限制区与世界边界交集约束），并更新 `ship.baseY = targetY`。
- 立刻清空 AI 状态，让玩家指令马上获得完整响应：
  - 脱离规避状态（`state = "normal"`，`evasionT = 0`）。
  - 清目标 `target = null`、转向疲劳 `turnFatigue = 0`、卡位计时 `stuckT = 0`。
  - 重置行动模式内部状态（`actionMode.reset()`）。
  - 清空运动层内部状态（`resetDriveMemory()`，包括舵量、贴边平行与减速标记）。

**每帧推进 `updateSailOrder()`**

- 距目标 ≤ `ARRIVE_RADIUS`（6px）：调用 `stopMotion()`（`vx = vy = speedFactor = 0`）、更新 `baseY = y` 并清除指令，下一帧恢复行动模式。
- 否则恢复 `gunMode = "all"`，并用 `steerToHeading()` 朝目标点航行：
  - `bounce: false`：不做 AI 的边界预判 / 反弹 / 贴边平行，也不触发 AI 卡位脱困，只在最终 clamp 到边界。
  - `alignSpeed: true`：航向偏差大时按 `max(0, cos(偏差))` 降速，先转体再前进，保留旧手感。
  - `useTurnFatigue: false`：不套用 AI 转向疲劳，并启用手动操舵加速倍率（`RUDDER_MANUAL_MULT = 2.5`），保持干脆响应。
  - 地形预避让与舰船互避仍然生效。

## 3. 鱼雷规避状态机

状态存放在 `ship.state`：`"normal" | "dodge"`。规避逻辑实现在 `src/ship/evasion.ts`，可通过 `EvasionBehavior` 替换实现。

**触发**

- 只在 `normal` 状态下检测。
- `collectThreats()` / `findThreat()` 只把**鱼雷**当威胁：按舰长自适应预警时间窗 `threatWindowForShip(ship)`（鱼雷艇 `len=100` 约 `3.0s`，重巡 `len=316` 约 `5.4s`，夹在 `2.8~5.5s`）、相对速度平方 `≥ 100`、在最近接近时刻鱼雷到**舰体胶囊**的净空 `shipCapsuleClearance(...) ≤ dangerRadius`。取最早命中的一发触发。
- 有威胁时调用 `startEvasion()`：委托 `EvasionBehavior.decide()` 给出方案（含期望航向 `heading`、速度系数、持续时间），然后切到 `dodge`。

**默认规避行为 `DefaultEvasionBehavior`**

- 收集全部预警时间窗内会命中本舰的鱼雷，以及附近全部可能构成碰撞风险的存活鱼雷，并沿射线预判鱼雷撞地形或**下沉残骸（`sinking`）**时刻截断 `effectiveLife`（必然先撞礁或撞残骸引爆的鱼雷不触发误躲）。
- 基于本舰**当前航向**、主威胁鱼雷航向与附近礁石布局构造**分层候选机动**：
  - 第一优先：纯加减速不转向（急刹 `0.1x` / 减速 `0.55x` / 保持 `1.0x` / 全速 `1.6x`）；
  - 第二优先：小角度微调（`±18°` 配合减速或加速）；
  - 地形掩体：附近 `360px` 内存在礁石/岛屿、来得及在命中前 `0.35s+` 绕入背雷阴影区且不钻死胡同时，生成礁石拐角掩体候选；
  - 雷扇空隙穿插：多发同扇区来袭时，找出相邻两雷间最宽夹角中线生成精准穿隙候选；
  - 大船两阶段机动：舰长 `≥ 180px` 时增加「前 `0.75s` 压低至 `0.45x` 缩小转弯半径、随后切 `1.55x` 全速穿出」复合候选；
  - 大舵机动：左/右舷转向（`±45° / ±75° / ±115°`）与迎雷/顺雷梳雷。
- 对每个候选按 `0.15s` 步长做前向物理推演（考虑本舰航速、紧急加速倍率 `1.6x` 与转弯速率），同时评估全程对全部附近鱼雷（含撞礁/撞残骸截断）的最小胶囊净空、地形/边界碰撞与友舰安全间距。
- 优先选能安全脱离（净空 `≥ 24px`）且不撞地形/边界、代价最低的方案（能纯加减速躲掉的绝不转向，能微调躲掉的绝不大甩头），同级安全方案结合战术有利侧加分（优先保持主炮侧舷射界、远离其他敌舰贴脸、兼顾友舰编队）。
- 输出方案：`heading`（绝对期望航向）、`speedFactor`（`0.1 ~ 1.6`，可附两阶段 `phase1Duration / phase2SpeedFactor`）、`duration`（`0.8 ~ 2.6s`）、`allowFire`（转向角 `≤ 22°` 时为 `true`）。
- **预测性反雷扭动**（`SmallShipAction` / `HeavyCruiserAction`）：`1250px` 内存在带雷且即将装填完毕（`torpCD ≤ 4s`）的敌舰时，以 `7s` 缓慢周期叠加微幅偏航（大船 `±11°`、中小舰 `±14°`）与小幅变速（`±0.12x`），主动打破敌方鱼雷的线性提前量预测。

**`dodge` 阶段（走统一运动层 `steerToHeading`）**

- `computeEvasionHeading()` 直接返回规划好的 `ship.evasionHeading`（若外部自定义规避未提供 `heading`，则回退到旧的 `baseY + evasionSide * evasionAmplitude` 逻辑）。
- 调用 `steerToHeading(..., { bounce: true, useTurnFatigue: true, emergency: true })`：
  - `emergency: true` 标记为硬紧急机动，跳过 AI 疲劳压制、启用紧急操舵倍率（`RUDDER_EMERGENCY_MULT = 1.8`），并允许急刹至最低 `0.25x` 航速（`1.6x` 动力响应）；
  - `useTurnFatigue: true` 保证急转规避期间照常更新舵量与有符号转向疲劳，脱离规避后保持连贯的转向惯性。
- **分级停火**：纯加减速或小角度微调躲雷（`evasionAllowFire = true`）期间**保持正常开火与冷却**；大幅度急转躲雷期间暂停开火且冷却速率按 `P.firePenalty = 0.5` 减半。持续时间到期后重新检测威胁：若仍有威胁则立刻重新规划新方案，无威胁才回到 `normal`。

## 4. 行动模式（ActionMode）

### 4.1 抽象与舰种分发

- `ActionMode.update()` 只返回 `{ heading, speedFactor }`，不拥有坐标写权限；自己维护 `target`（供开火逻辑复用）。
- 玩家下达手动航行指令时调用 `reset()`，清空目标与阶段状态。
- `createDefaultActionMode()`（`src/ship/action/index.ts`）按 `ShipClassSpec.actionType` 分发：
  - `"torpedoBoat"` → `TorpedoBoatAction`（鱼雷艇 `PT`）。
  - `"frigate"` → `FrigateAction`（护航舰 `DE`、轻巡洋舰 `CL`）。
  - `"destroyer"` → `DestroyerAction`（驱逐舰 `DD`）。
  - `"heavyCruiser"` → `HeavyCruiserAction`（重巡洋舰 `CA`）。
- 均继承自基础环绕炮战类 `SmallShipAction`。

### 4.2 基础环绕炮战 `SmallShipAction`

**索敌与对岸突击**

- 综合打分索敌（`src/ship/targeting.ts`）：按距离与有效主炮射程、残血收割权重、敌舰逼近速度与近距鱼雷威胁度、己方集火分散（防全队扎堆追同一艘船，残血目标惩罚减半）以及当前目标惯性加成（`1.22x + 12` 分）综合选出最优敌舰；场上无存活敌舰时自动转而索敌最近的存活敌方港口。
- **防抖动重评估**：当前目标死亡或为空时立刻重新索敌；当前敌舰目标存活时至少保持 `MIN_TARGET_LOCK_TIME = 3.0s`，之后每隔 `RETARGET_INTERVAL = 1.0s` 重新评分一次，只有新目标战胜当前目标惯性加成才平滑切换。
- **对岸突击（`shore`）**：每 `1.5s` 检查一次。处于 `search` / `approach` 且当前目标不是港口时，若己方存活舰数 `> 敌方 × 1.5` 且 `2 × 主炮射程` 内存在敌港，有 `80%` 概率改以最近敌港为目标并进入 `approach`（HUD 显示 `shore`）。突击途中若己方不再占优（`己方 ≤ 敌方`）且距港仍大于交战距离，则回切迎战最近敌舰。

**阶段**

| 阶段       | 进入条件                         | 航向                            | 速度倍率                    |
| ---------- | -------------------------------- | ------------------------------- | --------------------------- |
| `search`   | 没有目标                         | 东 / 西（由 `dir` 决定）        | 1.0                         |
| `approach` | 距离 > 主炮射程 × 0.9            | 目标方位 ± 0.35 rad（斜向接近） | 距离 > 2R 时 1.6，否则 1.35 |
| `engage`   | 距离 ≤ 主炮射程 × 0.9            | 切线 ± 径向修正                 | 0.7 ~ 1.15                  |
| `loop`     | 距离 < 0.55R 或目标在船尾 > 115° | 同 `engage` 的切线航向          | 1.6                         |

- 默认环绕半径 `R = max(280, 舰长 × 4)`（鱼雷艇长 100 → `400px`；子类可覆写）。
- 切线航向：`目标方位 + side × (90° − 径向误差 × 55°)`，`径向误差 = clamp((距离 − R) / R, -1, 1)`：
  - 太远 → 航向向目标内侧偏，边绕边接近；
  - 太近 → 航向向目标外侧偏，拉开距离。
- `engage` 速度：偏远时 `min(1.15, 0.8 + 误差/R × 0.35)`；偏近时 `max(0.7, 0.8 + 误差/R × 0.1)`。
- `loop` 至少持续 `0.8s`，且距离恢复到 `0.7R` 以上才回到 `engage`。
- 进入 `engage` 时选环绕方向：比较左右两侧的转向代价，并对“航向会越界”加 `180°` 代价、对“前方被地形挡住”加 `126°` 代价，选代价小的一侧。
- 目标更换时重置为 `search` 并触发 `onTargetChanged()` 钩子。

> 行动模式**不再自己处理限制区边界**。靠近边界时的折返 / 贴边平行 / 减速全部由下面的运动层统一处理。

### 4.3 鱼雷艇 `TorpedoBoatAction`

平时沿用 `SmallShipAction`，增加**局部以少打多时的“甩雷后撤”**（状态 `normal → retreat → wait`）：

- **触发**：鱼雷发射成功回调 `onTorpedoLaunched()` 时，统计 `SCAN_RADIUS = 1000px` 内的存活敌我；若敌舰 `≥ 2` 且多于友舰（含自己），切入 `retreat`。
- **`retreat`（后撤）**：
  - 朝远离最近敌舰的方向全速后撤（`1.6x`），优先尝试带 `±35°` 侧偏避开边界；
  - 期间设 `gunMode = "aftOnly"`（仅舰尾炮还击）；
  - 距离拉开到 `RETREAT_SAFE_DISTANCE = 主炮射程 + 100px` 或持续满 `MAX_RETREAT_TIME = 8s` 时退出后撤并恢复 `gunMode = "all"`：鱼雷已就绪则直接回 `normal`，否则进入 `wait`。
- **`wait`（等待装填）**：
  - 鱼雷装填完成（`torpCD ≤ 0`）立即回 `normal` 重新接敌；
  - 敌舰压近到 `RETREAT_SAFE_DISTANCE − 100px` 内则重新切回 `retreat`；
  - 否则贴安全距离外缘游弋（距离 `< 安全距离 + 50px` 时以 `1.2x` 背离，之外以半径 `安全距离 + 100px`、`0.85x` 环绕）。

### 4.4 护航舰 / 轻巡洋舰 `FrigateAction`

继承 `SmallShipAction`，主打更远距离的保守炮战与友舰协同：

- **更远环绕半径**：覆写 `orbitRadius()` 为 `max(850, round(本舰最大炮塔射程 × 0.8))`，站在射程边缘输出。
- **远距观望（`hold`）**：
  - 切换新目标时，若目标距离 `> 900px` 且 `550px` 内有存活友舰，有 `70%` 概率进入 `5s` 观望；
  - 观望期间围绕最近友舰游弋（理想半径 `400px`、速度 `0.9x`，偏离 `250 ~ 550px` 时以 `1.2x` 拉近或拉远），不主动追击远敌；
  - 目标死亡、目标逼近 `≤ 800px`、友舰全部走散 `> 700px`、或任意友舰 `600px` 内出现敌舰时提前解除观望。
- **友舰间距保持**：正常交战时将间距修正混入意图航向（最大权重 `0.7`）：
  - 与任意友舰 `< 250px`：按所有过近友舰的斥力合力向外推开（避免两船交替成最近邻时抽头）；
  - 与最近友舰 `> 550px`：向友舰靠拢，并对当前追随友舰保留 `40px` 切换迟滞。

### 4.5 驱逐舰 `DestroyerAction`

继承 `SmallShipAction`，主打**前出护航 + 猎杀敌方鱼雷艇 + 雷击突击与放雷回防**：

- **前出护航（HUD `hold`）**：场上存在存活己方大型主力舰（舰长 `≥ 240px`，如巡洋舰）且最近敌舰在 `950px` 之外时，占领大船朝向敌方前侧方约 `320px`（偏角 `±28°`）的警戒阵位。
- **优先猎杀鱼雷艇**：敌方鱼雷艇（舰长 `≤ 130px` 且装备鱼雷）逼近己方主力舰 `850px` 内或本舰 `720px` 内时，优先切为目标拦截。
- **雷击突击（HUD `approach`）**：鱼雷就绪（`torpCD ≤ 0`）、血量 `≥ 35%` 且目标在 `420 ~ 1250px` 内时，高速（`1.45x`）斜切冲向目标侧翼放雷。
- **放雷脱离（HUD `retreat`）**：`onTorpedoLaunched()` 触发时，若距敌 `< 700px` 或血量 `< 50%`，全速（`1.5x`）朝后方己方主力舰（或背离最近敌舰）脱离，直至拉开到 `840px` 外或满 `4.5s`。
- **常规环绕半径**：`max(620, round(最大主炮射程 × 0.65))`。

### 4.6 重巡洋舰 `HeavyCruiserAction`

继承 `SmallShipAction`，主打**远距抢 T 字横头 + 75° 摆角全齐射 + 残血舰尾拖刀**：

- **远距压制**：环绕半径 `max(950, round(最大主炮射程 × 0.85))`，充分利用 203mm 主炮射程与火控校射收束。
- **抢 T 字横头与摆角齐射**：交战时优先选择趋向敌舰航向正前方提前点的一侧（每 `4s` 最多重评估一次，避免翻边抖动），保持约 `75°` 舷侧斜角，确保前 A/B 与后 X 三座炮塔同时进入 `126°` 射界实现 9 管全齐射，同时避免 `90°` 纯正横受弹。
- **沉稳少掉头**：放宽 `loop` 触发条件（距离 `< 0.45R` 或目标在船尾 `> 132°`），交战航速更平稳（`0.72 ~ 1.05x`），减少打断校射。
- **残血舰尾拖刀（HUD `retreat`）**：血量 `≤ 35%` 且敌舰压近到 `0.85 × 射程` 内时，设 `gunMode = "aftOnly"` 并背离敌舰带 `±28°` 斜角以 `1.35x` 脱离拉远，直到拉开到 `1.05 × 射程` 外或血量恢复至 `≥ 45%`。

## 5. 统一运动层 `steerToHeading()` / `steerShip()`

两个入口共享内部积分器 `integrateSteering()`：

- `steerShip(ship, rudderDegrees, speedFactor, dt, options)`：接受持续舵角 `[-90°, 90°]`，按 `|rudder| / 90` 限制舵效上限。
- `steerToHeading(ship, heading, speedFactor, dt, options)`：AI 与手动路点使用的适配器，把单帧期望偏角夹到 `[-90°, +90°]`（更大掉头由后续帧连续完成），并按 `min(1, |boundedError| / (P.turnRate × dt))` 计算舵效，保持“大误差满舵、小误差精准收敛”。

```ts
steerToHeading(ship, heading, speedFactor, dt, {
  bounce, // AI：边界预判、反弹、贴边平行与卡位脱困；手动指令为 false
  alignSpeed, // 手动指令：航向偏差大时减速
  avoidTerrain, // 默认 true
  useTurnFatigue, // AI 用有符号转向疲劳；手动指令为 false
  emergency, // 硬紧急机动（如鱼雷规避）：跳过疲劳压制并启用紧急操舵倍率
});
```

每帧处理顺序：

1. 卡位检测（用上一时间窗的净位移判断；仅 `bounce: true` 时进入脱困分支）。
2. 地形预避让。
3. 限制区边界处理（仅 AI，`bounce: true` 且未脱困）。
4. 卡位脱困方向覆盖（仅 AI 脱困），否则执行舰船互避（AI 与手动均生效）。
5. 目标速度与平滑加减速。
6. 按**舵角惯性 + 有符号转向疲劳**计算本帧舵量与转角，记录摇摆诊断，并累计 / 恢复疲劳。
7. 位移、边界 clamp / 反弹（撞线反弹时清零当前舵量）、由实际位移反推 `vx / vy` 与 `dir`，提交 `applyMotionStep()`。

### 5.1 速度

- 目标速度倍率 = `clamp(意图, speedMin, speedMax)`，默认 `0.7 ~ 1.6`。
- 脱困时压到 `0.7`（再夹进 `speedMin ~ speedMax`）；“边界大转向”或贴近他舰紧急避碰时压到 `speedMin`。
- 用 `approachValue(current, target, accelRate × dt)` 平滑逼近，默认 `accelRate = 1.2`，不会瞬间变速。
- 实际速度 = `P.moveSpeed × cruiseFactor × speedFactor`：
  - `P.moveSpeed = 120`；`cruiseFactor` 按舰种在 `ShipClassSpec` 中配置：鱼雷艇 `0.50`（倍率 1 = `60 px/s`）、驱逐舰 `0.44`、轻巡 `0.39`、重巡 `0.37`、护航舰 `0.36`。
- 行动模式不算 `alignSpeed`：船始终沿**当前船头**方向前进，转向过程中不会“横着飘”。
- 手动指令算 `alignSpeed`：航向偏差越大越慢。

### 5.2 地形预避让

- 碰撞半径 = `半船宽 + 12px`，默认前视距离 `TERRAIN_AVOID_LOOK_AHEAD = 170px`（`src/terrain/field.ts`）。
- `avoidAngle()` 从期望航向开始覆盖全周试探 `0° / ±25° / ±50° / ±75° / ±100° / ±125° / ±150° / 180°`，且优先试探更贴近当前船头 `ship.angle` 的一侧，减少对称抽头；通畅判定沿射线在 `25% / 50% / 75% / 100%` 四处采样。
- 两级兜底：全距全部受阻时缩短至 `50%` 前视距离重试；仍受阻时选探测点离最近岸线 `distanceToLand` 最远的方向脱出。
- 只有地形导致航向改变超过 `TERRAIN_FORCE_THRESHOLD`（2°）时才升为**硬紧急**，避免极小数值抖动绕过疲劳。

### 5.3 限制区 / 地图边界

只对 AI（`bounce: true`）做提前处理；手动指令只做最终 clamp。

**前视检查**：沿期望航向前视 `240px`，越出 `shipBounds(ship)` 才处理。边界分两种：

- 左右边界（`minX / maxX`）：竖线，平行航向是 `±90°`。
- 上下边界（`minY / maxY`）：横线，平行航向是 `0° / 180°`。

**处理顺序**

1. **先试浅转贴边**：找出“转向严格小于 `30°`”就能顺着边界走的平行航向。
   - 候选只来自当前越界方向对应的两条平行航向。
   - 候选本身若马上又会撞到相邻边界（角落），直接排除。
   - 多个候选取转向最小的一条。
2. **能浅转**：转入平行并保持至少 `2.5s`，速度不降。
   - 保持期内若平行航向会撞到相邻边界，立刻结束保持并重新判断。
   - 记录跟随的是哪条边界，每帧计算船心到该边界的垂直距离 `d`：
     - `d ≤ 120px`（`BOUNDARY_PARALLEL_NEAR`，“真的贴边了”）：保持纯平行、视为**硬紧急**，并**持续额外恢复转向疲劳 `0.35/s`**（叠加直线恢复 `0.35/s`）。
     - `d > 120px`：说明离边界还远、只是前视提前触发。此时不做死板平行，按“索敌权重”把航向逐渐拉回行动模式的原始意图，且**不视为硬紧急**（仍受正常舵机惯性与转向疲劳约束）。
       权重 = `clamp((d − 120) / (240 − 120), 0, 1)`：
       - `d = 120px` → 权重 `0`（纯平行）；
       - `d ≥ 240px` → 权重 `1`（完全回到索敌意图）。
   - `120px` 同时控制“是否算贴边（硬紧急 + 疲劳恢复）”和“索敌权重起点”，调整时请一起评估。
3. **30° 内没有平行解**：说明需要大角度转向，视为**硬紧急**。
   - 先把航向按边界镜像折回场内。
   - **锁存减速**：目标速度压到 `speedMin`，一直减到最低速才解除（避免掉一点头又恢复巡航）。
   - 减速期间除原有的减速恢复外，再无条件额外恢复转向疲劳 `0.45/s`。
4. **兜底**：无论提前处理如何，最终都会按 `shipBounds(ship)` clamp `x / y`；AI 的 `bounce` 模式在撞线时还会镜像反弹航向（左右 `π − θ`、上下 `−θ`）并清零当前物理舵量。

### 5.4 舵角惯性与方向性转向疲劳

转向由**物理舵角惯性**与**有符号转向疲劳**共同控制，消除“1 帧满左切满右”的抽头感，并自然产生反舵延迟：

**1. 物理舵角惯性（`DriveMemory.rudder ∈ [-1, 1]`）**

- `-1` 为满左舵，`0` 为正舵，`+1` 为满右舵；每帧实际转角 = `rudder × P.turnRate × dt`。
- 基准转舵速率 `RUDDER_SHIFT_RATE = 1.1/s`，按舰长缩放：`clamp(sqrt(100 / len), 0.55, 1.2)`：
  - 鱼雷艇（`len = 100`）：`1.10/s`，满左舵切满右舵约 **1.82s**；
  - 护航舰（`len = 156`）：`0.88/s`，满左舵切满右舵约 **2.27s**；
  - 驱逐舰（`len = 194`）：`0.79/s`，满左舵切满右舵约 **2.53s**；
  - 轻巡洋舰（`len = 272`）：`0.67/s`，满左舵切满右舵约 **3.00s**；
  - 重巡洋舰（`len = 316`）：`0.62/s`，满左舵切满右舵约 **3.23s**。
- 操舵倍率：普通 AI 为 `1.0x`，硬紧急避让为 `1.8x`（`RUDDER_EMERGENCY_MULT`），玩家手动航行指令为 `2.5x`（`RUDDER_MANUAL_MULT`）。
- **制动提前量防过冲**：目标舵量按 `leadError = error − sign(rudder) × stopAngle` 计算（其中 `stopAngle = rudder² × P.turnRate / (2 × shiftRate)`），在距离目标航向还剩 `RUDDER_PROPORTIONAL_ANGLE`（`25°`）以内时按比例收舵；舵接近回正（`|rudder| ≤ 0.2`）且单步可覆盖残余误差时直接对齐，避免目标航向附近微抖。

**2. 有符号转向疲劳（`ship.turnFatigue ∈ [-1, 1]`）**

- 负值表示近期左转累计，正值表示近期右转累计；单向实际转过 `180°` 累计到 `±1`，反向转向会先抵消旧方向疲劳再向新方向累计。
- **方向敏感的死区 + 连续舵效折损**（满疲劳 `|F| = 1` 时）：
  - **同向续转**：忽略 `< 20°`（`TURN_DEAD_ZONE_SAME`）的小偏差，且最大舵量最多折损 `35%`（保留 `65%` 舵效）；
  - **反向切舵**：忽略 `< 50°`（`TURN_DEAD_ZONE_REVERSE`）的反向意图，且最大舵量最多折损 `65%`（保留 `35%` 舵效），叠加舵角回正过程形成明显的左 / 右反舵延迟。
- **硬紧急 vs 软引导分级**：
  - **硬紧急**（地形避让 `> 2°`、真正贴边 `d ≤ 120px`、边界大转向掉头、卡位脱困、贴脸他舰避碰、鱼雷规避 `dodge`）：跳过疲劳死区与折损，并启用 `1.8x` 紧急操舵倍率，但仍遵守舵角连续过渡且正常累计疲劳。
  - **软引导**（远距离边界平行混合、早期船间提前绕行）：不穿透疲劳，保留自然沉稳的操舵手感。
- **恢复速度（向 0 衰减，帧率无关）**：
  - 直线航行（角速度 `< 4°/s`）：`0.35/s`；
  - 正在减速：额外 `0.55/s × straightness`（按直线程度加权，避免满舵急转减速时把疲劳清零）；
  - 边界大转向减速：再无条件额外 `0.45/s`；
  - 真正贴边平行（距离 `≤ 120px`）：额外 `0.35/s`。
- 玩家手动指令会把疲劳与内部舵量清零。

### 5.5 舰船互避

- 前方走廊存在其他存活或正在下沉的舰船时，按 `[25°, 50°, 75°, 100°, 130°]` 试探绕行，锁定绕行侧向 `SHIP_AVOID_HOLD`（`0.6s`）并附加 `14px` 横向迟滞余量，避免走廊边界高频抽头。
- 所有试探偏角都被船 / 地形 / 边界挡住时，按感知半径 `ship.len + 45px` 内邻船的加权斥力合成避让方向，并强制减速（`slowDown = true`）。
- 早期提前绕行属于**软引导**（不绕过疲劳）；仅当贴近前方阻挡舰船或周围极度拥挤需要减速避碰（`slowDown = true`）时才升为**硬紧急**。

### 5.6 卡位检测、脱困与摇摆诊断

- 每 `1.5s` 比较一次净位移；只关心“想走”（`speedFactor > 0.2`）的船。
- 净位移小于 `max(24px, 期望位移 × 0.2)` 时累计卡位时间，否则以 2 倍速度衰减。
- 卡位时间 `≥ 1.5s` 且处于 AI 模式（`bounce: true`）视为卡住：
  - 向 `16` 个方向试探，评分优先保持当前航向（`-0.4 × |Δθ|`）、地形通畅 `+3`、不撞他舰 `+1.5`、越界 `-4`；
  - 选最优方向脱困，速度压到 `0.7`（再夹进 `speedMin ~ speedMax`），全程作为**硬紧急**转向；
  - 脱困期间跳过边界贴边逻辑，但仍受最终边界 clamp。
- 卡住会 `console.error` 输出位置与有符号疲劳，节流 `2s` 一次，便于定位地形 / 边界问题。
- **左右摇摆诊断**：在 `0.8s` 窗口内有效转向符号翻转 `≥ 4` 次时，`console.warn("[ship-osc] ...")` 输出各阶段航向（节流 `1.5s`）。

### 5.7 位移同步与帧末碰撞收敛

- 按当前船头方向前进，写入位置前统一按 `shipBounds(ship)` clamp。
- `vx / vy` 由**实际位移 / dt** 反推，保证预判瞄准、鱼雷威胁计算读到的是真实速度。
- `|vx| > 1` 时更新 `dir`（用于 `search` 航向与规避计算）。
- 当帧全部舰船 `update(dt)` 完成后，`Game.ts` 调用 `resolveCollisions()`（`src/game/collision.ts`）做 6 轮迭代收敛：舰船胶囊互推（保留 `2px` 净空，下沉舰体静止仅推开存活舰）→ 地形 SDF / 岸线推出 → 有效边界 clamp。

## 6. 参数速查

| 参数                            | 当前值                                                    | 位置                                      | 作用                                                     |
| ------------------------------- | --------------------------------------------------------- | ----------------------------------------- | -------------------------------------------------------- |
| `P.moveSpeed`                   | `120 px/s`                                                | `game/utils.ts`                           | 基础航速                                                 |
| `cruiseFactor`                  | PT `0.50` / DD `0.44` / CL `0.39` / CA `0.37` / DE `0.36` | `ship/ship-class.ts` / `cruiser-specs.ts` | 各舰种巡航系数（倍率 1 对应 `moveSpeed × cruiseFactor`） |
| `P.turnRate`                    | `80°/s`                                                   | `game/utils.ts`                           | 舰体满舵角速度                                           |
| `P.yMin / yMax`                 | 地图高度 `6%` 余量                                        | `game/utils.ts`                           | 世界上下边界（与限制区取交集）                           |
| `speedMin / speedMax`           | `0.7 / 1.6`                                               | `ship/ShipImpl.ts` 默认                   | 速度倍率上下限                                           |
| `accelRate`                     | `1.2`                                                     | `ship/ShipImpl.ts` 默认                   | 加减速平滑速度                                           |
| `RUDDER_SHIFT_RATE`             | `1.1 /s`（按 `sqrt(100/len)` 缩放，夹在 `0.55~1.2`）      | `ship/locomotion.ts`                      | 基础转舵速率（满左→满右约 `1.82s ~ 3.23s`）              |
| `RUDDER_EMERGENCY_MULT`         | `1.8x`                                                    | `ship/locomotion.ts`                      | 硬紧急避让时的操舵加速倍率                               |
| `RUDDER_MANUAL_MULT`            | `2.5x`                                                    | `ship/locomotion.ts`                      | 玩家手动航行指令的操舵加速倍率                           |
| `RUDDER_PROPORTIONAL_ANGLE`     | `25°`                                                     | `ship/locomotion.ts`                      | 舵量比例收舵带宽（配合制动提前量防过冲）                 |
| `TURN_DEAD_ZONE_SAME / REVERSE` | `20° / 50°`                                               | `ship/locomotion.ts`                      | 满疲劳时同向 / 反向最大忽略死区                          |
| `TURN_FATIGUE_DAMP_SAME / REV`  | `35% / 65%`                                               | `ship/locomotion.ts`                      | 满疲劳时同向 / 反向最大舵效折损                          |
| `TURN_STRAIGHT_OMEGA`           | `4°/s`                                                    | `ship/locomotion.ts`                      | 判定直线航行恢复疲劳的角速度阈值                         |
| `TURN_FATIGUE_RECOVER_STRAIGHT` | `0.35/s`                                                  | `ship/locomotion.ts`                      | 直线航行时疲劳向 0 恢复速率                              |
| `TURN_FATIGUE_RECOVER_SLOW`     | `0.55/s`（按直线程度加权）                                | `ship/locomotion.ts`                      | 减速时额外疲劳恢复速率                                   |
| `TURN_FATIGUE_RECOVER_BOUNDARY` | `0.45/s`                                                  | `ship/locomotion.ts`                      | 边界大转向减速时额外恢复疲劳                             |
| `TURN_FATIGUE_RECOVER_EDGE`     | `0.35/s`                                                  | `ship/locomotion.ts`                      | 贴边平行时额外恢复疲劳                                   |
| `TERRAIN_AVOID_LOOK_AHEAD`      | `170px`                                                   | `terrain/field.ts`                        | 地形预避让默认前视距离                                   |
| `BOUNDARY_LOOK_AHEAD`           | `240px`                                                   | `ship/locomotion.ts`                      | 边界前视距离                                             |
| `BOUNDARY_PARALLEL_MAX_TURN`    | `30°`                                                     | `ship/locomotion.ts`                      | 允许浅转贴边的最大转角                                   |
| `BOUNDARY_PARALLEL_HOLD`        | `2.5s`                                                    | `ship/locomotion.ts`                      | 平行保持时间                                             |
| `BOUNDARY_PARALLEL_NEAR`        | `120px`                                                   | `ship/locomotion.ts`                      | “真的贴边”阈值，同时是索敌权重起点                       |
| `STUCK_WINDOW`                  | `1.5s`                                                    | `ship/locomotion.ts`                      | 卡位判定窗口                                             |
| 鱼雷艇环绕半径 `R`              | `max(280, 4 × 舰长)`                                      | `action/SmallShipAction.ts`               | 基础小型舰环绕半径                                       |
| 护卫/驱逐/巡洋环绕半径          | `max(850, round(最大炮塔射程 × 0.8))`                     | `action/FrigateAction.ts`                 | 中大型舰远程环绕半径                                     |
| 交战距离                        | 主炮射程 × `0.9`                                          | `action/SmallShipAction.ts`               | 进入 `engage`                                            |
| 规避预警窗 / 时长 / 速度        | `2.8~5.5s`（按舰长自适应）/ `0.8~2.6s` / `0.7~1.6`        | `ship/evasion.ts`                         | 多候选轨迹前向推演躲雷                                   |
| 索敌最短锁定 / 重评估间隔       | `3.0s` / `1.0s`（惯性 `1.22x + 12`）                      | `ship/targeting.ts`                       | 综合打分索敌与防抖动                                     |

## 7. 调试与已知 TODO

- HUD 状态气泡（`src/ship/hud.ts`）已展示战术状态：`dodge`（优先）或 `actionMode.getDisplayState()`（`search / approach / engage / loop / hold / retreat / wait / shore`）；手动航行时隐藏气泡。
- `src/ship/hud.ts` 中仍有调试 HUD 的 TODO：未来显示环绕圈、期望航向、当前速度倍率、转向疲劳、卡位计时、鱼雷齐射队列，以及贴边状态（平行航向 / 到边界距离 / 索敌权重）。
- `src/ship/evasion.ts`：已升级为多候选轨迹前向推演（左/右舷转向 + 迎/顺雷梳雷 + 变速直行），未来可扩展驱逐舰主动挡雷等特化规避行为。
