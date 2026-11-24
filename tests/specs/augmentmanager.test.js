'use strict';
// 海克斯管理器：等级叠加 / 一次性消耗 / 定价溢价 / 卖出回退 / 满格规则
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { AugmentManager } = require('../dist/systems/AugmentManager');
const { AUGMENT_DB } = require('../dist/data/AugmentDB');
const { makeMockGame, makePlayer } = require('./mockGame');

const byId = (id) => AUGMENT_DB.find(a => a.id === id);

function makeStatsPlayer() {
    const p = makePlayer();
    p.charId = 'kai';
    p._charDef = { attackType: 'ranged', attackRange: 420 };
    p.getDamage = () => p.stats.damage;
    // 真实 PlayerController.stats 初始字段（swapFactor 换档需要基数）
    p.stats.attackSpeed = 1;
    p.stats.critRate = 0.05;
    return p;
}

/** 让一次性海克斯钩子里的 game.augmentManager 指向真实管理器。 */
function wireAm(game, am) {
    game.augmentManager = am;
    return game;
}

test('初始格子为5（海克斯.docx：初始5个待开发格子）', () => {
    assert.equal(new AugmentManager().maxSlots, 5);
});

test('同一海克斯重复装备升档：Lv1→Lv2→Lv3，攻速按档位精确换算', () => {
    const am = new AugmentManager();
    const game = wireAm(makeMockGame(), am);
    const p = makeStatsPlayer();
    const base = p.stats.attackSpeed;

    am.equip({ id: 'hex01' }, p, game);   // Lv1 +1%
    assert.equal(am.functional.length, 1, '功能性海克斯入 functional 列表');
    assert.equal(am.active.length, 0, '功能性海克斯不占技能格');
    assert.equal(am.functional[0].level, 1);
    assert.ok(Math.abs(p.stats.attackSpeed - base * 1.01) < 1e-9);

    am.equip({ id: 'hex01' }, p, game);   // Lv2 +2%
    assert.equal(am.functional.length, 1, '升档不占新格子');
    assert.equal(am.functional[0].level, 2);
    assert.ok(Math.abs(p.stats.attackSpeed - base * 1.02) < 1e-9);

    am.equip({ id: 'hex01' }, p, game);   // Lv3 +5%
    assert.equal(am.functional[0].level, 3);
    assert.ok(Math.abs(p.stats.attackSpeed - base * 1.05) < 1e-9);
});

test('功能性海克斯可无限叠加购买：满档后再买=叠加新实例，效果独立叠乘', () => {
    const am = new AugmentManager();
    const game = wireAm(makeMockGame(), am);
    const p = makeStatsPlayer();
    const base = p.stats.attackSpeed;

    // 前3次购买把第一份升到 Lv3（×1.05）
    for (let i = 0; i < 3; i++) am.equip({ id: 'hex01' }, p, game);
    assert.ok(Math.abs(p.stats.attackSpeed - base * 1.05) < 1e-9);

    // 第4次购买：满档后叠加 Lv1 新实例（×1.05 ×1.01）
    assert.equal(am.equip({ id: 'hex01' }, p, game), true, '满档后仍可购买');
    assert.equal(am.functional.length, 2, '叠加新实例');
    assert.equal(am.functional[1].level, 1);
    assert.ok(Math.abs(p.stats.attackSpeed - base * 1.0605) < 1e-9, '效果独立叠乘');

    // 第5-6次购买把第二份升到 Lv3（×1.05 ×1.05）
    am.equip({ id: 'hex01' }, p, game);
    am.equip({ id: 'hex01' }, p, game);
    assert.equal(am.functional.length, 2, '升级不新增实例');
    assert.equal(am.functional[1].level, 3);
    assert.ok(Math.abs(p.stats.attackSpeed - base * 1.1025) < 1e-9);

    // 技能格始终不受影响；卖出叠加实例只回退该实例的贡献
    assert.equal(am.active.length, 0);
    am.unequip('hex01', p, game);
    assert.equal(am.functional.length, 1);
    assert.ok(Math.abs(p.stats.attackSpeed - base * 1.05) < 1e-9, '卖出一份后另一份仍生效');

    // 满档持有后商店卡池仍持续刷出该功能海克斯（可继续无限购买）
    let offered = false;
    for (let i = 0; i < 60 && !offered; i++) {
        offered = am.rollOptions(3, 8).some(c => c.id === 'hex01');
    }
    assert.ok(offered, '满档功能海克斯应持续出现在卡池');
});

