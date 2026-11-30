# 凯尔握炮、展示裁切与图鉴详情修正

2026-11-30。凯尔由粗大义肢炮改为双手握持的紧凑青能炮，保留原有黑发、蓝甲、青色能量与卡通风格。被动名称相应改为穿甲能量炮；伤害、冷却与玩法不变。

## 美术资源

通过内置 image_gen 编辑四份原图，提示词见 [prompts.json](prompts.json)。同名覆盖展示原画和三份母稿，再通过 `tools/bake_hero_style_a.py` 的 `bake_hero('kai')` 烘焙：

- `assets/resources/art/ui_hero_display_kai.png`：选人、图鉴、英雄介绍。
- `assets/resources/art/char_kai.png`：战斗 HUD 头像。
- `assets/resources/art/char_token_kai*.png`：前、侧、背待机与走姿。
- `assets/resources/art/anim_stylea_hero_kai_{front,side,back}.png`：三方向完整动作，包含普攻和 Q/E/R。
- 母稿仍保存在 `docs/art/style-a/hero-redesign/{masters,action-masters,skill-masters}/kai.png`。

不改资源文件名或 UUID。重新标定普攻、Q/E/R 各方向逐帧枪口，并更新 `AnimationBoundsDB.ts`。动作稿按完整连通体提取，避免非等分行距切断靴底或炮口。

## UI 与档案

- 头像自定义 Mask 在节点再次启用时重绘；cover 展示先裁源图再等比排版，精灵本身不会越过卡框。修复选人、图鉴、测试房、英雄介绍共用视口；另补后台滚动区的遮罩重绘。
- 图鉴核对同一份测试房目录：8 名英雄、11 位首领、11 位小首领、16 种小兵，共 46 份；机械高达与天罚的正式关卡/测试房别名合并，不重复列条目。增加当前显示区间、页数与分类总数，避免把每页六张误认为全部名单。
- 增加技能详情弹窗：左侧原画，右侧固定字号、实测段高、分段留白，支持鼠标滚轮、正文拖动和独立滑块拖动。切换单位回到顶部，异步图片只响应当前单位。
- 英雄被动、Q/E/R 与基础冷却从 `CharacterDB` 直接读取；敌人档案包含实际攻击、技能、阶段提示和应对建议。

## 验证

`npm test`：867/867 通过；`npm run typecheck` 通过。新增名单覆盖、英雄技能/冷却一致性、章节首领招式覆盖、源图裁切边界及真实炮口像素回归。

验收时通过临时本地服务提供当前 TypeScript 与既有 Cocos 3.8.8 Web 引擎，在 Playwright 中检查页面，未改写 `library/`、`temp/`、`local/` 或 `build/`，未重新打包原生模拟器。

已核验选人、图鉴、详情与滚动、测试房、英雄介绍及三方向战斗释放姿势；八张英雄卡均在视口内，46 份详情排版与切换复位正常，鼠标滚轮及滑块拖动有效。提交前清理临时预览脚本、截图、报告与日志，仅保留正式资源、母稿及本说明。
