// ============================================================
//  BossChapterSkills.ts — ch1~ch4 章节大Boss技能库（敌人技能优化方案）
// ============================================================
// 结构与三只文档Boss（_updateDocBossSkills）同构：普攻节奏 + 技能固定轮转
// （P1 出前2招 → P2 出4招 → P3 先强制终技再全池轮转），简单难度技能削减
// （bossSkillCut）由 BossController 调度器统一处理。
// 技能全部由现有基础设施拼装：warn_circle/warn_line 通用预警、acid hazard
// 地面危险区、blastCountdown 自爆通道、EnemyBase.randomEdgePos 边缘出生；
// 不依赖任何 testRoom 门槛接口，正式局与测试房行为一致。
// 与方案文档的两处实现折衷（记录于此）：
//  1. ch4「镜像分身」→「混沌回响」：三分身实体成本过高，改为三组扇形幻影弹幕；
//  2. ch4「门扉洞开」→「终焉洪流」：可击破门实体需要专属机制物通道，改为
//     上下边缘持续弹幕墙 + 少量精英涌出的压迫型终技。
import { Vec, Rng, clamp } from '../core/MathUtils';
import { CANVAS_W, PLAYFIELD_BOTTOM } from '../core/Constants';
import { EnemyBase } from './EnemyBase';

export interface ChapterBossSkill {
    name: string;
    /**
     * 签名粒子键（EnemySignatureDB）：缺省 'skill1'；
     * 空串 = 不由调度器发（如蛮牛冲撞，签名随 _startCharge 的 charge 键发射）。
     */
    sign?: string;
    /** 召唤类技能改播专用召唤动作（skill3），缺省播施法动作（skill）。 */
    summon?: boolean;
    /** 技能名浮字颜色取 boss.glowColor；exec 只负责机制，浮字/签名粒子由调度器统一发。 */
    exec: (boss: any, player: any, game: any) => void;
}

/** 玩家半径兜底（headless 测试里 player 可能是最小 mock）。 */
function pr(player: any): number { return player.radius ?? 16; }

// ── ch1 废土领主·腐肉：腐肉孵化 / 酸雨弹幕 / 蛮牛冲撞 / 尸潮共振 ──
// 2026-12-07 优化（保留五招与"孵化→吞噬→引爆"主题，只修实际表现）：
//  1. 旧版孵化的锈齿扑兵直冲玩家、约1秒即被清掉，食腐（需300px内有小怪）与
//     尸潮共振（引爆小怪）几乎永远落空 → 腐肉改为驻守领主身后的护卫
//     （EnemyBase.broodGuard），玩家贴近才转仇恨；
//  2. 酸雨由"玩家周围随机撒5发"改为分波追身雨幕（按玩家移速前探落点），
//     落地直伤走 Boss 乘区（原为酸囊投手固定4点、不吃难度）；
//  3. 蛮牛冲撞提速加长并带身体撞击伤害（原速 186px/s 慢于玩家、冲撞本身无伤），
//     走廊预警延伸到场地边界（BossController._chargeLaneEnd）；
//  4. 尸潮共振的三环波只判定 22px 环带却画成实心大圆 → 改用环带预警
//     （spawnWarnRing）；终技固定在玩家周围唤出自爆腐肉，不再只是"无小怪时的退化"。

/** 腐肉孵化：护卫相对野生锈齿扑兵的血量倍率（集火仍能快速清掉）。 */
const BROOD_HP_MULT = 1.5;
/** 场上驻守护卫上限：简单难度只保留腐肉孵化、或玩家不清腐肉时不会无限堆积。 */
const BROOD_CAP = 6;
/** 被点燃腐肉的引信时长（秒）与爆伤倍率（对领主表伤；半径沿用熔爆蜱的 92）。 */
const BROOD_FUSE = 1.2;
const BROOD_BLAST_MULT = 0.6;

/** 孵化一只腐肉（rust_biter 底子）：guard = 驻守领主身后；fuse > 0 = 出土即点燃。 */
function hatchBrood(boss: any, game: any, x: number, y: number, guard: boolean, fuse = 0): any {
    const e = game.spawnEnemy?.('rust_biter', x, y);
    if (!e) return e;
    e.maxHp = Math.max(1, Math.round(e.maxHp * BROOD_HP_MULT));
    e.hp = e.maxHp;
    if (guard) {
        e.broodGuard = boss;
        e.broodSlot = (boss._broodSeq = (boss._broodSeq ?? 0) + 1);
    }
    if (fuse > 0) ignite(e, boss, game, fuse);
    return e;
}

