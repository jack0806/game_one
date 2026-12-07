# 凯尔移动时忽大忽小的排查与修复

## 根因

问题存在于 `c8ee239` 的凯尔美术更新，早于 `ac1baca` 的强化商店与幽灵脱困开发。后者没有修改英雄缩放；此次检查也未发现 `.meta` 的本地改动。

动作母稿中前向和侧向的第二个走姿被细像素连接，构成跨行连通体。原图集烘焙把两个人形缩放进同一帧；行走、奔跑切到该姿势时主体突然缩小。普通画布尺寸/总 alpha 包围盒检查仍会通过，因为两个小人上下组合占满了同样高度。

以侧向行走四帧的厚实主体高度为例，按游戏 82px 画布显示：

| | 第1帧 | 第2帧 | 第3帧 | 第4帧 |
|---|---:|---:|---:|---:|
| 修复前 | 65.7px | 64.7px | 33.6px | 64.7px |
| 修复后 | 65.7px | 64.7px | 65.7px | 64.7px |

## 修改

- `tools/bake_hero_style_a.py`：用轻度腐蚀识别相连的独立主体，再按最近主体将原始像素分开；腐蚀仅参与识别，保留原始轮廓。超大连通体不能明确拆分时中止烘焙，避免静默生成坏帧。
- 增加 `animations_only=True`，本次只重新烘焙凯尔动画，避免改动头像和静态 token。
- `anim_stylea_hero_kai_front.png` 与 `anim_stylea_hero_kai_side.png`：同名覆盖修正后的图集。背向图集重新烘焙后字节一致，无改动；图片尺寸、文件名、UUID、枪口和逐帧 alpha 顶边标定均不变。
- `tools/test_bake_hero_style_a.py`：新增细像素跨行连接的合成回归，以及八名英雄三方向待机/行走/奔跑共 288 帧的主体尺寸检查。修复前两项均复现失败，修复后通过。

## 验证

- `python tools/test_bake_hero_style_a.py`：2 项通过。
- `npm run typecheck`：通过。
- 编译 `tsconfig.test.json` 后，串行运行 `animationassets`、`actoranimation`、`entityvisual`、`visualmanifest`、`combatredesign`、`artmanifest`：70 项通过，包含凯尔普攻与 Q/E/R 真实炮口像素检查。
- 独立 headless Playwright 直接播放本次实际 PNG 图集、暂停定位问题帧并截图，未操作用户桌面。当前 7456 完整游戏预览服务未运行，因此本轮未进行完整游戏内复测。

![同一帧、相同显示比例的修复前后对照](before-after.png)
