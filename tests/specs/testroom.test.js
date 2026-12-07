'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..', '..');
const testroomSource = fs.readFileSync(path.join(root, 'assets/scripts/ui/TestRoomUI.ts'), 'utf8');
const gameSource     = fs.readFileSync(path.join(root, 'assets/scripts/core/GameManager.ts'), 'utf8');
const screenSource   = fs.readFileSync(path.join(root, 'assets/scripts/ui/ScreenManager.ts'), 'utf8');
const playerSource   = fs.readFileSync(path.join(root, 'assets/scripts/entities/PlayerController.ts'), 'utf8');
const { PlayerController } = require('../dist/entities/PlayerController');

// ── TestRoomUI 底部工具条源码门禁（UI 不编译进测试,沿用 visualui 的正则模式） ──

test('工具条固定在画布底部并随宽屏铺满', () => {
    assert.match(testroomSource, /this\.node\.setPosition\(new Vec3\(0, -312, 0\)\)/);
    assert.match(testroomSource, /const width = visibleDesignWidth\(\);[\s\S]*fillRect\(-width \/ 2, -48, width, 96\)/);
    assert.match(testroomSource, /dim\.setPosition\(new Vec3\(0, 312, 0\)\)/);
    assert.doesNotMatch(testroomSource, /showResult\(won: boolean\)/, '不再有结算弹窗');
    assert.doesNotMatch(testroomSource, /Boss 已击败/, '不再有胜负结算');
});

test('行1:数量−/+、玩家无敌、停火观摩、清场、返回主页、推进Boss阶段', () => {
    assert.match(testroomSource, /'数量'/);
    assert.match(testroomSource, /clamp\(this\._count - 1, 1, 50\)/);
    assert.match(testroomSource, /clamp\(this\._count \+ 1, 1, 50\)/);
    assert.match(testroomSource, /'无敌:开'/);
    assert.match(testroomSource, /'无敌:关'/);
    assert.match(testroomSource, /onToggleInvincible\?\.\(this\._invincible\)/);
    assert.match(testroomSource, /'停火:开'/);
    assert.match(testroomSource, /'停火:关'/);
    assert.match(testroomSource, /onToggleCeasefire\?\.\(this\._ceasefire\)/);
    assert.match(testroomSource, /'清场'/);
    assert.match(testroomSource, /'返回主页'/);
    assert.match(testroomSource, /this\.onClear\?\.\(\)/);
    assert.match(testroomSource, /'推进阶段'/);
    assert.match(testroomSource, /onCycleChapter/);
    assert.match(testroomSource, /`地图:\$\{value\}`/, 'v5 测试房按图轮换标签');
    assert.match(gameSource, /this\._chapter = globalChapter\(\(mapOf\(this\._chapter\) % MAP_COUNT\) \+ 1, 1\)/, 'v5 测试房按图轮换');
    assert.match(testroomSource, /'靶:静'/);
    assert.match(testroomSource, /'靶:动'/);
    assert.match(gameSource, /this\.state === 'testRoom' && this\._testTargetPaused/);
    assert.match(testroomSource, /onAdvanceBossPhase\?\.\(\)/);
    assert.match(gameSource, /advanceTestBossPhase\(\): void/);
});