/** 点燃引信：复用熔爆蜱倒计时通道（EnemyBase.blastCountdown），爆伤按领主攻击力结算。 */
function ignite(e: any, boss: any, game: any, fuse: number): void {
    e.blastCountdown = fuse;
    e.blastCountdownMax = fuse;
    e._blastDmg = boss.damage * boss.buffDmgMult * BROOD_BLAST_MULT;
    e.broodGuard = null;
    game.particles?.spawnSpriteFx?.(e.x, e.y, 'fx_enemy_ember_brand', fuse, 1.2,
        undefined, { follow: e, motion: 'aura', baseAlpha: 0.85 });
}

/**
 * 酸雨一波：以玩家为心横排 3 个落点（间距 80），落点按玩家实时速度前探 0.7s
 * （酸囊飞行时间），横排垂直于移动方向——直线路径被雨幕截断，变向或停步可躲。
 */
function dropAcidWave(boss: any, player: any, game: any): void {
    const rain = boss._rain;
    const sp = Math.hypot(rain.vx, rain.vy);
    let ux: number, uy: number;
    if (sp > 40) {
        ux = -rain.vy / sp; uy = rain.vx / sp;
    } else {
        // 玩家近乎静止：横排垂直于领主→玩家连线，沿连线方向进出即可躲。
        const [ax, ay] = Vec.normalize(player.x - boss.x, player.y - boss.y);
        ux = -ay; uy = ax;
    }
    const lead = 0.7;
    const cap = sp * lead > 220 ? 220 / (sp * lead) : 1;
    const cx = player.x + rain.vx * lead * cap;
    const cy = player.y + rain.vy * lead * cap;
    for (const off of [-80, 0, 80]) {
        game.spawnEnemyAcidHazard?.(boss.x, boss.y,
            clamp(cx + ux * off, 52, CANVAS_W - 52),
            clamp(cy + uy * off, 52, PLAYFIELD_BOTTOM - 52),
            { hitDamage: boss.damage * boss.buffDmgMult * 0.15 });
    }
}

