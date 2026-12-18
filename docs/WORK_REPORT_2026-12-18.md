# 研发工作日报（2026-12-18）

- **项目仓库**：[Auroragzyx/ZhongLeLeTabletop](https://github.com/Auroragzyx/ZhongLeLeTabletop)（分支 `main`）
- **报告日期**：2026 年 12 月 18 日
- **核心目标**：
  1. 明确脉冲导弹穿透摧毁任何坐骑并送进医院的伤害规则，完成 5 组实机动画验收；
  2. 完成主目录全量 4 路深度体检与 5 大模块冒烟测试，并一次性清零全部 **P0 + P1** 安全、联机、规则、存读档与 404/警告缺陷（实机 1,724 条 CDP 遥测事件全归零通过）；
  3. 将三款坐骑移动由跳动改造为**沿道路曲线贴地顺滑开动前进**，保留徒步 Q 版跳跃与全部过路事件兼容；
  4. 彻底去除桌面客户端底层 Edge 引擎的「无效手势」弹窗与右键蓝线轨迹干扰。

---

## 一、脉冲导弹规则定稿（任何坐骑均无法抵挡）

- **伤害结算升级（`index.html`）**：
  - 无论玩家骑乘 **赛轮机车 / 热力轿跑 / 幻工重卡**，只要未开启 **🛡️ 电子护罩**，被脉冲导弹击中爆炸时坐骑当场炸毁并立刻变回徒步模型（同步触发红色广播 `💥🚀【导弹摧毁坐骑】`），主人照常被救护车送进赛博医院住院 3 天；
  - 仅 **🛡️ 电子护罩** 可抵挡脉冲导弹（免进医院且保住坐骑）；力压地雷与电子笼网等非导弹伤害仍由坐骑抵挡 1 次后损毁；
  - 同步更新全部坐骑、坐骑卡及召唤弹窗说明文案，并完成 5 组实机完整动画回归验收（0 报错）。

---

## 二、全量深度体检与 P0 + P1 问题一次性清零

1. **桌面客户端与局域网服务安全加固（`client_src/ClientLauncher.cs`、`lan_server.py`、`启动游戏.bat`）**：
   - **[P0-1] 静态路径严格白名单**：仅放行 `/`、`/index.html`、`/favicon.ico`、`/assets/*`、`/maps/*`，访问 `/.git/`、`/ClientProfile/`、`/SavedMaps/`、`/SavedGames/`、`/client_src/`、`/*.bat`、`/*.py` 一律返回 `403 Forbidden`；
   - **[P0-2] 本地写接口防 CSRF**：对所有 `/api/*` 写/删请求强校验本机当前端口 `Origin`/`Referer` 与 `Content-Type: application/json`，并统一启用 `IsValidJsonContainer()` 校验合法 JSON；
   - **[P1] 客户端体验升级**：启用高 DPI 感知与 `MonitorFromWindow` 多屏全屏精准适配、写入正式版本 `0.6.1.0`、单实例冲突自动置前唤醒已有窗口、解决 Edge Startup Boost 秒退误停本地服务白屏；
   - **[P1] `lan_server.py` 并发与协议修复**：每连接独立 WS 发送锁防帧交错、完整 RFC6455 分片重组与 `>125B` Pong 编码、全路径补齐 `hub.lock` 与 `room_close` 房主鉴权、64KB 流式 Range 206 及同源 `/api/saves` & `/api/maps` 兼容接口；`启动游戏.bat` 改为优先拉起桌面客户端 `.exe`。
2. **多人联机安全与通道稳健性（`assets/multiplayer_net.js`）**：
   - **[P0-3] 根治大厅远程 XSS**：房间号与房主 ID 全链路白名单过滤，彻底移除大厅列表内联 `onclick`，改用 `data-*` 属性与父容器事件委托；
   - **[P1] 局域网自动发现与重连**：桌面客户端端口（非 7777）自动探测 `127.0.0.1:7777/ws` 并记忆成功地址，`lanWs` 补齐 `1s→2s→4s→8s` 指数退避自动重连；
   - **[P1] 公网通道与防劫持**：`CONNACK` 拒连切节点、WebRTC `pendingIceCandidates` 缓冲队列、冷启动就绪补发入房、同机 `BroadcastChannel` 去重、分片 TTL 清理、`reconnectToken` 防陌生人凭房码顶替掉线席位；
   - **[P1] 联机浮层避让与逃生**：`#zll-ingame-net-pill` 降为 `z-index: 60` 并按三模式空白区自动停靠，暂停遮罩新增「🚪 退出房间 / 返回大厅」逃生按钮。
3. **《日夜飞行棋 2.0》与《星轨五子棋 2.0》引擎与联机加固（`assets/aero_v2.*`、`assets/gomoku_v2.*`）**：
   - **飞行棋**：全异步协程与定时器接入 `matchGen` 局次取消令牌防退大厅/读档污染；暂停精准保留并续接 `endTurn`/连掷；黑夜 8%「夜袭出动」AI 选子改为严格确定性防双端分叉；禁止动画/投票期坏档并兜底顺延已完赛席位；修复开局定序重连、冲刺道同色过滤、`ready` 多机环形错开、PMREM `sigmaRadians` 警告归零、隐藏 `[TEST-ONLY]` 按钮与弹窗拦截 `Space` 穿透；
   - **五子棋**：联机悔棋新增 15s 超时解锁与 `expectedMoveCount` 防错撤、`place` 严格校验回合与暂停、换先重连重建双方头像昵称、分阵营悔棋计数防串用、重开清空残留波纹与粒子；
   - 两款游戏均消除缺失天空盒 404，离开视图时真正 `cancelAnimationFrame` 停泵释放空转。
4. **《机械大亨》、地图编辑器与全局存读档修复（`index.html`）**：
   - **联机防死锁**：补全 `tempAI`（45s 超时/托管）与 28 日银行月报联机同步、客机动画期 `incomingNetQueue` 指令缓冲队列、`__seat_ai_takeover__` 释放变卖/换牌/设施挂起弹窗、`closeAllGameplayModals` 补关月报窗；
   - **规则与编辑器**：`rollDice` 延迟分支即时加锁防连按 `Space` 双触发；电子镣铐拦截位移卡并补起点 `+2,000` 发薪；送医清空残留 `cageDays`/`sleepTurns`/`shackledStay`；`runAiTurnWithCards` 全回调重验托管状态；**编辑器撤销/重做同步恢复 `currentEditorMapKey` 杜绝保存误覆盖另一张地图**；统一 1 级公司强征与 3 级房产估值口径；
   - **存读档与零噪声**：`GameSaveManager` 双写失败真实告警、按 `savedAt` 取较新档、拒绝 `{}` 空对象坏档；`applyMatchSnapshot` 读档 AI 自动用卡并按拓扑签名判断是否重建棋盘；放宽局域网原生 `.glb` 直读、救护车跳过不存在 HD 探测、修正装饰计数 `建筑塔桥(12)`/`街具载具(11)`、`playSound()` 加手势解锁守卫消除 376 条浏览器刷屏警告、拉铺磁吸补 Y 轴高度容差、变卖后刷新顶部地块信息条。
5. **全量黑盒集成验收结果**：双目录 10 项核心文件 SHA-256 100% 一致，实机 1,724 条 CDP 事件达成 **0 JS 异常、0 `console.error`、0 PMREM 警告、0 `AudioContext` 刷屏、0 静态资源 404**。

---

## 三、坐骑贴地顺滑开动前进改造

- **彻底告别坐骑跳动（`index.html`）**：
  - 骑乘 **赛轮机车 / 热力轿跑 / 幻工重卡** 时取消抛物线跳跃（实测离地起伏偏差 `0.00m`），沿道路真实样条曲线 `CatmullRomCurve3` 顺滑过弯爬坡与平滑转向；
  - 实现 `launch → cruise → brake` C1 速度连续曲线（多格中间 0ms 停顿并传递帧溢出 `overflowMs`），配以分车型压弯/抬头/刹车点头姿态、车尾共享粒子尾气光点与柔和引擎滑行音效；
  - 徒步及坐骑损毁后自动恢复 Q 版可爱跳跃；过起点发薪、路障急停、地雷护盾毁车、分叉路口选路与倍速全兼容。
  - *(注：排查确认现有 18 个载具 `.glb` 均为单 Mesh 整体模型；已实测“旋转光轮”替代方案并依反馈彻底撤回以保持原模纯净观感。)*

---

## 四、去除桌面客户端 Edge「无效手势」弹窗与蓝线干扰

- **双重封印（`client_src/ClientLauncher.cs`，已 0 警告重编同步双目录 `.exe`）**：
  - 引擎启动参数新增 `--overscroll-history-navigation=0` 与 `--disable-features=...,msEdgeMouseGestureSupported,msEdgeMouseGestureEnabled,msMouseGesture,msEdgeMiniMenu,OverscrollHistoryNavigation,TouchpadOverscrollHistoryNavigation`；
  - 启动前自动原子写入独立沙盒 `ClientProfile\Default\Preferences` 强制关闭 `edge_mouse_gesture`（`enabled: false, engaged: false`），彻底消除 3D 编辑器右键拖拽转视角时弹出的「无效手势」黑框与蓝线轨迹。
