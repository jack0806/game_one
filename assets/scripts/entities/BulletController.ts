import { enemyProjectileArt, enemyProjectileSize } from '../data/CombatArtDB';
// ============================================================
//  BulletController.ts — 子弹对象池（Cocos Creator 3.x）
// ============================================================
import { Node, Sprite, Color, UITransform } from 'cc';
import { Vec, Rng, clamp } from '../core/MathUtils';
import { CANVAS_W, PLAYFIELD_BOTTOM } from '../core/Constants';
import { applyArtSprite, applyAnimationFrame } from '../core/SpriteUtils';
import { EFFECT_ANIMATIONS } from '../data/EffectAnimationDB';
import { applyElementMark } from '../data/AugmentDB';
import { GameConfig } from '../data/GameConfig';
import { kleptoCaptureBullet } from '../data/CharacterDB';

export interface BulletData {
    active:       boolean;
    x: number;   y: number;
    vx: number;  vy: number;
    damage:       number;
    radius:       number;
    pierce:       number;
    pierceLeft:   number;
    bounce:       number;
    bounceLeft:   number;
    lifeTime:     number;
    life:         number;
    color:        string;
    owner:        string;
    charKey:      string;
    hitEnemies:   Set<any>;
    isCrit:       boolean;
    onHitCb:      ((b: BulletData, e: any) => void) | null;
    novaMode:     boolean;
    infinite:     boolean;
    isEnemyBullet: boolean;
    homing:       boolean;
    /** 发射者的美术身份，回池时清空。 */
    hitSource?: string;
    /** 敌弹特效标签：同色威胁也以轮廓区分（毒镖≠Boss毒球）。 */
    enemyFx?:     'poison' | 'toxin_dart' | 'gear' | 'homing' | 'chaos' |
        'needle' | 'frost' | 'arc' | 'rail' | 'water_bomb' | 'water_spike' |
        'shrimp_spike' | 'venom_sting' | 'sonic' | 'beam' | 'blade';
    /** 敌弹破盾：命中玩家先清空护盾再结算伤害（锯齿剑虾尖刺/无人机声波）。 */
    pierceShield?: boolean;
    /** 敌弹 DoT：命中玩家后挂持续伤害（毒刺/高能光束），可叠加。 */
    dot?:         { dps: number; dur: number; color?: string };
    /** 冰流命中后刷新同名减速，不叠层。 */
    slow?:        { mult: number; dur: number };
    /** 敌弹撞边爆炸：bounceLeft 耗尽后再次撞到屏幕边缘直接爆炸（深水炸弹）。 */
    bounceExplode?: boolean;
    /** 奇点弹（ch4 终焉之门·敌人技能优化方案）：吸引半径内玩家、吸收玩家子弹，寿命耗尽按吸收数射回追踪弹。 */
    attract?: { radius: number; pullSpeed: number; absorbRadius?: number };
    /** 奇点已吸收的玩家子弹数（决定爆发射回数量）。 */
    _absorbed?: number;
    /** 奇点爆发时每发追踪弹的伤害。 */
    burstDmg?: number;
    /** 敌弹终点爆炸：寿命耗尽/出界时在最后位置爆炸（海之霸主水刺/灭世机神追踪导弹脱靶），命中玩家时也炸。 */
    explodeOnExpire?: boolean;
    /** 终点爆炸半径（缺省 90）与爆炸颜色（缺省水蓝），供不同弹种定制。 */
    explodeRadius?: number;
    explodeColor?: string;
    /** 玩家子弹延时加速（凯尔大招）：存活超过 speedUpAfter 秒后弹速×speedUpMult（只加速一次）。 */
    speedUpAfter?: number;
    speedUpMult?: number;
    _spedUp?: boolean;
    /** 追踪弹锁定目标（玩家弹）；加速瞬间清空重锁，目标死亡自动重锁最近存活敌人。 */
    _homingTarget?: any;
    /** 保留锁定（凯尔E弱点弹）：锁定目标死亡后不重锁、直飞耗尽——
     *  保证"一个目标一枚子弹"，不会多弹汇聚到同一个新目标身上。 */
    keepLock?: boolean;
    /** 元素飞弹（海克斯19 元素暴击）：命中时给目标打对应元素印记，集齐引爆。 */
    element?: 'water' | 'fire' | 'earth' | 'wind' | 'thunder' | 'frost' | 'light' | 'shadow';
    /** 穿透衰减（冰霜狙击手被动·穿甲弹）：每穿透一个目标 b.damage 乘该系数。 */
    pierceDecay?: number;
    trailCd?:     number;
    /** 每个池槽持有独立弹体 Sprite，友敌都不会因共享特效池耗尽而消失。 */
    node?:        Node;
    sprite?:      Sprite;
    [key: string]: any;
}

