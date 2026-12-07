'use strict';
// ch1 废土领主·腐肉 技能库（2026-12-07 优化）与腐肉护卫驻守 AI 的 headless 回归。
// GameManager 不编译进测试：环带预警/酸雨伤害覆盖项沿用 testroom.test.js 的源码门禁。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { BossController } = require('../dist/entities/BossController');
const { EnemyBase } = require('../dist/entities/EnemyBase');
const { CHAPTER_BOSS_SKILLS, chapterBossPassives } = require('../dist/entities/BossChapterSkills');
const { CANVAS_W, PLAYFIELD_BOTTOM } = require('../dist/core/Constants');
const { makeMockGame, makePlayer } = require('./mockGame');

const gameSource = fs.readFileSync(
    path.join(__dirname, '..', '..', 'assets/scripts/core/GameManager.ts'), 'utf8');

const near = (a, b, eps = 1e-6, msg = '') =>
    assert.ok(Math.abs(a - b) <= eps, `${msg} 期望 ${b}，实际 ${a}`);

/** 全局 5 = 图1章5（图末节点）→ 废土领主·腐肉；放在场地中部便于校验几何。 */
function makeCh1Boss(game) {
    const boss = new BossController();
    boss.initBoss(5, game);
    boss.x = 640; boss.y = 324;
    return boss;
}

/** 直接按序号释放技能库中的一招（跳过轮转游标），并停掉普攻/下次技能计时。 */
function fireSkill(boss, index, player, game) {
    boss.docSkillIndex = index;
    boss.docSkillTimer = 0;
    boss._updateChapterBossSkills(0.01, player, game);
    boss.docBasicTimer = 999;
    boss.docSkillTimer = 999;
}

test('腐肉孵化:孵化圈落在领主背后,腐肉为驻守护卫且血量×1.5', () => {
    const warns = [];
    const spawned = [];
    const game = makeMockGame({
        _chapter: 5,
        spawnWarnCircle(x, y, r, delay, color, onDone) { warns.push({ x, y, r, delay, onDone }); },
        spawnEnemy(type, x, y) { const e = { type, x, y, maxHp: 150, hp: 150 }; spawned.push(e); return e; },
    });
    const boss = makeCh1Boss(game);
    const player = makePlayer({ x: 640, y: 700 }); // 玩家在领主下方 → 背后 = 上方
    fireSkill(boss, 0, player, game);
    assert.equal(boss.docSkillName, '腐肉孵化');
    assert.equal(warns.length, 2, 'P1/P2 孵化 2 处');
    for (const w of warns) {
        assert.equal(w.r, 44);
        assert.equal(w.delay, 0.8);
        assert.ok(w.y < boss.y, '孵化圈集中在领主背后（背对玩家一侧，自动索敌够不到）');
        near(Math.hypot(w.x - boss.x, w.y - boss.y), 125, 1e-6, '孵化圈距领主');
    }
    assert.equal(spawned.length, 0, '预警到期前不出怪');
    for (const w of warns) w.onDone();
    assert.equal(spawned.length, 2);
    for (const e of spawned) {
        assert.equal(e.type, 'rust_biter');
        assert.equal(e.broodGuard, boss, '腐肉驻守领主');
        assert.equal(e.hp, 225, '腐肉比野生锈齿扑兵结实（×1.5）');
    }
    assert.notEqual(spawned[0].broodSlot, spawned[1].broodSlot, '同批腐肉槽位错开');
    // P3：3 处孵化圈、每处 2 只（先标记终技已放，跳过 P3 进场的强制终技）
    const boss3 = makeCh1Boss(game);
    boss3.phase = 3; boss3._chapterFinalUsed = true;
    warns.length = 0; spawned.length = 0;
    fireSkill(boss3, 0, player, game);
    assert.equal(warns.length, 3, 'P3 孵化 3 处');
    for (const w of warns) w.onDone();
    assert.equal(spawned.length, 6, 'P3 每处 2 只');
    // 领主死亡后未到期的孵化圈不再出怪
    const late = makeCh1Boss(game);
    warns.length = 0; spawned.length = 0;
    fireSkill(late, 0, player, game);
    late.alive = false;
    for (const w of warns) w.onDone();
    assert.equal(spawned.length, 0, '领主已死则孵化圈作废');
});