const CH1_SKILLS: ChapterBossSkill[] = [
    {
        name: '腐肉孵化', sign: 'summon', summon: true, exec(boss, player, game) {
            const count = boss.phase >= 3 ? 3 : 2;
            // 孵化点集中在领主背后（背对玩家一侧）：自动索敌够不到，腐肉才留得下来
            // 被食腐吞噬 / 被尸潮共振引爆。
            const away = Math.atan2(boss.y - player.y, boss.x - player.x);
            for (let i = 0; i < count; i++) {
                const a = away + (i / Math.max(1, count - 1) - 0.5) * 1.6;
                const x = clamp(boss.x + Math.cos(a) * 125, 60, CANVAS_W - 60);
                const y = clamp(boss.y + Math.sin(a) * 125, 60, PLAYFIELD_BOTTOM - 60);
                game.spawnWarnCircle?.(x, y, 44, 0.8, '#7dff6a', () => {
                    if (!boss.alive) return;
                    const living = (game.enemies || []).filter((e: any) => e.alive && e.broodGuard === boss).length;
                    for (let k = 0; k < (boss.phase >= 3 ? 2 : 1) && living + k < BROOD_CAP; k++) {
                        hatchBrood(boss, game, x, y, true);
                    }
                    game.particles?.enemyBurst?.(x, y, 'acid', 30);
                });
            }
            game.audio?.playSfx?.('skill_e', 0.5);
        },
    },
    {
        name: '酸雨弹幕', exec(boss, player, game) {
            // 雨幕分波推进（见 chapterBossPassives 的 _rain 推进器）：P1 两波、P2 起三波。
            boss._rain = { left: boss.phase >= 2 ? 3 : 2, cd: 0, px: player.x, py: player.y, vx: 0, vy: 0 };
            game.audio?.playSfx?.('skill_e', 0.55);
        },
    },
    {
        name: '蛮牛冲撞', sign: '', exec(boss, player, game) {
            // 正在冲锋/蓄力时本轮空放：不留 _rockBurstPending 残留标记，
            // 否则下一次任意冲锋结束会误发碎石环。
            if (boss.isCharging || boss.chargeWindup > 0) return;
            boss.triggerChapterCharge(player, game);
            boss._rockBurstPending = true; // 冲锋结束时由 BossController 发碎石环
        },
    },
    {
        name: '尸潮共振', sign: 'skill2', exec(boss, player, game) {
            // 环以施法点为心：领主随后移动也不带着环走，预警画在哪就判在哪。
            const cx = boss.x, cy = boss.y;
            const dmg = boss.damage * boss.buffDmgMult * 0.6;
            game.screenShake?.shake?.(8, 0.3);
            game.audio?.playSfx?.('boss_roar', 0.7);
            // ① 腐臭冲击环：三道由内向外依次结算（1.2/1.5/1.8s），环带预警 = 环带判定，
            //    环心与环间空隙安全。
            [150, 240, 330].forEach((r, i) => {
                game.spawnWarnRing?.(cx, cy, r, 22, 1.2 + i * 0.3, '#ff6a3d', () => {
                    if (!player.alive) return;
                    const dist = Vec.dist(cx, cy, player.x, player.y);
                    if (Math.abs(dist - r) <= 22 + pr(player)) {
                        player.takeDamage(dmg, game, { impact: { source: boss.hitSource, kind: 'explosion' } });
                    }
                    game.particles?.explode?.(cx, cy, '#b7e04a', r);
                });
            });
            // ② 点燃场上全部腐肉/小怪（复用熔爆蜱倒计时通道）：远离怪群或提前打掉即可反制。
            for (const e of (game.enemies || [])) {
                if (e.alive && !e.isBoss && !e.isMiniBoss) ignite(e, boss, game, BROOD_FUSE);
            }
            // ③ 尸潮：环绕玩家唤出 5 只出土即点燃的腐肉（0.6s 钻出 → 1.2s 后爆裂）。
            //    落点半径 210 > 爆心 92+玩家半径，原地站桩不吃爆炸；五边形相邻爆心间留缝。
            const a0 = Rng.float(0, Math.PI * 2);
            for (let i = 0; i < 5; i++) {
                const a = a0 + i * Math.PI * 2 / 5;
                const x = clamp(player.x + Math.cos(a) * 210, 52, CANVAS_W - 52);
                const y = clamp(player.y + Math.sin(a) * 210, 52, PLAYFIELD_BOTTOM - 52);
                game.spawnWarnCircle?.(x, y, 44, 0.6, '#ff6a3d', () => {
                    if (!boss.alive) return;
                    hatchBrood(boss, game, x, y, false, BROOD_FUSE);
                });
            }
        },
    },
];

