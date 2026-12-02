'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { movePlayerCombatBody, contactDistance } = require('../dist/core/CombatCollision');
const { PlayerController } = require('../dist/entities/PlayerController');
const { arenaForChapter } = require('../dist/data/ChapterArenaDB');
const { safeArenaPoint, moveInArena, isArenaFree } = require('../dist/core/ArenaGeometry');
const { makeMockGame } = require('./mockGame');
const free = (x, y, dx, dy) => ({ x: x + dx, y: y + dy });
const player = () => ({ x: 500, y: 300, radius: 16, alive: true });
const state = () => ({ active: false, blockedTime: 0 });
const ring = (p, kind = {}) => Array.from({ length: 8 }, (_, i) => {
    const e = { x: 0, y: 0, radius: 18, alive: true, ...kind };
    const distance = contactDistance(p, e) + 4;
    e.x = p.x + Math.cos(i * Math.PI / 4) * distance;
    e.y = p.y + Math.sin(i * Math.PI / 4) * distance;
    return e;
});
function step(p, ghost, enemies, dx = 3, dy = 0, move = free, dt = 1 / 60) {
    Object.assign(p, movePlayerCombatBody(p, dx, dy, dt, enemies, move, ghost));
}

test('小怪、小首领、大首领包围均能自动幽灵脱困，离开后立即恢复且敌人不掉血不消失', () => {
    for (const kind of [{}, { isMiniBoss: true, radius: 32 }, { isBoss: true, radius: 48 }]) {
        const p = player(), ghost = state(), enemies = ring(p, { hp: 100, ...kind });
        const original = JSON.parse(JSON.stringify(enemies));
        let entered = false, exited = false;
        for (let frame = 0; frame < 180; frame++) {
            step(p, ghost, enemies);
            if (ghost.active) entered = true;
            if (entered && !ghost.active) { exited = true; break; }
        }
        assert.ok(entered, '持续被围后进入幽灵');
        assert.ok(exited, '跨过包围圈自动恢复');
        assert.ok(p.x > enemies[0].x + contactDistance(p, enemies[0]), '完全离开身体才恢复');
        assert.deepEqual(enemies, original, '不推动、扣血、消失或击杀敌人');
        const blocker = { x: p.x + 70, y: p.y, radius: 20, alive: true };
        for (let i = 0; i < 60; i++) step(p, ghost, [blocker]);
        assert.ok(p.x < blocker.x, '恢复后下一只怪物正常挡路');
        assert.equal(ghost.active, false);
    }
});

test('松开移动键和短暂挤压不会幽灵化，之后再次被围仍可触发', () => {
    const p = player(), ghost = state(), enemies = ring(p);
    for (let i = 0; i < 60; i++) step(p, ghost, enemies, 0);
    assert.deepEqual(ghost, state());
    for (let i = 0; i < 6; i++) step(p, ghost, enemies);
    assert.equal(ghost.active, false);
    step(p, ghost, enemies, 0);
    assert.equal(ghost.blockedTime, 0, '松键重置确认时间');
    for (let i = 0; i < 30; i++) step(p, ghost, enemies);
    assert.equal(ghost.active, true);
});

test('包围圈存在可绕行缺口时不会因持续顶怪触发幽灵', () => {
    const p = player(), ghost = state(), enemies = ring(p).filter((_, i) => ![3, 4, 5].includes(i));
    for (let i = 0; i < 120; i++) step(p, ghost, enemies);
    assert.equal(ghost.active, false, '背后可离开，不算围死');
});

test('首领配合窄道墙体封路同样能脱困，幽灵仍受墙体约束', () => {
    const p = { ...player(), x: 16, y: 50 }, ghost = state();
    const enemies = [{ x: 85, y: 50, radius: 48, isBoss: true, alive: true }];
    const corridor = (x, y, dx, dy, r) => ({ x: Math.max(r, x + dx), y: Math.max(r, Math.min(100 - r, y + dy)) });
    let entered = false;
    for (let i = 0; i < 100; i++) { step(p, ghost, enemies, 3, 0, corridor); entered ||= ghost.active; }
    assert.ok(entered);
    assert.ok(p.x > 160, '穿过封路首领');
    assert.equal(ghost.active, false);
    ghost.active = true;
    step(p, ghost, enemies, 0, -500, corridor);
    assert.equal(p.y, 16, '不能穿过上墙');
});