test('腐肉孵化:场上驻守护卫上限6只,满员时不再孵化', () => {
    const warns = [];
    const game = makeMockGame({
        _chapter: 5, enemies: [],
        spawnWarnCircle(x, y, r, delay, color, onDone) { warns.push({ onDone }); },
        spawnEnemy(type, x, y) {
            const e = { type, x, y, maxHp: 150, hp: 150, alive: true };
            game.enemies.push(e);
            return e;
        },
    });
    const boss = makeCh1Boss(game);
    const player = makePlayer({ x: 640, y: 700 });
    boss.phase = 3; boss._chapterFinalUsed = true;
    fireSkill(boss, 0, player, game);
    for (const w of warns.splice(0)) w.onDone();
    assert.equal(game.enemies.length, 6, 'P3 三处 × 2 只恰好到上限');
    // 满员后再孵化：不出怪（简单难度只剩这一招时也不会无限堆积）
    fireSkill(boss, 0, player, game);
    for (const w of warns.splice(0)) w.onDone();
    assert.equal(game.enemies.length, 6, '满员时不再孵化');
    // 被食腐吃掉一只后只补 1 只
    game.enemies[0].alive = false;
    fireSkill(boss, 0, player, game);
    for (const w of warns.splice(0)) w.onDone();
    assert.equal(game.enemies.length, 7);
    assert.equal(game.enemies.filter(e => e.alive).length, 6, '补到上限为止');
});

test('食腐:首次10秒吞噬300内一只小怪回5%血,此后每14秒;无可吞目标不回血', () => {
    const game = makeMockGame({ _chapter: 5, enemies: [] });
    const boss = makeCh1Boss(game);
    const player = makePlayer({ x: 640, y: 700 });
    boss.hp = 1500;
    const brood = { x: 700, y: 300, alive: true, hp: 225 };
    game.enemies.push(brood);
    chapterBossPassives(boss, 9.9, player, game);
    assert.equal(boss.hp, 1500, '首次进食在 10 秒');
    assert.equal(brood.alive, true);
    chapterBossPassives(boss, 0.2, player, game);
    assert.equal(brood.alive, false, '腐肉被直接消化');
    near(boss.hp, 1500 + boss.maxHp * 0.05, 1e-6, '进食回复 5% 最大血');
    boss.hp = 1000;
    chapterBossPassives(boss, 14.1, player, game);
    assert.equal(boss.hp, 1000, '300 内无小怪时不回血');
    // 300 外的小怪吃不到
    const far = { x: 100, y: 324, alive: true, hp: 225 };
    game.enemies.push(far);
    chapterBossPassives(boss, 14.1, player, game);
    assert.equal(far.alive, true, '300 外的腐肉不会被吞');
    assert.equal(boss.hp, 1000);
});