/** Every pooled bullet permanently owns a Node+Sprite (parented once, toggled active/inactive) — avoids per-shot new Node()/destroy() churn. */
function makeBullet(parent?: Node): BulletData {
    let node: Node | undefined;
    let sprite: Sprite | undefined;
    if (parent) {
        node = new Node('Bullet');
        node.setParent(parent);
        node.addComponent(UITransform).setContentSize(10, 10);
        sprite = node.addComponent(Sprite);
        sprite.sizeMode = Sprite.SizeMode.CUSTOM;
        node.active = false;
    }
    return {
        active: false, x: 0, y: 0, vx: 0, vy: 0,
        damage: 10, radius: 5, pierce: 0, pierceLeft: 0,
        bounce: 0, bounceLeft: 0, lifeTime: 1.5, life: 0,
        color: '#00ffcc', owner: 'player', charKey: '',
        hitEnemies: new Set(), isCrit: false, onHitCb: null,
        novaMode: false, infinite: false, isEnemyBullet: false, homing: false,
        enemyFx: undefined, trailCd: 0,
        node, sprite,
    };
}

function resetBullet(b: BulletData): void {
    b.achievementSource = undefined;
    b.active = false; b.x = 0; b.y = 0; b.vx = 0; b.vy = 0;
    b.damage = 10; b.radius = 5; b.pierce = 0; b.pierceLeft = 0;
    b.bounce = 0; b.bounceLeft = 0; b.lifeTime = 1.5; b.life = 0;
    b.color = '#00ffcc'; b.owner = 'player'; b.charKey = '';
    b.hitEnemies.clear(); b.isCrit = false; b.onHitCb = null;
    b.novaMode = false; b.infinite = false; b.isEnemyBullet = false; b.homing = false;
    b.enemyFx = undefined; b.hitSource = undefined; b.trailCd = 0;
    b.pierceShield = false; b.dot = undefined; b.slow = undefined; b.bounceExplode = false; b.explodeOnExpire = false;
    b.attract = undefined; b._absorbed = 0; b.burstDmg = undefined;
    b.explodeRadius = undefined; b.explodeColor = undefined;
    b.speedUpAfter = undefined; b.speedUpMult = undefined; b._spedUp = false;
    b._homingTarget = undefined; b.element = undefined; b.keepLock = false; b.pierceDecay = undefined;
    // node/sprite are left untouched here — they're permanent per-slot resources,
    // toggled active/inactive in spawn()/_release(), not reallocated.
    if (b.node) b.node.active = false;
}

// ── 敌人碰撞空间网格（2026-11-18 性能优化） ──────────────────
// 怪多 + 穿透弹（骨刺/冰晶穿刺/无限穿透普攻）场景下，原实现每颗子弹每帧
// 对全量敌人做 O(子弹×敌人) 距离扫描，且逐弹 concat 临时目标数组——
// 数百颗活跃子弹时每帧数千次数组分配，GC 压力造成周期性卡顿。
// 网格每帧重建一次（O(敌人数)，敌人会移动不能跨帧复用），子弹只查询
// 邻近格子里的候选；格数组/候选数组全程复用，稳态零分配。
const GRID_CELL = 96;
const GRID_COLS = Math.ceil((CANVAS_W + GRID_CELL) / GRID_CELL);
const GRID_ROWS = Math.ceil((PLAYFIELD_BOTTOM + GRID_CELL) / GRID_CELL);

export class EnemyGrid {
    private _cells: any[][] = [];
    private _qid = 0;

    constructor() {
        for (let i = 0; i < GRID_COLS * GRID_ROWS; i++) this._cells.push([]);
    }

    /** 重建：每个目标按自身 AABB 插入所有覆盖格（负坐标/越界统一钳到边缘格）。 */
    build(targets: any[]): void {
        for (const cell of this._cells) cell.length = 0;
        for (const e of targets) {
            if (!e || e.x === undefined || e.y === undefined) continue;
            const r = e.radius ?? 10;
            const c0 = Math.max(0, Math.floor((e.x - r) / GRID_CELL));
            const c1 = Math.min(GRID_COLS - 1, Math.floor((e.x + r) / GRID_CELL));
            const r0 = Math.max(0, Math.floor((e.y - r) / GRID_CELL));
            const r1 = Math.min(GRID_ROWS - 1, Math.floor((e.y + r) / GRID_CELL));
            for (let row = r0; row <= r1; row++)
                for (let col = c0; col <= c1; col++)
                    this._cells[row * GRID_COLS + col].push(e);
        }
    }

    /**
     * 收集查询圆包围盒覆盖格内的全部候选到 out（复用数组，返回前已清空）。
     * 跨多格的大体型目标用查询印章（_gridQ）去重，保证每目标至多出现一次。
     */
    query(x: number, y: number, r: number, out: any[]): any[] {
        out.length = 0;
        const qid = ++this._qid;
        const c0 = Math.max(0, Math.floor((x - r) / GRID_CELL));
        const c1 = Math.min(GRID_COLS - 1, Math.floor((x + r) / GRID_CELL));
        const r0 = Math.max(0, Math.floor((y - r) / GRID_CELL));
        const r1 = Math.min(GRID_ROWS - 1, Math.floor((y + r) / GRID_CELL));
        for (let row = r0; row <= r1; row++)
            for (let col = c0; col <= c1; col++)
                for (const e of this._cells[row * GRID_COLS + col]) {
                    if (e._gridQ === qid) continue;
                    e._gridQ = qid;
                    out.push(e);
                }
        return out;
    }
}