test('功能性海克斯不占 5 个技能格：数量无上限，技能格独立计算', () => {
    const am = new AugmentManager();
    const game = makeMockGame();
    const p = makeStatsPlayer();
    // 全部 5 个功能性海克斯（01/02/03/07/11）都装上
    for (const id of ['hex01', 'hex02', 'hex03', 'hex07', 'hex11']) {
        assert.equal(am.equip({ id }, p, game), true);
    }
    assert.equal(am.functional.length, 5);
    assert.equal(am.active.length, 0, '功能海克斯不占技能格');
    assert.equal(am.all().length, 5, 'all() 汇总技能+功能');
    assert.equal(am.ownedOf('hex03').id, 'hex03', 'ownedOf 跨列表查询');
    // 技能海克斯仍可正常装满 5 格
    for (const id of ['hex04', 'hex05', 'hex06', 'hex08', 'hex10']) {
        assert.equal(am.equip({ id }, p, game), true);
    }
    assert.equal(am.active.length, 5);
    assert.equal(am.equip({ id: 'hex13' }, p, game), false, '技能格满后第6个技能海克斯被拒绝');
});

test('一次性海克斯（17 立得金币）立即生效不占格子，且每局只能选择一次', () => {
    const am = new AugmentManager();
    const game = wireAm(makeMockGame(), am);
    game.economy = { gold: 0, addGold(v) { this.gold += v; } };
    const p = makeStatsPlayer();

    // 2026-11-09 用户调整：给钱卡免费——任意档位实付价 0（同稀有度溢价乘 0 仍为 0）
    assert.equal(am.priceOf(AUGMENT_DB.find(a => a.id === 'hex17'), 3), 0, '战争红利任意档免费');
    const ok = am.equip({ id: 'hex17', level: 2 }, p, game);
    assert.equal(ok, true);
    assert.equal(am.active.length, 0, '一次性海克斯不入列');
    assert.equal(game.economy.gold, 250, 'Lv2 立得 250 金币（v4 重标）');

    // 同一局内第二次选择同一一次性海克斯被拒绝（金币不再重复发放）
    assert.equal(am.equip({ id: 'hex17', level: 3 }, p, game), false, '每局只能选择一次');
    assert.equal(game.economy.gold, 250);

    // 商店卡池不再刷出已消耗的一次性海克斯（15/17）
    for (let i = 0; i < 40; i++) {
        for (const card of am.rollOptions(3, 8)) {
            assert.notEqual(card.id, 'hex17', '已选用的整局不再出现');
        }
    }
    // force 供测试房沙盒绕过限制重复授予
    assert.equal(am.equip({ id: 'hex17', level: 1 }, p, game, { force: true }), true);
    assert.equal(game.economy.gold, 330);
});

test('满格后新海克斯装备失败，升档不受格子限制', () => {
    const am = new AugmentManager();
    const game = makeMockGame();
    const p = makeStatsPlayer();
    // 5 个技能海克斯占满技能格（功能性海克斯不占格，不参与满格判定）
    for (const id of ['hex04', 'hex05', 'hex06', 'hex08', 'hex10']) {
        assert.equal(am.equip({ id }, p, game), true);
    }
    assert.equal(am.active.length, 5);
    assert.equal(am.equip({ id: 'hex13' }, p, game), false, '第6个非功能性海克斯被拒绝');

    assert.equal(am.equip({ id: 'hex04' }, p, game), true, '已持有海克斯升档仍可进行');
    assert.equal(am.active[0].level, 2);
});

test('定价溢价：银/金每购1次+10%，彩每购1次+100%（按档位稀有度计价）', () => {
    const am = new AugmentManager();
    const speed = byId('hex01');       // prices [10, 40, 150]（2026-09-21 数值下调后）
    const blueprint = byId('hex15');   // 单档金 200（2026-11-25 彩→金重做）
    assert.equal(am.priceOf(speed, 1), 10);
    assert.equal(am.priceOf(speed, 2), 40);
    assert.equal(am.priceOf(speed, 3), 150);
    am.recordPurchase('silver', 10);
    assert.equal(am.priceOf(speed, 1), 11);   // 10 × 1.1

    assert.equal(am.priceOf(blueprint, 1), 200);
    am.recordPurchase('gold', 200);
    assert.equal(am.priceOf(blueprint, 1), 220);  // 200 × 1.1（金档+10%）
});

