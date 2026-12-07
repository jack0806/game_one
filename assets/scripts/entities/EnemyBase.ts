// ============================================================
//  EnemyBase.ts — 敌人基类 + 5种敌人类型
// ============================================================
import type { Node, Sprite } from 'cc';
import { Vec, Rng, clamp } from '../core/MathUtils';
import { CANVAS_W, PLAYFIELD_BOTTOM } from '../core/Constants';
import { getMiniBossDef, getTestGruntDef } from '../data/BossDB';
import { tunedStatScale } from '../data/DifficultyTuning';
import { GameConfig } from '../data/GameConfig';
import { createLocomotionState, LocomotionKind, resetLocomotion } from '../core/Locomotion';
import { createDirectionalFacingState, resetDirectionalFacing, resolveFacingView } from '../core/DirectionalFacing';
import { ActorAnimation, animationSocket } from '../core/ActorAnimation';
import { actorClip, ActorAction, ActorView } from '../data/ActorAnimationDB';
import { kleptoStagger, kleptoCaptureAttack } from '../data/CharacterDB';

export interface DotEffect { type: string; dps: number; timeLeft: number; color: string; achievementSource?: any; }

export class EnemyBase {
    /** 伤害表现身份独立于生命与节点；弹体发射时复制，不持有实体引用。 */
    get hitSource(): string { return this.type; }
    type        = 'grunt';
    alive       = true;
    isElite     = false;
    isBoss      = false;
    isMiniBoss  = false;
    /** 紧急突围消散不进入死亡结算，也不播放普通尸体动画。 */
    corrosionDissolved = false;
    x           = 0;
    y           = 0;
    radius      = 18;
    hp          = 100;
    maxHp       = 100;
    speed       = 60;
    damage      = 8;
    armor       = 0;
    attackSpeed = 1;
    color       = '#ff4444';
    glowColor   = '#ff0000';
    /** 美术资源key（走 ArtRemap.artPath() 解析真实文件名），按敌人类型在 _applyTypeDef() 里设置。 */
    spriteKey   = 'enemy_grunt';
    /** 最终机神的开甲形态共用战斗实体，仅切换身体动作稿。 */
    get animationSpriteKey(): string {
        return this.spriteKey === 'enemy_boss' && (this as any).finalForm && (this as any)._invFormT <= 0
            ? 'enemy_boss_final' : this.spriteKey;
    }
    /** 旧素材单位的程序化轮廓附件；随主体节点移动、转向、步态与显隐同步。 */
    /** 与静止帧成对的真实动作帧。 */
    moveSpriteKey = 'enemy_grunt_move';
    /** 无完整方向帧的俯视单位（无人机）仅使用悬浮位移，不请求不存在的资源。 */
    directionalFrames = true;
    /** 渲染层用于避免每帧重复提交同一资源。 */
    locomotionFrameKey = '';
    /** 按敌人身体结构选择的步态；只影响渲染，不影响速度与碰撞。 */
    locomotionKind: LocomotionKind = 'biped';
    locomotion = createLocomotionState();
    /** 无论追击、横移、后退或站定，视觉上都由“指向玩家”的向量驱动。 */
    directionalFacing = createDirectionalFacingState('front');
    actorAnimation = new ActorAnimation();
    animationView: ActorView = 'front';
    animationMirror: 1 | -1 = 1;
    private _visualLastX = 0;
    private _visualLastY = 0;
    private _visualLastRecoil = 0;
    private _visualLastFlash = 0;
    private _visualWasWinding = false;
    /** 机制小Boss技能状态边沿，用于只在阶段切换时重启动作。 */
    private _visualMiniSkillState = '';
    /** 底层位图的色调；旧单位另由 GameManager 叠加独立程序轮廓，不再只靠 tint 区分。 */
    tintColor   = '#ffffff';
    /**
     * 纯视觉缩放系数，只影响 GameManager.spawnEnemy() 里 Sprite 的渲染直径，
     * 不参与 radius 本身（碰撞体积/近战判定距离/边界clamp全部只读 radius，
     * 见 EnemyBase.update()/BossController.update()/BulletController 的命中判定），
     * 避免"改大贴图"连带把判定体积也放大而破坏平衡性。默认1即渲染尺寸=radius*2。
     */
    visualScale = 1;
    dots: DotEffect[] = [];
    frozen      = 0;
    slowMult    = 1;
    _slowTimer  = 0;
    /** 方案D「潮汐」：连续处于减速/冰冻的累计秒数。 */
    _slowedFor  = 0;
    /** 困难模式兽潮：向屏幕中心收拢，进入中心区后自动恢复常规AI。 */
    tideConverge = false;
    stunned     = 0;
    /** 格雷夫被动·洞察标记：被普攻/技能命中时消耗并追加20%穿甲伤害。 */
    _insightMark = false;
    /** 盗神·薇娅：被盗技能标记——下次施法只空放动作并陷入2秒失措。 */
    _skillStolen = false;
    goldValue   = 10;
    xpValue     = 5;
    knockbackX  = 0;
    knockbackY  = 0;
    shieldHp    = 0;
    maxShieldHp = 0;
    shieldActive = false;
    flashTimer  = 0;
    deathExplode = false;
    label       = '';
    meleeRange  = 48;
    /** 远程单位（>0 时启用）：射程内冷却完毕朝玩家发射毒弹，并与玩家保持距离。 */
    rangedRange    = 0;
    rangedKeepDist = 300;
    private _rangedCd = 0;
    /** 断针射手三点校射：公开蓄力进度与锁定线，渲染层逐段点亮。 */
    rangedAimWindup = 0;
    rangedAimWindupMax = 0.55;
    rangedAimTargetX = 0;
    rangedAimTargetY = 0;
    private _rangedBurstLeft = 0;
    private _rangedBurstCd = 0;
    chapter     = 1;
    /** 近战前摇公开给渲染层：>0 时绘制危险圈/攻击方向，归零后才结算伤害。 */
    attackWindup    = 0;
    attackWindupMax = 0.32;
    attackTargetX   = 0;
    attackTargetY   = 0;
    private _atkCd = 0;
    /** 近战命中/远程开火后的纯视觉后坐计时，由渲染层转成回拉与回正。 */
    actionRecoil = 0;

    /** 混沌节拍变异（chaos_beat）：由 WaveManager 定时随机施加的临时增益，到期自动回落到1。 */
    buffSpeedMult = 1;
    buffDmgMult   = 1;
    _buffTimer    = 0;

    /** 无敌（Boss 飞空坠击/水母隐身等）：takeDamage 直接免疫。 */
    invulnerable = false;
    /** 隐身可见性标记：渲染层据此降透明度（水母）。 */
    invisible = false;

    /** 微型冲锋（盾龟高速碰撞等小 Boss 用）：_chargeT>0 时按 _chargeV 直线移动。 */
    _chargeT = 0;
    _chargeVx = 0;
    _chargeVy = 0;
    private _chargeDmg = 0;
    /** 冲撞命中时直接推动玩家的距离；仅文档怪物使用，不改变常规击退系统。 */
    private _chargePush = 0;
    /** 冲撞扑空/结束后的可读僵直窗口。 */
    private _chargeRecovery = 0;
    /** 铆甲兽逻辑正面；与纯视觉方向帧解耦，供120°正面减伤判定。 */
    combatFacingX = 1;
    combatFacingY = 0;
    /** 撞墙后暂时失去正面减伤；渲染层据此熄灭装甲边光。 */
    frontGuardBroken = 0;
    /** 掠金虫12秒逃生与受击短促加速。 */
    scavengerEscapeTimer = 0;
    scavengerHitBoost = 0;
    private _scavengerAge = 0;
    /** 闪弧寄生体当前两条可视连接及友军短时增益。 */
    arcLinks: EnemyBase[] = [];
    arcBoostTimer = 0;
    /** 熔爆蜱靠近/被击杀后的不可取消爆炸倒计时。 */
    blastCountdown = 0;
    blastCountdownMax = 0;

    /** 小 Boss 技能冷却与计时（squid/turtle/shrimp/jelly/drone 系列用）。 */
    _miniCd1 = 0;
    _miniCd2 = 0;
    _miniTimer = 0;
    /** 小 Boss 已释放技能计数（深海鱿鱼放完一轮后自毁消失）。 */
    _miniSkillCount = 0;
    /** 鱿鱼技能先记录锁定点，在本帧位移完成后再从动画挂点生成弹体。 */
    private _squidBombTarget?: [number, number];
    private _squidSpikeTarget?: [number, number];
    private _squidGrabTarget?: [number, number];
    /** 剑虾先锁定目标，位移结算后再从背刺挂点发射并显示甩尾峰值。 */
    private _shrimpSpikeTarget?: [number, number];
    private _shrimpTailTarget?: [number, number];
    /** 水母毒刺先锁定目标，位移结算后再从伸长毒针的亮点生成弹体。 */
    private _jellyVenomTarget?: [number, number];
    /** 攻击无人机先锁定目标，位移结算后再从声波/光束炮口生成弹体。 */
    private _droneSonicTarget?: [number, number];
    private _droneBeamTarget?: [number, number];
    /** 支援无人机结算技能后记录朝向，位移结束再显示对应动作峰值。 */
    private _droneSupportSummonTarget?: [number, number];
    private _droneSupportHealTarget?: [number, number];
    private _droneSupportShieldTarget?: [number, number];
    /** 回收夹在逻辑结算后保留瞄准点，供最终位置的尾夹动作使用。 */
    private _chainHoundTrapTarget?: [number, number];
    /** 《怪物设计与数值》机制小Boss的公开施法状态，GameManager据此绘制预警。 */
    miniSkillState = '';
    miniSkillTimer = 0;
    miniSkillMax = 0;
    miniSkillAngle = 0;
    miniSkillHit = false;
    /** 复合机制的命中次数、阶段索引与路径点；公开给渲染层读取。 */
    miniSkillHits = 0;
    miniSkillPhase = 0;
    miniPoints: { x: number; y: number }[] = [];
    /** 葬钟吞噬者“吞音反震”的公开护盾/蓄能数据，供伤害逻辑与渲染共用。 */
    bellAbsorbHp = 0;
    bellAbsorbed = 0;
    bellCounterWaves = 0;
    /** 支援型无人机"首次血量≤20%召唤攻击无人机"一次性标记。 */
    _miniSummoned = false;
    // ── 敌人技能优化方案（docs/敌人技能优化方案.md）新增字段 ──
    /** 侧移包抄偏置(-1/0/1)：与目标中远距时按偏角两翼接近，贴近后回正（见 update 移动向量合成）。 */
    flankBias = 0;
    /** 腐尸尸潮狂暴层数（周围同类死亡积累：每层攻速+25%/移速+15%，上限2）。 */
    _packFury = 0;
    private _packKills = 0;
    /** 护盾兵举盾姿态剩余/冷却：举盾期正面120°减伤70%、移速-30%。 */
    _guardT = 0;
    private _guardCd = 3;
    /** 腐尸扑咬/精英猎杀突进/暗影猎手影袭的独立冷却（与普攻冷却分离）。 */
    _lungeCd = 0;
    /** 本次近战前摇是否为扑咬/突进（结算分支据此区分冲锋与普攻拍击，勿劫持普攻）。 */
    _lungeActive = false;
    /** 暗影猎手烟雾计时（>0 时隐身无敌）/冷却。 */
    _smokeT = 0;
    private _smokeCd = 0;
    /** 影袭引导兜底计时：预警圈回调被外部清场（静止靶/换局）时，由本计时强制现身。 */
    _shadowT = 0;
    /** 毒射手射击计数：每第4发毒镖改为腐蚀箭雨落点毒圈。 */
    private _shotsFired = 0;
    /** 锯齿剑虾甲壳反射内置冷却。 */
    private _reflectCd = 0;
    /** 攻击无人机过载机动剩余侧闪段数与段落间隔。 */
    private _dashSteps = 0;
    private _dashStepT = 0;
    /** 深海鱿鱼墨烟遁一次性标记 / 一次性单位标记（仅深海恐惧水柱召唤的鱿鱼自毁）。 */
    _inkUsed = false;
    _oneShot = false;
    /** 小Boss激怒：血量首次≤50%后技能冷却×0.85（部分单位解锁额外行为，如剑虾狂潮）。 */
    miniEnraged = false;
    /** 冰元素寒意层数（叠满冻结/对 Boss 触发寒潮易伤 _frostMarkT）。 */
    _frostStacks = 0;
    /** 冰元素寒潮易伤剩余（独立字段，不吃 Boss 的 DoT 免疫清空）。 */
    _frostMarkT = 0;
    /** 暗元素腐蚀标记剩余（同上，Boss 也可被腐蚀）。 */
    _shadowMarkT = 0;
    /** 腐肉孵化护卫（ch1 废土领主）：领主存活期间驻守其身后，玩家贴近才转仇恨；领主死亡即解除。 */
    broodGuard: { x: number; y: number; alive: boolean } | null = null;
    /** 驻守槽位序号：同批腐肉按序在领主身后错开。 */
    broodSlot = 0;
    /** 驻守槽位的身后偏角（弧度）：左右成对优先，第三只补正后。 */
    private static readonly BROOD_SLOTS = [-0.75, 0.75, 0];
    /** 被外部点燃的自爆引信爆伤（尸潮共振）：>0 时取代自身攻击力作为爆伤。 */
    _blastDmg = 0;
    /** 天雷·触雷剩余（hex25 金色强化）：5秒内防御减半、受伤的25%额外以真实伤害结算。 */
    thunderMarkT = 0;

    /** 变异：混沌节拍 — WaveManager 每5秒对随机一批敌人调用此方法施加临时增益。 */
    applyChaosBuff(mult: number, duration: number): void {
        this.buffSpeedMult = mult;
        this.buffDmgMult   = mult;
        this._buffTimer    = duration;
    }

    /** 侧移包抄偏置分配序号：-1/0/1 循环，保证同屏近战错落成两翼且行为可复现（测试确定性）。 */
    private static _flankSeq = 0;

    init(type: string, wave: number, game: any): void {
        this.type    = type;
        // v5：wave 为关内波次（1~15），chapter 为全局章号 1~30（1-based 直读）；
        // 成长 = 章节血量系数 × 波内成长（W15 ≈ ×1.42）。
        this.chapter = Math.max(1, game?._chapter ?? 1);
        const statScale = tunedStatScale(this.chapter);
        const scale  = statScale * (1 + (wave - 1) * 0.03);
        this.alive = true; this.corrosionDissolved = false; this.dots = []; this.frozen = 0; this.slowMult = 1; this._slowTimer = 0; this.tideConverge = false; this._insightMark = false; this._skillStolen = false;
        this.knockbackX = 0; this.knockbackY = 0; this.flashTimer = 0;
        this.attackWindup = 0; this.attackTargetX = 0; this.attackTargetY = 0; this.actionRecoil = 0;
        this.rangedAimWindup = 0; this.rangedAimTargetX = 0; this.rangedAimTargetY = 0;
        this._rangedBurstLeft = 0; this._rangedBurstCd = 0;
        this.combatFacingX = 1; this.combatFacingY = 0; this.frontGuardBroken = 0;
        this.scavengerEscapeTimer = 0; this.scavengerHitBoost = 0; this._scavengerAge = 0;
        this.arcLinks = []; this.arcBoostTimer = 0; this.blastCountdown = 0; this.blastCountdownMax = 0;
        this._miniCd1 = 0; this._miniCd2 = 0; this._miniTimer = 0; this._miniSkillCount = 0;
        this._squidBombTarget = undefined; this._squidSpikeTarget = undefined; this._squidGrabTarget = undefined;
        this._shrimpSpikeTarget = undefined; this._shrimpTailTarget = undefined;
        this._jellyVenomTarget = undefined;
        this._droneSonicTarget = undefined; this._droneBeamTarget = undefined;
        this._droneSupportSummonTarget = undefined;
        this._droneSupportHealTarget = undefined; this._droneSupportShieldTarget = undefined;
        this._chainHoundTrapTarget = undefined;
        this.miniSkillState = ''; this.miniSkillTimer = 0; this.miniSkillMax = 0;
        this.miniSkillAngle = 0; this.miniSkillHit = false; this.miniSkillHits = 0;
        this.miniSkillPhase = 0; this.miniPoints = [];
        this.bellAbsorbHp = 0; this.bellAbsorbed = 0; this.bellCounterWaves = 0;
        // 敌人技能优化方案：新增机制字段复位（flankBias 按类型重新分配）
        this._packFury = 0; this._packKills = 0;
        this._guardT = 0; this._guardCd = 3;
        this._lungeCd = 1.5; this._lungeActive = false; this._smokeT = 0; this._smokeCd = 0; this._shadowT = 0;
        this._shotsFired = 0; this._reflectCd = 0;
        this._dashSteps = 0; this._dashStepT = 0;
        this._inkUsed = false; this._oneShot = false;
        this.miniEnraged = false;
        this._frostStacks = 0; this._frostMarkT = 0; this._shadowMarkT = 0; this.thunderMarkT = 0;
        this.broodGuard = null; this.broodSlot = 0; this._blastDmg = 0;
        // 侧移包抄：只有依赖贴身输出的近战单位参与（远程/机制怪保持直线意图，保证弹道可读）。
        // 偏置按创建序循环分配（-1/0/1），不用随机——同屏自然错落且测试可复现。
        if (['grunt', 'shield', 'exploder', 'golem', 'elite_grunt', 'miniboss',
            'rust_biter', 'rivet_beast', 'blast_tick'].indexOf(type) >= 0) {
            EnemyBase._flankSeq++;
            this.flankBias = (EnemyBase._flankSeq % 3) - 1;
        } else {
            this.flankBias = 0;
        }
        this.directionalFrames = true;
        this.actorAnimation.reset();
        this.animationView = 'front'; this.animationMirror = 1;
        this._visualLastX = this.x; this._visualLastY = this.y;
        this._visualLastRecoil = 0; this._visualLastFlash = 0;
        this._visualWasWinding = false;
        this._visualMiniSkillState = '';
        resetLocomotion(this.locomotion);
        resetDirectionalFacing(this.directionalFacing, 'front');
        this._applyTypeDef(type, scale, game, wave);
        this._applyDifficulty(game);
        this._applyMutations(game);
        // 精英增强（v4 5.3：金币倍率 ×3→×1.5，金币预算受控）
        if (this.isElite) { this.maxHp *= 3; this.hp = this.maxHp; this.damage *= 1.5; this.goldValue *= 1.5; }
    }

    /**
     * 难度乘区（easy 0.25 / normal 0.5 / hard 1 / hell 1.5）：
     * 只缩放非移速数值（血量/护盾/伤害/护甲），移速与攻击节奏保持表值。
     * 金币不在此乘区（v4 9.3：金币走独立难度系数，见 Economy.difficultyGoldMult）。
     * game._difficulty 由 GameManager 在开局注入；测试房间不注入 = 原值。
     */
    _applyDifficulty(game: any): void {
        // 难度定稿值之上再乘后台乘区：diffStatMult（难度微调）与 enemyStatMult（怪物总乘区）
        const mult = (game?._difficulty?.statMult ?? 1)
            * GameConfig.get('diffStatMult') * GameConfig.get('enemyStatMult');
        if (mult === 1) return;
        this.maxHp *= mult; this.hp = this.maxHp;
        if (this.maxShieldHp > 0) { this.maxShieldHp *= mult; this.shieldHp = this.maxShieldHp; }
        this.damage  *= mult;
        this.armor   *= mult;
    }