export class BulletPool {
    private _pool:   BulletData[] = [];
    private _active: BulletData[] = [];
    /** Parent for pooled bullets' Sprite nodes; undefined in headless/test contexts (no Node created). */
    private _parent?: Node;
    /** 敌人空间网格：每帧重建一次，玩家子弹碰撞只查邻近格（见 EnemyGrid）。 */
    private _grid = new EnemyGrid();
    /** 网格查询候选复用数组（所有子弹共用，query 内先清空）。 */
    private _cand: any[] = [];

    constructor(size = 400, parent?: Node) {
        this._parent = parent;
        for (let i = 0; i < size; i++) this._pool.push(makeBullet(parent));
    }

    spawn(cfg: Partial<BulletData>): BulletData {
        const b = this._pool.length ? this._pool.pop()! : makeBullet(this._parent);
        resetBullet(b);
        Object.assign(b, cfg);
        b.active = true;
        b.hitEnemies = new Set();
        b.life = 0;

        // 只要调用方提供 charKey 就使用角色弹丸美术；敌弹不提供 charKey，
        // 从 CombatArtDB 选择敌方弹体，独立节点随真实弹道移动。
        if (b.node && b.sprite) {
            if (!b.isEnemyBullet && b.owner !== 'enemy' && b.charKey) {
                b.node.active = true;
                const diameter = (b.radius ?? 5) * 2;
                // 新弹丸素材统一朝右并采用横向构图；显示区域保持长宽比，
                // 不再把素材压回纯色圆点。大口径技能弹会按碰撞半径同步放大。
                b.node.getComponent(UITransform)!.setContentSize(
                    Math.max(18, diameter * 2.6), Math.max(8, diameter * 1.15),
                );
                if (b.charKey === 'via' || b.charKey === 'mortis') {
                    // 钥矢是横向画布、骨矛是方形画布，保留各自构图和厚度。
                    const size = Math.max(32, Math.min(60, diameter * 2.8));
                    b.node.getComponent(UITransform)!.setContentSize(size, b.charKey === 'via' ? size * 0.5 : size);
                    b.sprite.trim = false;
                }
                b.node.setRotationFromEuler(0, 0, -Math.atan2(b.vy, b.vx) * 180 / Math.PI);
                applyArtSprite(b.sprite, `bullet_${b.charKey}`);
                // 保留素材自身的金属、亮核与尾焰层次；纯色染色会再次把它压成色块。
                b.sprite.color = new Color(255, 255, 255, 255);
            } else {
                const art = enemyProjectileArt(b.enemyFx, b.hitSource);
                b.node.active = true;
                const width = enemyProjectileSize(b.radius, art);
                b.node.getComponent(UITransform)!.setContentSize(width, width * art.aspect);
                b.sprite.trim = false;
                b.sprite.color = new Color(255, 255, 255, 255);
                b.node.setRotationFromEuler(0, 0, -Math.atan2(b.vy, b.vx) * 180 / Math.PI);
                const clip = EFFECT_ANIMATIONS[art.key];
                if (clip) applyAnimationFrame(b.sprite, clip, clip.frames[0]);
                else applyArtSprite(b.sprite, art.key);
            }
        }

        this._active.push(b);
        return b;
    }

    fire(x: number, y: number, dx: number, dy: number, dmg: number, opts: any = {}): BulletData {
        return this.spawn({
            x, y,
            vx: dx * (opts.speed || 500), vy: dy * (opts.speed || 500),
            damage: dmg, radius: opts.r || opts.radius || 5,
            color: opts.color || '#2af', owner: opts.owner || 'turret',
            charKey: opts.charKey || '',
            lifeTime: opts.lifeTime || 1.8,
            pierceLeft: opts.pierce || 0, bounceLeft: opts.bounce || 0,
        });
    }

    private _release(b: BulletData): void {
        const i = this._active.indexOf(b);
        if (i >= 0) {
            this._active.splice(i, 1);
            b.active = false;
            if (b.node) b.node.active = false;
            this._pool.push(b);
        }
    }