// ── ch2 钢铁之王·熔炉：熔火喷发 / 磁轨狙击 / 装配流水线 / 熔毁带 ──
const CH2_SKILLS: ChapterBossSkill[] = [
    {
        name: '熔火喷发', exec(boss, player, game) {
            const spots: [number, number][] = [[boss.x, boss.y]];
            for (let i = 0; i < 2; i++) {
                const a = Rng.float(0, Math.PI * 2);
                spots.push([
                    clamp(player.x + Math.cos(a) * Rng.float(80, 280), 60, CANVAS_W - 60),
                    clamp(player.y + Math.sin(a) * Rng.float(80, 280), 60, PLAYFIELD_BOTTOM - 60),
                ]);
            }
            for (const [x, y] of spots) {
                game.spawnWarnCircle?.(x, y, 64, 1.0, '#ff7a24', () => {
                    game.particles?.enemyBurst?.(x, y, 'metal', 56);
                    game.particles?.ignite?.(x, y);
                    if (player.alive && Vec.dist(x, y, player.x, player.y) <= 64 + pr(player)) {
                        player.takeDamage(boss.damage * boss.buffDmgMult * 0.6, game,
                            { impact: { source: boss.hitSource, kind: 'fire' } });
                    }
                });
            }
            game.audio?.playSfx?.('explode', 0.5);
        },
    },
    {
        name: '磁轨狙击', exec(boss, player, game) {
            const angle = Math.atan2(player.y - boss.y, player.x - boss.x);
            game.spawnWarnLine?.(boss.x, boss.y, angle, 1200, 0.9, '#ff9b46', () => {
                if (!boss.alive) return;
                game.enemyBullets?.push({ hitSource: boss.hitSource,
                    x: boss.x + Math.cos(angle) * 40, y: boss.y + Math.sin(angle) * 40,
                    vx: Math.cos(angle) * 980, vy: Math.sin(angle) * 980,
                    damage: boss.damage * boss.buffDmgMult * 0.55, radius: 10, color: '#ff4fb9',
                    life: 1.6, lifeTime: 1.6, owner: 'enemy', isEnemyBullet: true, enemyFx: 'rail',
                });
                // 发射后坐：与磁轨屠夫同款100px位移表现。
                boss.x = clamp(boss.x - Math.cos(angle) * 100, boss.radius, CANVAS_W - boss.radius);
                boss.y = clamp(boss.y - Math.sin(angle) * 100, boss.radius, PLAYFIELD_BOTTOM - boss.radius);
                game.particles?.impact?.(boss.x, boss.y, angle + Math.PI, 1.1, '#ff4fb9');
                game.audio?.playSfx?.('skill_q', 0.7);
            });
        },
    },
    {
        name: '装配流水线', exec(boss, player, game) {
            const rivets = boss.phase >= 3 ? 2 : 1;
            for (let i = 0; i < rivets; i++) {
                const [x, y] = EnemyBase.randomEdgePos(30);
                game.spawnEnemy?.('rivet_beast', x, y);
            }
            for (let i = 0; i < 2; i++) {
                const [x, y] = EnemyBase.randomEdgePos(22);
                game.spawnEnemy?.('shield', x, y);
            }
            game.particles?.enemySignature?.(boss.hitSource, 'summon', boss.x, boss.y);
        },
    },
    {
        name: '熔毁带', exec(boss, player, game) {
            // 2横1竖危险带：相邻预警圆相切拼合成带（r=80、间距160），1.6s后整带喷发。
            const rows = [200, 380, 560];
            const cols = [CANVAS_W / 3, CANVAS_W * 2 / 3];
            const pickedRows = rows.slice().sort(() => Rng.float(-1, 1)).slice(0, 2);
            const pickedCol = cols[Rng.int(0, cols.length - 1)];
            const lane = (x: number, y: number) => game.spawnWarnCircle?.(x, y, 80, 1.6, '#ff7a24', () => {
                game.particles?.enemyBurst?.(x, y, 'metal', 40);
                if (player.alive && Vec.dist(x, y, player.x, player.y) <= 80 + pr(player)) {
                    player.takeDamage(boss.damage * boss.buffDmgMult * 0.7, game,
                        { ignoreIframe: game?.state === 'testRoom', impact: { source: boss.hitSource, kind: 'fire' } });
                }
            });
            for (const y of pickedRows) for (let k = 0; k < 8; k++) lane(80 + k * 160, y);
            // 竖带覆盖 0~PLAYFIELD_BOTTOM(648)：5 圆间距130(相切无缝)，末圆不越界
            for (let k = 0; k < 5; k++) lane(pickedCol, 64 + k * 130);
            game.audio?.playSfx?.('explode', 0.6);
        },
    },
];