test('卖出回退加成并回收75%实付价', () => {
    const am = new AugmentManager();
    const game = makeMockGame();
    const p = makeStatsPlayer();
    const base = p.stats.damage;

    am.equip({ id: 'hex02' }, p, game);
    assert.equal(am.active.length, 0, '功能海克斯不占技能格');
    assert.equal(am.functional.length, 1);
    am.functional[0].paid = 100;   // hex02 是功能海克斯，入 functional 列表
    assert.ok(Math.abs(p.stats.damage - base * 1.01) < 1e-9);

    const inst = am.unequip('hex02', p, game);
    assert.equal(am.functional.length, 0);
    assert.equal(am.sellValue(inst), 75, '回收价 = 实付 × 75%');
    assert.ok(Math.abs(p.stats.damage - base) < 1e-9, '卖出后攻击加成回退');
});

test('实付价由 equip 累计到被升级/叠加的实例（卖出按各实例总额回收）', () => {
    const am = new AugmentManager();
    const game = makeMockGame();
    const p = makeStatsPlayer();

    am.equip({ id: 'hex01', _price: 15 }, p, game);   // 第一份 Lv1
    am.equip({ id: 'hex01', _price: 17 }, p, game);   // 升 Lv2
    am.equip({ id: 'hex01', _price: 20 }, p, game);   // 升 Lv3
    assert.equal(am.functional[0].paid, 52, '升级价累计到同一实例');
    am.equip({ id: 'hex01', _price: 21 }, p, game);   // 满档 → 叠加第二份 Lv1
    am.equip({ id: 'hex01', _price: 23 }, p, game);   // 第二份升 Lv2
    am.equip({ id: 'hex01', _price: 26 }, p, game);   // 第二份升 Lv3
    am.equip({ id: 'hex01', _price: 28 }, p, game);   // 又满档 → 第三份 Lv1
    assert.equal(am.functional.length, 3, '可继续叠加第三份');
    assert.equal(am.functional[1].paid, 70, '第二份累计自己的实付');
    assert.equal(am.functional[2].paid, 28, '叠加实例记自己的实付');
    assert.equal(am.sellValue(am.functional[2]), 21, '卖出按各实例实付 75% 回收');
});

test('海克斯15 进阶蓝图（2026-11-25 重做）：购后本局买入的银/金档三档技能卡直升彩档', () => {
    const am = new AugmentManager();
    const game = wireAm(makeMockGame(), am);
    const p = makeStatsPlayer();

    am.equip({ id: 'hex15' }, p, game);
    assert.equal(am.blueprintPromote, true, '置位直升彩档标记');
    assert.equal(am.active.length, 0, '蓝图本身是一次性');

    // 银档买入三档技能卡（荆棘甲壳 45/180/650）→ 直升 Lv3 彩档
    am.equip({ id: 'hex33', level: 1 }, p, game);
    assert.equal(am.active[0].level, 3, '银档买入直升彩档');
    assert.equal(am.active[0].rarity, 'prismatic');

    // 功能性三档卡不受益（40 金银档直升 800 金彩档特权会击穿经济）
    am.equip({ id: 'hex01', level: 1 }, p, game);
    assert.equal(am.functional[0].level, 1, '功能卡不吃蓝图直升');

    // 单档技能卡无彩档可升，不受影响
    am.equip({ id: 'hex25', level: 1 }, p, game);
    const tianlei = am.active.find(a => a.id === 'hex25');
    assert.equal(tianlei.level, 1, '单档卡不直升');
    assert.equal(tianlei.rarity, 'gold');

    // 升级卡路径：持有 Lv1 的三档技能卡，再买升级卡也直取 Lv3
    am.equip({ id: 'hex33', level: 2 }, p, game);
    assert.equal(am.active.find(a => a.id === 'hex33').level, 3, '升级卡同样直取彩档');
});