test('酸雨弹幕:分波落雨,每波以玩家(按移速前探)为心横排3发,直伤走Boss乘区', () => {
    const throws = [];
    const game = makeMockGame({
        _chapter: 5,
        spawnEnemyAcidHazard(...args) { throws.push(args); },
    });
    const boss = makeCh1Boss(game);
    const player = makePlayer({ x: 300, y: 500 });
    fireSkill(boss, 1, player, game);
    assert.equal(boss.docSkillName, '酸雨弹幕');
    assert.equal(throws.length, 0, '施放当帧不落雨');
    // 第 1 波：玩家静止 → 横排以玩家为心、垂直于领主→玩家连线
    chapterBossPassives(boss, 0.02, player, game);
    assert.equal(throws.length, 3, '每波 3 发');
    const centers = throws.map(t => [t[2], t[3]]);
    const dCenter = Math.hypot(centers[1][0] - player.x, centers[1][1] - player.y);
    near(dCenter, 0, 1e-6, '静止玩家的雨幕中心');
    near(Math.hypot(centers[0][0] - player.x, centers[0][1] - player.y), 80, 1e-6, '侧翼落点间距 80');
    near(Math.hypot(centers[2][0] - player.x, centers[2][1] - player.y), 80, 1e-6, '侧翼落点间距 80');
    near(Math.hypot(centers[0][0] - centers[2][0], centers[0][1] - centers[2][1]), 160, 1e-6, '三点共线');
    for (const t of throws) {
        near(t[4].hitDamage, boss.damage * 0.15, 1e-9, '落地直伤 = 表伤 ×0.15（原为固定 4 点）');
        assert.equal(t[0], boss.x, '酸囊从领主位置抛出');
    }
    // 第 2 波：玩家沿 +x 匀速移动 → 雨幕前探到前进路上（0.7s × 300px/s ≈ 210px，上限 220）
    throws.length = 0;
    for (let i = 0; i < 9; i++) { player.x += 300 * 0.05; chapterBossPassives(boss, 0.05, player, game); }
    assert.equal(throws.length, 3, '波间隔 0.45s 后落第二波');
    const lead = throws[1][2] - player.x;
    assert.ok(lead > 190 && lead <= 220 + 1e-6, `移动玩家的雨幕应前探（实际前探 ${lead.toFixed(1)}px）`);
    near(throws[1][3], player.y, 1e-6, '沿 +x 移动时横排垂直于移动方向');
    near(Math.abs(throws[0][3] - throws[2][3]), 160, 1e-6, '横排间距不变');
    // P1 共两波，落完即清（P2 起三波见下一用例）
    for (let i = 0; i < 20; i++) { player.x += 300 * 0.05; chapterBossPassives(boss, 0.05, player, game); }
    assert.equal(throws.length, 3, 'P1 酸雨共两波');
    assert.equal(boss._rain, null);
});

test('酸雨弹幕:P2起三波', () => {
    const throws = [];
    const game = makeMockGame({ _chapter: 5, spawnEnemyAcidHazard() { throws.push(1); } });
    const boss = makeCh1Boss(game);
    const player = makePlayer({ x: 300, y: 500 });
    boss.phase = 2;
    fireSkill(boss, 1, player, game);
    for (let i = 0; i < 20; i++) chapterBossPassives(boss, 0.05, player, game);
    assert.equal(throws.length, 9, 'P2 酸雨三波 × 3 发');
    assert.equal(boss._rain, null, '落完即清');
});

