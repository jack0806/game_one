'use strict';
// 天雷金色强化修正（2026-11-24）行为单测：
// 命中附加 5 秒触雷 —— 防御降低 50%（护甲减半参与减伤公式）、
// 受到的伤害额外 25% 以真实伤害结算（基于未减免原始伤害，无视护甲/护盾）
const test = require('node:test');
const assert = require('node:assert/strict');
const { AUGMENT_DB } = require('../dist/data/AugmentDB');
const { EnemyBase } = require('../dist/entities/EnemyBase');
const { makeMockGame, makePlayer } = require('./mockGame');

const HEX25 = AUGMENT_DB.find(a => a.id === 'hex25');

function makeEnemy(type, game) {
    const e = new EnemyBase();
    e.init(type, 1, game);
    e.x = 400; e.y = 300;
    return e;
}

test('天雷保持金色(gold)强化,描述注明触雷效果', () => {
    assert.equal(HEX25.rarity, 'gold', '天雷应为金色强化');
    assert.match(HEX25.descAt(), /触雷 5 秒/);
    assert.match(HEX25.descAt(), /50%/);
    assert.match(HEX25.descAt(), /25%.*真实伤害/);
});

test('天雷命中:雷击点敌人附加5秒触雷标记', () => {
    const game = makeMockGame();
    const e = makeEnemy('grunt', game);
    e.maxHp = 5000; e.hp = 5000; // 拉高血量避免断言途中死亡
    game.enemies = [e];
    const p = makePlayer({});
    // _t 从 5 倒计时，一次大步长直接到点触发
    HEX25.onUpdate(p, 5, game);
    assert.equal(e.thunderMarkT, 5, '被天雷命中应附加5秒触雷');
    assert.equal(HEX25._t, 5, '计时器复位进入下一轮');
});

test('触雷减伤:护甲减半参与减伤公式,并附加25%真伤(基于原始伤害)', () => {
    const game = makeMockGame();
    const e = makeEnemy('grunt', game);
    e.maxHp = 1000; e.hp = 1000; e.armor = 100;
    e.thunderMarkT = 5;
    e.takeDamage(100, null, game);
    // 普通段 100×(1-50/150)=66.67 + 真伤 100×25%=25 → 合计 91.67
    assert.ok(Math.abs((1000 - e.hp) - (100 * (2 / 3) + 25)) < 1e-6,
        `触雷期应按半甲减伤+25%真伤（实际扣${1000 - e.hp}）`);
});

test('无触雷:全额护甲减伤且不附加真伤', () => {
    const game = makeMockGame();
    const e = makeEnemy('grunt', game);
    e.maxHp = 1000; e.hp = 1000; e.armor = 100;
    e.takeDamage(100, null, game);
    assert.ok(Math.abs((1000 - e.hp) - 50) < 1e-6, 'armor100 正常减伤50%');
});

test('触雷随时间递减,到期后恢复全额防御与无真伤', () => {
    const game = makeMockGame();
    const e = makeEnemy('grunt', game);
    e.maxHp = 1000; e.hp = 1000; e.armor = 100;
    e.thunderMarkT = 0.05;
    const player = makePlayer({ x: 900, y: 900 }); // 远离敌人，隔离AI交互
    e.update(0.06, player, game);
    assert.equal(e.thunderMarkT, 0, '触雷到期归零');
    e.takeDamage(100, null, game);
    assert.ok(Math.abs((1000 - e.hp) - 50) < 1e-6, '到期后恢复全额减伤且无真伤段');
});