// ── ch3 海克斯异变体·无限核：增殖 / 相位滑移 / 辐照池 / 基因风暴 ──
const CH3_SKILLS: ChapterBossSkill[] = [
    {
        name: '增殖', exec(boss, player, game) {
            const hatchlings = (game.enemies || []).filter((e: any) =>
                e.alive && e.type === 'vespa_hatchling').length;
            if (hatchlings < 4) {
                const a = Rng.float(0, Math.PI * 2);
                const x = clamp(boss.x + Math.cos(a) * 110, 40, CANVAS_W - 40);
                const y = clamp(boss.y + Math.sin(a) * 110, 40, PLAYFIELD_BOTTOM - 40);
                game.spawnWarnCircle?.(x, y, 36, 0.7, '#7dff4a', () => {
                    if (!boss.alive) return;
                    game.spawnEnemy?.('vespa_hatchling', x, y);
                    game.particles?.enemyBurst?.(x, y, 'acid', 26);
                });
            } else {
                // 触手上限已满：退化为一次辐照池，保持轮转不空转。
                const a0 = Rng.float(0, Math.PI * 2);
                for (let i = 0; i < 3; i++) {
                    const a = a0 + i * (Math.PI * 2 / 3);
                    game.spawnEnemyAcidHazard?.(boss.x, boss.y,
                        clamp(player.x + Math.cos(a) * 90, 52, CANVAS_W - 52),
                        clamp(player.y + Math.sin(a) * 90, 52, PLAYFIELD_BOTTOM - 52));
                }
            }
        },
    },
    {
        name: '相位滑移', exec(boss, player, game) {
            const base = Math.atan2(player.y - boss.y, player.x - boss.x);
            const a = base + (Rng.chance(0.5) ? 1 : -1) * (80 * Math.PI / 180);
            const lx = clamp(player.x + Math.cos(a) * 260, 60, CANVAS_W - 60);
            const ly = clamp(player.y + Math.sin(a) * 260, 60, PLAYFIELD_BOTTOM - 60);
            game.spawnWarnCircle?.(lx, ly, 40, 0.45, '#7dff4a', () => {
                if (!boss.alive) return;
                game.particles?.explode?.(boss.x, boss.y, '#7dff4a', 36);
                boss.x = lx; boss.y = ly;
                game.particles?.enemyBurst?.(lx, ly, 'acid', 36);
            });
        },
    },
    {
        name: '辐照池', exec(boss, player, game) {
            const a0 = Rng.float(0, Math.PI * 2);
            for (let i = 0; i < 3; i++) {
                const a = a0 + i * (Math.PI * 2 / 3);
                game.spawnEnemyAcidHazard?.(boss.x, boss.y,
                    clamp(player.x + Math.cos(a) * Rng.float(30, 130), 52, CANVAS_W - 52),
                    clamp(player.y + Math.sin(a) * Rng.float(30, 130), 52, PLAYFIELD_BOTTOM - 52));
            }
            game.audio?.playSfx?.('skill_e', 0.45);
        },
    },
    {
        name: '基因风暴', exec(boss, player, game) {
            // 每场随机固定2种变异弹幕（存 _genePatterns），终技时交替释放——
            // 体现「无限核」的不可预测，且每局体验不同。
            if (!boss._genePatterns) {
                const all = [0, 1, 2];
                all.sort(() => Rng.float(-1, 1));
                boss._genePatterns = all.slice(0, 2);
                boss._geneCursor = 0;
            }
            const pattern = boss._genePatterns[boss._geneCursor % boss._genePatterns.length];
            boss._geneCursor++;
            const dmg = boss.damage * boss.buffDmgMult * 0.5;
            if (pattern === 0) {
                // 螺旋弹：双旋臂12发
                const base = Rng.float(0, Math.PI);
                for (let i = 0; i < 12; i++) {
                    const a = base + (i / 6) * Math.PI;
                    game.enemyBullets?.push({ hitSource: boss.hitSource,
                        x: boss.x, y: boss.y, vx: Math.cos(a) * 220, vy: Math.sin(a) * 220,
                        damage: dmg, radius: 10, color: '#66ff9e',
                        life: 3, lifeTime: 3, owner: 'enemy', isEnemyBullet: true, enemyFx: 'homing',
                    });
                }
            } else if (pattern === 1) {
                // 交叉三连追踪
                const base = Math.atan2(player.y - boss.y, player.x - boss.x);
                for (const off of [-0.5, 0, 0.5]) {
                    const a = base + off;
                    game.enemyBullets?.push({ hitSource: boss.hitSource,
                        x: boss.x, y: boss.y, vx: Math.cos(a) * 280, vy: Math.sin(a) * 280,
                        damage: dmg, radius: 12, color: '#7dffd4',
                        life: 4, lifeTime: 4, owner: 'enemy', isEnemyBullet: true,
                        homing: true, enemyFx: 'homing',
                    });
                }
            } else {
                // 扩散蠕虫弹：8发慢速大弹，撞边反弹1次
                for (let i = 0; i < 8; i++) {
                    const a = Rng.float(0, Math.PI * 2);
                    game.enemyBullets?.push({ hitSource: boss.hitSource,
                        x: boss.x, y: boss.y, vx: Math.cos(a) * 130, vy: Math.sin(a) * 130,
                        damage: dmg, radius: 14, color: '#9fff5c',
                        life: 4, lifeTime: 4, owner: 'enemy', isEnemyBullet: true,
                        bounceLeft: 1, enemyFx: 'chaos',
                    });
                }
            }
            game.audio?.playSfx?.('skill_e', 0.6);
        },
    },
];