test('蛮牛冲撞:走廊锁定点贯穿到边界,冲撞撞到玩家只结算一次0.5×伤害,收势发环形碎石', () => {
    const hits = [];
    const game = makeMockGame({ _chapter: 5 });
    const boss = makeCh1Boss(game);
    boss.x = 100; boss.y = 324;
    const player = makePlayer({ x: 300, y: 324, takeDamage(d) { hits.push(d); } });
    boss.phase = 2;
    fireSkill(boss, 2, player, game);
    assert.equal(boss.docSkillName, '蛮牛冲撞');
    assert.ok(boss.chargeWindup > 0, '先蓄力');
    assert.equal(boss.chargeTargetX, CANVAS_W - boss.radius, '走廊锁定点止于边界');
    assert.equal(boss.chargeTargetY, player.y, '走廊方向锁定玩家');
    boss.update(boss.chargeWindupMax + 0.01, player, game);
    assert.equal(boss.isCharging, true, '蓄力结束后进入冲锋');
    near(Math.hypot(boss._chargeVx, boss._chargeVy), boss.speed * boss.chargeSpeedMult, 1e-9,
        `冲锋速度 = 移速 ×${boss.chargeSpeedMult}（旧值 ×3 慢于玩家）`);
    assert.ok(Math.hypot(boss._chargeVx, boss._chargeVy) >= 280, '冲锋速度不低于玩家基础移速档');
    // 玩家站在走廊里：被撞一次（0.5×），持续重叠不重复结算
    let frames = 0;
    while (hits.length === 0 && frames++ < 30) boss.update(0.05, player, game);
    assert.equal(hits.length, 1, '冲撞途中撞到玩家');
    near(hits[0], boss.damage * 0.5, 1e-9, '撞击伤害 0.5×');
    assert.ok(player.x > 300, '撞击把玩家沿冲向推开');
    for (let i = 0; i < 3; i++) boss.update(0.05, player, game);
    assert.equal(hits.length, 1, '同一次冲锋只结算一次撞击');
    player.y = 60; // 撤离走廊
    for (let i = 0; i < 40 && boss.isCharging; i++) boss.update(0.05, player, game);
    assert.equal(boss.isCharging, false, '冲锋到时收势');
    const rocks = game.enemyBullets.filter(b => b.enemyFx === 'gear');
    assert.equal(rocks.length, 8, 'P2 收势 8 向碎石环');
    for (const b of rocks) near(b.damage, boss.damage * 0.4, 1e-9, '碎石 0.4×');
    assert.equal(boss._rockBurstPending, false, '碎石标记已清');
    // P3 收势 12 向；正在冲锋时再次选中则本轮空放（不留残留标记）
    const boss3 = makeCh1Boss(game);
    boss3.x = 100; boss3.phase = 3; boss3._chapterFinalUsed = true;
    fireSkill(boss3, 2, player, game);
    boss3.update(boss3.chargeWindupMax + 0.01, player, game);
    for (let i = 0; i < 40 && boss3.isCharging; i++) boss3.update(0.05, player, game);
    assert.equal(game.enemyBullets.filter(b => b.enemyFx === 'gear').length - rocks.length, 12, 'P3 收势 12 向');
    boss3.isCharging = true;
    boss3._rockBurstPending = false;
    fireSkill(boss3, 2, player, game);
    assert.equal(boss3._rockBurstPending, false, '冲锋中再次选中不留碎石标记');
});