    /** wave：关内波次（小首领守卫波加压用，缺省 1）。 */
    private _applyTypeDef(type: string, scale: number, _game: any, wave = 1): void {
        // 维斯帕活卵孵化物：仅由Boss技能生成，不进入测试房目录，也不套波次成长。
        if (type === 'vespa_hatchling') {
            this.color = '#315928'; this.glowColor = '#78ff45';
            this.maxHp = 45; this.hp = 45; this.damage = 4; this.speed = 90;
            this.armor = 0; this.radius = 14; this.goldValue = 1;
            this.attackSpeed = 1 / 0.9; this.attackWindupMax = 0.24; this.meleeRange = 22;
            this.label = '酸幼蛛'; this.spriteKey = 'enemy_boss_vespa'; this.tintColor = '#baff8e';
            this.visualScale = 1.15; this.locomotionKind = 'skitter';
            this.directionalFrames = false; this.moveSpriteKey = this.spriteKey; this.locomotionFrameKey = '';
            return;
        }
        // 《怪物设计与数值》新增炮灰：测试房先行验证，独立贴图、数值与行为。
        const gruntDef = getTestGruntDef(type);
        if (gruntDef) {
            this.color = gruntDef.color; this.glowColor = gruntDef.glow;
            this.maxHp = gruntDef.maxHp; this.speed = gruntDef.speed;
            this.damage = gruntDef.damage; this.armor = gruntDef.armor;
            this.attackSpeed = 1 / gruntDef.attackInterval;
            this.radius = gruntDef.radius; this.goldValue = gruntDef.goldValue;
            this.label = gruntDef.label; this.attackWindupMax = gruntDef.attackWindupMax;
            this.visualScale = gruntDef.visualScale;
            this.spriteKey = gruntDef.spriteKey; this.tintColor = '#ffffff';
            // 锈齿扑兵在中心距约50px时锁定目标，短前摇后扑38px。
            this.meleeRange = type === 'rust_biter' ? 14 : type === 'rivet_beast' ? 110 : 0;
            if (type === 'needle_gunner') {
                this.rangedRange = 520;
                this.rangedKeepDist = 340; // 舒适区 290~390px
                this._rangedCd = 0;
            } else if (type === 'acid_sac') {
                this.rangedRange = 500;
                this.rangedKeepDist = 325;
                // 同批投手错开最多0.5秒，避免毒圈完全重叠成不可读色块。
                this._rangedCd = Rng.float(0, 0.5);
            } else if (type === 'ember_acolyte') {
                this.rangedRange = 520; this.rangedKeepDist = 340;
                this._rangedCd = Rng.float(0, 0.35);
            } else if (type === 'frost_acolyte') {
                this.rangedRange = 520; this.rangedKeepDist = 340;
                this.rangedAimWindupMax = 0.75;
                this._rangedCd = Rng.float(0, 0.35);
            } else if (type === 'arc_leech') {
                this.rangedRange = 500; this.rangedKeepDist = 320;
                this._rangedCd = Rng.float(0, 0.3);
            }
            if (type === 'gold_scavenger') this.scavengerEscapeTimer = 12;
            this.locomotionKind = type === 'rivet_beast' ? 'heavy'
                : type === 'frost_acolyte' || type === 'arc_leech' ? 'hover'
                : type === 'ember_acolyte' ? 'biped'
                : type === 'rust_biter' || type === 'acid_sac' ? 'quadruped' : 'skitter';
            // 首批新图为完整俯视战斗姿态；不请求不存在的旧六方向占位帧。
            this.directionalFrames = false;
            this.moveSpriteKey = this.spriteKey;
            this.locomotionFrameKey = '';
            this.hp = this.maxHp;
            return;
        }
        // 测试房间小 Boss（既有样例 + 设计文档新族）：数值来自 MINI_BOSSES 单一数据源
        const miniDef = getMiniBossDef(type);
        if (miniDef) {
            this.isMiniBoss = true;
            this.color = miniDef.color; this.glowColor = miniDef.glow;
            // v4 6.3：小首领套章节血量/伤害/护甲系数（否则 1200 血的水母在第 6 章会被秒）；
            // 金币改档位值（普通 40 / 史诗 60 / 地狱 80，v4 9.2）。
            // W14 守卫波小首领单独 +10%：小首领不吃波内成长，同章内 W5/W14 等强，
            // 守卫波压轴需要比试炼波更硬（文档 6.3 调整）。
            const ss = tunedStatScale(this.chapter);
            this.maxHp = Math.floor(miniDef.maxHp * ss * (wave === 14 ? 1.1 : 1));
            this.damage = miniDef.damage * ss * (wave === 14 ? 1.1 : 1);
            this.armor = miniDef.armor * ss;
            this.goldValue = miniDef.tier === '地狱' ? 80 : miniDef.tier === '史诗' ? 60 : 40;
            this.speed = miniDef.speed;
            this.radius = miniDef.radius;
            this.label = miniDef.label; this.attackWindupMax = miniDef.attackWindupMax;
            this.visualScale = miniDef.visualScale;
            this.spriteKey = miniDef.spriteKey; this.tintColor = miniDef.tintColor;
            // 无人机不近战；锯齿剑虾常驻 +50% 移速躲避（buffSpeedMult 被移动分支消费）
            this.meleeRange = (type === 'drone_a' || type === 'drone_s') ? 0 : 40;
            if (type === 'chain_hound') this.meleeRange = 64;
            if (type === 'prism_snail') this.meleeRange = 70;
            if (type === 'triune_priest') this.meleeRange = 54;
            if (type === 'rail_butcher') this.meleeRange = 66;
            if (type === 'bell_devourer') this.meleeRange = 62;
            if (type === 'triune_priest') { this.rangedRange = 560; this.rangedKeepDist = 310; }
            if (type === 'rail_butcher') { this.rangedRange = 560; this.rangedKeepDist = 260; }
            if (type === 'bell_devourer') { this.rangedRange = 560; this.rangedKeepDist = 245; }
            if (type === 'shrimp') this.buffSpeedMult = 1.5;
            // 水母先以现形状态入场，2s 后进入隐身循环
            this._miniTimer = type === 'jelly' ? 2 : Rng.float(1, 3);
            if (type === 'chain_hound') { this._miniCd1 = 1.2; this._miniCd2 = 4.6; }
            if (type === 'prism_snail') { this._miniCd1 = 1.5; this._miniCd2 = 6.2; }
            if (type === 'triune_priest' || type === 'rail_butcher' || type === 'bell_devourer') {
                this._miniTimer = 1.35;
            }
            this._miniSummoned = false;
            // 步态：水栖滑行/重甲/节肢/悬浮
            this.locomotionKind = ({
                squid: 'skitter', turtle: 'heavy', shrimp: 'skitter',
                jelly: 'hover', drone_a: 'hover', drone_s: 'hover',
                chain_hound: 'quadruped', prism_snail: 'heavy',
                triune_priest: 'hover', rail_butcher: 'heavy', bell_devourer: 'hover',
            } as Record<string, LocomotionKind>)[type] ?? 'biped';
            const usesSingleTopdownSprite = true;
            this.directionalFrames = !usesSingleTopdownSprite;
            this.moveSpriteKey = usesSingleTopdownSprite ? this.spriteKey : `${this.spriteKey}_move`;
            this.locomotionFrameKey = '';
            this.hp = this.maxHp;
            return;
        }
        switch (type) {
            // 2026-11-09 敌人技能优化方案：近战小怪提速（玩家移速285~340，旧值
            // 35~75 追不上只能被白嫖风筝），远程/施法单位保持表值不动。
            case 'grunt':
                this.color = '#ff4444'; this.glowColor = '#ff0000';
                this.maxHp = Math.floor(80 * scale); this.speed = 82; this.damage = 8; this.radius = 18;
                this.goldValue = 2; this.label = ''; this.attackWindupMax = 0.28;
                this.visualScale = 1.22;
                this.spriteKey = 'enemy_grunt'; this.tintColor = '#ffffff'; break;
            case 'shield':
                this.color = '#4488ff'; this.glowColor = '#0044cc';
                this.maxHp = Math.floor(60 * scale); this.speed = 56; this.damage = 10; this.radius = 20;
                this.maxShieldHp = Math.floor(80 * scale); this.shieldHp = this.maxShieldHp; this.shieldActive = true;
                this.goldValue = 4; this.label = '护盾兵'; this.attackWindupMax = 0.38;
                this.visualScale = 1.18;
                this.spriteKey = 'enemy_shield'; this.tintColor = '#ffffff'; break;
            case 'exploder':
                this.color = '#ff8800'; this.glowColor = '#ff4400';
                this.maxHp = Math.floor(50 * scale); this.speed = 96; this.damage = 40; this.radius = 20;
                this.deathExplode = true; this.goldValue = 2; this.label = ''; this.attackWindupMax = 0.52;
                this.visualScale = 1.20;
                // 素材错位：enemy_exploder key 实际内容(经ArtRemap重定向)对应"爆炸怪"语义。
                this.spriteKey = 'enemy_exploder'; this.tintColor = '#ffffff'; break;
            case 'golem':
                this.color = '#888888'; this.glowColor = '#aaaaaa';
                this.maxHp = Math.floor(300 * scale); this.speed = 44; this.damage = 20; this.radius = 26;
                this.armor = 25; this.goldValue = 6; this.label = '石像鬼'; this.attackWindupMax = 0.56;
                this.visualScale = 1.15;
                this.spriteKey = 'enemy_golem'; this.tintColor = '#ffffff'; break;
            case 'elite_grunt':
                this.isElite = true;
                this.color = '#ff44ff'; this.glowColor = '#cc00cc';
                this.maxHp = Math.floor(200 * scale); this.speed = 90; this.damage = 18; this.radius = 22;
                this.goldValue = 12; this.label = '精英'; this.attackWindupMax = 0.30;
                this.visualScale = 1.25;
                this.spriteKey = 'enemy_elite'; this.tintColor = '#ffffff';
                this.directionalFrames = false; break;
            case 'archer':
                this.color = '#88ff44'; this.glowColor = '#44cc00';
                this.maxHp = Math.floor(70 * scale); this.speed = 60; this.damage = 12; this.radius = 18;
                this.goldValue = 3; this.label = '毒射手'; this.attackWindupMax = 0.4;
                this.meleeRange = 0;
                this.rangedRange = 460; this.rangedKeepDist = 300;
                this._rangedCd = Rng.float(0.8, 1.6);
                this.rangedAimWindupMax = 0.1;
                this.visualScale = 1.20;
                this.spriteKey = 'enemy_archer'; this.tintColor = '#ffffff';
                this.directionalFrames = false; break;
            case 'miniboss':
                this.isMiniBoss = true;
                this.color = '#aa44ff'; this.glowColor = '#6600cc';
                this.maxHp = Math.floor(800 * scale); this.speed = 74; this.damage = 25; this.radius = 30;
                this.goldValue = 35; this.label = '暗影猎手'; this.attackWindupMax = 0.46;
                this.visualScale = 1.60;
                this.spriteKey = 'enemy_shadow_hunter'; this.tintColor = '#ffffff';
                this.directionalFrames = false; break;
        }
        this.hp = this.maxHp;
        // 步态映射（只影响渲染，与数值/碰撞无关）
        const GAIT: Record<string, LocomotionKind> = {
            grunt: 'biped', shield: 'heavy', exploder: 'skitter', golem: 'heavy',
            elite_grunt: 'biped', archer: 'biped', miniboss: 'quadruped',
        };
        this.locomotionKind = GAIT[type] ?? this.locomotionKind;
        this.moveSpriteKey = this.directionalFrames ? `${this.spriteKey}_move` : this.spriteKey;
        this.locomotionFrameKey = '';
    }

    private _applyMutations(game: any): void {
        const mods = game?._mutationMods || {};
        if (mods.armor)     this.armor += mods.armor;
        if (mods.speedMult) this.speed *= mods.speedMult;
        if (mods.hpMult)    { this.maxHp *= mods.hpMult; this.hp = this.maxHp; }
        if (mods.goldMult)  this.goldValue *= mods.goldMult;
        // 变异：时间裂缝 — 敌人攻速+50%，移速+30%（对齐 WaveData.ts 的 time_crack 描述）
        if (mods.timeCrack) { this.attackSpeed *= 1.5; this.speed *= 1.3; }
    }

    // ── 伤害处理 ──────────────────────────────────────────
    /** 返回实际扣血量（护盾吸收/护甲减免后），供攻击吸血按真实伤害结算。 */
    takeDamage(rawDmg: number, attacker: any, game: any): number {
        if (!this.alive || this.invulnerable) return 0;
        // 吞音反震先吸收玩家火力。打满300点会破钟、返还15金币并取消全部反震；
        // 未打满的吸收量只决定两秒后波数，不让吸收护盾偷偷吃到护甲减免。
        if (this.type === 'bell_devourer' && this.miniSkillState === 'bell_counter' && this.bellAbsorbHp > 0) {
            const absorbed = Math.min(this.bellAbsorbHp, rawDmg);
            this.bellAbsorbHp -= absorbed;
            this.bellAbsorbed += absorbed;
            rawDmg -= absorbed;
            game.particles?.shieldBlock?.(this.x, this.y, this.bellAbsorbHp <= 0);
            if (this.bellAbsorbHp <= 0) {
                this.miniSkillState = '';
                this.bellCounterWaves = 0;
                this.stunned = Math.max(this.stunned, 1.8);
                this._miniTimer = 15;
                game.economy?.spawnDrop?.(this.x, this.y, 15);
                game.floatingText?.spawn?.(this.x, this.y - 58, '破钟！反震取消 +15', '#fff0a6', 17, true);
                game.particles?.spawnSpriteFx?.(this.x, this.y, 'fx_enemy_bell_wave', 0.55, 1.9, undefined, {
                    motion: 'burst', baseAlpha: 0.9,
                });
            }
            if (rawDmg <= 0) {
                this.flashTimer = Math.max(this.flashTimer, 0.09);
                return 0;
            }
        }
        // 铆甲兽正前方120°承伤-45%；撞墙破甲窗口内完全失效，侧后方也不减伤。
        if (this.type === 'rivet_beast' && this.frontGuardBroken <= 0 && attacker) {
            const [ax, ay] = Vec.normalize(attacker.x - this.x, attacker.y - this.y);
            if (ax * this.combatFacingX + ay * this.combatFacingY >= 0.5) rawDmg *= 0.55;
        }
        // 护盾兵举盾姿态：正面120°承伤-70%（与铆甲兽同款点积判定），逼玩家绕背输出。
        if (this.type === 'shield' && this._guardT > 0 && attacker) {
            const [ax, ay] = Vec.normalize(attacker.x - this.x, attacker.y - this.y);
            if (ax * this.combatFacingX + ay * this.combatFacingY >= 0.5) rawDmg *= 0.3;
        }
        // 护盾先扣
        if (this.shieldActive && this.shieldHp > 0) {
            const abs = Math.min(this.shieldHp, rawDmg);
            this.shieldHp -= abs; rawDmg -= abs;
            if (this.shieldHp <= 0) {
                this.shieldActive = false;
                // 护盾兵能量盾被打破：短暂失去平衡（只触发一次，盾不会回复）。
                if (this.type === 'shield') {
                    this.stunned = Math.max(this.stunned, 1);
                    game.floatingText?.spawn?.(this.x, this.y - 36, '破盾失衡！', '#9fc4ff', 14, true);
                }
            }
            game.particles?.shieldBlock(this.x, this.y, !this.shieldActive);
            if (rawDmg <= 0) return 0;
        }
        // 护甲减免（对齐 hexblast-py entities/enemy.py take_damage()：
        // 用 armor/(armor+100) 的衰减公式而非线性减法，护甲越高减伤边际递减，
        // 但任何伤害都会至少留下一部分——避免高护甲+无尽模式变异叠加后伤害被完全吃掉变成无敌。
        let dmg = rawDmg;
        // 方案D 水元素Lv2「潮汐」：被减速/冰冻超过阈值的敌人受到的伤害提高
        if (attacker?.stats?.perkTideDmg && (this._slowedFor ?? 0) >= GameConfig.get('perkTideFrom')) {
            dmg *= 1 + attacker.stats.perkTideDmg;
        }
        // 冰元素Lv2「霜甲」（2026-11-09 元素扩展）：冻结/寒潮目标受到的伤害提高
        if (attacker?.stats?.perkFrostBonus && (this.frozen > 0 || this._frostMarkT > 0)) {
            dmg *= 1 + attacker.stats.perkFrostBonus;
        }
        // 天雷·触雷：防御降低50%（护甲值减半参与减伤公式，效果随标记到期恢复）
        const effArmor = this.thunderMarkT > 0 ? this.armor * 0.5 : this.armor;
        const mitigation = effArmor / (effArmor + 100);
        dmg = Math.max(1, dmg * (1 - mitigation));
        this.hp  -= dmg;
        if (this.type === 'gold_scavenger') this.scavengerHitBoost = 0.8;
        // 暗元素Lv2「汲取」（2026-11-09 元素扩展）：对腐蚀目标的实付伤害按比例转为
        // 玩家生命；每秒预算上限由暗元素卡 onUpdate 重置（stats._shadowLeechBudget）。
        if (this._shadowMarkT > 0 && attacker?.stats?.perkShadowLeech) {
            const budget = attacker.stats._shadowLeechBudget;
            const gain = Math.min(budget === undefined ? 99 : Math.max(0, budget),
                dmg * attacker.stats.perkShadowLeech);
            if (gain > 0) {
                attacker.stats._shadowLeechBudget = (budget === undefined ? gain : budget) - gain;
                attacker.heal?.(gain);
            }
        }
        // 锯齿剑虾甲壳反射：受击30%概率向攻击者弹出一发尖刺（0.8s内置CD，可被走位躲开）。
        if (this.type === 'shrimp' && this.alive && this._reflectCd <= 0 && this.frozen <= 0 &&
            this.stunned <= 0 && attacker && Rng.chance(0.3)) {
            this._reflectCd = 0.8;
            const ra = Math.atan2(attacker.y - this.y, attacker.x - this.x);
            game.enemyBullets?.push({ hitSource: this.hitSource,
                x: this.x, y: this.y, vx: Math.cos(ra) * 340, vy: Math.sin(ra) * 340,
                damage: this.damage * 0.35, radius: 7, color: '#ffaa66',
                life: 2.5, lifeTime: 2.5, owner: 'enemy', isEnemyBullet: true, enemyFx: 'shrimp_spike',
            });
            game.particles?.weaponFlash?.(this.x, this.y, Math.cos(ra), Math.sin(ra), 'charged');
        }
        if (this.type === 'blast_tick' && this.hp <= 0 && this.blastCountdown <= 0) {
            // 击杀会提前引爆而非删掉实体；0.45秒预警完整保留，击退仍可改爆点。
            this.hp = 1; this.invulnerable = true;
            this.blastCountdown = 0.45; this.blastCountdownMax = 0.45;
            game.particles?.spawnSpriteFx?.(this.x, this.y, 'fx_enemy_ember_brand', 0.45, 1.4, undefined, {
                follow: this, motion: 'aura', baseAlpha: 0.9,
            });
            game.floatingText?.spawn?.(this.x, this.y - 28, '提前引爆！', '#ff9b46', 14, true);
        }
        this.flashTimer = Math.min(0.22, 0.07 + (dmg / this.maxHp) * 0.9);

        // 打击感：屏幕震动 + 顿帧
        // 视觉/命停只需表达至100%生命的一击；超杀倍率不能继续放大半径与顿帧。
        const ratio = Math.min(1, dmg / this.maxHp);
        // 普通小额群攻只显示闪白/粒子；每个目标都震屏会让一次攻击带动整张画布抖动。
        if (this.isBoss || this.isElite || (this.maxHp >= 250 && ratio > 0.15)) {
            game.screenShake?.shake(Math.min(6, (this.isBoss ? 2 : 1) * (1.5 + ratio * 7)), Math.min(0.16, 0.05 + ratio * 0.12));
            if (ratio > 0.12 || this.isBoss) game.hitStop?.trigger(12 + ratio * 65);
        }
        // 方向粒子
        if (attacker) {
            const angle = Math.atan2(this.y - attacker.y, this.x - attacker.x);
            game.particles?.impact(this.x, this.y, angle, ratio, this.color);
        }
        game.audio?.playSfx?.('hit', this.isBoss ? 0.52 : 0.36);

        // v3 掉落道具 on-hit 效果：酸蚀/剧毒附武 DoT 与强减速（攻击者是玩家时）
        const pstats = attacker?.stats;
        if (this.alive && pstats) {
            if (pstats.dropAcid || pstats.dropPoison) {
                this.dots.push({
                    type: pstats.dropAcid ? 'acid' : 'poison',
                    dps: Math.max(3, dmg * 0.15),
                    timeLeft: 3,
                    color: pstats.dropAcid ? '#8ee06a' : '#b56bff',
                });
            }
            if (pstats.dropSlow) { this.slowMult = 0.8; this._slowTimer = 2; }
            else if (pstats.dropStrongSlow) { this.slowMult = 0.4; this._slowTimer = 2.5; }
        }

        // 天雷·触雷：受到的伤害额外 25% 以真实伤害结算（基于未减免的原始伤害，
        // 无视护甲/护盾；真伤致死走 takeTrueDamage 的幂等死亡结算）
        if (this.thunderMarkT > 0 && this.alive) {
            this.takeTrueDamage(rawDmg * 0.25, attacker, game);
        }

        if (this.hp <= 0) this._die(attacker, game);
        return dmg;
    }