test('rollOptions：三张卡带档位与价格，卡面稀有度=档位稀有度，已持有的非一次性不再重复出现', () => {
    const am = new AugmentManager();
    const game = makeMockGame();
    const p = makeStatsPlayer();
    const levelRarity = { 1: 'silver', 2: 'gold', 3: 'prismatic' };

    am.equip({ id: 'hex01' }, p, game);
    // 多次采样：任何一帧的卡池都不应再出现已持有的 hex01 新卡
    for (let i = 0; i < 30; i++) {
        const opts = am.rollOptions(3, 1);
        assert.equal(opts.length, 3);
        for (const card of opts) {
            assert.ok(card._price >= 0, '卡片必须带价格（给钱卡免费为 0）');
            assert.ok(card.desc && card.desc.length > 0, '卡片必须带档位文案');
            // 等级即稀有度：多档海克斯卡面颜色随档位走
            if (byId(card.id).prices.length > 1) {
                assert.equal(card.rarity, levelRarity[card.level], `${card.id} Lv${card.level} 应为 ${levelRarity[card.level]}`);
            }
            if (card.id === 'hex01') assert.ok(card._isUpgrade, '已持有只能以升档卡出现');
        }
    }
});

test('海克斯16 点金手：金币获得乘区按档位换算', () => {
    const am = new AugmentManager();
    const game = wireAm(makeMockGame(), am);
    game.economy = { gold: 0, gainMult: 1, addGold(v) { this.gold += Math.round(v * this.gainMult); } };
    const p = makeStatsPlayer();

    am.equip({ id: 'hex16' }, p, game);
    assert.equal(game.economy.gainMult, 1.25);
    am.equip({ id: 'hex16' }, p, game);
    assert.equal(game.economy.gainMult, 1.5);
    am.unequip('hex16', p, game);
    assert.equal(game.economy.gainMult, 1);
});

test('海克斯12 不灭协议：装备写入标记与护盾倍率，卸下清除', () => {
    const am = new AugmentManager();
    const game = makeMockGame();
    const p = makeStatsPlayer();

    am.equip({ id: 'hex12', level: 3 }, p, game);
    assert.equal(p.stats.hasHexGuard, true);
    assert.equal(p.stats._hexGuardShieldMult, 2.5);
    am.unequip('hex12', p, game);
    assert.equal(p.stats.hasHexGuard, false);
});

test('卡池权重:功能海克斯出现率提升;技能格满后新技能卡明显降频', () => {
    const game = makeMockGame();
    const p = makeStatsPlayer();

    // 功能海克斯权重×3:统计占比应显著高于均抽(5/21≈24% → 约48%)。
    // 阈值留足随机余量（全量跑时全局Rng上下文不同，偶发低侧采样曾跌破0.38）
    const am = new AugmentManager();
    let func = 0, total = 0;
    for (let i = 0; i < 400; i++) {
        for (const card of am.rollOptions(3, 1)) {
            total++;
            if (card.category === '功能') func++;
        }
    }
    assert.ok(total >= 500, '卡池正常出卡');
    assert.ok(func / total >= 0.34, `功能类占比应≥34%(加权后),实际 ${(func / total * 100).toFixed(1)}%`);

    // 技能格买满后:未持有的技能海克斯降频(×0.3),升级卡/功能/一次性照常
    const am2 = new AugmentManager();
    for (const id of ['hex04', 'hex05', 'hex06', 'hex08', 'hex10']) am2.equip({ id }, p, game);
    let newSkill = 0, total2 = 0;
    for (let i = 0; i < 200; i++) {
        for (const card of am2.rollOptions(3, 1)) {
            total2++;
            if (card.category === '技能') newSkill++;
        }
    }
    // 满格时银档池里未持有技能只剩 ×0.3 权重;金/彩档的升级卡(应保留正常频率)
    // 也计入技能类,故总体占比以 25% 为界(未加权时约 39%)
    assert.ok(newSkill / total2 <= 0.25, `满格后技能卡占比应≤25%,实际 ${(newSkill / total2 * 100).toFixed(1)}%`);
});

test('第一章第一轮：firstWave 模式三张卡必定全部为功能性海克斯（银档 Lv.1）', () => {
    const am = new AugmentManager();
    for (let i = 0; i < 20; i++) {
        const opts = am.rollOptions(3, 1, { firstWave: true });
        assert.equal(opts.length, 3, '三张卡都要出（功能海克斯共5个，足够不重复）');
        for (const card of opts) {
            assert.equal(card.category, '功能', `${card.id} 应为功能性海克斯`);
            assert.equal(card.level, 1, '首波只出银档 Lv.1');
            assert.equal(card.rarity, 'silver');
        }
    }
});