// ── ch4 混沌深渊·终焉之门：奇点 / 混沌回响 / 空间折叠 / 终焉洪流 ──
const CH4_SKILLS: ChapterBossSkill[] = [
    {
        name: '奇点', exec(boss, player, game) {
            const a = Math.atan2(player.y - boss.y, player.x - boss.x);
            game.enemyBullets?.push({ hitSource: boss.hitSource,
                x: boss.x, y: boss.y, vx: Math.cos(a) * 90, vy: Math.sin(a) * 90,
                damage: boss.damage * boss.buffDmgMult * 0.3, radius: 16, color: '#b06bff',
                life: 3, lifeTime: 3, owner: 'enemy', isEnemyBullet: true, enemyFx: 'chaos',
                attract: { radius: 180, pullSpeed: 130, absorbRadius: 70 },
                burstDmg: boss.damage * boss.buffDmgMult * 0.15,
            });
            game.audio?.playSfx?.('skill_e', 0.6);
        },
    },
    {
        name: '混沌回响', exec(boss, player, game) {
            // 三分身齐射：三个发射点绕本体120°均布，各自朝玩家扇形开火
            //（分身实体成本过高，以幻影弹幕表达，见文件头折衷记录）。
            const base = Math.atan2(player.y - boss.y, player.x - boss.x);
            for (let g = 0; g < 3; g++) {
                const ga = g * (Math.PI * 2 / 3);
                const gx = boss.x + Math.cos(ga) * 70;
                const gy = boss.y + Math.sin(ga) * 70;
                for (let k = -2; k <= 2; k++) {
                    const a = base + k * 0.14;
                    game.enemyBullets?.push({ hitSource: boss.hitSource,
                        x: gx, y: gy, vx: Math.cos(a) * 230, vy: Math.sin(a) * 230,
                        damage: boss.damage * boss.buffDmgMult * 0.45, radius: 9, color: '#c991ff',
                        life: 3, lifeTime: 3, owner: 'enemy', isEnemyBullet: true, enemyFx: 'chaos',
                    });
                }
                game.particles?.enemyBurst?.(gx, gy, 'chaos', 20);
            }
            game.audio?.playSfx?.('skill_e', 0.55);
        },
    },
    {
        name: '空间折叠', exec(boss, player, game) {
            const px = player.x, py = player.y;
            const bx = boss.x, by = boss.y;
            // 双圈预警（Boss当前位 + 玩家锁定位）→ 交换双方位置，交换后附带撕裂伤。
            game.spawnWarnCircle?.(bx, by, 60, 0.6, '#c991ff');
            game.spawnWarnCircle?.(px, py, 60, 0.6, '#c991ff', () => {
                if (!boss.alive || !player.alive) return;
                boss.x = clamp(px, boss.radius, CANVAS_W - boss.radius);
                boss.y = clamp(py, boss.radius, PLAYFIELD_BOTTOM - boss.radius);
                const r = pr(player);
                const next = game.moveInArena?.(bx, by, 0, 0, r)
                    ?? { x: clamp(bx, r, CANVAS_W - r), y: clamp(by, r, PLAYFIELD_BOTTOM - r) };
                player.x = next.x; player.y = next.y;
                game.particles?.explode?.(boss.x, boss.y, '#c991ff', 56);
                game.screenShake?.shake?.(9, 0.28);
                player.takeDamage(boss.damage * boss.buffDmgMult * 0.35, game,
                    { ignoreIframe: game?.state === 'testRoom', impact: { source: boss.hitSource, kind: 'chaos' } });
                // 交换后立即接一发普攻，兑现"被拉到Boss脸上"的压迫。
                chapterBossBasicAttack(boss.chapter, boss, player, game);
            });
            game.audio?.playSfx?.('skill_q', 0.6);
        },
    },
    {
        name: '终焉洪流', exec(boss, player, game) {
            // 6秒持续终技：每1.2s上下边缘各一排预警线→弹幕（见 chapterBossPassives
            // 的推进器），每次排弹有概率从边缘涌入精英（场上上限4）。
            boss._floodLeft = 5;
            boss._floodCd = 0.9;
            game.audio?.playSfx?.('boss_roar', 0.7);
        },
    },
];