    /** Continuous damage keeps fractional DPS while still using the normal death settlement. */
    takeContinuousDamage(damage: number, attacker: any, game: any): void {
        if (!this.alive || damage <= 0) return;
        this.hp -= damage;
        if (this.hp <= 0) this._die(attacker, game);
    }

    /**
     * 真实伤害（时空行者被动）：直接扣血，无视护盾/护甲/隐身/无敌。
     * 打空血走正常死亡结算；对已死亡目标不生效。
     */
    takeTrueDamage(amount: number, attacker: any, game: any): void {
        if (!this.alive || amount <= 0) return;
        this.hp -= amount;
        game?.floatingText?.spawn?.(this.x, this.y - 26, `${Math.ceil(amount)}真伤`, '#c8a2ff', 12, false);
        game?.particles?.hit?.(this.x, this.y, '#c8a2ff');
        if (this.hp <= 0) this._die(attacker, game);
    }

    /** 不走击杀链：无掉落、经验、连击、复苏、死亡爆炸或击杀词条。 */
    dissolveForEscape(game: any): boolean {
        if (!this.alive || this.isBoss || this.isMiniBoss) return false;
        this.alive = false;
        this.hp = 0;
        this.corrosionDissolved = true;
        this.dots = [];
        this.attackWindup = 0;
        this.blastCountdown = 0;
        this.arcLinks = [];
        if (this.node) this.node.active = false;
        game.particles?.toxin?.(this.x, this.y);
        return true;
    }

    protected _die(attacker: any, game: any): void {
        // 幂等保护：同帧多段伤害（多子弹/DoT+直伤）抢杀时只结算一次掉落与击杀数
        if (!this.alive) return;
        // 亡灵法师·莫提斯：骸骨军团复苏判定 + 灵魂收割（含仆从击杀——仆从伤害
        // 走 takeDamage 正常死亡结算，同样到达这里）
        game?.tryRaiseSkeleton?.(this);
        game?.onEnemySlain?.(this);
        if (this.type === 'arc_leech') {
            for (const linked of this.arcLinks) if (linked.alive) linked.stunned = Math.max(linked.stunned, 0.6);
            this.arcLinks = [];
        }
        this.hp    = 0;
        this.alive = false;
        // 金币爆率随章节阶段递增（《海克斯.docx》：越到后面掉落越多）。
        // v3「掠夺者图腾」（图1 Boss 专属被动）：小兵金币掉落 +5%。
        let goldAmount = Math.max(1, Math.round(this.goldValue * (game.goldDropMult ?? 1)));
        if (!this.isBoss && !this.isMiniBoss && game.gruntGoldMult && game.gruntGoldMult !== 1) {
            goldAmount = Math.max(1, Math.round(goldAmount * game.gruntGoldMult));
        }
        game.economy?.spawnDrop(this.x, this.y, goldAmount);
        if (this.type === 'gold_scavenger' && this._scavengerAge <= 5) {
            game.economy?.spawnDrop(this.x, this.y, 6);
            game.floatingText?.spawn?.(this.x, this.y - 34, '截获！ +6', '#ffd75a', 17, true);
            // 「截获行动」成就：出生5秒内截获掘金客计数（局末随 RunSummary 入档）
            game.scavengerGrabs = (game.scavengerGrabs || 0) + 1;
            // v3「金虫琥珀」：截获击杀掉收藏品（后台 amberBugChance 默认 10%）
            if (Rng.chance(GameConfig.get('amberBugChance'))) game.economy?.spawnDrop?.(this.x, this.y, 0, 'relic:amber_bug');
        }
        game.score    = (game.score || 0) + (this.isBoss ? 500 : this.isElite ? 50 : 10);
        game.kills    = (game.kills || 0) + 1;
        game.comboCount = (game.comboCount || 0) + 1;
        // v4 第 10 节：章节 Boss 击杀必掉 1 件装备（GameManager 负责入仓与提示）
        if (this.isBoss) game.dropBossEquipment?.(this);
        // 滑稽猴：击杀后按配置概率掉落玩偶猴（默认 20%，拾取解锁隐藏成就「这不是真的我哟」）
        if ((this as any).bossKind === 'joker' && Rng.chance(GameConfig.get('jokerDollChance'))) {
            game.economy?.spawnDrop?.(this.x, this.y, 0, 'joker_doll');
        }
        // v3 掉落改版：材料 / 局内道具 / Boss 专属（判定与入档集中在 GameManager.rollDropsFor）
        if (game?.rollDropsFor) {
            const tier = this.isBoss ? 'boss' : this.isMiniBoss ? 'miniboss' : this.isElite ? 'elite' : 'grunt';
            game.rollDropsFor(this, tier);
        }
        // v3「焚芯余烬」：击杀溅射（玩家持有 buff 时在尸体位置小范围爆炸）
        if (game?.dropKillSplash && !this.isBoss) game.dropKillSplash(this);
        // 方案D 火元素特权：Lv2「蔓延」死亡转移剩余灼烧；Lv3「燃尽」灼烧中的精英死亡点燃范围
        const fireDot = (this.dots || []).find(d => d.type === 'hex_fire');
        if (fireDot && game?.player) {
            const ps = game.player.stats;
            const spread = (alive: any) => alive !== this && alive.alive && !alive.isBoss
                && Vec.dist(alive.x, alive.y, this.x, this.y) <= GameConfig.get('perkFireSpreadRange');
            if (ps?.perkBurnout && this.isElite) {
                for (const other of (game.enemies || [])) {
                    if (!spread(other)) continue;
                    const dots = other.dots || (other.dots = []);
                    const ex = dots.find(d => d.type === 'hex_fire');
                    if (ex) { ex.dps = Math.max(ex.dps, fireDot.dps); ex.timeLeft = 1.5; }
                    else dots.push({ type: 'hex_fire', dps: fireDot.dps, timeLeft: 1.5, color: '#ff6a3d' });
                }
                game.particles?.ignite?.(this.x, this.y);
            } else if (ps?.perkFireSpread) {
                const next = (game.enemies || []).filter(spread)[0];
                if (next) {
                    const total = fireDot.dps * Math.max(0, fireDot.timeLeft)
                        * GameConfig.get('perkFireSpreadRatio');
                    const dots = next.dots || (next.dots = []);
                    const ex = dots.find(d => d.type === 'hex_fire');
                    if (ex) { ex.dps = Math.max(ex.dps, total / 1.5); ex.timeLeft = 1.5; }
                    else dots.push({ type: 'hex_fire', dps: total / 1.5, timeLeft: 1.5, color: '#ff6a3d' });
                }
            }
        }
        // 方案D 点金手Lv3「黄金之手」：精英击杀额外金币
        if (this.isElite && game?.economy?.eliteGoldBonus) {
            game.economy.spawnDrop?.(this.x, this.y, GameConfig.get('perkEliteGold'));
        }
        // 成就存档统计：大Boss/精英/小首领击杀数、单局最高连击（GameManager 局末读取）
        if (this.isBoss) game.bossKills = (game.bossKills || 0) + 1;
        if (this.isElite) game.eliteKills = (game.eliteKills || 0) + 1;
        if (this.isMiniBoss) game.miniBossKills = (game.miniBossKills || 0) + 1;
        // 「逆命者」成就：大Boss倒下的瞬间玩家仍存活且生命值<10%（护盾不计入，
        // 同归于尽不算）——本局惊险反杀计数，局末随 RunSummary 入档
        if (this.isBoss && game.player && game.player.alive !== false
            && game.player.hp / game.player.maxHp < 0.1) {
            game.clutchKills = (game.clutchKills || 0) + 1;
            game.floatingText?.spawn?.(game.player.x, game.player.y - 44, '逆命时刻！', '#ff7a45', 16, true);
        }
        // 「速杀艺术」成就：大Boss从登场到倒下不足阈值秒数（后台 fastBossKillSec
        // 可调，默认20s）——bossFightT 由 GameManager 在 Boss 生成时清零、每帧累加
        if (this.isBoss && game.bossFightT !== undefined
            && game.bossFightT <= GameConfig.get('fastBossKillSec')) {
            game.fastBossKills = (game.fastBossKills || 0) + 1;
            game.floatingText?.spawn?.(this.x, this.y - 60, '速杀！', '#ffe25a', 18, true);
        }
        if (game.comboCount > (game.maxCombo || 0)) game.maxCombo = game.comboCount;
        game.comboTimer = 3;
        game.particles?.explode(this.x, this.y, this.color, this.isBoss ? 80 : 30);
        game.audio?.playSfx?.('enemy_die', this.isBoss ? 0.82 : 0.55);
        if (this.isBoss) game.audio?.playSfx?.('explode', 0.82);
        game.augmentManager?.dispatchKill(attacker, this, this.maxHp, game);
        // 大招R已改为固定30秒冷却(见PlayerController.tick)，击杀不再提供充能。
        // 变异：死亡爆炸
        if (game._mutationMods?.deathExplode || this.deathExplode) {
            const explode = () => game.spawnExplosion?.(attacker, this.x, this.y, this.damage * 2, 60);
            if (game.achievementTracker?.active) game.achievementTracker.scope('environment', 'enemy_death', explode);
            else explode();
            // 爆炸怪·酸液腐爆：死亡爆炸后在原地留下酸池（与熔爆蜱的纯爆伤分工）。
            if (this.type === 'exploder') game.spawnEnemyAcidHazard?.(this.x, this.y, this.x, this.y);
        }
        // 腐尸·尸潮狂暴：150px内每死3只同类，幸存者获得一层狂暴（攻速+25%/移速+15%，上限2层）。
        if (this.type === 'grunt') {
            for (const e of (game.enemies || []) as EnemyBase[]) {
                if (e !== this && e.alive && e.type === 'grunt' &&
                    Vec.dist(e.x, e.y, this.x, this.y) <= 150) {
                    e._packKills++;
                    if (e._packKills % 3 === 0 && e._packFury < 2) {
                        e._packFury++;
                        game.floatingText?.spawn?.(e.x, e.y - 30, '尸潮狂暴！', '#ff8a5c', 13, false);
                    }
                }
            }
        }
        // 雷元素Lv3「引雷针」（2026-11-09 元素扩展）：感电目标死亡时，
        // 雷击+感电转移给范围内最近的非Boss敌人——雷在怪群链式巡回。
        if (attacker?.stats?.perkThunderChain) {
            const spark = (this.dots || []).find(d => d.type === 'hex_thunder');
            if (spark) {
                const range = GameConfig.get('perkThunderChainRange');
                let best: EnemyBase | undefined;
                let bestD = Infinity;
                for (const e of (game.enemies || []) as EnemyBase[]) {
                    if (e === this || !e.alive || e.isBoss) continue;
                    const d = Vec.dist(e.x, e.y, this.x, this.y);
                    if (d <= range && d < bestD) { bestD = d; best = e; }
                }
                if (best) {
                    const dots = best.dots || (best.dots = []);
                    const ex = dots.find(d => d.type === 'hex_thunder');
                    if (ex) { ex.dps = spark.dps; ex.timeLeft = 2; }
                    else dots.push({ type: 'hex_thunder', dps: spark.dps, timeLeft: 2, color: '#f5e36b' });
                    game.particles?.lightning?.(this.x, this.y, best.x, best.y, '#f5e36b');
                    game.particles?.elementImpact?.(best.x, best.y, 'thunder', 45);
                }
            }
        }
        // 变异：复活。旧局定时器不得向新局刷怪；最终位置仍由 GameManager
        // 的显式出生安全校正保证不会直接贴到玩家身上。
        if (game._mutationMods?.endlessSummon && Rng.chance(0.3)) {
            const runId = game.runId;
            const [x, y] = [this.x, this.y];
            setTimeout(() => {
                if (game.state === 'playing' && game.runId === runId) {
                    game.spawnEnemy?.(this.type, x, y);
                }
            }, 800);
        }
    }

    /** Boss与普通怪共享表现时钟，由组合根在各自AI更新后调用。 */
    updateVisualAnimation(dt: number, player: any): void {
        const moved = dt > 0 ? Math.hypot(this.x - this._visualLastX, this.y - this._visualLastY) : 0;
        this._visualLastX = this.x; this._visualLastY = this.y;
        if (!this.alive || this.frozen > 0 || this.stunned > 0) return;
        const [dx, dy] = this.getVisualFacing(player, 0, 0);
        const facing = resolveFacingView(dx, dy, this.animationView);
        const play = (action: ActorAction, restart = false) => {
            const clip = actorClip(this.animationSpriteKey, facing.view, action);
            if (!this.actorAnimation.play(action, clip, restart, true)) return false;
            this.animationView = facing.view; this.animationMirror = facing.mirror;
            return true;
        };
        const winding = this.attackWindup > 0 || this.rangedAimWindup > 0;
        const struck = this.actionRecoil > this._visualLastRecoil + 0.001;
        const hurt = this.flashTimer > this._visualLastFlash + 0.001;
        this._visualLastRecoil = this.actionRecoil; this._visualLastFlash = this.flashTimer;
        const chargeBurst = (this.type === 'rust_biter' || this.type === 'rivet_beast' ||
            this.type === 'turtle' || this.type === 'chain_hound') && this._chargeT > 0;
        const blastArmed = this.type === 'blast_tick' && this.blastCountdown > 0;
        const miniVisualState = this.type === 'prism_snail' || this.type === 'triune_priest' ||
            this.type === 'rail_butcher' || this.type === 'bell_devourer'
            ? this.miniSkillState : '';
        const boss: any = this;
        const bodyKind = boss.bossKind || (this.isBoss && boss.chapter === 5 ? 'mech'
            : this.isBoss && boss.chapter === 6 ? 'invader' : '');
        const bossVisualState = this.isBoss && !bodyKind
            ? boss.visualPhaseT > 0 ? 'boss_phase'
                : boss.visualSummonT > 0 ? 'boss_summon'
                : boss.chargeWindup > 0 ? 'boss_charge_windup'
                : boss.isCharging ? 'boss_charge'
                : boss.skillWindup > 0 ? 'boss_skill_windup'
                : boss.visualSkillT > 0 ? 'boss_skill_fire' : ''
            : '';
        const mechVisualState = bodyKind === 'mech'
            ? boss.visualMechSkyLandT > 0 ? 'mech_sky_land'
                : boss.visualMechBuffT > 0 ? 'mech_buff'
                : boss.visualSkillT > 0 ? 'mech_blade_fire'
                : boss.skillWindup > 0 ? 'mech_blade_windup'
                : boss.visualMechSlashReleaseT > 0 ? 'mech_slash_fire'
                : boss.mechSlashT > 0 ? 'mech_slash_windup' : ''
            : '';
        const abyssVisualState = boss.bossKind === 'abyss'
            ? boss.visualAbyssSkillT > 0 ? `abyss_skill_${boss.visualAbyssSkillIndex}`
                : boss.visualSkillT > 0 ? 'abyss_skill_1_fire'
                : boss.skillWindup > 0 ? 'abyss_skill_1_windup' : ''
            : '';
        const docVisualState = (boss.bossKind === 'vespa' || boss.bossKind === 'crucible_city' ||
            boss.bossKind === 'manyfold') && boss.visualDocSkillT > 0
            ? `doc_skill_${boss.visualDocSkillIndex}` : '';
        const invaderVisualState = bodyKind === 'invader'
            ? boss._invFormT > 0 ? 'invader_form'
                : boss.invLaserT > 0 ? 'invader_laser'
                : boss.visualInvaderSkillT > 0 ? `invader_skill_${boss.visualInvaderSkillIndex}` : ''
            : '';
        const jokerVisualState = bodyKind === 'joker' && boss.visualJokerSkillT > 0
            ? `joker_skill_${boss.visualJokerSkillIndex}` : '';
        const mechanismVisualState = miniVisualState || bossVisualState || mechVisualState || abyssVisualState || docVisualState || invaderVisualState || jokerVisualState;
        let miniVisualAction: ActorAction | undefined;
        if (this.type === 'prism_snail') {
            miniVisualAction = miniVisualState === 'prism_shell' ? 'skill2'
                : miniVisualState === 'prism_windup' || miniVisualState === 'prism_sweep' ? 'skill' : undefined;
        } else if (this.type === 'triune_priest') {
            miniVisualAction = miniVisualState === 'triune_fire' ? 'skill'
                : miniVisualState === 'triune_ice' ? 'skill2'
                : miniVisualState === 'triune_arc' ? 'skill3' : undefined;
        } else if (this.type === 'rail_butcher') {
            miniVisualAction = miniVisualState === 'rail_windup' || miniVisualState === 'rail_recoil' ? 'skill'
                : miniVisualState === 'rail_saw' ? 'skill2'
                : miniVisualState === 'rail_drag' ? 'skill3' : undefined;
        } else if (this.type === 'bell_devourer') {
            miniVisualAction = miniVisualState === 'bell_rings' ? 'skill'
                : miniVisualState === 'bell_record' || miniVisualState === 'bell_echo_warn' ||
                    miniVisualState === 'bell_echo_play' ? 'skill2'
                : miniVisualState === 'bell_silence' ? 'skill3'
                : miniVisualState === 'bell_counter' || miniVisualState === 'bell_counter_release'
                    ? 'skill4' : undefined;
        } else if (mechVisualState) {
            miniVisualAction = mechVisualState === 'mech_sky_land' ? 'skill4'
                : mechVisualState === 'mech_buff' ? 'skill3'
                : mechVisualState === 'mech_blade_windup' || mechVisualState === 'mech_blade_fire' ? 'skill2'
                : 'skill';
        } else if (abyssVisualState) {
            const index = Math.max(1, Math.min(5, Number(abyssVisualState.match(/\d+/)?.[0]) || 1));
            miniVisualAction = (index === 1 ? 'skill' : `skill${index}`) as ActorAction;
        } else if (docVisualState) {
            const index = Math.max(1, Math.min(5, Number(docVisualState.match(/\d+/)?.[0]) || 1));
            miniVisualAction = (index === 1 ? 'skill' : `skill${index}`) as ActorAction;
        } else if (invaderVisualState) {
            miniVisualAction = invaderVisualState === 'invader_form' ? 'skill4'
                : invaderVisualState === 'invader_laser' ? 'skill'
                : boss.visualInvaderSkillIndex === 2 ? 'skill2' : boss.visualInvaderSkillIndex === 3 ? 'skill3' : 'skill';
        } else if (jokerVisualState) {
            miniVisualAction = boss.visualJokerSkillIndex === 2 ? 'skill2'
                : boss.visualJokerSkillIndex === 3 ? 'skill3' : 'skill';
        } else if (bossVisualState) {
            miniVisualAction = bossVisualState === 'boss_phase' ? 'skill4'
                : bossVisualState === 'boss_summon' ? 'skill3'
                : bossVisualState === 'boss_charge_windup' || bossVisualState === 'boss_charge' ? 'skill2'
                : 'skill';
        }
        if (!miniVisualAction && this._visualMiniSkillState !== '' &&
            (this.actorAnimation.action === 'skill' || this.actorAnimation.action === 'skill2' ||
                this.actorAnimation.action === 'skill3' || this.actorAnimation.action === 'skill4' ||
                this.actorAnimation.action === 'skill5')) {
            this.actorAnimation.reset();
        }
        if (miniVisualAction) {
            const changed = mechanismVisualState !== this._visualMiniSkillState ||
                this.actorAnimation.action !== miniVisualAction;
            if (play(miniVisualAction, changed) && changed) {
                if (miniVisualState === 'bell_echo_warn') {
                    this.actorAnimation.seekFrame(1);
                } else if (miniVisualState === 'prism_sweep' || miniVisualState === 'rail_recoil' ||
                    miniVisualState === 'bell_echo_play' || miniVisualState === 'bell_counter_release' ||
                    bossVisualState === 'boss_skill_fire' || bossVisualState === 'boss_charge' ||
                    bossVisualState === 'boss_summon' || bossVisualState === 'boss_phase') {
                    const cast = this.actorAnimation.clip?.frames.findIndex(frame => frame.event === 'cast') ?? -1;
                    this.actorAnimation.seekFrame(cast >= 0 ? cast : 2);
                } else if (mechVisualState === 'mech_slash_fire' || mechVisualState === 'mech_blade_fire' ||
                    mechVisualState === 'mech_buff' || mechVisualState === 'mech_sky_land') {
                    const cast = this.actorAnimation.clip?.frames.findIndex(frame => frame.event === 'cast') ?? -1;
                    this.actorAnimation.seekFrame(cast >= 0 ? cast : 2);
                } else if (abyssVisualState && !abyssVisualState.endsWith('_windup')) {
                    const cast = this.actorAnimation.clip?.frames.findIndex(frame => frame.event === 'cast') ?? -1;
                    this.actorAnimation.seekFrame(cast >= 0 ? cast : 2);
                } else if (docVisualState) {
                    const cast = this.actorAnimation.clip?.frames.findIndex(frame => frame.event === 'cast') ?? -1;
                    this.actorAnimation.seekFrame(cast >= 0 ? cast : 2);
                } else if (jokerVisualState) {
                    const cast = this.actorAnimation.clip?.frames.findIndex(frame => frame.event === 'cast') ?? -1;
                    this.actorAnimation.seekFrame(cast >= 0 ? cast : 2);
                }
            }
        } else if (blastArmed) {
            // 倒计时是熔爆蜱唯一的攻击结算状态；即使由致命受击触发，也要
            // 立即从受击切到逐步过热，随后爆炸逻辑再进入倒下空壳。
            if (this.actorAnimation.action !== 'skill') this.actorAnimation.reset();
            play('skill');
        } else if (chargeBurst) {
            const chargeAction: ActorAction = this.type === 'turtle' ? 'skill2' : 'skill';
            const starting = this.actorAnimation.action !== chargeAction;
            if (play(chargeAction, starting) && starting) {
                const burst = this.actorAnimation.clip?.frames.findIndex(frame => frame.event === 'cast') ?? -1;
                this.actorAnimation.seekFrame(burst >= 0 ? burst : 2);
            }
        } else if (struck) {
            if (play('attack', true)) {
                const impact = this.actorAnimation.clip?.frames.findIndex(frame =>
                    frame.event === 'strike' || frame.event === 'fire' || frame.event === 'cast') ?? -1;
                this.actorAnimation.seekFrame(impact >= 0 ? impact : 1);
            }
        } else if (winding) {
            if (play('attack', !this._visualWasWinding)) this.actorAnimation.seekFrame(0);
            if (this.actorAnimation.action === 'attack') {
                const release = this.actorAnimation.clip?.frames.findIndex(frame => !!frame.event) ?? -1;
                const remaining = this.rangedAimWindup > 0 ? this.rangedAimWindup : this.attackWindup;
                const maximum = this.rangedAimWindup > 0 ? this.rangedAimWindupMax : this.attackWindupMax;
                const progress = Math.max(0, Math.min(1, 1 - remaining / Math.max(0.001, maximum)));
                // 身体预备帧跟随战斗前摇，不提前跨入实际释放帧。
                if (release > 0) this.actorAnimation.seekFrame(Math.min(release - 1, Math.floor(progress * release)));
            }
        } else if (hurt && !this.actorAnimation.locked) play('hit', true);
        else if (this.type === 'gold_scavenger' && this.scavengerHitBoost > 0) {
            // 受击优先完整播放；随后用逃逸爆发动作覆盖剩余加速时段。
            // 此动作没有伤害事件，不会把纯逃跑单位表现成攻击者。
            if (!this.actorAnimation.locked) play('skill');
        }
        else if (!this.actorAnimation.locked) {
            const action: ActorAction = moved < 0.015 ? 'idle'
                : ((bodyKind === 'joker' && boss.jokerSprintT > 0) ||
                    moved / Math.max(0.001, dt) > Math.max(120, this.speed * 1.2)) ? 'run' : 'walk';
            if (!actorClip(this.animationSpriteKey, facing.view, action)) this.actorAnimation.reset();
            else play(action);
            this.animationView = facing.view; this.animationMirror = facing.mirror;
        }
        // 前摇由战斗计时器决定；命中姿势在actionRecoil触发当帧直接切入。
        if (!winding || this.actorAnimation.action !== 'attack') {
            const gait = this.actorAnimation.action === 'walk' || this.actorAnimation.action === 'run';
            const rate = gait ? Math.max(0.2, Math.min(2.8, moved / Math.max(0.001, dt) / Math.max(1, this.speed))) : 1;
            const justReleased = struck || (this._visualWasWinding && !winding);
            this.actorAnimation.update(justReleased ? 0 : dt, rate);
        }
        this._visualWasWinding = winding;
        this._visualMiniSkillState = mechanismVisualState;
        this.actorAnimation.takeEvents();
    }