test('行2:首领/小boss/小兵三页签,单位卡由UNIT_CATALOG驱动', () => {
    assert.match(testroomSource, /key: 'boss', label: '首领'/);
    assert.match(testroomSource, /key: 'miniboss', label: '小boss'/);
    assert.match(testroomSource, /key: 'grunt', label: '小兵'/);
    assert.match(testroomSource, /UNIT_CATALOG\.filter\(u => u\.category === this\._category\)/);
    assert.match(testroomSource, /UNIT_PAGE_SIZE = 6/, '新增单位后工具条应分页而非越过画布');
    assert.match(testroomSource, /allEntries\.slice\(/, '单位卡只渲染当前页');
    assert.match(testroomSource, /n\.off\(Node\.EventType\.TOUCH_END\)[\s\S]*n\.removeFromParent\(\)/,
        '翻页时旧卡必须立即断开事件并脱离节点树');
    assert.match(testroomSource, /this\.onSpawnUnit\?\.\(entry\.id, this\._count\)/);
});

test('工具条含英雄选择入口,浮层4×2角色卡并可查询当前英雄高亮', () => {
    assert.match(testroomSource, /_mkSmallBtn\(this\.node, '英雄', -160, 20, 90, 30/);
    assert.match(testroomSource, /'— 选择出战英雄 —'/);
    assert.match(testroomSource, /for \(let i = 0; i < CHARS\.length; i\+\+\) \{/);
    assert.match(testroomSource, /loadPortraitArt\(card, `ui_hero_display_\$\{def\.id\}`/);
    assert.match(testroomSource, /this\.onSelectHero\?\.\(def\.id\)/);
    assert.match(testroomSource, /this\._heroId = this\.onGetHero\?\.\(\) \?\? this\._heroId;/);
    assert.match(testroomSource, /resetState\(\) \{/);
});

// ── GameManager 源码门禁 ──

test('GameState只含testRoom(无结算状态),战斗判定共用_inCombat', () => {
    assert.match(gameSource, /\| 'testRoom';/);
    assert.doesNotMatch(gameSource, /testRoomResult/, '不再有结算状态');
    assert.match(gameSource, /private _inCombat\(\): boolean \{[\s\S]*?this\.state === 'playing' \|\| this\.state === 'testRoom'/);
});

test('主页按钮直接进图,spawnTestUnit按目录生成/清场/无敌开关', () => {
    assert.match(gameSource, /this\._screenMgr\.onTestRoomPressed\s*=\s*\(\) => this\._startTestRoom\(\)/);
    assert.match(gameSource, /spawnTestUnit\(id: string, count: number\): void/);
    assert.match(gameSource, /UNIT_CATALOG\.find\(u => u\.id === id\)/);
    assert.match(gameSource, /clearTestField\(\): void/);
    assert.match(gameSource, /setPlayerInvincible\(on: boolean\): void/);
    assert.match(gameSource, /if \(this\._player\) this\._player\.godMode = on/);
    assert.match(gameSource, /const TEST_UNIT_SPAWN_SPOTS: \[number, number\]\[\]/);
    assert.match(gameSource, /this\.spawnEnemy\(id, sx, sy\)/, '测试房怪物必须生成在工具条之外的可视验收点');
});

test('停火观摩只禁用玩家普攻，不改动QER技能处理', () => {
    assert.match(gameSource, /testCeasefire = false/);
    assert.match(gameSource, /setTestCeasefire\(on: boolean\)/);
    assert.match(playerSource, /!attackBlocked && this\._shootTimer >= atkInterval/);
});

test('英雄选择浮层实体面板阻断底层遮罩,点击角色卡不会只关闭不换人', () => {
    assert.match(testroomSource, /UITransform, BlockInputEvents/);
    assert.match(testroomSource, /box\.addComponent\(BlockInputEvents\)/);
    assert.match(testroomSource, /this\.onSelectHero\?\.\(def\.id\)/);
});

test('酸囊投手地面闭环含0.7秒抛物预告、3秒毒斑、直伤与最多2层酸毒', () => {
    // opts.hitDamage 仅供 Boss 酸雨覆盖落地直伤；酸囊投手不传，缺省回落表值 4 点
    assert.match(gameSource, /spawnEnemyAcidHazard\(fromX: number, fromY: number, targetX: number, targetY: number, opts\?: \{ hitDamage\?: number \}\)/);
    assert.match(gameSource, /phase: 'telegraph', timer: 0\.7, telegraphMax: 0\.7/);
    assert.match(gameSource, /z\.phase = 'pool'; z\.timer = z\.kind === 'acid' \? 3 : z\.kind === 'ember' \? 1\.5 : z\.kind === 'priest_fire' \? 0\.12 : 5/);
    assert.match(gameSource, /p\.takeDamage\(z\.kind === 'acid' \? \(z\.hitDamage \?\? 4\) : z\.kind === 'ember' \? 5 : z\.kind === 'priest_fire' \? 18 : 12, this, \{ ignoreIframe: true, impact:/);
    assert.match(gameSource, /this\._refreshPlayerDot\('#72ff38', 2, 4, 2\)/);
    assert.match(gameSource, /Math\.sin\(Math\.PI \* t\) \* 70/, '投射物应沿可见抛物弧飞行');
});

test('烬火侍从地面闭环含0.85秒火圈预警、1.5秒余烬、直伤与单层灼烧', () => {
    assert.match(gameSource, /spawnEnemyEmberHazard\(targetX: number, targetY: number\)/);
    assert.match(gameSource, /kind: 'ember'[\s\S]*?phase: 'telegraph', timer: 0\.85, telegraphMax: 0\.85/);
    assert.match(gameSource, /this\._refreshPlayerDot\('#ff7a24', 2, 4, 1, 'fire'\)/);
});

test('铆链猎犬捕兽夹含0.8秒六角预警、5秒封路、12伤害与35%减速', () => {
    assert.match(gameSource, /spawnHoundTraps\(x1: number, y1: number, x2: number, y2: number\)/);
    assert.match(gameSource, /kind: 'trap'[\s\S]*?timer: 0\.8, telegraphMax: 0\.8/);
    assert.match(gameSource, /p\.applyBuff\?\.\('hound_trap_slow', 1\.5, \{ speed: 0\.65 \}\)/);
    assert.match(gameSource, /for \(let tooth = 0; tooth < 6; tooth\+\+\)/, '捕兽夹用六角齿而非普通圆圈表达');
});

test('spawnEnemy支持bossKey(number章节|string文档Boss),敌弹shim透传破盾与DoT', () => {
    assert.match(gameSource, /spawnEnemy\(type: string, x\?: number, y\?: number, bossKey\?: string \| number\)/);
    assert.match(gameSource, /if \(typeof bossKey === 'string'\) boss\.initBossKind\(bossKey, this\)/);
    assert.match(gameSource, /pierceShield: b\.pierceShield \?\? false,/);
    assert.match(gameSource, /dot: b\.dot,/);
    assert.match(gameSource, /bounceLeft: b\.bounceLeft \?\? 0,/);
    assert.match(gameSource, /bounceExplode: b\.bounceExplode \?\? false,/);
});

test('测试房敌弹命中玩家穿透受击无敌帧', () => {
    const bulletSource = fs.readFileSync(path.join(root, 'assets/scripts/entities/BulletController.ts'), 'utf8');
    assert.match(bulletSource, /player\.takeDamage\(b\.damage, game, \{ ignoreIframe: game\?\.state === 'testRoom', impact:/);
});

test('测试房间跳过波次调度,玩家阵亡3秒后重生且不写档案', () => {
    assert.match(gameSource, /if \(this\.state !== 'testRoom'\) \{[\s\S]*?this\._waveMgr\.update\(dt, this\)/);
    assert.match(gameSource, /if \(this\.state === 'testRoom'\) \{[\s\S]*?this\._scheduleTestRespawn\(\)/);
    assert.match(gameSource, /'3 秒后重生…'/);
    assert.match(gameSource, /this\._recordRun\(false\);/, '正式局仍记录失败，动画结束后显示结算');
    assert.match(gameSource, /setTimeout\(\(\) => \{[\s\S]*?if \(this\.state !== 'testRoom' \|\| this\._runId !== runId\) return;/);
});

test('测试房拾取玩偶猴不写档案:隐藏成就只能从正式局解锁', () => {
    // 测试房可生成滑稽猴(boss_joker),击杀20%掉玩偶猴——沙盒拾取不得
    // 触发 recordJokerDoll 写档案/解锁成就「这不是真的我哟」。
    const idx = gameSource.indexOf('onJokerDollPicked(x: number, y: number): void');
    assert.ok(idx >= 0, 'onJokerDollPicked 方法存在');
    const body = gameSource.slice(idx, idx + 700);
    const guard = body.indexOf("this.state !== 'playing'");
    const record = body.indexOf('SaveSystem.recordJokerDoll()');
    assert.ok(guard >= 0, 'onJokerDollPicked 必须有正式局守卫');
    assert.ok(record >= 0, '守卫后仍要写档案（正式局路径不回归）');
    assert.ok(guard < record, 'playing 守卫必须先于 recordJokerDoll 调用');
    // Boss 装备掉落同原则的守卫不回归
    assert.match(gameSource, /dropBossEquipment\(boss: EnemyBase\): void \{[\s\S]*?if \(this\.state !== 'playing'\) return;/);
});

test('深海恐惧场景系统:水柱/冰冻预告区/水分身/召唤鱿鱼/受击加盾钩子', () => {
    assert.match(gameSource, /startPillarStorm\(boss: BossController\): void/);
    assert.match(gameSource, /startTelegraphZones\(boss: BossController\): void/);
    assert.match(gameSource, /const MIN_GAP = 200; \/\/ 区域半径90×2\+余量，保证互不重叠/, '冰冻区域间距约束');
    assert.match(gameSource, /zones\.every\(z => Vec\.dist\(z\.x, z\.y, x, y\) >= MIN_GAP\)/, '拒绝采样保证互不重叠');
    assert.match(gameSource, /spawnWaterClone\(boss: BossController, player: any\): void/);
    assert.match(gameSource, /abyssSummonSquid\(boss: BossController\): void/);
    assert.match(gameSource, /onPlayerHit\(p: PlayerController, _game: GameManager\): void/);
    assert.match(gameSource, /abyssShieldMode/);
    assert.match(gameSource, /spawnWaterPillar\(\): void/);
});

test('海之霸主水柱常驻不消失(上限12)、对立配对交叉射击、水分身限1同尺寸淡色', () => {
    assert.match(gameSource, /const MAX_TEST_WATER_UNITS = 12;/);
    assert.match(gameSource, /const MAX_TEST_PILLARS = 8;/, '水柱上限8根');
    assert.match(gameSource, /const PILLAR_SPOTS: \[number, number\]\[\] = \[[\s\S]*?\[150, PLAYFIELD_BOTTOM - 100\], \[CANVAS_W - 150, PLAYFIELD_BOTTOM - 100\],\s*\];/, '固定8个方位点');
    assert.match(gameSource, /OPPOSITE_PAIRS: \[number, number\]\[\] = \[\[0, 1\], \[2, 3\], \[4, 7\], \[5, 6\]\]/, '对立配对:上↔下/左↔右/两对角线');
    assert.match(gameSource, /Rng\.pick\(available\)/, '配对随机');
    assert.match(gameSource, /z\.state = 'idle';/, '对射完水柱回到idle不消失');
    assert.match(gameSource, /z\.state = 'shoot';[\s\S]*?z\.shootLeft = 6;/, '闪烁后进入逐发射击状态(6发)');
    assert.match(gameSource, /z\.shootCd = 0\.35;[\s\S]*?z\.shootLeft--;/, '水刺依次发射(0.35s间隔)');
    assert.match(gameSource, /const a = p \? Math\.atan2\(p\.y - z\.y, p\.x - z\.x\) : 0;/, '每发水刺朝主角当前位置瞄准');
    assert.match(gameSource, /p\.applyBuff\('pillar_slow', 2, \{ speed: 0\.5 \}\);/, '碰柱减速50%持续2秒');
    assert.match(gameSource, /explodeOnExpire: true, \/\/ 水刺最后会爆炸/, '水刺终点爆炸');
    assert.match(gameSource, /z\.state = 'idle';[\s\S]*?this\._abyssStormShots\+\+;/, '6发射完回idle并推进护盾模式计数');
    assert.match(gameSource, /kind: 'waterClone', _phase: 'windup', _t: 2,/, '水分身引导改为2秒');
    assert.match(gameSource, /this\._turrets\.some\(t => t\.kind === 'waterClone' && t\.alive\)\) return;/, '水分身最多1个');
    assert.match(gameSource, /r: boss\.radius,/, '水分身与本体同尺寸');
    assert.match(gameSource, /spots\.push\(\{ x: this\._pillars\[i\]\.x, y: this\._pillars\[i\]\.y \}\)/, '鱿鱼在被消耗水柱的位置生成');
    assert.match(gameSource, /for \(const s of spots\) \{[\s\S]*?this\.spawnEnemy\('squid', s\.x, s\.y\)/, '每道水柱位置生成一只鱿鱼');
    assert.match(gameSource, /if \(spots\.length === 0\) \{[\s\S]*?if \(this\._testWaterCount\(\) >= MAX_TEST_WATER_UNITS\) return;/, '无水柱时已达上限则放弃召唤');
});

test('所有水柱只在固定方位生成:分身失败/召唤补柱均找空位,不随机', () => {
    assert.match(gameSource, /if \(this\._pillars\.length >= MAX_TEST_PILLARS\) return;/, '水柱数量上限8');
    assert.match(gameSource, /for \(let s = 0; s < PILLAR_SPOTS\.length; s\+\+\) \{[\s\S]*?if \(this\._pillars\.some\(z => z\.spot === s\)\) continue;[\s\S]*?return;/, '分身失败补柱找固定空位');
    assert.match(gameSource, /const emptySpot = PILLAR_SPOTS\.findIndex\(\(_, s\) => !this\._pillars\.some\(z => z\.spot === s\)\);/, '召唤鱿鱼无水柱时也找固定空位');
    assert.doesNotMatch(gameSource, /_randomEdgePoint/, '不再生成随机边缘水柱');
});

test('水柱/水分身/深海鱿鱼共享12上限,所有生成入口统一计数', () => {
    assert.match(gameSource, /private _testWaterCount\(\): number \{[\s\S]*?this\._pillars\.length[\s\S]*?t\.kind === 'waterClone' && t\.alive[\s\S]*?e\.type === 'squid' && !e\.dead/, '计数=水柱+分身+鱿鱼');
    assert.match(gameSource, /let waterCount = this\._testWaterCount\(\);[\s\S]*?waterCount < MAX_TEST_WATER_UNITS/, '海之霸主补柱受共享上限');
    assert.match(gameSource, /if \(this\._pillars\.some\(z => z\.spot === s\)\) continue;/, '固定位置不重复生成,第二次只补齐空缺');
    assert.match(gameSource, /this\._testWaterCount\(\) >= MAX_TEST_WATER_UNITS\) return;/, '补水柱/水分身受共享上限');
    assert.match(gameSource, /if \(this\._turrets\.some\(t => t\.kind === 'waterClone' && t\.alive\)\) return;[\s\S]*?if \(this\._testWaterCount\(\) >= MAX_TEST_WATER_UNITS\) return;/, '水分身同时受单上限与共享上限');
    assert.match(gameSource, /else if \(id === 'squid'\) \{[\s\S]*?if \(this\._testWaterCount\(\) >= MAX_TEST_WATER_UNITS\) break;/, '工具条直出鱿鱼也受共享上限');
});

test('切换英雄重建玩家并保留无敌状态,清空召唤物', () => {
    assert.match(gameSource, /selectTestHero\(charId: string\): void/);
    assert.doesNotMatch(gameSource, /this\._char\?\.id === def\.id/, '重复选择当前英雄也必须重置技能冷却');
    assert.match(gameSource, /p\.resetCooldowns\(\)/, '测试房选择英雄后QER必须全部立即就绪');
    assert.match(gameSource, /p\.godMode = this\._testInvincible;/, '重建玩家保留无敌开关');
    assert.match(gameSource, /this\._turrets = \[\];/, '切换英雄清空绑定旧英雄的召唤物');
    assert.match(gameSource, /this\._testUI\.onSelectHero\s*=\s*\(id\) => this\.selectTestHero\(id\);/);
    assert.match(gameSource, /this\._testUI\.onGetHero\s*=\s*\(\) => this\._char\?\.id \?\? CHARS\[0\]!\.id;/);
    assert.match(gameSource, /this\._testUI\.resetState\(\);/);
    assert.match(gameSource, /this\._testInvincible = false;/, '进房复位无敌状态');
});

test('机械高达横劈扇形与判定区域一致,飞空期间完全消失', () => {
    assert.match(gameSource, /const half = 1\.05; \/\/ 与 BossController 横劈判定角度一致/, '扇形角度范围与伤害判定一致');
    assert.match(gameSource, /drawAttackSector\(g, ex, ey, a, reach, half, prog/, '边缘预警沿真实横劈范围绘制');
    assert.match(gameSource, /e\.invisible \? 60 : 0\)/, '机械高达飞空时贴图完全消失,水母隐身仍半透明');
});

test('隐形/飞空实体感修复:阴影与血条隐藏,受击显示免疫,索敌不丢有效目标', () => {
    assert.match(gameSource, /const hidden = e\.invisible \|\| \(e instanceof BossController && e\.mechSkyT > 0\);/, '隐藏态判定');
    assert.match(gameSource, /if \(!hidden\) \{[\s\S]*?g\.ellipse\(/, '隐藏时不画接触阴影');
    assert.match(gameSource, /if \(\(!e\.isBoss \|\| showGuides\) && !hidden\)/, '定位模式也不能给隐藏实体画头顶血条');
    const bulletSource2 = fs.readFileSync(path.join(root, 'assets/scripts/entities/BulletController.ts'), 'utf8');
    assert.match(bulletSource2, /'免疫'/, '子弹命中无敌目标显示免疫');
    assert.match(playerSource, /'免疫'/, '近战命中无敌目标显示免疫');
    // 隐身单位不吃自动索敌优先级（隐身=无敌,锁着只会把火力灌进"免疫"）；
    // 场上无可见敌人时回退锁定隐藏目标，英雄不会完全丢失目标
    assert.match(gameSource, /getNearestEnemy[\s\S]*?const isHidden = \(e: any\) => !!e\.invisible \|\| \(\(e as any\)\.mechSkyT \?\? 0\) > 0;/,
        '索敌区分隐藏单位');
    assert.match(gameSource, /return best \?\? bestHidden;/, '无可见目标时回退锁定隐藏目标');
    // 玩家子弹穿透隐藏单位：不被无敌的隐身怪隐形"吃弹"、不挡后方目标
    assert.match(bulletSource2, /玩家子弹穿透隐身\/飞空的隐藏单位/, '子弹穿透隐藏单位注释');
    assert.match(bulletSource2, /if \(!b\.isEnemyBullet && b\.owner !== 'enemy'[\s\S]*?!!e\.invisible \|\| \(\(e as any\)\.mechSkyT \?\? 0\) > 0\)\) continue;/,
        '玩家子弹跳过隐藏单位碰撞');
    assert.match(bulletSource2, /nearest = pickNearest\(e => !!e\.isBoss, false\)/, '追踪弹优先可见Boss');
});

test('机械高达升空直接消失:带走自身弹幕,不留残余攻击', () => {
    assert.match(gameSource, /clearTaggedEnemyBullets\(tag: string\): void/, 'GameManager清除接口');
    assert.match(gameSource, /srcBossTag: b\.srcBossTag,/, 'shim透传来源标记');
    const bossSource = fs.readFileSync(path.join(root, 'assets/scripts/entities/BossController.ts'), 'utf8');
    assert.match(bossSource, /srcBossTag: 'mech', \/\/ 升空时随 Boss 一并带走/, '剑气带来源标记');
    assert.match(bossSource, /game\.clearTaggedEnemyBullets\?\.\('mech'\);/, '升空瞬间清除自身弹幕');
});

test('灭世机神·天罚场景系统:网格激光(激光×震荡波融合)3×3网格/导弹半径100-150', () => {
    assert.match(gameSource, /startInvaderLaserGrid\(boss: BossController\): void/, '网格激光入口');
    assert.doesNotMatch(gameSource, /startInvaderShockwaves/, '震荡波已并入网格激光');
    assert.doesNotMatch(gameSource, /startInvaderLaser\(/, '旧旋转激光已并入网格激光');
    assert.match(gameSource, /const radius = boss\.finalForm \? 150 : 100;/, '导弹半径基础100/最终150');
    assert.match(gameSource, /startInvaderMissiles\(boss: BossController\): void/, '集束导弹入口');
    assert.match(gameSource, /private _updateInvaderField\(dt: number\): void/, '场景系统推进');
    // 3×3 网格：竖3列×横3行危险标记，普通随机单向2份/最终横竖各2份
    assert.match(gameSource, /const cols: \[boolean, boolean, boolean\] = \[false, false, false\]/, '竖向3列危险标记');
    assert.match(gameSource, /const rows: \[boolean, boolean, boolean\] = \[false, false, false\]/, '横向3行危险标记');
    assert.match(gameSource,
        /if \(boss\.finalForm\) \{[\s\S]*?mark2of3\(cols\); mark2of3\(rows\);[\s\S]*?\} else if \(Rng\.float\(0, 1\) < 0\.5\) \{[\s\S]*?mark2of3\(cols\);[\s\S]*?\} else \{[\s\S]*?mark2of3\(rows\);/,
        '普通形态随机2列或2行,最终形态2列+2行(安全区仅剩1格)');
    assert.match(gameSource, /phase: 'warn', timer: 2,/, '危险带闪烁预警2秒');
    assert.match(gameSource, /phase = 'fire';[\s\S]*?timer = 2;/, '发射持续2秒');
    assert.match(gameSource, /dmg: boss\.finalForm \? 30 : 20,/, '每次命中真伤普通20/最终30');
    assert.match(gameSource, /this\._boss\.invLaserT = 2;/, '发射期间Boss站桩定身');
    assert.match(gameSource, /p\.takeTrueDamage\(grid\.dmg, this, \{ impact:/, '接触危险带结算真伤');
    const bossSource2 = fs.readFileSync(path.join(root, 'assets/scripts/entities/BossController.ts'), 'utf8');
    assert.match(bossSource2, /game\.startInvaderLaserGrid\?\.\(this\);/, 'Boss冷却到点直接调度网格激光');
    assert.match(bossSource2, /this\._invFormT > 0 \|\| this\.invLaserT > 0/, '网格激光发射期间Boss定身');
});

test('暂停/详情面板返回状态跟随测试房间', () => {
    assert.match(gameSource, /private _pauseCombat\(\) \{[\s\S]*?this\._pauseReturn = this\.state === 'testRoom' \? 'testRoom' : 'playing'/);
    assert.match(gameSource, /this\._screenMgr\.onResumePressed\s*=\s*\(\) => this\._setState\(this\._pauseReturn\)/);
});

test('工具条随testRoom状态常驻:暂停/详情返回后重新点亮', () => {
    assert.match(gameSource, /case 'testRoom':[\s\S]*?this\._testUI\.node\.active = true;/);
    assert.doesNotMatch(gameSource, /this\._testUI\.node\.active = true;\s*this\._floatText\.spawn/, '进房不再单独点亮(统一由_setState负责)');
});

test('触控摇杆与QER在测试房充分上移,不得覆盖单位分页箭头', () => {
    const touchSource = fs.readFileSync(path.join(root, 'assets/scripts/ui/TouchControls.ts'), 'utf8');
    assert.match(gameSource, /setTestRoomMode\(s === 'testRoom'\)/);
    assert.match(touchSource, /_testRoomMode \? 110 : 0/);
    assert.match(touchSource, /_testRoomMode \? -80 : -190/);
    assert.match(gameSource, /this\._hud\.setTestRoomMode\(s === 'testRoom'\)/);
});

// ── ScreenManager / PlayerController 源码门禁 ──

test('主页有测试房间入口,设置面板提供音乐/音效音量滑杆并持久化', () => {
    assert.match(screenSource, /onTestRoomPressed\?:/);
    assert.match(screenSource, /_mkBtn\(menuActions, '测试房间', 0, 24, 330, 46, new Color\(190, 120, 255, 255\)\)/);
    assert.match(screenSource, /_mkBtn\(menuActions, '升级  ·  即将开放', 0, -36, 330, 46, new Color\(80, 118, 135, 255\), true\)/);
    // 设置已实装：音量滑杆面板 + 主页/暂停入口 + 持久化
    assert.match(screenSource, /_mkBtn\(menuActions, '设置', 0, -96, 330, 46, new Color\(70, 105, 130, 255\)\)/, '主页设置按钮启用');
    assert.match(screenSource, /_buildSettingsPanel\(\);/, '设置面板构建');
    assert.match(screenSource, /_mkVolumeSlider\(p, 92, '音乐音量'/, '音乐音量滑杆');
    assert.match(screenSource, /_mkVolumeSlider\(p, 22, '音效音量'/, '音效音量滑杆');
    assert.match(screenSource, /getAudioVolumes\?:/, '音量读取回调');
    assert.match(screenSource, /onAudioVolumesChanged\?:/, '音量回写回调');
    assert.match(gameSource, /this\._screenMgr\.onAudioVolumesChanged = \(bgm, sfx\) => \{/, 'GameManager音量接线');
    assert.match(gameSource, /AudioManager\.saveAudioSettings\(bgm, sfx\)/, '音量持久化');
    const audioSource = fs.readFileSync(path.join(root, 'assets/scripts/systems/AudioManager.ts'), 'utf8');
    assert.match(audioSource, /static loadAudioSettings\(\)/, '设置读取');
    assert.match(audioSource, /static saveAudioSettings\(/, '设置保存');
    assert.match(audioSource, /const saved = AudioManager\.loadAudioSettings\(\);/, '启动应用持久化音量');
    // 退出按钮已实装：两步确认 + game.end + web 拦截兜底遮罩
    assert.match(screenSource, /_mkBtn\(menuActions, '退出', 0, -156, 330, 46, new Color\(120, 62, 55, 255\)\)/, '退出按钮启用');
    assert.doesNotMatch(screenSource, /'退出  ·  即将开放'/, '退出不再是占位');
    assert.match(screenSource, /exitLbl\.string = '再次点击确认退出';/, '两步确认');
    assert.match(screenSource, /game\.end\(\);/, '确认后结束游戏');
    assert.match(screenSource, /_showExitVeil\(\)/, '关闭被拦截时兜底遮罩');
});

test('玩家具备godMode无敌与DoT持续伤害字段', () => {
    assert.match(playerSource, /this\.godMode \|\| this\._invincible > 0 \|\| \(!opts\?\.ignoreIframe && this\._iframeTimer > 0\)/, '保护状态免伤但保留接触反馈');
    assert.match(playerSource, /dots: DotEffect\[\] = \[\];/);
    assert.match(playerSource, /applyDot\(dps: number, dur: number, color = '#cc66ff', type = 'dot'\): void/);
    assert.match(playerSource, /game\.onPlayerHit\?\.\(this, game\);/);
});

test('测试房敌弹穿透受击无敌帧,高频弹幕不被吞;buff无敌始终生效', () => {
    const p = new PlayerController();
    p.stats = { maxHp: 100, armor: 0, _coreOverflow: false };
    p.hp = 100;
    p.takeDamage(10, {}); // 触发 0.5s 受击无敌帧
    assert.ok(p.hp < 100);
    const hpAfterFirst = p.hp;
    p.takeDamage(10, {}, { ignoreIframe: true });
    assert.ok(p.hp < hpAfterFirst, 'ignoreIframe 应穿透受击无敌帧(水刺/剑气等后续命中)');
    const hpBlocked = p.hp;
    p.takeDamage(10, {}); // 常规受击仍被受击无敌帧挡住
    assert.equal(p.hp, hpBlocked, '常规受击仍被受击无敌帧挡住');
    // buff 无敌（重生/切换英雄/技能）始终生效，ignoreIframe 不能穿透
    p.applyBuff('inv_test', 5, { invincible: true });
    const input = {
        getAxis: () => [0, 0], isDashPressed: () => false,
        isKeyQPressed: () => false, isKeyEPressed: () => false,
        isKeyRPressed: () => false, mouse: { x: 0, y: 0 },
    };
    p.tick(0.1, input, {});
    p.takeDamage(10, {}, { ignoreIframe: true });
    assert.equal(p.hp, hpBlocked, 'buff 无敌(重生/切换英雄)始终生效');
});

// ── 行为单测 ──

test('godMode默认关闭且开启后takeDamage完全免疫', () => {
    const p = new PlayerController();
    assert.equal(p.godMode, false, 'godMode默认关闭,不影响正式对局');

    p.stats = { maxHp: 100, armor: 0, _coreOverflow: false };
    p.hp = 100;
    p.godMode = true;
    p.takeDamage(50, {});
    assert.equal(p.hp, 100, 'godMode下应完全免疫伤害');

    p.godMode = false;
    p.takeDamage(50, {});
    assert.ok(p.hp < 100, '关闭godMode后恢复正常扣血');
});

test('godMode免疫DoT伤害但持续消耗效果时间', () => {
    const p = new PlayerController();
    p.stats = { maxHp: 100, armor: 0, _coreOverflow: false };
    p.hp = 100;
    p.godMode = true;
    p.applyDot(10, 2, '#cc66ff');
    const input = {
        getAxis: () => [0, 0], isDashPressed: () => false,
        isKeyQPressed: () => false, isKeyEPressed: () => false,
        isKeyRPressed: () => false, mouse: { x: 0, y: 0 },
    };
    p.tick(1, input, {});
    assert.equal(p.hp, 100, 'godMode下DoT也不能扣血');
    assert.equal(p.dots.length, 1, '尚未到期的DoT仍保留');
    p.tick(1.1, input, {});
    assert.equal(p.hp, 100, 'DoT到期前后都不应穿透godMode');
    assert.equal(p.dots.length, 0, 'godMode不会冻结DoT计时');
});

test('玩家applyDot吃护甲减免掉血、可叠加、到期移除、致死触发onPlayerDeath', () => {
    const p = new PlayerController();
    p.stats = { maxHp: 100, armor: 0, _coreOverflow: false };
    p.hp = 100;
    p.applyDot(10, 2, '#cc66ff');
    p.applyDot(10, 2, '#cc66ff');
    const input = {
        getAxis: () => [0, 0], isDashPressed: () => false,
        isKeyQPressed: () => false, isKeyEPressed: () => false,
        isKeyRPressed: () => false, mouse: { x: 0, y: 0 },
    };
    p.tick(1, input, {});
    assert.ok(p.hp <= 90, '双毒刺每秒共20伤害,1秒后应扣至90以下');
    assert.equal(p.dots.length, 2, '同源DoT可叠加');
    p.tick(1.5, input, {});
    assert.equal(p.dots.length, 0, '时长耗尽后DoT应移除');

    // 致死路径：血少 + DoT → onPlayerDeath
    const deaths = [];
    const p2 = new PlayerController();
    p2.stats = { maxHp: 100, armor: 0, _coreOverflow: false };
    p2.hp = 5;
    p2.applyDot(10, 5, '#cc66ff');
    p2.tick(1, input, { onPlayerDeath: () => deaths.push(1) });
    assert.equal(p2.alive, false, 'DoT把血打空后玩家应死亡');
    assert.equal(deaths.length, 1, '死亡应触发onPlayerDeath一次');
});