export const CHAPTER_BOSS_SKILLS: Record<number, ChapterBossSkill[]> = {
    1: CH1_SKILLS,
    2: CH2_SKILLS,
    3: CH3_SKILLS,
    4: CH4_SKILLS,
};

/** 普攻（原 _useSkill 的 ch1~ch4 弹型保留为基础轮；ch3 弹数随阶段增长=被动「进化」）。 */
export function chapterBossBasicAttack(chapter: number, boss: any, player: any, game: any): void {
    if (chapter === 1) {
        for (let i = -1; i <= 1; i++) {
            const a = Math.atan2(player.y - boss.y, player.x - boss.x) + i * 0.3;
            game.enemyBullets?.push({ hitSource: boss.hitSource,
                x: boss.x, y: boss.y, vx: Math.cos(a) * 220, vy: Math.sin(a) * 220,
                damage: boss.damage * boss.buffDmgMult * 0.6, radius: 10, color: '#44ff00',
                life: 3, lifeTime: 3, owner: 'enemy', isEnemyBullet: true, enemyFx: 'poison',
            });
        }
    } else if (chapter === 2) {
        for (let i = 0; i < 8; i++) {
            const a = (i / 8) * Math.PI * 2 + boss._animTime;
            game.enemyBullets?.push({ hitSource: boss.hitSource,
                x: boss.x, y: boss.y, vx: Math.cos(a) * 200, vy: Math.sin(a) * 200,
                damage: boss.damage * boss.buffDmgMult * 0.5, radius: 10, color: '#ffad42',
                life: 3, lifeTime: 3, owner: 'enemy', isEnemyBullet: true, enemyFx: 'gear',
            });
        }
    } else if (chapter === 3) {
        // 被动·进化：每损失一档血（进入新阶段）普攻弹数+1。
        const count = 1 + Math.max(0, boss.phase - 1);
        for (let i = 0; i < count; i++) {
            const [dx, dy] = Vec.normalize(player.x - boss.x, player.y - boss.y);
            const off = count > 1 ? (i - (count - 1) / 2) * 0.35 : 0;
            const a = Math.atan2(dy, dx) + off;
            game.enemyBullets?.push({ hitSource: boss.hitSource,
                x: boss.x, y: boss.y, vx: Math.cos(a) * 300, vy: Math.sin(a) * 300,
                damage: boss.damage * boss.buffDmgMult * 0.8, radius: 13, color: '#ff4da6',
                life: 4, lifeTime: 4, owner: 'enemy', isEnemyBullet: true,
                homing: true, enemyFx: 'homing',
            });
        }
    } else {
        for (let i = 0; i < 12; i++) {
            const a = Rng.float(0, Math.PI * 2);
            game.enemyBullets?.push({ hitSource: boss.hitSource,
                x: boss.x, y: boss.y,
                vx: Math.cos(a) * Rng.float(150, 350), vy: Math.sin(a) * Rng.float(150, 350),
                damage: boss.damage * boss.buffDmgMult * 0.7, radius: 11, color: '#ffe066',
                life: 3, lifeTime: 3, owner: 'enemy', isEnemyBullet: true, enemyFx: 'chaos',
            });
        }
    }
}

