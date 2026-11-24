import type { EnemyHitContext } from '../data/CombatArtDB';
// ============================================================
//  PlayerController.ts — 玩家控制器（Cocos Creator 3.x 组件）
// ============================================================
import { _decorator, Component, Node, Sprite, UITransform, Color } from 'cc';
import { Vec, Rng, clamp } from '../core/MathUtils';
import { CrowdEscape, CROWD_CORROSION_DAMAGE, CROWD_ESCAPE_DURATION } from '../core/CombatCollision';
import { CANVAS_W, CANVAS_H, PLAYFIELD_BOTTOM } from '../core/Constants';
import { CHARACTERS, CharDef, CharStats, SKILL_Q_CD, SKILL_E_CD, fireStoredAttacks } from '../data/CharacterDB';
import { GameConfig } from '../data/GameConfig';
import { applyArtSprite, preloadArt } from '../core/SpriteUtils';
import { createLocomotionState, LocomotionKind, resetLocomotion } from '../core/Locomotion';
import {
    createDirectionalFacingState, directionalArtKeys, resetDirectionalFacing,
} from '../core/DirectionalFacing';
import type { DotEffect } from './EnemyBase';
import { ActorAnimation, animationSocket } from '../core/ActorAnimation';
import { actorClip, ActorAction, ActorView, ACTOR_ANIMATIONS } from '../data/ActorAnimationDB';
import { resolveFacingView } from '../core/DirectionalFacing';
const { ccclass, property } = _decorator;

interface VisualSkillRequest {
    slot: 'q' | 'e' | 'r';
    action: 'skill' | 'skill2' | 'skill3';
    run: () => void;
    dx: number;
    dy: number;
}

export interface PlayerStats extends CharStats {
    extraBullets: number;
    bulletBounce: number;
    barrageMode: boolean;
    novaMode: boolean;
    allInBullets: number;
    goldPickupRange: number;
    cdReduction: number;
    ultChargeRate: number;
    eliteBonus: number;
    maxAugments: number;
    previewAugments: boolean;
    _bloodAwakening: boolean;
    _coreOverflow: boolean;
    _coreUsed: boolean;
    _reikPassive: boolean;
    /** 格雷夫被动·洞察：周期标记周围怪物，命中被标记目标追加20%穿甲伤害 */
    insightMark: boolean;
    /** 格雷夫被动·荆棘刺鞭：普攻造成2段各75%伤害 */
    thornWhip: boolean;
    explosionMult: number;
    turretBonus: number;
    freezeBonus: number;
    /** 冰霜狙击手被动·狙击枪：攻速封顶0.85 + 额外攻速转攻击力（换算在 getAtkSpd/getDamage） */
    sniperStance: boolean;
    [key: string]: any;
}

/** 导出为纯函数，便于 headless 测试逐一覆盖全部英雄。 */
export function playerLocomotionKind(charId: string): LocomotionKind {
    const kinds: Record<string, LocomotionKind> = {
        kai: 'biped', vivian: 'biped', reik: 'heavy',
        olia: 'hover', graf: 'heavy', liana: 'biped',
    };
    return kinds[charId] ?? 'biped';
}

interface Buff { id: string; duration: number; mods: Record<string, any>; }

@ccclass('PlayerController')
export class PlayerController extends Component {
    charId  = 'kai';
    stats!: PlayerStats;
    hp      = 100;
    shield  = 0;
    radius  = 16;
    x       = 640;
    y       = 360;
    alive   = true;
    /** 测试房间「玩家无敌」开关：true 时跳过一切伤害结算，便于观察 Boss 技能。 */
    godMode = false;
    readonly crowdEscape = new CrowdEscape();
    /** 持续伤害（测试房小boss毒刺/高能光束等）：吃护甲、不吃无敌帧，可叠加。 */
    dots: DotEffect[] = [];
    color   = '#00ffcc';
    /** 角色朝向（单位向量）：随移动输入更新，站定时保持最后朝向；
     *  方向性技能（Q冲锋/穿刺弹等）一律沿朝向释放，不再追鼠标。 */
    facingX = 1;
    facingY = 0;

    // timers
    private _shootTimer  = 0;
    private _qCd         = 0;
    private _eCd         = 0;
    private _iframeTimer = 0;
    private _invincible  = 0;
    private _cosmosCd    = 0;
    /** 格雷夫被动·洞察：标记周期计时（每2.5秒刷新一次周围标记）。 */
    private _insightTimer = 0;
    /** 狙击枪被动基准：init 时的面板攻速。词条/装备/buff 带来的提升都算"额外攻速"。 */
    private _baseAtkSpd = 1;
    _rCharge             = 0;
    ultReady             = false;

    private _buffs: Buff[] = [];
    private _charDef!: CharDef;
    private _game?: any;

    /** Sprite carrying the character's battle token art (char_<id>), set up in init(). */
    sprite?: Sprite;
    /** 临时护盾份额（时空行者）：到期自动回收未被消耗的部分。 */
    private _tempShields: { amount: number; timer: number }[] = [];
    /** 格雷夫被动·荆棘刺鞭：待落下的普攻二段（0.5秒后结算）。 */
    private _thornPending: { enemy: any; game: any; dmg: number; timer: number }[] = [];
    /** 雷克双斧左右手交替计数，只影响表现，不参与伤害与攻速结算。 */
    private _reikSwingSide = 0;
    /** 雷克E 血之护盾：减伤60%期间被减免的伤害储备（6秒后转为等量护盾）。 */
    private _bloodShieldBank = 0;
    /** 雷克E 血之护盾：施放起算的转换倒计时（6秒到点结算储备）。 */
    private _bloodShieldConvertT = 0;
    /**
     * 形态切换（时空行者 E）：空=沿用角色默认攻击方式；
     * 'melee'/'ranged' 为当前形态。近战形态伤害+30%（附加到所有技能）、攻速+50%。
     */
    attackForm: 'melee' | 'ranged' | '' = '';
    formDamageMult = 1;
    formAtkSpdMult = 1;
    /** 战斗贴图基 key（char_token_<id>），init 时按角色设置。 */
    spriteKey = 'char_token_kai';
    /** 八位英雄均使用独立的前、侧、背方向动作帧。 */
    directionalFrames = true;
    /** 与静止帧成对的真实动作帧。 */
    moveSpriteKey = 'char_token_kai_move';
    /** 距离驱动步态（前/侧/背 × 静止/动作 六帧矩阵的渲染驱动）。 */
    locomotion = createLocomotionState(0.35);
    locomotionKind: LocomotionKind = 'biped';
    /** 渲染层用于避免每帧重复提交同一资源。 */
    locomotionFrameKey = '';
    /** 视觉朝向与方向技能共用最后一次移动输入，保证按左/右时身体立即同向。 */
    directionalFacing = createDirectionalFacingState('side');
    actorAnimation = new ActorAnimation();
    animationView: ActorView = 'side';
    animationMirror: 1 | -1 = 1;
    private _animationLastX = this.x;
    private _animationLastY = this.y;
    private _pendingFire?: () => void;
    private _emissionOrigin?: [number, number];
    private _attackAnimationRate = 1;
    private _skillQueue: VisualSkillRequest[] = [];
    private _pendingSkill?: VisualSkillRequest;
    private _castFacing?: [number, number];