test('尸潮共振:三道环带预警(环带=判定)+点燃场上腐肉(爆伤走领主乘区)+环绕玩家唤出5只自爆腐肉', () => {
    const rings = [];
    const warns = [];
    const spawned = [];
    const game = makeMockGame({
        _chapter: 5, enemies: [],
        spawnWarnRing(x, y, r, band, delay, color, onDone) { rings.push({ x, y, r, band, delay, onDone }); },
        spawnWarnCircle(x, y, r, delay, color, onDone) { warns.push({ x, y, r, delay, onDone }); },
        spawnEnemy(type, x, y) { const e = { type, x, y, maxHp: 150, hp: 150 }; spawned.push(e); return e; },
        particles: {},
    });
    const boss = makeCh1Boss(game);
    boss.x = 200;
    const player = makePlayer({ x: 640, y: 324 });
    const guard = { x: 260, y: 260, alive: true, hp: 225, broodGuard: boss };
    const mini = { x: 280, y: 300, alive: true, hp: 1000, isMiniBoss: true };
    game.enemies.push(guard, boss, mini);
    boss.phase = 3;
    fireSkill(boss, 3, player, game);
    assert.equal(boss.docSkillName, '尸潮共振');
    // ① 环带预警：三道由内向外，环心取施法点
    assert.deepEqual(rings.map(r => r.r), [150, 240, 330]);
    assert.deepEqual(rings.map(r => Math.round(r.delay * 1000) / 1000), [1.2, 1.5, 1.8], '三道环由内向外依次结算');
    for (const r of rings) {
        assert.equal(r.band, 22, '环带半宽 = 判定半宽');
        assert.equal(r.x, 200); assert.equal(r.y, 324);
    }
    // 环带判定：环上扣血、环间空隙与环心安全
    const hp0 = player.hp;
    player.x = 200 + 150; player.y = 324;
    rings[0].onDone();
    near(hp0 - player.hp, boss.damage * 0.6, 1e-9, '环上 0.6×');
    player.x = 200 + 195;
    rings[1].onDone();
    assert.equal(player.hp, hp0 - boss.damage * 0.6, '环间空隙安全');
    player.x = 200; player.y = 324;
    rings[2].onDone();
    assert.equal(player.hp, hp0 - boss.damage * 0.6, '环心安全');
    // ② 场上腐肉被点燃：爆伤取领主 0.6×，小 Boss 不受影响
    assert.equal(guard.blastCountdown, 1.2);
    near(guard._blastDmg, boss.damage * 0.6, 1e-9, '引爆爆伤走领主乘区（原为小怪自身攻击力）');
    assert.equal(guard.broodGuard, null, '点燃后不再驻守');
    assert.equal(mini.blastCountdown, undefined, '小 Boss 不被点燃');
    assert.equal(boss.blastCountdown, 0, '领主自身不被点燃');
    // ③ 尸潮：环绕玩家 5 处孵化圈，出土即点燃、不驻守
    assert.equal(warns.length, 5);
    for (const w of warns) {
        near(Math.hypot(w.x - 640, w.y - 324), 210, 1e-6, '尸潮落点距玩家 210（> 爆心 92+玩家半径）');
        assert.equal(w.delay, 0.6);
    }
    for (const w of warns) w.onDone();
    assert.equal(spawned.length, 5);
    for (const e of spawned) {
        assert.equal(e.type, 'rust_biter');
        assert.equal(e.blastCountdown, 1.2, '出土即点燃');
        near(e._blastDmg, boss.damage * 0.6, 1e-9);
        assert.ok(!e.broodGuard, '尸潮腐肉是炸弹，不驻守');
    }
});

test('被点燃单位爆伤取领主设定值,未设定仍按自身攻击力(熔爆蜱)', () => {
    const hits = [];
    const game = makeMockGame({ _chapter: 5 });
    const player = makePlayer({ x: 600, y: 300, takeDamage(d) { hits.push(d); } });
    const e = new EnemyBase();
    e.init('rust_biter', 15, game);
    e.x = 600; e.y = 300;
    e.blastCountdown = 0.2; e.blastCountdownMax = 0.2; e._blastDmg = 25.2;
    e.update(0.3, player, game);
    assert.equal(hits.length, 1);
    near(hits[0], 25.2, 1e-9, '引信爆伤取 _blastDmg');
    assert.equal(e.alive, false, '爆后死亡');
    const tick = new EnemyBase();
    tick.init('blast_tick', 15, game);
    tick.x = 600; tick.y = 300;
    tick.blastCountdown = 0.2; tick.blastCountdownMax = 0.2;
    tick.update(0.3, player, game);
    near(hits[1], tick.damage, 1e-9, '熔爆蜱仍按自身攻击力');
});

