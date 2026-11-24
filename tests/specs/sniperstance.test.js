'use strict';
// 冰霜狙击手被动重做（2026-11-24）行为单测：
// 一·狙击枪：攻×1.2/暴伤150%/暴击+25%/攻速上限0.85
// 二·攻速转化：额外攻速 0.8:1 转攻击力、另 0.2 归攻速（到 0.85 后遗失）
// 三·冻结要害：冻结中敌人伤害×2.5（保留）
const test = require('node:test');
const assert = require('node:assert/strict');
const { CHARACTERS } = require('../dist/data/CharacterDB');
const { PlayerController } = require('../dist/entities/PlayerController');
const { Rng } = require('../dist/core/MathUtils');
const { makeMockGame, makePlayer } = require('./mockGame');

// headless 构造真实 PlayerController（不触渲染路径），
// _baseAtkSpd 按 init 同口径补：词条/装备介入前的面板攻速
function makeSniper() {
    const p = new PlayerController();
    p.stats = { ...CHARACTERS.liana.stats };
    CHARACTERS.liana.passive(p, makeMockGame());
    p._baseAtkSpd = CHARACTERS.liana.stats.attackSpeed;
    return p;
}

test('狙击枪被动:攻×1.2/暴伤150%/暴击+25%/标记置位(冻结与穿甲弹保留)', () => {
    const liana = CHARACTERS.liana;
    assert.match(liana.desc, /攻速上限0\.85/, '角色描述应注明攻速上限');
    const p = makePlayer({ stats: { ...liana.stats } });
    liana.passive(p, makeMockGame());
    assert.equal(p.stats.damage, 144, '基础120×1.2');
    assert.equal(p.stats.critDmg, 1.5, '暴击伤害150%');
    assert.equal(p.stats.critRate, 0.40, '基础0.15+额外0.25');
    assert.equal(p.stats.sniperStance, true, '狙击枪标记置位');
    assert.equal(p.stats.freezeBonus, 2.5, '被动三·冻结要害保留');
    assert.equal(p.stats.apRounds, true, '穿甲弹被动保留');
});

test('攻速转化:无额外攻速时攻速与伤害均不变', () => {
    const p = makeSniper();
    assert.equal(p.getAtkSpd(), 0.5, '面板攻速0.5不受转换影响');
    assert.equal(p.getDamage(makeMockGame()), 144, '伤害=120×1.2无额外乘区');
});

test('攻速转化:词条/装备攻速+100%→攻速仅+20%、攻击×1.8', () => {
    const p = makeSniper();
    p.stats.attackSpeed *= 2; // 词条swapFactor/装备haste均直接乘基础攻速
    assert.ok(Math.abs(p.getAtkSpd() - 0.6) < 1e-9, '0.5+额外0.5×0.2=0.6');
    assert.ok(Math.abs(p.getDamage(makeMockGame()) - 144 * 1.8) < 1e-9, '144×(1+0.5/0.5×0.8)');
});

test('攻速转化:buff攻速乘区同样计入额外攻速', () => {
    const p = makeSniper();
    p.applyBuff('test_haste', 5, { atkSpd: 2 }); // ×2 → 额外攻速0.5
    assert.ok(Math.abs(p.getAtkSpd() - 0.6) < 1e-9, 'buff路径同样只留20%');
    assert.ok(Math.abs(p.getDamage(makeMockGame()) - 144 * 1.8) < 1e-9, 'buff路径同样×1.8');
});

test('攻速转化:攻速封顶0.85,到顶后0.2遗失但0.8转攻击仍按全额生效', () => {
    const p = makeSniper();
    // 额外攻速1.75 → 0.2份=0.35，恰好顶到0.85
    p.stats.attackSpeed = 0.5 * 4.5;
    assert.ok(Math.abs(p.getAtkSpd() - 0.85) < 1e-9, '0.5+1.75×0.2=0.85');
    // 继续堆：攻速停在0.85（0.2份溢出遗失），攻击力转换不封顶
    p.stats.attackSpeed = 0.5 * 10;
    assert.equal(p.getAtkSpd(), 0.85, '0.2份遗失后攻速不再上涨');
    // 额外攻速比例=(5-0.5)/0.5=9，攻击乘区=1+9×0.8=8.2
    assert.ok(Math.abs(p.getDamage(makeMockGame()) - 144 * (1 + 9 * 0.8)) < 1e-6,
        '0.8份转换不受攻速封顶影响');
});

test('攻速转化:非狙击角色不受封顶与转换影响', () => {
    const p = new PlayerController();
    p.stats = { ...CHARACTERS.kai.stats };
    p._buffs = [];
    const tripled = CHARACTERS.kai.stats.attackSpeed * 3;
    p.stats.attackSpeed = tripled;
    assert.equal(p.getAtkSpd(), tripled, '普通角色攻速无0.85封顶');
    assert.equal(p.getDamage(makeMockGame()), CHARACTERS.kai.stats.damage, '普通角色无0.8攻击力乘区');
});

test('狙击枪:暴击率溢出时仍封顶100%(chance>1恒真)', () => {
    // 满暴击率依旧只有100%：Rng.chance 为 Math.random()<p，p≥1 恒真
    for (let i = 0; i < 300; i++) assert.ok(Rng.chance(1.2), 'p>1 必定命中');
});