    // ── 初始化 ───────────────────────────────────────────
    init(charId: string, game: any): void {
        this.charId   = charId;
        this._charDef = CHARACTERS[charId];
        this._game    = game;
        const def     = this._charDef;
        this.color    = def.color;

        // 玩家战斗token贴图：使用专为战斗内小尺寸显示设计的 char_token_<id>
        // （比角色选择界面的大立绘更简洁、轮廓对比度更高）；找不到贴图时不
        // 影响逻辑，只是看不到图（回退到无贴图）。
        if (!this.sprite) {
            const node = (this as any).node as Node;
            node.addComponent(UITransform).setContentSize(82, 82);
            this.sprite = node.addComponent(Sprite);
            this.sprite.sizeMode = Sprite.SizeMode.CUSTOM;
            // Cocos 默认会把 auto-trim 后的可见矩形强行塞进 82×82。
            // 六张角色的裁剪框宽高比不同（例如 Kai 约 304×461），因此会被
            // 横向拉宽。关闭 Sprite 侧 trim 后按原始 512×512 画布排版，既保留
            // 每张图的透明留白，也保证所有角色都以原画比例等比显示。
            this.sprite.trim = false;
        }
        this.spriteKey = `char_token_${charId}`;
        this.directionalFrames = true;
        this.resetVisualAnimation();
        const animationSheets = new Set<string>();
        const animationSet = ACTOR_ANIMATIONS[this.spriteKey] ?? {};
        for (const viewName of Object.keys(animationSet)) {
            const view = animationSet[viewName];
            for (const action of Object.keys(view)) animationSheets.add(view[action].sheet);
        }
        // 避免 Cocos Web 转译把 `[...set]` 变成包含 Set 对象的单元素数组。
        preloadArt(Array.from(animationSheets));
        this.moveSpriteKey = `${this.spriteKey}_move`;
        this.locomotionFrameKey = this.spriteKey;
        if (this.directionalFrames) preloadArt(directionalArtKeys(this.spriteKey));
        else preloadArt([this.spriteKey]);
        applyArtSprite(this.sprite, this.spriteKey);
        this.sprite.color = new Color(255, 255, 255, 255);

        // 六名英雄按身体结构使用不同重心：狂战士/傀儡重步，时空行者悬浮，
        // 其余角色保持灵活双足。只改变视觉节奏，不改变实际速度和碰撞。
        this.locomotionKind = playerLocomotionKind(charId);

        this.stats = {
            // 后台玩家调试乘区（默认 1 = 原值；伤害/生命/移速在基础值上生效）
            maxHp: def.stats.maxHp * GameConfig.get('playerHpMult'),
            speed: def.stats.speed * GameConfig.get('playerSpeedMult'),
            damage: def.stats.damage * GameConfig.get('playerDamageMult'),
            attackSpeed: def.stats.attackSpeed,
            armor: def.stats.armor, critRate: def.stats.critRate, critDmg: def.stats.critDmg,
            pierce: def.stats.pierce || 0,
            extraBullets: 0, bulletBounce: 0,
            barrageMode: false, novaMode: false, allInBullets: 0,
            goldPickupRange: 60, cdReduction: 0, ultChargeRate: 1,
            eliteBonus: 0, maxAugments: 6, previewAugments: false,
            _bloodAwakening: false, _coreOverflow: false, _coreUsed: false,
            _reikPassive: false, insightMark: false, thornWhip: false, explosionMult: 1, turretBonus: 1, freezeBonus: 0,
            sniperStance: false,
            lifestealRate: 0, maxShield: 0,
            // 海克斯词条字段（data/AugmentDB.ts）：射程/近战多段/弱点标记/不灭协议
            rangeBonus: 0, meleeExtraHits: 0, weakspotArmed: false,
            hasHexGuard: false, _hexGuardShieldMult: 2, _hexGuardCd: 0,
        };

        // 狙击枪被动基准：在词条/装备/buff 介入前记录面板攻速
        this._baseAtkSpd = this.stats.attackSpeed;

        this.hp     = this.stats.maxHp;
        this.shield = 0;
        this.x      = CANVAS_W / 2;
        this.y      = CANVAS_H / 2;
        this.alive  = true;
        this.crowdEscape.reset();
        this._buffs = [];
        this._rCharge = 0;
        this._thornPending = [];
        this._bloodShieldBank = 0;
        this._bloodShieldConvertT = 0;
        // 方向动画状态重置（六帧矩阵由渲染层按朝向/步态切换）
        resetLocomotion(this.locomotion, this.x, this.y);
        resetDirectionalFacing(this.directionalFacing, 'side');

        if (def.passive) def.passive(this, game);
    }

    // ── 当前伤害（含词条/buff/连击） ──────────────────────
    getDamage(game?: any): number {
        // damageMulti：商店/词条的攻击力乘区（此前只写不读，是死数据）
        let d = this.stats.damage * this.damageMulti;
        // 化气为剑(海克斯26)：攻速按 1:0.75 动态转化为攻击力（随 buff/词条实时联动）
        if (this.stats.swordMode) d += this.getAtkSpd() * 0.75;
        // 冰霜狙击手被动·攻速转换：额外攻速按 0.8:1 转为攻击力乘区
        // （额外攻速的另 0.2 在 getAtkSpd 归还攻速，两处都取 raw 口径避免互相喂值）
        if (this.stats.sniperStance) {
            const extra = Math.max(0, this.rawAtkSpd() - this._baseAtkSpd);
            d *= 1 + (extra / this._baseAtkSpd) * 0.8;
        }
        // 形态加成（时空行者攻击形态等）：附加到所有技能与普攻
        d *= this.formDamageMult;
        if (this.stats._reikPassive) {
            const lost = 1 - this.hp / this.stats.maxHp;
            // +1e-6 容差：恰好损失 10%/20%…整档时浮点算出 0.0999… 不得掉档
            d *= (1 + Math.min(0.8, Math.floor((lost + 1e-6) / 0.1) * 0.08));
        }
        for (const b of this._buffs) if (b.mods.dmgMult) d *= b.mods.dmgMult;
        if (this.stats._comboDmgAug && game) {
            const c = game.comboCount || 0;
            if (c >= 100) d *= 1.30; else if (c >= 50) d *= 1.15; else if (c >= 20) d *= 1.05;
        }
        if (this.stats._bloodAwakening && this.hp / this.stats.maxHp < 0.25) d *= 2;
        if (this.stats._overloadCheck && game?.augmentManager?.active?.length >= 5) d *= 1.5;
        if (this.stats.chaosGodActive) d *= 5;
        // 测试房数值调试：全局玩家伤害倍率（不影响正式局，GameManager 进正式局会复位）
        const testDmgMult = game?.testPlayerDmgMult ?? this._game?.testPlayerDmgMult;
        if (testDmgMult && testDmgMult !== 1) d *= testDmgMult;
        return d;
    }

    /** buff/形态乘区后的原始攻速（未套用狙击枪被动转换）。 */
    private rawAtkSpd(): number {
        let s = this.stats.attackSpeed;
        for (const b of this._buffs) if (b.mods.atkSpd) s *= b.mods.atkSpd;
        return s * this.formAtkSpdMult;
    }

    getAtkSpd(): number {
        let s = this.rawAtkSpd();
        // 冰霜狙击手被动·狙击枪：额外攻速只有 20% 保留为攻速，且封顶 0.85
        // （攻速到 0.85 后这 20% 直接遗失，但 0.8 的攻击力转换仍继续生效）
        if (this.stats.sniperStance) {
            const extra = Math.max(0, s - this._baseAtkSpd);
            s = Math.min(0.85, this._baseAtkSpd + extra * 0.2);
        }
        return s;
    }

    getSpeed(): number {
        let s = this.stats.speed;
        for (const b of this._buffs) if (b.mods.speed) s *= b.mods.speed;
        return s;
    }

    applyBuff(id: string, duration: number, mods: Record<string, any>): void {
        const existing = this._buffs.find(b => b.id === id);
        // 同名buff重挂时以新参数覆盖（时长+效果）：赃印层数靠刷新 mods 升档
        if (existing) { existing.duration = duration; existing.mods = mods; return; }
        this._buffs.push({ id, duration, mods });
    }

    /**
     * 「不可选中」隐身状态（实习刺客 intern_stealth）：与怪物的 invisible 互为镜像——
     * 敌人不再对其发起锁定攻击（远程停火/近战不起手），敌弹直接穿过不结算命中。
     */
    get untargetable(): boolean {
        return this._buffs.some(b => b.id === 'intern_stealth');
    }

    heal(amount: number, feedback = true): number {
        const before = this.hp;
        this.hp = Math.min(this.stats.maxHp, this.hp + amount);
        const healed = this.hp - before;
        if (feedback && healed >= 1) {
            this._game?.particles?.heal?.(this.x, this.y);
            this._game?.audio?.playSfx?.('heal');
            this._game?.floatingText?.spawn?.(this.x, this.y - 42, `+${Math.round(healed)}`, '#8fffb0', 14, false);
        }
        return healed;
    }

    /** 挂持续伤害（毒刺/高能光束等），同一来源可叠加。 */
    applyDot(dps: number, dur: number, color = '#cc66ff', type = 'dot'): void {
        this.dots.push({ type, dps, timeLeft: dur, color });
    }

    /** 突围腐蚀固定扣5点，护盾优先；免伤规则沿用受击保护，不产生硬直或震屏。 */
    takeCrowdCorrosion(game: any): void {
        this.takeDamage(CROWD_CORROSION_DAMAGE, game, { corrosion: true, impact: { source: 'acid_sac', kind: 'acid' } });
        this._iframeTimer = Math.max(this._iframeTimer, CROWD_ESCAPE_DURATION);
    }