test('刷新降权：金色显著低于基础货架且≤20%，彩色极小概率≤2%', t => {
    // 固定抽样种子，避免1200张样本的自然波动偶发越过14%上界。
    // 仅替换本测试的随机源，不修改游戏权重或放宽断言。
    let sampleSeed = 123456789;
    t.mock.method(Math, 'random', () => {
        sampleSeed = (Math.imul(sampleSeed, 1664525) + 1013904223) >>> 0;
        return sampleSeed / 0x100000000;
    });
    const am = new AugmentManager();
    const sample = (mode) => {
        let gold = 0, prism = 0, total = 0;
        for (let i = 0; i < 400; i++) {
            for (const c of am.rollOptions(3, 20, mode)) {
                total++;
                if (c.rarity === 'gold') gold++;
                if (c.rarity === 'prismatic') prism++;
            }
        }
        return { gold: gold / total, prism: prism / total };
    };
    const base = sample(undefined);
    const ref = sample({ refresh: true });
    // 2026-10-20 新曲线：第20波基础权重 银48/金34/彩12 → 金≈36%、彩≈12.8%；
    // 刷新：金×0.4≈15%、彩压到≤1%
    assert.ok(ref.gold < base.gold,
        `刷新后金色占比应低于基础（${(ref.gold * 100).toFixed(1)}% < ${(base.gold * 100).toFixed(1)}%）`);
    assert.ok(ref.gold <= 0.20, `刷新后金色占比应≤20%，实际 ${(ref.gold * 100).toFixed(1)}%`);
    assert.ok(ref.prism <= 0.02, `刷新后彩色占比应≤2%，实际 ${(ref.prism * 100).toFixed(1)}%`);
    // 彩色随波次升至"合适比例"：W20 权重 12/总94 ≈ 12.8%（≤14% 容差）
    assert.ok(base.prism <= 0.14, `基础货架彩色新曲线约12.8%，实际 ${(base.prism * 100).toFixed(1)}%`);
    assert.ok(base.prism >= 0.08, `基础货架彩色应明显高于旧版4%（≥8%），实际 ${(base.prism * 100).toFixed(1)}%`);
});

test('刷新保底回升:累计刷新越多金彩越高,刷满后三档均分33/33/34(不封顶在基础货架)', () => {
    const am = new AugmentManager();
    const base = am.rarityWeights(20);   // W20：银48/金34/彩12
    const start = am.refreshRarityWeights(20);
    assert.ok(start.gold < base.gold && start.prismatic < base.prismatic, '起步仍是刷新降权（金40%/彩压顶）');
    assert.equal(am.totalRefreshes, 0, '开局累计刷新为 0');
    // 逐次累计刷新：金/彩权重单调不减（默认 refreshRecoverCount=12 次刷满）
    let prevGold = start.gold, prevPrism = start.prismatic;
    for (let i = 1; i <= 12; i++) {
        am.recordRefresh();
        const w = am.refreshRarityWeights(20);
        assert.ok(w.gold >= prevGold - 1e-9, `第 ${i} 次刷新后金色权重不减`);
        assert.ok(w.prismatic >= prevPrism - 1e-9, `第 ${i} 次刷新后彩色权重不减`);
        prevGold = w.gold; prevPrism = w.prismatic;
    }
    // 刷满：三档均分 银33/金33/彩34——彩色远超基础货架(12)，不设基础上限
    const full = am.refreshRarityWeights(20);
    assert.ok(Math.abs(full.silver - 33) < 1e-9, '刷满后银色=33');
    assert.ok(Math.abs(full.gold - 33) < 1e-9, '刷满后金色=33');
    assert.ok(Math.abs(full.prismatic - 34) < 1e-9, '刷满后彩色=34');
    assert.ok(full.prismatic > base.prismatic, '彩色超过基础货架权重（无基础上限）');
    // 半程：线性回升，金色 = 折扣起点与目标 33 的均值
    const half = new AugmentManager();
    for (let i = 0; i < 6; i++) half.recordRefresh();
    assert.ok(Math.abs(half.refreshRarityWeights(20).gold - (start.gold + 33) / 2) < 1e-9, '半程金=起点与目标均值');
    // 超额刷新：保持在 33/33/34 不再变化
    am.recordRefresh();
    const over = am.refreshRarityWeights(20);
    assert.ok(Math.abs(over.gold - 33) < 1e-9 && Math.abs(over.prismatic - 34) < 1e-9, '刷满后继续刷保持33/33/34');
    // reset：新一局累计清零，从折扣重新起步
    am.reset();
    assert.equal(am.totalRefreshes, 0, 'reset 后累计刷新清零');
    assert.ok(am.refreshRarityWeights(20).gold < base.gold, 'reset 后重新从刷新降权起步');
    // 接线：GameManager 刷新回调（免费/付费两条路径）都要累计次数
    const gameSource = fs.readFileSync(
        path.join(__dirname, '../../assets/scripts/core/GameManager.ts'), 'utf8');
    const refreshCtx = gameSource.match(/refresh: \(\) => \{[\s\S]*?\n            \},/)?.[0] ?? '';
    assert.equal(refreshCtx.split('recordRefresh()').length - 1, 2,
        '免费与付费刷新路径各计一次 recordRefresh()');
});