test('腐肉护卫:玩家远时驻守领主身后,贴近才转仇恨,领主死亡后解除驻守', () => {
    const game = makeMockGame({ _chapter: 5 });
    const lord = { x: 600, y: 300, alive: true };
    const player = makePlayer({ x: 600, y: 900 }); // 玩家在领主下方远处 → 身后 = 上方
    const e = new EnemyBase();
    e.init('rust_biter', 15, game);
    e.x = 600; e.y = 300; e.broodGuard = lord; e.broodSlot = 1;
    for (let i = 0; i < 40; i++) e.update(0.05, player, game);
    assert.ok(e.y < lord.y, '腐肉驻守在领主背后，不奔向远处的玩家');
    near(Math.hypot(e.x - lord.x, e.y - lord.y), 115, 14, '驻守半径 115');
    assert.equal(e.attackWindup, 0, '玩家不在近战范围不出手');
    // 对照：无驻守的锈齿扑兵直奔玩家
    const wild = new EnemyBase();
    wild.init('rust_biter', 15, game);
    wild.x = 600; wild.y = 300;
    for (let i = 0; i < 10; i++) wild.update(0.05, player, game);
    assert.ok(wild.y > 300, '野生锈齿扑兵直奔玩家');
    // 玩家贴近（≤190）→ 转仇恨扑向玩家
    player.x = e.x; player.y = e.y + 150;
    const y0 = e.y;
    for (let i = 0; i < 10; i++) e.update(0.05, player, game);
    assert.ok(e.y > y0, '玩家贴近后转仇恨');
    // 玩家拉开距离 → 回到驻守位
    player.x = 600; player.y = 900;
    for (let i = 0; i < 40; i++) e.update(0.05, player, game);
    assert.ok(e.y < lord.y, '玩家远离后回到领主身后');
    // 领主死亡 → 解除驻守，恢复普通追击
    lord.alive = false;
    for (let i = 0; i < 10; i++) e.update(0.05, player, game);
    assert.equal(e.broodGuard, null, '领主死亡即解除驻守');
    const y1 = e.y;
    for (let i = 0; i < 10; i++) e.update(0.05, player, game);
    assert.ok(e.y > y1, '解除后恢复追击玩家');
});

test('章节Boss调度器按技能签名键发签名粒子:腐肉孵化=summon,尸潮共振=skill2,蛮牛冲撞随冲锋发charge', () => {
    const signs = [];
    const game = makeMockGame({
        _chapter: 5,
        particles: { enemySignature(unit, key) { signs.push(`${unit}:${key}`); } },
    });
    const player = makePlayer({ x: 640, y: 700 });
    const boss = makeCh1Boss(game);
    boss.phase = 2;
    fireSkill(boss, 0, player, game);
    assert.equal(signs.pop(), 'boss_ch1:summon', '腐肉孵化走召唤签名');
    fireSkill(boss, 1, player, game);
    assert.equal(signs.pop(), 'boss_ch1:skill1', '酸雨弹幕走默认施法签名');
    fireSkill(boss, 2, player, game);
    assert.equal(signs.pop(), 'boss_ch1:charge', '蛮牛冲撞的签名随冲锋发出');
    fireSkill(boss, 3, player, game);
    assert.equal(signs.pop(), 'boss_ch1:skill2', '尸潮共振走专属终技签名');
});

test('源码门禁:GameManager 环带预警 warn_ring 的生成、到期回调与环带绘制', () => {
    assert.match(gameSource, /spawnWarnRing\(x: number, y: number, r: number, bandWidth: number, delay: number, color = '#ff5544', onDone\?: \(\) => void\): void/);
    assert.match(gameSource, /kind: 'warn_ring', fromX: x, fromY: y, x, y, r,/);
    assert.match(gameSource, /band: bandWidth, color, onDone,/);
    // 到期处理与圆圈/射线预警同一条分支：先移除再执行回调
    assert.match(gameSource, /z\.kind === 'warn_circle' \|\| z\.kind === 'warn_line' \|\| z\.kind === 'warn_ring'/);
    // 绘制：环身宽度 = 2×band，只描环不填环心（旧版三环波用实心大圆，预警与判定不符）
    assert.match(gameSource, /g\.lineWidth = band \* 2;\s*g\.circle\(zx, zy, z\.r\); g\.stroke\(\);/);
    // 引信爆心圈不再限定熔爆蜱：被尸潮共振点燃的腐肉同样显示 92 半径
    assert.match(gameSource, /\} else if \(e\.blastCountdown > 0\) \{/);
});