    beginDefeat(): boolean {
        if (this.corrosionDissolved) return false;
        const clip = actorClip(this.animationSpriteKey, this.animationView, 'defeated');
        if (!clip) return false;
        this.actorAnimation.play('defeated', clip);
        return true;
    }

    // ── 每帧更新 ──────────────────────────────────────────
    update(dt: number, player: any, game: any): void {
        if (!this.alive) return;
        this.flashTimer = Math.max(0, this.flashTimer - dt);
        this.actionRecoil = Math.max(0, this.actionRecoil - dt);
        if (this._atkCd > 0) this._atkCd -= dt;
        if (this._lungeCd > 0) this._lungeCd -= dt;
        if (this._reflectCd > 0) this._reflectCd = Math.max(0, this._reflectCd - dt);
        // 元素扩展标记递减（冰寒潮/暗腐蚀——独立字段不吃 Boss DoT 免疫）
        if (this._frostMarkT > 0) this._frostMarkT = Math.max(0, this._frostMarkT - dt);
        if (this._shadowMarkT > 0) this._shadowMarkT = Math.max(0, this._shadowMarkT - dt);
        if (this.thunderMarkT > 0) this.thunderMarkT = Math.max(0, this.thunderMarkT - dt);
        // 护盾兵举盾姿态循环：每9秒举盾3秒（举盾期正面减伤70%见 takeDamage）。
        if (this.type === 'shield') {
            if (this._guardT > 0) this._guardT = Math.max(0, this._guardT - dt);
            else if (this._guardCd > 0) this._guardCd -= dt;
            else {
                this._guardCd = 9; this._guardT = 3;
                game.particles?.shieldBlock?.(this.x, this.y, false);
                game.floatingText?.spawn?.(this.x, this.y - 32, '举盾！', '#7db2ff', 14, true);
            }
        }
        // 暗影猎手低血烟雾：血量<40%时受近身威胁触发，1秒隐身无敌（15秒冷却）。
        if (this.type === 'miniboss') {
            if (this._smokeT > 0) {
                this._smokeT -= dt;
                if (this._smokeT <= 0) { this.invisible = false; this.invulnerable = false; }
            } else {
                if (this._smokeCd > 0) this._smokeCd -= dt;
                if (this._smokeCd <= 0 && this.hp / this.maxHp < 0.4 && player?.alive &&
                    Vec.dist(this.x, this.y, player.x, player.y) < 180) {
                    this._smokeCd = 15; this._smokeT = 1;
                    this.invisible = true; this.invulnerable = true;
                    game.particles?.enemyBurst?.(this.x, this.y, 'metal', 26);
                    game.floatingText?.spawn?.(this.x, this.y - 40, '烟雾！', '#b9b9b9', 15, true);
                }
            }
            // 影袭引导兜底：预警圈回调依赖 GameManager 的 hazard 生存，被静止靶
            // 模式/机制清场删除时不执行——由本计时强制现身，防止永久隐身无敌。
            if (this._shadowT > 0) {
                this._shadowT = Math.max(0, this._shadowT - dt);
                if (this._shadowT <= 0) {
                    this.invisible = false;
                    this.invulnerable = false;
                }
            }
        }
        if (this.frontGuardBroken > 0) this.frontGuardBroken = Math.max(0, this.frontGuardBroken - dt);
        if (this.scavengerHitBoost > 0) this.scavengerHitBoost = Math.max(0, this.scavengerHitBoost - dt);
        if (this.arcBoostTimer > 0) this.arcBoostTimer = Math.max(0, this.arcBoostTimer - dt);
        if (this.type === 'gold_scavenger') {
            this._scavengerAge += dt;
            this.scavengerEscapeTimer = Math.max(0, this.scavengerEscapeTimer - dt);
        }

        if (this.blastCountdown > 0) {
            this.blastCountdown = Math.max(0, this.blastCountdown - dt);
            if (this.blastCountdown <= 0) {
                game.particles?.explode?.(this.x, this.y, '#ff6b1f', 92);
                game.audio?.playSfx?.('explode', 0.75);
                if (player.alive && Vec.dist(this.x, this.y, player.x, player.y) <= 92 + (player.radius ?? 16)) {
                    // v3「哑火引信」：本局免疫爆炸伤害（熔爆蜱自爆路径）
                    if (player.stats?.dropBlastImmune) {
                        game.floatingText?.spawn?.(this.x, this.y - 30, '引信哑火！', '#ffca7a', 15, true);
                    } else {
                        // 被尸潮共振点燃的单位按领主爆伤结算（_blastDmg），熔爆蜱自身仍用攻击力。
                        player.takeDamage(this._blastDmg > 0 ? this._blastDmg : this.damage * this.buffDmgMult, game, { ignoreIframe: game?.state === 'testRoom', impact: { source: this.hitSource, angle: Math.atan2(player.y - this.y, player.x - this.x) } });
                    }
                }
                this.invulnerable = false;
                this.hp = 0;
                this._die(player, game);
            }
            return;
        }

        // DoT
        for (let i = this.dots.length - 1; i >= 0; i--) {
            const d = this.dots[i];
            d.timeLeft -= dt;
            const leave = game.achievementTracker?.enter(d.achievementSource);
            try { this.takeContinuousDamage(d.dps * dt, player, game); }
            finally { leave?.(); }
            if (!this.alive) return;
            if (d.timeLeft <= 0) {
                // 方案D 火元素Lv3「燃尽」：灼烧到期补一笔终结伤害（DPS ×倍数）
                if (d.type === 'hex_fire' && player?.stats?.perkBurnout) {
                    this.takeContinuousDamage(d.dps * GameConfig.get('perkBurnoutBonus'), player, game);
                    game.floatingText?.spawn?.(this.x, this.y - 30, '燃尽', '#ff8a5c', 13, false);
                    if (!this.alive) return;
                }
                this.dots.splice(i, 1);
            }
        }

        // 减速/冻结计时
        if (this.frozen > 0) { this.frozen -= dt; if (this.frozen <= 0) { this.frozen = 0; this.slowMult = 1; } }
        if (this._slowTimer > 0) { this._slowTimer -= dt; if (this._slowTimer <= 0) { this._slowTimer = 0; this.slowMult = 1; } }
        // 方案D 水元素Lv2「潮汐」：累计处于减速/冰冻的时长（受伤易伤判定用）
        if (this.slowMult < 1 || this.frozen > 0) this._slowedFor = (this._slowedFor ?? 0) + dt;
        else this._slowedFor = 0;
        if (this.stunned > 0) { this.stunned -= dt; return; }

        // 混沌节拍临时增益倒计时
        if (this._buffTimer > 0) {
            this._buffTimer -= dt;
            if (this._buffTimer <= 0) { this._buffTimer = 0; this.buffSpeedMult = 1; this.buffDmgMult = 1; }
        }

        // 击退衰减
        this.knockbackX *= (1 - dt * 8);
        this.knockbackY *= (1 - dt * 8);

        // 冻结时身体帧已经停止，攻击前摇、连射和冲锋也必须暂停。
        // 上面的状态、持续伤害、冷却和增益计时仍正常结算。
        if (this.frozen > 0) return;

        // 微型冲锋（盾龟高速碰撞等）：冲锋期间不执行其他移动/攻击
        if (this._chargeT > 0) {
            this._chargeT -= dt;
            // 盾龟·裂地波（敌人技能优化方案）：冲锋收势瞬间向8向喷出环形地刺。
            if (this._chargeT <= 0 && this.type === 'turtle') {
                for (let i = 0; i < 8; i++) {
                    const a = (i / 8) * Math.PI * 2 + Rng.float(0, 0.4);
                    game.enemyBullets?.push({ hitSource: this.hitSource,
                        x: this.x, y: this.y, vx: Math.cos(a) * 175, vy: Math.sin(a) * 175,
                        damage: this.damage * 0.5, radius: 8, color: '#7dff9a',
                        life: 4, lifeTime: 4, owner: 'enemy', isEnemyBullet: true,
                    });
                }
                game.particles?.impact?.(this.x, this.y, 0, 0.8, '#7dff9a');
                game.floatingText?.spawn?.(this.x, this.y - 44, '裂地波！', '#7dff9a', 14, true);
            }
            const nextX = this.x + this._chargeVx * dt;
            const nextY = this.y + this._chargeVy * dt;
            const hitBoundary = nextX <= this.radius || nextX >= CANVAS_W - this.radius ||
                nextY <= this.radius || nextY >= PLAYFIELD_BOTTOM - this.radius;
            this.x = nextX;
            this.y = nextY;
            this.x = clamp(this.x, this.radius, CANVAS_W - this.radius);
            this.y = clamp(this.y, this.radius, PLAYFIELD_BOTTOM - this.radius);
            if ((this.type === 'rivet_beast' || this.type === 'chain_hound') && hitBoundary) {
                this._chargeT = 0; this._chargeDmg = 0; this._chargePush = 0; this._chargeRecovery = 0;
                const hound = this.type === 'chain_hound';
                this.stunned = hound ? 1.1 : 1.2;
                if (!hound) this.frontGuardBroken = 1.2;
                game.particles?.impact?.(this.x, this.y, Math.atan2(-this._chargeVy, -this._chargeVx), 1, hound ? '#ff4138' : '#a9e5ff');
                game.floatingText?.spawn?.(this.x, this.y - 38, hound ? '撞墙失衡！' : '装甲破裂！', hound ? '#ff756d' : '#a9e5ff', 15, true);
                return;
            }
            if (this._chargeDmg > 0 && player.alive && !player.untargetable &&
                Vec.dist(this.x, this.y, player.x, player.y) < this.radius + (player.radius ?? 16) + 8) {
                player.takeDamage(this._chargeDmg, game, { impact: { source: this.hitSource, angle: Math.atan2(player.y - this.y, player.x - this.x) } });
                if (this._chargePush > 0) {
                    const [pdx, pdy] = Vec.normalize(this._chargeVx, this._chargeVy);
                    const r = player.radius ?? 16;
                    const next = game.moveInArena?.(player.x, player.y,
                        pdx * this._chargePush, pdy * this._chargePush, r)
                        ?? { x: clamp(player.x + pdx * this._chargePush, r, CANVAS_W - r),
                             y: clamp(player.y + pdy * this._chargePush, r, PLAYFIELD_BOTTOM - r) };
                    player.x = next.x; player.y = next.y;
                }
                this._chargeDmg = 0;
                this._chargePush = 0;
            }
            return;
        }

        if (this._chargeRecovery > 0) {
            this._chargeRecovery = Math.max(0, this._chargeRecovery - dt);
            return;
        }

        // 测试房间小 Boss 专属技能
        if (this.isMiniBoss) {
            // 统一激怒（敌人技能优化方案）：血量首次≤50% → 技能冷却×0.85；
            // 剑虾额外进入狂潮（攻速+30%/移速+25%）。葬钟的45%反震解锁同步挂到该血线。
            if (!this.miniEnraged && this.hp / this.maxHp <= 0.5) {
                this.miniEnraged = true;
                game.floatingText?.spawn?.(this.x, this.y - 56, '激怒！', this.glowColor, 17, true);
                game.particles?.explode?.(this.x, this.y, this.glowColor, 30);
                if (this.type === 'shrimp') {
                    this.attackSpeed *= 1.3; this.speed *= 1.25;
                    game.floatingText?.spawn?.(this.x, this.y - 78, '狂潮！', '#ffcc66', 15, true);
                }
            }
            const previousSkill = this.miniSkillState;
            this._updateMiniBoss(dt, player, game);
            if (this.miniSkillState && this.miniSkillState !== previousSkill) {
                const skill: Record<string, string> = {
                    chain_charge: 'skill1', prism_windup: 'skill1', prism_shell: 'skill2',
                    triune_fire: 'skill1', triune_ice: 'skill2', triune_arc: 'skill3',
                    rail_windup: 'skill1', rail_saw: 'skill2', rail_drag: 'skill3',
                    bell_rings: 'skill1', bell_record: 'skill2', bell_silence: 'skill3',
                    bell_counter: 'skill4',
                };
                if (skill[this.miniSkillState]) game.particles?.enemySignature?.(
                    this.type, skill[this.miniSkillState], this.x, this.y,
                    Math.atan2(player.y - this.y, player.x - this.x));
            }
        }
        // 巡灯/闭壳期间停止追击与接触攻击，两个大范围机制不会互相叠加。
        if (this.type === 'prism_snail' && this.miniSkillState !== '') return;
        if (this.type === 'triune_priest' && this.miniSkillState !== '') return;
        if (this.type === 'rail_butcher' && this.miniSkillState !== '' && this.miniSkillState !== 'rail_drag') return;
        if (this.type === 'bell_devourer' && this.miniSkillState !== '' &&
            this.miniSkillState !== 'bell_record' && this.miniSkillState !== 'bell_silence') return;

        // 近战攻击先进入清晰前摇。前摇期间敌人停步，玩家能读懂危险并躲开；
        // 只有结束时仍在攻击距离内才命中，避免旧版“贴近即无动画扣血”。
        if (this.attackWindup > 0) {
            this.attackWindup = Math.max(0, this.attackWindup - dt * (this.arcBoostTimer > 0 ? 1.15 : 1));
            if (this.attackWindup <= 0 && player.alive) {
                // 盗神·薇娅被动·失主还没发现：被盗技能的怪物施法动作照常做完，
                // 但无法释放——陷入2秒失措（stunned 跳过AI，无法移动和攻击）
                if (this._skillStolen && kleptoStagger(this, game)) return;
                const atkDist = this.radius + (player.radius ?? 16) + this.meleeRange;
                const dist = Math.hypot(player.x - this.x, player.y - this.y);
                this.actionRecoil = this.isMiniBoss ? 0.24 : 0.17;
                if (this.type === 'rust_biter') {
                    // 锁定前摇时记录的方向，不在扑击瞬间重新追踪玩家。
                    const [lx, ly] = Vec.normalize(this.attackTargetX - this.x, this.attackTargetY - this.y);
                    this._chargeVx = lx * 190;
                    this._chargeVy = ly * 190;
                    this._chargeT = 0.20; // 38px
                    this._chargeDmg = this.damage * this.buffDmgMult;
                    this._chargePush = 18;
                    this._chargeRecovery = 0.35;
                    game.particles?.meleeSlash?.(this.x, this.y, Math.atan2(ly, lx), this.glowColor, 38, 0.9, this.type);
                } else if (this.type === 'chain_hound' && this.miniSkillState === 'chain_charge') {
                    // 链钉冲猎：0.70秒走廊锁向后冲360px；撞墙分支在上方统一结算眩晕。
                    const [lx, ly] = Vec.normalize(this.attackTargetX - this.x, this.attackTargetY - this.y);
                    this.combatFacingX = lx; this.combatFacingY = ly;
                    this._chargeVx = lx * 560;
                    this._chargeVy = ly * 560;
                    this._chargeT = 360 / 560;
                    this._chargeDmg = 22 * this.buffDmgMult;
                    this._chargePush = 65;
                    this._chargeRecovery = 0.30;
                    this.miniSkillState = '';
                    game.particles?.meleeSlash?.(this.x, this.y, Math.atan2(ly, lx), '#ff4138', 72, 1.25, this.type);
                } else if (this.type === 'rivet_beast') {
                    // 0.55秒长走廊锁向后冲100px，冲锋本身不再追踪玩家。
                    const [lx, ly] = Vec.normalize(this.attackTargetX - this.x, this.attackTargetY - this.y);
                    this.combatFacingX = lx; this.combatFacingY = ly;
                    this._chargeVx = lx * 250;
                    this._chargeVy = ly * 250;
                    this._chargeT = 0.40;
                    this._chargeDmg = this.damage * this.buffDmgMult;
                    this._chargePush = 55;
                    this._chargeRecovery = 0.25;
                    game.particles?.meleeSlash?.(this.x, this.y, Math.atan2(ly, lx), '#a9e5ff', 52, 1.15, this.type);
                } else if (this.type === 'shrimp') {
                    // 锯齿剑虾·钳击：面前中等扇形横扫（±~57°），可毁坏主角召唤物/随从/分身
                    const facing = Math.atan2(this.attackTargetY - this.y, this.attackTargetX - this.x);
                    const toPlayer = Math.atan2(player.y - this.y, player.x - this.x);
                    const diff = Math.abs(Math.atan2(Math.sin(toPlayer - facing), Math.cos(toPlayer - facing)));
                    game.particles?.meleeSlash?.(this.x, this.y, facing, this.glowColor, this.radius + this.meleeRange + 30, 1.3, this.type);
                    if (dist <= atkDist + 30 && diff < 1.0) {
                        player.takeDamage(this.damage * this.buffDmgMult * 0.55, game, { impact: { source: this.hitSource, angle: Math.atan2(player.y - this.y, player.x - this.x) } }); // 25/45
                        for (const t of (game.turrets || [])) {
                            if (t.alive && Vec.dist(t.x, t.y, this.x, this.y) < atkDist + 30) t.alive = false;
                        }
                    }
                } else if (this._lungeActive && (this.type === 'grunt' || this.type === 'elite_grunt')) {
                    // 腐尸扑咬(180px)/精英猎杀突进(280px)：沿锁定方向冲锋，不追踪玩家。
                    // 仅当本次前摇由扑咬触发（_lungeActive），普攻拍击仍走默认分支。
                    this._lungeActive = false;
                    const elite = this.type === 'elite_grunt';
                    const [lx, ly] = Vec.normalize(this.attackTargetX - this.x, this.attackTargetY - this.y);
                    this.combatFacingX = lx; this.combatFacingY = ly;
                    const chargeSpd = elite ? 620 : 420;
                    this._chargeVx = lx * chargeSpd; this._chargeVy = ly * chargeSpd;
                    this._chargeT = (elite ? 280 : 180) / chargeSpd;
                    this._chargeDmg = this.damage * this.buffDmgMult * (elite ? 1.2 : 1);
                    this._chargePush = elite ? 40 : 20;
                    this._chargeRecovery = elite ? 0.40 : 0.30;
                    // 前摇表值还原（扑咬触发改写过 attackWindupMax，普攻节奏不能被连带改掉）。
                    this.attackWindupMax = elite ? 0.30 : 0.28;
                    game.particles?.meleeSlash?.(this.x, this.y, Math.atan2(ly, lx), this.glowColor,
                        elite ? 64 : 46, 1.15, this.type);
                } else if (this.type === 'golem') {
                    // 石像鬼蓄力震地：锁定点圆形AoE(90px)，命中附带短减速；预警圈随前摇点亮。
                    const tx = this.attackTargetX, ty = this.attackTargetY;
                    game.particles?.explode?.(tx, ty, '#d8c9a3', 64);
                    game.screenShake?.shake?.(5, 0.18);
                    game.audio?.playSfx?.('hit', 0.6);
                    if (Vec.dist(tx, ty, player.x, player.y) <= 90 + (player.radius ?? 16)) {
                        player.takeDamage(this.damage * this.buffDmgMult, game, { impact: { source: this.hitSource, angle: Math.atan2(player.y - this.y, player.x - this.x) } });
                        player.applyBuff?.('golem_quake', 1.2, { speed: 0.7 });
                    }
                } else {
                    const angle = Math.atan2(player.y - this.y, player.x - this.x);
                    game.particles?.meleeSlash?.(this.x, this.y, angle, this.color, this.radius + this.meleeRange, 0.85, this.type);
                    if (dist <= atkDist + 10) {
                        player.takeDamage(this.damage * this.buffDmgMult, game, { impact: { source: this.hitSource, angle: Math.atan2(player.y - this.y, player.x - this.x) } });
                    }
                }
            }
            return;
        }

        // 掠金虫没有攻击逻辑：先贴近最近边缘，再沿边奔向离玩家最远的角落。
        if (this.type === 'gold_scavenger') {
            if (this.scavengerEscapeTimer <= 0) {
                this.alive = false;
                game.floatingText?.spawn?.(this.x, this.y - 30, '逃脱', '#c8a867', 14, false);
                return;
            }
            const edge = this.radius + 8;
            const farX = player.x < CANVAS_W * 0.5 ? CANVAS_W - edge : edge;
            const farY = player.y < PLAYFIELD_BOTTOM * 0.5 ? PLAYFIELD_BOTTOM - edge : edge;
            const edgeDistances = [this.x - edge, CANVAS_W - edge - this.x, this.y - edge, PLAYFIELD_BOTTOM - edge - this.y];
            const nearest = edgeDistances.indexOf(Math.min(...edgeDistances));
            let tx = farX, ty = farY;
            if (Math.min(...edgeDistances) > 3) {
                if (nearest === 0) { tx = edge; ty = this.y; }
                else if (nearest === 1) { tx = CANVAS_W - edge; ty = this.y; }
                else if (nearest === 2) { tx = this.x; ty = edge; }
                else { tx = this.x; ty = PLAYFIELD_BOTTOM - edge; }
            } else if (nearest <= 1) tx = nearest === 0 ? edge : CANVAS_W - edge;
            else ty = nearest === 2 ? edge : PLAYFIELD_BOTTOM - edge;
            const [sx, sy] = Vec.normalize(tx - this.x, ty - this.y);
            const boost = this.scavengerHitBoost > 0 ? 1.2 : 1;
            this.combatFacingX = sx; this.combatFacingY = sy;
            this.x = clamp(this.x + sx * this.speed * boost * dt, this.radius, CANVAS_W - this.radius);
            this.y = clamp(this.y + sy * this.speed * boost * dt, this.radius, PLAYFIELD_BOTTOM - this.radius);
            return;
        }

        if (this.type === 'arc_leech') {
            this.arcLinks = (game.enemies || [])
                .filter((e: EnemyBase) => e !== this && e.alive && e.type !== 'arc_leech' &&
                    Vec.dist(e.x, e.y, this.x, this.y) <= 220)
                .sort((a: EnemyBase, b: EnemyBase) => Vec.dist(a.x, a.y, this.x, this.y) - Vec.dist(b.x, b.y, this.x, this.y))
                .slice(0, 2);
            for (const linked of this.arcLinks) linked.arcBoostTimer = Math.max(linked.arcBoostTimer, 0.22);
        }

        // 向玩家移动；远程单位改为与玩家拉扯保持距离，并在射程内发射毒弹。
        // 兽潮收拢（困难模式）：本帧AI目标临时替换为屏幕中心——近战自然向中心
        // 聚拢、远程在中心外围拉扯形成包围圈；进入中心 80 码后恢复真实目标。
        let aiTarget = player;
        if (this.tideConverge) {
            if (Vec.dist(this.x, this.y, CANVAS_W / 2, PLAYFIELD_BOTTOM / 2) <= 80) {
                this.tideConverge = false;
            } else {
                aiTarget = { x: CANVAS_W / 2, y: PLAYFIELD_BOTTOM / 2, alive: true };
            }
        }
        // 腐肉孵化护卫（ch1 废土领主）：领主存活且玩家未贴近时驻守领主身后——
        // 自动索敌打不到身后，腐肉才留得下来被领主吞噬 / 被终技引爆。
        // 槽位按序在身后扇面错开（先左右成对、再补正后），第 4 只起站外圈。
        let holdGuard = false;
        if (this.broodGuard) {
            const lord = this.broodGuard;
            if (!lord.alive) this.broodGuard = null;
            else if (Vec.dist(this.x, this.y, player.x, player.y) > 190) {
                const idx = Math.max(1, this.broodSlot);
                const slot = Math.atan2(lord.y - player.y, lord.x - player.x) + EnemyBase.BROOD_SLOTS[(idx - 1) % 3];
                const dist = 115 + (Math.floor((idx - 1) / 3) % 2) * 42;
                aiTarget = { x: lord.x + Math.cos(slot) * dist, y: lord.y + Math.sin(slot) * dist, alive: true };
                holdGuard = true;
            }
        }
        // 保命分身(海克斯32)：分身存在时小怪改追分身（仇恨牵引，近战会围堵
        // 分身而够不到主角；远程单位整体跳过走位/开火逻辑，同样追堵分身）。
        const lifeClone = (game as any)?._lifeClone;
        if (lifeClone?.alive) aiTarget = lifeClone;
        // 亡灵法师·骸骨军团：仆从优先吸引仇恨（500码内小怪改追仆从挡刀）
        const skeleton = (game as any).nearestSkeleton?.(this.x, this.y);
        if (skeleton) aiTarget = skeleton;
        const routeTarget = game.arenaSteerTarget?.(this.x, this.y, aiTarget.x, aiTarget.y, this.radius) ?? aiTarget;
        const [dx, dy] = Vec.normalize(routeTarget.x - this.x, routeTarget.y - this.y);
        this.combatFacingX = dx; this.combatFacingY = dy;
        const spd = this.speed * (this.frozen > 0 ? 0 : this.slowMult) * this.buffSpeedMult *
            (this.arcBoostTimer > 0 ? 1.15 : 1)
            * (1 + 0.15 * this._packFury)                       // 尸潮狂暴移速层
            * (this.type === 'shield' && this._guardT > 0 ? 0.7 : 1)   // 举盾推进减速
            * (this.type === 'jelly' && this.invisible ? 1.4 : 1);     // 水母隐身期加速逼近
        let mvx = dx, mvy = dy;
        // 侧移包抄：距目标中远距(>220px)时按 flankBias 偏转 ~28° 接近——异侧单位
        // 自动形成两翼钳形，不再挤成一条纵队；贴近后回正保证命中手感。
        if (this.flankBias !== 0) {
            const tDist = Math.hypot(aiTarget.x - this.x, aiTarget.y - this.y);
            if (tDist > 220) {
                const rot = this.flankBias * 0.5;
                mvx = dx * Math.cos(rot) - dy * Math.sin(rot);
                mvy = dx * Math.sin(rot) + dy * Math.cos(rot);
            }
        }
        // 驻守位上原地待命：腐肉护卫到位后不再朝槽位蹭步。
        if (holdGuard && Vec.dist(this.x, this.y, aiTarget.x, aiTarget.y) <= 14) { mvx = 0; mvy = 0; }
        let archerShot = false;
        let needleShot = false;
        let frostShot = false;
        let arcShot = false;
        let acidShot: [number, number] | undefined;
        // 玩家隐身（实习刺客 intern_stealth）期间整体停火：不可选中时远程不出手
        // （连射/瞄准一并暂停），结束后按原节奏恢复。保命分身存活时目标参数已是
        // 假人（GameManager 传参替换），远程照常瞄准假人开火、由假人吃弹。
        if (this.rangedRange > 0 && !player.untargetable) {
            // 盗神·薇娅：被盗技能的远程出手空放并失措2秒；冷却就绪的普攻出手前被截取
            if (this._skillStolen && kleptoStagger(this, game)) return;
            if (this._atkCd <= 0 && player.stats?.klepto
                && kleptoCaptureAttack(this, player, game, 'ranged')) {
                this._atkCd = 0.5;
                return;
            }
            const dist = game.arenaLineClear?.(this.x, this.y, player.x, player.y) === false
                ? Infinity : Math.hypot(player.x - this.x, player.y - this.y);
            // 只有明确设定为拉扯射手的单位主动后撤。射程不等于逃跑距离：
            // 咒仆、投手和寄生体接近施法位置后驻足；带近战机制的小Boss继续推进。
            const kite = this.type === 'archer' || this.type === 'needle_gunner';
            const holdCaster = this.type === 'ember_acolyte' || this.type === 'frost_acolyte'
                || this.type === 'acid_sac' || this.type === 'arc_leech';
            if (kite && dist < this.rangedKeepDist - 60) { mvx = -dx; mvy = -dy; }
            else if ((kite || holdCaster) && dist <= this.rangedKeepDist + 40) { mvx = 0; mvy = 0; }
            else if (this.type === 'needle_gunner') {
                // 太远时斜向靠近，避免所有射手在同一条半径线上堆成一团。
                mvx = dx * 0.72 - dy * 0.42;
                mvy = dy * 0.72 + dx * 0.42;
            }
            if (this.type === 'archer' && this.rangedAimWindup > 0) {
                mvx = 0; mvy = 0;
                this.rangedAimWindup = Math.max(0, this.rangedAimWindup - dt);
                if (this.rangedAimWindup <= 0) {
                    archerShot = player.alive;
                    // 将0.1秒准备动作计入原2.2秒攻击周期。
                    this._rangedCd = 2.2 - this.rangedAimWindupMax;
                }
            } else if (this.type === 'needle_gunner' && this.rangedAimWindup > 0) {
                mvx = 0; mvy = 0;
                this.rangedAimWindup = Math.max(0, this.rangedAimWindup - dt);
                if (this.rangedAimWindup <= 0) {
                    this._rangedBurstLeft = 3;
                    this._rangedBurstCd = 0;
                }
            } else if (this.type === 'needle_gunner' && this._rangedBurstLeft > 0) {
                mvx = 0; mvy = 0;
                this._rangedBurstCd -= dt;
                if (this._rangedBurstCd <= 0) {
                    needleShot = true;
                    this._rangedBurstLeft--;
                    this._rangedBurstCd = 0.12;
                    if (this._rangedBurstLeft <= 0) this._rangedCd = 1.65;
                }
            } else if (this.type === 'frost_acolyte' && this.rangedAimWindup > 0) {
                mvx = 0; mvy = 0;
                this.rangedAimWindup = Math.max(0, this.rangedAimWindup - dt * (this.arcBoostTimer > 0 ? 1.15 : 1));
                if (this.rangedAimWindup <= 0) {
                    frostShot = true;
                    this.actionRecoil = 0.18;
                    this._rangedCd = 2.6;
                }
            } else if (this._rangedCd > 0) {
                this._rangedCd -= dt;
            } else if (this.type === 'needle_gunner' && player.alive && dist <= this.rangedRange && this.frozen <= 0) {
                // 锁定英雄真实位置，不能拿射击/面朝方向当移动速度预判。
                const px = player.x, py = player.y;
                this.rangedAimTargetX = px;
                this.rangedAimTargetY = py;
                this.rangedAimWindup = this.rangedAimWindupMax;
                mvx = 0; mvy = 0;
            } else if (this.type === 'acid_sac' && player.alive && dist <= this.rangedRange && this.frozen <= 0) {
                // 落点锁定英雄当前站位；抛物线由GameManager统一绘制。
                const tx = clamp(player.x, 52, CANVAS_W - 52);
                const ty = clamp(player.y, 52, PLAYFIELD_BOTTOM - 52);
                this.rangedAimTargetX = tx; this.rangedAimTargetY = ty;
                acidShot = [tx, ty];
                mvx = 0; mvy = 0;
                this._rangedCd = 2.2;
            } else if (this.type === 'ember_acolyte' && player.alive && dist <= this.rangedRange && this.frozen <= 0) {
                game.spawnEnemyEmberHazard?.(player.x, player.y);
                game.particles?.ignite?.(this.x, this.y);
                this.actionRecoil = 0.22;
                this._rangedCd = 2.4;
            } else if (this.type === 'frost_acolyte' && player.alive && dist <= this.rangedRange && this.frozen <= 0) {
                const a = Math.atan2(player.y - this.y, player.x - this.x);
                this.rangedAimTargetX = this.x + Math.cos(a) * 620;
                this.rangedAimTargetY = this.y + Math.sin(a) * 620;
                this.rangedAimWindup = 0.75;
                mvx = 0; mvy = 0;
            } else if (this.type === 'arc_leech' && player.alive && dist <= this.rangedRange && this.frozen <= 0) {
                this.rangedAimTargetX = player.x;
                this.rangedAimTargetY = player.y;
                arcShot = true;
                this.actionRecoil = 0.16;
                this._rangedCd = 2.0;
            } else if (this.type === 'archer' && player.alive && dist <= this.rangedRange && this.frozen <= 0) {
                this.rangedAimTargetX = player.x;
                this.rangedAimTargetY = player.y;
                this.rangedAimWindup = this.rangedAimWindupMax;
                mvx = 0; mvy = 0;
            } else if (player.alive && dist <= this.rangedRange && this.frozen <= 0) {
                const a = Math.atan2(player.y - this.y, player.x - this.x);
                game.enemyBullets?.push({ hitSource: this.hitSource,
                    x: this.x, y: this.y,
                    vx: Math.cos(a) * 300, vy: Math.sin(a) * 300,
                    damage: this.damage * this.buffDmgMult, radius: 5,
                    color: '#baff5c', life: 3, lifeTime: 3,
                    owner: 'enemy', isEnemyBullet: true, enemyFx: 'toxin_dart',
                });
                this.actionRecoil = 0.16;
                this._rangedCd = 2.2;
            }
        }
        const moveX = (mvx * spd + this.knockbackX) * dt;
        const moveY = (mvy * spd + this.knockbackY) * dt;
        if (game.moveEnemyBody && Math.abs(this.knockbackX) + Math.abs(this.knockbackY) < 0.01) {
            const next = game.moveEnemyBody(this, moveX, moveY);
            this.x = next.x; this.y = next.y;
        } else {
            // 技能击退与冲锋仍由原技能规则控制，普通走路不产生这类位移。
            this.x += moveX; this.y += moveY;
        }
        this.x = clamp(this.x, this.radius, CANVAS_W - this.radius);
        this.y = clamp(this.y, this.radius, PLAYFIELD_BOTTOM - this.radius);

        // 小Boss技能与本帧最终身体位置使用同一坐标，避免移动后弹体仍从旧逻辑根生成。
        if (this.type === 'squid') this._flushSquidProjectiles(game);
        if (this.type === 'shrimp') this._flushShrimpSkills(game);
        if (this.type === 'jelly') this._flushJellySkill(game);
        if (this.type === 'drone_a') this._flushAttackDroneSkills(game);
        if (this.type === 'drone_s') this._flushSupportDroneSkills(game);
        if (this.type === 'chain_hound') this._flushChainHoundSkill(game);

        // 位移和击退结算后再定位枪口，弹体与本帧身体使用相同世界坐标。
        if (arcShot) {
            const tx = this.rangedAimTargetX, ty = this.rangedAimTargetY;
            const facing = resolveFacingView(tx - this.x, ty - this.y, this.animationView);
            const clip = actorClip(this.animationSpriteKey, facing.view, 'attack');
            const frame = clip?.frames.find(frame => frame.event === 'cast');
            let origin: [number, number] = [this.x, this.y];
            if (frame && this.actorAnimation.play('attack', clip, true)) {
                this.animationView = facing.view; this.animationMirror = facing.mirror;
                this.actorAnimation.seekFrame(clip.frames.indexOf(frame));
                origin = animationSocket(frame, this.x, this.y,
                    this.radius * 2 * this.visualScale * (clip.displayScale ?? 1), facing.mirror) ?? origin;
                this._visualLastRecoil = this.actionRecoil;
            }
            const a = Math.atan2(ty - origin[1], tx - origin[0]);
            game.particles?.weaponFlash?.(origin[0], origin[1], Math.cos(a), Math.sin(a), 'cyan');
            game.enemyBullets?.push({ hitSource: this.hitSource,
                x: origin[0], y: origin[1], vx: Math.cos(a) * 185, vy: Math.sin(a) * 185,
                damage: this.damage * this.buffDmgMult, radius: 8, color: '#7df4ff',
                life: 4, lifeTime: 4, owner: 'enemy', isEnemyBullet: true, enemyFx: 'arc',
            });
        }

        if (frostShot) {
            const tx = this.rangedAimTargetX, ty = this.rangedAimTargetY;
            const facing = resolveFacingView(tx - this.x, ty - this.y, this.animationView);
            const clip = actorClip(this.animationSpriteKey, facing.view, 'attack');
            const frame = clip?.frames.find(frame => frame.event === 'cast');
            let origin: [number, number] = [this.x, this.y];
            if (frame && this.actorAnimation.play('attack', clip, true)) {
                this.animationView = facing.view; this.animationMirror = facing.mirror;
                this.actorAnimation.seekFrame(clip.frames.indexOf(frame));
                origin = animationSocket(frame, this.x, this.y,
                    this.radius * 2 * this.visualScale * (clip.displayScale ?? 1), facing.mirror) ?? origin;
                this._visualLastRecoil = this.actionRecoil;
            }
            const center = Math.atan2(ty - origin[1], tx - origin[0]);
            game.particles?.weaponFlash?.(origin[0], origin[1], Math.cos(center), Math.sin(center), 'ice');
            for (const off of [-0.16, 0, 0.16]) {
                const a = center + off;
                game.enemyBullets?.push({ hitSource: this.hitSource,
                    x: origin[0], y: origin[1], vx: Math.cos(a) * 320, vy: Math.sin(a) * 320,
                    damage: this.damage * this.buffDmgMult, radius: 6, color: '#9eefff',
                    life: 3, lifeTime: 3, owner: 'enemy', isEnemyBullet: true,
                    enemyFx: 'frost', slow: { mult: 0.75, dur: 1.6 },
                });
            }
        }

        if (archerShot) {
            const tx = this.rangedAimTargetX, ty = this.rangedAimTargetY;
            const facing = resolveFacingView(tx - this.x, ty - this.y, this.animationView);
            const clip = actorClip(this.animationSpriteKey, facing.view, 'attack');
            const frame = clip?.frames.find(frame => frame.event === 'fire');
            this.actionRecoil = 0.16;
            let origin: [number, number] = [this.x, this.y];
            if (frame && this.actorAnimation.play('attack', clip, true)) {
                this.animationView = facing.view; this.animationMirror = facing.mirror;
                this.actorAnimation.seekFrame(clip.frames.indexOf(frame));
                origin = animationSocket(frame, this.x, this.y,
                    this.radius * 2 * this.visualScale * (clip.displayScale ?? 1), facing.mirror) ?? origin;
                // 已在这一帧摆好开火姿势，表现更新不能按新的玩家方向再重播。
                this._visualLastRecoil = this.actionRecoil;
            }
            const a = Math.atan2(ty - origin[1], tx - origin[0]);
            game.particles?.weaponFlash?.(origin[0], origin[1], Math.cos(a), Math.sin(a), 'toxic');
            game.enemyBullets?.push({ hitSource: this.hitSource,
                x: origin[0], y: origin[1], vx: Math.cos(a) * 300, vy: Math.sin(a) * 300,
                damage: this.damage * this.buffDmgMult, radius: 5, color: '#baff5c',
                life: 3, lifeTime: 3, owner: 'enemy', isEnemyBullet: true, enemyFx: 'toxin_dart',
            });
            // 腐蚀箭雨：每第4发毒镖改为落点毒圈（复用酸囊投手的地面危险区）。
            this._shotsFired++;
            if (this._shotsFired % 4 === 0) {
                game.spawnEnemyAcidHazard?.(origin[0], origin[1], tx, ty);
                game.floatingText?.spawn?.(this.x, this.y - 34, '腐蚀箭雨！', '#9fff5c', 13, true);
            }
        }

        if (needleShot) {
            const tx = this.rangedAimTargetX, ty = this.rangedAimTargetY;
            const facing = resolveFacingView(tx - this.x, ty - this.y, this.animationView);
            const clip = actorClip(this.animationSpriteKey, facing.view, 'attack');
            const frame = clip?.frames.find(frame => frame.event === 'fire');
            this.actionRecoil = 0.13;
            let origin: [number, number] = [this.x, this.y];
            if (frame && this.actorAnimation.play('attack', clip, true)) {
                this.animationView = facing.view; this.animationMirror = facing.mirror;
                this.actorAnimation.seekFrame(clip.frames.indexOf(frame));
                origin = animationSocket(frame, this.x, this.y,
                    this.radius * 2 * this.visualScale * (clip.displayScale ?? 1), facing.mirror) ?? origin;
                this._visualLastRecoil = this.actionRecoil;
            }
            const a = Math.atan2(ty - origin[1], tx - origin[0]);
            game.particles?.weaponFlash?.(origin[0], origin[1], Math.cos(a), Math.sin(a), 'charged');
            game.enemyBullets?.push({ hitSource: this.hitSource,
                x: origin[0], y: origin[1], vx: Math.cos(a) * 300, vy: Math.sin(a) * 300,
                damage: this.damage * this.buffDmgMult, radius: 5, color: '#fff06a',
                life: 3, lifeTime: 3, owner: 'enemy', isEnemyBullet: true, enemyFx: 'needle',
            });
        }

        if (acidShot) {
            const [tx, ty] = acidShot;
            const facing = resolveFacingView(tx - this.x, ty - this.y, this.animationView);
            const clip = actorClip(this.animationSpriteKey, facing.view, 'attack');
            const frame = clip?.frames.find(frame => frame.event === 'fire');
            this.actionRecoil = 0.20;
            let origin: [number, number] = [this.x, this.y];
            if (frame && this.actorAnimation.play('attack', clip, true)) {
                this.animationView = facing.view; this.animationMirror = facing.mirror;
                this.actorAnimation.seekFrame(clip.frames.indexOf(frame));
                origin = animationSocket(frame, this.x, this.y,
                    this.radius * 2 * this.visualScale * (clip.displayScale ?? 1), facing.mirror) ?? origin;
                this._visualLastRecoil = this.actionRecoil;
            }
            game.spawnEnemyAcidHazard?.(origin[0], origin[1], tx, ty);
            game.particles?.toxin?.(origin[0], origin[1]);
        }

        if (this.type === 'blast_tick' && player.alive && !player.untargetable &&
            Vec.dist(this.x, this.y, player.x, player.y) <= 82 + (player.radius ?? 16)) {
            this.blastCountdown = 0.80;
            this.blastCountdownMax = 0.80;
            this.combatFacingX = dx; this.combatFacingY = dy;
            game.particles?.spawnSpriteFx?.(this.x, this.y, 'fx_enemy_ember_brand', 0.8, 1.25, undefined, {
                follow: this, motion: 'aura', baseAlpha: 0.8,
            });
            return;
        }

        // 扑咬/突进/影袭（敌人技能优化方案）：中距离锁定→短前摇→冲锋/瞬移，
        // 与普攻前摇共用 attackWindup 通道，结算分支把它转成 _chargeT 冲锋。
        if (this._lungeCd <= 0 && this.attackWindup <= 0 && this._chargeT <= 0 &&
            player.alive && !player.untargetable) {
            const ld = Math.hypot(player.x - this.x, player.y - this.y);
            const lungeKind = this.type === 'grunt' ? (ld <= 230 && ld >= 120 ? 1 : 0)
                : this.type === 'elite_grunt' ? (ld <= 430 && ld >= 240 ? 2 : 0)
                : this.type === 'miniboss' ? (ld <= 500 && ld >= 160 ? 3 : 0) : 0;
            if (lungeKind > 0) {
                // 冷却带随机抖动：避免同屏多只腐尸/精英在同一帧齐扑。
                this._lungeCd = (lungeKind === 1 ? 4.5 : 8) * Rng.float(0.85, 1.25);
                if (lungeKind === 3) {
                    // 暗影猎手影袭：落点预警圈出现在玩家身后，0.55s 后现身并接爪击前摇。
                    const mvx2 = player.lastMoveX ?? player.moveX ?? 1;
                    const mvy2 = player.lastMoveY ?? player.moveY ?? 0;
                    const mlen = Math.hypot(mvx2, mvy2);
                    const [bx, by] = mlen > 0.001 ? [mvx2 / mlen, mvy2 / mlen] : [1, 0];
                    const lx = clamp(player.x - bx * 80, this.radius, CANVAS_W - this.radius);
                    const ly = clamp(player.y - by * 80, this.radius, PLAYFIELD_BOTTOM - this.radius);
                    this.invisible = true; this.invulnerable = true;
                    this._shadowT = 0.9; // 兜底：回调被外部清场时由 update 计时强制现身
                    game.floatingText?.spawn?.(this.x, this.y - 40, '消失…', '#b48bff', 14, true);
                    game.spawnWarnCircle?.(lx, ly, 46, 0.55, '#b48bff', () => {
                        if (!this.alive) return;
                        this.invisible = false; this.invulnerable = false;
                        this._shadowT = 0;
                        this.x = clamp(lx, this.radius, CANVAS_W - this.radius);
                        this.y = clamp(ly, this.radius, PLAYFIELD_BOTTOM - this.radius);
                        game.particles?.explode?.(this.x, this.y, '#b48bff', 36);
                        game.floatingText?.spawn?.(this.x, this.y - 40, '影袭！', '#d7a5ff', 16, true);
                        this.attackWindup = 0.36;
                        this.attackTargetX = player.x; this.attackTargetY = player.y;
                    });
                } else {
                    // 腐尸扑咬(0.30s)/精英猎杀突进(0.45s)：锁定当前位置方向。
                    this._lungeActive = true;
                    this.attackWindupMax = lungeKind === 1 ? 0.30 : 0.45;
                    this.attackWindup = this.attackWindupMax + dt; // 抵消本帧统一递减
                    this.attackTargetX = player.x; this.attackTargetY = player.y;
                    game.particles?.enemySignature?.(this.type, 'skill1', this.x, this.y,
                        Math.atan2(player.y - this.y, player.x - this.x));
                }
            }
        }

        // 近战攻击：进入攻击范围且冷却完毕才对玩家造成伤害
        // （对齐 hexblast-py 的 entities/enemy.py _move() 近战判定；
        //  远程/纯AOE单位可将 meleeRange 设为0来禁用此逻辑）
        if (this.meleeRange > 0 && this._atkCd <= 0 && player.alive && !player.untargetable) {
            const atkDist = this.radius + (player.radius ?? 16) + this.meleeRange;
            const dist = Math.hypot(player.x - this.x, player.y - this.y);
            if (dist <= atkDist) {
                // 盗神·薇娅：E截取/R掠夺——近战出手前被收走（失措在结算帧判定）
                if (player.stats?.klepto && kleptoCaptureAttack(this, player, game, 'melee')) {
                    this._atkCd = 0.5;
                } else {
                    this._lungeActive = false;
                    this._atkCd = 1 / Math.max(0.01, this.attackSpeed) / (1 + 0.25 * this._packFury);
                    this.attackWindup = this.attackWindupMax;
                    this.attackTargetX = player.x;
                    this.attackTargetY = player.y;
                    // 石像鬼蓄力震地：落点圈预警与近战前摇同长，结算改为圆形AoE。
                    if (this.type === 'golem') {
                        game.spawnWarnCircle?.(this.attackTargetX, this.attackTargetY, 90,
                            this.attackWindupMax, '#e8d9a0');
                    }
                }
            }
        }
    }