    takeDamage(amount: number, game: any, opts?: { ignoreIframe?: boolean; impact?: EnemyHitContext; corrosion?: boolean }): void {
        // !alive 守卫：测试房间死亡后到重生前，场上敌人仍会持续攻击，
        // 不守卫会反复触发 onPlayerDeath 重复调度重生定时器。
        if (!this.alive) return;
        // 无敌只免伤，命中接触仍应可见；否则测试房和连续弹幕会像穿过身体。
        if (opts?.corrosion && this._buffs.some(b => b.mods.invincible)) return;
        if (this.godMode || this._invincible > 0 || (!opts?.ignoreIframe && this._iframeTimer > 0)) {
            game.particles?.playerHit?.(this.x, this.y, opts?.impact, this);
            return;
        }
        // 「完美防线」成就：无敌帧/无敌外的任何实际命中都算受伤（护盾抵挡亦算）
        if (game) game.damagedThisRun = true;
        // v3「相位靴垫」：60 秒窗口内免疫一次受击（触发即消耗）
        if (this.hasBuff('drop_phase')) {
            this._removeBuff('drop_phase');
            game.floatingText?.spawn(this.x, this.y - 44, '相位闪避！', '#9fd8ff', 16, true);
            game.particles?.playerHit?.(this.x, this.y, opts?.impact, this);
            return;
        }
        // v3「过热阀门」等易伤 buff：受到伤害按 takenMult 放大
        for (const b of this._buffs) if (!opts?.corrosion && b.mods.takenMult) amount *= b.mods.takenMult;
        // 受击流海克斯分发（荆棘甲壳/风行节奏；DoT 路径不分发）
        if (!opts?.corrosion) game?.augmentManager?.dispatchPlayerHit?.(this, game);
        // 测试房数值调试：全局承伤倍率（敌人弹幕/近战/AoE 统一缩放，便于压测生存）
        const testTakenMult = game?.testEnemyDmgMult ?? this._game?.testEnemyDmgMult;
        if (!opts?.corrosion && testTakenMult && testTakenMult !== 1) amount *= testTakenMult;
        // 核心溢出保护
        if (this.stats._coreOverflow && !this.stats._coreUsed && this.hp / this.stats.maxHp < 0.2) {
            this.stats._coreUsed = true;
            this.applyBuff('core_overflow', 10, { invincible: true, dmgMult: 3, atkSpd: 3 });
            game.floatingText?.spawn(this.x, this.y - 50, '核心溢出！', '#ffcc00', 24, true);
            game.particles?.hexActivate(this.x, this.y, '#ffcc00');
            setTimeout(() => { this.heal(this.stats.maxHp * 0.5); this.stats._coreUsed = false; }, 10000);
        }
        // 护盾先扣
        if (this.shield > 0) {
            const abs = Math.min(this.shield, amount);
            this.shield -= abs; amount -= abs;
            game.achievementTracker?.received(0, abs, game.achievementIncoming === 'melee');
            const shieldBroken = this.shield <= 0;
            game.particles?.shieldBlock?.(this.x, this.y, shieldBroken);
            if (shieldBroken) {
                game.floatingText?.spawn(this.x, this.y - 42, '护盾破裂', '#88ccff', 18, true);
            }
            if (amount <= 0) { this._iframeTimer = 0.3; return; }
        }
        // 护甲减伤（对齐 EnemyBase.takeDamage 的 armor/(armor+100) 衰减公式；
        // armor_up 词条/角色初始 armor 之前只写入 stats.armor 从未在这里读取，是死代码）。
        // v3「石心/铆甲板」掉落道具：护甲加成走 buff 的 armorFlat 通道参与减伤。
        const buffArmor = this._buffs.reduce((s, b) => s + (b.mods.armorFlat ?? 0), 0);
        const armorTotal = this.stats.armor + buffArmor;
        const mitigation = armorTotal / (armorTotal + 100);
        if (!opts?.corrosion) amount = Math.max(1, amount * (1 - mitigation));
        // 方案D 生命涌泉Lv3「泉眼」：生命低于阈值时受伤降低（先于其它减伤结算）
        if (!opts?.corrosion && this.stats.perkLowHpReduce && this.hp / this.stats.maxHp < GameConfig.get('perkLowHpRatio')) {
            amount = Math.max(1, amount * (1 - this.stats.perkLowHpReduce));
        }
        // 雷克E 血之护盾：减伤期间被减免的部分计入储备，6秒后转为等量护盾。
        // （吸血/无敌等其它减伤通道不走这里，只有显式 dmgReduction 的buff参与）
        for (const b of this._buffs) {
            if (opts?.corrosion || !b.mods.dmgReduction) continue;
            const saved = amount * b.mods.dmgReduction;
            amount = Math.max(1, amount - saved);
            if (b.id === 'blood_shield') this._bloodShieldBank += saved;
        }
        // 易伤（滑稽猴恶作剧等）：受到的伤害×150%
        for (const b of this._buffs) {
            if (!opts?.corrosion && b.mods.dmgTakenMult) amount = Math.max(1, amount * b.mods.dmgTakenMult);
        }
        // 在无敌/护盾完全吸收的早退之后触发：统一补齐近战、普通弹的真实受伤反馈。
        game.particles?.playerHit?.(this.x, this.y, opts?.impact, this);
        // 海克斯12 不灭协议：受到致命伤或生命只剩 1 滴时触发——生成临时护盾、
        // 25% 吸血 10 秒，本次伤害保底剩 1 滴血（冷却 75 秒，tick 内递减）。
        if (this.stats.hasHexGuard && (this.stats._hexGuardCd ?? 0) <= 0 && this.hp - amount <= 1) {
            game.achievementTracker?.received(Math.max(0, this.hp - Math.max(1, this.hp - amount)), 0, game.achievementIncoming === 'melee');
            game.achievementTracker?.guardTriggered();
            this.stats._hexGuardCd = 75;
            this.grantTempShield(this.stats.maxHp * (this.stats._hexGuardShieldMult ?? 2), 5, game);
            this.applyBuff('hex_guard_lifesteal', 10, { lifestealRate: 0.25 });
            this.hp = Math.max(1, this.hp - amount);
            this._iframeTimer = 0.5;
            if (!opts?.corrosion) this.playVisualAction('hit');
            game.floatingText?.spawn(this.x, this.y - 56, '不灭协议！', '#8fd0ff', 22, true);
            game.particles?.hexActivate?.(this.x, this.y, '#8fd0ff');
            game.audio?.playSfx?.('hex_activate', 0.9);
            return;
        }
        game.achievementTracker?.received(Math.min(this.hp, amount), 0, game.achievementIncoming === 'melee');
        this.hp -= amount;
        // 受击钩子：深海恐惧「海之霸主」期间每受一次伤害 Boss 生成护盾（测试房）
        if (!opts?.corrosion) game.onPlayerHit?.(this, game);
        // 亡灵法师·灵魂收割：被怪物命中损失2层灵魂（越苟越强，挨打就掉层）
        if (this.stats?.soulHarvest && (this.stats._souls || 0) > 0) {
            this.stats._souls = Math.max(0, (this.stats._souls || 0) - 2);
            this.stats.eCdFlatReduction = Math.floor(Math.min(60, this.stats._souls) / 20);
            game.floatingText?.spawn(this.x, this.y - 40, '灵魂 -2', '#a8e06e', 12, false);
        }
        this._iframeTimer = 0.5;
        if (!opts?.corrosion) this.playVisualAction('hit');
        game.audio?.playSfx?.('player_hurt');
        if (!opts?.corrosion) game.screenShake?.shake(4, 0.14);
        game.floatingText?.spawn(this.x, this.y - 30, `-${Math.ceil(amount)}`, opts?.corrosion ? '#91cf58' : '#ff4444', 16, false);
        if (this.hp <= 0) {
            // 时间悖论(time_paradox)：每波一次撤销死亡（对齐 AugmentDB.ts 的 desc 描述）。
            // 简化为"撤销本次死亡"而非完整的状态快照回滚到波次起点——后者需要整局
            // 状态序列化，超出核心玩法QA范围；_timeParadoxUsed 在每波开始时重置。
            if (this.stats.hasTimeParadox && !this.stats._timeParadoxUsed) {
                this.stats._timeParadoxUsed = true;
                this.hp = this.stats.maxHp * 0.5;
                this.applyBuff('time_paradox_iframe', 1.5, { invincible: true });
                game.floatingText?.spawn(this.x, this.y - 50, '时间倒流！', '#66ffff', 24, true);
                game.particles?.hexActivate?.(this.x, this.y, '#66ffff');
                return;
            }
            this.hp = 0; this.alive = false; this.beginDefeat(); game.onPlayerDeath();
        }
    }

    /**
     * 真实伤害（灭世机神·毁灭激光等）：无视护盾/护甲/受击无敌帧直接扣血。
     * 仍受 godMode（测试房无敌开关）与 buff 无敌（重生/技能保护）约束，避免沙盒失效。
     * quiet 模式（激光连续伤害逐帧结算用）：跳过浮字/粒子/震屏/受击钩子，由调用方节流反馈。
     */
    takeTrueDamage(amount: number, game: any, opts?: { quiet?: boolean; impact?: EnemyHitContext }): void {
        if (!this.alive || amount <= 0) return;
        if (this.godMode || this._invincible > 0) {
            if (!opts?.quiet) game.particles?.playerHit?.(this.x, this.y, opts?.impact, this);
            return;
        }
        if (game) game.damagedThisRun = true; // 「完美防线」：真实伤害同样破无伤
        game?.augmentManager?.dispatchPlayerHit?.(this, game);
        game.achievementTracker?.received(Math.min(this.hp, amount), 0, game.achievementIncoming === 'melee');
        this.hp -= amount;
        if (!opts?.quiet) {
            game.floatingText?.spawn?.(this.x, this.y - 30, `-${Math.ceil(amount)}`, '#ff6655', 16, false);
            game.particles?.playerHit?.(this.x, this.y, opts?.impact, this);
            game.screenShake?.shake?.(3, 0.12);
            game.onPlayerHit?.(this, game);
        }
        if (this.hp <= 0) {
            this.hp = 0; this.alive = false;
            game.onPlayerDeath();
        }
    }

