'use strict';
// 玩家正常占位，被围死时幽灵脱困；敌人之间仍保留占位分离。
const test = require('node:test');
const assert = require('node:assert/strict');
const { moveCombatBody, moveEnemyBody, movePlayerCombatBody, contactDistance } = require('../dist/core/CombatCollision');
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

test('英雄持续走向全部敌人：单个敌人正常挡路，可从侧面绕行且不触发幽灵', () => {
    for (const unit of UNIT_CATALOG) {
        const game = makeMockGame(), enemy = createEnemy(unit, game);
        enemy.x = 500; enemy.y = 300;
        const player = new PlayerController();
        player.x = 250; player.y = 300; player.hp = 100;
        player.stats = { speed: 180 };
        game.movePlayerBody = (dx, dy, dt) => movePlayerCombatBody(player, dx, dy, dt, [enemy], free, player.crowdGhost);
        for (let i = 0; i < 240; i++) player.tickMovement(1 / 60, { moveX: 1, moveY: 0 }, game);
        assert.equal(enemy.x, 500, unit.id + '不能被走路推开');
        assert.equal(enemy.y, 300);
        assert.ok(distance(player, enemy) >= contactDistance(player, enemy) - 0.01, unit.id + '正常保持身体间距');
        assert.ok(player.x < enemy.x, unit.id + '单方向顶住敌人不会穿身');
        assert.equal(player.crowdGhost.active, false, unit.id + '侧面可绕行，不算被围');
    }
});

test('高速移动也会被单个首领身体截住，不会跨帧穿透', () => {
    const p = body(100, 300, 16), enemy = body(300, 300, 45);
    enemy.isBoss = true;
    const ghost = { active: false, blockedTime: 0 };
    Object.assign(p, movePlayerCombatBody(p, 700, 0, 1 / 60, [enemy], free, ghost));
    assert.ok(p.x < enemy.x - contactDistance(p, enemy) + 0.01, '停在首领身体外');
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

test('正常接触后仍能后退脱离，不推动挡路敌人', () => {
    const p = body(200, 300, 16), e = body(500, 300);
    const ghost = { active: false, blockedTime: 0 };
    for (let n = 0; n < 120; n++) Object.assign(p, movePlayerCombatBody(p, 3, 0, 1 / 60, [e], free, ghost));
    assert.ok(p.x < e.x, '接触后停下');
    const stopped = p.x;
    Object.assign(p, movePlayerCombatBody(p, -30, 0, 1 / 60, [e], free, ghost));
    assert.equal(p.x, stopped - 30, '后退不受阻挡');
    assert.equal(e.x, 500, '不推动敌人');
});

test('前排占位不被后排推走，后排绕过前排后可接近英雄', () => {
    const p = body(500, 300, 16), front = body(463, 300), rear = body(400, 300);
    for (let n = 0; n < 150; n++) {
        const a = Math.atan2(p.y - rear.y, p.x - rear.x);
        Object.assign(rear, moveEnemyBody(rear, p, [front, rear], Math.cos(a) * 2, Math.sin(a) * 2, free));
        assert.ok(distance(front, rear) >= contactDistance(front, rear) - 0.01, '敌人之间保持分离');
    }
    assert.deepEqual(front, body(463, 300), '前排不被推走');
    assert.equal(p.x, 500, '英雄位置不动');
    assert.ok(distance(p, rear) < 30, '后排绕过前排追到英雄附近');
});

test('死者与飞空首领不阻挡敌人间移动', () => {
    for (const state of [{ dead: true }, { alive: false }, { mechSkyT: 1 }]) {
        const p = body(100, 300, 16), e = { ...body(200, 300, 45), ...state };
        assert.deepEqual(moveCombatBody(p, 250, 0, [e], free), { x: 350, y: 300 });
    }
});

test('六章墙角连续斜向走位共用身体与地形约束', () => {
    const { arenaForChapter } = require('../dist/data/ChapterArenaDB');
    const { safeArenaPoint, moveInArena, isArenaFree } = require('../dist/core/ArenaGeometry');
    for (let chapter = 1; chapter <= 6; chapter++) {
        const arena = arenaForChapter(chapter);
        const e = { ...body(0, 0, 32), ...safeArenaPoint(arena, 300, 420, 32) };
        const p = { ...body(0, 0, 16), ...safeArenaPoint(arena, 450, 420, 16) };
        const start = { ...e }, move = (x, y, dx, dy, r) => moveInArena(arena, x, y, dx, dy, r);
        const ghost = { active: false, blockedTime: 0 };
        for (let n = 0; n < 360; n++) {
            const a = Math.atan2(e.y - p.y, e.x - p.x) + (n < 180 ? 0.35 : -0.35);
            Object.assign(p, movePlayerCombatBody(p, Math.cos(a) * 3, Math.sin(a) * 3, 1 / 60, [e], move, ghost));
            assert.deepEqual(e, start, '敌人不被穿行推动');
            assert.ok(isArenaFree(arena, p.x, p.y, p.radius), '不穿地形');
        }
    }
});

test('GameManager 正常与打击停顿移动共用幽灵脱困入口，脱困不移除敌人', () => {
    const fs = require('node:fs'), path = require('node:path');
    const gm = fs.readFileSync(path.join(__dirname, '../../assets/scripts/core/GameManager.ts'), 'utf8');
    assert.doesNotMatch(gm, /separatePlayerBodies/, '分离机制整体退役');
    assert.doesNotMatch(gm, /crowdEscape/, '被围消散机制退役');
    assert.match(gm, /movePlayerCombatBody\(p, dx, dy, dt, this\._enemies/, '统一传入全部敌人');
    assert.match(gm, /p\.alive && p\.crowdGhost\.active/, '幽灵状态带半透明表现');
});