    // ── 测试房间小 Boss 专属技能（文档 boss.docx） ──────────

    /** 立即落到技能结算帧，并返回该方向图上绑定的真实释放挂点。 */
    private _miniSkillOrigin(action: ActorAction, targetX: number, targetY: number, game?: any): [number, number] {
        const facing = resolveFacingView(targetX - this.x, targetY - this.y, this.animationView);
        const skill = action === 'skill' ? 'skill1' : action;
        game?.particles?.enemySignature?.(this.type, skill, this.x, this.y,
            Math.atan2(targetY - this.y, targetX - this.x));
        const clip = actorClip(this.animationSpriteKey, facing.view, action);
        const frame = clip?.frames.find(candidate => candidate.event === 'cast');
        if (!clip || !frame || !this.actorAnimation.play(action, clip, true)) return [this.x, this.y];
        this.animationView = facing.view; this.animationMirror = facing.mirror;
        this.actorAnimation.seekFrame(clip.frames.indexOf(frame));
        return animationSocket(frame, this.x, this.y,
            this.radius * 2 * this.visualScale * (clip.displayScale ?? 1), facing.mirror) ?? [this.x, this.y];
    }

    private _flushSquidProjectiles(game: any): void {
        const bomb = this._squidBombTarget;
        this._squidBombTarget = undefined;
        if (bomb) {
            const origin = this._miniSkillOrigin('skill', bomb[0], bomb[1], game);
            const a = Math.atan2(bomb[1] - origin[1], bomb[0] - origin[0]);
            game.particles?.weaponFlash?.(origin[0], origin[1], Math.cos(a), Math.sin(a), 'ice');
            game.enemyBullets?.push({ hitSource: this.hitSource,
                x: origin[0], y: origin[1], vx: Math.cos(a) * 240, vy: Math.sin(a) * 240,
                damage: this.damage * 0.5, radius: 12, color: '#33ccff',
                life: 4, lifeTime: 4, owner: 'enemy', isEnemyBullet: true, enemyFx: 'water_bomb',
                bounceLeft: 1, bounceExplode: true,
            });
        }
        const spikes = this._squidSpikeTarget;
        this._squidSpikeTarget = undefined;
        if (spikes) {
            const origin = this._miniSkillOrigin('skill2', spikes[0], spikes[1], game);
            const base = Math.atan2(spikes[1] - origin[1], spikes[0] - origin[0]);
            game.particles?.weaponFlash?.(origin[0], origin[1], Math.cos(base), Math.sin(base), 'ice');
            for (let i = -1; i <= 1; i++) {
                const a = base + i * 0.28;
                game.enemyBullets?.push({ hitSource: this.hitSource,
                    x: origin[0], y: origin[1], vx: Math.cos(a) * 300, vy: Math.sin(a) * 300,
                    damage: this.damage * 0.25, radius: 7, color: '#66ddff',
                    life: 3, lifeTime: 3, owner: 'enemy', isEnemyBullet: true, enemyFx: 'water_spike',
                });
            }
        }
        const grab = this._squidGrabTarget;
        this._squidGrabTarget = undefined;
        if (grab) this._miniSkillOrigin('skill3', grab[0], grab[1], game);
    }