/** 每帧被动（BossController 调度器调用）：食腐 / 酸雨推进 / 炽热装甲 / 终焉洪流推进。 */
export function chapterBossPassives(boss: any, dt: number, player: any, game: any): void {
    const ch = boss.chapter;
    if (ch === 1) {
        // 食腐：每14s（首次10s）吞食300内一只小怪（直接消化，不掉落不计击杀）回5%血。
        // 腐肉护卫驻守领主身后，清不掉就一定被吃——给玩家"别留小怪给Boss吃"的压力。
        boss._scavCd = (boss._scavCd ?? 10) - dt;
        if (boss._scavCd <= 0) {
            boss._scavCd = 14;
            const prey = (game.enemies || []).find((e: any) => e.alive && !e.isBoss &&
                !e.isMiniBoss && Vec.dist(e.x, e.y, boss.x, boss.y) <= 300);
            if (prey) {
                prey.hp = 0;
                prey.alive = false;
                boss.hp = Math.min(boss.maxHp, boss.hp + boss.maxHp * 0.05);
                game.particles?.heal?.(boss.x, boss.y);
                game.particles?.explode?.(prey.x, prey.y, '#7dff6a', 26);
                game.floatingText?.spawn?.(boss.x, boss.y - 90, '进食 +5%', '#7dff6a', 15, true);
            }
        }
        // 酸雨弹幕推进：每0.45s落一波，落点按玩家实时速度（逐帧位移估计）前探。
        const rain = boss._rain;
        if (rain) {
            const step = Math.max(dt, 1e-3);
            const ivx = (player.x - rain.px) / step, ivy = (player.y - rain.py) / step;
            const isp = Math.hypot(ivx, ivy), capV = isp > 900 ? 900 / isp : 1;
            rain.vx = rain.vx * 0.6 + ivx * capV * 0.4;
            rain.vy = rain.vy * 0.6 + ivy * capV * 0.4;
            rain.px = player.x; rain.py = player.y;
            rain.cd -= dt;
            if (rain.cd <= 0) {
                rain.left--;
                rain.cd += 0.45;
                dropAcidWave(boss, player, game);
                if (rain.left <= 0) boss._rain = null;
            }
        }
    } else if (ch === 2) {
        // 炽热装甲：每损失25%血护甲+15（最多3档），炉温外化为可见的坦度增长。
        const ratio = boss.hp / boss.maxHp;
        const tier = ratio <= 0.25 ? 3 : ratio <= 0.5 ? 2 : ratio <= 0.75 ? 1 : 0;
        if (tier > (boss._heatTier ?? 0)) {
            boss._heatTier = tier;
            boss.armor += 15;
            game.particles?.enemyBurst?.(boss.x, boss.y, 'metal', 40);
            game.floatingText?.spawn?.(boss.x, boss.y - 90, `炽热装甲 +15（${tier}档）`, '#ff8b2c', 15, true);
        }
    } else if (ch === 4) {
        // 终焉洪流推进：剩余排数>0时每1.2s上下边缘各一排弹幕，穿插精英。
        if ((boss._floodLeft ?? 0) > 0) {
            boss._floodCd -= dt;
            if (boss._floodCd <= 0) {
                boss._floodLeft--;
                boss._floodCd = 1.2;
                const dmg = boss.damage * boss.buffDmgMult * 0.5;
                const row = (fromTop: boolean, x: number) => {
                    const y = fromTop ? 20 : PLAYFIELD_BOTTOM - 20;
                    const angle = fromTop ? Math.PI / 2 : -Math.PI / 2;
                    game.spawnWarnLine?.(x, y, angle, PLAYFIELD_BOTTOM, 0.8, '#c991ff', () => {
                        if (!boss.alive) return;
                        for (let k = -2; k <= 2; k++) {
                            const a = angle + k * 0.18;
                            game.enemyBullets?.push({ hitSource: boss.hitSource,
                                x, y, vx: Math.cos(a) * 190, vy: Math.sin(a) * 190,
                                damage: dmg, radius: 9, color: '#c991ff',
                                life: 4, lifeTime: 4, owner: 'enemy', isEnemyBullet: true,
                                enemyFx: 'chaos',
                            });
                        }
                        game.audio?.playSfx?.('skill_e', 0.4);
                    });
                };
                row(true, Rng.float(100, CANVAS_W - 100));
                row(false, Rng.float(100, CANVAS_W - 100));
                const elites = (game.enemies || []).filter((e: any) => e.alive && e.isElite).length;
                if (elites < 4 && Rng.chance(0.25)) {
                    const [x, y] = EnemyBase.randomEdgePos(22);
                    game.spawnEnemy?.('elite_grunt', x, y);
                }
            }
        }
    }
}
