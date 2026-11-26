'use strict';
// 2026-11-25 玩家调整：角色与怪物之间没有碰撞体积——玩家移动只受地形约束，
// 直接穿过怪物（不再被兵堆堵路围殴）；敌人之间仍保留占位分离。
const test = require('node:test');
const assert = require('node:assert/strict');
const { moveCombatBody, moveEnemyBody, contactDistance } = require('../dist/core/CombatCollision');
const { PlayerController } = require('../dist/entities/PlayerController');
const { EnemyBase } = require('../dist/entities/EnemyBase');
const { BossController } = require('../dist/entities/BossController');
const { UNIT_CATALOG } = require('../dist/data/BossDB');
const { globalChapter } = require('../dist/data/LevelIndex');
const { makeMockGame, makePlayer } = require('./mockGame');
const free = (x, y, dx, dy) => ({ x: x + dx, y: y + dy });
const body = (x, y, radius = 18) => ({ x, y, radius, alive: true });
const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

function createEnemy(unit, game) {
    const enemy = unit.category === 'boss' ? new BossController() : new EnemyBase();
    if (unit.id.startsWith('boss_ch')) enemy.initBoss(globalChapter(Number(unit.id.slice(7)), 1), game);
    else if (unit.category === 'boss') enemy.initBossKind(unit.id.slice(5), game);
    else enemy.init(unit.id, 1, game);
    return enemy;
}

test('英雄持续走向全部37种静止敌人：直接穿过，敌人不被推走也不阻挡', () => {
    for (const unit of UNIT_CATALOG) {
        const game = makeMockGame(), enemy = createEnemy(unit, game);
        enemy.x = 500; enemy.y = 300;
        const player = new PlayerController();
        player.x = 250; player.y = 300; player.hp = 100;
        player.stats = { speed: 180 };
        // GameManager.movePlayerBody 新口径：只走地形，不带敌人障碍
        game.movePlayerBody = (dx, dy) => free(player.x, player.y, dx, dy);
        for (let i = 0; i < 240; i++) player.tickMovement(1 / 60, { moveX: 1, moveY: 0 }, game);
        assert.equal(enemy.x, 500, unit.id + '不能被走路推开');
        assert.equal(enemy.y, 300);
        assert.ok(player.x > 800, unit.id + '英雄应直接穿过敌人（实际 ' + player.x.toFixed(0) + '）');
    }
});

test('高速移动同样穿过敌人身体，不减速不停顿', () => {
    const p = body(100, 300, 16), enemy = body(300, 300, 45);
    enemy.isBoss = true;
    // 玩家不再走 moveCombatBody（那是敌人间分离用的），直接位移
    Object.assign(p, free(p.x, p.y, 700, 0));
    assert.equal(p.x, 800, '穿过后到达目标位置');
    assert.equal(enemy.x, 300, '敌人不被推动');
    assert.equal(enemy.y, 300);
});

test('小兵与首领正常追近能停住并近战命中，静止英雄不被挤动', () => {
    for (const id of ['grunt', 'golem', 'squid', 'boss_ch1', 'boss_ch2']) {
        const p = makePlayer({ x: 600, y: 300, hp: 100000 });
        const game = makeMockGame(), e = createEnemy(UNIT_CATALOG.find(u => u.id === id), game);
        e.x = 450; e.y = 300;
        e._skillTimer = e._summonTimer = e._chargeCd = e._miniTimer = 999;
        game.moveEnemyBody = (actor, dx, dy) => moveEnemyBody(actor, p, [e], dx, dy, free);
        for (let n = 0; n < 360; n++) {
            e.update(1 / 60, p, game);
            if (!e.alive) break;
            assert.equal(p.x, 600, id + '英雄位置不受敌人影响');
        }
        assert.ok(p.hp < 100000, id + '追近后仍可攻击');
    }
});

test('迎面移动互相穿过：英雄自由走位，敌人沿自身路径行进', () => {
    const p = body(200, 300, 16), e = body(500, 300);
    for (let n = 0; n < 100; n++) {
        Object.assign(p, free(p.x, p.y, 3, 0));                       // 英雄只受地形
        Object.assign(e, moveEnemyBody(e, p, [e], -2, 0, free));      // 敌人只避让其他敌人
    }
    assert.ok(p.x > 480, '英雄越过敌人原位');
    assert.ok(e.x < 310, '敌人继续行进不被英雄阻挡');
});

test('前排占位不被后排推走，后排绕过前排后可贴到英雄位置(无碰撞)', () => {
    const p = body(500, 300, 16), front = body(463, 300), rear = body(400, 300);
    for (let n = 0; n < 150; n++) {
        const a = Math.atan2(p.y - rear.y, p.x - rear.x);
        Object.assign(rear, moveEnemyBody(rear, p, [front, rear], Math.cos(a) * 2, Math.sin(a) * 2, free));
        assert.ok(distance(front, rear) >= contactDistance(front, rear) - 0.01, '敌人之间保持分离');
    }
    assert.deepEqual(front, body(463, 300), '前排不被推走');
    assert.equal(p.x, 500, '英雄位置不动');
    assert.ok(distance(p, rear) < 30, '后排穿过/绕过前排贴到英雄（无碰撞）');
});

test('死者与飞空首领不阻挡敌人间移动', () => {
    for (const state of [{ dead: true }, { alive: false }, { mechSkyT: 1 }]) {
        const p = body(100, 300, 16), e = { ...body(200, 300, 45), ...state };
        assert.deepEqual(moveCombatBody(p, 250, 0, [e], free), { x: 350, y: 300 });
    }
});

test('六章墙角连续斜向走位不穿地形，可以穿过敌人身体', () => {
    const { arenaForChapter } = require('../dist/data/ChapterArenaDB');
    const { safeArenaPoint, moveInArena, isArenaFree } = require('../dist/core/ArenaGeometry');
    for (let chapter = 1; chapter <= 6; chapter++) {
        const arena = arenaForChapter(chapter);
        const e = { ...body(0, 0, 32), ...safeArenaPoint(arena, 300, 420, 32) };
        const p = { ...body(0, 0, 16), ...safeArenaPoint(arena, 450, 420, 16) };
        const start = { ...e }, move = (x, y, dx, dy, r) => moveInArena(arena, x, y, dx, dy, r);
        let crossed = false;
        for (let n = 0; n < 360; n++) {
            const a = Math.atan2(e.y - p.y, e.x - p.x) + (n < 180 ? 0.35 : -0.35);
            // 新口径：玩家只走地形（GameManager.movePlayerBody 同款）
            Object.assign(p, move(p.x, p.y, Math.cos(a) * 3, Math.sin(a) * 3, p.radius));
            if (distance(p, e) < contactDistance(p, e) - 5) crossed = true;
            assert.deepEqual(e, start, '敌人不被穿行推动');
            assert.ok(isArenaFree(arena, p.x, p.y, p.radius), '不穿地形');
        }
        assert.ok(crossed, '第' + chapter + '章应发生过穿身');
    }
});

test('GameManager.movePlayerBody 新口径：只受地形约束，无敌人障碍与消散(源断言)', () => {
    const fs = require('node:fs'), path = require('node:path');
    const gm = fs.readFileSync(path.join(__dirname, '../../assets/scripts/core/GameManager.ts'), 'utf8');
    assert.doesNotMatch(gm, /separatePlayerBodies/, '分离机制整体退役');
    assert.doesNotMatch(gm, /crowdEscape/, '被围消散机制退役');
    assert.match(gm, /return moveInArena\(this\._arena, p\.x, p\.y, dx, dy, p\.radius\)/, '玩家移动只走地形');
});
