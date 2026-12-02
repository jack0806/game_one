'use strict';
// 兑换台「战术扩容」（2026-11-24）行为单测：
// 核心币商店的兑换台新增配方——消耗 不屈徽记+熔火核心 各1，
// 技能格 5→6（跨局永久，只能兑换一次；失败原子回滚不扣材料）
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const cc = require('cc');
const { SaveSystem } = require('../dist/systems/SaveSystem');
const { AugmentManager } = require('../dist/systems/AugmentManager');
const { RECIPES, recipeCostMet, recipeConsume } = require('../dist/data/DropDB');

function freshProfile() {
    cc.sys.localStorage._clear();
    SaveSystem.resetCache();
}

// 不在 AUGMENT_DB 里的 mock 技能卡：equip 直接采用传入定义，无词条副作用
function mockSkillCard(id) {
    return { id, name: `mock_${id}`, category: '技能', rarity: 'silver',
        prices: [10], descAt: () => 'x', level: 1 };
}

test('兑换第6格:材料齐→双扣+置永久标志+二次兑换被拒', () => {
    freshProfile();
    SaveSystem.addMaterial('core_revive', 1);   // 不屈徽记
    SaveSystem.addMaterial('core_reforge', 1);  // 熔火核心
    assert.equal(SaveSystem.isAugSlotExchanged(), false, '初始未兑换');
    assert.equal(SaveSystem.exchangeAugSlot(), true, '材料齐应兑换成功');
    assert.equal(SaveSystem.materialCount('core_revive'), 0, '不屈徽记被消耗');
    assert.equal(SaveSystem.materialCount('core_reforge'), 0, '熔火核心被消耗');
    assert.equal(SaveSystem.isAugSlotExchanged(), true, '兑换标志永久记录');
    // 只能兑换一次：补足材料后再试也被拒
    SaveSystem.addMaterial('core_revive', 1);
    SaveSystem.addMaterial('core_reforge', 1);
    assert.equal(SaveSystem.exchangeAugSlot(), false, '已兑换过不可重复');
    assert.equal(SaveSystem.materialCount('core_revive'), 1, '重复兑换不扣材料');
});

test('兑换第6格:缺熔火核心→失败且不屈徽记不被扣(原子回滚)', () => {
    freshProfile();
    SaveSystem.addMaterial('core_revive', 1);
    assert.equal(SaveSystem.exchangeAugSlot(), false, '缺熔火核心应失败');
    assert.equal(SaveSystem.materialCount('core_revive'), 1, '先扣的徽记整体回滚');
    assert.equal(SaveSystem.isAugSlotExchanged(), false, '失败不置标志');
});

test('兑换第6格:缺不屈徽记→失败不扣熔火核心', () => {
    freshProfile();
    SaveSystem.addMaterial('core_reforge', 2);
    assert.equal(SaveSystem.exchangeAugSlot(), false, '缺不屈徽记应失败');
    assert.equal(SaveSystem.materialCount('core_reforge'), 2, '熔火核心不被扣');
});

test('技能格上限:reset默认5格,提到6后可装第6个技能', () => {
    const mgr = new AugmentManager();
    mgr.reset();
    assert.equal(mgr.maxSlots, 5, '默认5格');
    const p = { stats: {} };
    for (let i = 0; i < 5; i++) {
        assert.equal(mgr.equip(mockSkillCard(`sk${i}`), p, {}), true, `第${i + 1}个技能应可装`);
    }
    assert.equal(mgr.equip(mockSkillCard('sk5'), p, {}), false, '5格满后第6个被拒');
    mgr.maxSlots = 6; // 兑换·第6格生效（GameManager 开局注入 / 商店兑换即时生效）
    assert.equal(mgr.equip(mockSkillCard('sk5'), p, {}), true, '6格下第6个技能可装');
    assert.equal(mgr.active.length, 6);
});

test('兑换台配方:战术扩容=不屈徽记+熔火核心各1,免手续费,产出augSlot', () => {
    const r = RECIPES.find(x => x.id === 'r_augslot');
    assert.ok(r, '兑换台应有战术扩容配方');
    assert.deepEqual(r.cost, { core_revive: 1, core_reforge: 1 }, '消耗不屈徽记+熔火核心各1');
    assert.equal(r.coins, 0, '无核心币手续费');
    assert.equal(r.produce.kind, 'augSlot');
    // 配方判定/扣料走兑换台统一链路
    assert.equal(recipeCostMet(r, { core_revive: 1, core_reforge: 1 }), true, '材料齐满足');
    assert.equal(recipeCostMet(r, { core_revive: 1 }), false, '缺熔火核心不满足');
    const mats = { core_revive: 1, core_reforge: 2 };
    assert.equal(recipeConsume(r, mats), true);
    assert.deepEqual(mats, { core_revive: 0, core_reforge: 1 }, '兑换恰好各扣1');
});

test('海克斯商店UI:不再有兑换按钮,持有条格数动态显示(源断言)', () => {
    const ui = fs.readFileSync(path.join(__dirname, '../../assets/scripts/ui/AugSelectUI.ts'), 'utf8');
    assert.doesNotMatch(ui, /兑换 第6格/, '兑换入口已迁至兑换台');
    assert.doesNotMatch(ui, /exchangeState\?/, '商店ctx不再暴露兑换');
    assert.match(ui, /slotCap\?\(\): number/, 'ctx 仍暴露技能格上限');
    const bar = fs.readFileSync(path.join(__dirname, '../../assets/scripts/ui/OwnedAugmentBar.ts'), 'utf8');
    assert.match(bar, /\$\{skills\.length\}\/\$\{cap\} 格/, '构筑栏格数动态显示');
});

test('兑换台UI:战术扩容接线与一次性灰显(源断言)', () => {
    const depot = fs.readFileSync(path.join(__dirname, '../../assets/scripts/ui/DepotUI.ts'), 'utf8');
    assert.match(depot, /augSlotDone/, '已兑换的战术扩容灰显');
    assert.match(depot, /SaveSystem\.markAugSlotExchanged\(\)/, '兑换产出落永久标志');
    assert.match(depot, /技能格已扩容至 6/, '重复兑换被拦截');
});

test('GameManager:正式局开局按兑换档位注入6格(源断言)', () => {
    const gm = fs.readFileSync(path.join(__dirname, '../../assets/scripts/core/GameManager.ts'), 'utf8');
    assert.match(gm, /if \(SaveSystem\.isAugSlotExchanged\(\)\) this\._augMgr\.maxSlots = 6/,
        '开局注入6格');
    assert.doesNotMatch(gm, /exchange: \(\) => \{/, '商店上下文不再实现兑换');
});