    // ── 更新（仅处理玩家/炮台子弹） ──────────────────────
    update(dt: number, enemies: any[], player: any, game: any): void {
        // 2026-11-18 性能优化：合并目标与网格重建每帧只做一次——原实现每颗
        // 子弹每帧都 concat 机制物目标（还要先分配一次 getEnemyMechanismTargets
        // 数组），数百颗活跃子弹时每帧数千次临时分配，是怪多穿透弹卡顿的
        // GC 压力源；机制物只在极少 Boss 战存在，空列表时直接用 enemies 原数组。
        const mech = game.getEnemyMechanismTargets?.();
        const targets = mech && mech.length ? enemies.concat(mech) : enemies;
        // 空目标也要重建（build 先清空全部格子）：避免持有上一帧的陈旧引用
        this._grid.build(targets);
        for (let i = this._active.length - 1; i >= 0; i--) {
            const b = this._active[i];
            if (b.isEnemyBullet || b.owner === 'enemy') continue;

            const startX = b.x, startY = b.y;
            b.x += b.vx * dt;
            b.y += b.vy * dt;
            b.life += dt;
            // 高大残骸对普通、穿透、反弹与追踪弹使用相同的线段扫掠。
            // 范围伤害保留机制例外，碰墙引爆但弹体不能穿墙。
            if (game.firstArenaBulletHit?.(startX, startY, b.x, b.y, b.radius)) {
                game.particles?.hit?.(b.x, b.y, b.color);
                if (b.explodeOnExpire) this._explodePlayerBullet(b, player, game);
                this._release(b); continue;
            }

            // 延时加速（凯尔大招）：存活超过 speedUpAfter 秒后弹速×speedUpMult，只加速一次。
            // 加速瞬间清空旧锁定，下一帧重新锁定最近敌人——"加速后锁定怪物位置"。
            if (b.speedUpAfter !== undefined && b.speedUpMult && !b._spedUp && b.life >= b.speedUpAfter) {
                b._spedUp = true;
                b.vx *= b.speedUpMult;
                b.vy *= b.speedUpMult;
                b._homingTarget = undefined;
            }

            // 追踪逻辑（制导蜂群/元素飞弹等）：锁定最近存活敌人，目标死亡后重新锁定。
            // 场上存在存活 Boss 时优先锁定最近的 Boss（凯尔大招"有boss优先锁boss"）。
            // 隐身/飞空的隐藏单位不吃索敌优先级（无敌期间追踪弹全浪费），
            // 只有场上再无可见目标时才回退锁定隐藏目标。
            if (b.homing) {
                let nearest = b._homingTarget;
                if (nearest && !nearest.alive) {
                    nearest = undefined; b._homingTarget = undefined;
                    // 弱点弹(keepLock)：锁定目标死亡即直飞耗尽,不重锁
                    if (b.keepLock) b.homing = false;
                }
                if (!nearest && b.homing) {   // keepLock 关闭追踪后本帧起不再重锁
                    const isHidden = (e: any) => !!e.invisible || ((e as any).mechSkyT ?? 0) > 0;
                    const pickNearest = (pred: (e: any) => boolean, allowHidden: boolean) => {
                        let found: any = undefined;
                        let bestD = Infinity;
                        for (const e of enemies) {
                            if (!e.alive || !pred(e)) continue;
                            if (!allowHidden && isHidden(e)) continue;
                            const d = (e.x - b.x) ** 2 + (e.y - b.y) ** 2;
                            if (d < bestD) { bestD = d; found = e; }
                        }
                        return found;
                    };
                    nearest = pickNearest(e => !!e.isBoss, false)      // 可见 Boss 优先
                        ?? pickNearest(e => true, false)               // 最近的可见敌人
                        ?? pickNearest(e => !!e.isBoss, true)          // 回退：隐藏 Boss
                        ?? pickNearest(e => true, true);               // 回退：隐藏敌人
                    b._homingTarget = nearest;
                }
                if (nearest) {
                    const [dx, dy] = [nearest.x - b.x, nearest.y - b.y];
                    const spd = Math.hypot(b.vx, b.vy);
                    const [ndx, ndy] = [dx / (Math.hypot(dx, dy) || 1), dy / (Math.hypot(dx, dy) || 1)];
                    b.vx += ndx * spd * dt * 3; b.vy += ndy * spd * dt * 3;
                    const ns = Math.hypot(b.vx, b.vy);
                    if (ns > 0) { b.vx = b.vx / ns * spd; b.vy = b.vy / ns * spd; }
                }
            }

            // 边界弹射
            if (b.bounceLeft > 0) {
                if (b.x < b.radius || b.x > CANVAS_W - b.radius) { b.vx *= -1; b.x = clamp(b.x, b.radius, CANVAS_W - b.radius); b.bounceLeft--; }
                if (b.y < b.radius || b.y > PLAYFIELD_BOTTOM - b.radius) { b.vy *= -1; b.y = clamp(b.y, b.radius, PLAYFIELD_BOTTOM - b.radius); b.bounceLeft--; }
            } else if (!b.infinite) {
                if (b.x < -20 || b.x > CANVAS_W + 20 || b.y < -20 || b.y > PLAYFIELD_BOTTOM + 20 || b.life > b.lifeTime) {
                    // 终点爆炸（凯尔大招"打不着怪不白消失"）：到期/出界时对敌人造成半径范围伤害
                    if (b.explodeOnExpire) {
                        this._explodePlayerBullet(b, player, game, clamp(b.x, 0, CANVAS_W), clamp(b.y, 0, PLAYFIELD_BOTTOM));
                    }
                    this._release(b); continue;
                }
            }

            // 方案D 延展力场Lv3「贯穿力场」：飞行进度达阈值后一次性获得 +1 穿透
            if (player.stats.perkRangePierce && !b._perkPierce && b.lifeTime > 0
                && (1 - b.life / b.lifeTime) >= GameConfig.get('perkRangePierceFrom')) {
                b._perkPierce = true;
                b.pierceLeft = (b.pierceLeft ?? 0) + 1;
            }

            // 碰撞检测 vs 敌人：只查网格邻近格的候选（取代全量 O(子弹×敌人) 扫描；
            // 候选数组所有子弹共用复用，跨格大目标已按查询印章去重）
            let released = false;
            const candidates = this._grid.query(b.x, b.y, b.radius, this._cand);
            for (const e of candidates) {
                if (!e.alive || b.hitEnemies.has(e)) continue;
                // 玩家子弹穿透隐身/飞空的隐藏单位：它们无敌，撞上只会被隐形"吃弹"，
                // 还挡住射向其后方真实目标的火力（隐身结束恢复可命中）
                if (!b.isEnemyBullet && b.owner !== 'enemy'
                    && (!!e.invisible || ((e as any).mechSkyT ?? 0) > 0)) continue;
                const hitR = b.radius + e.radius;
                if (Vec.dist2(b.x, b.y, e.x, e.y) < hitR * hitR) {
                    const leaveAchievementSource = game.achievementTracker?.enter(b.achievementSource);
                    try {
                    b.hitEnemies.add(e);
                    let dmg = b.damage;
                    // 方案D 延展力场Lv2「力场透镜」：子弹飞行最远段命中伤害加成
                    const perkFrac = b.lifeTime > 0 ? Math.max(0, Math.min(1, 1 - b.life / b.lifeTime)) : 0;
                    if (player.stats.perkFarShot && perkFrac >= GameConfig.get('perkFarShotFrom')) {
                        dmg *= 1 + player.stats.perkFarShot;
                    }
                    // 方案D 土元素Lv2「厚重」：每已穿透一个目标，伤害递增
                    if (player.stats.perkPierceBonus) {
                        if (b._pierce0 === undefined) b._pierce0 = b.pierceLeft ?? 0;
                        const pierceUsed = Math.max(0, b._pierce0 - (b.pierceLeft ?? 0));
                        if (pierceUsed > 0) dmg *= 1 + pierceUsed * player.stats.perkPierceBonus;
                    }
                    // 方案D 水元素Lv3「冰点」：对减速目标的未暴子弹按加成概率转暴
                    if (!b.isCrit && player.stats.perkFrostCrit && (e.slowMult ?? 1) < 1
                        && Rng.chance(GameConfig.get('perkFrostCrit'))) {
                        dmg *= (1 + (player.stats.critDmg || 0.5));
                        if (e.isBoss) dmg *= 0.75;
                        b.isCrit = true;
                        game.floatingText?.spawn(e.x, e.y - 20, '冰点·暴击！', '#a8ecff', 14, true);
                    }
                    if (b.isCrit) {
                        dmg *= (1 + (player.stats.critDmg || 0.5));
                        // 大Boss威压：受到的暴击伤害减免25%
                        if (e.isBoss) dmg *= 0.75;
                        game.floatingText?.spawn(e.x, e.y - 20, '暴击！', '#ffd700', 14, true);
                    }
                    if ((e.isElite || e.isBoss) && player.stats.eliteBonus) dmg *= (1 + player.stats.eliteBonus);
                    // 实习刺客(海克斯27)：隐身后的下一次攻击造成 200% 伤害
                    if (player.stats?.assassinStrike) {
                        if (b.achievementSource) b.achievementSource.assassin = true;
                        player.stats.assassinStrike = false;
                        dmg *= 2;
                        game.floatingText?.spawn(e.x, e.y - 34, '刺客突袭 ×2！', '#7dff9e', 17, true);
                    }
                    // 被动：冻结要害×freezeBonus（对齐 CharacterDB.ts liana 的 desc 描述）
                    if (e.frozen > 0 && player.stats.freezeBonus) dmg *= player.stats.freezeBonus;
                    const actualDamage = e.takeDamage(dmg, player, game);
                    // 方案D 风元素Lv2「风压」：命中概率推开小兵（Boss/精英/小首领免疫）
                    if (player.stats.perkWindPush && e.alive && !e.isBoss && !e.isElite && !e.isMiniBoss
                        && Rng.chance(GameConfig.get('perkWindPushChance'))) {
                        const [wdx, wdy] = Vec.normalize(b.vx, b.vy);
                        e.x = clamp(e.x + wdx * GameConfig.get('perkWindPushDist'), e.radius, CANVAS_W - e.radius);
                        e.y = clamp(e.y + wdy * GameConfig.get('perkWindPushDist'), e.radius, PLAYFIELD_BOTTOM - e.radius);
                    }
                    player.applyAttackLifesteal?.(actualDamage === undefined ? dmg : actualDamage, game);
                    // 元素飞弹（海克斯19）：命中即打元素印记，集齐 2 种不同元素引爆
                    if (b.element) applyElementMark(e, b.element, b.damage, player, game);
                    // 海克斯19 元素暴击：子弹暴击时触发（伤害结算后分发）
                    if (b.isCrit) game.augmentManager?.dispatchCrit?.(player, e, dmg, game);
                    if (b.onHitCb) b.onHitCb(b, e);
                    // 时空行者被动：子弹命中额外结算15%真实伤害（无视护盾/护甲/隐身/无敌）
                    if (player.stats?.trueDamageRate && e.takeTrueDamage) {
                        e.takeTrueDamage(dmg * player.stats.trueDamageRate, player, game);
                    }
                    // 格雷夫被动：洞察标记命中消耗（追加20%穿甲）+ 荆棘刺鞭二段（当前伤害75%）
                    player.consumeInsightMark?.(e, game, dmg);
                    player.thornSecondStage?.(e, game, dmg);
                    if (actualDamage > 0) {
                        game.floatingText?.spawn(e.x + Rng.float(-10, 10), e.y - 10, Math.ceil(dmg).toString(), b.isCrit ? '#ffd700' : '#fff', b.isCrit ? 16 : 13, b.isCrit);
                        game.particles?.hit(b.x, b.y, b.color);
                    } else {
                        // 无敌/隐身/格挡：普通伤害被免疫。若攻击携带真伤（时空行者被动），
                        // 显示真伤掉血数字而非"免疫"——否则满屏"免疫"+血条隐藏会让人误以为完全不掉血
                        const trueRate = player.stats?.trueDamageRate ?? 0;
                        if (trueRate > 0) {
                            game.floatingText?.spawn(e.x, e.y - 14, `-${Math.ceil(dmg * trueRate)}真伤`, '#c8a2ff', 13, false);
                        } else {
                            game.floatingText?.spawn(e.x, e.y - 14, '免疫', '#9fb4c8', 12, false);
                        }
                    }
                    game.augmentManager?.dispatchHit(player, e, dmg, game);
                    if (b.pierceLeft <= 0 && !b.infinite) {
                        // 穿透耗尽释放：命中后的炮弹同样以半径爆炸收尾（凯尔大招每个炮弹50半径伤害）
                        if (b.explodeOnExpire) {
                            game.spawnExplosion?.(player, b.x, b.y, b.damage, b.explodeRadius ?? 50, game);
                        }
                        this._release(b); released = true; break;
                    }
                    else {
                        b.pierceLeft = Math.max(0, b.pierceLeft - 1);
                        // 穿甲弹：穿透目标后弹体当前伤害衰减，后续命中按衰减值结算
                        if (b.pierceDecay) b.damage *= b.pierceDecay;
                    }
                    } finally { leaveAchievementSource?.(); }
                }
            }
            if (released) continue;
        }
    }

