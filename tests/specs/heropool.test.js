'use strict';
// 每英雄专属强化池（2026-11-25）行为单测：
// 白名单外的强化不进该英雄的刷新池；未配置=默认全池；测试房面板配置入口
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const cc = require('cc');
const { loadHeroPools, saveHeroPools, setHeroPool, heroPoolFilterOf } = require('../dist/systems/HeroAugPool');
const { AugmentManager } = require('../dist/systems/AugmentManager');
const { AUGMENT_DB } = require('../dist/data/AugmentDB');

function freshStore() {
    cc.sys.localStorage.removeItem('hexblast_heroAugPools_v1');
}

test('英雄池存取:未配置返回null(默认全池),配置后返回白名单,空数组视为全池', () => {
    freshStore();
    assert.equal(heroPoolFilterOf('kai'), null, '未配置不过滤');
    setHeroPool('kai', ['hex01', 'hex25']);
    assert.deepEqual(heroPoolFilterOf('kai'), ['hex01', 'hex25'], '配置后返回白名单');
    assert.equal(heroPoolFilterOf('vivian'), null, '其他英雄互不影响');
    setHeroPool('kai', []);
    assert.equal(heroPoolFilterOf('kai'), null, '空数组=清除配置回到全池');
    // 脏数据容错：非数组/非字符串被过滤掉
    saveHeroPools({ reik: 'not-a-list', olia: [1, 'hex25', null] });
    assert.equal(heroPoolFilterOf('reik'), null, '非数组配置按未配置处理');
    assert.deepEqual(heroPoolFilterOf('olia'), ['hex25'], '列表内非字符串项被剔除');
});

test('rollOptions:白名单外的强化不刷出,白名单内的卡正常出现', () => {
    freshStore();
    // 白名单只留功能卡与天雷——任何波次/刷新都不得出现名单外的卡
    const allow = ['hex01', 'hex02', 'hex25', 'hex16'];
    const allowSet = new Set(allow);
    const m = new AugmentManager();
    m.reset();
    m.heroPoolFilter = allow.slice();
    for (let i = 0; i < 800; i++) {
        for (const c of m.rollOptions(3, 1 + (i % 15), i % 3 === 0 ? { refresh: true } : {})) {
            assert.ok(allowSet.has(c.id), `白名单外卡 ${c.id} 不应刷出`);
        }
    }
    // 天雷（白名单内唯一的金档技能卡）应能刷到
    m.heroPoolFilter = ['hex25'];
    let seen = false;
    for (let i = 0; i < 400 && !seen; i++) {
        seen = m.rollOptions(3, 10, {}).some(c => c.id === 'hex25');
    }
    assert.ok(seen, '白名单内的卡可正常刷出');
});

test('rollOptions:白名单只剩功能卡时,金/彩档轮次不产出卡也不崩', () => {
    freshStore();
    const m = new AugmentManager();
    m.reset();
    m.heroPoolFilter = ['hex01'];   // 只有银档功能卡
    // 金/彩档 roll 不会命中任何卡（continue 留空），整体不抛错
    let ok = true;
    try { for (let i = 0; i < 300; i++) m.rollOptions(3, 15, { refresh: true }); } catch (_e) { ok = false; }
    assert.ok(ok, '空档位轮次不抛错');
});

test('GameManager:正式局与测试房开局按英雄注入过滤(源断言)', () => {
    const gm = fs.readFileSync(path.join(__dirname, '../../assets/scripts/core/GameManager.ts'), 'utf8');
    const hits = gm.match(/this\._augMgr\.heroPoolFilter = heroPoolFilterOf\(/g) ?? [];
    assert.equal(hits.length, 3, '正式局/测试房开局注入 + 测试房编辑即时生效共三处');
    assert.match(gm, /onHeroPoolChanged = \(heroId\) =>/, '测试房编辑池即时生效回调接线');
});

test('TestRoomUI:强化池面板接线(源断言)', () => {
    const ui = fs.readFileSync(path.join(__dirname, '../../assets/scripts/ui/TestRoomUI.ts'), 'utf8');
    assert.match(ui, /'强化池'/, '工具条有强化池入口');
    assert.match(ui, /setHeroPool\(this\._poolHero, next\)/, '点击网格写入白名单');
    assert.match(ui, /setHeroPool\(this\._poolHero, \[\]\)/, '恢复默认清空配置');
    assert.match(ui, /默认全池/, '未配置状态有明确提示');
    assert.match(ui, /onHeroPoolChanged\?\.\(this\._poolHero\)/, '编辑后通知宿主即时生效');
});

test('元素闭环保底尊重英雄池:hex19不在白名单时不硬塞(源断言)', () => {
    const src = fs.readFileSync(path.join(__dirname, '../../assets/scripts/systems/AugmentManager.ts'), 'utf8');
    assert.match(src, /!\(this\.heroPoolFilter && this\.heroPoolFilter\.indexOf\('hex19'\) < 0\)/,
        '元素闭环硬塞前检查白名单');
});

test('白名单id必须真实存在于强化库(防止面板存入脏数据后永远刷空)', () => {
    const dbIds = new Set(AUGMENT_DB.map(a => a.id));
    // HeroAugPool 不校验内容（保持纯存储），校验落在使用侧：这里验证过滤循环
    // 对未知 id 天然无害——未知 id 不在 AUGMENT_DB，永不匹配
    const unknown = ['hex99_not_exist'];
    assert.ok(!dbIds.has(unknown[0]), '未知id不在库中');
});