    // ── 每帧更新 ─────────────────────────────────────────
    tickMovement(dt: number, input: any, game?: any): void {
        if (!this.alive || this._buffs.some(b => b.mods.noMove || b.mods.stun) || this.getSpeed() <= 0) {
            this.crowdEscape.reset();
            return;
        }
        let mx = input.moveX, my = input.moveY;
        if (mx !== 0 && my !== 0) { mx *= 0.707; my *= 0.707; }
        // 有移动输入时更新朝向（对角线已归一，这里再稳一次防御性归一）
        if (mx !== 0 || my !== 0) {
            const len = Math.hypot(mx, my) || 1;
            this.facingX = mx / len;
            this.facingY = my / len;
        }
        // 头晕目眩（滑稽猴恶作剧）：朝向仍按原始输入，实际位移方向反转
        if (this._buffs.some(b => b.mods.reverseMove)) { mx = -mx; my = -my; }
        const spd = this.getSpeed();
        if (game?.movePlayerBody) {
            const next = game.movePlayerBody(mx * spd * dt, my * spd * dt, dt);
            this.x = next.x; this.y = next.y;
        } else if (game?.moveInArena) {
            const next = game.moveInArena(this.x, this.y, mx * spd * dt, my * spd * dt, this.radius);
            this.x = next.x; this.y = next.y;
        } else {
            this.x = clamp(this.x + mx * spd * dt, this.radius, CANVAS_W - this.radius);
            this.y = clamp(this.y + my * spd * dt, this.radius, PLAYFIELD_BOTTOM - this.radius);
        }
    }

    tick(dt: number, input: any, game: any): void {
        if (!this.alive) { this.updateVisualAnimation(dt); return; }

        // DoT 持续伤害（测试房小boss毒刺/高能光束等）：吃护甲、不吃受击无敌帧，可叠加。
        // 测试房 godMode 代表“跳过一切伤害”，但 DoT 计时仍正常消耗，避免关闭无敌后残留过期效果。
        // 浮字每 0.5s 汇总一次，避免逐帧刷屏。
        for (let i = this.dots.length - 1; i >= 0; i--) {
            const d = this.dots[i];
            d.timeLeft -= dt;
            if (d.timeLeft <= 0) { this.dots.splice(i, 1); continue; }
            if (this.godMode) continue;
            const dotMitigation = (this.stats?.armor ?? 0) / ((this.stats?.armor ?? 0) + 100);
            const dmg = Math.max(0.1, d.dps * dt * (1 - dotMitigation));
            game.achievementTracker?.received(Math.min(this.hp, dmg), 0);
            this.hp -= dmg;
            if (game) game.damagedThisRun = true; // 「完美防线」：DoT 持续伤害同样破无伤
            const fx = d as any;
            fx._acc = (fx._acc ?? 0) + dmg;
            fx._fxT = (fx._fxT ?? 0) - dt;
            if (fx._fxT <= 0) {
                fx._fxT = 0.5;
                this._game?.floatingText?.spawn?.(this.x, this.y - 34, `-${Math.max(1, Math.round(fx._acc))}`, d.color ?? '#cc66ff', 12, false);
                fx._acc = 0;
                if (d.type === 'fire') game?.particles?.ignite?.(this.x, this.y);
                else game?.particles?.toxin?.(this.x, this.y);
            }
            if (this.hp <= 0 && this.alive) {
                this.hp = 0; this.alive = false;
                // 用 tick 传入的 game（headless 测试不调 init()，this._game 可能为空）
                this.beginDefeat();
                game?.onPlayerDeath?.();
            }
        }

        if (!this.alive) { this.updateVisualAnimation(dt); return; }

        this._iframeTimer = Math.max(0, this._iframeTimer - dt);
        this._invincible  = Math.max(0, this._invincible - dt);
        this._qCd         = Math.max(0, this._qCd - dt * (1 + this.stats.cdReduction));
        this._eCd         = Math.max(0, this._eCd - dt * (1 + this.stats.cdReduction));
        // 海克斯12 不灭协议：75 秒冷却递减（触发在 takeDamage 内）
        if (this.stats._hexGuardCd > 0) this.stats._hexGuardCd = Math.max(0, this.stats._hexGuardCd - dt);
        this._cosmosCd    = Math.max(0, this._cosmosCd - dt);
        // 大招R为固定冷却制，冷却时长按角色大招强度分档(见 CharacterDB.ultCd，
        // 强爆发20s/功能型18s/依赖词条15s)。ultChargeRate(储能核心等词条)沿用
        // "充能速度"语义，等比缩短恢复时间；后台冷却系数（playerCooldownMult）
        // 乘在充能时长上（>1 充能更慢，<1 更快）。
        const ultCd = (this._charDef?.ultCd || 20) * GameConfig.get('playerCooldownMult');
        // 加速(海克斯31)：cdReduction 同时作用于大招充能（技能与强化冷却统一缩减）
        this._rCharge     = Math.min(1, this._rCharge + dt / ultCd * (this.stats.ultChargeRate || 1) * (1 + (this.stats.cdReduction || 0)));

        // Buff 更新
        for (let i = this._buffs.length - 1; i >= 0; i--) {
            const b = this._buffs[i];
            b.duration -= dt;
            if (b.mods.invincible) this._invincible = Math.max(this._invincible, 0.1);
            if (b.duration <= 0) this._buffs.splice(i, 1);
        }

        // 临时护盾到期回收（只回收未被消耗的部分）
        for (let i = this._tempShields.length - 1; i >= 0; i--) {
            const ts = this._tempShields[i];
            ts.timer -= dt;
            if (ts.timer <= 0) {
                this.shield = Math.max(0, this.shield - ts.amount);
                this._tempShields.splice(i, 1);
            }
        }

        // 雷克E 血之护盾：施放起6秒到点，把减伤期间储备的伤害转为等量护盾（10秒）
        if (this._bloodShieldConvertT > 0) {
            this._bloodShieldConvertT -= dt;
            if (this._bloodShieldConvertT <= 0) {
                const bank = Math.round(this._bloodShieldBank);
                this._bloodShieldBank = 0;
                if (bank > 0 && this.alive) {
                    if (bank >= 50) game.achievementTracker?.mark(74);
                    this.grantTempShield(bank, 10, game);
                    game.floatingText?.spawn?.(this.x, this.y - 46, `血盾 ${bank}`, '#ff7a7a', 15, true);
                }
            }
        }

        // 格雷夫被动·洞察：每2.5秒标记周围500码内可攻击的怪物
        // （与索敌规则一致：跳过隐身/飞空机制单位）。标记留在怪物身上直到
        // 被普攻/技能命中消耗；怪物复活重置见 EnemyBase.spawn。
        if (this.stats?.insightMark && game?.enemies) {
            this._insightTimer -= dt;
            if (this._insightTimer <= 0) {
                this._insightTimer = 2.5;
                for (const e of game.enemies) {
                    if (!e.alive || e.dead || e.invisible || ((e.mechSkyT ?? 0) > 0)) continue;
                    if (Vec.dist(e.x, e.y, this.x, this.y) <= 500) {
                        if (!e._insightMark) game.particles?.insightMark?.(e.x, e.y);
                        e._insightMark = true;
                    }
                }
            }
        }

        // 格雷夫被动·荆棘刺鞭：0.5秒后落下的普攻二段伤害
        this.tickThornPending(dt);

        // 盗神·薇娅：截取状态超过6秒自动向怪群释放
        if (this.stats?._intercept) this._tickIntercept(dt, game);

        // 移动
        this.tickMovement(dt, input, game);
        // 跳跃使用独立的起跳/腾空/落地姿势，长按不会不断重置起跳帧。
        this.updateVisualAnimation(dt);

        // 普攻（沉默/眩晕期间无法攻击：计时钳在就绪位，恢复后立即可打）
        this._shootTimer += dt;
        const atkInterval = 1 / Math.max(0.1, this.getAtkSpd());
        const attackBlocked = game?.testCeasefire || this._buffs.some(b => b.mods.silence);
        if (!attackBlocked && this._shootTimer >= atkInterval) {
            // 被受击/技能打断时保留一次待发机会，不能积累成恢复后的瞬间爆发。
            this._shootTimer = this._shoot(input, game)
                ? Math.min(atkInterval, this._shootTimer - atkInterval) : atkInterval;
        } else if (attackBlocked) {
            this._shootTimer = Math.min(this._shootTimer, atkInterval);
        }

        // 技能 Q（CD 可按角色定制：qCd ?? 默认SKILL_Q_CD=4秒）
        // 盗神·薇娅：窃取成功时 deferQcd 挂起冷却，赃技释放后再启动；
        // 窃取失败时 qSkill 写入 qCdNext=5（失败冷却5秒），下次必定成功的
        // 保底窗口用短CD兜底。眩晕（滑稽猴耳光）期间技能一并禁用。
        // 测试房「无CD释放」：门控直接放行，施放后也不落冷却。
        if ((input.isKeyQPressed?.() ?? input.isKeyQ()) && (this._qCd <= 0 || game?.testNoCd) && !this._buffs.some(b => b.mods.stun)) {
            if (this._requestSkill('q', () => {
                game.audio?.playSfx?.('skill_q');
                this._grantCastShield(game);
                this._charDef.qSkill(this, game);
                const qName = this._charDef.skills.q.split('—')[0].trim();
                game.floatingText?.spawn(this.x, this.y - 55, qName, this.color, 15, true);
                game.augmentManager?.dispatchSkill(this, game);
            })) {
                if (game?.testNoCd) this._qCd = 0;
                else if (this.stats.deferQcd) { this._qCd = 0; }
                else if (this.stats.qCdNext) {
                    this._qCd = this.stats.qCdNext * (1 - this.stats.cdReduction) * GameConfig.get('playerCooldownMult');
                    this.stats.qCdNext = 0;
                }
                else this._qCd = (this._charDef.qCd ?? SKILL_Q_CD)
                    * (1 - this.stats.cdReduction) * GameConfig.get('playerCooldownMult');
            }
        }
        // 技能 E（CD 可按角色定制：eCd ?? 默认SKILL_E_CD=10秒）
        // 黑洞引擎(black_hole)词条已重做为独立定时器自动施放，不再替换 E 技能。
        // 盗神·薇娅：进入截取状态时 deferEcd 挂起冷却，全部释放后再启动；
        // 亡灵法师：eCdFlatReduction（每20层灵魂-1秒）在标准冷却上做扁平缩减。
        // 放置型 E（targetedE，如腐雾领域）：按 E 进入瞄准（鼠标选点+预览圈），
        // 点击确认释放（冷却此时才启动），再按 E 取消；触屏无鼠标回落旧行为。
        // 眩晕（滑稽猴耳光）期间禁用进入与确认释放。
        const eEdge = input.isKeyEPressed?.() ?? false;
        if (this._eTargeting) {
            if (!this.alive) {
                this._eTargeting = false;
            } else if (eEdge) {
                this._eTargeting = false;   // 再按 E 取消放置
                game.floatingText?.spawn(this.x, this.y - 70, '已取消', '#9aa8b4', 13, false);
            } else if (game.input?.consumeMouseClick?.() && !this._buffs.some(b => b.mods.stun)) {
                // 捕获点击瞬间的落点值：施法可能排队到动画 cast 帧才执行，
                // 引用 mouse 对象会被后续移动污染
                const tx = game.input.mouse.x, ty = game.input.mouse.y;
                if (this._requestSkill('e', () => this._castESkill(game, { x: tx, y: ty }))) {
                    this._eTargeting = false;
                    this._startECd();
                }
            }
        } else if ((eEdge || (input.isKeyE?.() ?? false)) && (this._eCd <= 0 || game?.testNoCd) && !this._buffs.some(b => b.mods.stun)) {
            const targeted = this._charDef.targetedE;
            if (targeted && game.input?.mouse?.active) {
                // 进入放置瞄准：清掉按下 E 前 250ms 内的旧点击，防止误放
                game.input.consumeMouseClick?.();
                this._eTargeting = true;
                game.floatingText?.spawn(this.x, this.y - 70,
                    `${this._charDef.skills.e.split('—')[0].trim()}：点击放置 · 再按 E 取消`,
                    '#a8e06e', 14, true);
            } else if (this._requestSkill('e', () => this._castESkill(game))) {
                this._startECd();
            }
        }
        // 宇宙法则(cosmos_law)：R 键触发（独立于大招 R，走独立30s CD）。
        // 对齐 hexblast-py entities/player.py 的触发方式：
        // 持有 hasCosmos 且 CD 就绪时按 R 即激活，不消耗大招充能；
        // "互相攻击"部分沿用 hexblast-py 的半成品（变色+5s后AOE爆炸），
        // 这在 Python 原版中也未实现互攻 AI，记录为已知限制。
        if ((input.isKeyRPressed?.() ?? input.isKeyR()) && this.stats.hasCosmos && (this._cosmosCd <= 0 || game?.testNoCd)) {
            this._cosmosCd = game?.testNoCd ? 0 : 30;
            game.activateCosmos?.(this);
        }
        // 终极 R（眩晕期间同样禁用；测试房无CD不消耗充能）
        if ((input.isKeyRPressed?.() ?? input.isKeyR()) && (this._rCharge >= 1 || game?.testNoCd) && !this._buffs.some(b => b.mods.stun)) {
            if (this._requestSkill('r', () => {
                game.audio?.playSfx?.('skill_r');
                this._grantCastShield(game);
                this._charDef.ultimate(this, game);
                game.hitStop?.trigger(0.1);
            })) {
                if (game?.testNoCd) { this._rCharge = 1; this.ultReady = true; }
                else { this._rCharge = 0; this.ultReady = false; }
            }
        }
        this._rCharge = Math.min(1, this._rCharge);
        if (this._rCharge >= 1) this.ultReady = true;
    }

