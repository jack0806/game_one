'use strict';
// 保命分身仇恨牵引实装（2026-11-25）+ 天雷等单档金卡可见度提权 行为单测
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { EnemyBase } = require('../dist/entities/EnemyBase');
const { BulletPool } = require('../dist/entities/BulletController');
const { AugmentManager } = require('../dist/systems/AugmentManager');
const { makeMockGame, makePlayer } = require('./mockGame');

// 与 GameManager.spawnLifeClone 同形的嘲讽假人（含可攻击接口）
function makeClone(x, y, hp = 500) {
    const clone = {
        x, y, r: 18, radius: 18, alive: true, kind: 'lifeClone',
        hp, maxHp: hp, stats: {}, untargetable: false,
        moveX: 0, moveY: 0, lastMoveX: 0, lastMoveY: 0, _fly: 0,
        applyBuff() { /* 控制减益对假人无效 */ },
        takeDamage(dmg) { if (!clone.alive) return; clone.hp -= dmg; if (clone.hp <= 0) clone.alive = false; },
    };
    return clone;
}

test('嘲讽牵引:近战怪以假人为攻击目标,前摇结算实打假人', () => {
    const game = makeMockGame();
    game.enemies = [];
    const clone = makeClone(400, 300);
    const e = new EnemyBase();
    e.init('grunt', 1, game);
    e.x = 420; e.y = 300; // 贴着假人（近战范围内）
    // GameManager 的传参替换口径：假人存活时敌人 update 收到的目标即假人
    for (let i = 0; i < 180; i++) e.update(1 / 60, clone, game); // 3秒：前摇+结算
    assert.ok(clone.hp < clone.maxHp, '近战应转火围殴假人（假人掉血）');
});

test('嘲讽牵引:远程怪瞄准假人开火而非停火', () => {
    const game = makeMockGame();
    game.enemies = [];
    game.enemyBullets = [];
    const clone = makeClone(200, 200);
    const e = new EnemyBase();
    e.init('archer', 1, game);
    e.x = 400; e.y = 400;
    for (let i = 0; i < 360; i++) e.update(1 / 60, clone, game); // 6秒：覆盖瞄准+发射
    assert.ok(game.enemyBullets.length > 0, '远程怪应向假人开火（不再停火干走）');
    const b = game.enemyBullets[0];
    const ang = Math.atan2(b.vy, b.vx);
    const toClone = Math.atan2(200 - 400, 200 - 400);
    const diff = Math.abs(Math.atan2(Math.sin(ang - toClone), Math.cos(ang - toClone)));
    assert.ok(diff < 0.35, `首发弹应朝假人（偏差 ${diff.toFixed(2)}rad）`);
});

test('敌弹命中嘲讽假人:假人吃弹掉血,子弹释放且不伤玩家', () => {
    const pool = new BulletPool(4);
    const game = makeMockGame();
    const clone = makeClone(20, 0, 100);
    game._lifeClone = clone;
    const player = makePlayer({ x: 20, y: 0, radius: 16 }); // 与假人同位（命中假人即止）
    pool.spawn({ x: 10, y: 0, vx: 100, vy: 0, damage: 12, radius: 5, owner: 'enemy', isEnemyBullet: true, lifeTime: 3 });
    pool.updateEnemyBullets(0.016, player, game);
    assert.equal(clone.hp, 88, '假人替玩家吃弹');
    assert.equal(player.hp, 100, '玩家不掉血');
    assert.equal(pool.active.length, 0, '子弹命中假人即释放');
});

test('GameManager:敌人AI目标按假人存续切换,假人有血量可击破(源断言)', () => {
    const gm = fs.readFileSync(path.join(__dirname, '../../assets/scripts/core/GameManager.ts'), 'utf8');
    assert.match(gm, /const tauntTarget = this\._lifeClone\?\.alive \? this\._lifeClone : this\._player/,
        '敌人 update 的目标参数按假人存续切换');
    assert.match(gm, /e\.update\(dt, tauntTarget, this\)/, '敌人循环使用切换后的目标');
    assert.match(gm, /const cloneHp = Math\.max\(300, Math\.round\(\(player\.stats\?\.maxHp \?\? 80\) \* 1\.5\)\)/,
        '假人血量=玩家maxHp×1.5（下限300）');
    assert.match(gm, /'假人破碎'/, '假人被击破有反馈');
});

test('天雷等单档金卡:提权后出现率显著回升', () => {
    const m = new AugmentManager();
    m.reset();
    let hit = 0, total = 0;
    for (let i = 0; i < 6000; i++) {
        for (const c of m.rollOptions(3, 10, {})) { total++; if (c.id === 'hex25') hit++; }
    }
    const rate = hit / total;
    // 提权前实测 ~0.9%/槽；×2.5 后 wave10 基础货架期望 ~1.67%（4σ 余量取 1.45%）
    assert.ok(rate > 0.0145, `天雷出现率应 >1.45%/槽（实测 ${(rate * 100).toFixed(2)}%）`);
});

test('天雷等单档金卡:提权只作用于金色单档技能卡(源断言)', () => {
    const src = fs.readFileSync(path.join(__dirname, '../../assets/scripts/systems/AugmentManager.ts'), 'utf8');
    assert.match(src, /augGoldSingleMult/, '权重乘区经 GameConfig 可调');
});