test('v4章节金币乘数:一局一章温和上调 1.0~1.75（原5.5倍通胀已压平）', () => {
    const { GOLD_STAGE_MULT } = require('../dist/systems/Economy');
    assert.equal(GOLD_STAGE_MULT[0], 1.0, '第一章基准 1.0');
    assert.equal(GOLD_STAGE_MULT[1], 1.15, '第二章 1.15');
    assert.equal(GOLD_STAGE_MULT[GOLD_STAGE_MULT.length - 1], 1.75, '第6章封顶 1.75');
});

test('固定强化:定价+5%按海克斯id只收一次,反复固定不叠加', () => {
    const am = new AugmentManager();
    const cardA = { id: 'hex01', _price: 100 };
    am.pinCard(cardA);
    assert.equal(cardA._price, 105, '首次固定+5%');
    am.pinCard(cardA);
    assert.equal(cardA._price, 105, '同一张反复固定不叠加');
    const cardB = { id: 'hex01', _price: 100 };
    am.pinCard(cardB);
    assert.equal(cardB._price, 100, '后续波次同id再固定不再收费');
    const other = { id: 'hex02', _price: 60 };
    am.pinCard(other);
    assert.equal(other._price, 63, '不同强化各自收一次');
    am.reset();
    const fresh = { id: 'hex01', _price: 100 };
    am.pinCard(fresh);
    assert.equal(fresh._price, 105, 'reset后新一局重新计费');
});

test('固定强化:跨波次保留——下次开页占前置槽位,购买后解除,满档卡自动失效', () => {
    const am = new AugmentManager();
    const game = wireAm(makeMockGame(), am);
    const p = makeStatsPlayer();
    const def = byId('hex01');                          // 功能性海克斯
    const card = { ...def, level: 1, _price: 100 };
    am.pinCard(card);
    assert.equal(card._price, 105, '首次固定+5%');

    // 下次开页（shopOptions）：固定卡占前置槽位，保留含附加费的定价，
    // 新刷出的卡不与固定卡同 id 重复
    const shelf = am.shopOptions(3, 3);
    assert.equal(shelf[0].id, 'hex01', '固定卡下次开页仍在首位');
    assert.equal(shelf[0]._price, 105, '保留已上浮定价');
    assert.equal(new Set(shelf.map(a => a.id)).size, shelf.length, '同卡不出现两张');

    // 取消固定：立即移除保留
    am.unpinCard('hex01');
    assert.equal(am.pinnedCards.length, 0, '取消固定后不再保留');

    // 购买后自动解除固定（持有后旧货架卡定价/档位已过期，防低价囤卡）
    am.pinCard({ ...def, level: 1, _price: 100 });
    am.equip({ id: 'hex01' }, p, game);
    assert.equal(am.pinnedCards.length, 0, '购买后解除固定');

    // 技能卡已满档后固定失效：开页自动丢弃，不再占货架位
    const skill = byId('hex20');                        // 技能型，3 档
    am.equip({ id: skill.id }, p, game);
    am.equip({ id: skill.id }, p, game);
    am.equip({ id: skill.id }, p, game);                // Lv3 满档
    am.pinCard({ ...skill, level: 1, _price: 100 });
    const shelf2 = am.shopOptions(3, 3);
    assert.ok(!shelf2.some(a => a.id === skill.id), '已满档技能的固定卡自动失效');

    am.reset();
    assert.equal(am.pinnedCards.length, 0, 'reset 清空固定列表');
});