    /** 时空行者被动：释放技能获得 castShield 点临时护盾（2 秒后自动回收未消耗部分）。 */
    private _grantCastShield(game: any): void {
        const v = this.stats.castShield || 0;
        if (v <= 0) return;
        this.grantTempShield(v, 2, game);
    }

    /** E 技能统一施放入口：音效/施法盾/效果/名称浮字/词条分发。
     *  target 为放置型 E（targetedE）确认后的落点。 */
    private _castESkill(game: any, target?: { x: number; y: number }): void {
        game.audio?.playSfx?.('skill_e');
        this._grantCastShield(game);
        this._charDef.eSkill(this, game, target);
        // Q/E 名称统一只由控制器显示一次。角色数据层只负责效果，避免
        // “网络连接/连接网络”这类同义文案在英雄头顶叠两遍。
        const eName = this._charDef.skills.e.split('—')[0].trim();
        game.floatingText?.spawn(this.x, this.y - 55, eName, this.color, 15, true);
        game.augmentManager?.dispatchSkill(this, game);
    }

    /** E 冷却启动（盗神 deferEcd 挂起；亡灵法师灵魂层数扁平缩减；后台冷却系数在此生效；测试房无CD不落冷却）。 */
    private _startECd(): void {
        if (this._game?.testNoCd) { this._eCd = 0; return; }
        if (this.stats.deferEcd) { this._eCd = 0; }
        else {
            this._eCd = Math.max(1, ((this._charDef.eCd ?? SKILL_E_CD)
                - (this.stats.eCdFlatReduction || 0)) * (1 - this.stats.cdReduction)
                * GameConfig.get('playerCooldownMult'));
        }
    }

    /** 放置型 E（腐雾领域）当前是否处于"鼠标选点"瞄准态。 */
    private _eTargeting = false;

    /** E 放置瞄准预览（GameManager 世界层画预览圈）：未瞄准返回 null。 */
    eTargetPreview(game: any): { x: number; y: number; r: number } | null {
        if (!this._eTargeting) return null;
        const targeted = this._charDef.targetedE;
        const m = game?.input?.mouse;
        if (!targeted || !m?.active) return null;
        return { x: m.x, y: m.y, r: targeted.radius };
    }

    /** Q 方向性投射技的瞄准线预览：Q 就绪 + 鼠标模式 + 角色声明 qAimRange。 */
    qAimPreview(game: any): { x: number; y: number; dx: number; dy: number; len: number } | null {
        const range = this._charDef.qAimRange;
        const m = game?.input?.mouse;
        if (!range || !m?.active || this._qCd > 0 || !this.alive) return null;
        let [nx, ny] = Vec.normalize(m.x - this.x, m.y - this.y);
        if (!nx && !ny) nx = 1;
        const [mx, my] = this.getMuzzlePosition?.() ?? [this.x, this.y];
        return { x: mx, y: my, dx: nx, dy: ny, len: range };
    }

    /**
     * 临时护盾：立即获得 amount 点护盾（上限同步抬高），dur 秒后自动回收
     * 未被消耗的部分（已被打掉的不返还）。多次施加各自独立计时。
     */
    grantTempShield(amount: number, dur: number, game?: any): void {
        if (amount <= 0) return;
        if (this.maxShield < this.shield + amount) this.maxShield = this.shield + amount;
        this.shield += amount;
        this._tempShields.push({ amount, timer: dur });
        game?.particles?.shieldBlock?.(this.x, this.y, false);
    }