    private _flushShrimpSkills(game: any): void {
        const spike = this._shrimpSpikeTarget;
        this._shrimpSpikeTarget = undefined;
        if (spike) {
            const origin = this._miniSkillOrigin('skill', spike[0], spike[1], game);
            const a = Math.atan2(spike[1] - origin[1], spike[0] - origin[0]);
            game.particles?.weaponFlash?.(origin[0], origin[1], Math.cos(a), Math.sin(a), 'charged');
            game.enemyBullets?.push({ hitSource: this.hitSource,
                x: origin[0], y: origin[1], vx: Math.cos(a) * 320, vy: Math.sin(a) * 320,
                damage: this.damage * 0.45, radius: 9, color: '#ffaa66',
                life: 3.5, lifeTime: 3.5, owner: 'enemy', isEnemyBullet: true,
                pierceShield: true, enemyFx: 'shrimp_spike',
            });
        }
        const tail = this._shrimpTailTarget;
        this._shrimpTailTarget = undefined;
        if (tail) this._miniSkillOrigin('skill2', tail[0], tail[1], game);
    }

    private _flushJellySkill(game: any): void {
        const venom = this._jellyVenomTarget;
        this._jellyVenomTarget = undefined;
        if (!venom) return;
        const origin = this._miniSkillOrigin('skill2', venom[0], venom[1], game);
        const a = Math.atan2(venom[1] - origin[1], venom[0] - origin[0]);
        game.particles?.weaponFlash?.(origin[0], origin[1], Math.cos(a), Math.sin(a), 'toxic');
        game.enemyBullets?.push({ hitSource: this.hitSource,
            x: origin[0], y: origin[1], vx: Math.cos(a) * 260, vy: Math.sin(a) * 260,
            damage: this.damage * 0.1, radius: 8, color: '#cc66ff',
            life: 3, lifeTime: 3, owner: 'enemy', isEnemyBullet: true,
            dot: { dps: 3, dur: 5, color: '#cc66ff' }, enemyFx: 'venom_sting',
        });
    }

    private _flushAttackDroneSkills(game: any): void {
        const sonic = this._droneSonicTarget;
        this._droneSonicTarget = undefined;
        if (sonic) {
            const origin = this._miniSkillOrigin('skill', sonic[0], sonic[1], game);
            const a = Math.atan2(sonic[1] - origin[1], sonic[0] - origin[0]);
            game.particles?.weaponFlash?.(origin[0], origin[1], Math.cos(a), Math.sin(a), 'charged');
            game.enemyBullets?.push({ hitSource: this.hitSource,
                x: origin[0], y: origin[1], vx: Math.cos(a) * 300, vy: Math.sin(a) * 300,
                damage: this.damage * 0.4, radius: 9, color: '#ff8888',
                life: 3, lifeTime: 3, owner: 'enemy', isEnemyBullet: true,
                pierceShield: true, enemyFx: 'sonic',
            });
        }
        const beam = this._droneBeamTarget;
        this._droneBeamTarget = undefined;
        if (beam) {
            const origin = this._miniSkillOrigin('skill2', beam[0], beam[1], game);
            const a = Math.atan2(beam[1] - origin[1], beam[0] - origin[0]);
            game.particles?.weaponFlash?.(origin[0], origin[1], Math.cos(a), Math.sin(a), 'charged');
            game.enemyBullets?.push({ hitSource: this.hitSource,
                x: origin[0], y: origin[1], vx: Math.cos(a) * 220, vy: Math.sin(a) * 220,
                damage: 1, radius: 7, color: '#ff5555',
                life: 4, lifeTime: 4, owner: 'enemy', isEnemyBullet: true,
                homing: true, enemyFx: 'beam', dot: { dps: 4, dur: 3, color: '#ff5555' },
            });
        }
    }

    private _flushSupportDroneSkills(game: any): void {
        const summon = this._droneSupportSummonTarget;
        this._droneSupportSummonTarget = undefined;
        if (summon) this._miniSkillOrigin('skill3', summon[0], summon[1], game);
        const heal = this._droneSupportHealTarget;
        this._droneSupportHealTarget = undefined;
        if (heal) this._miniSkillOrigin('skill', heal[0], heal[1], game);
        const shield = this._droneSupportShieldTarget;
        this._droneSupportShieldTarget = undefined;
        if (shield) this._miniSkillOrigin('skill2', shield[0], shield[1], game);
    }

    private _flushChainHoundSkill(game: any): void {
        const trap = this._chainHoundTrapTarget;
        this._chainHoundTrapTarget = undefined;
        if (trap) this._miniSkillOrigin('skill2', trap[0], trap[1], game);
    }

    /** 小Boss激怒后的技能冷却缩放：50%血以下按85%计（见 init 后的激怒触发）。 */
    protected _mcd(base: number): number { return this.miniEnraged ? base * 0.85 : base; }