    // ── 敌人子弹 vs 玩家 ──────────────────────────────────
    updateEnemyBullets(dt: number, player: any, game: any): void {
        for (let i = this._active.length - 1; i >= 0; i--) {
            const b = this._active[i];
            if (!b.isEnemyBullet && b.owner !== 'enemy') continue;
            // 盗神·薇娅：E截取(150码收入囊中→销毁敌弹) / R掠夺(领域内折转为射向怪物的玩家弹)
            if (player.stats?.klepto) {
                const verdict = kleptoCaptureBullet(b, player, game);
                if (verdict !== 'pass') { this._release(b); continue; }
            }
            if (b.homing && player.alive && !player.untargetable) {
                const [dx, dy] = Vec.normalize(player.x - b.x, player.y - b.y);
                const speed = Math.max(1, Math.hypot(b.vx, b.vy));
                b.vx += dx * speed * dt * 2.5;
                b.vy += dy * speed * dt * 2.5;
                const nextSpeed = Math.hypot(b.vx, b.vy) || speed;
                b.vx = b.vx / nextSpeed * speed;
                b.vy = b.vy / nextSpeed * speed;
            }
            const startX = b.x, startY = b.y;
            b.x += b.vx * dt; b.y += b.vy * dt; b.life += dt;
            // 奇点弹：吸引半径内玩家向弹心位移（越近拉力越强），并吸收范围内玩家子弹。
            // 拉动止步于碰撞圈外——否则玩家被拉进弹心直接命中释放，奇点永远等不到坍缩。
            if (b.attract) {
                if (player.alive && !player.untargetable) {
                    const adx = b.x - player.x, ady = b.y - player.y;
                    const ad = Math.hypot(adx, ady);
                    const stopAt = b.radius + (player.radius ?? 16) + 10;
                    if (ad > stopAt && ad <= b.attract.radius) {
                        const pull = b.attract.pullSpeed * dt * (1 - (ad / b.attract.radius) * 0.4);
                        const r = player.radius ?? 16;
                        const next = game.moveInArena?.(player.x, player.y, adx / ad * pull, ady / ad * pull, r)
                            ?? { x: clamp(player.x + adx / ad * pull, r, CANVAS_W - r),
                                 y: clamp(player.y + ady / ad * pull, r, PLAYFIELD_BOTTOM - r) };
                        player.x = next.x; player.y = next.y;
                    }
                }
                const absorbR = b.attract.absorbRadius ?? 60;
                const drained: BulletData[] = [];
                for (const pb of this._active) {
                    if (pb === b || pb.isEnemyBullet || pb.owner === 'enemy') continue;
                    if (Vec.dist2(pb.x, pb.y, b.x, b.y) < absorbR * absorbR) drained.push(pb);
                }
                for (const pb of drained) {
                    b._absorbed = (b._absorbed ?? 0) + 1;
                    game.particles?.hit?.(pb.x, pb.y, b.color);
                    this._release(pb);
                }
            }
            if (game.firstArenaBulletHit?.(startX, startY, b.x, b.y, b.radius)) {
                if (b.enemyFx === 'water_spike' || b.enemyFx === 'water_bomb') game.particles?.enemyBurst?.(b.x, b.y, 'water', 24);
                else game.particles?.explode?.(b.x, b.y, b.explodeColor ?? b.color, 24);
                this._release(b); continue;
            }
            // 分弹种尾迹（0.08s 节流）：毒球绿雾 / 齿轮光环 / 追踪尾焰 / 混沌紫烟
            if (b.enemyFx) {
                b.trailCd = (b.trailCd ?? 0) - dt;
                if (b.trailCd <= 0) {
                    b.trailCd = 0.08;
                    game.particles?.enemyProjectileTrail?.(b.x, b.y, b.enemyFx, b.vx, b.vy, b.color, b.radius, b.hitSource);
                }
            }
            // 边界反弹（深海恐惧大水刺反弹2次 / 深水炸弹反弹1次后撞边爆炸）
            if (b.bounceLeft > 0) {
                let bounced = false;
                if (b.x < b.radius || b.x > CANVAS_W - b.radius) {
                    b.vx *= -1; b.x = clamp(b.x, b.radius, CANVAS_W - b.radius); b.bounceLeft--; bounced = true;
                }
                if (b.y < b.radius || b.y > PLAYFIELD_BOTTOM - b.radius) {
                    b.vy *= -1; b.y = clamp(b.y, b.radius, PLAYFIELD_BOTTOM - b.radius); b.bounceLeft--; bounced = true;
                }
                if (bounced) {
                    game.particles?.enemyBurst?.(b.x, b.y, 'water', 26);
                    game.audio?.playSfx?.('freeze', 0.3);
                }
            } else if (b.bounceExplode &&
                (b.x < -30 || b.x > CANVAS_W + 30 || b.y < -30 || b.y > PLAYFIELD_BOTTOM + 30)) {
                // 反弹次数耗尽后撞边 → 直接爆炸（范围伤害，玩家在爆心附近受伤）
                const ex = clamp(b.x, 0, CANVAS_W);
                const ey = clamp(b.y, 0, PLAYFIELD_BOTTOM);
                game.particles?.enemyBurst?.(ex, ey, 'water', 80);
                game.audio?.playSfx?.('explode', 0.6);
                if (player.alive && Vec.dist(ex, ey, player.x, player.y) < 100) {
                    player.takeDamage(b.damage, game, { ignoreIframe: game?.state === 'testRoom', impact: { source: b.hitSource, kind: b.enemyFx, angle: Math.atan2(b.vy, b.vx) } });
                }
                this._release(b); continue;
            } else if (b.explodeOnExpire &&
                (b.life > b.lifeTime || b.x < -30 || b.x > CANVAS_W + 30 || b.y < -30 || b.y > PLAYFIELD_BOTTOM + 30)) {
                // 终点爆炸：寿命耗尽/出界时在最后位置爆炸（海之霸主水刺/追踪导弹脱靶时）
                const ex = clamp(b.x, 0, CANVAS_W);
                const ey = clamp(b.y, 0, PLAYFIELD_BOTTOM);
                if (b.enemyFx === 'water_spike' || b.enemyFx === 'water_bomb') game.particles?.enemyBurst?.(ex, ey, 'water', 70);
                else game.particles?.explode?.(ex, ey, b.explodeColor ?? '#33ccff', 70);
                game.audio?.playSfx?.('explode', 0.6);
                if (player.alive && Vec.dist(ex, ey, player.x, player.y) < (b.explodeRadius ?? 90)) {
                    player.takeDamage(b.damage, game, { ignoreIframe: game?.state === 'testRoom', impact: { source: b.hitSource, kind: b.enemyFx, angle: Math.atan2(b.vy, b.vx) } });
                }
                this._release(b); continue;
            } else if (b.attract &&
                (b.life > b.lifeTime || b.x < -30 || b.x > CANVAS_W + 30 || b.y < -30 || b.y > PLAYFIELD_BOTTOM + 30)) {
                // 奇点坍缩：按吸收的玩家子弹数射回追踪弹（基础2发，每吸收1发+1，上限10）。
                const n = Math.min(10, 2 + (b._absorbed ?? 0));
                for (let k = 0; k < n; k++) {
                    const fa = (k / Math.max(1, n)) * Math.PI * 2 + Rng.float(0, 0.5);
                    game.enemyBullets?.push({ hitSource: b.hitSource,
                        x: b.x, y: b.y, vx: Math.cos(fa) * 240, vy: Math.sin(fa) * 240,
                        damage: b.burstDmg ?? b.damage, radius: 9, color: b.color,
                        life: 3, lifeTime: 3, owner: 'enemy', isEnemyBullet: true,
                        homing: true, enemyFx: 'homing',
                    });
                }
                game.particles?.explode?.(b.x, b.y, b.color, 70);
                game.audio?.playSfx?.('explode', 0.6);
                this._release(b); continue;
            } else if (b.life > b.lifeTime || b.x < -30 || b.x > CANVAS_W + 30 || b.y < -30 || b.y > PLAYFIELD_BOTTOM + 30) {
                this._release(b); continue;
            }
            // 保命分身(海克斯32)：敌弹命中嘲讽假人——假人替玩家吃弹（优先于玩家判定）
            const tauntClone = (game as any)?._lifeClone;
            if (tauntClone?.alive && tauntClone._fly <= 0 &&
                Vec.dist2(b.x, b.y, tauntClone.x, tauntClone.y) < (b.radius + tauntClone.radius) ** 2) {
                tauntClone.takeDamage?.(b.damage, game);
                game.particles?.impact?.(tauntClone.x, tauntClone.y, Math.atan2(-b.vy, -b.vx), 0.3, '#b18cff');
                this._release(b);
                continue;
            }
            if (player.alive && !player.untargetable &&
                Vec.dist2(b.x, b.y, player.x, player.y) < (b.radius + player.radius) ** 2) {
                // v3「澜镜棱壳」：弹幕反弹窗口——子弹直接湮灭并回敬来源方向最近敌人
                if (game?.tryReflectBullet?.(b)) { this._release(b); continue; }
                // 破盾弹：先清空玩家护盾（锯齿剑虾尖刺/无人机声波）
                if (b.pierceShield && player.shield > 0) {
                    game.achievementTracker?.received(0, player.shield);
                    player.shield = 0;
                    game.particles?.shieldBlock?.(player.x, player.y, true);
                    game.floatingText?.spawn?.(player.x, player.y - 42, '护盾失效', '#ff8888', 14, true);
                }
                // DoT 弹：命中挂持续伤害（毒刺/高能光束，可叠加）
                if (b.dot && player.applyDot) player.applyDot(b.dot.dps, b.dot.dur, b.dot.color, b.enemyFx === 'beam' ? 'fire' : 'dot');
                if (b.slow && player.applyBuff) player.applyBuff('enemy_frost_slow', b.slow.dur, { speed: b.slow.mult });
                // 直接命中的爆发由伤害结算按来源播放，避免橙色通用爆炸盖住水花/剑气。
                // 测试房敌弹穿透受击无敌帧：逐发水刺/剑气等高频弹幕不被 0.5s 无敌帧吞掉
                player.takeDamage(b.damage, game, { ignoreIframe: game?.state === 'testRoom', impact: { source: b.hitSource, kind: b.enemyFx, angle: Math.atan2(b.vy, b.vx) } });
                this._release(b);
            }
        }
    }

    get active(): BulletData[] { return this._active; }

    private _explodePlayerBullet(b: BulletData, player: any, game: any, x = b.x, y = b.y): void {
        const leave = game.achievementTracker?.enter(b.achievementSource);
        try { game.spawnExplosion?.(player, x, y, b.damage, b.explodeRadius ?? 50, game); }
        finally { leave?.(); }
    }

    /** 释放所有带指定来源标记的敌弹（Boss 升空"直接消失"时带走自己的弹幕）。 */
    clearTaggedEnemyBullets(tag: string): void {
        for (let i = this._active.length - 1; i >= 0; i--) {
            const b = this._active[i];
            if (b.isEnemyBullet && b.srcBossTag === tag) this._release(b);
        }
    }

    clear(): void {
        while (this._active.length) {
            const b = this._active.pop()!;
            b.active = false;
            b.achievementSource = undefined;
            if (b.node) b.node.active = false;
            this._pool.push(b);
        }
    }

    /** Alias for clear() — resets pool state between game sessions. */
    reset(): void { this.clear(); }
}