    // ── 近战普攻 ────────────────────────────────────────────
    private _meleeAttack(game: any, lockedTarget?: any, lockedAngle?: number): void {
        // 远程角色切入近战形态时使用紧凑的形态近战范围（90），近战角色沿用自身攻击距离；
        // 海克斯11 延展力场：stats.rangeBonus 加宽近战判定。
        const range = (this.attackForm === 'melee' && this._charDef.attackType !== 'melee')
            ? 90 : this._charDef.attackRange;
        const enemy = lockedTarget ?? game.getNearestEnemy?.(this.x, this.y);
        if (!enemy) return;
        const totalRange = range + (this.stats.rangeBonus || 0);
        const inRange = enemy.alive && Vec.dist(this.x, this.y, enemy.x, enemy.y) <= totalRange + this.radius + enemy.radius;
        if (!lockedTarget && !inRange) return;
        // 挥刃时生成特效，命中点另加冲击；武器挂点不改变攻击范围判定。
        const angle = lockedAngle ?? Math.atan2(enemy.y - this.y, enemy.x - this.x);
        if (this.charId === 'reik' && game.particles?.reikCleave) {
            game.particles.reikCleave(this.x, this.y, angle, totalRange, 1, this._reikSwingSide++);
        } else if (this.charId === 'olia' && game.particles?.timeBlade) {
            const [bladeX, bladeY] = this.getMuzzlePosition();
            game.particles.timeBlade(bladeX, bladeY, angle);
        } else if (this.charId === 'graf' && game.particles?.grafWhipStrike) {
            // 混沌傀儡：鞭击特效沿攻击方向抽出鞭长裂光
            game.particles.grafWhipStrike(this.x, this.y, angle, totalRange);
        } else {
            game.particles?.meleeSlash?.(this.x, this.y, angle, this.color, totalRange, 1);
        }
        // 前摇期间目标离开范围或绕到身后时仍挥出动作，但不会隔空/背向扣血。
        const dot = (enemy.x - this.x) * Math.cos(angle) + (enemy.y - this.y) * Math.sin(angle);
        if (inRange && dot >= 0) {
            // 挥击按朝向前方120度扇区结算，同一挥击每个目标只进入一次。
            // 无地图的headless战斗沿用可命中，实体掩体阻挡真实攻击路径。
            const victims = [enemy, ...(game.enemies ?? []).filter((e: any) => e !== enemy)].filter((e: any) => {
                if (!e.alive || e.dead) return false;
                const dx = e.x - this.x, dy = e.y - this.y, distance = Math.hypot(dx, dy);
                if (distance > totalRange + this.radius + e.radius) return false;
                if (distance > this.radius + e.radius && (dx * Math.cos(angle) + dy * Math.sin(angle)) / Math.max(1, distance) < 0.5) return false;
                return game.arenaLineClear?.(this.x, this.y, e.x, e.y) !== false;
            });
            for (const victim of victims) {
                game.particles?.impact?.(victim.x, victim.y, angle, 0.55, this.color);
                const firstDmg = this.applyAttackDamage(victim, game);
                // 幻影特效的额外段与刺鞭二段均沿用本次挥击来源。
                const extraHits = this.stats.meleeExtraHits || 0;
                for (let i = 0; i < extraHits && victim.alive; i++) this.applyAttackDamage(victim, game);
                this.thornSecondStage(victim, game, firstDmg);
            }
        }
    }

    /**
     * 统一攻击命中链路：暴击 → 精英/Boss加成 → 冻结要害 → 实际扣血 →
     * 攻击吸血 → 词条分发 → 浮字/粒子。近战普攻与狂战士Q冲锋共用，
     * 保证吸血按"实际扣血"（护盾吸收/护甲减免后）结算。
     */
    applyAttackDamage(enemy: any, game: any, baseDamage?: number): number {
        let dmg = baseDamage ?? this.getDamage(game);
        // 海克斯8 弱点透视（近战/技能命中）：消耗标记，本发 3 倍暴击伤害
        if (this.stats.weakspotArmed) {
            this.stats.weakspotArmed = false;
            dmg *= 3;
            game.floatingText?.spawn(enemy.x, enemy.y - 34, '弱点·三倍暴击！', '#ffe066', 17, true);
        }
        // 实习刺客(海克斯27)：隐身后的下一次攻击造成 200% 伤害
        if (this.stats.assassinStrike) {
            if (game.achievementTracker?.current) game.achievementTracker.current.assassin = true;
            this.stats.assassinStrike = false;
            dmg *= 2;
            game.floatingText?.spawn(enemy.x, enemy.y - 34, '刺客突袭 ×2！', '#7dff9e', 17, true);
        }
        // v3「聚能弹头」：下一击伤害 ×2（触发即消耗）
        if (this.stats.dropPowerShot) {
            dmg *= this.stats.dropPowerShot;
            this.stats.dropPowerShot = 0;
            game.floatingText?.spawn(enemy.x, enemy.y - 34, '聚能弹头 ×2！', '#ffb0e0', 17, true);
        }
        // v3「零扳机」：接下来 N 发必暴（触发一发扣一层）
        const forcedCrit = (this.stats.dropCritShots ?? 0) > 0;
        // 方案D 特权加成：精准仪轨Lv2「弱点习惯」连击焦点 + 水元素Lv3「冰点」对减速目标
        const perkCrit = (this.stats.perkFocusCrit ?? 0)
            + (this.stats.perkFrostCrit && (enemy.slowMult ?? 1) < 1 ? GameConfig.get('perkFrostCrit') : 0);
        const isCrit = forcedCrit || Rng.chance((this.stats.critRate || 0) + perkCrit);
        if (forcedCrit) this.stats.dropCritShots -= 1;
        if (isCrit) {
            dmg *= 1 + (this.stats.critDmg || 0.5);
            // 大Boss威压：受到的暴击伤害减免25%
            if (enemy.isBoss) dmg *= 0.75;
            game.floatingText?.spawn(enemy.x, enemy.y - 20, '暴击！', '#ffd700', 14, true);
        }
        if ((enemy.isElite || enemy.isBoss) && this.stats.eliteBonus) dmg *= 1 + this.stats.eliteBonus;
        if (enemy.frozen > 0 && this.stats.freezeBonus) dmg *= this.stats.freezeBonus;
        // 格雷夫被动·洞察：命中被标记怪物时消耗标记，追加20%穿甲伤害
        this.consumeInsightMark(enemy, game, dmg);
        // v3「不稳定炸药」：下一击结算后在命中点引发范围爆炸（触发即消耗）
        if (this.stats.dropBombShot) {
            this.stats.dropBombShot = false;
            game.spawnExplosion?.(this, enemy.x, enemy.y, dmg * 0.8, 90);
            game.floatingText?.spawn(enemy.x, enemy.y - 48, '不稳定炸药·爆！', '#ff9a56', 16, true);
        }
        const actual = enemy.takeDamage(dmg, this, game);
        const actualDamage = actual === undefined ? dmg : actual;
        this.applyAttackLifesteal(actualDamage, game);
        game.augmentManager?.dispatchHit(this, enemy, dmg, game);
        // 海克斯19 元素暴击：攻击发生暴击时触发（伤害结算后分发）
        if (isCrit) game.augmentManager?.dispatchCrit?.(this, enemy, dmg, game);
        // 时空行者被动：额外造成15%真实伤害（无视护盾/护甲/隐身/无敌）
        if (this.stats.trueDamageRate && enemy.takeTrueDamage) {
            enemy.takeTrueDamage(dmg * this.stats.trueDamageRate, this, game);
        }
        if (actualDamage > 0) {
            game.floatingText?.spawn(enemy.x, enemy.y - 10, Math.ceil(dmg).toString(), isCrit ? '#ffd700' : this.color, isCrit ? 16 : 13, isCrit);
            game.particles?.hit(enemy.x, enemy.y, this.color);
        } else {
            // 无敌/隐身/格挡：普通伤害被免疫。若攻击携带真伤（时空行者被动），
            // 显示真伤掉血数字而非"免疫"——否则满屏"免疫"会让人误以为完全不掉血
            const trueRate = this.stats.trueDamageRate ?? 0;
            if (trueRate > 0) {
                game.floatingText?.spawn(enemy.x, enemy.y - 14, `-${Math.ceil(dmg * trueRate)}真伤`, '#c8a2ff', 13, false);
            } else {
                game.floatingText?.spawn(enemy.x, enemy.y - 14, '免疫', '#9fb4c8', 12, false);
            }
        }
        return dmg;
    }

    /** 攻击吸血：按实际扣血回血。lifestealRate 默认0（狂战士被动=0.05），
     *  大招等 buff 可通过 mods.lifestealRate 叠加（如死亡意志+45%）。 */
    applyAttackLifesteal(actualDamage: number, game: any): void {
        let rate = this.stats.lifestealRate || 0;
        for (const b of this._buffs) if (b.mods.lifestealRate) rate += b.mods.lifestealRate;
        if (rate <= 0 || actualDamage <= 0 || !this.alive) return;
        const heal = actualDamage * rate;
        if (heal < 1) return;
        const before = this.hp;
        this.heal(heal, false);
        const healed = this.hp - before;
        if (healed > 0) game.floatingText?.spawn(this.x + 14, this.y - 34, `+${Math.round(healed)}`, '#5fff5f', 12, false);
    }

    /**
     * 格雷夫被动·洞察：普攻/技能命中被标记的怪物时消耗标记，追加一段
     * 20%穿甲伤害（穿甲 = 按护甲减免公式反向补足，减免后恰好等于
     * 当前伤害的20%；仍受护盾/无敌正常阻挡，不触发暴击与词条命中分发）。
     * 子弹命中链路(BulletController)与 applyAttackDamage 共用本入口。
     * 返回穿甲段实际扣血量（无标记/未开启被动返回0）。
     */
    consumeInsightMark(enemy: any, game: any, curDmg: number): number {
        if (!this.stats?.insightMark || !enemy?.alive || !enemy._insightMark) return 0;
        enemy._insightMark = false;
        const bonus = Math.max(1, curDmg * 0.2);
        const armor = enemy.armor ?? 0;
        const mitigation = armor / (armor + 100);
        const raw = mitigation < 1 ? bonus / (1 - mitigation) : bonus;
        const actual = enemy.takeDamage(raw, this, game);
        const dealt = actual === undefined ? bonus : actual;
        game?.floatingText?.spawn?.(enemy.x, enemy.y - 30, `洞察穿透 ${Math.ceil(dealt)}`, '#cc44ff', 13, false);
        game?.particles?.hit?.(enemy.x, enemy.y, '#cc44ff');
        return dealt;
    }