    private _updateMiniBoss(dt: number, player: any, game: any): void {
        switch (this.type) {
            case 'squid':    this._miniBossSquid(dt, player, game); break;
            case 'turtle':   this._miniBossTurtle(dt, player, game); break;
            case 'shrimp':   this._miniBossShrimp(dt, player, game); break;
            case 'jelly':    this._miniBossJelly(dt, player, game); break;
            case 'drone_a':  this._miniBossDroneA(dt, player, game); break;
            case 'drone_s':  this._miniBossDroneS(dt, player, game); break;
            case 'chain_hound': this._miniBossChainHound(dt, player, game); break;
            case 'prism_snail': this._miniBossPrismSnail(dt, player, game); break;
            case 'triune_priest': this._miniBossTriunePriest(dt, player, game); break;
            case 'rail_butcher': this._miniBossRailButcher(dt, player, game); break;
            case 'bell_devourer': this._miniBossBellDevourer(dt, player, game); break;
        }
    }

    /** 铆链猎犬（普通）：锁向长冲锋与两枚可规避捕兽夹交替，技能之间保留输出空档。 */
    private _miniBossChainHound(dt: number, player: any, game: any): void {
        this._miniCd1 -= dt; this._miniCd2 -= dt;
        if (!player.alive || this.attackWindup > 0 || this._chargeT > 0) return;
        if (this._miniCd1 <= 0 && this._miniCd2 > 1.5) {
            this._miniCd1 = this._mcd(6);
            this.attackTargetX = player.x; this.attackTargetY = player.y;
            // 本帧后续会统一递减一次dt，先补回dt，保证屏幕上实际保留完整0.70秒。
            this.attackWindupMax = 0.70; this.attackWindup = 0.70 + dt;
            this.miniSkillState = 'chain_charge';
            this.miniSkillTimer = 0.70; this.miniSkillMax = 0.70;
            game.floatingText?.spawn?.(this.x, this.y - 46, '链钉冲猎', '#ff756d', 15, true);
        } else if (this._miniCd2 <= 0 && this._miniCd1 > 1.5) {
            this._miniCd2 = this._mcd(8);
            this._chainHoundTrapTarget = [player.x, player.y];
            const a = Math.atan2(player.y - this.y, player.x - this.x);
            const px = -Math.sin(a), py = Math.cos(a);
            game.spawnHoundTraps?.(
                clamp(player.x + px * 58, 34, CANVAS_W - 34),
                clamp(player.y + py * 58, 34, PLAYFIELD_BOTTOM - 34),
                clamp(player.x - px * 58, 34, CANVAS_W - 34),
                clamp(player.y - py * 58, 34, PLAYFIELD_BOTTOM - 34),
            );
            game.particles?.impact?.(this.x, this.y, a, 0.65, '#ff4138');
            game.floatingText?.spawn?.(this.x, this.y - 46, '回收夹', '#ffad72', 15, true);
        }
    }

    /** 棱壳巡灯兽（普通）：150°巡灯光带与可打破的闭壳蓄光严格互斥。 */
    private _miniBossPrismSnail(dt: number, player: any, game: any): void {
        this._miniCd1 -= dt; this._miniCd2 -= dt;
        if (!player.alive) return;

        if (this.miniSkillState === 'prism_windup') {
            this.miniSkillTimer -= dt;
            if (this.miniSkillTimer <= 0) {
                this.miniSkillState = 'prism_sweep';
                this.miniSkillTimer = 1.8; this.miniSkillMax = 1.8; this.miniSkillHit = false;
            }
            return;
        }
        if (this.miniSkillState === 'prism_sweep') {
            this.miniSkillTimer -= dt;
            const progress = 1 - Math.max(0, this.miniSkillTimer) / 1.8;
            const angle = this.miniSkillAngle + (-75 + 150 * progress) * Math.PI / 180;
            if (!this.miniSkillHit) {
                const dx = player.x - this.x, dy = player.y - this.y;
                const along = dx * Math.cos(angle) + dy * Math.sin(angle);
                const across = Math.abs(-dx * Math.sin(angle) + dy * Math.cos(angle));
                if (along >= 0 && along <= 900 && across <= 14 + (player.radius ?? 16)) {
                    this.miniSkillHit = true;
                    player.takeDamage(16, game, { ignoreIframe: game?.state === 'testRoom', impact: { source: this.hitSource, angle: Math.atan2(player.y - this.y, player.x - this.x) } });
                }
            }
            if (this.miniSkillTimer <= 0) this.miniSkillState = '';
            return;
        }
        if (this.miniSkillState === 'prism_shell') {
            this.miniSkillTimer -= dt;
            if (this.shieldHp <= 0) {
                this.miniSkillState = ''; this.shieldActive = false; this.stunned = 1.3;
                game.economy?.spawnDrop?.(this.x, this.y, 8);
                game.particles?.shieldBlock?.(this.x, this.y, true);
                game.floatingText?.spawn?.(this.x, this.y - 48, '破壳眩晕！ +8', '#c8f7ff', 16, true);
            } else if (this.miniSkillTimer <= 0) {
                this.miniSkillState = ''; this.shieldActive = false; this.shieldHp = 0;
                for (let i = 0; i < 6; i++) {
                    const a = i / 6 * Math.PI * 2;
                    game.enemyBullets?.push({ hitSource: this.hitSource,
                        x: this.x, y: this.y, vx: Math.cos(a) * 175, vy: Math.sin(a) * 175,
                        damage: 8, radius: 8, color: '#a8efff', life: 5, lifeTime: 5,
                        owner: 'enemy', isEnemyBullet: true, enemyFx: 'frost',
                    });
                }
                game.particles?.enemySignature?.(this.type, 'skill2', this.x, this.y);
            }
            return;
        }

        if (this._miniCd1 <= 0 && this._miniCd2 > 1.5) {
            this._miniCd1 = this._mcd(6.5);
            this.miniSkillState = 'prism_windup';
            this.miniSkillTimer = 0.75; this.miniSkillMax = 0.75;
            this.miniSkillAngle = Math.atan2(player.y - this.y, player.x - this.x);
            game.floatingText?.spawn?.(this.x, this.y - 48, '巡灯切线', '#a8efff', 15, true);
        } else if (this._miniCd2 <= 0 && this._miniCd1 > 1.5) {
            this._miniCd2 = this._mcd(10);
            this.miniSkillState = 'prism_shell';
            this.miniSkillTimer = 2.5; this.miniSkillMax = 2.5;
            this.maxShieldHp = 220; this.shieldHp = 220; this.shieldActive = true;
            game.particles?.shieldBlock?.(this.x, this.y, false);
            game.floatingText?.spawn?.(this.x, this.y - 48, '闭壳蓄光', '#fff3c4', 15, true);
        }
    }

    /** 三相祭司（史诗）：火→冰→雷固定轮转，施法器官与地面机制保持同色。 */
    private _miniBossTriunePriest(dt: number, player: any, game: any): void {
        this._miniTimer -= dt;
        if (!player.alive) return;
        if (this.miniSkillState !== '') {
            this.miniSkillTimer = Math.max(0, this.miniSkillTimer - dt);
            if (this.miniSkillTimer <= 0) this.miniSkillState = '';
            return;
        }
        if (this._miniTimer > 0 || this.attackWindup > 0) return;

        const phase = this._miniSkillCount % 3;
        this.miniSkillPhase = phase;
        if (phase === 0) {
            // 当前点、移动方向前方与更远前方构成连续三次预测烙印。
            const vx = player.lastMoveX ?? player.moveX ?? 0;
            const vy = player.lastMoveY ?? player.moveY ?? 0;
            const [mx, my] = Vec.normalize(vx, vy);
            this.miniPoints = [0, 42, 84].map(d => ({
                x: clamp(player.x + mx * d, 52, CANVAS_W - 52),
                y: clamp(player.y + my * d, 52, PLAYFIELD_BOTTOM - 52),
            }));
            game.spawnTriuneFireMarks?.(this.miniPoints);
            this.miniSkillState = 'triune_fire'; this.miniSkillTimer = 1.65; this.miniSkillMax = 1.65;
            this._miniTimer = this._mcd(7);
            game.floatingText?.spawn?.(this.x, this.y - 50, '焚相 · 移动烙印', '#ff9a42', 15, true);
        } else if (phase === 1) {
            this.miniSkillState = 'triune_ice'; this.miniSkillTimer = 0.9; this.miniSkillMax = 0.9;
            this._miniTimer = this._mcd(9);
            game.spawnTriuneIceWall?.(this.x < CANVAS_W / 2 ? 'left' : 'right');
            game.floatingText?.spawn?.(this.x, this.y - 50, '冻相 · 晶墙分流', '#8eeaff', 15, true);
        } else {
            this.miniSkillState = 'triune_arc'; this.miniSkillTimer = 1.2; this.miniSkillMax = 1.2;
            this._miniTimer = this._mcd(11);
            game.spawnTriuneConductors?.(player.x, player.y);
            game.floatingText?.spawn?.(this.x, this.y - 50, '雷相 · 三角传导', '#d8f7ff', 15, true);
        }
        this._miniSkillCount++;
    }

    /** 磁轨屠夫（史诗）：磁轨→回转锯→拖拽固定轮转，绝不让炮击与拖拽重叠。 */
    private _miniBossRailButcher(dt: number, player: any, game: any): void {
        this._miniTimer -= dt;
        if (!player.alive) return;
        if (this.miniSkillState === 'rail_recoil') {
            this.miniSkillTimer -= dt;
            if (this.miniSkillTimer <= 0) this.miniSkillState = '';
            return;
        }
        if (this.miniSkillState === 'rail_windup') {
            this.miniSkillTimer -= dt;
            if (this.miniSkillTimer <= 0) {
                const a = this.miniSkillAngle;
                game.enemyBullets?.push({ hitSource: this.hitSource,
                    x: this.x + Math.cos(a) * 38, y: this.y + Math.sin(a) * 38,
                    vx: Math.cos(a) * 980, vy: Math.sin(a) * 980,
                    damage: 30, radius: 10, color: '#ff4fb9', life: 1.6, enemyFx: 'rail',
                });
                this.x = clamp(this.x - Math.cos(a) * 100, this.radius, CANVAS_W - this.radius);
                this.y = clamp(this.y - Math.sin(a) * 100, this.radius, PLAYFIELD_BOTTOM - this.radius);
                // 保留极短后坐僵直，既防同帧追击抵消100px位移，也让开火重量感可见。
                this.miniSkillState = 'rail_recoil'; this.miniSkillTimer = 0.15; this.miniSkillMax = 0.15;
                game.particles?.impact?.(this.x, this.y, a + Math.PI, 1.1, '#ff4fb9');
                if (game.isInsideRailSawOrbit?.(this.x, this.y)) {
                    this.stunned = 1;
                    game.floatingText?.spawn?.(this.x, this.y - 52, '锯轨过载！', '#ffbd65', 16, true);
                }
            }
            return;
        }
        if (this.miniSkillState === 'rail_saw') {
            this.miniSkillTimer -= dt;
            if (this.miniSkillTimer <= 0) this.miniSkillState = '';
            return;
        }
        if (this.miniSkillState === 'rail_drag') {
            this.miniSkillTimer -= dt;
            this.buffSpeedMult = 0.45;
            if (this.miniSkillTimer <= 1.8) {
                const [dx, dy] = Vec.normalize(this.x - player.x, this.y - player.y);
                const r = player.radius ?? 16;
                const next = game.moveInArena?.(player.x, player.y, dx * 95 * dt, dy * 95 * dt, r)
                    ?? { x: clamp(player.x + dx * 95 * dt, r, CANVAS_W - r),
                         y: clamp(player.y + dy * 95 * dt, r, PLAYFIELD_BOTTOM - r) };
                player.x = next.x; player.y = next.y;
            }
            if (this.miniSkillTimer <= 0) { this.miniSkillState = ''; this.buffSpeedMult = 1; }
            return;
        }
        if (this._miniTimer > 0 || this.attackWindup > 0) return;

        const phase = this._miniSkillCount % 3;
        this.miniSkillPhase = phase;
        if (phase === 0) {
            this.miniSkillState = 'rail_windup'; this.miniSkillTimer = 0.9; this.miniSkillMax = 0.9;
            this.miniSkillAngle = Math.atan2(player.y - this.y, player.x - this.x);
            this._miniTimer = this._mcd(6);
            game.floatingText?.spawn?.(this.x, this.y - 54, '零距磁轨', '#ff61c4', 15, true);
        } else if (phase === 1) {
            this.miniSkillState = 'rail_saw'; this.miniSkillTimer = 3.15; this.miniSkillMax = 3.15;
            this._miniTimer = this._mcd(8);
            game.spawnRailSaws?.(this.x, this.y);
            game.floatingText?.spawn?.(this.x, this.y - 54, '回转废锯', '#ff9b32', 15, true);
        } else {
            this.miniSkillState = 'rail_drag'; this.miniSkillTimer = 2.8; this.miniSkillMax = 2.8;
            this.miniSkillPhase = 0; // 前1秒只显示箭头，之后拉拽1.8秒。
            this._miniTimer = this._mcd(12);
            game.floatingText?.spawn?.(this.x, this.y - 54, '磁极拖拽', '#71bfff', 15, true);
        }
        this._miniSkillCount++;
    }

    /** 葬钟吞噬者（地狱）：声圈、旧轨迹回放、静默钟罩与可反制的吞音反震。 */
    private _miniBossBellDevourer(dt: number, player: any, game: any): void {
        this._miniTimer -= dt;
        if (!player.alive) return;
        if (this.miniSkillState === 'bell_rings') {
            this.miniSkillTimer -= dt;
            const elapsed = this.miniSkillMax - Math.max(0, this.miniSkillTimer);
            const phase = Math.min(5, Math.floor(elapsed / 0.32));
            if (phase !== this.miniSkillPhase) { this.miniSkillPhase = phase; this.miniSkillHit = false; }
            const ringAge = elapsed - phase * 0.32;
            const ringR = ringAge * 360;
            const dist = Vec.dist(this.x, this.y, player.x, player.y);
            const angle = Math.atan2(player.y - this.y, player.x - this.x);
            const gap = (phase % 2) * Math.PI / 3 + phase * Math.PI / 3;
            const gapDiff = Math.abs(Math.atan2(Math.sin(angle - gap), Math.cos(angle - gap)));
            if (!this.miniSkillHit && this.miniSkillHits < 2 && gapDiff > 0.34 && Math.abs(dist - ringR) <= 14 + (player.radius ?? 16)) {
                this.miniSkillHit = true; this.miniSkillHits++;
                player.takeDamage(16, game, { ignoreIframe: game?.state === 'testRoom', impact: { source: this.hitSource, angle: Math.atan2(player.y - this.y, player.x - this.x) } });
            }
            if (this.miniSkillTimer <= 0) this.miniSkillState = '';
            return;
        }
        if (this.miniSkillState === 'bell_record') {
            this.miniSkillTimer -= dt;
            const last = this.miniPoints[this.miniPoints.length - 1];
            if (!last || Vec.dist(last.x, last.y, player.x, player.y) >= 12) this.miniPoints.push({ x: player.x, y: player.y });
            if (this.miniSkillTimer <= 0) {
                this.miniSkillState = 'bell_echo_warn'; this.miniSkillTimer = 0.8; this.miniSkillMax = 0.8;
            }
            return;
        }
        if (this.miniSkillState === 'bell_echo_warn') {
            this.miniSkillTimer -= dt;
            if (this.miniSkillTimer <= 0) {
                this.miniSkillState = 'bell_echo_play'; this.miniSkillTimer = 1.2; this.miniSkillMax = 1.2; this.miniSkillHit = false;
            }
            return;
        }
        if (this.miniSkillState === 'bell_echo_play') {
            this.miniSkillTimer -= dt;
            const progress = 1 - Math.max(0, this.miniSkillTimer) / 1.2;
            const idx = Math.max(0, Math.min(this.miniPoints.length - 1, Math.floor((1 - progress) * this.miniPoints.length)));
            const pt = this.miniPoints[idx];
            if (pt && !this.miniSkillHit && Vec.dist(pt.x, pt.y, player.x, player.y) <= 28 + (player.radius ?? 16)) {
                this.miniSkillHit = true;
                player.takeDamage(24, game, { ignoreIframe: game?.state === 'testRoom', impact: { source: this.hitSource, angle: Math.atan2(player.y - this.y, player.x - this.x) } });
            }
            if (this.miniSkillTimer <= 0) { this.miniSkillState = ''; this.miniPoints = []; }
            return;
        }
        if (this.miniSkillState === 'bell_silence') {
            this.miniSkillTimer -= dt;
            this.buffSpeedMult = 0.65;
            if (Vec.dist(this.x, this.y, player.x, player.y) <= 165 + (player.radius ?? 16)) {
                // PlayerController本帧已恢复的Q/E冷却量补回；普攻与已释放技能完全不受影响。
                if (typeof player._qCd === 'number' && player._qCd > 0) player._qCd += dt * (1 + (player.stats?.cdReduction ?? 0));
                if (typeof player._eCd === 'number' && player._eCd > 0) player._eCd += dt * (1 + (player.stats?.cdReduction ?? 0));
            }
            if (this.miniSkillTimer <= 0) { this.miniSkillState = ''; this.buffSpeedMult = 1; }
            return;
        }
        if (this.miniSkillState === 'bell_counter') {
            this.miniSkillTimer -= dt;
            if (this.miniSkillTimer <= 0) {
                // 停火仍有一圈基础波；每吸收满100点再增加一圈，最多三圈。
                this.bellCounterWaves = Math.max(1, Math.min(3, Math.ceil(this.bellAbsorbed / 100)));
                this.miniSkillState = 'bell_counter_release';
                this.miniSkillTimer = this.bellCounterWaves * 0.34 + 0.46;
                this.miniSkillMax = this.miniSkillTimer;
                this.miniSkillPhase = -1;
                this.miniSkillHit = false;
                this.bellAbsorbHp = 0;
                game.floatingText?.spawn?.(this.x, this.y - 58, `反震 ×${this.bellCounterWaves}`, '#fff0a6', 16, true);
            }
            return;
        }
        if (this.miniSkillState === 'bell_counter_release') {
            this.miniSkillTimer -= dt;
            const elapsed = this.miniSkillMax - Math.max(0, this.miniSkillTimer);
            const phase = Math.floor(elapsed / 0.34);
            if (phase !== this.miniSkillPhase) {
                this.miniSkillPhase = phase;
                this.miniSkillHit = false;
            }
            if (phase >= 0 && phase < this.bellCounterWaves) {
                const ringR = (elapsed - phase * 0.34) * 390;
                const dist = Vec.dist(this.x, this.y, player.x, player.y);
                if (!this.miniSkillHit && Math.abs(dist - ringR) <= 16 + (player.radius ?? 16)) {
                    this.miniSkillHit = true;
                    player.takeDamage(20, game, { ignoreIframe: game?.state === 'testRoom', impact: { source: this.hitSource, angle: Math.atan2(player.y - this.y, player.x - this.x) } });
                }
            }
            if (this.miniSkillTimer <= 0) {
                this.miniSkillState = '';
                this.bellCounterWaves = 0;
                this.bellAbsorbed = 0;
            }
            return;
        }
        if (this._miniTimer > 0 || this.attackWindup > 0) return;

        // 固定教学循环：丧钟 → 回声 → 钟罩 → 丧钟 → 反震。
        // 反震在45%血量前尚未解锁时回落为丧钟，仍保持其他技能次序稳定。
        const sequence = [0, 1, 2, 0, 3];
            let phase = sequence[this._miniSkillCount % sequence.length];
            if (phase === 3 && this.hp / this.maxHp > 0.5) phase = 0;
        if (phase === 0) {
            this.miniSkillState = 'bell_rings'; this.miniSkillTimer = 2.3; this.miniSkillMax = 2.3;
            this.miniSkillPhase = 0; this.miniSkillHits = 0; this.miniSkillHit = false; this._miniTimer = this._mcd(6);
            game.floatingText?.spawn?.(this.x, this.y - 58, '六拍丧钟', '#fff0a6', 16, true);
        } else if (phase === 1) {
            this.miniSkillState = 'bell_record'; this.miniSkillTimer = 2.5; this.miniSkillMax = 2.5;
            this.miniPoints = [{ x: player.x, y: player.y }]; this._miniTimer = this._mcd(9);
            game.floatingText?.spawn?.(this.x, this.y - 58, '迟到的回声', '#bd73ff', 16, true);
        } else if (phase === 2) {
            this.miniSkillState = 'bell_silence'; this.miniSkillTimer = 4; this.miniSkillMax = 4; this._miniTimer = this._mcd(12);
            game.floatingText?.spawn?.(this.x, this.y - 58, '静默钟罩', '#f5e6a8', 16, true);
        } else {
            this.miniSkillState = 'bell_counter'; this.miniSkillTimer = 2; this.miniSkillMax = 2;
            this.bellAbsorbHp = 300; this.bellAbsorbed = 0; this.bellCounterWaves = 0;
            this._miniTimer = this._mcd(15);
            game.floatingText?.spawn?.(this.x, this.y - 58, '吞音反震：停火或破钟', '#fff0a6', 16, true);
        }
        this._miniSkillCount++;
    }