test('空地抵墙和死亡或飞空敌人不会误触发幽灵，长帧确认时间经 DT_MAX 钳制', () => {
    const p = player(), ghost = state();
    const wall = (x, y) => ({ x, y });
    for (let i = 0; i < 60; i++) step(p, ghost, ring(p), 3, 0, wall);
    assert.deepEqual(ghost, state());
    const enemies = ring(p);
    step(p, ghost, enemies, 3);
    step(p, ghost, enemies, 3, 0, free, 10);
    assert.equal(ghost.active, false, '单次超长帧不跳过确认');
    assert.ok(ghost.blockedTime <= .05);
    for (const kind of [{ alive: false }, { dead: true }, { mechSkyT: 1 }]) {
        const q = player(), g = state();
        step(q, g, ring(q, kind), 100);
        assert.equal(q.x, 600);
        assert.equal(g.active, false);
    }
});

test('包围解除时即使站定也恢复，穿身中途出现缺口仍保持幽灵直至离开身体', () => {
    const p = player(), ghost = { active: true, blockedTime: 0 };
    const enemy = { ...p, radius: 48, isBoss: true };
    step(p, ghost, [enemy], 0);
    assert.equal(ghost.active, true, '仍在首领身体内');
    step(p, ghost, [], 0);
    assert.equal(ghost.active, false, '敌人离开或死亡后站定也恢复');
});

test('六章真实地形中幽灵仍不穿残骸与边界', () => {
    for (let chapter = 1; chapter <= 6; chapter++) {
        const arena = arenaForChapter(chapter), p = { ...player(), ...safeArenaPoint(arena, 300, 420, 16) };
        const move = (x, y, dx, dy, r) => moveInArena(arena, x, y, dx, dy, r);
        const ghost = { active: true, blockedTime: 0 };
        for (let i = 0; i < 180; i++) {
            // 维持重叠敌人，确保每一步都实际走幽灵分支。
            step(p, ghost, [{ ...p, radius: 50, isBoss: true }], -4, -3, move);
            assert.ok(isArenaFree(arena, p.x, p.y, p.radius), '第' + chapter + '章不穿地形');
        }
    }
});

test('幽灵不是无敌或隐身，受击照常扣血', () => {
    const p = new PlayerController();
    p.stats = { armor: 0, maxHp: 100 }; p.hp = 100; p.crowdGhost.active = true;
    p.takeDamage(10, makeMockGame());
    assert.ok(p.hp < 100);
    assert.equal(p.godMode, false);
    assert.equal(p.untargetable, false);
});

test('敌人全部离开后即使地形无路也结束幽灵，定身期间不移动但仍能结束状态', () => {
    const p = new PlayerController();
    p.stats = { speed: 180 }; p.crowdGhost.active = true;
    p.applyBuff('test_root', 2, { noMove: true });
    const wall = (x, y) => ({ x, y });
    const start = { x: p.x, y: p.y };
    const game = makeMockGame({movePlayerBody:(dx,dy,dt)=>movePlayerCombatBody(p,dx,dy,dt,[],wall,p.crowdGhost)});
    p.tickMovement(1/60,{moveX:1,moveY:0},game);
    assert.equal(p.crowdGhost.active,false);
    assert.deepEqual({x:p.x,y:p.y},start);
});

test('不同帧率下反复被围均可再次脱困，恢复后不会保留永久穿身', () => {
    for(const fps of [30,60,120]) {
        const p=player(),ghost=state();
        for(let round=0;round<2;round++) {
            const enemies=ring(p),start=p.x;
            let entered=false,exited=false;
            for(let frame=0;frame<fps*3;frame++) {
                step(p,ghost,enemies,180/fps,0,free,1/fps);
                entered ||= ghost.active;
                if(entered&&!ghost.active) {exited=true;break;}
            }
            assert.ok(entered&&exited,`${fps}帧第${round+1}轮应完整进出幽灵`);
            assert.ok(p.x>start+80);
            assert.equal(ghost.blockedTime,0);
        }
    }
});