    /**
     * 格雷夫被动·荆棘刺鞭：普攻追加第二段伤害（当前伤害的75%），
     * 在 **0.5秒后** 落下（tick 驱动的待结算队列，见 tickThornPending）。
     * 二段不重新暴击、不重复触发词条命中分发，只按当前伤害直接结算。
     * 远程普攻在子弹命中链路调用；近战普攻在 _meleeAttack 调用。
     */
    thornSecondStage(enemy: any, game: any, curDmg: number): void {
        if (!this.stats?.thornWhip || !enemy?.alive) return;
        this._thornPending.push({ enemy, game, dmg: Math.max(1, curDmg * 0.75), timer: 0.5 });
    }

    /** 荆棘刺鞭二段结算：0.5秒计时到点后按挂载时的伤害对原目标直接扣血；
     *  目标提前死亡则二段落空（不转移目标、不退还）。 */
    tickThornPending(dt: number): void {
        for (let i = this._thornPending.length - 1; i >= 0; i--) {
            const t = this._thornPending[i];
            t.timer -= dt;
            if (t.timer > 0) continue;
            this._thornPending.splice(i, 1);
            if (!t.enemy?.alive || t.enemy.dead) continue;
            t.enemy.takeDamage(t.dmg, this, t.game);
            t.game?.floatingText?.spawn?.(t.enemy.x, t.enemy.y - 24, `刺鞭 ${Math.ceil(t.dmg)}`, '#d687ff', 12, false);
            t.game?.particles?.hit?.(t.enemy.x, t.enemy.y, '#cc44ff');
        }
    }

    /** 盗神·薇娅：截取状态6秒超时——自动向怪群释放全部储存攻击。 */
    private _tickIntercept(dt: number, game: any): void {
        const icpt = this.stats._intercept;
        icpt.t -= dt;
        if (icpt.t > 0) return;
        fireStoredAttacks(this, game);
    }

    // ── 发射子弹 ─────────────────────────────────────────
    private _shoot(input: any, game: any): boolean {
        if (!this.alive || this._pendingFire) return false;
        // 化气为剑(海克斯26)：无法普攻（技能不受影响），输出交给环绕飞剑
        if (this.stats?.swordMode) return false;
        if (this.actorAnimation.locked && this.actorAnimation.action !== 'attack' && this.actorAnimation.action !== 'attackMelee') return false;
        // 形态切换（时空行者E）：attackForm 优先于角色默认攻击方式
        const form = this.attackForm || this._charDef.attackType;
        if (form === 'melee') {
            const enemy = game.getNearestEnemy?.(this.x, this.y);
            const range = this._charDef.attackType === 'melee' ? this._charDef.attackRange : 90;
            if (!enemy?.alive || Vec.dist(this.x, this.y, enemy.x, enemy.y) > range + (this.stats.rangeBonus || 0) + this.radius + enemy.radius) return false;
            const dx = enemy.x - this.x, dy = enemy.y - this.y;
            const angle = Math.atan2(dy, dx);
            return this._queueVisualAttack(dx, dy, () => this._meleeAttack(game, enemy, angle));
        }
        const nearest = game.getNearestEnemy?.(this.x, this.y);
        let tx = input.mouse.x, ty = input.mouse.y;
        if (nearest) { tx = nearest.x; ty = nearest.y; }
        const [ndx, ndy] = Vec.normalize(tx - this.x, ty - this.y);

        const dmg    = this.getDamage(game)
            // v3「聚能弹头」：下一击伤害 ×2（远程路径同样消耗）
            * (() => {
                if (this.stats.dropPowerShot) {
                    const m = this.stats.dropPowerShot;
                    this.stats.dropPowerShot = 0;
                    return m;
                }
                return 1;
            })();
        // v3「零扳机」：必暴层数在远程路径同样逐发消耗
        const forcedCrit = (this.stats.dropCritShots ?? 0) > 0;
        if (forcedCrit) this.stats.dropCritShots -= 1;
        // 方案D：精准仪轨Lv2 焦点暴击加成（冰点对减速目标的转暴在子弹命中侧处理）
        const isCrit = forcedCrit || Rng.chance((this.stats.critRate || 0) + (this.stats.perkFocusCrit ?? 0));

        const spawnBullet = (dx: number, dy: number, dmgMult = 1, opts: { homing?: boolean; forceCrit?: boolean } = {}) => {
            const [muzzleX, muzzleY] = this.getMuzzlePosition();
            // 海克斯20 风元素：子弹飞行速度加成（bulletSpeedMult 为加算基数）
            const spd = 550 * (1 + (this.stats.bulletSpeedMult || 0));
            game.bulletPool?.spawn({
                x: muzzleX, y: muzzleY, vx: dx * spd, vy: dy * spd,
                damage: dmg * dmgMult, radius: this._charDef.attackType === 'melee' ? 20 : 5,
                color: this.color, owner: 'player', isCrit: isCrit || !!opts.forceCrit,
                homing: !!opts.homing,
                // 冰霜狙击手被动·穿甲弹：普攻无限穿透，穿透后伤害逐个×0.75
                pierceLeft: this.stats.apRounds ? 999 : (this.stats.pierce || 0),
                pierceDecay: this.stats.apRounds ? 0.75 : undefined,
                bounceLeft: this.stats.bulletBounce || 0,
                charKey: this.charId,
                // 海克斯11 延展力场：远程弹寿命随射程加成延长（550px/秒）
                lifeTime: 2 + (this.stats.rangeBonus || 0) / 550,
            });
        };

        const fire = () => {
            if (!this.alive) return;
            // 发弹时从当前枪口重新瞄准，不能沿“腰部→目标”的平行线飞过目标。
            const [muzzleX, muzzleY] = this.getMuzzlePosition();
            const aimX = nearest?.alive ? nearest.x : tx;
            const aimY = nearest?.alive ? nearest.y : ty;
            const [ndx, ndy] = Vec.normalize(aimX - muzzleX, aimY - muzzleY);
            game.audio?.playSfx?.('shoot');
            const flash = this.charId === 'liana' ? 'ice' : this.charId === 'graf' ? 'chaos' : this.charId === 'olia' ? 'time' : 'cyan';
            game.particles?.weaponFlash?.(muzzleX, muzzleY, ndx, ndy, flash);

            // 海克斯8 弱点透视（远程）：本发主弹自动追踪并造成 3 倍暴击伤害
            const weakspot = this.stats.weakspotArmed || false;
            this.stats.weakspotArmed = false;

            if (this.stats.novaMode) {
                // 全方向9发
                for (let i = 0; i < 9; i++) {
                    const a = (i / 9) * Math.PI * 2;
                    spawnBullet(Math.cos(a), Math.sin(a), 0.35);
                }
            } else if (this.stats.barrageMode) {
                // 5发散射
                const spread = 0.25;
                for (let i = -2; i <= 2; i++) {
                    const a = Math.atan2(ndy, ndx) + i * spread;
                    spawnBullet(Math.cos(a), Math.sin(a), 0.5);
                }
            } else {
                spawnBullet(ndx, ndy, weakspot ? 3 : 1, { homing: weakspot, forceCrit: weakspot });
                // 额外子弹（海克斯5 幻影特效·远程分裂）
                for (let i = 0; i < (this.stats.extraBullets || 0); i++) {
                    const off = Rng.float(-0.15, 0.15);
                    const a   = Math.atan2(ndy, ndx) + off;
                    spawnBullet(Math.cos(a), Math.sin(a), 0.7);
                }
                // all_in
                for (let i = 1; i < (this.stats.allInBullets || 0); i++) {
                    const off = (i / (this.stats.allInBullets - 1) - 0.5) * 0.5;
                    const a = Math.atan2(ndy, ndx) + off;
                    spawnBullet(Math.cos(a), Math.sin(a), 0.8);
                }
            }
        };
        // 开火帧驱动弹体生成，枪口火焰与伤害弹体共用同一时刻。
        return this._queueVisualAttack(ndx, ndy, fire);
    }

    private _queueVisualAttack(dx: number, dy: number, fire: () => void): boolean {
        const facing = resolveFacingView(dx, dy, this.animationView);
        const melee = (this.attackForm || this._charDef.attackType) === 'melee';
        const action: ActorAction = melee && actorClip(this.spriteKey, facing.view, 'attackMelee') ? 'attackMelee' : 'attack';
        const clip = actorClip(this.spriteKey, facing.view, action);
        if (!clip) { fire(); return true; }
        if (!this.playVisualAction(action, dx, dy)) return false;
        this._pendingFire = fire;
        const duration = clip.frames.reduce((sum, frame) => sum + frame.seconds, 0);
        this._attackAnimationRate = Math.max(1, duration * this.getAtkSpd());
        return true;
    }