    /** 深海鱿鱼（史诗）：缠绕 / 深水炸弹 / 分裂水刺 / 墨烟遁；仅水柱召唤的一次性个体放完一轮后自毁。 */
    private _miniBossSquid(dt: number, player: any, game: any): void {
        this._miniCd1 -= dt; this._miniCd2 -= dt; this._miniTimer -= dt;
        if (!player.alive) return;
        // 技能2 深水炸弹：水弹射向主角，命中 20 伤害；反弹 1 次，第二次撞边直接爆炸
        if (this._miniCd2 <= 0) {
            this._miniCd2 = this._mcd(4);
            this._miniSkillCount++;
            this._squidBombTarget = [player.x, player.y];
        }
        // 技能3 分裂水刺：向前 3 发 10 伤害
        if (this._miniTimer <= 0) {
            this._miniTimer = this._mcd(5);
            this._miniSkillCount++;
            this._squidSpikeTarget = [player.x, player.y];
        }
        // 技能1 缠绕：贴脸触发，控制主角 2 秒
        if (this._miniCd1 <= 0 &&
            Vec.dist(this.x, this.y, player.x, player.y) < this.radius + (player.radius ?? 16) + 20) {
            this._miniCd1 = this._mcd(8);
            this._miniSkillCount++;
            this._squidGrabTarget = [player.x, player.y];
            player.applyBuff?.('squid_grab', 2, { noMove: true });
            game.particles?.enemySignature?.(this.type, 'skill3', player.x, player.y);
            game.floatingText?.spawn?.(player.x, player.y - 50, '缠绕！', '#33ccff', 18, true);
        }
        // 技能4 墨烟遁（敌人技能优化方案）：血量首次<50% 释放减速烟幕后向后瞬移拉开距离。
        if (!this._inkUsed && this.hp / this.maxHp <= 0.5) {
            this._inkUsed = true;
            const ix = this.x, iy = this.y;
            game.spawnWarnCircle?.(ix, iy, 120, 0.5, '#3d6bd8', () => {
                const p = (game as any).player;
                if (p?.alive && Vec.dist(ix, iy, p.x, p.y) <= 120 + (p.radius ?? 16)) {
                    p.applyBuff?.('squid_ink', 2, { speed: 0.6 });
                    game.floatingText?.spawn?.(p.x, p.y - 46, '墨烟缠身！', '#5b8cff', 15, true);
                }
            });
            const [bx, by] = Vec.normalize(this.x - player.x, this.y - player.y);
            this.x = clamp(this.x + bx * 260, this.radius, CANVAS_W - this.radius);
            this.y = clamp(this.y + by * 260, this.radius, PLAYFIELD_BOTTOM - this.radius);
            game.particles?.enemyBurst?.(ix, iy, 'water', 46);
            game.floatingText?.spawn?.(this.x, this.y - 40, '墨烟遁！', '#33aaff', 15, true);
        }
        // 自毁只保留给深海恐惧水柱召唤的一次性个体（_oneShot 由 GameManager.abyssSummonSquid
        // 生成时标记）；正式波次/测试房手动生成的鱿鱼按技能循环正常作战。
        if (this._oneShot && this._miniSkillCount >= 3) {
            this._miniSkillCount = 0;
            game.particles?.enemyBurst?.(this.x, this.y, 'water', 60);
            game.floatingText?.spawn?.(this.x, this.y - 40, '技能释放完毕', '#33ccff', 14, true);
            game.audio?.playSfx('explode', 0.7);
            this._die(player, game);
        }
    }

    /** 盾龟（普通）：被动护盾 / 高速碰撞。 */
    private _miniBossTurtle(dt: number, player: any, game: any): void {
        this._miniTimer -= dt; this._miniCd1 -= dt;
        // 技能1 被动：附近有其他小兵则生成 100 护盾
        if (this._miniTimer <= 0) {
            this._miniTimer = 1;
            if (this.shieldHp <= 0) {
                const hasAlly = (game.enemies || []).some((e: any) =>
                    e !== this && !e.dead && Vec.dist(e.x, e.y, this.x, this.y) < 220);
                if (hasAlly) {
                    this.maxShieldHp = 100; this.shieldHp = 100; this.shieldActive = true;
                    this._miniSkillOrigin('skill', player.x, player.y, game);
                    game.particles?.shieldBlock?.(this.x, this.y, false);
                    game.floatingText?.spawn?.(this.x, this.y - 46, '龟壳护盾', '#55ff77', 14, true);
                }
            }
        }
        // 技能2 高速碰撞：加速 20% 向主角冲击，命中 10 伤害
        if (this._miniCd1 <= 0 && player.alive) {
            this._miniCd1 = this._mcd(6);
            const a = Math.atan2(player.y - this.y, player.x - this.x);
            this._chargeVx = Math.cos(a) * this.speed * 1.2;
            this._chargeVy = Math.sin(a) * this.speed * 1.2;
            this._chargeT = 0.6;
            this._chargeDmg = 10;
            game.particles?.enemySignature?.(this.type, 'skill2', this.x, this.y, a);
            game.particles?.impact?.(this.x, this.y, a, 0.9, this.glowColor);
            game.floatingText?.spawn?.(this.x, this.y - 46, '高速碰撞！', '#55ff77', 14, true);
        }
    }

    /** 锯齿剑虾（地狱）：扇形钳击在近战前摇分支；尖刺弹/甩击在此。 */
    private _miniBossShrimp(dt: number, player: any, game: any): void {
        this._miniCd1 -= dt; this._miniCd2 -= dt;
        if (!player.alive) return;
        // 技能2 发射尖刺：可破盾并造成 20 伤害
        if (this._miniCd1 <= 0) {
            this._miniCd1 = this._mcd(4.5);
            this._shrimpSpikeTarget = [player.x, player.y];
        }
        // 技能4 甩击：近身触发，30 伤害 + 主角眩晕 1.5 秒
        if (this._miniCd2 <= 0 &&
            Vec.dist(this.x, this.y, player.x, player.y) < this.radius + (player.radius ?? 16) + 16) {
            this._miniCd2 = this._mcd(8);
            const angle = Math.atan2(player.y - this.y, player.x - this.x);
            game.particles?.meleeSlash?.(this.x, this.y, angle, this.glowColor, this.meleeRange + 10, 1.4, this.type);
            player.takeDamage(this.damage * this.buffDmgMult * 0.67, game, { impact: { source: this.hitSource, angle: Math.atan2(player.y - this.y, player.x - this.x) } }); // 30/45
            player.applyBuff?.('shrimp_stun', 1.5, { noMove: true });
            game.floatingText?.spawn?.(player.x, player.y - 50, '眩晕！', '#ffcc66', 18, true);
            this._shrimpTailTarget = [player.x, player.y];
        }
    }

    /** 毒刺鬼水母（普通）：隐身循环（隐身期移速+40%逼近）/ 毒刺 DoT / 麻痹触须。 */
    private _miniBossJelly(dt: number, player: any, game: any): void {
        this._miniTimer -= dt; this._miniCd1 -= dt; this._miniCd2 -= dt;
        // 技能1 隐身 3 秒并免疫伤害（简化：全免——敌弹无来源过滤做不了只免远程）；
        // 隐身技能 CD 10 秒（现形 10 秒后才可再次隐身，2026-08-26 玩家调整）
        if (this._miniTimer <= 0) {
            this.invisible = !this.invisible;
            this.invulnerable = this.invisible;
            this._miniTimer = this.invisible ? 3 : 10;
            if (this.invisible) {
                this._miniSkillOrigin('skill', player.x, player.y, game);
                game.floatingText?.spawn?.(this.x, this.y - 40, '隐身…', '#cc88ff', 14, true);
            }
        }
        // 技能2 毒刺：命中挂 5 秒 DoT（每秒 3 伤害，可叠加）
        if (this._miniCd1 <= 0 && player.alive && !this.invisible) {
            this._miniCd1 = this._mcd(5);
            this._jellyVenomTarget = [player.x, player.y];
        }
        // 技能3 麻痹触须（敌人技能优化方案）：贴身缠绕 0.8 秒——隐身逼近后的兑现手段。
        if (this._miniCd2 <= 0 && player.alive && !this.invisible &&
            Vec.dist(this.x, this.y, player.x, player.y) < this.radius + (player.radius ?? 16) + 24) {
            this._miniCd2 = this._mcd(9);
            player.applyBuff?.('jelly_grab', 0.8, { noMove: true });
            this._miniSkillOrigin('skill3', player.x, player.y, game);
            game.floatingText?.spawn?.(player.x, player.y - 46, '麻痹触须！', '#cc88ff', 15, true);
        }
    }

    /** 攻击性无人机（普通）：声波破盾 / 锁定光束 DoT / 过载机动（三段侧闪射击）。 */
    private _miniBossDroneA(dt: number, player: any, game: any): void {
        this._miniCd1 -= dt; this._miniCd2 -= dt; this._miniTimer -= dt;
        if (!player.alive) return;
        // 技能3 过载机动（敌人技能优化方案）：距玩家较远时三段侧闪（复用击退通道做
        // 平滑位移），每段后补一发声波弹——从站桩射手变成走位射手。
        if (this.miniSkillState === 'drone_dash') {
            this._dashStepT -= dt;
            if (this._dashStepT <= 0 && this._dashSteps > 0) {
                this._dashStepT = 0.12; this._dashSteps--;
                const side = this._dashSteps % 2 === 0 ? 1 : -1;
                const a = Math.atan2(this.y - player.y, this.x - player.x) + side * (105 * Math.PI / 180);
                this.knockbackX = Math.cos(a) * 900;
                this.knockbackY = Math.sin(a) * 900;
                const fa = Math.atan2(player.y - this.y, player.x - this.x);
                game.enemyBullets?.push({ hitSource: this.hitSource,
                    x: this.x, y: this.y, vx: Math.cos(fa) * 300, vy: Math.sin(fa) * 300,
                    damage: this.damage * 0.4, radius: 8, color: '#ff8888',
                    life: 3, lifeTime: 3, owner: 'enemy', isEnemyBullet: true,
                    pierceShield: true, enemyFx: 'sonic',
                });
                game.particles?.weaponFlash?.(this.x, this.y, Math.cos(fa), Math.sin(fa), 'charged');
            }
            if (this._dashSteps <= 0 && this._dashStepT <= 0) this.miniSkillState = '';
            return;
        }
        if (this._miniTimer <= 0 && Vec.dist(this.x, this.y, player.x, player.y) > 200) {
            this._miniTimer = this._mcd(7);
            this.miniSkillState = 'drone_dash';
            this._dashSteps = 3; this._dashStepT = 0;
            game.floatingText?.spawn?.(this.x, this.y - 40, '过载机动！', '#ff8888', 14, true);
            return;
        }
        // 技能1 声波攻击：让主角护盾失效（破盾）+ 伤害
        if (this._miniCd1 <= 0) {
            this._miniCd1 = this._mcd(3.5);
            this._droneSonicTarget = [player.x, player.y];
        }
        // 技能2 高能光束：锁定弹，命中挂 3 秒 DoT（每秒 4 伤害）
        if (this._miniCd2 <= 0) {
            this._miniCd2 = this._mcd(6);
            this._droneBeamTarget = [player.x, player.y];
        }
    }

    /** 支援型无人机（史诗）：治疗 / 能量盾 / EMP脉冲 / 首次血量20%召唤3个攻击性无人机。 */
    private _miniBossDroneS(dt: number, player: any, game: any): void {
        this._miniCd1 -= dt; this._miniCd2 -= dt; this._miniTimer -= dt;
        // 技能4 EMP脉冲（敌人技能优化方案）：清除自身全部负面状态（反制净化流），
        // 并沉默附近玩家 1.2 秒——支援型先保住自己才能持续奶。
        if (this._miniTimer <= 0) {
            this._miniTimer = this._mcd(12);
            this.dots.length = 0; this.slowMult = 1; this._slowTimer = 0; this.frozen = 0;
            game.particles?.hit?.(this.x, this.y, '#ffd24d');
            this._miniSkillOrigin('skill2', player.x, player.y, game);
            if (player.alive && Vec.dist(this.x, this.y, player.x, player.y) <= 165 + (player.radius ?? 16)) {
                player.applyBuff?.('drone_emp', 1.2, { silence: true });
                game.floatingText?.spawn?.(player.x, player.y - 46, 'EMP沉默！', '#ffd24d', 15, true);
            } else {
                game.floatingText?.spawn?.(this.x, this.y - 44, 'EMP脉冲', '#ffd24d', 14, true);
            }
        }
        // 技能3（2026-08-26 修复）：原为每10秒召唤5个攻击无人机，
        // 改为血量首次掉到剩余20%时一次性召唤3个攻击性无人机；
        // 召唤仍设置 _droneSupportSummonTarget 以驱动帧动画系统的 skill3 通讯动作。
        if (!this._miniSummoned && this.hp / this.maxHp <= 0.2) {
            this._miniSummoned = true;
            this._droneSupportSummonTarget = [player.x, player.y];
            for (let i = 0; i < 3; i++) {
                const a = Rng.float(0, Math.PI * 2);
                game.spawnEnemy?.('drone_a', this.x + Math.cos(a) * 90, this.y + Math.sin(a) * 90);
            }
            game.particles?.enemySignature?.(this.type, 'skill3', this.x, this.y);
            game.floatingText?.spawn?.(this.x, this.y - 46, '紧急呼叫无人机支援！', '#ff8888', 16, true);
        }
        // 技能1 治疗支援（2026-11-09 卡顿反馈排查重标定）：只救 300 码内血量比例
        // 最低的 3 只（25~35 血）。旧值 5~10 只×40~60 每6秒≈每秒60+有效治疗，
        // 低输出角色（莫提斯等）的伤害被完全抵消，表现为"怪打空血又奶回、死不掉"；
        // 治疗是支援行为，不吃激怒CD加速（固定7秒）。
        if (this._miniCd1 <= 0) {
            this._miniCd1 = 7;
            const targets = this._nearbyAllies(game, 300)
                .sort((a, b) => a.hp / a.maxHp - b.hp / b.maxHp)
                .slice(0, 3);
            const n = targets.length;
            this._droneSupportHealTarget = n > 0 ? [targets[0].x, targets[0].y] : [player.x, player.y];
            for (const t of targets) {
                t.hp = Math.min(t.maxHp, t.hp + Rng.int(25, 35));
                game.particles?.heal?.(t.x, t.y);
            }
            game.audio?.playSfx?.('heal');
            game.floatingText?.spawn?.(this.x, this.y - 46, '治疗支援', '#55ff88', 14, true);
        }
        // 技能2 能量盾（同日重标定）：只给血量比例最低的 3 只挂 90 盾，
        // 固定 9 秒不吃激怒加速——盾量不再是"第二管血"。
        if (this._miniCd2 <= 0) {
            this._miniCd2 = 9;
            const targets = this._nearbyAllies(game, 300)
                .sort((a, b) => a.hp / a.maxHp - b.hp / b.maxHp)
                .slice(0, 3);
            const n = targets.length;
            this._droneSupportShieldTarget = n > 0 ? [targets[0].x, targets[0].y] : [player.x, player.y];
            for (const t of targets) {
                t.maxShieldHp = 90; t.shieldHp = 90; t.shieldActive = true;
                game.particles?.shieldBlock?.(t.x, t.y, false);
            }
            game.floatingText?.spawn?.(this.x, this.y - 46, '能量盾部署', '#66ccff', 14, true);
        }
    }

    /** 周围存活友军（支援型无人机治疗/护盾目标）。 */
    private _nearbyAllies(game: any, radius: number): EnemyBase[] {
        const out: EnemyBase[] = [];
        for (const e of (game.enemies || [])) {
            if (e !== this && !e.dead && Vec.dist(e.x, e.y, this.x, this.y) <= radius) out.push(e);
        }
        return out;
    }

    /**
     * 渲染朝向与位移方向分开：普通近战锁定英雄，远程后撤时也继续正对英雄；
     * 攻击前摇则朝锁定点，避免目标横移时身体和危险指示线各指一边。
     */
    getVisualFacing(player: any, movementX = 1, movementY = 0): [number, number] {
        if (this.type === 'gold_scavenger') return [this.combatFacingX, this.combatFacingY];
        if (this._chargeT > 0) return [this.combatFacingX, this.combatFacingY];
        let tx: number | undefined;
        let ty: number | undefined;
        if (this.attackWindup > 0) {
            tx = this.attackTargetX;
            ty = this.attackTargetY;
        } else if ((this.type === 'archer' || this.type === 'needle_gunner' || this.type === 'acid_sac') &&
            (this.rangedAimWindup > 0 || this.actionRecoil > 0)) {
            tx = this.rangedAimTargetX;
            ty = this.rangedAimTargetY;
        } else if (player?.alive !== false && player) {
            tx = player.x;
            ty = player.y;
        }
        if (tx === undefined || ty === undefined) return [movementX, movementY];
        const [dx, dy] = Vec.normalize(tx - this.x, ty - this.y);
        return Math.abs(dx) + Math.abs(dy) > 0.0001 ? [dx, dy] : [movementX, movementY];
    }

    // ── 随机边缘刷怪位置 ──────────────────────────────────
    static randomEdgePos(radius = 20): [number, number] {
        const side = Rng.int(0, 3);
        switch (side) {
            case 0: return [Rng.float(radius, CANVAS_W - radius), -radius];
            case 1: return [Rng.float(radius, CANVAS_W - radius), PLAYFIELD_BOTTOM + radius];
            case 2: return [-radius, Rng.float(radius, PLAYFIELD_BOTTOM - radius)];
            default: return [CANVAS_W + radius, Rng.float(radius, PLAYFIELD_BOTTOM - radius)];
        }
    }

    /** Keep scripted in-arena spawns away from the player while staying inside the arena. */
    static safeSpawnPos(
        x: number, y: number, radius: number,
        playerX: number, playerY: number, minDistance: number,
    ): [number, number] {
        const sx = clamp(x, radius, CANVAS_W - radius);
        const sy = clamp(y, radius, PLAYFIELD_BOTTOM - radius);
        if (Vec.dist2(sx, sy, playerX, playerY) >= minDistance * minDistance) return [sx, sy];

        const baseAngle = Math.atan2(sy - playerY, sx - playerX);
        let bestX = sx, bestY = sy, bestDist2 = -1;
        for (let i = 0; i < 8; i++) {
            const angle = baseAngle + (i / 8) * Math.PI * 2;
            const cx = clamp(playerX + Math.cos(angle) * minDistance, radius, CANVAS_W - radius);
            const cy = clamp(playerY + Math.sin(angle) * minDistance, radius, PLAYFIELD_BOTTOM - radius);
            const dist2 = Vec.dist2(cx, cy, playerX, playerY);
            // 优先保留脚本指定的出生方向。等半径候选的浮点尾差不能让相反方位
            // 都跳到同一个“最远”点，导致多只怪物完全重叠。
            if (dist2 + 1e-6 >= minDistance * minDistance) return [cx, cy];
            if (dist2 > bestDist2 + 1e-6) { bestX = cx; bestY = cy; bestDist2 = dist2; }
        }
        return [bestX, bestY];
    }

    /** Convenience getter used by GameManager render/update loops. */
    get dead(): boolean { return !this.alive; }

    /** Node/Sprite refs set by GameManager.spawnEnemy() — used for Sprite-based rendering. */
    node?: Node;
    sprite?: Sprite;
}