    playVisualAction(action: ActorAction, dx = this.facingX, dy = this.facingY): boolean {
        // 受击/倒下沿用正在显示的身体方向，不能因移动输入不同而突然转身。
        const facing = action === 'hit' || action === 'defeated'
            ? { view: this.animationView, mirror: this.animationMirror }
            : resolveFacingView(dx, dy, this.animationView);
        const clip = actorClip(this.spriteKey, facing.view, action);
        if (!this.actorAnimation.play(action, clip, true)) return false;
        this.animationView = facing.view; this.animationMirror = facing.mirror;
        if (action !== 'attack' && action !== 'attackMelee') this._pendingFire = undefined;
        if (action === 'hit' && this._pendingSkill) {
            // 受击中断时保留输入，恢复后重播准备动作，不重复消耗CD。
            this._skillQueue.unshift(this._pendingSkill);
            this._pendingSkill = undefined;
        }
        return true;
    }

    updateVisualAnimation(dt: number): void {
        const moved = Math.hypot(this.x - this._animationLastX, this.y - this._animationLastY);
        this._animationLastX = this.x; this._animationLastY = this.y;
        if (!this.alive) {
            this.playVisualAction('defeated');
            this._pendingFire = undefined;
        } else if (!this.actorAnimation.locked) {
            const facing = resolveFacingView(this.facingX, this.facingY, this.animationView);
            const action: ActorAction = moved < 0.015 ? 'idle'
                : moved / Math.max(0.001, dt) > 240 ? 'run' : 'walk';
            const clip = actorClip(this.spriteKey, facing.view, action);
            if (clip) this.actorAnimation.play(action, clip);
            else this.actorAnimation.reset();
            this.animationView = facing.view; this.animationMirror = facing.mirror;
        }
        const attacking = this.actorAnimation.action === 'attack' || this.actorAnimation.action === 'attackMelee';
        this.actorAnimation.update(dt, attacking ? this._attackAnimationRate : 1);
        for (const { event, frame } of this.actorAnimation.takeFrameEvents()) {
            // 高攻速/低帧率可能一次跨过开火帧；保留事件自己的挂点，不使用已走到的收招帧。
            this._emissionOrigin = animationSocket(frame, this.x, this.y,
                82 * (this.actorAnimation.clip?.displayScale ?? 1), this.animationMirror);
            try {
                if (event === 'fire' || event === 'strike') {
                    const fire = this._pendingFire; this._pendingFire = undefined; fire?.();
                } else if (event === 'cast' && this.alive) {
                    const skill = this._pendingSkill; this._pendingSkill = undefined;
                    if (skill) {
                        this._castFacing = [skill.dx, skill.dy];
                        try { skill.run(); } finally { this._castFacing = undefined; }
                    }
                }
            } finally { this._emissionOrigin = undefined; }
        }
        this._startNextSkill();
    }

    private _requestSkill(slot: 'q' | 'e' | 'r', run: () => void): boolean {
        if (!this.alive || this._pendingSkill?.slot === slot || this._skillQueue.some(s => s.slot === slot)) return false;
        const [dx, dy] = Vec.normalize(this.facingX, this.facingY);
        const facing = resolveFacingView(dx, dy, this.animationView);
        const requestedAction = slot === 'q' ? 'skill' : slot === 'e' ? 'skill2' : 'skill3';
        // 尚未完成专属稿的角色暂时回落原有施法行；随着图集登记，Q/E/R会自动分流。
        const action: 'skill' | 'skill2' | 'skill3' = actorClip(this.spriteKey, facing.view, requestedAction)
            ? requestedAction
            : 'skill';
        const clip = actorClip(this.spriteKey, facing.view, action);
        if (!clip?.frames.some(frame => frame.event === 'cast')) { run(); return true; }
        this._skillQueue.push({ slot, action, run, dx, dy });
        this._startNextSkill();
        return true;
    }

    private _startNextSkill(): void {
        if (!this.alive || this._pendingSkill || this._skillQueue.length === 0) return;
        if (this.actorAnimation.locked && ['skill', 'skill2', 'skill3'].indexOf(this.actorAnimation.action) >= 0) return;
        const next = this._skillQueue[0];
        if (!this.playVisualAction(next.action, next.dx, next.dy)) return;
        this._skillQueue.shift(); this._pendingSkill = next;
    }

    getCastDirection(): [number, number] {
        return this._castFacing ?? Vec.normalize(this.facingX, this.facingY);
    }

    getMuzzlePosition(): [number, number] {
        if (this._emissionOrigin) return this._emissionOrigin;
        const frame = this.actorAnimation.currentFrame;
        return frame ? animationSocket(frame, this.x, this.y, 82 * (this.actorAnimation.clip?.displayScale ?? 1), this.animationMirror) ?? [this.x, this.y]
            : [this.x, this.y];
    }

    beginDefeat(): void {
        this._pendingFire = undefined;
        this._pendingSkill = undefined; this._skillQueue.length = 0;
        this.actorAnimation.play('defeated', actorClip(this.spriteKey, this.animationView, 'defeated'));
    }

    resetVisualAnimation(): void {
        this.actorAnimation.reset();
        this._emissionOrigin = undefined;
        this._pendingFire = undefined;
        this._pendingSkill = undefined; this._skillQueue.length = 0; this._castFacing = undefined;
        this._attackAnimationRate = 1;
        this._animationLastX = this.x; this._animationLastY = this.y;
        this._shootTimer = 0;
    }

    // ── CD 归零（eternal_machine 词条调用） ──────────────
    resetCooldowns(): void {
        this._qCd = 0;
        this._eCd = 0;
        // 大招R已是冷却制，"所有技能CD归零"应把大招也立即充满可用。
        this._rCharge = 1;
    }

    /** 方案D 精准仪轨Lv3「致命节奏」：暴击缩短 Q 冷却（秒）。 */
    reduceQCd(sec: number): void {
        this._qCd = Math.max(0, this._qCd - sec);
    }

    /** v3「三相符文」：当前 Q/E 冷却与大招充能按比例缩减（pct=0.2 即 -20%）。 */
    reduceCooldownsPercent(pct: number): void {
        this._qCd *= 1 - pct;
        this._eCd *= 1 - pct;
        this._rCharge = Math.min(1, this._rCharge + pct);
    }

    /** v3「混沌骰子」：50% 当前全部增益（数值×2、时长+30 秒）／50% 全部清空。 */
    diceBuffs(rand: () => number = Math.random): boolean {
        if (!this._buffs.length) return false;
        if (rand() < 0.5) {
            for (const b of this._buffs) {
                b.duration += 30;
                for (const k of Object.keys(b.mods)) {
                    const v = (b.mods as any)[k];
                    if (typeof v === 'number' && v > 1) (b.mods as any)[k] = v * 2;
                }
            }
            return true; // true=翻倍
        }
        this._buffs = [];
        return false;
    }

    /** v3 掉落道具：移除单个 buff（相位靴垫触发即消耗）。 */
    private _removeBuff(id: string): void {
        const i = this._buffs.findIndex(b => b.id === id);
        if (i >= 0) this._buffs.splice(i, 1);
    }

    // ── 状态快照（用于 HUD） ─────────────────────────────
    getHPRatio(): number       { return this.hp / (this.stats.maxHp || 1); }
    getQCdRatio(): number      { return 1 - Math.min(1, this._qCd / (this._charDef?.qCd ?? 4)); }
    getECdRatio(): number      { return 1 - Math.min(1, this._eCd / (this._charDef?.eCd ?? 10)); }
    getUltChargeRatio(): number { return this._rCharge; }
    hasBuff(id: string): boolean { return !!this._buffs.find(b => b.id === id); }

    // ── 便捷访问器（GameManager / HUD 直接读取） ─────────
    get dead():         boolean { return !this.alive; }
    get maxHp():        number  { return this.stats.maxHp; }
    set maxHp(v:number)         { this.stats.maxHp = v; }
    get maxShield():    number  { return (this.stats as any).maxShield ?? 0; }
    set maxShield(v: number)    { (this.stats as any).maxShield = v; }
    get moveSpeed():    number  { return this.stats.speed; }
    set moveSpeed(v: number)    { this.stats.speed = v; }
    get damageMulti():  number  { return (this.stats as any).damageMulti ?? 1; }
    set damageMulti(v: number)  { (this.stats as any).damageMulti = v; }

    /**
     * Returns a skill-state snapshot consumed by HUD.refresh() and TouchControls.
     * Slots: [0]=Q skill, [1]=E skill, [2]=R ultimate.
     */
    getSkillStates(): { name: string; desc: string; icon: string; cd: number; maxCd: number }[] {
        const cdR = 1 + (this.stats.cdReduction ?? 0);
        const icons = this._charDef.skillIcons;
        const skills = this._charDef.skills;
        return [
            { name: 'Q', desc: skills.q, icon: icons.q, cd: this._qCd,   maxCd: (this._charDef.qCd ?? 4)  / cdR },
            { name: 'E', desc: skills.e, icon: icons.e, cd: this._eCd,   maxCd: (this._charDef.eCd ?? 10) / cdR },
            { name: 'R', desc: skills.r, icon: icons.r, cd: 1 - this._rCharge, maxCd: 1 },   // rCharge [0‥1]
        ];
    }
}
