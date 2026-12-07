import { enemyProjectileArt, enemyProjectileSize, UNIT_ATTACK_ART } from '../data/CombatArtDB';
import { moveEnemyBody } from './CombatCollision';
import { drawAttackSector, drawChargeLane, drawEnergyBeam, drawEnergyArc, localSectorBounds, sectorPath } from './CombatVfx';
import {
    _decorator, Component, Node, Graphics, Color, Vec2, Vec3,
    UITransform, director, game, Label, Sprite, view, sys
} from 'cc';
import { CANVAS_W, CANVAS_H, PLAYFIELD_BOTTOM, DT_MAX } from './Constants';
import { AchievementTracker } from '../systems/AchievementTracker';
import { bindAchievementGame } from '../systems/AchievementGameBridge';
import { visibleDesignWidth, applyScreenPolicy } from './ScreenFit';
import { Vec, Rng, clamp } from './MathUtils';
import { worldToLocal, entityVisualPose, entityHealthBar, animationFrameTopOffset } from './EntityVisual';
import { applyArtSprite, applyAnimationFrame, loadArtSprite, preloadArt, prioritizeStartupArt, SpriteNodePool } from './SpriteUtils';
import { dropVisual } from '../data/DropVisualDB';
import { ActorAnimation } from './ActorAnimation';
import { ActorCorpses } from './ActorCorpses';
import { ACTOR_ANIMATIONS } from '../data/ActorAnimationDB';
import { EFFECT_ANIMATIONS } from '../data/EffectAnimationDB';
import { animationAlphaTop } from '../data/AnimationBoundsDB';
import { styleLabel, refreshAllLabels, loadUIFont } from './LabelUtils';
import { drawCombatEnemyBar } from './UIStyle';
import { CharDef, CHARS, spawnSkeletonServant } from '../data/CharacterDB';
import { DifficultyDef } from '../data/DifficultyDB';
import { loadTuning, tunedGoldStage } from '../data/DifficultyTuning';
import { AUGMENT_DB, AugDef, spawnExplosion as spawnExplosionHelper } from '../data/AugmentDB';
import { MUTATIONS } from '../data/WaveData';
import {
    MAP_COUNT, TOTAL_CHAPTERS, mapDef, mapOf, chapterInMap, chapterNode,
    globalChapter,
} from '../data/LevelIndex';
import { rollEquipmentDrop, equipmentLabel, equipmentSellValue, applyEquipmentToStats } from '../data/EquipmentDB';
import { BossUniqueDef, ConsumableDef, DropTier, MAP_MATERIAL_IDS,
    bossUniquesOf, consumableDef, materialDef, rollBossUnique, rollConsumableFor,
    rollMaterialFor, settleGoldToCoreCoins } from '../data/DropDB';
import { GameConfig } from '../data/GameConfig';
import { ArenaLayout, EMPTY_ARENA } from '../data/ChapterArenaDB';
import { arenaLineClear, arenaSteerTarget, dashInArena, firstArenaBulletHit, isArenaFree, moveInArena,
    randomArenaForChapter, safeArenaPoint } from './ArenaGeometry';
import { UNIT_CATALOG } from '../data/BossDB';
import { PlayerController } from '../entities/PlayerController';
import { EnemyBase }         from '../entities/EnemyBase';
import { BossController }    from '../entities/BossController';
import { BulletPool }        from '../entities/BulletController';
import { AugmentManager }    from '../systems/AugmentManager';
import { heroPoolFilterOf }  from '../systems/HeroAugPool';
import { WaveManager }       from '../systems/WaveManager';
import { Economy, ShopItem, nextAugRefreshCost, difficultyGoldMult } from '../systems/Economy';
import { SaveSystem } from '../systems/SaveSystem';
import { ScreenShake, HitStop, FloatingText } from '../systems/EffectSystem';
import { InputManager }      from '../systems/InputManager';
import { ParticleManager, spriteFxFrame } from '../systems/ParticleManager';
import { AudioManager, BgmCue } from '../systems/AudioManager';
import { HUD, HudData }      from '../ui/HUD';
import { AugSelectUI }       from '../ui/AugSelectUI';
import { ShopUI }            from '../ui/ShopUI';
import { ScreenManager }     from '../ui/ScreenManager';
import { AugShopCtx }        from '../ui/AugSelectUI';
import { TouchControls }     from '../ui/TouchControls';
import { StatsPanel, StatsPanelData } from '../ui/StatsPanel';
import { TestRoomUI } from '../ui/TestRoomUI';
import { defaultTutorialStorage, markTutorialDone, shouldAutoShowTutorial,
    TUTORIAL_REWARD_COINS, tutorialHintKill, tutorialHintMove, tutorialHintSkill,
    tutorialHintPortal, GuideStepDef, lobbyGuideSteps, mapGuideSteps, chapterGuideSteps,
    diffGuideSteps, charGuideSteps } from '../ui/TutorialState';
import { TutorialHints } from '../ui/TutorialHints';
import { GuideMask } from '../ui/GuideMask';
import { advanceLocomotion, LocomotionPose } from './Locomotion';
import {
    createDirectionalFacingState, directionalArtKey, directionalArtKeys,
    DirectionalFacingPose, updateDirectionalFacing,
} from './DirectionalFacing';

const { ccclass, property } = _decorator;

/** 新手引导战斗段操作步（移动→技能→击杀；大厅段走遮罩聚光卡）。 */
type TutorialStep = 'move' | 'skill' | 'kill';
const TUTORIAL_STEP_ORDER: TutorialStep[] = ['move', 'skill', 'kill'];

/** 测试房间水体系召唤单位共享上限：水柱 + 水分身 + 深海鱿鱼 合计最多 12。 */
const MAX_TEST_WATER_UNITS = 12;
/** 测试房间水柱上限：固定 8 个方位点，每点最多 1 根水柱（常驻不消失）。 */
const MAX_TEST_PILLARS = 8;
/** 水柱固定方位点（上/下/左/右 + 两对角线边缘）：所有水柱只在这 8 个位置生成。 */
const PILLAR_SPOTS: [number, number][] = [
    [CANVAS_W / 2, 90], [CANVAS_W / 2, PLAYFIELD_BOTTOM - 60],
    [70, PLAYFIELD_BOTTOM / 2], [CANVAS_W - 70, PLAYFIELD_BOTTOM / 2],
    [150, 120], [CANVAS_W - 150, 120],
    [150, PLAYFIELD_BOTTOM - 100], [CANVAS_W - 150, PLAYFIELD_BOTTOM - 100],
];
/** 测试房单位验收点：围绕玩家近距离排布，便于低帧率内置浏览器完整验收攻击循环。 */
const TEST_UNIT_SPAWN_SPOTS: [number, number][] = [
    [CANVAS_W / 2 - 120, 360], [CANVAS_W / 2 + 120, 360],
    [CANVAS_W / 2 - 80, 260], [CANVAS_W / 2 + 80, 260],
    [CANVAS_W / 2 - 80, 460], [CANVAS_W / 2 + 80, 460],
];

// 2026-10-30 改动点：状态机移除 'login'——登录/存档服务器体系下线，跨设备存档交由 Steam 云
export type GameState =
    | 'menu' | 'saveSelect' | 'lobby' | 'difficultySelect' | 'charSelect' | 'playing'
    | 'mapSelect' | 'chapterSelect' | 'augSelect' | 'shop' | 'gameover'
    | 'chapterClear' | 'paused' | 'stats'
    | 'testRoom';

/**
 * GameManager — singleton @ccclass component attached to a root Node.
 *
 * Owns all systems, drives the state machine, and runs the render loop.
 * All other scripts reference it via GameManager.inst.
 */
@ccclass('GameManager')
export class GameManager extends Component {

    /** Global singleton accessor. */
    static inst: GameManager;
    // ── layer nodes ───────────────────────────────────────────
    private _bgLayer!:       Node;
    private _bgSprite!:      Sprite;      // 1280 世界底图，与碰撞坐标对齐
    private _bgFillLeft!:    Sprite;      // 宽屏两侧镜像延伸，接缝与世界底图一致
    private _bgFillRight!:   Sprite;
    private _bgToneGfx!:     Graphics;    // per-chapter desaturation/dimming overlay
    /** 滑稽猴致盲暗角层（UILayer 之下）：以玩家为中心的径向渐暗，300码内清晰。 */
    private _blindNode!: Node;
    /** 致盲暗角画笔：每帧在玩家位置向外画由透明到不透明的同心圆环。 */
    private _blindGfx!: Graphics;
    private _arenaLayer!:    Node;        // 世界坐标残骸，与角色同步震屏
    private _arenaGfx!:      Graphics;
    private _arena: ArenaLayout = EMPTY_ARENA;
    private _gameLayer!:     Node;
    private _particleLayer!: Node;
    private _uiLayer!:       Node;
    private _gameGfx!:       Graphics;   // entities draw here
    private _particleGfx!:   Graphics;   // particles draw here
    private _coinPool!:      SpriteNodePool;
    private _lootPool!:      SpriteNodePool;
    private _lootRewards: { id: string; x: number; y: number; until: number }[] = [];
    private _turretBasePool!:   SpriteNodePool;
    private _turretBarrelPool!: SpriteNodePool;
    private _summonArtPool!:     SpriteNodePool;
    /** 地面层特效池（GroundFxLayer，实体之下）：腐雾等领域型贴图不遮单位。 */
    private _groundArtPool!:     SpriteNodePool;
    /** 地面领域特效图层（残骸层之上、实体层之下，独立于会被清空的 ArenaLayer）。 */
    private _groundFxLayer!:     Node;
    /** One-shot art FX (explosion/heal/poison/cold_arrow/hex_ring), synced from ParticleManager.spriteFx each frame. */
    private _fxPool!:        SpriteNodePool;
    private _contactFxPool!: SpriteNodePool;
    private _groundFxPool!:  SpriteNodePool;
    /** 持续敌方弹体/区域机制材质层；容量按后期弹幕密度预分配。 */
    private _enemyArtPool!:  SpriteNodePool;
    /** 亡灵法师·莫提斯头顶灵魂层数标签：懒创建挂在 GameLayer（不在玩家节点下，
     *  避免被身体朝向的镜像缩放连带翻转），非战斗/非莫提斯/死亡时隐藏。 */
    private _soulLabelNode?: Node;
    private _soulLabel?:     Label;
    private _soulLabelValue = -1;

    // ── systems ───────────────────────────────────────────────
    private _input!:      InputManager;
    private _player!:     PlayerController;
    private _enemies:     EnemyBase[]    = [];
    private _bullets!:    BulletPool;
    private _augMgr!:     AugmentManager;
    private _waveMgr!:    WaveManager;
    private _economy!:    Economy;
    private _shake!:      ScreenShake;
    private _hitStop!:    HitStop;
    private _floatText!:  FloatingText;
    private _particles!:  ParticleManager;
    private _audio!:      AudioManager;

    // ── ui ────────────────────────────────────────────────────
    private _hud!:        HUD;
    private _augUI!:      AugSelectUI;
    private _shopUI!:     ShopUI;
    private _statsUI!:    StatsPanel;
    private _screenMgr!:  ScreenManager;
    private _touchUI!:    TouchControls;
    private _testUI!:     TestRoomUI;

    // ── game state ────────────────────────────────────────────
    // v4：波次唯一权威是 WaveManager.wave（原 _wave 双份计数已删，防 W1 瞬间 0 值漂移）
    state:             GameState = 'menu';
    private _char?:    CharDef;
    /** v5：所选全局章号（1~30，1-based 唯一真源；图号 = mapOf(_chapter)）。 */
    private _chapter   = 1;
    private _mutations: string[] = [];
    private _runId = 0;
    private _visualTime = 0;
    /** 视觉帧 dt（方向动画/步态驱动用，与逻辑帧 dt 同步）。 */
    private _visualDt = 0;
    private _playerDeathPending = false;
    private _corpses = new ActorCorpses<EnemyBase>(actor => actor.node?.destroy());

    // ── test room state ───────────────────────────────────────
    /** 暂停前所在的战斗状态，恢复时回到原状态（测试房间不再误回 playing）。 */
    private _pauseReturn: 'playing' | 'testRoom' = 'playing';
    /** 测试房间无敌开关状态（切换英雄时保留）。 */
    private _testInvincible = false;
    private _testTargetPaused = false;
    private _testVisualGuides = false;
    /** 观摩模式只停用玩家普攻；移动与Q/E/R保持可用，便于完整看完Boss技能轮转。 */
    testCeasefire = false;
    // ── 测试房「数值调试」面板开关（进正式局 _startGame 与重进测试房都会复位） ──
    /** 无CD释放：Q/E/R 与宇宙法则不进冷却、R 不消耗充能。 */
    testNoCd = false;
    /** 玩家伤害全局倍率（PlayerController.getDamage 统一乘算，普攻/技能/召唤全覆盖）。 */
    testPlayerDmgMult = 1;
    /** 敌方伤害全局倍率（PlayerController.takeDamage 统一乘算，弹幕/近战/AoE 全覆盖）。 */
    testEnemyDmgMult = 1;
    /** 敌人血量全局倍率（spawnEnemy 时对新生成单位生效，已在场的单位不追溯）。 */
    testEnemyHpMult = 1;
    /**
     * 测试房间水柱（深海恐惧「海之霸主」）：固定 8 个方位点、每点 1 根、施法期间常驻
     * （主人死亡时随 _dissolvePillars 消散），与水分身/深海鱿鱼共享 MAX_TEST_WATER_UNITS
     * 上限。状态机：idle 待机 → flash 闪烁 2s → shoot 依次朝主角逐发水刺（6 发）→ 回 idle；
     * pair 为对立水柱引用。
     */
    private _pillars: { x: number; y: number; r: number; spot: number; state: 'idle' | 'flash' | 'shoot'; flashT: number; shootLeft: number; shootCd: number; pair: any; hitCd: number }[] = [];
    /** 海之霸主对射完成计数（对立两根各射完一次后关闭护盾模式）。 */
    private _abyssStormShots = 0;
    /** 测试房间冰冻预告区（深海恐惧）：3s 闪烁后玩家在区内则冰冻 1.5s。 */
    private _telegraphZones: { x: number; y: number; r: number; timer: number }[] = [];
    /**
     * 灭世机神·天罚网格激光（毁灭激光×震荡波融合技）：战场竖分 3 列 × 横分 3 行。
     * warn 2 秒危险带闪烁预警 → fire 2 秒危险带全量激光；普通形态随机 2 列或 2 行，
     * 最终形态 2 列 + 2 行（安全区仅剩 1 格）。接触危险带每 0.8s 结算一次真伤（20/30）。
     */
    private _invGrid?: {
        phase: 'warn' | 'fire';
        timer: number;                                  // 当前阶段剩余秒数
        cols: [boolean, boolean, boolean];              // 危险列标记（其余为安全列）
        rows: [boolean, boolean, boolean];              // 危险行标记（其余为安全行）
        dmg: number;                                    // 每次命中真伤（普通 20 / 最终 30）
        hitCd: number;                                  // 命中结算间隔剩余
    };
    /** 灭世机神·集束导弹预告区：闪烁 timer 秒后落地爆炸（半径 r 内玩家受伤）。 */
    private _missileZones: { x: number; y: number; r: number; timer: number; dmg: number }[] = [];

    // ── extra runtime state (turrets / zones / enemy bullets / stats) ──
    private _turrets:      any[] = [];
    private _deathZones:   { x: number; y: number; r: number; timer: number; dps: number }[] = [];
    private _iceZones:     { x: number; y: number; r: number; timer: number; duration?: number; field?: boolean }[] = [];
    /** 敌方酸囊：0.7秒抛物预告 → 3秒毒斑；与玩家技能地面区分开维护。 */
    // 可选覆盖项（缺省 = 酸囊投手表值）：hitDamage = Boss 酸雨的落地直伤；
    // band = 环带预警（warn_ring）的半宽，r 为环半径。
    private _enemyHazards: { kind: 'acid' | 'ember' | 'trap' | 'priest_fire' | 'warn_circle' | 'warn_line' | 'warn_ring'; fromX: number; fromY: number; x: number; y: number; r: number; phase: 'telegraph' | 'pool'; timer: number; telegraphMax: number; tickCd: number; angle?: number; length?: number; color?: string; onDone?: () => void; hitDamage?: number; band?: number }[] = [];
    /** 三相祭司晶墙、可破坏导体与磁轨屠夫回转锯都使用独立判定对象，避免只画假特效。 */
    private _priestWalls: { x: number; y: number; vx: number; vy: number; r: number; halfH: number; warn: number; distance: number; hit: boolean }[] = [];
    private _triuneNetworks: any[] = [];
    private _railSaws: { cx: number; cy: number; phase: number; dir: number; timer: number; warn: number; x: number; y: number; hitCd: number }[] = [];
    /** 三只《怪物设计与数值》大Boss的主机制与可破坏目标（测试房先行）。 */
    private _docBossMechanics: any[] = [];
    private _docBossTargets: any[] = [];
    private _docPlayerTrail: { x: number; y: number; age: number }[] = [];
    private _docTrailSampleCd = 0;

    /** Written by EnemyBase._die() / read by combo-related augments & HUD. */
    score       = 0;
    kills       = 0;
    /** v5：本局精英击杀（EnemyBase 死亡结算累加，局末写入存档）。 */
    eliteKills  = 0;
    /** v5：本局小首领击杀（EnemyBase 死亡结算累加，局末写入存档）。 */
    miniBossKills = 0;
    /** v5.1：本局「逆命者」击杀（EnemyBase 死亡结算累加，局末写入存档）。 */
    clutchKills = 0;
    /** v5.1：本局「速杀艺术」击杀（EnemyBase 死亡结算累加，局末写入存档）。 */
    fastBossKills = 0;
    /** v5.1：本局掘金客截获数（EnemyBase 死亡结算累加，局末写入存档）。 */
    scavengerGrabs = 0;
    /** v5.1：本局是否被实际命中过（PlayerController 受伤入口写入；「完美防线」）。 */
    damagedThisRun = false;
    /** v5.1：本局是否在海克斯商店花过金币（买入/付费刷新；「一毛不拔」）。 */
    goldSpentThisRun = false;
    /** v5.1：Boss 开战计时（Boss 生成清零、_updatePlaying 每帧累加；EnemyBase 速杀判定读取）。 */
    bossFightT = 0;
    comboCount  = 0;
    comboTimer  = 0;
    /** 本局统计（EnemyBase._die 累加），局末写入玩家档案。 */
    bossKills   = 0;
    maxCombo    = 0;
    private _runRecorded = false;
    /** 本局新解锁成就名（局末 _recordRun 填充，结算面板"本局新解锁"行展示）。 */
    private _newAchievements: string[] = [];
    /** 开局战备包模式：免费刷新扣战备次数不扣金币，横幅实时显示余量。 */
    private _starterMode = false;
    /**
     * 正式游戏内新手引导阶段：lobby/map/chapter/diff/char = 各页面聚光步；
     * battle = 出战后的操作三步；none = 未在引导。
     */
    private _tutorialStage: 'none' | 'lobby' | 'map' | 'chapter' | 'diff' | 'char' | 'battle' = 'none';
    /** 当前页聚光步序号（1-based，「下一步」推进）。 */
    private _tourIndex = 1;
    /** 行动门：聚光步走完后等玩家真的打开的状态（到页即开下一段聚光）。 */
    private _guideGate: 'mapSelect' | 'chapterSelect' | 'difficultySelect' | 'charSelect' | 'playing' | null = null;
    /** 战斗段操作步：none=未在引导 / move=移动 / skill=技能 / kill=击杀。 */
    private _tutorialHintStep: 'none' | TutorialStep = 'none';
    /** 当前步条件是否已达成（达成→带 ✓ 停留一拍→进下一步）。 */
    private _tutorialStepDone = false;
    /** 当前提示步的剩余秒数（达成条件或超时即收起/切换）。 */
    private _tutorialHintTimer = 0;
    /** 顶部提示条（ui/TutorialHints，非阻塞；挂在屏幕层之上保证大厅内可见）。 */
    private _tutorialHints?: TutorialHints;
    /** 遮罩聚光引导层（ui/GuideMask，整页置灰+高亮+下一步）。 */
    private _guideMask?: GuideMask;
    /** 引导完成奖励是否已发（每设备一次：完成标记保证提示段只走一遍）。 */
    private _tutorialRewarded = false;

    /** Written by WaveData mutation defs' apply(game) hooks. */
    _mutationMods: Record<string, any> = {};

    /** 本波海克斯商店已刷新次数（定价：前3次5金币，之后每次溢价75%）。 */
    private _augRefreshCount = 0;
    /** 当前货架是否来自付费刷新（出现率标注按刷新权重显示）。 */
    private _augOfferRefreshed = false;

    /** 元素爆炸连爆反馈节流窗口剩余（只节流视觉/音效，不影响伤害结算）。 */
    private _elemFxT = 0;

    /** 暂停安全的延时回调队列（仅战斗态推进；换局/清场后按 runId 作废）。 */
    private _timers: { t: number; fn: () => void; runId: number }[] = [];

    /**
     * seconds 秒后执行 fn（引导/延迟发射用）：随战斗推进计时——暂停时冻结，
     * 换局/重开作废，不使用 setTimeout（不受系统休眠与页面后台影响）。
     */
    after(seconds: number, fn: () => void): void {
        this._timers.push({ t: seconds, fn, runId: this._runId });
    }

    private _updateTimers(dt: number): void {
        for (let i = this._timers.length - 1; i >= 0; i--) {
            const tm = this._timers[i];
            if (tm.runId !== this._runId) { this._timers.splice(i, 1); continue; }
            tm.t -= dt;
            if (tm.t <= 0) {
                this._timers.splice(i, 1);
                tm.fn();
            }
        }
    }

    /**
     * 本局作战难度（easy/normal/hard/hell）：大厅 → 难度选择页注入，
     * EnemyBase/BossController 的 _applyDifficulty 读取 statMult 缩放非移速数值；
     * 测试房间不注入（undefined = 表内原值），简单难度另带 Boss 技能削减。
     */
    _difficulty?: DifficultyDef;

    /** v5：所选全局章号（1~30，图内章节页注入）。默认第 1 章。 */
    private _selectedChapter = 1;
    /** v5：当前浏览的图号（选图页点入后由章节页消费）。 */
    private _selectedMap = 1;
    /** v4：通关结算折算的核心币（20% 封顶 80，chapterClear 面板显示用）。 */
    private _coinsEarned = 0;
    /** v3：本局剩余金币是否已按 200:1 结算入核心币（一局只结算一次）。 */
    private _goldSettled = false;
    /** v3「四叶虫草」：全掉落率 ×2 的剩余时长（_updatePlaying 递减）。 */
    private _dropLuckTimer = 0;
    /** v3「混沌棱镜」：下局商店首次开页必含 1 张彩色卡（开局消耗型充能）。 */
    private _prismGuarantee = false;
    /** v4：本局已掉过装备的波次（镜像军队 ×2 Boss 同波只掉一件；无尽换波再掉）。 */
    private _bossEquipDropWave = -1;

    // ── lifecycle ─────────────────────────────────────────────

    onLoad() {
        GameManager.inst = this;
        prioritizeStartupArt('title_screen');
        // 关卡难度系数覆盖（测试房调试保存的逐关比例）：启动即载入，
        // 正式局的 EnemyBase/WaveManager/金币乘率读取点统一走 tuned* 版本。
        loadTuning();
        // 全面屏横屏铺满：宽于16:9的屏用FIXED_HEIGHT横向延展（无左右黑边），
        // 更方的屏回退SHOW_ALL保高留边，不能裁掉HUD/技能区。
        applyScreenPolicy();
        this._initLayers();
        this._initSystems();
        // 旧单档案（hexblast_profile_v1）一次性迁移进 1 号存档槽
        SaveSystem.migrateLegacyProfile();
        this._initUI();
        this._initFloatTextPool();
        // Cocos 的 Web 构建会把 `[...set]` 降级成 `[].concat(set)`，导致 Set
        // 本身被当成单个资源 key。显式使用 Array.from 保证构建产物仍是字符串数组。
        preloadArt(Array.from(new Set(Object.keys(EFFECT_ANIMATIONS).map(key => EFFECT_ANIMATIONS[key].sheet))));
        // 亡灵法师技能专属贴图（2026-10-10 入库）：腐雾地面雾 / 天灾冲击波 / 骸骨仆从
        preloadArt(['fx_rot_fog', 'fx_plague_wave', 'unit_skeleton']);
        // 2026-10-30 改动点：登录页已移除，启动直接进首页。原「进登录页 + token
        // 自动登录（AccountService.resume）+ 服务器档案逐槽合并」整段删除——
        // 跨设备存档交由 Steam 云同步本地 3 槽档案。
        this._setState('menu');
        loadArtSprite('title_screen', () => {
            if (this.isValid) this._audio.preloadAll();
        });
        loadUIFont(this.node);

    }

    update(rawDt: number) {
        this._touchUI.refreshRotateHint();
        const dt = Math.min(rawDt, DT_MAX);
        this._visualTime += dt;
        this._visualDt = dt;
        this._audio.update(dt);
        // 新手引导步进（大厅段/战斗段共用，状态机内部自判条件）
        this._updateTutorial(dt);

        // Hit-stop pauses combat simulation, but movement/input must stay responsive.
        if (this._hitStop.active) {
            this._hitStop.update(rawDt);
            if (this._inCombat() && this._player?.alive) {
                this._player.tickMovement(dt, this._input, this);
                this.achievementTracker?.recordMovement(this._player);
                if (this._input.justPressed('Escape')) this._pauseCombat();
                if (this._input.isKeyMPressed()) this._openStats();
            }
            this._renderFrame();
            return;
        }

        if (this._inCombat()) {
            this._updatePlaying(dt);
        } else if (this.state === 'stats') {
            // 再按一次 M（或 Esc）从详情面板返回战斗；Esc 直接回战斗而不是
            // 进暂停菜单，避免"面板→菜单"两层套娃。测试房间打开的详情面板同样回到测试房间。
            if (this._input.isKeyMPressed() || this._input.justPressed('Escape')) {
                this._setState(this._pauseReturn);
            }
        }

        this._renderFrame();
    }

    // ── init helpers ──────────────────────────────────────────

    private _initLayers() {
        // 全面屏可见宽度可能>1280：容器层按可见宽铺满，游戏世界仍以1280居中
        const visW = visibleDesignWidth();
        // BgLayer 最先创建：宽屏延伸仅作装饰，中央 1280px 底图与碰撞坐标一一对应。
        this._bgLayer = new Node('BgLayer');
        this._bgLayer.setParent(this.node);
        this._bgLayer.addComponent(UITransform).setContentSize(visW, CANVAS_H);
        const fillLeft = new Node('BgFillLeft'); fillLeft.setParent(this._bgLayer);
        fillLeft.setPosition(new Vec3(-CANVAS_W, 0, 0));
        fillLeft.setScale(new Vec3(-1, 1, 1));
        fillLeft.addComponent(UITransform).setContentSize(CANVAS_W, CANVAS_H);
        this._bgFillLeft = fillLeft.addComponent(Sprite);
        this._bgFillLeft.sizeMode = Sprite.SizeMode.CUSTOM;
        this._bgFillLeft.trim = false;
        const fillRight = new Node('BgFillRight'); fillRight.setParent(this._bgLayer);
        fillRight.setPosition(new Vec3(CANVAS_W, 0, 0));
        fillRight.setScale(new Vec3(-1, 1, 1));
        fillRight.addComponent(UITransform).setContentSize(CANVAS_W, CANVAS_H);
        this._bgFillRight = fillRight.addComponent(Sprite);
        this._bgFillRight.sizeMode = Sprite.SizeMode.CUSTOM;
        this._bgFillRight.trim = false;
        const world = new Node('BgWorld'); world.setParent(this._bgLayer);
        world.addComponent(UITransform).setContentSize(CANVAS_W, CANVAS_H);
        this._bgSprite = world.addComponent(Sprite);
        // 固定 CUSTOM 尺寸，异步加载后仍与世界 1280×720 坐标对齐。
        this._bgSprite.sizeMode = Sprite.SizeMode.CUSTOM;
        this._bgSprite.trim = false;

        // 中性色罩放在背景图之上、所有战斗实体之下。按章节调整强度，压低
        // 高饱和裂纹/网格/电路的视觉竞争，同时保留边缘环境主题。
        const bgTone = new Node('BgTone');
        bgTone.setParent(this._bgLayer);
        bgTone.addComponent(UITransform).setContentSize(visW, CANVAS_H);
        this._bgToneGfx = bgTone.addComponent(Graphics);

        this._arenaLayer = new Node('ArenaLayer');
        this._arenaLayer.setParent(this.node);
        this._arenaLayer.addComponent(UITransform).setContentSize(CANVAS_W, CANVAS_H);
        this._arenaGfx = this._arenaLayer.addComponent(Graphics);

        // GroundFxLayer — 地面领域特效（腐雾等）：位于残骸之上、实体之下。
        // 不能直接挂 _arenaLayer：_drawArenaProps 重画场地会 destroy 其全部子节点，
        // 池节点会被连坐销毁（acquire 出僵尸节点，getComponent 即崩）。
        this._groundFxLayer = new Node('GroundFxLayer');
        this._groundFxLayer.setParent(this.node);
        this._groundFxLayer.addComponent(UITransform).setContentSize(CANVAS_W, CANVAS_H);

        // GameLayer — entity graphics
        this._gameLayer = new Node('GameLayer');
        this._gameLayer.setParent(this.node);
        this._gameGfx = this._gameLayer.addComponent(Graphics);
        this._gameLayer.addComponent(UITransform)
            .setContentSize(CANVAS_W, CANVAS_H);
        this._coinPool = new SpriteNodePool(this._gameLayer, 80, 'GoldCoin', [30, 30]);
        this._lootPool = new SpriteNodePool(this._gameLayer, 128, 'LootItem', [38, 38]);
        // 在所有角色/弹体之前创建，范围特效不会覆盖英雄身体。
        this._groundFxPool = new SpriteNodePool(this._gameLayer, 40, 'GroundFx', [64, 64]);
        this._turretBasePool = new SpriteNodePool(this._gameLayer, 24, 'TurretBase', [52, 52]);
        this._turretBarrelPool = new SpriteNodePool(this._gameLayer, 24, 'TurretBarrel', [72, 48]);
        this._summonArtPool = new SpriteNodePool(this._gameLayer, 24, 'SummonArt', [82, 82]);
        // 地面特效池：GroundFxLayer（残骸之上、实体之下），
        // 领域型贴图（腐雾）在这里渲染，保证不遮角色/怪物本体。
        this._groundArtPool = new SpriteNodePool(this._groundFxLayer, 8, 'GroundArt', [64, 64]);

        // ParticleLayer — on top of entities
        this._particleLayer = new Node('ParticleLayer');
        this._particleLayer.setParent(this.node);
        this._particleGfx = this._particleLayer.addComponent(Graphics);
        this._particleLayer.addComponent(UITransform)
            .setContentSize(CANVAS_W, CANVAS_H);

        // One-shot art FX pool — parented under ParticleLayer so FX draw above
        // entities/HP bars but its own nodes are toggled active/inactive rather
        // than reallocated per explosion/heal/poison/etc.
        this._fxPool = new SpriteNodePool(this._particleLayer, 24, 'Fx', [64, 64]);
        this._contactFxPool = new SpriteNodePool(this._particleLayer, 3, 'PlayerContactFx', [64, 64]);
        this._enemyArtPool = new SpriteNodePool(this._gameLayer, 220, 'EnemyArt', [48, 48]);

        // BlindLayer — 滑稽猴恶作剧·致盲：周围视野暗下去（玩家周围300码保持
        // 清晰，向外径向渐暗至近乎全黑，随玩家移动）。用同心粗描边圆环实现，
        // 不用引擎反向模板遮罩——该方案在 3.8.8 实机会渲染成盖住英雄的白色
        // 圆盘。放在 UILayer 之下，HUD/虚拟摇杆保持可读。
        const blind = new Node('BlindLayer');
        blind.setParent(this.node);
        blind.addComponent(UITransform).setContentSize(CANVAS_W, CANVAS_H);
        this._blindNode = blind;
        this._blindGfx = blind.addComponent(Graphics);
        blind.active = false;

        // UILayer — HUD and panels
        this._uiLayer = new Node('UILayer');
        this._uiLayer.setParent(this.node);
        this._uiLayer.addComponent(UITransform)
            .setContentSize(CANVAS_W, CANVAS_H);
    }

    private _initSystems() {
        this._input     = this.node.addComponent(InputManager);
        this._shake     = new ScreenShake();
        this._hitStop   = new HitStop();
        this._floatText = new FloatingText();
        this._particles = new ParticleManager();
        this._audio     = new AudioManager(this.node, false);
        this._economy   = new Economy();
        this._economy.dropPlacement = (x, y) => safeArenaPoint(this._arena, x, y, 14);
        // _gameLayer already exists here — _initLayers() runs before _initSystems() in onLoad() —
        // so pooled bullets can get their permanent Sprite nodes parented immediately.
        this._bullets   = new BulletPool(512, this._gameLayer); // 2026-11-09 卡顿排查：256在弹幕高峰(凯尔R30发+普攻流+Boss弹幕)会耗尽，池外 new Node 同帧新建数十节点导致掉帧
        this._augMgr    = new AugmentManager();
        this._waveMgr   = new WaveManager();

        // Wire WaveManager callbacks
        // x/y 为该批次共享的边缘出生锚点（成批刷怪），缺省时回退随机边缘
        this._waveMgr.onSpawnEnemy  = (type, x, y)  => this.spawnEnemy(type, x, y);
        this._waveMgr.onWaveCleared = ()       => this._onWaveCleared();
    }

    private _initUI() {
        const ul = this._uiLayer;

        const hudNode = new Node('HUD'); hudNode.setParent(ul);
        this._hud = hudNode.addComponent(HUD);

        const augNode = new Node('AugSelect'); augNode.setParent(ul);
        this._augUI = augNode.addComponent(AugSelectUI);

        const shopNode = new Node('Shop'); shopNode.setParent(ul);
        this._shopUI = shopNode.addComponent(ShopUI);

        const statsNode = new Node('Stats'); statsNode.setParent(ul);
        this._statsUI = statsNode.addComponent(StatsPanel);
        this._statsUI.onClose = () => this._setState(this._pauseReturn);

        const smNode = new Node('ScreenMgr'); smNode.setParent(ul);
        this._screenMgr = smNode.addComponent(ScreenManager);

        const testNode = new Node('TestRoom'); testNode.setParent(ul);
        this._testUI = testNode.addComponent(TestRoomUI);

        // 第一局实战引导：遮罩聚光层（各页面分步）+ 顶部提示条（行动门/战斗段）
        this._guideMask = new GuideMask(ul, {
            onNext: () => this._advanceGuideTour(),
            onSkip: () => this._finishTutorial(),
            onButtonSfx: () => this._audio.playSfx('button'),
        });
        this._tutorialHints = new TutorialHints(ul, {
            onSkip: () => this._finishTutorial(),
            onButtonSfx: () => this._audio.playSfx('button'),
        });

        // 移动端虚拟操控：摇杆/技能按钮写入 InputManager，右上角按钮回调这里。
        // 触屏设备上 HUD 右下技能环与技能按钮重叠，改由触摸按钮展示冷却。
        const touchNode = new Node('TouchControls'); touchNode.setParent(ul);
        this._touchUI = touchNode.addComponent(TouchControls);
        this._touchUI.setInput(this._input);
        this._touchUI.setPlayerGetter(() => this._player);
        // 属性面板打开期间点暂停同样只是返回战斗，避免 _pauseReturn 被改写成
        // playing（测试房间开面板时误回 playing 会错误启动波次调度）
        this._touchUI.onPausePressed = () => {
            if (this.state === 'stats') { this._setState(this._pauseReturn); return; }
            this._pauseCombat();
        };
        // 属性按钮做成开关：面板开着时再点直接回到战斗（触屏端没有 M/Esc）
        this._touchUI.onStatsPressed = () => {
            if (this.state === 'stats') this._setState(this._pauseReturn);
            else this._openStats();
        };
        this._touchUI.onButtonSfx = () => this._audio.playSfx('button');
        this._hud.setSkillRingsVisible(!sys.hasFeature(sys.Feature.INPUT_TOUCH));
        // 全屏/旋转/窗口尺寸变化后：TouchControls 重设适配策略并重排边缘控件，
        // 这里跟着把战斗背景与调色层铺满新的可见宽度；同时强制刷新全部 Label——
        // 最大化/还原窗口后字形纹理会停留在旧缩放（用户反馈"字体不跟着刷新"），
        // resize 是多步视口变化，分三档延迟重刷。
        this._touchUI.onViewResized = () => {
            this._fitBackgroundToVisible();
            this._hud.fitToVisible();
            this._screenMgr.fitToVisible();
            this._statsUI.fitToVisible();
            this._augUI.fitToVisible();
            this._shopUI.fitToVisible();
            this._testUI.fitToVisible();
            this._refreshLabelsAfterResize();
        };

        // Wire screen callbacks
        // 2026-10-20 流程改版：首页「开始游戏」直达作战大厅（档案选择挪进大厅，
        // 存档页降级为大厅内的「切换档案」列表——选定/返回都回大厅）。
        this._screenMgr.onPlayPressed     = () => {
            this._setState('lobby');
            this._maybeStartLobbyTutorial();
        };
        this._screenMgr.onSaveSelectBack  = () => this._setState('lobby');
        this._screenMgr.onSlotPicked      = (slot) => {
            SaveSystem.selectSlot(slot);
            this._setState('lobby');
        };
        this._screenMgr.onSwitchSave      = () => this._setState('saveSelect');
        this._screenMgr.onLobbyPortal     = () => this._setState('mapSelect');
        this._screenMgr.onLobbyBack       = () => this._setState('menu');
        // v5：选图（6 图）→ 图内章节（5 章）→ 难度选择 → 英雄选择 → 开战。
        this._screenMgr.onMapPicked        = (mapId) => {
            this._selectedMap = mapId;
            this._setState('chapterSelect');
        };
        this._screenMgr.onMapBack          = () => this._setState('lobby');
        this._screenMgr.onChapterPicked    = (chapterId) => {
            this._selectedChapter = chapterId;
            this._setState('difficultySelect');
        };
        this._screenMgr.onChapterBack      = () => this._setState('mapSelect');
        this._screenMgr.onQueryChapterUnlock = () => SaveSystem.unlockedChapterCount();
        this._screenMgr.onQueryActiveMap    = () => this._selectedMap;
        this._screenMgr.onDifficultyPicked = (d) => {
            this._difficulty = d;
            this._screenMgr.setRunDifficulty(d);
            this._setState('charSelect');
        };
        this._screenMgr.onDifficultyBack  = () => this._setState('lobby');
        this._screenMgr.onCharSelectBack  = () => this._setState('lobby');
        this._screenMgr.onTestRoomPressed = () => this._startTestRoom();
        this._screenMgr.onCharSelected    = (c) => this._startGame(c);
        this._screenMgr.onRestartPressed  = () => this._restartGame();
        // 对局内退出：正式局回存档大厅（保留当前存档会话），测试房回首页
        this._screenMgr.onMainMenuPressed = () => {
            this._clearRunEntities();
            this._setState(this._pauseReturn === 'testRoom' ? 'menu' : 'lobby');
        };
        this._screenMgr.onContinuePressed = () => this._continueAfterChapter();
        this._screenMgr.onResumePressed   = () => this._setState(this._pauseReturn);
        // 设置页音量：读取实时值；拖动滑杆即时应用并持久化（独立于存档槽）
        this._screenMgr.getAudioVolumes = () => ({ bgm: this._audio.bgmVolume, sfx: this._audio.sfxVolume });
        this._screenMgr.onAudioVolumesChanged = (bgm, sfx) => {
            this._audio.bgmVolume = bgm;
            this._audio.sfxVolume = sfx;
            AudioManager.saveAudioSettings(bgm, sfx);
        };
        this._screenMgr.onButtonSfx       = () => {
            this._audio.resume();
            this._audio.playSfx('button');
        };
        this._augUI.onButtonSfx  = () => this._audio.playSfx('button');
        this._augUI.onPickSfx    = () => this._audio.playSfx('augment_pick');
        this._shopUI.onButtonSfx = () => this._audio.playSfx('button');
        this._shopUI.onBuySfx    = () => this._audio.playSfx('buy');
        this._testUI.onButtonSfx      = () => this._audio.playSfx('button');
        this._testUI.onSpawnUnit      = (id, count) => this.spawnTestUnit(id, count);
        this._testUI.onToggleVisualGuides = on => { this._testVisualGuides = on; };
        this._testUI.onClear          = () => this.clearTestField();
        this._testUI.onToggleInvincible = (on) => this.setPlayerInvincible(on);
        this._testUI.onToggleCeasefire  = (on) => this.setTestCeasefire(on);
        this._testUI.onSelectHero     = (id) => this.selectTestHero(id);
        this._testUI.onGetHero        = () => this._char?.id ?? CHARS[0]!.id;
        this._testUI.onGrantAugment   = (hexId) => this.grantTestAugment(hexId);
        this._testUI.onGetAugments    = () => this.getTestAugments();
        // 英雄强化池编辑即时生效：当前测试房的英雄被改动时同步本局过滤
        this._testUI.onHeroPoolChanged = (heroId) => {
            if (this._char?.id === heroId) this._augMgr.heroPoolFilter = heroPoolFilterOf(heroId);
        };
        this._testUI.onAdvanceBossPhase = () => this.advanceTestBossPhase();
        this._testUI.onCycleChapter   = () => this.cycleTestChapter();
        this._testUI.onToggleTargetPause = (on) => this.setTestTargetPaused(on);
        this._testUI.onToggleNoCd = (on) => this.setTestNoCd(on);
        this._testUI.onSetTestMult = (kind, value) => this.setTestMult(kind, value);
        this._testUI.onSetTestChapter = (ch) => this.setTestChapter(ch);
        this._testUI.onGetTestChapter = () => this._chapter;
        this._testUI.onReturnMenu     = () => {
            this._clearRunEntities();
            this._setState('menu');
        };
        // 2026-10-30 改动点：原登录页回调接线（onLoginAction/onGuestMode）与
        // 存档落盘镜像上传（SaveSystem.onSlotSaved → AccountService.uploadSlot）已随登录体系移除。
    }

    // ── state machine ─────────────────────────────────────────

    /** playing 与 testRoom 都是"战斗模拟中"状态：渲染、HUD、主循环共用此判定。 */
    private _inCombat(): boolean {
        return this.state === 'playing' || this.state === 'testRoom';
    }

    private _setState(s: GameState) {
        this.state = s;
        this._screenMgr.hideAll();
        this._hud.node.active      = (s === 'playing' || s === 'testRoom');
        this._hud.setTestRoomMode(s === 'testRoom');
        // 虚拟操控在战斗与属性面板期间常驻：属性面板打开时触屏端靠右上按钮返回
        this._touchUI.node.active  = (s === 'playing' || s === 'testRoom' || s === 'stats');
        this._touchUI.setTestRoomMode(s === 'testRoom');
        this._touchUI.setStatsMode(s === 'stats');
        this._touchUI.refreshRotateHint();
        this._augUI.node.active    = false;
        this._shopUI.node.active   = false;
        this._statsUI.node.active  = false;
        this._testUI.node.active   = false;

        // 暂停与属性页是阅读界面；上一帧浮字会穿过面板标题。
        // 这里只清浮字，不销毁持续战斗特效。
        if (s === 'paused' || s === 'stats') {
            this._floatText?.clear();
            for (const label of this._floatLabels) label.active = false;
        }

        // 章节结束/结算页必须清空上一帧战斗残影。此前浮字、金币池和粒子只在
        // playing 中刷新，Boss 的 PHASE 提示会永久叠在章节通关标题上。
        if (s === 'chapterClear' || s === 'gameover' || s === 'menu' || s === 'charSelect'
            || s === 'saveSelect' || s === 'lobby' || s === 'difficultySelect' || s === 'mapSelect'
            || s === 'chapterSelect') {
            this._floatText?.clear();
            for (const label of this._floatLabels) label.active = false;
            for (const enemy of this._enemies) {
                if (enemy.node?.isValid) enemy.node.active = false;
            }
            this._particles?.clear();
            this._fxPool?.releaseAll(); this._contactFxPool?.releaseAll();
            this._coinPool?.releaseAll(); this._lootPool?.releaseAll(); this._lootRewards = [];
            this._bullets?.reset();
        }

        switch (s) {
            case 'menu':
                this._screenMgr.show('menu');
                this._audio.playBgm('title');
                break;
            case 'saveSelect':
                this._screenMgr.show('saveSelect');
                this._audio.playBgm('title');
                break;
            case 'lobby':
                this._screenMgr.show('lobby');
                this._audio.playBgm('title');
                break;
            case 'mapSelect':
                this._screenMgr.show('mapSelect');
                this._audio.playBgm('title');
                break;
            case 'chapterSelect':
                this._screenMgr.show('chapterSelect');
                this._audio.playBgm('title');
                break;
            case 'difficultySelect':
                this._screenMgr.show('difficultySelect');
                this._audio.playBgm('title');
                break;
            case 'charSelect':
                this._screenMgr.show('charSelect');
                this._audio.playBgm('title');
                break;
            case 'gameover':
                this._screenMgr.setRunReport('gameover', {
                    chapter: Math.min(TOTAL_CHAPTERS, this._chapter),
                    wave: this._waveMgr.templateWave(),
                    kills: this.kills,
                    maxCombo: this.maxCombo,
                    goldEarned: this._economy.earnedThisRun,
                    score: this.score,
                    finalChapter: this._chapter >= TOTAL_CHAPTERS,
                    // v3：阵亡结算也按 200:1 兑换剩余金币（副标题提示）
                    coinsEarned: this._settleGoldCoins(),
                    newAchievements: this._newAchievements,
                });
                this._screenMgr.show('gameover');
                this._audio.playBgm('title');
                break;
            case 'chapterClear':
                // v5：通关结算（一局一章）——显示用时/击杀/金币折算核心币
                this._screenMgr.setRunReport('chapterClear', {
                    chapter: Math.min(TOTAL_CHAPTERS, this._chapter),
                    wave: this._waveMgr.templateWave(),
                    kills: this.kills,
                    maxCombo: this.maxCombo,
                    goldEarned: this._economy.earnedThisRun,
                    score: this.score,
                    finalChapter: this._chapter >= TOTAL_CHAPTERS,
                    coinsEarned: this._coinsEarned,
                    newAchievements: this._newAchievements,
                });
                this._screenMgr.show('chapterClear');
                break;
            case 'paused':       this._screenMgr.show('pause');        break;
            case 'playing':
                this._audio.playBgm(this._boss ? 'boss' : this._chapterBgm());
                break;
            // 测试房间先播章节 BGM，Boss 生成后由 spawnEnemy 切到 boss BGM；
            // 从暂停恢复时 Boss 仍在场则继续播 boss BGM。
            // 工具条随 testRoom 状态常驻：_setState 顶部会统一隐藏所有面板，
            // 暂停/详情面板返回时若不在这里重新点亮，按钮会永久消失。
            case 'testRoom':
                this._audio.playBgm(this._boss ? 'boss' : this._chapterBgm());
                this._testUI.node.active = true;
                break;
            // 'shop' / 'augSelect' 面板不归 ScreenManager 管理，由调用方
            // 各自 show() 自己的 UI；这里只需确保上一个面板已被 hideAll() 清掉。
            // 'stats' 同理：StatsPanel 由 _openStats() 激活并填充数据。
            case 'shop':         this._audio.playBgm('shop');          break;
            case 'augSelect':    break;
            case 'stats':        break;
        }
    }

    /** 战斗内 Esc：进入暂停面板并记录返回状态（测试房间回测试房间，不回 playing）。 */
    private _pauseCombat() {
        this._pauseReturn = this.state === 'testRoom' ? 'testRoom' : 'playing';
        this._setState('paused');
    }

    private _chapterBgm(): BgmCue {
        return mapDef(mapOf(this._chapter)).bgmCue as BgmCue;
    }

    private _startGame(char: CharDef) {
        if (this.achievementTracker) this.achievementTracker.active = false;
        this._clearRunEntities();
        this._runId++;
        // 测试房调试开关不得泄漏进正式局（伤害/承伤/血量倍率与无CD全部复位）
        this._resetTestDebugSwitches();
        // 对局内「退出战斗」按会话来源分流：正式局回大厅、测试房回首页。
        // 开局即固定，避免沿用上一场测试房遗留的 'testRoom' 值。
        this._pauseReturn = 'playing';
        this._char    = char;
        // v5：一局一章——注入所选全局章号（1~30，1-based；章节页设置，默认第 1 章）
        this._chapter = Math.max(1, Math.min(TOTAL_CHAPTERS, this._selectedChapter));
        this._mutations = [];
        this._enemies   = [];
        this._turrets    = [];
        this._lifeClone = null;
        this._deathZones = [];
        this._enemyHazards = []; this._priestWalls = []; this._triuneNetworks = []; this._railSaws = [];
        this._docBossMechanics = []; this._docBossTargets = []; this._docPlayerTrail = [];
        this._iceZones   = [];
        this.score = 0; this.kills = 0; this.comboCount = 0; this.comboTimer = 0;
        this.bossKills = 0; this.maxCombo = 0; this._runRecorded = false;
        this.eliteKills = 0; this.miniBossKills = 0; this.clutchKills = 0;
        this.fastBossKills = 0; this.scavengerGrabs = 0; this.bossFightT = 0;
        this.damagedThisRun = false; this.goldSpentThisRun = false;
        this._newAchievements = [];
        this._mutationMods = {};
        this._augRefreshCount = 0;
        this._augOfferRefreshed = false;
        this._coinsEarned = 0;
        this._economy.reset();
        // v4 9.6 层1：击杀掉落产出硬上限（预算×1.25，防崩塌保险丝；
        // 测试房走 reset 后的 Infinity，不受限）；后台可调上限系数
        this._economy.killGoldCap = Math.round(
            2000 * tunedGoldStage(this._chapter) * difficultyGoldMult(this._difficulty?.id)
            * GameConfig.get('killGoldCapMult'));
        this._augMgr.reset();
        // 兑换台「战术扩容」：不屈徽记+熔火核心兑换过的档位，正式局开局即 6 格
        // （测试房不注入——单位数值要求精确等于表内数值）
        if (SaveSystem.isAugSlotExchanged()) this._augMgr.maxSlots = 6;
        // 每英雄专属强化池（测试房配置）：白名单外的卡本局不进刷新池
        this._augMgr.heroPoolFilter = heroPoolFilterOf(char.id);
        this._waveMgr.reset();
        // v4：难度数量倍率注入（简单 0.85 / 普通 1 / 困难 1.1 / 地狱 1.2）× 后台难度数量乘区
        this._waveMgr.countMult = (this._difficulty?.countMult ?? 1) * GameConfig.get('diffCountMult');
        this._bullets.reset();
        this._particles.clear();
        this._arena = EMPTY_ARENA;
        this._updateBgForChapter();

        // Create player
        const pNode = new Node('Player');
        pNode.setParent(this._gameLayer);
        this._player = pNode.addComponent(PlayerController);
        this._player.init(char.id, this);
        // v4 第 10 节：出战装备属性注入（跨局成长；数值上限控制在词条总成长 ~20%）
        const equips = SaveSystem.equippedItems();
        for (const eq of equips) applyEquipmentToStats(eq, this._player.stats);
        if (equips.some(e => e.affix === 'hp')) this._player.hp = this._player.stats.maxHp;
        const pendingSupply = SaveSystem.shopSupply();
        this.achievementTracker = new AchievementTracker({
            hero: char.id, chapter: this._chapter, difficulty: this._difficulty?.id ?? 'normal',
            equipment: equips.map(e => ({ ...e })), stats: SaveSystem.load().achievementStats,
            supply: !!(pendingSupply.gold || pendingSupply.draws || pendingSupply.shield),
        });
        this._achievementSaveAt = 0;
        bindAchievementGame(this);
        this._setState('playing');
        // WaveManager.reset() 已把 wave 归零，这里只需注入所选全局章号（1-based）
        this._waveMgr.chapter = this._chapter;
        this._bossEquipDropWave = -1;
        // v5：本章固定变异（提案 5.3 排期；随机变异池沿用 v4 逻辑）
        const node = chapterNode(this._chapter);
        this._mutations = [...node.mutations];
        for (const id of node.mutations) {
            const def = MUTATIONS.find(m => m.id === id);
            if (def) def.apply(this);
        }
        // v5 6.2：开局战备包（第 2 节点起）——起始金币直接入账，
        // N 次三选一连抽（复用 augSelect，不进战斗）抽完才开 W1
        const pack = node.starter;
        // 大厅商店战备补给（开局一次性消费并清零，只对购买后的下一局生效）：
        // 金币入账、护盾直接挂上、连抽并入战备包一起开
        const supply = SaveSystem.consumeShopSupply();
        if (supply.gold > 0) this._economy.addGold(supply.gold);
        if (supply.shield > 0) this._player.shield += supply.shield;
        if (pack.gold > 0) this._economy.addGold(pack.gold);
        // ── v3 掉落改版：Boss 专属被动 + 消耗型充能（开局一次性消费） ──
        this._goldSettled = false; this._dropLuckTimer = 0; this._prismGuarantee = false;
        if (SaveSystem.hasBossUnique('judge_core')) this._economy.addGold(50);       // 天罚核心
        if (SaveSystem.hasBossUnique('judge_plate')) this._player.shield += 15;      // 天罚装甲板
        // 变异图谱：金色海克斯权重 ×1.03（rarityWeights 出口乘区）
        this._augMgr.goldWeightMult = SaveSystem.hasBossUnique('core_atlas') ? 1.03 : 1;
        // 不屈徽记：本局首次阵亡以 30% 生命复活（onPlayerDeath 消费充能）
        (this._player as any).reviveCharge = SaveSystem.consumeMaterial('core_revive', 1) ? 1 : 0;
        // 无限核：下局海克斯商店 +3 次免费刷新（开强化页时并入 hex29 通道）
        this._augMgr.freeRefreshBonus = SaveSystem.consumeMaterial('core_refresh', 1) ? 3 : 0;
        // 混沌棱镜：商店首次开页必含 1 张彩色卡（_openAugSelect 消费标记）
        this._prismGuarantee = SaveSystem.consumeMaterial('core_prism', 1);
        // 暗影斗篷（5 碎片合成）：下局开局隐身 5 秒（复用实习刺客的隐身通道）
        if (SaveSystem.consumeMaterial('core_stealth', 1)) {
            this._player.applyBuff('intern_stealth', 5, {});
            this._floatText.spawn(this._player.x, this._player.y - 50, '暗影斗篷·隐身 5 秒', '#b48cff', 16, true);
        }
        // 元素瓶（元素提纯配方）：下局开局随机元素附武 60 秒
        if (SaveSystem.consumeMaterial('core_element', 1)) {
            const pick = ['drop_acid', 'drop_poison', 'drop_slowhit'][Math.floor(Math.random() * 3)];
            this._player.applyBuff(pick, 60, {});
            const label = pick === 'drop_acid' ? '酸蚀' : pick === 'drop_poison' ? '剧毒' : '减速';
            this._player.stats['dropAcid'] = pick === 'drop_acid';
            this._player.stats['dropPoison'] = pick === 'drop_poison';
            this._player.stats['dropSlow'] = pick === 'drop_slowhit';
            this._floatText.spawn(this._player.x, this._player.y - 50, `元素瓶·${label}附武 60 秒`, '#8ee06a', 16, true);
        }
        const packDraws = pack.draws + supply.draws;
        if (packDraws > 0) {
            this._openStarterPacks(packDraws);
        } else {
            this._waveMgr.startWave(this);
        }
    }

    /** 是否播放新手引导：设置开关开 + 本设备未播过（大厅入口判定）。 */
    private _shouldPlayTutorial(): boolean {
        return shouldAutoShowTutorial(defaultTutorialStorage());
    }

    // 2026-10-30 改动点：存档服务器「登录 + 逐槽合并同步」整段移除
    // （原 _handleLoginAction / _applyServerProfiles，见 docs/存档服务器提案-2026-10-20.md）——
    // 跨设备存档改由 Steam 云同步本地存档文件承载。

    /** 进入作战大厅时调用：命中引导条件且未开始 → 开大厅聚光引导。 */
    private _maybeStartLobbyTutorial(): void {
        if (this._tutorialStage !== 'none' || this.state !== 'lobby') return;
        if (!this._shouldPlayTutorial()) return;
        this._tutorialStage = 'lobby';
        this._tourIndex = 1;
        this._showGuideStep();
    }

    private _guideStepsForPage(): GuideStepDef[] {
        switch (this._tutorialStage) {
            case 'lobby': return lobbyGuideSteps();
            case 'map': return mapGuideSteps();
            case 'chapter': return chapterGuideSteps();
            case 'diff': return diffGuideSteps();
            case 'char': return charGuideSteps();
            default: return [];
        }
    }

    private _showGuideStep(): void {
        const steps = this._guideStepsForPage();
        if (!steps.length) { this._endGuideTour(); return; }
        this._guideMask?.showStep(steps, this._tourIndex);
    }

    /** 「下一步」：推进当前页聚光步；本页走完 → 收起遮罩，开"行动门"等玩家实操。 */
    private _advanceGuideTour(): void {
        const steps = this._guideStepsForPage();
        if (this._tourIndex < steps.length) {
            this._tourIndex++;
            this._showGuideStep();
            return;
        }
        this._endGuideTour();
    }

    /** 本页聚光步走完：按页面开对应的行动门（等玩家真的点到下一页）。 */
    private _endGuideTour(): void {
        this._guideMask?.hide();
        switch (this._tutorialStage) {
            case 'lobby':
                this._guideGate = 'mapSelect';
                this._tutorialHints?.showGate(tutorialHintPortal());
                break;
            case 'map':
                this._guideGate = 'chapterSelect';
                this._tutorialHints?.showGate('点击战区卡，进入章节列表');
                break;
            case 'chapter':
                this._guideGate = 'difficultySelect';
                this._tutorialHints?.showGate('点击章节卡，确定出战章节');
                break;
            case 'diff':
                this._guideGate = 'charSelect';
                this._tutorialHints?.showGate('点击难度卡，选定作战难度');
                break;
            case 'char':
                this._guideGate = 'playing';
                this._tutorialHints?.showGate('点「确认出战」，开战！');
                break;
            default:
                this._finishTutorial();
        }
    }

    /** 战斗段操作引导（移动 → 技能 → 击杀，条件达成打勾，超时放行）。 */
    private _startTutorialHints(): void {
        this._guideGate = null;
        this._tutorialHintStep = 'move';
        this._tutorialStepDone = false;
        this._tutorialHintTimer = 15;
        this._showTutorialStep();
    }

    private _showTutorialStep(): void {
        const touch = sys.hasFeature(sys.Feature.INPUT_TOUCH);
        const cur = this._tutorialHintStep === 'none' ? 'move' : this._tutorialHintStep;
        const idx = TUTORIAL_STEP_ORDER.indexOf(cur) + 1;
        const text = this._tutorialHintStep === 'move' ? tutorialHintMove(touch)
            : this._tutorialHintStep === 'skill' ? tutorialHintSkill(touch)
            : tutorialHintKill();
        this._tutorialHints?.showStep(Math.max(1, idx), TUTORIAL_STEP_ORDER.length, text, this._tutorialStepDone);
    }

    /** 战斗步进下一步（走完三步 = 整段引导完成）。 */
    private _advanceTutorialStep(): void {
        this._tutorialStepDone = false;
        const cur = this._tutorialHintStep === 'none' ? 'move' : this._tutorialHintStep;
        const i = TUTORIAL_STEP_ORDER.indexOf(cur);
        if (i < 0 || i >= TUTORIAL_STEP_ORDER.length - 1) { this._finishTutorial(); return; }
        this._tutorialHintStep = TUTORIAL_STEP_ORDER[i + 1];
        this._tutorialHintTimer = 20;
        this._showTutorialStep();
    }

    /** 整段引导结束：写设备完成标记 + 一次性奖励（完成或跳过同路径）。 */
    private _finishTutorial(): void {
        this._tutorialHintStep = 'none';
        this._tutorialStepDone = false;
        this._tutorialStage = 'none';
        this._guideGate = null;
        this._guideMask?.hide();
        this._tutorialHints?.hide();
        markTutorialDone(defaultTutorialStorage());
        if (!this._tutorialRewarded) {
            this._tutorialRewarded = true;
            SaveSystem.addCoreCoins(TUTORIAL_REWARD_COINS);
            this._floatText.spawn(CANVAS_W / 2, 190,
                `新手引导完成 · 核心币 ×${TUTORIAL_REWARD_COINS}`, '#7dffbe', 19, true);
        }
    }

    /**
     * 引导总驱动（update 每帧调用，不限状态）：
     * 聚光步由「下一步」按钮推进（此处只等门）；行动门 = 等玩家真的打开
     * 下一页（状态轮询）；战斗段 = 操作条件（移动/技能/击杀）。
     */
    private _updateTutorial(dt: number): void {
        if (this._tutorialStage === 'none') return;
        // 聚光步进行中：由下一步按钮推进，不做条件轮询
        if (this._guideMask && this._guideMask.showing && !this._guideGate) return;

        if (this._guideGate) {
            if (this.state === this._guideGate) {
                const gate = this._guideGate;
                this._guideGate = null;
                this._tutorialHints?.hide();
                if (gate === 'playing') {
                    this._tutorialStage = 'battle';
                    this._startTutorialHints();
                } else {
                    this._tutorialStage =
                        gate === 'mapSelect' ? 'map'
                        : gate === 'chapterSelect' ? 'chapter'
                        : gate === 'difficultySelect' ? 'diff'
                        : 'char';
                    this._tourIndex = 1;
                    this._showGuideStep();
                }
            }
            return;
        }

        // 战斗段操作步（move/skill/kill）
        if (this._tutorialStage === 'battle' && this._tutorialHintStep !== 'none') {
            this._tutorialHintTimer -= dt;
            if (this._tutorialStepDone) {
                if (this._tutorialHintTimer <= 0) this._advanceTutorialStep();
                return;
            }
            const input = this._input;
            let met = false;
            if (this._tutorialHintStep === 'move') met = input.moveX !== 0 || input.moveY !== 0;
            else if (this._tutorialHintStep === 'skill') met = input.isKeyQPressed?.() ?? false;
            else if (this._tutorialHintStep === 'kill') met = this.kills > 0;
            if (met) {
                this._tutorialStepDone = true;
                this._tutorialHintTimer = 0.7;
                this._showTutorialStep();
            } else if (this._tutorialHintTimer <= 0) {
                this._advanceTutorialStep();
            }
        }
    }

    /**
     * v4 2.3：开局战备包（2026-10-20 玩家定稿规则）——N 次免费刷新不扣金币，
     * 买卡照常花金币；顶部横幅实时显示剩余次数；「开始战斗」随时可点
     * （次数用完 / 金币不够 / 不想抽了，直接开战）。
     */
    private _openStarterPacks(draws: number): void {
        this._setState('augSelect');
        this._starterMode = true;
        this._augRefreshCount = 0;
        this._augOfferRefreshed = false;
        this._augMgr.freeRefreshes = draws;   // 免费刷新次数 = 战备连抽次数
        const options = this._augMgr.shopOptions(3, 1, {});
        this._augUI.show(
            options,
            this._buildAugShopCtx(() => {
                this._starterMode = false;
                this._setState('playing');
                this._waveMgr.startWave(this);
            }),
            true,
        );
    }

    /** Load & apply 地图背景（mapDef(mapOf(_chapter)).bgKey）onto _bgSprite（经 ArtRemap 解析）。 */
    private _updateBgForChapter() {
        const bgKey = mapDef(mapOf(this._chapter)).bgKey;
        if (!bgKey) return;
        applyArtSprite(this._bgSprite, bgKey);
        applyArtSprite(this._bgFillLeft, bgKey);
        applyArtSprite(this._bgFillRight, bgKey);
        // 只在进入新章节时抽布局；同章波次/窗口变化重画时维持原布局。
        const mapId = mapOf(this._chapter);
        if (this._arena.chapter !== mapId) {
            this._arena = randomArenaForChapter(mapId, Rng.int);
        }
        this._drawArenaProps();
        this._fitBackgroundToVisible();
    }

    /** 透明道具 Sprite 和碰撞体共用同一世界坐标，随实体层同步震屏。 */
    private _drawArenaProps(): void {
        const g = this._arenaGfx;
        if (!g) return;
        g.clear();
        for (const child of [...this._arenaLayer.children]) child.destroy();
        for (const prop of this._arena.obstacles) {
            const [x, y] = this._toLocal(prop.x, prop.y);
            g.fillColor = new Color(5, 12, 22, 70);
            g.ellipse(x, y - prop.h * 0.3, prop.w * 0.57, prop.h * 0.42); g.fill();
            const node = new Node(`Arena_${prop.id}`);
            node.setParent(this._arenaLayer);
            node.setPosition(x, y, 0);
            node.addComponent(UITransform).setContentSize(prop.visualW, prop.visualH);
            const sprite = node.addComponent(Sprite);
            sprite.sizeMode = Sprite.SizeMode.CUSTOM;
            sprite.trim = true;
            applyArtSprite(sprite, prop.artKey);
        }
        this._drawRightBoundaryRail(g);
        this._drawTopBoundaryRail(g);
    }

    private _arenaRailAccent(): Color {
        const accents = [
            new Color(152, 189, 198, 210), new Color(225, 151, 88, 210),
            new Color(105, 207, 187, 210), new Color(173, 129, 217, 210),
            new Color(120, 182, 195, 210), new Color(228, 148, 90, 210),
        ];
        return accents[this._arena.chapter - 1] ?? accents[0];
    }

    /** 宽屏镜像只作场外远景；用护栏标出右侧开放地面的真实碰撞边界。 */
    private _drawRightBoundaryRail(g: Graphics): void {
        const wall = this._arena.boundaries?.find(solid => solid.id === 'right-outer-wall');
        if (!wall) return;
        const railX = wall.x - wall.w / 2;
        const x = railX - CANVAS_W / 2;
        const edgesOnly: ArenaLayout = { ...this._arena, obstacles: [] };
        const accent = this._arenaRailAccent();
        const drawSegment = (top: number, bottom: number) => {
            if (bottom - top < 40) return;
            const localTop = CANVAS_H / 2 - top;
            const localBottom = CANVAS_H / 2 - bottom;
            g.strokeColor = new Color(9, 18, 29, 220);
            g.lineWidth = 11;
            g.moveTo(x, localTop); g.lineTo(x, localBottom); g.stroke();
            g.strokeColor = accent;
            g.lineWidth = 3;
            g.moveTo(x, localTop); g.lineTo(x, localBottom); g.stroke();
            for (let y = top; y <= bottom; y += 40) {
                const localY = CANVAS_H / 2 - y;
                g.fillColor = new Color(17, 31, 44, 235);
                g.rect(x - 9, localY - 6, 18, 12); g.fill();
                g.fillColor = accent;
                g.rect(x - 6, localY - 3, 12, 3); g.fill();
            }
        };
        let spanTop = -1;
        for (let y = 80; y <= 604; y += 4) {
            // 只给两侧实体建筑之间能站人的空档画护栏，避免线条穿过建筑。
            const open = y <= 600 && isArenaFree(edgesOnly, railX - 20, y, 16);
            if (open && spanTop < 0) spanTop = y;
            else if (!open && spanTop >= 0) {
                drawSegment(spanTop, y - 4);
                spanTop = -1;
            }
        }
    }

    /** 顶部中央是开放路面；护栏与画面边缘的碰撞位置重合，避开两侧建筑。 */
    private _drawTopBoundaryRail(g: Graphics): void {
        const wall = this._arena.boundaries?.find(solid => solid.id.startsWith('top-'));
        if (!wall) return;
        const railY = wall.y + wall.h / 2;
        const y = CANVAS_H / 2 - railY;
        const edgesOnly: ArenaLayout = { ...this._arena, obstacles: [] };
        // 路缘用间隔铺装与短警示漆标记，不再横贯战场绘制发光护栏。
        const drawSegment = (left: number, right: number) => {
            for (let x = left + 28; x + 48 < right; x += 120) {
                const lx = x - CANVAS_W / 2;
                g.fillColor = new Color(91, 106, 115, 155);
                g.fillRect(lx, y - 2, 48, 4);
                g.fillColor = new Color(185, 149, 83, 175);
                g.fillRect(lx + 16, y - 2, 16, 4);
            }
        };
        let spanLeft = -1;
        for (let x = 80; x <= 1200; x += 4) {
            const open = x < 1200 && isArenaFree(edgesOnly, x, railY + 20, 16);
            if (open && spanLeft < 0) spanLeft = x;
            else if (!open && spanLeft >= 0) {
                drawSegment(spanLeft, x - 4);
                spanLeft = -1;
            }
        }
    }

    /** 宽屏只扩展不可通行的调色层，中央世界底图保持 1280px。 */
    private _fitBackgroundToVisible() {
        const visW = visibleDesignWidth();
        this._bgLayer.getComponent(UITransform)!.setContentSize(visW, CANVAS_H);
        this._bgToneGfx.node.getComponent(UITransform)!.setContentSize(visW, CANVAS_H);
        this._applyBackgroundTone(mapOf(this._chapter) - 1);
    }

    /**
     * 窗口最大化/还原后强制刷新场景内全部 Label：
     * 字号 +1 再写回触发字形纹理重建，markForUpdateRenderData 提交重绘。
     * 视口变化分多帧完成（resizeWithBrowserSize → 设计分辨率 → 相机），
     * 按 0/200/450ms 三档重刷兜住所有中间态。
     */
    private _refreshLabelsAfterResize(): void {
        const scene = director.getScene();
        if (!scene) return;
        for (const delay of [0, 200, 450]) {
            setTimeout(() => {
                if (scene.isValid) refreshAllLabels(scene);
            }, delay);
        }
    }

    /** 亮度按 B 校准；小幅色温只用于图间统一，不压低可战斗中间调。入参为 0-based 图号。 */
    private _applyBackgroundTone(mapIndex: number) {
        const visW = visibleDesignWidth();
        const tones = [
            { tint: new Color(255, 255, 255, 255), overlay: new Color(22, 30, 42, 0), center: 0 },
            { tint: new Color(247, 250, 255, 255), overlay: new Color(20, 26, 32, 15), center: 5 },
            { tint: new Color(246, 255, 253, 255), overlay: new Color(18, 30, 34, 18), center: 6 },
            { tint: new Color(252, 246, 255, 255), overlay: new Color(22, 16, 30, 21), center: 7 },
            { tint: new Color(250, 250, 255, 255), overlay: new Color(22, 27, 36, 18), center: 6 },
            { tint: new Color(255, 250, 245, 255), overlay: new Color(32, 23, 22, 20), center: 7 },
        ];
        const tone = tones[Math.min(Math.max(0, mapIndex), tones.length - 1)];
        this._bgSprite.color = tone.tint;
        const g = this._bgToneGfx;
        g.clear();
        g.fillColor = tone.overlay;
        g.fillRect(-visW / 2, -CANVAS_H / 2, visW, CANVAS_H);
        // 中央是主要走位/弹幕区。用三层低透明度矩形逐级收拢，代替单块
        // 硬边遮罩：中心总压暗量不变，边缘主题装饰到战斗区之间过渡更自然。
        const bands = [
            { sx: 0.94, sy: 0.92, alpha: Math.round(tone.center * 0.24) },
            { sx: 0.86, sy: 0.84, alpha: Math.round(tone.center * 0.33) },
            { sx: 0.76, sy: 0.74, alpha: Math.round(tone.center * 0.43) },
        ];
        for (const band of bands) {
            g.fillColor = new Color(12, 18, 28, band.alpha);
            g.fillRect(
                -visW * band.sx / 2, -CANVAS_H * band.sy / 2,
                visW * band.sx, CANVAS_H * band.sy,
            );
        }
    }

    private _restartGame() {
        this._startGame(this._char ?? CHARS[0]!);
    }

    // ── test room ─────────────────────────────────────────────

    /**
     * 测试房间直接进图：空场地 + 玩家 + 底部工具条（沙盒，不写档案、
     * 不跑波次调度）。单位由工具条按 id 生成，见 UNIT_CATALOG。
     */
    private _startTestRoom() {
        if (this.achievementTracker) this.achievementTracker.active = false;
        this.achievementTracker = undefined;
        this._clearRunEntities();
        this._runId++;
        this._pauseReturn = 'testRoom';
        this._char    = this._char ?? CHARS[0];
        this._chapter = 1;
        this._mutations = [];
        this._enemies   = [];
        this._turrets    = [];
        this._lifeClone = null;
        this._deathZones = [];
        this._enemyHazards = []; this._priestWalls = []; this._triuneNetworks = []; this._railSaws = [];
        this._docBossMechanics = []; this._docBossTargets = []; this._docPlayerTrail = [];
        this._iceZones   = [];
        this._pillars = [];
        this._telegraphZones = [];
        this.score = 0; this.kills = 0; this.comboCount = 0; this.comboTimer = 0;
        this.bossKills = 0; this.maxCombo = 0; this._runRecorded = false;
        this.eliteKills = 0; this.miniBossKills = 0; this.clutchKills = 0;
        this.fastBossKills = 0; this.scavengerGrabs = 0; this.bossFightT = 0;
        this.damagedThisRun = false; this.goldSpentThisRun = false;
        // 清空无尽变异乘区：测试房间要求单位数值精确等于表内数值。
        // 难度乘区同理置空（不注入 _difficulty），Boss 技能也不削减。
        this._mutationMods = {};
        this._difficulty = undefined;
        this._economy.reset();
        this._augMgr.reset();
        // 每英雄专属强化池在测试房同样生效（本房即配置预览场；强制授予不走刷新，不受限）
        this._augMgr.heroPoolFilter = heroPoolFilterOf(this._char.id);
        this._waveMgr.reset();
        this._bullets.reset();
        this._particles.clear();
        this._arena = EMPTY_ARENA;
        this._updateBgForChapter();

        const pNode = new Node('Player');
        pNode.setParent(this._gameLayer);
        this._player = pNode.addComponent(PlayerController);
        this._player.init(this._char.id, this);
        this._player.resetCooldowns();

        this._setState('testRoom');
        // 复位工具条状态（无敌/数量/分类不跨房保留）；工具条点亮由 _setState('testRoom') 统一负责
        this._testInvincible = false;
        this._testTargetPaused = false;
        this._testVisualGuides = false;
        this.testCeasefire = false;
        this._resetTestDebugSwitches();
        this._testUI.resetState();
        this._floatText.spawn(CANVAS_W / 2, 200, '测试房间：点底部工具条生成单位', '#9adcff', 18, true);
    }

    /** 测试房间选择英雄：即使重复选择同一人也重建，用于一键重置技能冷却与战斗状态。 */
    selectTestHero(charId: string): void {
        if (this.state !== 'testRoom') return;
        const def = CHARS.find(c => c.id === charId) ?? CHARS[0];
        if (!def) return;
        if (this._player?.node?.isValid) {
            this._player.node.active = false;
            this._player.node.destroy();
        }
        const pNode = new Node('Player');
        pNode.setParent(this._gameLayer);
        const p = pNode.addComponent(PlayerController);
        p.init(def.id, this);
        p.resetCooldowns();
        p.godMode = this._testInvincible;
        p.x = CANVAS_W / 2;
        p.y = CANVAS_H / 2;
        p.applyBuff('switch_iframe', 2, { invincible: true });
        this._player = p;
        this._char = def;
        // 场上召唤物/分身持有旧玩家引用，切换后一律清空
        this._turrets = [];
        this._lifeClone = null;
        this._particles.hexActivate(CANVAS_W / 2, CANVAS_H / 2, def.color);
        this._floatText.spawn(CANVAS_W / 2, 200, `已切换英雄：${def.name}`, '#9adcff', 20, true);
        this._audio.playSfx('augment_pick');
    }

    /** 测试房间生成单位：id 见 UNIT_CATALOG，count 为生成数量（1~50）。 */
    spawnTestUnit(id: string, count: number): void {
        const n = Math.max(1, Math.min(50, count));
        for (let i = 0; i < n; i++) {
            const [sx, sy] = TEST_UNIT_SPAWN_SPOTS[i % TEST_UNIT_SPAWN_SPOTS.length];
            if (id.startsWith('boss_') && id !== 'boss_ch1' && id !== 'boss_ch2' && id !== 'boss_ch3' && id !== 'boss_ch4') {
                this.spawnEnemy('boss', sx, sy, id.slice('boss_'.length));
            } else if (id.startsWith('boss_ch')) {
                const ch = Number(id.slice('boss_ch'.length));
                this.spawnEnemy('boss', sx, sy, ch);
            } else if (id === 'squid') {
                // 深海鱿鱼与水柱/水分身共享 12 上限（工具条直出也不超发）
                if (this._testWaterCount() >= MAX_TEST_WATER_UNITS) break;
                this.spawnEnemy(id, sx, sy);
            } else {
                this.spawnEnemy(id, sx, sy);
            }
        }
        const entry = UNIT_CATALOG.find(u => u.id === id);
        this._floatText.spawn(CANVAS_W / 2, 200, `生成 ${entry?.label ?? id} ×${n}`, '#9adcff', 18, true);
        this._audio.playSfx('boss_roar', 0.4);
    }

    /** 测试房间清场：清敌人/弹幕/粒子/水柱/预告区/召唤物。 */
    clearTestField(): void {
        this._corpses.clear();
        for (const e of this._enemies) {
            if (e.node?.isValid) { e.node.active = false; e.node.destroy(); }
        }
        this._enemies = [];
        this._boss = undefined;
        this._pillars = [];
        this._telegraphZones = [];
        this._invGrid = undefined;
        this._missileZones = [];
        this._turrets = [];
        this._lifeClone = null;
        this._bullets?.reset();
        this._particles?.clear();
        this._economy?.clearDrops();
        this._enemyHazards = []; this._priestWalls = []; this._triuneNetworks = []; this._railSaws = [];
        this._docBossMechanics = []; this._docBossTargets = []; this._docPlayerTrail = [];
        this._floatText?.clear();
    }

    /** 测试房间无敌开关（工具条）。 */
    setPlayerInvincible(on: boolean): void {
        this._testInvincible = on;
        if (this._player) this._player.godMode = on;
    }

    /**
     * 困难模式兽潮（WaveManager 每 3 波触发一次）：屏幕边缘一圈怪物同时
     * 登场并向屏幕中心收拢（EnemyBase.tideConverge）。兽潮怪物全部强化：
     * 血量 +50%、护甲 +40、护盾 = 20% 最大生命。
     */
    spawnBeastTide(globalChapterId: number): void {
        // v5：入参为全局章号 1~30，池档位按图判断（图 4 起高级池）
        const mapId = mapOf(globalChapterId);
        const n = 8 + Math.min(5, mapId) * 2;   // 10~18 只
        const cx = CANVAS_W / 2, cy = PLAYFIELD_BOTTOM / 2;
        const radius = Math.max(CANVAS_W, PLAYFIELD_BOTTOM) * 0.62;
        const pool = mapId >= 4 ? ['golem', 'elite_grunt', 'grunt'] : ['grunt', 'shield', 'exploder'];
        for (let i = 0; i < n; i++) {
            const a = (i / n) * Math.PI * 2 + Rng.float(-0.08, 0.08);
            const x = clamp(cx + Math.cos(a) * radius, 24, CANVAS_W - 24);
            const y = clamp(cy + Math.sin(a) * radius, 24, PLAYFIELD_BOTTOM - 24);
            const e = this.spawnEnemy(Rng.pick(pool), x, y);
            if (!e) continue;
            e.maxHp = Math.round(e.maxHp * 1.5);               // 血量 +50%
            e.hp = e.maxHp;
            e.armor += 40;                                     // 护甲 +40
            e.shieldHp = Math.max(e.shieldHp, Math.round(e.maxHp * 0.2));   // 护盾 = 20% 血量
            e.maxShieldHp = Math.max(e.maxShieldHp, e.shieldHp);
            e.shieldActive = true;
            e.tideConverge = true;                             // 向屏幕中心收拢
        }
        this._floatText.spawn(CANVAS_W / 2, 150, '⚠ 兽潮来袭 ⚠', '#ff8844', 24, true);
        this._audio.playSfx('boss_roar', 0.6);
    }

    /** 受击钩子（PlayerController.takeDamage 调用）：海之霸主期间深海恐惧每次受击生成 20% 血量护盾。 */
    onPlayerHit(p: PlayerController, _game: GameManager): void {
        if (this.state !== 'testRoom' || !this._boss || this._boss.dead) return;
        if (this._boss.bossKind !== 'abyss' || !this._boss.abyssShieldMode) return;
        const gain = Math.round(this._boss.maxHp * 0.2);
        this._boss.maxShieldHp = Math.max(this._boss.maxShieldHp, gain);
        this._boss.shieldHp = Math.min(this._boss.maxShieldHp, this._boss.shieldHp + gain);
        this._boss.shieldActive = true;
        this._particles.shieldBlock(this._boss.x, this._boss.y, false);
        this._floatText.spawn(this._boss.x, this._boss.y - 70, `护盾 +${gain}`, '#66ccff', 16, true);
    }

    // ── 深海恐惧技能场景系统（水柱 / 冰冻预告区 / 水分身 / 召唤） ──

    /** 水体系召唤单位计数：水柱 + 水分身 + 深海鱿鱼（共享上限 MAX_TEST_WATER_UNITS）。 */
    private _testWaterCount(): number {
        let n = this._pillars.length;
        for (const t of this._turrets) if (t.kind === 'waterClone' && t.alive) n++;
        for (const e of this._enemies) if (e.type === 'squid' && !e.dead) n++;
        return n;
    }

    /** 海之霸主：在固定方位补齐水柱（每点 1 根、常驻不消失，最多 8 根），并挑一对「相对方向」水柱互射形成交叉夹角。 */
    startPillarStorm(boss: BossController): void {
        if (this.state !== 'testRoom') return;
        let waterCount = this._testWaterCount();
        for (let s = 0; s < PILLAR_SPOTS.length && waterCount < MAX_TEST_WATER_UNITS; s++) {
            // 水柱位置固定：已有水柱的方位点跳过，第二次使用只补齐空缺点
            if (this._pillars.some(z => z.spot === s)) continue;
            const [x, y] = PILLAR_SPOTS[s];
            this._pillars.push({ x, y, r: 30, spot: s, state: 'idle', flashT: 0, shootLeft: 0, shootCd: 0, pair: null, hitCd: 0 });
            waterCount++;
        }
        // 相对方向的对立水柱对：上↔下 / 左↔右 / 两条对角线（射击在战场中央交叉成夹角）
        const OPPOSITE_PAIRS: [number, number][] = [[0, 1], [2, 3], [4, 7], [5, 6]];
        const available = OPPOSITE_PAIRS.filter(([a, b]) =>
            this._pillars.some(z => z.spot === a) && this._pillars.some(z => z.spot === b));
        if (available.length === 0) return; // 场上没有可配对的对立水柱
        const alivePair = Rng.pick(available);
        const a = this._pillars.find(z => z.spot === alivePair[0])!;
        const b = this._pillars.find(z => z.spot === alivePair[1])!;
        a.state = 'flash'; a.flashT = 2; a.pair = b;
        b.state = 'flash'; b.flashT = 2; b.pair = a;
        this._abyssStormShots = 0;
        boss.abyssShieldMode = true;
        this._audio.playSfx('freeze');
        this._floatText.spawn(CANVAS_W / 2, 160, '海之霸主！', '#33ccff', 26, true);
    }

    /** 水柱推进：施法期间常驻（主人死亡时消散）；碰柱减速 20%；flash 2s 后进入 shoot，依次朝主角逐发水刺（6 发）。 */
    private _updatePillars(dt: number): void {
        if (this._pillars.length === 0) return;
        const p = this._player;
        for (const z of this._pillars) {
            // 玩家碰柱 → 减速 50%（2s 刷新冷却；射击中的水柱不判定）
            if (p && p.alive && z.hitCd <= 0 && z.state !== 'shoot' &&
                Vec.dist(z.x, z.y, p.x, p.y) < z.r + (p.radius ?? 16)) {
                z.hitCd = 1;
                p.applyBuff('pillar_slow', 2, { speed: 0.5 });
                this._particles.coldImpact(z.x, z.y);
            }
            z.hitCd = Math.max(0, z.hitCd - dt);

            if (z.state === 'flash') {
                // 闪烁 2s 后进入逐发射击
                z.flashT -= dt;
                if (z.flashT <= 0) {
                    z.state = 'shoot';
                    z.shootLeft = 6;
                    z.shootCd = 0;
                }
            } else if (z.state === 'shoot') {
                // 依次朝主角当前位置发射水刺（间隔 0.35s，伤害 = 玩家当前生命 5%）
                z.shootCd -= dt;
                if (z.shootCd <= 0) {
                    z.shootCd = 0.35;
                    z.shootLeft--;
                    const a = p ? Math.atan2(p.y - z.y, p.x - z.x) : 0;
                    const dmg = p && p.alive ? Math.max(1, p.hp * 0.05) : 1;
                    this._bullets.spawn({
                        x: z.x, y: z.y, vx: Math.cos(a) * 320, vy: Math.sin(a) * 320,
                        damage: dmg, radius: 9, color: '#66ddff',
                        owner: 'enemy', isEnemyBullet: true, hitSource: 'boss_abyss', enemyFx: 'water_spike', lifeTime: 2.5,
                        explodeOnExpire: true, // 水刺最后会爆炸：命中即炸，未命中在终点范围爆炸
                    });
                    this._particles.enemyBurst(z.x, z.y, 'water', 30);
                    this._audio.playSfx('freeze', 0.4);
                    // 6 发射完回 idle；对立两根都射完 → 关闭护盾模式
                    if (z.shootLeft <= 0) {
                        z.state = 'idle';
                        this._abyssStormShots++;
                        if (this._abyssStormShots >= 2 && this._boss?.bossKind === 'abyss') {
                            this._boss.abyssShieldMode = false;
                            this._abyssStormShots = 0;
                        }
                    }
                }
            }
        }
    }

    /** 在固定方位空缺处生成一道水柱（水分身冲锋失败 / 召唤鱿鱼无水柱时）；固定位置已满则不生成。 */
    spawnWaterPillar(): void {
        if (this.state !== 'testRoom' || this._testWaterCount() >= MAX_TEST_WATER_UNITS) return;
        if (this._pillars.length >= MAX_TEST_PILLARS) return;
        // 位置固定：找第一个空缺的方位点，不随机
        for (let s = 0; s < PILLAR_SPOTS.length; s++) {
            if (this._pillars.some(z => z.spot === s)) continue;
            const [x, y] = PILLAR_SPOTS[s];
            this._pillars.push({ x, y, r: 30, spot: s, state: 'idle', flashT: 0, shootLeft: 0, shootCd: 0, pair: null, hitCd: 0 });
            this._particles.coldImpact(x, y);
            return;
        }
    }

    /** 冰冻区域：释放 4 个互不重叠的预告区（拒绝采样保证间距），3s 闪烁后玩家在内则冰冻 1.5s。 */
    startTelegraphZones(boss: BossController): void {
        if (this.state !== 'testRoom') return;
        this._telegraphZones.length = 0;
        const zones = this._telegraphZones;
        const MIN_GAP = 200; // 区域半径90×2+余量，保证互不重叠
        for (let i = 0; i < 4; i++) {
            // 拒绝采样：最多尝试30次挑出与已有区域不重叠的位置；空间不足时宁可少放也不重叠
            let placed = false;
            for (let t = 0; t < 30; t++) {
                const x = Rng.float(120, CANVAS_W - 120);
                const y = Rng.float(110, PLAYFIELD_BOTTOM - 90);
                if (zones.every(z => Vec.dist(z.x, z.y, x, y) >= MIN_GAP)) {
                    zones.push({ x, y, r: 90, timer: 3 });
                    placed = true;
                    break;
                }
            }
            if (!placed) break;
        }
        this._floatText.spawn(CANVAS_W / 2, 160, '危险水域！', '#66ddff', 24, true);
        this._audio.playSfx('freeze', 0.6);
    }

    /** 冰冻预告区推进：到期时玩家在区内 → 冰冻 1.5s。 */
    private _updateTelegraphZones(dt: number): void {
        if (this._telegraphZones.length === 0) return;
        const p = this._player;
        for (let i = this._telegraphZones.length - 1; i >= 0; i--) {
            const z = this._telegraphZones[i];
            z.timer -= dt;
            if (z.timer <= 0) {
                this._telegraphZones.splice(i, 1);
                if (p && p.alive && !p.godMode &&
                    Vec.dist(z.x, z.y, p.x, p.y) < z.r + (p.radius ?? 16)) {
                    p.applyBuff('abyss_freeze', 1.5, { noMove: true });
                    this._particles.coldImpact(p.x, p.y);
                    this._audio.playSfx('freeze');
                    this._floatText.spawn(p.x, p.y - 50, '冰冻！', '#66ddff', 18, true);
                }
            }
        }
    }

    /** 测试房轮换六张地图场景，便于检查不同明暗与色相背景上的可读性。 */
    cycleTestChapter(): number {
        if (this.state !== 'testRoom') return this._chapter;
        // 图内固定取章 1（基础数值），只轮换图号
        this._chapter = globalChapter((mapOf(this._chapter) % MAP_COUNT) + 1, 1);
        this._updateBgForChapter();
        const safe = safeArenaPoint(this._arena, this._player.x, this._player.y, this._player.radius);
        this._player.x = safe.x;
        this._player.y = safe.y;
        if (!this._boss) this._audio.playBgm(this._chapterBgm());
        const map = mapDef(mapOf(this._chapter));
        this._floatText.spawn(CANVAS_W / 2, 200, `图${map.id} · ${map.name}`, '#9adcff', 17, true);
        return map.id;
    }

    /**
     * 测试房「关卡难度系数」调试：直接切到指定全局章号（1~30）。
     * 之后生成的单位/数量/金币都会按该关的基线 × 调试比例结算，
     * 便于逐关验证难度曲线；正式局章节不受影响。
     */
    setTestChapter(globalChapterId: number): number {
        if (this.state !== 'testRoom') return this._chapter;
        this._chapter = Math.min(TOTAL_CHAPTERS, Math.max(1, Math.round(globalChapterId)));
        this._updateBgForChapter();
        const safe = safeArenaPoint(this._arena, this._player.x, this._player.y, this._player.radius);
        this._player.x = safe.x;
        this._player.y = safe.y;
        if (!this._boss) this._audio.playBgm(this._chapterBgm());
        const map = mapDef(mapOf(this._chapter));
        this._floatText.spawn(CANVAS_W / 2, 200,
            `图${map.id}-${chapterInMap(this._chapter)} ${map.name}`, '#9adcff', 17, true);
        return this._chapter;
    }

    /** 静止靶模式只停掉测试房敌方AI，仍保留受击、碰撞、血条与玩家技能闭环。 */
    setTestTargetPaused(on: boolean): void {
        if (this.state !== 'testRoom') return;
        this._testTargetPaused = on;
        if (on) {
            this._bullets.reset();
            this._enemyHazards = [];
            this._docBossMechanics = [];
            this._docBossTargets = [];
            this._telegraphZones = [];
        }
    }

    setTestCeasefire(on: boolean): void {
        this.testCeasefire = on;
    }

    /** 数值调试开关全部复位（重进测试房 / 进正式局时调用，防倍率跨局泄漏）。 */
    private _resetTestDebugSwitches(): void {
        this.testNoCd = false;
        this.testPlayerDmgMult = 1;
        this.testEnemyDmgMult = 1;
        this.testEnemyHpMult = 1;
    }

    /** 测试房「数值调试」面板：无CD释放开关。 */
    setTestNoCd(on: boolean): void {
        this.testNoCd = on;
        if (on) this._player?.resetCooldowns?.();
    }

    /** 测试房「数值调试」面板：三路数值倍率（玩家伤害/敌方伤害/敌人血量）。 */
    setTestMult(kind: 'playerDmg' | 'enemyDmg' | 'enemyHp', value: number): void {
        if (kind === 'playerDmg') this.testPlayerDmgMult = value;
        else if (kind === 'enemyDmg') this.testEnemyDmgMult = value;
        else this.testEnemyHpMult = value;
    }

    /** 测试房验收工具：不改面板伤害，直接推进到66%/33%阶段门槛以观察完整Boss轮转。 */
    advanceTestBossPhase(): void {
        const boss = this._boss;
        if (!boss?.alive) {
            this._floatText.spawn(CANVAS_W / 2, 200, '请先生成一只首领', '#ffd080', 16, true);
            return;
        }
        if (boss.phase === 1) boss.hp = Math.min(boss.hp, boss.maxHp * 0.65);
        else if (boss.phase === 2) boss.hp = Math.min(boss.hp, boss.maxHp * 0.32);
        else {
            this._floatText.spawn(CANVAS_W / 2, 200, '首领已进入阶段 III', '#d9a6ff', 16, true);
            return;
        }
        this._floatText.spawn(CANVAS_W / 2, 245, '推进阶段：清理旧机制后留出1.2秒观察窗', '#d9a6ff', 16, true);
    }

    /**
     * 酸囊投手抛投入口：落点在飞行全程可见，测试房与未来正式波次共用。
     * opts.hitDamage 供 Boss 酸雨覆盖落地直伤（缺省 = 酸囊投手表值 4 点）。
     */
    spawnEnemyAcidHazard(fromX: number, fromY: number, targetX: number, targetY: number, opts?: { hitDamage?: number }): void {
        this._enemyHazards.push({
            kind: 'acid', fromX, fromY, x: targetX, y: targetY, r: 52,
            phase: 'telegraph', timer: 0.7, telegraphMax: 0.7, tickCd: 0,
            hitDamage: opts?.hitDamage,
        });
        this._audio.playSfx('skill_e', 0.35);
    }

    /** 焚芯咒仆：锁定玩家当前点，0.85秒后爆燃并留下1.5秒余烬。 */
    spawnEnemyEmberHazard(targetX: number, targetY: number): void {
        this._enemyHazards.push({
            kind: 'ember', fromX: targetX, fromY: targetY, x: targetX, y: targetY, r: 58,
            phase: 'telegraph', timer: 0.85, telegraphMax: 0.85, tickCd: 0,
        });
        this._audio.playSfx('skill_e', 0.32);
    }

    /**
     * 通用圈预警（敌人技能优化方案）：delay 秒渐亮后执行 onDone 并立即消失，
     * 不进入池化阶段；不传回调即为纯视觉预警圈（如石像鬼震地落点）。
     */
    spawnWarnCircle(x: number, y: number, r: number, delay: number, color = '#ff5544', onDone?: () => void): void {
        this._enemyHazards.push({
            kind: 'warn_circle', fromX: x, fromY: y, x, y, r,
            phase: 'telegraph', timer: delay, telegraphMax: delay, tickCd: 0,
            color, onDone,
        });
    }

    /** 通用线预警：从 (x,y) 沿 angle 方向长 length 的射线，delay 秒后执行 onDone 并消失（磁轨狙击等直线弹）。 */
    spawnWarnLine(x: number, y: number, angle: number, length: number, delay: number, color = '#ff9b46', onDone?: () => void): void {
        this._enemyHazards.push({
            kind: 'warn_line', fromX: x, fromY: y, x, y, r: 0,
            phase: 'telegraph', timer: delay, telegraphMax: delay, tickCd: 0,
            angle, length, color, onDone,
        });
    }

    /**
     * 通用环带预警：以 (x,y) 为心、半径 r、半宽 bandWidth 的环，delay 秒渐亮后执行 onDone
     * 并立即消失。环内与环外都安全——判定与预警同为环带，用于扩散冲击波类技能。
     */
    spawnWarnRing(x: number, y: number, r: number, bandWidth: number, delay: number, color = '#ff5544', onDone?: () => void): void {
        this._enemyHazards.push({
            kind: 'warn_ring', fromX: x, fromY: y, x, y, r,
            phase: 'telegraph', timer: delay, telegraphMax: delay, tickCd: 0,
            band: bandWidth, color, onDone,
        });
    }

    /** 铆链猎犬：两枚六角捕兽夹先预告0.8秒，再封锁路线5秒。 */
    spawnHoundTraps(x1: number, y1: number, x2: number, y2: number): void {
        for (const [x, y] of [[x1, y1], [x2, y2]]) {
            this._enemyHazards.push({
                kind: 'trap', fromX: x, fromY: y, x, y, r: 25,
                phase: 'telegraph', timer: 0.8, telegraphMax: 0.8, tickCd: 0,
            });
        }
        this._audio.playSfx('skill_e', 0.38);
    }

    /** 三相祭司焚相：三个预测点依次亮起，视觉计时与爆炸判定共用同一对象。 */
    spawnTriuneFireMarks(points: { x: number; y: number }[]): void {
        points.slice(0, 3).forEach((pt, i) => this._enemyHazards.push({
            kind: 'priest_fire', fromX: pt.x, fromY: pt.y, x: pt.x, y: pt.y, r: 50,
            phase: 'telegraph', timer: 0.85 + i * 0.32, telegraphMax: 0.85 + i * 0.32, tickCd: 0,
        }));
        this._audio.playSfx('skill_e', 0.38);
    }

    /** 三相祭司冻相：五条通道中随机保留两个相邻缺口，其余三段推进420px。 */
    spawnTriuneIceWall(side: 'left' | 'right'): void {
        const gapStart = Rng.int(0, 3);
        const sign = side === 'left' ? 1 : -1;
        for (let slot = 0; slot < 5; slot++) {
            if (slot === gapStart || slot === gapStart + 1) continue;
            const y = 92 + slot * ((PLAYFIELD_BOTTOM - 184) / 4);
            this._priestWalls.push({
                x: side === 'left' ? 26 : CANVAS_W - 26, y,
                vx: sign * 180, vy: 0, r: 22, halfH: 48,
                warn: 0.9, distance: 0, hit: false,
            });
        }
        this._audio.playSfx('freeze', 0.42);
    }

    /** 三相祭司雷相：三枚90HP导体是玩家子弹的真实目标；打破任意一枚即拆除全网。 */
    spawnTriuneConductors(centerX: number, centerY: number): void {
        const group: any = { activeIn: 1.2, timer: 7.2, hitCd: 0, dead: false, nodes: [] as any[] };
        for (let i = 0; i < 3; i++) {
            const a = -Math.PI / 2 + i * Math.PI * 2 / 3;
            const node: any = {
                x: clamp(centerX + Math.cos(a) * 88, 22, CANVAS_W - 22),
                y: clamp(centerY + Math.sin(a) * 88, 22, PLAYFIELD_BOTTOM - 22),
                radius: 16, hp: 90, maxHp: 90, alive: true,
                isElite: false, isBoss: false, frozen: 0,
            };
            node.takeDamage = (damage: number) => {
                if (!node.alive || group.dead) return 0;
                const dealt = Math.min(node.hp, Math.max(0, damage));
                node.hp -= dealt;
                if (node.hp <= 0) {
                    group.dead = true;
                    for (const n of group.nodes) n.alive = false;
                    this._economy.spawnDrop(node.x, node.y, 3);
                    this._particles.enemySignature('triune_priest', 'skill3', node.x, node.y);
                    this._floatText.spawn(node.x, node.y - 32, '电网瓦解！ +3', '#d8f7ff', 15, true);
                }
                return dealt;
            };
            node.takeTrueDamage = node.takeDamage;
            group.nodes.push(node);
        }
        this._triuneNetworks.push(group);
        this._audio.playSfx('lightning', 0.42);
    }

    /** 磁轨屠夫：两枚锯先完整显示固定椭圆轨道0.75秒，再相向绕行一周。 */
    spawnRailSaws(centerX: number, centerY: number): void {
        for (let i = 0; i < 2; i++) {
            this._railSaws.push({
                cx: centerX, cy: centerY, phase: i * Math.PI, dir: i === 0 ? 1 : -1,
                timer: 3.15, warn: 0.75, x: centerX, y: centerY, hitCd: 0,
            });
        }
        this._audio.playSfx('skill_q', 0.4);
    }

    isInsideRailSawOrbit(x: number, y: number): boolean {
        return this._railSaws.some(s => s.timer > 0 && s.warn <= 0 &&
            Math.abs(Math.hypot((x - s.cx) / 145, (y - s.cy) / 80) - 1) <= 0.28);
    }

    /** Player bullets include these stable objects, so conductors can be aimed, pierced and destroyed normally. */
    getEnemyMechanismTargets(): any[] {
        const out: any[] = [];
        for (const group of this._triuneNetworks) if (!group.dead) {
            for (const node of group.nodes) if (node.alive) out.push(node);
        }
        for (const node of this._docBossTargets) if (node.alive) out.push(node);
        return out;
    }

    docBossSkillBusy(boss: BossController): boolean {
        return this._docBossMechanics.some(m => m.boss === boss && m.timer > 0 && m.main !== false);
    }

    clearDocBossMechanics(boss?: BossController): void {
        for (const m of this._docBossMechanics) if (!boss || m.boss === boss) {
            if (m.boss) m.boss.invulnerable = false;
            for (const n of (m.nodes || [])) n.alive = false;
        }
        this._docBossMechanics = boss ? this._docBossMechanics.filter(m => m.boss !== boss) : [];
        this._docBossTargets = this._docBossTargets.filter(n => n.alive);
    }

    /** 可被玩家子弹正常锁定、穿透和摧毁的Boss机制物。 */
    private _makeDocBossTarget(x: number, y: number, hp: number, kind: string, onBreak?: (n: any) => void): any {
        const n: any = {
            x: clamp(x, 22, CANVAS_W - 22), y: clamp(y, 22, PLAYFIELD_BOTTOM - 22),
            radius: 18, hp, maxHp: hp, alive: true, kind,
            isElite: false, isBoss: false, frozen: 0,
        };
        n.takeDamage = (raw: number) => {
            if (!n.alive) return 0;
            const dealt = Math.min(n.hp, Math.max(0, raw));
            n.hp -= dealt;
            if (n.hp <= 0) {
                n.alive = false;
                const source = kind.indexOf('vespa') >= 0 ? 'boss_vespa'
                    : kind.indexOf('manyfold') >= 0 ? 'boss_manyfold' : 'boss_crucible_city';
                const skill = kind.indexOf('web') >= 0 || kind.indexOf('pole') >= 0 ? 'skill1'
                    : kind.indexOf('egg') >= 0 || kind.indexOf('billet') >= 0 ? 'skill4'
                    : kind.indexOf('shell') >= 0 || kind.indexOf('needle') >= 0 ? 'skill5' : 'skill3';
                this._particles.enemySignature(source, skill, n.x, n.y, 0, 0.75);
                onBreak?.(n);
            }
            return dealt;
        };
        n.takeTrueDamage = n.takeDamage;
        this._docBossTargets.push(n);
        return n;
    }

    /** 三只新大Boss的基础攻击，独立于五个主动技能。 */
    startDocBossBasic(kind: string, boss: BossController, player: PlayerController): void {
        const a = Math.atan2(player.y - boss.y, player.x - boss.x);
        if (kind === 'vespa') {
            // 双矛点刺：中线是可穿过的缝，两段各22伤。
            this._docBossMechanics.push({ kind: 'vespa_stab', boss, timer: 0.75, max: 0.75, angle: a, hits: 0, main: false });
        } else if (kind === 'crucible_city') {
            const lead = 34;
            this._docBossMechanics.push({ kind: 'crucible_mortar', boss, timer: 2.7, max: 2.7,
                x: clamp(player.x + Math.cos(a) * lead, 42, CANVAS_W - 42),
                y: clamp(player.y + Math.sin(a) * lead, 42, PLAYFIELD_BOTTOM - 42), fired: false, hitCd: 0, main: false });
        } else if (kind === 'manyfold') {
            for (const off of [-0.34, -0.18, 0.12, 0.24, 0.36]) {
                const aa = a + off;
                this.enemyBullets.push({ hitSource: boss.hitSource, x: boss.x, y: boss.y, vx: Math.cos(aa) * 260, vy: Math.sin(aa) * 260,
                    damage: 18, radius: 6, color: '#d8b8ff', life: 3, lifeTime: 3,
                    owner: 'enemy', isEnemyBullet: true, enemyFx: 'chaos', srcBossTag: 'doc_manyfold' });
            }
        }
    }

    /** 按文档序号0~4启动主动技能；状态与绘制共用同一对象，避免“只画不判”。 */
    startDocBossSkill(kind: string, skill: number, boss: BossController, player: PlayerController): void {
        const add = (m: any) => this._docBossMechanics.push({ boss, timer: 6, max: 6, main: true, ...m });
        if (kind === 'vespa') {
            if (skill === 0) {
                const nodes: any[] = [];
                for (let i = 0; i < 6; i++) {
                    const a = i * Math.PI / 3;
                    nodes.push(this._makeDocBossTarget(player.x + Math.cos(a) * 95, player.y + Math.sin(a) * 95, 100, 'vespa_web_pin', n => {
                        this._economy.spawnDrop(n.x, n.y, 3);
                    }));
                }
                add({ kind: 'vespa_web', timer: 6.9, max: 6.9, warn: 0.9, nodes, edgeCd: new Array(6).fill(0) });
            } else if (skill === 1) {
                const count = boss.phase === 1 ? 1 : 3;
                const points: any[] = [];
                for (let i = 0; i < count; i++) {
                    const x = i === 2 ? CANVAS_W / 2 + Math.cos(this._visualTime) * 70 : player.x + (i === 1 ? Math.cos(this._visualTime * 3) * 75 : 0);
                    const y = i === 2 ? PLAYFIELD_BOTTOM / 2 + Math.sin(this._visualTime) * 50 : player.y + (i === 1 ? Math.sin(this._visualTime * 3) * 55 : 0);
                    points.push({ x: clamp(x, 80, CANVAS_W - 80), y: clamp(y, 80, PLAYFIELD_BOTTOM - 80), at: 0.65 + i * 0.55, hit: false });
                }
                boss.invulnerable = true;
                add({ kind: 'vespa_jump', timer: 0.65 + count * 0.55 + 0.25, max: 0.65 + count * 0.55 + 0.25, elapsed: 0, points });
            } else if (skill === 2) {
                const drops: any[] = [];
                for (let i = 0; i < 12; i++) {
                    const center = i < 8 ? player : boss;
                    const ring = i < 8 ? 92 + (i % 2) * 54 : 72;
                    const a = i * 2.399 + 0.3;
                    drops.push({ x: clamp(center.x + Math.cos(a) * ring, 36, CANVAS_W - 36), y: clamp(center.y + Math.sin(a) * ring, 36, PLAYFIELD_BOTTOM - 36), hit: false });
                }
                add({ kind: 'vespa_rain', timer: 1.35, max: 1.35, drops });
            } else if (skill === 3) {
                const nodes: any[] = [];
                for (let i = 0; i < 3; i++) {
                    const a = -Math.PI / 2 + i * Math.PI * 2 / 3;
                    nodes.push(this._makeDocBossTarget(CANVAS_W / 2 + Math.cos(a) * 470, PLAYFIELD_BOTTOM / 2 + Math.sin(a) * 220, 180, 'vespa_egg', n => {
                        this._economy.spawnDrop(n.x, n.y, 8);
                        if (boss.alive) boss.hp = Math.max(1, boss.hp - boss.hp * 0.03);
                    }));
                }
                add({ kind: 'vespa_eggs', timer: 6, max: 6, nodes });
            } else {
                boss.x = boss.x < CANVAS_W / 2 ? CANVAS_W - 90 : 90;
                const node = this._makeDocBossTarget(player.x, player.y, 450, 'vespa_shell', n => {
                    // 大Boss免疫外部冰冻：毒爆取消的定身奖励走自身机制通道 mechanicFrozen
                    this._economy.spawnDrop(n.x, n.y, 15); boss.mechanicFrozen = Math.max(boss.mechanicFrozen, 2);
                    this._floatText.spawn(n.x, n.y - 35, '毒爆取消！ +15', '#b7ff74', 16, true);
                });
                add({ kind: 'vespa_shell', timer: 4, max: 4, nodes: [node], exploded: false });
            }
        } else if (kind === 'crucible_city') {
            if (skill === 0) {
                const nodes: any[] = [];
                const breakPole = (n: any) => {
                    this._economy.spawnDrop(n.x, n.y, 5);
                    for (const p of nodes) p.alive = false;
                };
                nodes.push(this._makeDocBossTarget(player.x - 150, player.y, 160, 'crucible_blue_pole', breakPole));
                nodes.push(this._makeDocBossTarget(player.x + 150, player.y, 160, 'crucible_pink_pole', breakPole));
                add({ kind: 'crucible_poles', timer: 6, max: 6, warn: 1, nodes, hitCd: 0 });
            } else if (skill === 1) {
                const lanes = [-170, 0, 170].map((off, i) => ({ vertical: i === 1, center: (i === 1 ? CANVAS_W / 2 : PLAYFIELD_BOTTOM / 2 + off), at: 1 + i * 0.55, hit: false }));
                add({ kind: 'crucible_pistons', timer: 3.4, max: 3.4, elapsed: 0, lanes });
            } else if (skill === 2) {
                const nodes: any[] = [];
                for (let i = 0; i < 4; i++) {
                    const a = Math.PI / 4 + i * Math.PI / 2;
                    nodes.push(this._makeDocBossTarget(CANVAS_W / 2 + Math.cos(a) * 540, PLAYFIELD_BOTTOM / 2 + Math.sin(a) * 260, 130, 'crucible_scrap', n => this._economy.spawnDrop(n.x, n.y, 6)));
                }
                add({ kind: 'crucible_scrap', timer: 4, max: 4, nodes });
            } else if (skill === 3) {
                const nodes: any[] = [];
                for (let row = 0; row < 2; row++) for (let slot = 0; slot < 6; slot++) {
                    if (slot === (row ? 1 : 2) || slot === (row ? 4 : 5)) continue;
                    const n = this._makeDocBossTarget(22, 82 + slot * 82, 220, 'crucible_billet');
                    // 两面错时钢坯墙从战场左侧外进入，每面墙保留两个清晰缺口。
                    n.x = -50 - row * 145; n.radius = 24; n.vx = 95; nodes.push(n);
                }
                add({ kind: 'crucible_billets', timer: 6, max: 6, nodes, hitCd: 0 });
            } else {
                boss.x = CANVAS_W / 2; boss.y = PLAYFIELD_BOTTOM / 2;
                add({ kind: 'crucible_backflow', timer: 6.2, max: 6.2, warn: 1.2, safeAngle: 0, hitCd: 0 });
            }
        } else if (kind === 'manyfold') {
            if (skill === 0) {
                const lines = [
                    { ax: 0, ay: 120, bx: CANVAS_W, by: PLAYFIELD_BOTTOM - 80, at: 1, hit: false },
                    { ax: 0, ay: PLAYFIELD_BOTTOM - 100, bx: CANVAS_W, by: 100, at: 1.5, hit: false },
                    { ax: CANVAS_W * 0.32, ay: 0, bx: CANVAS_W * 0.68, by: PLAYFIELD_BOTTOM, at: 2, hit: false },
                ];
                add({ kind: 'manyfold_lines', timer: 3, max: 3, elapsed: 0, lines });
            } else if (skill === 1) {
                const vertical = (Math.floor(this._visualTime) % 2) === 0;
                add({ kind: 'manyfold_mirror', timer: 1.1, max: 1.1, vertical, done: false,
                    px: player.x, py: player.y, bx: boss.x, by: boss.y });
            } else if (skill === 2) {
                let points = this._docPlayerTrail.map(p => ({ x: p.x, y: p.y }));
                const spread = points.length ? Math.hypot(points[0].x - points[points.length - 1].x, points[0].y - points[points.length - 1].y) : 0;
                if (spread < 35) points = Array.from({ length: 18 }, (_, i) => ({ x: player.x + Math.cos(i / 18 * Math.PI * 2) * 55, y: player.y + Math.sin(i / 18 * Math.PI * 2) * 55 }));
                add({ kind: 'manyfold_shadow', timer: 2.9, max: 2.9, warn: 0.9, points, cursor: 0, hit: false });
            } else if (skill === 3) {
                boss.x = CANVAS_W / 2; boss.y = PLAYFIELD_BOTTOM / 2;
                add({ kind: 'manyfold_sectors', timer: 4.3, max: 4.3, elapsed: 0, safe: 0, round: 0, hitRound: -1 });
            } else {
                const nodes: any[] = [];
                const placements = [
                    { x: 80, y: PLAYFIELD_BOTTOM / 2, edge: 'left' },
                    { x: CANVAS_W - 80, y: PLAYFIELD_BOTTOM / 2, edge: 'right' },
                    { x: 400, y: 58, edge: 'bottom' },
                    { x: 880, y: 58, edge: 'bottom' },
                    { x: 400, y: PLAYFIELD_BOTTOM - 58, edge: 'top' },
                    { x: 880, y: PLAYFIELD_BOTTOM - 58, edge: 'top' },
                ];
                for (const spec of placements) {
                    const n = this._makeDocBossTarget(spec.x, spec.y, 240, 'manyfold_needle', target => this._economy.spawnDrop(target.x, target.y, 8));
                    n.edge = spec.edge;
                    nodes.push(n);
                }
                add({ kind: 'manyfold_boundary', timer: 8, max: 8, nodes, hitCd: 0, pause: 0, lastDead: 0 });
            }
        }
        this._audio.playSfx('skill_r', 0.55);
    }

    private _docLineDistance(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
        const vx = bx - ax, vy = by - ay;
        const len2 = vx * vx + vy * vy || 1;
        const t = clamp(((px - ax) * vx + (py - ay) * vy) / len2, 0, 1);
        return Math.hypot(px - (ax + vx * t), py - (ay + vy * t));
    }

    /** 统一推进所有新大Boss机制：视觉计时、碰撞、可破坏物与阶段清理共享同一真值。 */
    private _updateDocBossMechanics(dt: number): void {
        const p = this._player;
        if (p?.alive) {
            this._docTrailSampleCd -= dt;
            if (this._docTrailSampleCd <= 0) {
                this._docTrailSampleCd = 0.10;
                this._docPlayerTrail.push({ x: p.x, y: p.y, age: 0 });
            }
            for (const q of this._docPlayerTrail) q.age += dt;
            this._docPlayerTrail = this._docPlayerTrail.filter(q => q.age <= 3.15);
        }
        for (let i = this._docBossMechanics.length - 1; i >= 0; i--) {
            const m = this._docBossMechanics[i];
            const boss: BossController = m.boss;
            const hurt = (damage: number, label?: string) => {
                if (!p?.alive) return;
                p.takeDamage(damage, this, { ignoreIframe: true, impact: { source: boss.hitSource, kind: m.kind, angle: Math.atan2(p.y - boss.y, p.x - boss.x) } });
                if (label && !p.godMode) this._floatText.spawn(p.x, p.y - 42, label, '#ffb37b', 14, true);
            };
            if (!boss?.alive) { for (const n of (m.nodes || [])) n.alive = false; this._docBossMechanics.splice(i, 1); continue; }
            m.timer -= dt;
            if (m.hitCd > 0) m.hitCd -= dt;

            if (m.kind === 'vespa_stab') {
                const elapsed = m.max - m.timer;
                const stage = elapsed >= 0.50 ? (elapsed < 0.75 ? 1 : 2) : 0;
                if (stage > m.hits) {
                    m.hits = stage;
                    const aa = m.angle + (stage === 1 ? -0.24 : 0.24);
                    if (Vec.dist(boss.x, boss.y, p.x, p.y) <= 150) {
                        const pa = Math.atan2(p.y - boss.y, p.x - boss.x);
                        if (Math.abs(Math.atan2(Math.sin(pa - aa), Math.cos(pa - aa))) < 0.25) hurt(22, '晶矛点刺');
                    }
                    this._particles.meleeSlash?.(boss.x, boss.y, aa, '#8dff65', 145, 1.25, boss.hitSource);
                }
            } else if (m.kind === 'crucible_mortar') {
                if (!m.fired && m.timer <= 2) {
                    m.fired = true;
                    if (Vec.dist(m.x, m.y, p.x, p.y) < 48 + p.radius) hurt(24, '铸渣迫击');
                    this._particles.explode(m.x, m.y, '#ff8b2c', 48);
                }
                if (m.fired && m.timer > 0 && Vec.dist(m.x, m.y, p.x, p.y) < 38 + p.radius && m.hitCd <= 0) {
                    m.hitCd = 0.8; hurt(4);
                }
            } else if (m.kind === 'vespa_web') {
                m.warn = Math.max(0, m.warn - dt);
                for (let e = 0; e < 6; e++) m.edgeCd[e] = Math.max(0, m.edgeCd[e] - dt);
                if (m.warn <= 0) for (let e = 0; e < 6; e++) {
                    const a = m.nodes[e], b = m.nodes[(e + 1) % 6];
                    if (!a.alive || !b.alive || m.edgeCd[e] > 0) continue;
                    if (this._docLineDistance(p.x, p.y, a.x, a.y, b.x, b.y) < p.radius + 5) {
                        m.edgeCd[e] = 1; hurt(8, '蛛网减速'); p.applyBuff?.('vespa_web_slow', 1.2, { speed: 0.7 });
                    }
                }
            } else if (m.kind === 'vespa_jump') {
                m.elapsed += dt;
                for (const pt of m.points) if (!pt.hit && m.elapsed >= pt.at) {
                    pt.hit = true; boss.x = pt.x; boss.y = pt.y;
                    this._particles.enemyBurst(pt.x, pt.y, 'acid', 76);
                    if (Vec.dist(pt.x, pt.y, p.x, p.y) < 76 + p.radius) hurt(30, '弹跳猎杀');
                    if (pt === m.points[m.points.length - 1] && m.points.length === 3) {
                        this._docBossMechanics.push({ kind: 'vespa_poison_pool', boss, timer: 4, max: 4, x: pt.x, y: pt.y, hitCd: 0, main: false });
                    }
                }
                if (m.timer <= 0) boss.invulnerable = false;
            } else if (m.kind === 'vespa_poison_pool') {
                if (Vec.dist(m.x, m.y, p.x, p.y) < 70 + p.radius && m.hitCd <= 0) {
                    m.hitCd = 1; hurt(3); p.applyDot?.(3, 1.2, '#72ff38');
                }
            } else if (m.kind === 'vespa_rain') {
                if (m.timer <= 0.25) for (const d of m.drops) if (!d.hit) {
                    d.hit = true; this._particles.enemyBurst(d.x, d.y, 'acid', 34);
                    if (Vec.dist(d.x, d.y, p.x, p.y) < 34 + p.radius) { hurt(18, '母囊毒雨'); p.applyDot?.(3, 4, '#72ff38'); }
                }
            } else if (m.kind === 'vespa_eggs') {
                if (m.timer <= 0) for (const n of m.nodes) if (n.alive) {
                    n.alive = false;
                    for (let k = 0; k < 3; k++) this.spawnEnemy('acid_sac', n.x + Math.cos(k * Math.PI * 2 / 3) * 34, n.y + Math.sin(k * Math.PI * 2 / 3) * 34);
                }
            } else if (m.kind === 'vespa_shell') {
                const n = m.nodes[0];
                if (m.timer <= 0 && n.alive && !m.exploded) {
                    m.exploded = true; n.alive = false; hurt(18, '蜕晶毒震');
                    this._particles.enemyBurst(n.x, n.y, 'acid', 160);
                    this._docBossMechanics.push({ kind: 'vespa_broken_ring', boss, timer: 2.5, max: 2.5, x: n.x, y: n.y, radius: 30, hitCd: 0, main: false });
                }
            } else if (m.kind === 'vespa_broken_ring') {
                m.radius += 115 * dt;
                const dist = Vec.dist(m.x, m.y, p.x, p.y);
                const angle = Math.atan2(p.y - m.y, p.x - m.x);
                    const inGap = Math.abs(Math.sin(angle)) < 0.18;
                if (!inGap && Math.abs(dist - m.radius) < 13 + p.radius && m.hitCd <= 0) { m.hitCd = 1; hurt(12); }
            } else if (m.kind === 'crucible_poles') {
                m.warn = Math.max(0, m.warn - dt);
                if (m.warn <= 0) for (let n = 0; n < m.nodes.length; n++) {
                    const pole = m.nodes[n]; if (!pole.alive) continue;
                    const dist = Vec.dist(pole.x, pole.y, p.x, p.y);
                    if (dist < 150 && dist > 1) {
                        const force = (n === 0 ? -1 : 1) * 55 * dt;
                        const next = this.moveInArena(p.x, p.y, (p.x - pole.x) / dist * force,
                            (p.y - pole.y) / dist * force, p.radius);
                        p.x = next.x; p.y = next.y;
                    }
                    if (dist < 24 + p.radius && m.hitCd <= 0) { m.hitCd = 1; hurt(10, n === 0 ? '蓝极灼热' : '品红灼热'); }
                }
            } else if (m.kind === 'crucible_pistons') {
                m.elapsed += dt;
                for (const lane of m.lanes) if (!lane.hit && m.elapsed >= lane.at) {
                    lane.hit = true;
                    const inside = lane.vertical ? Math.abs(p.x - lane.center) <= 35 + p.radius : Math.abs(p.y - lane.center) <= 35 + p.radius;
                    if (inside) hurt(34, '活塞打桩');
                    this._shake.shake(8, 0.22);
                }
                if (m.lanes.every((l: any) => l.hit) && !m.exposed) { m.exposed = true; boss.armor = 0; m.restoreArmor = 30; }
                if (m.exposed && m.timer <= 1.0) boss.armor = m.restoreArmor;
            } else if (m.kind === 'crucible_scrap') {
                for (const n of m.nodes) if (n.alive) {
                    const [dx, dy] = Vec.normalize(boss.x - n.x, boss.y - n.y);
                    n.x += dx * 120 * dt; n.y += dy * 120 * dt;
                    if (Vec.dist(n.x, n.y, p.x, p.y) < n.radius + p.radius && (n.hitCd ?? 0) <= 0) { n.hitCd = 0.8; hurt(20, '废钢撞击'); }
                    n.hitCd = Math.max(0, (n.hitCd ?? 0) - dt);
                    if (Vec.dist(n.x, n.y, boss.x, boss.y) < boss.radius + 14) { n.alive = false; boss.hp = Math.min(boss.maxHp, boss.hp + boss.maxHp * 0.025); }
                }
            } else if (m.kind === 'crucible_billets') {
                for (const n of m.nodes) if (n.alive) {
                    n.x += n.vx * dt;
                    if (Vec.dist(n.x, n.y, p.x, p.y) < n.radius + p.radius && (n.hitCd ?? 0) <= 0) {
                        n.hitCd = 1; hurt(26, '铸件列阵');
                        const next = this.moveInArena(p.x, p.y, 45, 0, p.radius);
                        p.x = next.x; p.y = next.y;
                    }
                    n.hitCd = Math.max(0, (n.hitCd ?? 0) - dt);
                    if (n.x > 500) n.alive = false;
                }
            } else if (m.kind === 'crucible_backflow') {
                m.warn = Math.max(0, m.warn - dt); m.safeAngle += dt * 0.72;
                if (m.warn <= 0 && m.hitCd <= 0 && Vec.dist(boss.x, boss.y, p.x, p.y) < 330) {
                    const pa = Math.atan2(p.y - boss.y, p.x - boss.x);
                    const diff = Math.abs(Math.atan2(Math.sin(pa - m.safeAngle), Math.cos(pa - m.safeAngle)));
                    if (diff > 35 * Math.PI / 180) { m.hitCd = 0.8; hurt(22, '炉心倒灌'); }
                }
            } else if (m.kind === 'manyfold_lines') {
                m.elapsed += dt;
                for (const line of m.lines) if (!line.hit && m.elapsed >= line.at) {
                    line.hit = true;
                    if (this._docLineDistance(p.x, p.y, line.ax, line.ay, line.bx, line.by) < p.radius + 11) hurt(30, '空间切割');
                }
            } else if (m.kind === 'manyfold_mirror') {
                if (!m.done && m.timer <= 0) {
                    m.done = true;
                    const px = m.vertical ? CANVAS_W - m.px : p.x;
                    const py = m.vertical ? p.y : PLAYFIELD_BOTTOM - m.py;
                    const safePlayer = safeArenaPoint(this._arena, px, py, p.radius);
                    p.x = safePlayer.x; p.y = safePlayer.y;
                    const bx = m.vertical ? CANVAS_W - m.bx : boss.x;
                    const by = m.vertical ? boss.y : PLAYFIELD_BOTTOM - m.by;
                    const safeBoss = safeArenaPoint(this._arena, bx, by, boss.radius);
                    boss.x = safeBoss.x; boss.y = safeBoss.y;
                    // 折面既是威胁也是解围工具：清除双方落点55px内的地面危险。
                    const endpoints = [[p.x, p.y], [boss.x, boss.y]];
                    this._enemyHazards = this._enemyHazards.filter(z => endpoints.every(([x, y]) => Vec.dist(z.x, z.y, x, y) > 55));
                    for (const q of this._docBossMechanics) if (q.kind === 'vespa_poison_pool' && endpoints.some(([x, y]) => Vec.dist(q.x, q.y, x, y) <= 55)) q.timer = 0;
                }
            } else if (m.kind === 'manyfold_shadow') {
                m.warn = Math.max(0, m.warn - dt);
                if (m.warn <= 0 && m.points.length) {
                    m.cursor = Math.min(m.points.length - 1, m.cursor + dt * m.points.length / 2);
                    const pt = m.points[Math.floor(m.cursor)];
                    if (!m.hit && Vec.dist(pt.x, pt.y, p.x, p.y) < 24 + p.radius) { m.hit = true; hurt(28, '借影裁片'); }
                }
            } else if (m.kind === 'manyfold_sectors') {
                m.elapsed += dt;
                const round = Math.min(3, Math.floor(Math.max(0, m.elapsed - 1) / 0.8));
                if (round > m.round) { m.round = round; m.safe = (m.safe + 1) % 6; }
                if (m.elapsed >= 1 + round * 0.8 && m.hitRound !== round) {
                    m.hitRound = round;
                    const a = Math.atan2(p.y - boss.y, p.x - boss.x);
                    const sector = ((Math.floor((a + Math.PI) / (Math.PI / 3)) % 6) + 6) % 6;
                    if (sector !== m.safe) hurt(36, '六面缺口');
                }
            } else if (m.kind === 'manyfold_boundary') {
                const dead = m.nodes.filter((n: any) => !n.alive).length;
                if (dead >= 4) m.timer = 0;
                if (dead >= 2 && m.lastDead < 2) m.pause = 2;
                m.lastDead = dead;
                if (m.pause > 0) m.pause -= dt;
                const progress = m.pause > 0 ? m.progress ?? 0 : clamp(1 - m.timer / m.max, 0, 1);
                m.progress = progress;
                const insetX = 128 * progress, insetY = 58 * progress;
                const outside = p.x < insetX || p.x > CANVAS_W - insetX || p.y < insetY || p.y > PLAYFIELD_BOTTOM - insetY;
                const openPort = m.nodes.some((n: any) => !n.alive && (
                    (n.edge === 'left' && p.x < insetX && Math.abs(p.y - n.y) <= 75)
                    || (n.edge === 'right' && p.x > CANVAS_W - insetX && Math.abs(p.y - n.y) <= 75)
                    || (n.edge === 'bottom' && p.y < insetY && Math.abs(p.x - n.x) <= 75)
                    || (n.edge === 'top' && p.y > PLAYFIELD_BOTTOM - insetY && Math.abs(p.x - n.x) <= 75)
                ));
                if (outside && !openPort && m.hitCd <= 0) {
                    m.hitCd = 1; hurt(12, '收缩边界');
                }
            }

            if (m.timer <= 0) {
                if (m.kind === 'vespa_jump') boss.invulnerable = false;
                if (m.kind === 'crucible_pistons' && m.exposed) boss.armor = m.restoreArmor;
                for (const n of (m.nodes || [])) n.alive = false;
                this._docBossMechanics.splice(i, 1);
            }
        }
        this._docBossTargets = this._docBossTargets.filter(n => n.alive);
    }

    private _refreshPlayerDot(color: string, dps: number, duration: number, maxStacks: number, type = 'dot'): void {
        const p = this._player;
        if (!p) return;
        const matches = (p.dots || []).filter((d: any) => d.color === color);
        if (matches.length >= maxStacks) {
            for (const d of matches) d.timeLeft = Math.max(d.timeLeft, duration);
        } else {
            p.applyDot(dps, duration, color, type);
        }
    }

    /** 酸囊落地：4点直伤+4秒2DPS；毒斑3秒内每秒刷新，酸毒最多2层（Boss 酸雨可覆盖落地直伤）。 */
    private _updateEnemyHazards(dt: number): void {
        const p = this._player;
        for (let i = this._enemyHazards.length - 1; i >= 0; i--) {
            const z = this._enemyHazards[i];
            z.timer -= dt;
            // 通用预警（warn_circle/warn_line/warn_ring）：到期先移除再执行回调（回调内允许再入队），不进池化阶段。
            if (z.kind === 'warn_circle' || z.kind === 'warn_line' || z.kind === 'warn_ring') {
                if (z.timer <= 0) {
                    this._enemyHazards.splice(i, 1);
                    z.onDone?.();
                }
                continue;
            }
            if (z.phase === 'telegraph') {
                if (z.timer > 0) continue;
                z.phase = 'pool'; z.timer = z.kind === 'acid' ? 3 : z.kind === 'ember' ? 1.5 : z.kind === 'priest_fire' ? 0.12 : 5; z.tickCd = 0;
                if (z.kind === 'acid') this._particles.toxin(z.x, z.y);
                else if (z.kind === 'ember') this._particles.ignite(z.x, z.y);
                else if (z.kind === 'priest_fire') this._particles.explode?.(z.x, z.y, '#ff8a35', z.r);
                else this._particles.impact(z.x, z.y, 0, 0.35, '#ff5f4a');
                this._audio.playSfx(z.kind === 'trap' ? 'hit' : 'explode', 0.32);
                if (p?.alive && Vec.dist(z.x, z.y, p.x, p.y) <= z.r + (p.radius ?? 16)) {
                    p.takeDamage(z.kind === 'acid' ? (z.hitDamage ?? 4) : z.kind === 'ember' ? 5 : z.kind === 'priest_fire' ? 18 : 12, this, { ignoreIframe: true, impact: { source: z.kind === 'acid' ? 'acid_sac' : z.kind === 'ember' ? 'ember_acolyte' : z.kind === 'priest_fire' ? 'triune_priest' : 'chain_hound', kind: z.kind === 'priest_fire' ? 'fire' : z.kind } });
                    if (z.kind === 'acid') this._refreshPlayerDot('#72ff38', 2, 4, 2);
                    else if (z.kind === 'ember') this._refreshPlayerDot('#ff7a24', 2, 4, 1, 'fire');
                    else if (z.kind === 'priest_fire') this._refreshPlayerDot('#ff8a35', 2, 3, 1, 'fire');
                    else {
                        p.applyBuff?.('hound_trap_slow', 1.5, { speed: 0.65 });
                        this._floatText.spawn(p.x, p.y - 42, '捕获！', '#ff7968', 16, true);
                        this._enemyHazards.splice(i, 1);
                    }
                }
                continue;
            }

            if (z.timer <= 0) {
                this._enemyHazards.splice(i, 1);
                continue;
            }
            z.tickCd -= dt;
            if (z.tickCd <= 0) {
                z.tickCd = 1;
                if (p?.alive && Vec.dist(z.x, z.y, p.x, p.y) <= z.r + (p.radius ?? 16)) {
                    if (z.kind === 'acid') this._refreshPlayerDot('#72ff38', 2, 4, 2);
                    else if (z.kind === 'ember') this._refreshPlayerDot('#ff7a24', 2, 4, 1, 'fire');
                    else {
                        p.takeDamage(12, this, { ignoreIframe: true, impact: { source: 'chain_hound' } });
                        p.applyBuff?.('hound_trap_slow', 1.5, { speed: 0.65 });
                        this._floatText.spawn(p.x, p.y - 42, '捕获！', '#ff7968', 16, true);
                        this._enemyHazards.splice(i, 1);
                    }
                }
            }
        }

        // 冰晶墙：0.9秒预警后移动420px；只结算一次伤害与1.5秒减速。
        for (let i = this._priestWalls.length - 1; i >= 0; i--) {
            const w = this._priestWalls[i];
            if (w.warn > 0) { w.warn = Math.max(0, w.warn - dt); continue; }
            const step = Math.hypot(w.vx, w.vy) * dt;
            w.x += w.vx * dt; w.y += w.vy * dt; w.distance += step;
            if (!w.hit && p?.alive && Math.abs(p.x - w.x) <= w.r + (p.radius ?? 16) &&
                Math.abs(p.y - w.y) <= w.halfH + (p.radius ?? 16)) {
                w.hit = true;
                p.takeDamage(20, this, { ignoreIframe: true, impact: { source: 'triune_priest', kind: 'frost' } });
                p.applyBuff?.('triune_ice_slow', 1.5, { speed: 0.75 });
            }
            if (w.distance >= 420) { this._particles.coldImpact(w.x, w.y); this._priestWalls.splice(i, 1); }
        }

        // 三角电网：1.2秒后通电；任意线段接触造成22伤害，1秒内不重复结算。
        for (let i = this._triuneNetworks.length - 1; i >= 0; i--) {
            const group = this._triuneNetworks[i];
            group.activeIn -= dt; group.timer -= dt; group.hitCd = Math.max(0, group.hitCd - dt);
            if (group.dead || group.timer <= 0) { for (const n of group.nodes) n.alive = false; this._triuneNetworks.splice(i, 1); continue; }
            if (group.activeIn > 0 || group.hitCd > 0 || !p?.alive) continue;
            for (let edge = 0; edge < 3; edge++) {
                const a = group.nodes[edge], b = group.nodes[(edge + 1) % 3];
                const abx = b.x - a.x, aby = b.y - a.y;
                const t = clamp(((p.x - a.x) * abx + (p.y - a.y) * aby) / Math.max(1, abx * abx + aby * aby), 0, 1);
                const qx = a.x + abx * t, qy = a.y + aby * t;
                if (Vec.dist(qx, qy, p.x, p.y) <= 9 + (p.radius ?? 16)) {
                    group.hitCd = 1;
                    p.takeDamage(22, this, { ignoreIframe: true, impact: { source: 'triune_priest' } });
                    break;
                }
            }
        }

        // 两枚锯的轨道中心在生成时锁死，Boss后续移动/反冲都不会拖动轨道。
        for (let i = this._railSaws.length - 1; i >= 0; i--) {
            const s = this._railSaws[i];
            s.timer -= dt; s.hitCd = Math.max(0, s.hitCd - dt);
            if (s.warn > 0) { s.warn = Math.max(0, s.warn - dt); }
            else {
                const progress = 1 - Math.max(0, s.timer) / 2.4;
                const a = s.phase + s.dir * progress * Math.PI * 2;
                s.x = s.cx + Math.cos(a) * 145; s.y = s.cy + Math.sin(a) * 80;
                if (s.hitCd <= 0 && p?.alive && Vec.dist(s.x, s.y, p.x, p.y) <= 20 + (p.radius ?? 16)) {
                    s.hitCd = 0.8;
                    p.takeDamage(18, this, { ignoreIframe: true, impact: { source: 'rail_butcher', angle: a } });
                }
            }
            if (s.timer <= 0) this._railSaws.splice(i, 1);
        }
    }

    /** 水分身：最多 1 个；与本体同尺寸的淡色虚影，3s 引导后向主角位置冲锋，撞到 40 伤+10% 减速，失败则变为水柱。 */
    spawnWaterClone(boss: BossController, player: any): void {
        if (this.state !== 'testRoom') return;
        // 水分身最多 1 个
        if (this._turrets.some(t => t.kind === 'waterClone' && t.alive)) return;
        // 与场上水柱/鱿鱼共享上限
        if (this._testWaterCount() >= MAX_TEST_WATER_UNITS) return;
        const c: any = {
            x: boss.x + 90, y: boss.y,
            r: boss.radius, // 与本体同尺寸（颜色更淡以示区分）
            alive: true,
            kind: 'waterClone', _phase: 'windup', _t: 2, // 引导 2 秒后冲锋
            _vx: 0, _vy: 0, _speed: 460, _aim: 0, owner: boss,
        };
        this._initSummonActor(c, 'enemy_boss_abyss', boss.radius * 4, '#bfefff', 165);
        c.update = (dt: number, g: GameManager) => {
            if (!c.alive) return;
            if (c._phase === 'windup') {
                c._t -= dt;
                c._aim = Math.atan2(player.y - c.y, player.x - c.x);
                if (c._t <= 0) {
                    c._phase = 'dash';
                    c._t = 2.5;
                    c._vx = Math.cos(c._aim) * c._speed;
                    c._vy = Math.sin(c._aim) * c._speed;
                    g.particles?.impact?.(c.x, c.y, c._aim, 1, '#33ccff');
                    g.floatingText?.spawn?.(c.x, c.y - 40, '冲锋！', '#33ccff', 16, true);
                }
                return;
            }
            c.x += c._vx * dt;
            c.y += c._vy * dt;
            c._t -= dt;
            // 撞到玩家：40 伤 + 10% 减速 3s
            if (player.alive && Vec.dist(c.x, c.y, player.x, player.y) < c.r + (player.radius ?? 16) + 6) {
                player.takeDamage(40, g, { impact: { source: 'boss_abyss', angle: c._aim } });
                player.applyBuff?.('water_slow', 3, { speed: 0.9 });
                g.particles?.enemyBurst?.(c.x, c.y, 'water', 70);
                g.floatingText?.spawn?.(player.x, player.y - 50, '水冲！', '#33ccff', 18, true);
                c.alive = false;
                return;
            }
            // 未撞到（出界/超时）→ 消散并在场景边缘生成一道水柱
            if (c._t <= 0 || c.x < -40 || c.x > CANVAS_W + 40 || c.y < -40 || c.y > PLAYFIELD_BOTTOM + 40) {
                c.alive = false;
                g.spawnWaterPillar();
            }
        };
        this._turrets.push(c);
        this._floatText.spawn(c.x, c.y - 46, '水分身！', '#33ccff', 16, true);
    }

    /** 召唤深海鱿鱼：消耗至多 3 道空闲水柱并在各自水柱位置生成；无水柱则补一道水柱后在其位置生成（共享上限）。 */
    abyssSummonSquid(boss: BossController): void {
        if (this.state !== 'testRoom') return;
        const spots: { x: number; y: number }[] = [];
        // 消耗空闲水柱并记录位置（不消耗正在对射的）；消耗→生成是等量替换，总量不变
        for (let i = this._pillars.length - 1; i >= 0 && spots.length < 3; i--) {
            if (this._pillars[i].state === 'idle') {
                spots.push({ x: this._pillars[i].x, y: this._pillars[i].y });
                this._pillars.splice(i, 1);
            }
        }
        // 没水柱：固定方位有空位则补一道并在该位置生成（净增 1），无空位或已达共享上限则放弃召唤
        if (spots.length === 0) {
            if (this._testWaterCount() >= MAX_TEST_WATER_UNITS) return;
            const emptySpot = PILLAR_SPOTS.findIndex((_, s) => !this._pillars.some(z => z.spot === s));
            if (emptySpot < 0) return;
            const [x, y] = PILLAR_SPOTS[emptySpot];
            spots.push({ x, y });
        }
        // 每道被消耗的水柱位置生成一只深海鱿鱼（一次性单位：放完一轮技能自毁，
        // 正式波次里的鱿鱼来自 WaveManager，不带该标记、按技能循环正常作战）
        for (const s of spots) {
            const squid = this.spawnEnemy('squid', s.x, s.y);
            squid._oneShot = true;
            this._particles.coldImpact(s.x, s.y);
        }
        this._floatText.spawn(boss.x, boss.y - 90, `深海鱿鱼现身 ×${spots.length}！`, '#33aaff', 20, true);
        this._audio.playSfx('boss_roar', 0.7);
    }

    // ── 灭世机神·天罚技能场景系统（天罚网格激光 / 集束导弹） ──

    /**
     * 技能1：天罚网格激光（毁灭激光×震荡波融合）。战场竖分 3 列 × 横分 3 行：
     * 普通形态随机 2 列或 2 行为危险带，最终形态 2 列 + 2 行（安全区仅剩 1 格）。
     * 危险带闪烁预警 2 秒 → 全带发射激光 2 秒（期间 Boss 站桩定身，见 _updateInvaderField）。
     */
    startInvaderLaserGrid(boss: BossController): void {
        // 危险带选择：3 条中随机留 1 条安全（等价随机 2/3 为危险）
        const mark2of3 = (arr: [boolean, boolean, boolean]) => {
            const safe = Math.floor(Rng.float(0, 3));
            arr[(safe + 1) % 3] = true;
            arr[(safe + 2) % 3] = true;
        };
        const cols: [boolean, boolean, boolean] = [false, false, false];
        const rows: [boolean, boolean, boolean] = [false, false, false];
        if (boss.finalForm) {
            mark2of3(cols); mark2of3(rows);   // 最终形态：横竖各 2 份
        } else if (Rng.float(0, 1) < 0.5) {
            mark2of3(cols);                    // 普通形态：竖 2 份 或 横 2 份（随机方向）
        } else {
            mark2of3(rows);
        }
        this._invGrid = {
            phase: 'warn', timer: 2,           // 危险带闪烁预警 2 秒
            cols, rows,
            dmg: boss.finalForm ? 30 : 20,     // 每次命中真伤（普通 20 / 最终 30）
            hitCd: 0,
        };
        this._floatText.spawn(boss.x, boss.y - 90, '天罚·网格激光！', '#ff5544', 20, true);
        this._audio.playSfx('skill_e', 0.7);
    }

    /**
     * 技能2：集束导弹。上天后 timer 秒落地，落地前区域高亮；多个区域互不重叠
     * （拒绝采样，空间不足时宁可少放）。落点以主角为中心向外散布——第一发几乎
     * 踩在主角脚下，其余分布在附近（最终形态 5 发 / 1.5 秒落地 / 半径 150 / 30 伤）。
     */
    startInvaderMissiles(boss: BossController): void {
        const count = boss.finalForm ? 5 : 3;
        const radius = boss.finalForm ? 150 : 100;
        const delay = boss.finalForm ? 1.5 : 2;
        const dmg = boss.finalForm ? 30 : 25;
        const zones = this._missileZones;
        // 落点锚点：主角脚下（死亡/不存在时回退战场中央）
        const p = this._player;
        const anchorX = p?.alive ? p.x : CANVAS_W / 2;
        const anchorY = p?.alive ? p.y : CANVAS_H / 2;
        const MIN_GAP = radius * 1.02; // 允许贴边，但不重叠
        for (let i = 0; i < count; i++) {
            let placed = false;
            // 越靠后的导弹离主角越远（第一发贴脚，后续 0~300 码范围散布）
            const spread = 20 + i * 140;
            for (let t = 0; t < 30; t++) {
                const a = Rng.float(0, Math.PI * 2);
                const d = Rng.float(0, spread);
                const x = clamp(anchorX + Math.cos(a) * d, radius, CANVAS_W - radius);
                const y = clamp(anchorY + Math.sin(a) * d, 110 + radius * 0.3, PLAYFIELD_BOTTOM - radius * 0.3);
                if (zones.every(z => Vec.dist(z.x, z.y, x, y) >= MIN_GAP)) {
                    zones.push({ x, y, r: radius, timer: delay, dmg });
                    placed = true;
                    break;
                }
            }
            if (!placed) break;
        }
        this._floatText.spawn(CANVAS_W / 2, 160, '集束导弹来袭！', '#ffaa33', 24, true);
        this._audio.playSfx('skill_r', 0.8);
    }

    /** 灭世机神场景系统推进：网格激光预警/发射与真伤结算、导弹落地。 */
    private _updateInvaderField(dt: number): void {
        const p = this._player;

        // 天罚网格激光：Boss 死亡或进入最终形态无敌引导时立即收场。
        const grid = this._invGrid;
        if (grid) {
            if (!this._boss || !this._boss.alive || this._boss.invulnerable) {
                this._invGrid = undefined;
            } else {
                grid.timer -= dt;
                if (grid.phase === 'warn') {
                    // 预警 2 秒：危险带闪烁（渲染层画），期间 Boss 仍可移动
                    if (grid.timer <= 0) {
                        grid.phase = 'fire';
                        grid.timer = 2;      // 发射持续 2 秒
                        // 发射期间 Boss 站桩定身（与 BossController.invLaserT 同源递减）
                        this._boss.invLaserT = 2;
                        this._particles.explode(this._boss.x, this._boss.y, '#ff5544', 90);
                        this._shake.add(12, 300);
                        this._audio.playSfx('skill_q', 0.9);
                    }
                } else if (grid.timer <= 0) {
                    this._invGrid = undefined;
                } else if (p?.alive) {
                    // 命中判定：玩家中心落在任一危险列/危险行内 → 每 0.8s 结算一次真伤
                    const colW = CANVAS_W / 3, rowH = PLAYFIELD_BOTTOM / 3;
                    const col = Math.min(2, Math.floor(p.x / colW));
                    const row = Math.min(2, Math.floor(p.y / rowH));
                    grid.hitCd -= dt;
                    if (grid.cols[col] || grid.rows[row]) {
                        if (grid.hitCd <= 0) {
                            grid.hitCd = 0.8;
                            p.takeTrueDamage(grid.dmg, this, { impact: { source: 'boss_invader', kind: 'beam' } });
                        }
                    } else {
                        // 离开激光带后短冷却：再次误入很快吃伤，鼓励持续走位
                        grid.hitCd = Math.min(grid.hitCd, 0.25);
                    }
                }
            }
        }

        // 集束导弹：落地时半径内玩家受伤
        for (let i = this._missileZones.length - 1; i >= 0; i--) {
            const z = this._missileZones[i];
            z.timer -= dt;
            if (z.timer <= 0) {
                this._missileZones.splice(i, 1);
                this._particles.explode(z.x, z.y, '#ffaa33', z.r * 0.55);
                this._audio.playSfx('explode', 0.8);
                this._shake.add(16, 350);
                if (p?.alive && Vec.dist(z.x, z.y, p.x, p.y) < z.r + (p.radius ?? 16)) {
                    p.takeDamage(z.dmg, this, { ignoreIframe: this.state === 'testRoom', impact: { source: 'boss_invader', kind: 'explosion' } });
                    this._floatText.spawn(p.x, p.y - 50, '导弹命中！', '#ffaa33', 18, true);
                }
            }
        }
    }

    private _clearRunEntities() {
        this._corpses.clear();
        this._playerDeathPending = false;
        this._timers = [];   // 换局/清场：作废全部引导与延迟回调
        // 新手引导战斗段清场：收起提示条并回到移动步（未走完不写完成标记，
        // 下次出战重播战斗三步；行动门重新等"进入 playing"）
        if (this._tutorialStage === 'battle') {
            this._tutorialHintStep = 'move';
            this._tutorialStepDone = false;
            this._tutorialHintTimer = 15;
            this._guideGate = 'playing';
            this._tutorialHints?.hide();
        }
        if (this._player?.node?.isValid) {
            this._player.node.active = false;
            this._player.node.destroy();
        }
        for (const e of this._enemies) {
            if (e.node?.isValid) {
                e.node.active = false;
                e.node.destroy();
            }
        }
        this._enemies = [];
        this._boss = undefined;
        this._turrets = [];
        this._lifeClone = null;
        this._deathZones = [];
        this._iceZones = [];
        this._enemyHazards = []; this._priestWalls = []; this._triuneNetworks = []; this._railSaws = [];
        this._docBossMechanics = []; this._docBossTargets = []; this._docPlayerTrail = [];
        this._pillars = [];
        this._telegraphZones = [];
        this._invGrid = undefined;
        this._missileZones = [];
        this._bullets?.reset();
        this._fxPool?.releaseAll(); this._contactFxPool?.releaseAll();
        this._coinPool?.releaseAll(); this._lootPool?.releaseAll(); this._lootRewards = [];
        this._turretBasePool?.releaseAll();
        this._turretBarrelPool?.releaseAll();
        this._summonArtPool?.releaseAll();
        this._floatText?.clear();
    }

    /**
     * v4：通关结算后的"返回大厅"。核心币入账与章节解锁已在 _onWaveCleared
     * 进入结算面板时写档（两个按钮共用本回调，不做二次写档）。
     */
    private _continueAfterChapter() {
        this._setState('lobby');
    }

    private _onWaveCleared() {
        this.achievementTracker?.cleared(this._player, this);
        this._persistAchievementProgress();
        // 波次权威在 WaveManager.wave（_wave 双份计数已删）

        // v4：W15 = 大 Boss 波清空（含 Boss 击杀）→ 本局通关结算。
        if (this._waveMgr.isBossWave()) {
            // 先写通关解锁链再结算本局：章节链成就（v5 起读 chaptersCleared）
            // 在 _recordRun 的成就判定里当次即可解锁，不会迟一局。
            SaveSystem.recordChapterCleared(this._chapter);
            this._recordRun(true);
            // v3 两币制结算：剩余金币按 200:1 兑换核心币（不足 1 枚按 1 枚，
            // 兑换比/保底后台可调 settleGoldRate / settleMinCoin）。进面板即写档，
            // 点"领取奖励"或"返回大厅"都不会漏记。
            this._settleGoldCoins();
            this._setState('chapterClear');
            return;
        }

        // Normal wave clear -> 海克斯商店（《海克斯.docx》：每波回来一次，
        // 提供三张卡供选择，可付费刷新，也可卖出已持有海克斯）
        this._setState('augSelect');
        this._audio.playSfx('levelup');
        this._augRefreshCount = 0;
        this._augOfferRefreshed = false;
        // 再来一次·强化版(hex29)：每次遇到强化选择重置免费刷新（次数后台可调）；
        // v3「无限核」充能换来的 freeRefreshBonus 并入本次开页
        this._augMgr.freeRefreshes = (this._augMgr.ownedOf('hex29') ? GameConfig.get('freeRefreshCount') : 0)
            + (this._augMgr.freeRefreshBonus ?? 0);
        // 每章 W1 开局送三张功能性银卡（一局一章后每局的 W1 都触发；
        // 10~50 银档=开局送卡，文档 9.4 检查点）
        // shopOptions：固定强化的卡占前置槽位（跨波次保留）
        const options = this._augMgr.shopOptions(3, this._waveMgr.templateWave(),
            { firstWave: this._waveMgr.wave === 1 });
        // v3「混沌棱镜」：商店首次开页必含 1 张彩色卡（开局消耗型充能，本局只生效一次）
        if (this._prismGuarantee) {
            this._prismGuarantee = false;
            const forced = this._augMgr.rollOptions(1, this._waveMgr.templateWave(), { forceRarity: 'prismatic' });
            if (forced[0]) {
                options[0] = forced[0];
                this._floatText.spawn(CANVAS_W / 2, 200, '混沌棱镜·彩色卡现身！', '#ff8ad8', 18, true);
            }
        }
        // 方案D 特权分发：波间开页（生命涌泉Lv2 涌泉活水等）
        this._augMgr.dispatchShopOpen?.(this._player, this);
        this._augUI.show(options, this._buildAugShopCtx(() => {
            // v4：W8 清空后开一次关中商店（顺序：三选一 → 商店 → 开下一波）
            if (this._waveMgr.templateWave() === 8) {
                this._openShop(() => { this._setState('playing'); this._waveMgr.startWave(this); });
            } else {
                this._setState('playing');
                this._waveMgr.startWave(this);
            }
        }));
    }

    /** 波间海克斯商店上下文：金币结算 / 购买 / 刷新 / 卖出 / 出现率 / 继续。 */
    private _buildAugShopCtx(onDone: () => void): AugShopCtx {
        return {
            gold: () => this._economy.gold,
            buy: (card) => {
                const price = card._price ?? 0;
                if (!this._economy.spend(price)) return false;
                if (!this._augMgr.equip(card, this._player, this)) {
                    // 满格/已满级等装备失败：原路退款（refund 不吃点金手乘区，
                    // 否则 gainMult>1 时购买失败反而净赚，可无限点击刷钱）
                    this._economy.refund(price);
                    return false;
                }
                this._augMgr.recordPurchase(card.rarity, price);
                // 实付价由 AugmentManager.equip 累计到对应实例（升级/叠加新实例均生效），
                // 卖出按各实例总额 75% 回收
                // 「一毛不拔」成就：实际花出金币的买入记为本局消费（0元购/失败退款不算）
                if (price > 0) this.goldSpentThisRun = true;
                return true;
            },
            // 固定强化：+5% 一次性附加费（AugmentManager 按海克斯 id 去重）
            pin: (card) => this._augMgr.pinCard(card),
            // 取消固定 / 当前固定 id（开页回显"已固定"，跨波次保留）
            unpin: (card) => this._augMgr.unpinCard(card.id),
            pinnedIds: () => this._augMgr.pinnedCards.map(p => p.id),
            refreshCost: () => this._augMgr.freeRefreshes > 0 ? 0 : this._nextAugRefreshCost(),
            freeRefreshes: () => this._augMgr.freeRefreshes,
            refresh: () => {
                // 再来一次·强化版(hex29)：每次强化选择页附带5次免费刷新，先用完再付费
                if (this._augMgr.freeRefreshes > 0) {
                    this._augMgr.freeRefreshes--;
                    this._augOfferRefreshed = true;
                    // 免费刷新同样走降权概率并计入累计次数（金彩保底回升用）
                    this._augMgr.recordRefresh();
                    return this._augMgr.rollOptions(3, this._waveMgr.wave, { refresh: true });
                }
                const cost = this._nextAugRefreshCost();
                if (!this._economy.spend(cost)) return null;
                this._augRefreshCount++;
                this._augOfferRefreshed = true;
                this._augMgr.recordRefresh();
                this.goldSpentThisRun = true; // 「一毛不拔」：付费刷新同样算消费
                // 刷新走降权概率：累计刷新越多金彩越高，直至三档均分33/33/34
                return this._augMgr.rollOptions(3, this._waveMgr.wave, { refresh: true });
            },
            owned: () => this._augMgr.all(),
            sell: (cardLike) => {
                const inst = this._augMgr.unequip(cardLike.id, this._player, this);
                if (!inst) return false;
                const refund = this._augMgr.sellValue(inst);
                // 卖出回收同样走 refund：吃乘区时 75%回收×1.5 = 112.5% 实付，
                // 买卖循环即可无限刷钱
                if (refund > 0) this._economy.refund(refund);
                return true;
            },
            odds: () => this._augRarityOdds(),
            // 技能格上限（兑换台「战术扩容」后为 6；持有条「X/N 格」实时跟随）
            slotCap: () => this._augMgr.maxSlots,
            done: onDone,
        };
    }

    /**
     * 三档稀有度出现概率（与 rollOptions 权重同源，页面"出现率"标注用）；
     * 刷新后按刷新权重显示。第一章第一轮的初始货架全是功能性海克斯（银档），
     * 出现率按实际显示为银 100%。
     */
    private _augRarityOdds(): { silver: number; gold: number; prismatic: number } {
        if (this._waveMgr.wave === 1 && !this._augOfferRefreshed) return { silver: 100, gold: 0, prismatic: 0 };
        const w = this._augOfferRefreshed
            ? this._augMgr.refreshRarityWeights(this._waveMgr.wave)
            : this._augMgr.rarityWeights(this._waveMgr.wave);
        const total = w.silver + w.gold + w.prismatic;
        if (total <= 0) return { silver: 0, gold: 0, prismatic: 0 };
        const silver = Math.round(w.silver / total * 100);
        const gold = Math.round(w.gold / total * 100);
        return { silver, gold, prismatic: Math.max(0, 100 - silver - gold) };
    }

    /** 刷新定价：前 3 次 5 金币，之后每次较基准溢价 75%（海克斯.docx）。 */
    private _nextAugRefreshCost(): number {
        // 合理避税(hex30)：refreshCostMult 乘区（0.5 = 费用减半，至少1金币）
        return Math.max(1, Math.round(nextAugRefreshCost(this._augRefreshCount) * this._augMgr.refreshCostMult));
    }

    /** 通用商店（章节结算 / 第五章 Boss 战前共用）。 */
    private _openShop(onDone: () => void) {
        this._setState('shop');
        const items = this._economy.generateShopItems(this._chapter);
        this._shopUI.show(
            items,
            this._economy.gold,
            (cost, item) => {
                if (this._economy.spend(cost)) {
                    this._applyShopItem(item);
                    this._shopUI.refreshGold(this._economy.gold);
                    return true;
                }
                return false;
            },
            onDone,
        );
    }

    // ── update (playing only) ─────────────────────────────────

    private _updatePlaying(dt: number) {
        this.achievementTracker?.advance(dt, this._player, this);
        if (this.achievementTracker?.dirty && this.achievementTracker.time >= this._achievementSaveAt) {
            this._achievementSaveAt = this.achievementTracker.time + 2;
            this._persistAchievementProgress();
        }
        const input = this._input;
        this._corpses.update(dt);
        this.bossFightT += dt; // 「速杀艺术」：Boss 开战计时（生成时清零；非战斗期无意义）
        if (this._dropLuckTimer > 0) this._dropLuckTimer = Math.max(0, this._dropLuckTimer - dt); // 「四叶虫草」

        if (this._playerDeathPending) {
            this._player.updateVisualAnimation(dt);
            this._particles.update(dt);
            if (!this._player.actorAnimation.clip || this._player.actorAnimation.finished) {
                this._playerDeathPending = false;
                this._setState('gameover');
            }
            return;
        }

        // Player
        this._player.tick(dt, input, this);
        if (!isArenaFree(this._arena, this._player.x, this._player.y, this._player.radius)) {
            const safe = safeArenaPoint(this._arena, this._player.x, this._player.y, this._player.radius);
            this._player.x = safe.x; this._player.y = safe.y;
        }
        if (this._playerDeathPending) return;

        // Enemies
        // 保命分身(海克斯32)：假人存续期敌人 AI 目标整体替换为假人（近战转火
        // 围殴、远程瞄准假人开火）——玩家借机走位回血；假人到期/被击破自动恢复
        const tauntTarget = this._lifeClone?.alive ? this._lifeClone : this._player;
        for (let i = this._enemies.length - 1; i >= 0; i--) {
            const e = this._enemies[i];
            if (!(this.state === 'testRoom' && this._testTargetPaused)) {
                const oldX = e.x, oldY = e.y;
                e.update(dt, tauntTarget, this);
                if (e.alive) {
                    const deltaX = e.x - oldX, deltaY = e.y - oldY;
                    const next = Math.hypot(deltaX, deltaY) > 120
                        ? safeArenaPoint(this._arena, e.x, e.y, e.radius)
                        : moveInArena(this._arena, oldX, oldY, deltaX, deltaY, e.radius);
                    e.x = next.x; e.y = next.y;
                }
                e.updateVisualAnimation(dt, this._player);
            }
            // 先退出碰撞/寻敌列表，尸体单独播放；没有动作稿的单位保留即时回收。
            if (e.dead) {
                if (e === this._boss) this._boss = undefined;
                this._corpses.add(e);
                this._enemies.splice(i, 1);
            }
        }

        if (this._playerDeathPending) return;

        // Bullets
        this._bullets.update(dt, this._enemies, this._player, this);
        this._bullets.updateEnemyBullets(dt, this._player, this);
        if (this._playerDeathPending) return;

        // Turrets / clones
        for (let i = this._turrets.length - 1; i >= 0; i--) {
            const t = this._turrets[i];
            if (!t.alive) { this._turrets.splice(i, 1); continue; }
            t.update?.(dt, this);
            this._updateSummonActor(t, dt);
        }

        // Death zones (持续伤害区域)
        for (let i = this._deathZones.length - 1; i >= 0; i--) {
            const z = this._deathZones[i];
            z.timer -= dt;
            if (z.timer <= 0) { this._deathZones.splice(i, 1); continue; }
            const r2 = z.r * z.r;
            for (const e of this._enemies) {
                if (!e.dead && (e.x - z.x) ** 2 + (e.y - z.y) ** 2 < r2) {
                    e.takeContinuousDamage(z.dps * dt, this._player, this);
                }
            }
        }

        // 冰场持续影响进入区域的敌人，离开后很快恢复；全屏大招仍沿用单次冻结。
        for (let i = this._iceZones.length - 1; i >= 0; i--) {
            const z = this._iceZones[i];
            z.timer -= dt;
            if (z.timer <= 0) { this._iceZones.splice(i, 1); continue; }
            if (!z.field) continue;
            for (const e of this._enemies) {
                if (e.dead || (e.x - z.x) ** 2 + (e.y - z.y) ** 2 > z.r * z.r) continue;
                e.slowMult = Math.min(e.slowMult ?? 1, 0.35);
                e._slowTimer = Math.max(e._slowTimer ?? 0, 0.18);
            }
        }

        if (!(this.state === 'testRoom' && this._testTargetPaused)) {
            this._updateEnemyHazards(dt);
            this._updateDocBossMechanics(dt);
        }
        if (this._playerDeathPending) return;

        // Wave manager — 测试房间不跑波次调度，杜绝"清场→章节结算/augSelect"链路
        if (this.state !== 'testRoom') {
            this._waveMgr.update(dt, this);
        }

        // 测试房间场景系统：深海恐惧水柱 / 冰冻预告区 / 灭世机神激光与导弹
        this._updatePillars(dt);
        this._updateTelegraphZones(dt);
        this._updateInvaderField(dt);

        // Economy (gold pickups)
        this._economy.update(dt, this._player, this);

        // Screen shake
        this._shake.update(dt);
        if (this._shake.x !== 0 || this._shake.y !== 0) {
            const sx = Math.round(this._shake.x);
            const sy = Math.round(this._shake.y);
            // 底图边缘的建筑也有世界碰撞体，必须与实体、独立残骸同步震屏；
            // 否则背景建筑会从不可通行区域下方滑开。HUD 保持固定。
            this._gameLayer.setPosition(new Vec3(sx, sy, 0));
            this._arenaLayer.setPosition(new Vec3(sx, sy, 0));
            this._particleLayer.setPosition(new Vec3(sx, sy, 0));
            this._bgLayer.setPosition(new Vec3(sx, sy, 0));
        } else {
            this._gameLayer.setPosition(Vec3.ZERO);
            this._arenaLayer.setPosition(Vec3.ZERO);
            this._particleLayer.setPosition(Vec3.ZERO);
            this._bgLayer.setPosition(Vec3.ZERO);
        }

        // Floating text
        this._floatText.update(dt);

        // Particles
        this._particles.update(dt);

        // Augment per-frame hooks
        this._augMgr.dispatchUpdate(this._player, dt, this);

        // 元素爆炸连爆节流窗口（AugmentDB.applyElementMark 写入，只挡震屏/音效/浮字）
        if (this._elemFxT > 0) this._elemFxT -= dt;

        // 引导/延迟发射计时（暂停冻结，换局作废）
        this._updateTimers(dt);

        // Combo timer decay
        if (this.comboTimer > 0) {
            this.comboTimer -= dt;
            if (this.comboTimer <= 0) { this.comboTimer = 0; this.comboCount = 0; }
        }

        // 角色详情面板（M）优先于暂停：打开面板时本帧剩余逻辑不再执行
        if (input.isKeyMPressed()) { this._openStats(); return; }

        // Pause toggle（暂停返回状态由 _pauseCombat 记录）
        if (input.justPressed('Escape')) { this._pauseCombat(); }
    }

    // ── render loop ───────────────────────────────────────────

    private _renderFrame() {
        this._drawEntities();
        this._drawParticles();
        this._drawSpriteFx();
        this._updateBlindOverlay();
        if (this._inCombat()) {
            this._hud.refresh(this._buildHudData());
            this._touchUI.refresh(this._player);
            this._refreshFloatText();
        }
    }

    /**
     * 滑稽猴恶作剧·致盲：joker_blind 生效期间以玩家为中心画径向暗角——
     * 300 码内完全清晰（英雄正常可见），300→500 码渐暗，更远处近乎全黑，
     * 暗圈随玩家移动。纯 Graphics 同心环叠出径向渐变，不依赖引擎模板遮罩。
     */
    private _updateBlindOverlay(): void {
        if (!this._blindNode) return;
        const on = this._inCombat() && !!this._player?.alive
            && !!this._player.hasBuff?.('joker_blind');
        if (this._blindNode.active !== on) this._blindNode.active = on;
        if (!on) return;
        const [lx, ly] = this._toLocal(this._player.x, this._player.y);
        const g = this._blindGfx;
        g.clear();
        // 屏幕对角线≈1469：环画到 1500，玩家贴任意角落时对角也能暗满
        for (let r = 313; r <= 1500; r += 20) {
            const t = clamp((r - 300) / 200, 0, 1);
            g.lineWidth = 26;                        // 相邻环重叠6px，避免缝隙漏亮
            g.strokeColor = new Color(4, 6, 14, Math.round(238 * t));
            g.circle(lx, ly, r);
            g.stroke();
        }
    }

    /**
     * Game logic uses canvas-space coordinates (origin top-left, Y grows
     * downward — same convention as the original JS/pygame ports). Cocos
     * Node-local space has its origin at the layer center with Y growing
     * upward, so every world-space draw call must go through this transform.
     */
    private _toLocal(x: number, y: number): [number, number] {
        return worldToLocal(x, y);
    }

    /** Same transform, but for a canvas-space rect (x,y,w,h) → local (x,y,w,h). */
    private _toLocalRect(x: number, y: number, w: number, h: number): [number, number, number, number] {
        const [lx, ly1] = this._toLocal(x, y);
        const [, ly2]    = this._toLocal(x, y + h);
        return [lx, Math.min(ly1, ly2), w, Math.abs(ly2 - ly1)];
    }

    /** 仅在动作帧改变时切换 SpriteFrame；SpriteUtils 会缓存并防止异步竞态。 */
    private _syncDirectionalFrame(
        entity: any,
        pose: LocomotionPose,
        facing: DirectionalFacingPose,
    ): void {
        const animation = entity.actorAnimation;
        if (animation?.clip && animation.currentFrame && entity.sprite) {
            applyAnimationFrame(entity.sprite, animation.clip, animation.currentFrame);
            entity.locomotionFrameKey = '';
            return;
        }
        entity.sprite?.node?.getComponent(UITransform)?.setAnchorPoint(0.5, 0.5);
        const key = entity.directionalFrames === false
            ? entity.spriteKey
            : directionalArtKey(entity.spriteKey, facing.view, pose.frameIndex);
        if (!entity.sprite || !key || entity.locomotionFrameKey === key) return;
        entity.locomotionFrameKey = key;
        applyArtSprite(entity.sprite, key);
    }

    private _drawDocBossMechanics(g: Graphics): void {
        const hex = (x: number, y: number, r: number) => {
            for (let k = 0; k < 6; k++) {
                const a0 = k * Math.PI / 3, a1 = (k + 1) * Math.PI / 3;
                if (k === 0) g.moveTo(x + Math.cos(a0) * r, y + Math.sin(a0) * r);
                g.lineTo(x + Math.cos(a1) * r, y + Math.sin(a1) * r);
            }
            g.close();
        };
        const pulse = 0.5 + 0.5 * Math.sin(this._visualTime * 8);
        for (const m of this._docBossMechanics) {
            const boss = m.boss;
            if (m.kind === 'vespa_stab') {
                const [bx, by] = this._toLocal(boss.x, boss.y);
                for (const off of [-0.24, 0.24]) {
                    const a = -(m.angle + off);
                    drawAttackSector(g, bx, by, a, 145, 0.24, pulse, '#8cdd65');
                    this._placeEnemyArt('fx_enemy_toxic', bx + Math.cos(a) * 45, by + Math.sin(a) * 45,
                        34, 34, a * 180 / Math.PI, 190);
                }
            } else if (m.kind === 'crucible_mortar') {
                const [x, y] = this._toLocal(m.x, m.y);
                if (!m.fired) drawAttackSector(g, x, y, 0, 42, Math.PI, pulse, '#e8a16a');
                else this._placeEnemyArt('fx_ground_ember', x, y, 92, 92, 0, 170);
            } else if (m.kind === 'vespa_web') {
                g.strokeColor = new Color(117, 255, 75, m.warn > 0 ? 100 : 220); g.lineWidth = m.warn > 0 ? 1.5 : 4;
                for (let e = 0; e < 6; e++) {
                    const a = m.nodes[e], b = m.nodes[(e + 1) % 6]; if (!a.alive || !b.alive) continue;
                    const [ax, ay] = this._toLocal(a.x, a.y), [bx, by] = this._toLocal(b.x, b.y);
                    if (m.warn > 0) drawChargeLane(g, ax, ay, Math.atan2(by - ay, bx - ax), Math.hypot(bx - ax, by - ay), 5, 0.5);
                    else drawEnergyBeam(g, ax, ay, bx, by, 5, this._visualTime, '#91dd64');
                }
            } else if (m.kind === 'vespa_jump') {
                for (const pt of m.points) if (!pt.hit) {
                    const [x, y] = this._toLocal(pt.x, pt.y);
                    const r = 30 + Math.max(0, pt.at - m.elapsed) * 48;
                    drawAttackSector(g, x, y, 0, 76, Math.PI, Math.max(0, 1 - (pt.at - m.elapsed)), '#a8bf62');
                }
            } else if (m.kind === 'vespa_poison_pool') {
                const [x, y] = this._toLocal(m.x, m.y);
                this._placeEnemyArt('fx_ground_acid', x, y, 154, 154, 0, 155 * Math.min(1, m.timer / 0.4));
            } else if (m.kind === 'vespa_rain') {
                for (const d of m.drops) {
                    const [x, y] = this._toLocal(d.x, d.y);
                    if (!d.hit) {
                        drawAttackSector(g, x, y, 0, 34, Math.PI, pulse, '#a8bf62');
                        // 最后半秒毒滴落向同一命中点；不再只有圈然后瞬间扣血。
                        if (m.timer < 0.8) this._placeEnemyArt('fx_enemy_toxic', x,
                            y + Math.max(0, (m.timer - 0.25) / 0.55) * 100, 25, 25, -90);
                    } else {
                        this._placeEnemyArt('fx_ground_acid', x, y, 74, 64, 0, 170 * Math.max(0, m.timer / 0.25));
                    }
                }
            } else if (m.kind === 'vespa_shell') {
                const n = m.nodes[0]; if (n?.alive) {
                    const [x, y] = this._toLocal(n.x, n.y);
                    g.fillColor = new Color(79, 210, 44, 72); hex(x, y, 54); g.fill();
                    g.strokeColor = new Color(179, 255, 125, 230); g.lineWidth = 4; hex(x, y, 54); g.stroke();
                    g.strokeColor = new Color(255, 100, 120, 220); g.lineWidth = 3; g.circle(x, y, 68 - (1 - m.timer / m.max) * 24); g.stroke();
                }
            } else if (m.kind === 'vespa_broken_ring') {
                const [x, y] = this._toLocal(m.x, m.y);
                const gap = Math.asin(0.18); // 与伤害判定的左右两处缺口完全一致。
                for (let half = 0; half < 2; half++) {
                    drawEnergyArc(g, x, y, m.radius, 13,
                        half * Math.PI + gap, (half + 1) * Math.PI - gap,
                        this._visualTime, '#8bdc59', 0.8);
                }
            } else if (m.kind === 'crucible_poles') {
                for (let i = 0; i < m.nodes.length; i++) if (m.nodes[i].alive) {
                    const n = m.nodes[i], [x, y] = this._toLocal(n.x, n.y);
                    const color = i === 0 ? '#77b1db' : '#d37aab';
                    drawAttackSector(g, x, y, 0, 150, Math.PI, 0.45, color);
                    // 吸引/排斥用径向流动碎屑说明方向，不铺蓝紫实心圆盘。
                    for (let k = 0; k < 8; k++) {
                        const a = k * Math.PI / 4;
                        const q = (this._visualTime * 0.65 + k * 0.13) % 1;
                        const r = 24 + (i === 0 ? 1 - q : q) * 112;
                        drawEnergyBeam(g, x + Math.cos(a) * r, y + Math.sin(a) * r,
                            x + Math.cos(a) * (r + 10), y + Math.sin(a) * (r + 10),
                            1.5, this._visualTime, color, 0.65);
                    }
                }
            } else if (m.kind === 'crucible_pistons') {
                for (let i = 0; i < m.lanes.length; i++) {
                    const lane = m.lanes[i];
                    g.fillColor = new Color(255, 118, 36, lane.hit ? 28 : 18 + i * 14);
                    g.strokeColor = new Color(255, 174, 76, lane.hit ? 70 : 190 + i * 20); g.lineWidth = lane.hit ? 1.5 : 3;
                    const [ax, ay] = this._toLocal(lane.vertical ? lane.center : 0, lane.vertical ? 0 : lane.center);
                    const [bx, by] = this._toLocal(lane.vertical ? lane.center : CANVAS_W, lane.vertical ? PLAYFIELD_BOTTOM : lane.center);
                    const angle = Math.atan2(by - ay, bx - ax), len = Math.hypot(bx - ax, by - ay);
                    drawChargeLane(g, ax, ay, angle, len, 35, lane.hit ? 0.2 : 0.8);
                    const flash = Math.max(0, 1 - (m.elapsed - lane.at) / 0.38);
                    if (lane.hit && flash > 0) {
                        drawEnergyBeam(g, ax, ay, bx, by, 35, this._visualTime, '#ffad58', flash);
                        for (let d = 40; d < len; d += 90) this._placeEnemyArt('fx_enemy_ember_brand',
                            ax + Math.cos(angle) * d, ay + Math.sin(angle) * d, 62, 62, d + this._visualTime * 45, 220 * flash);
                    }
                }
            } else if (m.kind === 'crucible_backflow') {
                const [x, y] = this._toLocal(boss.x, boss.y);
                for (let k = 0; k < 3; k++) {
                    const halfGap = 35 * Math.PI / 180;
                    drawEnergyArc(g, x, y, 190 + k * 32, m.warn > 0 ? 4 : 11,
                        -m.safeAngle + halfGap, -m.safeAngle + Math.PI * 2 - halfGap,
                        this._visualTime + k * 0.2, '#ff963a', m.warn > 0 ? 0.32 : 0.8);
                }
                g.strokeColor = new Color(100, 205, 255, 210); g.lineWidth = 3;
                const s0 = m.safeAngle - 35 * Math.PI / 180, s1 = m.safeAngle + 35 * Math.PI / 180;
                g.moveTo(x + Math.cos(s0) * 272, y - Math.sin(s0) * 272);
                for (let q = 1; q <= 12; q++) {
                    const a = s0 + (s1 - s0) * q / 12;
                    g.lineTo(x + Math.cos(a) * 272, y - Math.sin(a) * 272);
                }
                g.stroke();
            } else if (m.kind === 'manyfold_lines') {
                for (let i = 0; i < m.lines.length; i++) {
                    const l = m.lines[i], [ax, ay] = this._toLocal(l.ax, l.ay), [bx, by] = this._toLocal(l.bx, l.by);
                    const angle = Math.atan2(by - ay, bx - ax), length = Math.hypot(bx - ax, by - ay);
                    if (!l.hit) drawChargeLane(g, ax, ay, angle, length, 11, Math.min(1, m.elapsed / l.at));
                    else {
                        const flash = Math.max(0, 1 - (m.elapsed - l.at) / 0.32);
                        if (flash > 0) {
                            drawEnergyBeam(g, ax, ay, bx, by, 11, this._visualTime, '#c699f3', flash);
                            for (let d = 40; d < length; d += 110) this._placeEnemyArt('fx_enemy_void_blade',
                                ax + Math.cos(angle) * d, ay + Math.sin(angle) * d, 54, 54, angle * 180 / Math.PI, 240 * flash);
                        }
                    }
                }
            } else if (m.kind === 'manyfold_mirror') {
                const [ax, ay] = this._toLocal(m.vertical ? CANVAS_W / 2 : 0, m.vertical ? 0 : PLAYFIELD_BOTTOM / 2);
                const [bx, by] = this._toLocal(m.vertical ? CANVAS_W / 2 : CANVAS_W, m.vertical ? PLAYFIELD_BOTTOM : PLAYFIELD_BOTTOM / 2);
                drawEnergyBeam(g, ax, ay, bx, by, 6, this._visualTime, '#c699f3');
            } else if (m.kind === 'manyfold_shadow') {
                if (m.points.length > 1) {
                    for (let k = 1; k < m.points.length; k++) {
                        const [ax, ay] = this._toLocal(m.points[k - 1].x, m.points[k - 1].y), [bx, by] = this._toLocal(m.points[k].x, m.points[k].y);
                        if (m.warn > 0) drawChargeLane(g, ax, ay, Math.atan2(by - ay, bx - ax), Math.hypot(bx - ax, by - ay), 24, 0.25);
                        else drawEnergyBeam(g, ax, ay, bx, by, 3, this._visualTime, '#c699f3', 0.25);
                    }
                    if (m.warn <= 0) {
                        // 裁片沿真实命中游标回放，轨迹只保留淡尾迹。
                        const index = Math.min(m.points.length - 1, Math.floor(m.cursor));
                        const pt = m.points[index], prev = m.points[Math.max(0, index - 1)];
                        const [x, y] = this._toLocal(pt.x, pt.y);
                        const angle = Math.atan2(-(pt.y - prev.y), pt.x - prev.x) * 180 / Math.PI;
                        this._placeEnemyArt('fx_enemy_void_blade', x, y, 48, 48, angle, 240);
                    }
                }
            } else if (m.kind === 'manyfold_sectors') {
                const [x, y] = this._toLocal(boss.x, boss.y);
                for (let k = 0; k < 6; k++) {
                    const [a0, a1] = localSectorBounds(k, 6);
                    drawAttackSector(g, x, y, (a0 + a1) / 2, 285, (a1 - a0) / 2, pulse,
                        k === m.safe ? '#719b96' : '#c18ada');
                    if (k !== m.safe && m.elapsed >= 1) {
                        const a = (a0 + a1) / 2;
                        for (const r of [110, 210]) this._placeEnemyArt('fx_enemy_void_blade',
                            x + Math.cos(a) * r, y + Math.sin(a) * r, 64, 64, a * 180 / Math.PI, 180);
                    }
                }
            } else if (m.kind === 'manyfold_boundary') {
                const q = m.progress ?? 0, ix = 128 * q, iy = 58 * q;
                const dead = m.nodes.filter((n: any) => !n.alive);
                const spans = (start: number, end: number, gaps: number[]): number[][] => {
                    let result: number[][] = [[start, end]];
                    for (const center of gaps) {
                        const lo = clamp(center - 75, start, end), hi = clamp(center + 75, start, end);
                        const next: number[][] = [];
                        for (const [a, b] of result) {
                            if (hi <= a || lo >= b) next.push([a, b]);
                            else {
                                if (lo - a > 1) next.push([a, lo]);
                                if (b - hi > 1) next.push([hi, b]);
                            }
                        }
                        result = next;
                    }
                    return result;
                };
                const strokeBoundary = (color: Color, width: number): void => {
                    g.strokeColor = color; g.lineWidth = width;
                    const draw = (ax: number, ay: number, bx: number, by: number): void => {
                        const [x0, y0] = this._toLocal(ax, ay), [x1, y1] = this._toLocal(bx, by);
                        drawEnergyBeam(g, x0, y0, x1, y1, Math.max(2, width * 0.5), this._visualTime, '#c699f3');
                    };
                    for (const [a, b] of spans(iy, PLAYFIELD_BOTTOM - iy, dead.filter((n: any) => n.edge === 'left').map((n: any) => n.y))) draw(ix, a, ix, b);
                    for (const [a, b] of spans(iy, PLAYFIELD_BOTTOM - iy, dead.filter((n: any) => n.edge === 'right').map((n: any) => n.y))) draw(CANVAS_W - ix, a, CANVAS_W - ix, b);
                    for (const [a, b] of spans(ix, CANVAS_W - ix, dead.filter((n: any) => n.edge === 'bottom').map((n: any) => n.x))) draw(a, iy, b, iy);
                    for (const [a, b] of spans(ix, CANVAS_W - ix, dead.filter((n: any) => n.edge === 'top').map((n: any) => n.x))) draw(a, PLAYFIELD_BOTTOM - iy, b, PLAYFIELD_BOTTOM - iy);
                };
                strokeBoundary(new Color(255, 75, 200, 80 + Math.floor(pulse * 80)), 12);
                strokeBoundary(new Color(214, 175, 255, 225), 5);
                // 已破镜针的位置用青色端点标出，明确告诉玩家这里是可穿越的安全口。
                g.strokeColor = new Color(100, 235, 255, 235); g.lineWidth = 4;
                for (const n of dead) {
                    const horizontal = n.edge === 'top' || n.edge === 'bottom';
                    for (const side of [-75, 75]) {
                        const wx = horizontal ? n.x + side : (n.edge === 'left' ? ix : CANVAS_W - ix);
                        const wy = horizontal ? (n.edge === 'bottom' ? iy : PLAYFIELD_BOTTOM - iy) : n.y + side;
                        const dx = horizontal ? 0 : (n.edge === 'left' ? 18 : -18);
                        const dy = horizontal ? (n.edge === 'bottom' ? 18 : -18) : 0;
                        const [x0, y0] = this._toLocal(wx, wy), [x1, y1] = this._toLocal(wx + dx, wy + dy);
                        g.moveTo(x0, y0); g.lineTo(x1, y1); g.stroke();
                    }
                }
            }
        }

        // 机制目标统一显示生命比例和材质符号；它们同时存在于真实子弹目标列表。
        for (const n of this._docBossTargets) if (n.alive) {
            const [x, y] = this._toLocal(n.x, n.y), ratio = clamp(n.hp / n.maxHp, 0, 1);
            const isVespa = n.kind.includes('vespa'), isMany = n.kind.includes('manyfold');
            g.fillColor = isVespa ? new Color(66, 145, 40, 180) : isMany ? new Color(73, 42, 105, 190) : new Color(95, 57, 31, 190);
            hex(x, y, n.radius + 4); g.fill();
            this._placeEnemyArt(isVespa ? 'fx_enemy_web' : isMany ? 'fx_enemy_void_blade' : 'fx_enemy_saw',
                x, y, n.radius * 2.1, n.radius * 2.1, isMany ? this._visualTime * 30 : 0);
            g.strokeColor = isVespa ? new Color(148, 255, 88, 245) : isMany ? new Color(210, 177, 255, 245) : new Color(255, 154, 64, 245);
            g.lineWidth = 2.5; hex(x, y, n.radius + 4); g.stroke();
            g.fillColor = new Color(15, 20, 28, 215); g.rect(x - 18, y - n.radius - 12, 36, 4); g.fill();
            g.fillColor = isVespa ? new Color(117, 255, 67, 245) : isMany ? new Color(196, 143, 255, 245) : new Color(255, 135, 42, 245);
            g.rect(x - 18, y - n.radius - 12, 36 * ratio, 4); g.fill();
        }
    }

    /** 从固定池绘制一张持续敌方技能贴图；只负责表现，不参与碰撞。 */
    private _placeEnemyArt(
        key: string, x: number, y: number, width: number, height = width,
        rotationDeg = 0, alpha = 255, tint = '#ffffff',
        pool: SpriteNodePool = this._enemyArtPool,
    ): void {
        const node = pool.acquire();
        if (!node) return;
        node.getComponent(UITransform)!.setContentSize(Math.max(2, width), Math.max(2, height));
        const sprite = node.getComponent(Sprite)!;
        sprite.sizeMode = Sprite.SizeMode.CUSTOM;
        sprite.trim = false;
        const clip = EFFECT_ANIMATIONS[key];
        if (clip) applyAnimationFrame(sprite, clip, clip.frames[Math.floor(this._visualTime * 7) % clip.frames.length]);
        else applyArtSprite(sprite, key);
        const color = Color.fromHEX(new Color(), tint);
        color.a = Math.max(0, Math.min(255, Math.round(alpha)));
        sprite.color = color;
        node.setPosition(Math.round(x), Math.round(y), 0);
        node.setScale(new Vec3(1, 1, 1));
        node.setRotationFromEuler(0, 0, rotationDeg);
    }

    private _drawEntities() {
        const g = this._gameGfx;
        g.clear();
        // 放在 !inCombat 早退之前：离开战斗（暂停/结算/选人）时也要把头顶层数收起。
        this._syncSoulHeadLabel();
        this._turretBasePool.releaseAll();
        this._turretBarrelPool.releaseAll();
        this._summonArtPool.releaseAll();
        this._enemyArtPool.releaseAll();
        this._groundArtPool.releaseAll();

        // Background is now the _bgSprite layer (bg_chapter<N>, set in _updateBgForChapter()),
        // sitting behind _gameLayer — no more opaque fillRect here, or it would hide the art.
        if (!this._inCombat()) return;

        // 金币与特殊物品分池；共用独立原画及轻微漂浮，不生成逐帧节点。
        this._coinPool.releaseAll();
        this._lootPool.releaseAll();
        this._lootRewards = this._lootRewards.filter(reward => reward.until > this._visualTime);
        for (const reward of this._lootRewards) {
            const [rx, ry] = this._toLocal(reward.x, reward.y);
            this._drawLootArt(reward.id, rx, ry + 30, 2.4 - (reward.until - this._visualTime), reward.until - this._visualTime);
        }
        const crowdedCoins = this._economy.drops.length > 48;
        for (const drop of this._economy.drops) {
            const [dx, dy] = this._toLocal(drop.x, drop.y);
            // 特殊掉落逐物件显示，与金币分池，密集金币不会挤掉重要物品。
            if (drop.kind && drop.kind !== 'gold') {
                g.fillColor = new Color(4, 10, 20, 85);
                g.ellipse(dx, dy - 12, (dropVisual(drop.kind)?.size ?? 36) * 0.28, 3.5); g.fill();
                this._drawLootArt(drop.kind, dx, dy, drop.age, drop.life);
                continue;
            }
            const coin = this._coinPool.acquire();
            if (!coin) continue;
            g.fillColor = new Color(4, 10, 20, 72);
            g.ellipse(dx, dy - 10, 8, 3); g.fill();
            // 后期上百枚高亮金币会盖住近战角色与敌人轮廓。高密度时缩小远处
            // 金币并降低透明度，靠近玩家进入拾取关注区后恢复全亮。
            const nearPlayer = this._player && Vec.dist(drop.x, drop.y, this._player.x, this._player.y) < 150;
            const densityScale = crowdedCoins && !nearPlayer ? 0.78 : 1;
            const size = (25 + Math.min(9, drop.amount / 10)) * densityScale;
            coin.getComponent(UITransform)!.setContentSize(size, size);
            const sprite = coin.getComponent(Sprite)!;
            sprite.sizeMode = Sprite.SizeMode.CUSTOM;
            applyArtSprite(sprite, 'ui_gold_coin');
            sprite.color = new Color(255, 255, 255, crowdedCoins && !nearPlayer ? 150 : 255);
            const bob = Math.sin(drop.age * 4.5) * 2.5;
            coin.setPosition(Math.round(dx), Math.round(dy + bob), 0);
            // X轴压缩模拟金币翻面，保持最窄仍有足够面积，不退化成黄色圆点。
            const flip = 0.55 + Math.abs(Math.cos(drop.age * 5.2)) * 0.45;
            coin.setScale(new Vec3(flip, 1, 1));
        }

        // Death zones
        for (const z of this._deathZones) {
            const [zx, zy] = this._toLocal(z.x, z.y);
            g.fillColor = new Color(200, 0, 0, 60);
            g.circle(zx, zy, z.r); g.fill();
            g.strokeColor = new Color(255, 68, 68, 200);
            g.lineWidth = 2; g.circle(zx, zy, z.r); g.stroke();
        }

        // 冰场：浅冰面、断续晶棱与向内漂移的霜片；收尾整体消散，不留孤立细圈。
        for (const z of this._iceZones) {
            if (!z.field) continue;
            const [zx, zy] = this._toLocal(z.x, z.y);
            const age = (z.duration ?? 12) - z.timer;
            const fade = Math.min(1, age / 0.32, z.timer / 0.7);
            g.fillColor = new Color(85, 191, 236, Math.floor(27 * fade));
            g.circle(zx, zy, z.r * 0.94); g.fill();
            g.fillColor = new Color(180, 239, 255, Math.floor(19 * fade));
            g.circle(zx, zy, z.r * 0.55); g.fill();
            for (let i = 0; i < 10; i++) {
                const a = i * Math.PI * 2 / 10 + Math.sin(this._visualTime * 0.45 + i) * 0.03;
                drawEnergyArc(g, zx, zy, z.r - 2, 1.8, a, a + 0.37,
                    this._visualTime + i * 0.2, '#8eeaff', 0.6 * fade);
                const cr = z.r * (0.67 + (i % 3) * 0.085);
                const cx = zx + Math.cos(a + 0.15) * cr, cy = zy + Math.sin(a + 0.15) * cr;
                const tip = 7 + (i % 3) * 3;
                g.fillColor = new Color(173, 234, 255, Math.floor(105 * fade));
                g.moveTo(cx + Math.cos(a) * tip, cy + Math.sin(a) * tip);
                g.lineTo(cx - Math.sin(a) * 3, cy + Math.cos(a) * 3);
                g.lineTo(cx - Math.cos(a) * tip * 0.55, cy - Math.sin(a) * tip * 0.55);
                g.lineTo(cx + Math.sin(a) * 3, cy - Math.cos(a) * 3); g.close(); g.fill();
            }
            for (let i = 0; i < 6; i++) {
                const a = i * Math.PI / 3 + this._visualTime * 0.17;
                const drift = 0.48 + 0.12 * Math.sin(this._visualTime * 1.6 + i * 1.8);
                const cx = zx + Math.cos(a) * z.r * drift, cy = zy + Math.sin(a) * z.r * drift;
                g.strokeColor = new Color(213, 249, 255, Math.floor(105 * fade));
                g.lineWidth = 1.5;
                g.moveTo(cx - 4, cy); g.lineTo(cx + 4, cy);
                g.moveTo(cx, cy - 4); g.lineTo(cx, cy + 4); g.stroke();
            }
        }

        // 深海水柱：旋流核心、浮动水滴与脚下涟漪，射击时收紧并提亮。
        for (const z of this._pillars) {
            const [zx, zy] = this._toLocal(z.x, z.y);
            const flash = z.state !== 'idle' ? (Math.sin(this._visualTime * 8) * 0.5 + 0.5) : 0;
            drawEnergyArc(g, zx, zy, z.r, 2.5, 0, Math.PI * 2, this._visualTime, '#5dcaff', 0.6);
            this._placeEnemyArt('fx_enemy_water_bomb', zx, zy + 5, z.r * 2, z.r * 2,
                this._visualTime * 40, 180 + Math.floor(flash * 65));
            for (let drop = 0; drop < 3; drop++) {
                const a = this._visualTime * 1.6 + drop * Math.PI * 2 / 3;
                this._placeEnemyArt('fx_enemy_water_lance', zx + Math.cos(a) * z.r * 0.65,
                    zy + 8 + Math.sin(a) * z.r * 0.7, 13, 13, a * 180 / Math.PI, 170);
            }
        }

        // 测试房间冰冻预告区（深海恐惧）：闪烁蓝圈，越临近越亮
        for (const z of this._telegraphZones) {
            const [zx, zy] = this._toLocal(z.x, z.y);
            const urgent = Math.max(0, z.timer / 3);
            const pulse = 0.5 + 0.5 * Math.sin(this._visualTime * 10);
            drawAttackSector(g, zx, zy, 0, z.r, Math.PI, 1 - urgent, '#93c5d2');
            this._placeEnemyArt('fx_ground_water', zx, zy, z.r * 1.7, z.r * 1.7, 0, 65 + (1 - urgent) * 45);
        }

        // 酸囊/焚芯咒仆地面危险区：毒囊带抛物线，火环由暗到亮后留下余烬。
        for (const z of this._enemyHazards) {
            const [zx, zy] = this._toLocal(z.x, z.y);
            if (z.kind === 'trap') {
                const progress = z.phase === 'telegraph' ? 1 - z.timer / z.telegraphMax : 1;
                const pulse = 0.5 + 0.5 * Math.sin(this._visualTime * 7 + z.x * 0.02);
                g.strokeColor = new Color(255, 84, 65, z.phase === 'telegraph' ? 130 + Math.floor(progress * 120) : 225);
                g.lineWidth = z.phase === 'telegraph' ? 2 : 3;
                for (let tooth = 0; tooth < 6; tooth++) {
                    const a0 = tooth / 6 * Math.PI * 2;
                    const a1 = (tooth + 1) / 6 * Math.PI * 2;
                    const inner = z.r * (z.phase === 'telegraph' ? 0.58 + progress * 0.16 : 0.47);
                    g.moveTo(zx + Math.cos(a0) * z.r, zy + Math.sin(a0) * z.r);
                    g.lineTo(zx + Math.cos((a0 + a1) * 0.5) * inner, zy + Math.sin((a0 + a1) * 0.5) * inner);
                    g.lineTo(zx + Math.cos(a1) * z.r, zy + Math.sin(a1) * z.r);
                    g.stroke();
                }
                g.fillColor = new Color(255, 118, 80, 210);
                g.circle(zx, zy, 3 + pulse * 2); g.fill();
                this._placeEnemyArt('fx_enemy_web', zx, zy, z.r * 2.25, z.r * 2.25,
                    this._visualTime * 9, z.phase === 'telegraph' ? 82 + progress * 68 : 205);
                continue;
            }
            // 通用预警（敌人技能优化方案）：圆圈/射线/环带随剩余时间渐亮，到期即消失。
            if (z.kind === 'warn_circle' || z.kind === 'warn_line' || z.kind === 'warn_ring') {
                const progress = Math.min(1, Math.max(0, 1 - z.timer / Math.max(0.001, z.telegraphMax)));
                const pulse = 0.5 + 0.5 * Math.sin(this._visualTime * 9);
                const base = Color.fromHEX(new Color(), z.color || '#ff5544');
                if (z.kind === 'warn_ring') {
                    // 环带：只描 r±band 的环身，环心与环外留空，与环带判定严格一致。
                    const band = Math.max(4, z.band ?? 22);
                    g.strokeColor = new Color(base.r, base.g, base.b, 60 + Math.floor(progress * 70));
                    g.lineWidth = band * 2;
                    g.circle(zx, zy, z.r); g.stroke();
                    g.strokeColor = new Color(base.r, base.g, base.b, 150 + Math.floor(progress * 105));
                    g.lineWidth = 3 + progress * 3;
                    g.circle(zx, zy, z.r - band); g.stroke();
                    g.circle(zx, zy, z.r + band); g.stroke();
                    g.strokeColor = new Color(base.r, base.g, base.b, 170 + Math.floor(pulse * 85));
                    g.lineWidth = band * 2;
                    g.arc(zx, zy, z.r, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * progress, false); g.stroke();
                } else if (z.kind === 'warn_circle') {
                    g.fillColor = new Color(base.r, base.g, base.b, Math.floor(16 + progress * 36));
                    g.circle(zx, zy, z.r); g.fill();
                    g.strokeColor = new Color(base.r, base.g, base.b, 110 + Math.floor(progress * 145));
                    g.lineWidth = 2 + progress * 2;
                    g.circle(zx, zy, z.r); g.stroke();
                    g.fillColor = new Color(base.r, base.g, base.b, 150 + Math.floor(pulse * 105));
                    g.circle(zx, zy, 3 + progress * 4); g.fill();
                } else {
                    const angle = z.angle ?? 0;
                    const len = z.length ?? 600;
                    const [ex, ey] = this._toLocal(z.x + Math.cos(angle) * len, z.y + Math.sin(angle) * len);
                    g.strokeColor = new Color(base.r, base.g, base.b, 110 + Math.floor(progress * 145));
                    g.lineWidth = 5 + progress * 5;
                    g.moveTo(zx, zy); g.lineTo(ex, ey); g.stroke();
                    // 沿线推进的垂直刻度：剩余时间越少刻度越密，读作"即将发射"。
                    g.lineWidth = 2;
                    const perp = angle + Math.PI / 2;
                    for (let s = 1; s <= 4; s++) {
                        const t = s / 5;
                        const cxp = zx + (ex - zx) * t;
                        const cyp = zy + (ey - zy) * t;
                        g.moveTo(cxp + Math.cos(perp) * 13, cyp + Math.sin(perp) * 13);
                        g.lineTo(cxp - Math.cos(perp) * 13, cyp - Math.sin(perp) * 13);
                    }
                    g.stroke();
                }
                continue;
            }
            const acid = z.kind === 'acid';
            if (z.phase === 'telegraph') {
                const progress = 1 - z.timer / z.telegraphMax;
                g.fillColor = acid ? new Color(80, 220, 45, 22) : new Color(255, 75, 20, 20 + Math.floor(progress * 42));
                g.strokeColor = acid ? new Color(125, 255, 70, 220) : new Color(255, 145, 55, 155 + Math.floor(progress * 100));
                g.lineWidth = 2 + (acid ? 0 : progress * 2.5);
                for (let seg = 0; seg < 12; seg += 2) {
                    const a0 = seg / 12 * Math.PI * 2;
                    const a1 = (seg + 1) / 12 * Math.PI * 2;
                    g.arc(zx, zy, z.r, a0, a1, false); g.stroke();
                }
                if (acid) {
                    const t = progress;
                    const ox = z.fromX + (z.x - z.fromX) * t;
                    const oy = z.fromY + (z.y - z.fromY) * t - Math.sin(Math.PI * t) * 70;
                    const [px, py] = this._toLocal(ox, oy);
                    // 实体毒囊沿抛物轨迹飞行，不叠加巨大的菱形程序轮廓。
                    this._placeEnemyArt('fx_enemy_toxic', px, py, 28, 28,
                        -Math.atan2(z.y - z.fromY, z.x - z.fromX) * 180 / Math.PI, 225);
                } else {
                    for (let k = 0; k < 6; k++) {
                        const a = k / 6 * Math.PI * 2 + this._visualTime * 0.35;
                        g.strokeColor = new Color(255, 180, 70, 120 + Math.floor(progress * 120));
                        g.lineWidth = 1.5;
                        g.moveTo(zx + Math.cos(a) * 14, zy + Math.sin(a) * 14);
                        g.lineTo(zx + Math.cos(a) * (z.r - 6), zy + Math.sin(a) * (z.r - 6)); g.stroke();
                    }
                }
            } else {
                const pulse = 0.5 + 0.5 * Math.sin(this._visualTime * 3.5 + z.x * 0.01);
                const fade = Math.min(1, z.timer / 0.4);
                this._placeEnemyArt(acid ? 'fx_ground_acid' : 'fx_ground_ember', zx, zy,
                    z.r * 2.3, z.r * 2.3, 0, (acid ? 155 : 175) * fade);

            }
        }

        // 三相祭司晶墙：预警为细长虚框，启动后变成可碰撞的冰晶实体。
        for (const w of this._priestWalls) {
            const [wx, wy] = this._toLocal(w.x, w.y);
            const pulse = 0.5 + 0.5 * Math.sin(this._visualTime * 8 + w.y * 0.02);
            g.fillColor = new Color(90, 205, 255, w.warn > 0 ? 18 + Math.floor(pulse * 16) : 72);
            g.moveTo(wx - w.r, wy - w.halfH); g.lineTo(wx + w.r, wy - w.halfH + 12);
            g.lineTo(wx + w.r, wy + w.halfH - 12); g.lineTo(wx - w.r, wy + w.halfH); g.close(); g.fill();
            g.strokeColor = new Color(175, 238, 255, w.warn > 0 ? 125 + Math.floor(pulse * 80) : 235);
            g.lineWidth = w.warn > 0 ? 1.8 : 3.2;
            g.moveTo(wx - w.r, wy - w.halfH); g.lineTo(wx + w.r, wy - w.halfH + 12);
            g.lineTo(wx + w.r, wy + w.halfH - 12); g.lineTo(wx - w.r, wy + w.halfH); g.close(); g.stroke();
        }

        // 雷相导体与真实三角电网；节点生命越低，内核越暗。
        for (const group of this._triuneNetworks) {
            if (group.dead) continue;
            if (group.activeIn <= 0) {
                const arcPulse = 0.5 + 0.5 * Math.sin(this._visualTime * 13);
                g.strokeColor = new Color(202, 247, 255, 155 + Math.floor(arcPulse * 90));
                g.lineWidth = 3 + arcPulse * 1.5;
                for (let edge = 0; edge < 3; edge++) {
                    const a = group.nodes[edge], b = group.nodes[(edge + 1) % 3];
                    const [ax, ay] = this._toLocal(a.x, a.y), [bx, by] = this._toLocal(b.x, b.y);
                    drawEnergyBeam(g, ax, ay, bx, by, 4, this._visualTime);
                }
            }
            for (const n of group.nodes) if (n.alive) {
                const [nx, ny] = this._toLocal(n.x, n.y);
                const ratio = Math.max(0, n.hp / n.maxHp);
                g.fillColor = new Color(45, 100, 125, 105); g.circle(nx, ny, 16); g.fill();
                g.strokeColor = new Color(205, 250, 255, 160 + Math.floor(ratio * 90)); g.lineWidth = 2.5;
                for (let side = 0; side < 6; side++) {
                    const a0 = side / 6 * Math.PI * 2, a1 = (side + 1) / 6 * Math.PI * 2;
                    g.moveTo(nx + Math.cos(a0) * 16, ny + Math.sin(a0) * 16);
                    g.lineTo(nx + Math.cos(a1) * 16, ny + Math.sin(a1) * 16); g.stroke();
                }
                g.fillColor = new Color(220, 255, 255, 105 + Math.floor(ratio * 145)); g.circle(nx, ny, 5 + ratio * 3); g.fill();
            }
        }

        // 磁轨回转锯：轨道在0.75秒预警期间完整可见，随后只保留低亮路径与实体锯片。
        for (const s of this._railSaws) {
            const [cx, cy] = this._toLocal(s.cx, s.cy);
            const warning = s.warn > 0;
            g.strokeColor = new Color(255, 151, 48, warning ? 215 : 65);
            g.lineWidth = warning ? 2.4 : 1.3;
            for (let seg = 0; seg < 24; seg += 2) {
                const a0 = seg / 24 * Math.PI * 2, a1 = (seg + 1) / 24 * Math.PI * 2;
                g.moveTo(cx + Math.cos(a0) * 145, cy + Math.sin(a0) * 80);
                g.lineTo(cx + Math.cos(a1) * 145, cy + Math.sin(a1) * 80); g.stroke();
            }
            if (!warning) {
                const [sx, sy] = this._toLocal(s.x, s.y);
                const spin = this._visualTime * 18 * s.dir;
                g.fillColor = new Color(105, 42, 12, 210); g.circle(sx, sy, 18); g.fill();
                g.strokeColor = new Color(255, 171, 54, 245); g.lineWidth = 3;
                for (let tooth = 0; tooth < 8; tooth++) {
                    const a = spin + tooth * Math.PI / 4;
                    g.moveTo(sx + Math.cos(a) * 10, sy + Math.sin(a) * 10);
                    g.lineTo(sx + Math.cos(a) * 22, sy + Math.sin(a) * 22); g.stroke();
                }
                g.fillColor = new Color(255, 219, 122, 245); g.circle(sx, sy, 5); g.fill();
                this._placeEnemyArt('fx_enemy_saw', sx, sy, 52, 52,
                    -spin * 180 / Math.PI, 245);
            }
        }

        this._drawDocBossMechanics(g);

        // 灭世机神·集束导弹预告区：橙红闪烁圈，越临近越亮（与冰冻预告区区分）
        for (const z of this._missileZones) {
            const [zx, zy] = this._toLocal(z.x, z.y);
            const urgent = Math.max(0, z.timer / 2);
            const pulse = 0.5 + 0.5 * Math.sin(this._visualTime * 12);
            const alpha = Math.floor((70 + (1 - urgent) * 140) * (0.55 + 0.45 * pulse));
            drawAttackSector(g, zx, zy, 0, z.r, Math.PI, 1 - urgent, '#e8a16a');
            if (z.timer < 0.55) this._placeEnemyArt('fx_enemy_missile', zx, zy + z.timer * 180, 44, 36, -90, 230);
        }

        // 技能瞄准辅助层（纯视觉提示）：Q 方向技就绪虚线瞄准线 + E 放置预览圈。
        // 不参与任何结算；只在 playing/testRoom 且玩家存活时绘制。
        if (this._player?.alive && (this.state === 'playing' || this.state === 'testRoom')) {
            const aim = this._player.qAimPreview?.(this);
            if (aim) {
                const [ax0, ay0] = this._toLocal(aim.x, aim.y);
                const [ax1, ay1] = this._toLocal(aim.x + aim.dx * aim.len, aim.y + aim.dy * aim.len);
                const pulse = 0.6 + 0.4 * Math.sin(this._visualTime * 5);
                g.strokeColor = new Color(232, 226, 208, Math.floor(120 * pulse));
                g.lineWidth = 2;
                const dist = Math.hypot(ax1 - ax0, ay1 - ay0) || 1;
                const ux = (ax1 - ax0) / dist, uy = (ay1 - ay0) / dist;
                for (let d = 0; d < dist; d += 26) {
                    const seg = Math.min(14, dist - d);
                    g.moveTo(ax0 + ux * d, ay0 + uy * d);
                    g.lineTo(ax0 + ux * (d + seg), ay0 + uy * (d + seg)); g.stroke();
                }
                const headA = Math.atan2(ay1 - ay0, ax1 - ax0);
                for (const off of [Math.PI * 0.82, -Math.PI * 0.82]) {
                    g.moveTo(ax1, ay1);
                    g.lineTo(ax1 + Math.cos(headA + off) * 16, ay1 + Math.sin(headA + off) * 16); g.stroke();
                }
            }
            const tp = this._player.eTargetPreview?.(this);
            if (tp) {
                const [cx, cy] = this._toLocal(tp.x, tp.y);
                const pulse = 0.55 + 0.45 * Math.sin(this._visualTime * 6);
                g.fillColor = new Color(168, 224, 110, Math.floor(26 * pulse));
                g.circle(cx, cy, tp.r); g.fill();
                g.strokeColor = new Color(168, 224, 110, Math.floor(220 * pulse));
                g.lineWidth = 3; g.circle(cx, cy, tp.r); g.stroke();
                // 虚线内环 + 中心十字 + 角色→落点细连线
                g.lineWidth = 1.5;
                for (let i = 0; i < 36; i += 2) {
                    const a0 = (i / 36) * Math.PI * 2, a1 = ((i + 1) / 36) * Math.PI * 2;
                    g.moveTo(cx + Math.cos(a0) * tp.r * 0.8, cy + Math.sin(a0) * tp.r * 0.8);
                    g.lineTo(cx + Math.cos(a1) * tp.r * 0.8, cy + Math.sin(a1) * tp.r * 0.8); g.stroke();
                }
                g.strokeColor = new Color(220, 255, 190, Math.floor(230 * pulse));
                g.lineWidth = 2;
                g.moveTo(cx - 12, cy); g.lineTo(cx + 12, cy); g.stroke();
                g.moveTo(cx, cy - 12); g.lineTo(cx, cy + 12); g.stroke();
                const [px0, py0] = this._toLocal(this._player.x, this._player.y);
                g.strokeColor = new Color(168, 224, 110, Math.floor(70 * pulse));
                g.lineWidth = 1;
                g.moveTo(px0, py0); g.lineTo(cx, cy); g.stroke();
            }
        }

        // Turrets / clones — 用明确的底座、炮管和朝向替代“蓝色圆圈占位”。
        for (const t of this._turrets) {
            if (!t.alive) continue;
            // 时空切割突刺序列：无实体渲染，玩家本体的位移就是表现
            if (t.kind === 'alphaStrike') continue;
            // 化气为剑：淡金轨迹环 + 每把飞剑一把短刃（非实体，不画炮台底座）
            if (t.kind === 'qiSwords') {
                const [cx, cy] = this._toLocal(t.x, t.y);
                g.strokeColor = new Color(255, 226, 150, 60);
                g.lineWidth = 1.5;
                g.circle(cx, cy, 90); g.stroke();
                for (const [sx, sy] of (t._pts || [])) {
                    const [px, py] = this._toLocal(sx, sy);
                    g.strokeColor = new Color(255, 240, 190, 230);
                    g.lineWidth = 3;
                    g.moveTo(px - 5, py + 5); g.lineTo(px + 5, py - 5); g.stroke();
                    g.fillColor = new Color(255, 226, 150, 160);
                    g.circle(px, py, 3); g.fill();
                }
                continue;
            }
            // 保命分身：紫色半透明虚影 + 脉动外环，随剩余时间淡出
            if (t.kind === 'lifeClone') {
                const [lx, ly] = this._toLocal(t.x, t.y);
                const fade = Math.max(0, Math.min(1, t._t / 1.5));
                g.fillColor = new Color(120, 70, 200, Math.floor(110 * fade));
                g.circle(lx, ly, 18); g.fill();
                g.strokeColor = new Color(190, 130, 255, Math.floor(200 * fade));
                g.lineWidth = 2.5;
                g.circle(lx, ly, 18 + Math.sin(this._visualTime * 6) * 3); g.stroke();
                continue;
            }
            // 骨刺·穿刺闪线：出刺方向 0.28 秒骨白渐隐直线（Q 指向提示）
            if (t.kind === 'boneSpearFlash') {
                const [sx0, sy0] = this._toLocal(t.x, t.y);
                const [ex, ey] = this._toLocal(t.x + t._dx * t._len, t.y + t._dy * t._len);
                const a = Math.max(0, t._t / 0.28);
                g.strokeColor = new Color(232, 226, 208, Math.floor(235 * a));
                g.lineWidth = 9; g.moveTo(sx0, sy0); g.lineTo(ex, ey); g.stroke();
                g.strokeColor = new Color(255, 252, 240, Math.floor(165 * a));
                g.lineWidth = 2.5; g.moveTo(sx0, sy0); g.lineTo(ex, ey); g.stroke();
                continue;
            }
            // 亡者天灾·灵魂冲击波：贴图冲击环（fx_plague_wave，随 t.r 扩大）+ 缓旋
            if (t.kind === 'plagueWave') {
                const [wx, wy] = this._toLocal(t.x, t.y);
                const fade = Math.max(0, t._t / 0.7);
                const size = (t.r + 46) * 2;
                this._placeEnemyArt('fx_plague_wave', wx, wy, size, size,
                    (this._visualTime * 40) % 360, Math.floor(235 * fade));
                continue;
            }
            // 亡灵法师·骸骨仆从：骨白小圆 + 血圈 + 顶部骨头标识
            if (t.kind === 'skeleton') {
                // 复苏浮现：_spawnT 0.6→0 期间从地下 16px 升起并渐显，脚下画召唤法阵
                const spawn = t._spawnT ?? 0;
                const rise = Math.min(1, spawn / 0.6);
                const [kx, ky] = this._toLocal(t.x, t.y - rise * 16);
                const fade = Math.max(0, Math.min(1, t._t / 2)) * (1 - rise * 0.85);
                // 贴图立绘（unit_skeleton）：走召唤物池（实体层，与单位同层不悬浮遮挡）。
                // 素材抠图后为 148×256 竖长俯视骨架（头朝上），按宽高比 ~1.73 渲染避免拉胖
                const artW = 40 * (0.72 + 0.28 * (1 - rise));
                this._placeEnemyArt('unit_skeleton', kx, ky, artW, artW * 1.73, 0,
                    Math.floor(255 * Math.max(0.25, fade)), '#ffffff', this._summonArtPool);
                // 生命圈：剩余血量比例（贴图之上的程序叠加）
                g.strokeColor = new Color(168, 224, 110, Math.floor(220 * fade));
                g.lineWidth = 2.5;
                g.arc(kx, ky, 16, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * Math.max(0, t.hp / t.maxHp), false); g.stroke();
                if (spawn > 0) {
                    // 召唤法阵：地面位置（非浮起位置）收缩法阵圈
                    const [gx, gy] = this._toLocal(t.x, t.y);
                    g.strokeColor = new Color(168, 224, 110, Math.floor(210 * (1 - rise)));
                    g.lineWidth = 2.5;
                    g.circle(gx, gy, 18 + rise * 10); g.stroke();
                }
                continue;
            }
            // 腐雾领域：五簇独立雾片错速绕流，替代整张铺地旋涡。
            // 漂移孢子与少量破碎边界提示有效范围，地面仍然清楚。
            if (t.kind === 'rotFog') {
                const [fx2, fy2] = this._toLocal(t.x, t.y);
                const fade = Math.max(0, Math.min(1, t._t / 1.2));
                g.fillColor = new Color(79, 129, 58, Math.floor(15 * fade));
                g.circle(fx2, fy2, t.r * 0.94); g.fill();
                for (let k = 0; k < 5; k++) {
                    const a = k * Math.PI * 2 / 5 + this._visualTime * (k % 2 ? -0.28 : 0.23);
                    const radius = t.r * (0.22 + (k % 2) * 0.17);
                    const wx = fx2 + Math.cos(a) * radius, wy = fy2 + Math.sin(a) * radius;
                    this._placeEnemyArt('fx_rot_fog', wx, wy, 235 + (k % 2) * 42,
                        155 + (k % 2) * 26, a * 180 / Math.PI + 75,
                        Math.floor((k % 2 ? 165 : 190) * fade), '#ffffff', this._groundArtPool);
                }
                for (let k = 0; k < 12; k++) {
                    const a = k * Math.PI / 6 - this._visualTime * (0.22 + k % 3 * 0.04);
                    const r = t.r * (0.26 + ((k * 7) % 11) / 15);
                    const px = fx2 + Math.cos(a) * r, py = fy2 + Math.sin(a) * r;
                    const pulse = 0.55 + 0.45 * Math.sin(this._visualTime * 3 + k * 1.7);
                    g.fillColor = new Color(169, 224, 109, Math.floor(65 * fade * pulse));
                    g.circle(px, py, 2.5 + (k % 3)); g.fill();
                }
                for (let k = 0; k < 9; k++) {
                    const a = k * Math.PI * 2 / 9 + Math.sin(this._visualTime * 0.8 + k) * 0.025;
                    drawEnergyArc(g, fx2, fy2, t.r * (0.96 + 0.025 * Math.sin(k * 2.3)),
                        1.1, a + 0.08, a + 0.25, this._visualTime, '#9cce73', 0.27 * fade);
                }
                continue;
            }
            // 掠夺领域：金色掠夺法阵（边缘刻度 + 呼吸内环）
            if (t.kind === 'plunderDomain') {
                const [px2, py2] = this._toLocal(t.x, t.y);
                const fade = Math.max(0, Math.min(1, t._t / 1.2));
                g.strokeColor = new Color(240, 192, 74, Math.floor(190 * fade));
                g.lineWidth = 3.5; g.circle(px2, py2, t._maxR); g.stroke();
                g.strokeColor = new Color(240, 192, 74, Math.floor(60 * fade));
                g.lineWidth = 1.5;
                g.circle(px2, py2, t._maxR * 0.7 + Math.sin(this._visualTime * 2.6) * 18); g.stroke();
                for (let k = 0; k < 12; k++) {
                    const a = k * Math.PI / 6 + this._visualTime * 0.35;
                    g.strokeColor = new Color(240, 192, 74, Math.floor(120 * fade));
                    g.moveTo(px2 + Math.cos(a) * (t._maxR - 14), py2 + Math.sin(a) * (t._maxR - 14));
                    g.lineTo(px2 + Math.cos(a) * t._maxR, py2 + Math.sin(a) * t._maxR); g.stroke();
                }
                continue;
            }
            // 收账冲击：金色扩散双环
            if (t.kind === 'debtWave') {
                const [dx2, dy2] = this._toLocal(t.x, t.y);
                const fade = Math.max(0, 1 - t.r / t._maxR);
                g.strokeColor = new Color(240, 192, 74, Math.floor(230 * fade));
                g.lineWidth = 6; g.circle(dx2, dy2, t.r); g.stroke();
                g.strokeColor = new Color(255, 226, 150, Math.floor(150 * fade));
                g.lineWidth = 2; g.circle(dx2, dy2, Math.max(4, t.r - 16)); g.stroke();
                continue;
            }
            // 格雷夫三技共用破裂的紫晶语言；它们是区域效果，不画炮台投影。
            if (t.kind === 'chaosGap' || t.kind === 'chaosBurst' || t.kind === 'chaosStunWave') {
                const [gx, gy] = this._toLocal(t.x, t.y);
                if (t.kind === 'chaosGap') {
                    const fade = Math.max(0, Math.min(1, t._t / 0.55));
                    const nx = t.dirX, ny = t.dirY;
                    const px = -ny, py = nx;
                    const corner = (along: number, side: number): [number, number] => {
                        const [cx, cy] = this._toLocal(t.x + nx * along + px * side, t.y + ny * along + py * side);
                        return [cx, cy];
                    };
                    // Q 保留漂亮的紫色刃片，去掉矩形黑底与整条白光柱。
                    // 三条错位裂纹加不断游走的刃片，让 3 秒伤害区仍可辨识。
                    for (let side = -1; side <= 1; side++) {
                        g.strokeColor = side === 0
                            ? new Color(231, 164, 255, Math.floor(155 * fade))
                            : new Color(165, 69, 222, Math.floor(100 * fade));
                        g.lineWidth = side === 0 ? 2.5 : 1.5;
                        for (let step = 0; step <= 6; step++) {
                            const along = t.len * step / 6;
                            const wav = Math.sin(step * 2.7 + this._visualTime * 4 + side) * (side === 0 ? 6 : 11);
                            const [cx, cy] = corner(along, side * 24 + wav);
                            if (step === 0) g.moveTo(cx, cy); else g.lineTo(cx, cy);
                        }
                        g.stroke();
                    }
                    for (let k = 0; k < 4; k++) {
                        const along = 28 + k * 50 + Math.sin(this._visualTime * 2.8 + k) * 6;
                        const [cx, cy] = corner(along, (k % 2 ? 1 : -1) * 13);
                        this._placeEnemyArt('fx_enemy_void_blade', cx, cy, 60, 54,
                            -Math.atan2(ny, nx) * 180 / Math.PI + (k % 2 ? 16 : -16), Math.floor(205 * fade));
                    }
                } else {
                    const stun = t.kind === 'chaosStunWave';
                    const fade = stun ? Math.sqrt(Math.max(0, t._t / 0.78))
                        : Math.sqrt(Math.max(0, 1 - t.r / t._maxR));
                    const count = stun ? 9 : 12;
                    if (stun) {
                        const coreFade = Math.min(1, Math.max(0, (t._t - 0.38) / 0.18));
                        for (let k = 0; k < 6; k++) {
                            const a = k * Math.PI / 3 - this._visualTime * 0.7;
                            const radius = 34 + (0.78 - t._t) * 58;
                            this._placeEnemyArt('fx_enemy_void_blade', gx + Math.cos(a) * radius,
                                gy + Math.sin(a) * radius, 58, 52, a * 180 / Math.PI + 70,
                                Math.floor(190 * coreFade));
                        }
                    }
                    for (let k = 0; k < count; k++) {
                        const a = k * Math.PI * 2 / count + this._visualTime * (stun ? 0.16 : -0.11);
                        // 分离的刃片是主体，短弧只负责带出运动尾迹，不拼成圆线。
                        drawEnergyArc(g, gx, gy, t.r - (k % 2) * 10, stun ? 2.4 : 3.2,
                            a + 0.1, a + (stun ? 0.24 : 0.27), this._visualTime + k,
                            k % 3 === 0 ? '#f6a3ff' : '#a64cda', (stun ? 0.25 : 0.3) * fade);
                        const cr = t.r - (k % 2) * (stun ? 17 : 25);
                        this._placeEnemyArt('fx_enemy_void_blade', gx + Math.cos(a) * cr,
                            gy + Math.sin(a) * cr, stun ? 72 : 102, stun ? 64 : 88,
                            a * 180 / Math.PI + 90, Math.floor((stun ? 215 : 235) * fade));
                        if (!stun && k % 2 === 0) {
                            const inner = t.r * 0.73;
                            this._placeEnemyArt('fx_enemy_void_blade', gx + Math.cos(a + 0.25) * inner,
                                gy + Math.sin(a + 0.25) * inner, 60, 50,
                                a * 180 / Math.PI - 40, Math.floor(140 * fade));
                        }
                    }
                }
                continue;
            }
            const [tx, ty] = this._toLocal(t.x, t.y);
            const r = t.r ?? 10;
            g.fillColor = new Color(0, 0, 0, 100);
            g.ellipse(tx, ty - r * 0.72, r * 1.15, r * 0.34); g.fill();

            if (t.kind === 'blackhole') {
                // 黑洞引擎：紫黑吸积盘 + 呼吸外环 + 三段旋转碎屑弧
                const spin = this._visualTime * 1.8;
                g.fillColor = new Color(26, 4, 44, 120);
                g.circle(tx, ty, r * 2.1); g.fill();
                g.fillColor = new Color(10, 2, 20, 235);
                g.circle(tx, ty, r); g.fill();
                g.strokeColor = new Color(190, 70, 255, 225);
                g.lineWidth = 3;
                g.circle(tx, ty, r + 10 + Math.sin(this._visualTime * 5) * 4); g.stroke();
                g.strokeColor = new Color(150, 60, 230, 150);
                g.lineWidth = 2;
                for (let k = 0; k < 3; k++) {
                    const a = spin + k * (Math.PI * 2 / 3);
                    g.arc(tx, ty, r * 2.1, a, a + 0.7, false); g.stroke();
                }
                continue;
            }

            // 水分身的冲锋也只标记侧界，不保留指向英雄的中心细线。
            if (t.kind === 'waterClone' && t._phase === 'windup') {
                drawChargeLane(g, tx, ty, -(t._aim ?? 0), 100, r, 0.7);
            }

            if (t._actorAnimation?.clip && t._actorAnimation.currentFrame) {
                const summon = this._summonArtPool.acquire();
                if (!summon) continue;
                summon.getComponent(UITransform)!.setContentSize(t._actorDisplaySize, t._actorDisplaySize);
                const sprite = summon.getComponent(Sprite)!;
                sprite.sizeMode = Sprite.SizeMode.CUSTOM;
                sprite.trim = false;
                applyAnimationFrame(sprite, t._actorAnimation.clip, t._actorAnimation.currentFrame);
                const tint = Color.fromHEX(new Color(), t._actorTint ?? '#ffffff');
                tint.a = t._actorAlpha ?? 255;
                sprite.color = tint;
                summon.setPosition(Math.round(tx), Math.round(ty), 0);
                const facing = t._actorFacingPose;
                const scale = t._actorAnimation.clip.displayScale ?? 1;
                summon.setScale(new Vec3(
                    (facing?.mirror ?? 1) * (facing?.turnScaleX ?? 1) * scale,
                    scale,
                    1,
                ));
                summon.setRotationFromEuler(0, 0, facing?.turnLeanDeg ?? 0);
                continue;
            }

            if (t.kind === 'timeOrb') {
                // 有独立能量核和绕行碎片的奇点；蓄力在头顶，飞行时随真实球心移动。
                this._placeEnemyArt('fx_enemy_water_bomb', tx, ty, r * 2, r * 2, this._visualTime * 35, 225);
                for (let k = 0; k < 3; k++) {
                    const a = this._visualTime * 2.5 + k * Math.PI * 2 / 3;
                    this._placeEnemyArt('fx_enemy_frost', tx + Math.cos(a) * (r + 5),
                        ty + Math.sin(a) * (r + 5), 16, 16, a * 180 / Math.PI + 90, 190);
                }
                continue;
            }

            // 掉落诱饵使用假人本体，避免与哨戒炮及英雄飞炮混淆。
            if (t.dropArtId) {
                const art = dropVisual(t.dropArtId);
                if (art) this._placeEnemyArt(art.artKey, tx, ty, 64, 64, 0, 255, '#ffffff', this._summonArtPool);
                continue;
            }

            // 炮台按“固定俯视底座 + 独立旋转炮筒”拆层。底座不旋转、不漂浮，
            // 只有炮筒跟随瞄准角，避免3/4视角整座玩具在地面打转的违和感。
            const base = this._turretBasePool.acquire();
            const barrel = this._turretBarrelPool.acquire();
            if (!base || !barrel) {
                if (base) this._turretBasePool.release(base);
                if (barrel) this._turretBarrelPool.release(barrel);
                continue;
            }
            const tint = t.kind === 'orbitTurret'
                ? new Color(195, 245, 255, 255)
                : new Color(255, 255, 255, 255);
            const baseSize = t.kind === 'orbitTurret' ? 34 : 52;
            const barrelW = t.kind === 'orbitTurret' ? 48 : 72;
            const barrelH = t.kind === 'orbitTurret' ? 32 : 48;

            const baseSp = base.getComponent(Sprite)!;
            baseSp.sizeMode = Sprite.SizeMode.CUSTOM;
            baseSp.trim = false;
            baseSp.color = tint;
            applyArtSprite(baseSp, 'turret_base_vivian');
            base.getComponent(UITransform)!.setContentSize(baseSize, baseSize);
            base.setPosition(Math.round(tx), Math.round(ty), 0);

            const barrelSp = barrel.getComponent(Sprite)!;
            barrelSp.sizeMode = Sprite.SizeMode.CUSTOM;
            barrelSp.trim = false;
            barrelSp.color = tint;
            const turretClip = EFFECT_ANIMATIONS.fx_turret_barrel_fire;
            const fireElapsed = Math.max(0, 0.18 - (t._fireAnimT ?? 0));
            const fireIndex = t._fireAnimT > 0 ? Math.min(3, 1 + Math.floor(fireElapsed / 0.06)) : 0;
            applyAnimationFrame(barrelSp, turretClip, turretClip.frames[fireIndex]);
            const barrelTransform = barrel.getComponent(UITransform)!;
            barrelTransform.setContentSize(barrelW, barrelH);
            // 生成图的机械枢轴位于原画宽度约36%，把锚点放到枢轴后旋转时
            // 炮管围绕底座中心转动，而不是围绕图片几何中心公转。
            barrelTransform.setAnchorPoint(0.36, 0.5);
            barrel.setPosition(Math.round(tx), Math.round(ty), 0);
            barrel.setRotationFromEuler(0, 0, -(t._aim ?? 0) * 180 / Math.PI);
        }

        // 尸体不参与下方活体条/攻击预警绘制，也不会再执行AI。
        for (const entry of this._corpses.entries) {
            const e = entry.actor, clip = e.actorAnimation.clip, frame = e.actorAnimation.currentFrame;
            if (!e.node || !e.sprite || !clip || !frame) continue;
            applyAnimationFrame(e.sprite, clip, frame);
            const [x, y] = this._toLocal(e.x, e.y);
            e.node.setPosition(x, y, 0);
            const scale = clip.displayScale ?? 1;
            e.node.setScale(new Vec3(e.animationMirror * scale, scale, 1));
            e.node.setRotationFromEuler(0, 0, 0);
            e.sprite.color = new Color(255, 255, 255, Math.round(entry.alpha * 255));
        }

        // Enemies — Sprite node carries the visual, Graphics only draws the HP bar
        // and the hit-flash overlay (flashTimer, previously a dead field, now used here).
        for (const e of this._enemies) {
            if (e.dead) continue;
            const r = e.radius ?? 18;
            const visualR = r * (e.visualScale ?? 1);
            // 贴图、阴影与碰撞共用同一逻辑根。场外出生必须保留真实位置。
            const [ex, ey] = this._toLocal(e.x, e.y);
            const showGuides = this.state === 'testRoom' && this._testVisualGuides;
            if (showGuides) {
                g.strokeColor = new Color(65, 245, 232, 210);
                g.lineWidth = 1;
                g.circle(ex, ey, r); g.stroke();
                g.moveTo(ex - 7, ey); g.lineTo(ex + 7, ey);
                g.moveTo(ex, ey - 7); g.lineTo(ex, ey + 7); g.stroke();
            }
            // 方向动作帧：距离驱动步态 + 脸始终朝向玩家（远程怪后撤/Boss横移不背对）
            const walkPose = advanceLocomotion(
                e.locomotion, e.x, e.y, this._visualDt, visualR * 2, e.locomotionKind,
            );
            const [faceDx, faceDy] = e.getVisualFacing(
                this._player, walkPose.directionX, walkPose.directionY,
            );
            const facingPose = updateDirectionalFacing(
                e.directionalFacing, faceDx, faceDy, this._visualDt,
            );

            // 隐身（毒刺鬼水母）/机械高达飞空：贴图淡出时阴影与血条一并隐藏，
            // 否则地上仍留实影、头顶仍飘血条，看起来"实体还在"
            const hidden = e.invisible || (e instanceof BossController && e.mechSkyT > 0);
            // 常驻圆形底盘/描边会让所有单位像棋子。改为低矮接触阴影，只负责
            // 把脚底从背景纹理中分离；危险圆环仅在攻击前摇期间出现。
            if (!hidden) {
                g.fillColor = new Color(0, 0, 0, e.isBoss ? 125 : 88);
                g.ellipse(
                    ex, ey - visualR * 0.72,
                    visualR * (e.isBoss ? 0.72 : 0.62) * walkPose.shadowScale,
                    visualR * 0.18 * walkPose.shadowScale,
                ); g.fill();
            }
            this._syncDirectionalFrame(e, walkPose, facingPose);

            let bodyX = ex, bodyY = ey;
            if (e.node && e.actorAnimation.clip) {
                e.node.setPosition(ex, ey, 0);
                const scale = e.actorAnimation.clip.displayScale ?? 1;
                e.node.setScale(new Vec3(e.animationMirror * scale, scale, 1));
                e.node.setRotationFromEuler(0, 0, 0);
            } else if (e.node) {
                const singleSpriteSway = e.directionalFrames ? 0 : walkPose.footSwing * visualR * 0.045;
                const recoil = Math.sin(Math.min(1, e.actionRecoil / 0.24) * Math.PI) * visualR * 0.10;
                const windupProgress = e.attackWindup > 0 && e.attackWindupMax > 0
                    ? 1 - e.attackWindup / e.attackWindupMax : 0;
                const windupPull = Math.sin(windupProgress * Math.PI * 0.5) * visualR * 0.07;
                const pose = entityVisualPose(e.x, e.y, faceDx, faceDy,
                    walkPose.bodyLift, recoil + windupPull, singleSpriteSway);
                bodyX = Math.round(pose.x); bodyY = Math.round(pose.y);
                e.node.setPosition(bodyX, bodyY, 0);
                const facing = facingPose.mirror;
                e.node.setScale(new Vec3(
                    facing * facingPose.turnScaleX * walkPose.bodyScaleX * (1 - windupProgress * 0.035),
                    walkPose.bodyScaleY * (1 + windupProgress * 0.055),
                    1,
                ));
                e.node.setRotationFromEuler(
                    0, 0, walkPose.bodyRollDeg * facing + facingPose.turnLeanDeg +
                        (e.directionalFrames ? 0 : walkPose.footSwing * 1.25) - faceDx * recoil * 0.12,
                );
            }

            // 持续护盾不是第二条血条：用低透明能量壳让玩家在未攻击前就能
            // 识别护盾兵，同时以断续旋转弧避免重新套回“棋子圆底盘”的廉价感。
            if (e.shieldActive && e.shieldHp > 0 && e.maxShieldHp > 0) {
                const shieldRatio = Math.max(0, Math.min(1, e.shieldHp / e.maxShieldHp));
                const shieldR = visualR + 8;
                const pulse = 0.5 + 0.5 * Math.sin(this._visualTime * 4.2 + e.x * 0.01);
                g.fillColor = new Color(60, 145, 255, 12 + Math.floor(12 * shieldRatio));
                g.circle(ex, ey, shieldR); g.fill();
                g.strokeColor = new Color(105, 190, 255, 105 + Math.floor(70 * pulse));
                g.lineWidth = 1.5 + shieldRatio;
                g.circle(ex, ey, shieldR); g.stroke();
                const spin = this._visualTime * 0.7;
                g.strokeColor = new Color(205, 238, 255, 165 + Math.floor(55 * pulse));
                g.lineWidth = 2.4;
                for (let seg = 0; seg < 3; seg++) {
                    const start = spin + seg * Math.PI * 2 / 3;
                    g.arc(ex, ey, shieldR + 2, start, start + 0.52, false); g.stroke();
                }
            }

            // 接触攻击为径向判定；只有剑虾横扫使用方向扇面，避免假安全区。
            if (e.attackWindup > 0 && e.attackWindupMax > 0) {
                const progress = 1 - e.attackWindup / e.attackWindupMax;
                const [tx, ty] = this._toLocal(e.attackTargetX, e.attackTargetY);
                const aim = Math.atan2(ty - ey, tx - ex);
                if (e.type === 'exploder') {
                    drawAttackSector(g, ex, ey, 0, 100, Math.PI, progress, '#ffad56');
                } else if (e.type === 'rivet_beast' || (e.type === 'chain_hound' && e.miniSkillState === 'chain_charge')) {
                    drawChargeLane(g, ex, ey, aim, e.type === 'chain_hound' ? 390 : 132, r, progress);
                } else if (e.type === 'shrimp') {
                    drawAttackSector(g, ex, ey, aim, r + e.meleeRange + 30, 1, progress);
                } else if (e.type === 'rust_biter') {
                    drawChargeLane(g, ex, ey, aim, 38 + r, r, progress);
                }
                const chargeSize = 12 + progress * 15;
                this._placeEnemyArt(UNIT_ATTACK_ART[e.hitSource] ?? 'fx_enemy_claw_slash', ex + Math.cos(aim) * visualR * 0.62,
                    ey + Math.sin(aim) * visualR * 0.62, chargeSize, chargeSize, aim * 180 / Math.PI,
                    90 + progress * 140);
            }

            if (e.type === 'prism_snail' && (e.miniSkillState === 'prism_windup' || e.miniSkillState === 'prism_sweep')) {
                const sweeping = e.miniSkillState === 'prism_sweep';
                const progress = sweeping ? 1 - e.miniSkillTimer / Math.max(0.01, e.miniSkillMax) : 0;
                const worldAngle = e.miniSkillAngle + (-75 + 150 * progress) * Math.PI / 180;
                const [beamX, beamY] = this._toLocal(e.x + Math.cos(worldAngle) * 900, e.y + Math.sin(worldAngle) * 900);
                const aim = Math.atan2(beamY - ey, beamX - ex);
                const ux = Math.cos(aim), uy = Math.sin(aim), px = -uy, py = ux;
                if (sweeping) {
                    drawEnergyBeam(g, ex, ey, beamX, beamY, 14, this._visualTime);
                    this._placeEnemyArt('fx_enemy_arc', ex, ey, 58, 58, this._visualTime * 90);
                } else {
                    drawChargeLane(g, ex, ey, aim, 900, 14, 1 - e.miniSkillTimer / Math.max(0.01, e.miniSkillMax));
                    this._placeEnemyArt('fx_enemy_frost', ex, ey, 38, 38, this._visualTime * 45);
                }
            }
            if (e.type === 'prism_snail' && e.miniSkillState === 'prism_shell') {
                const pulse = 0.5 + 0.5 * Math.sin(this._visualTime * 8);
                g.strokeColor = new Color(255, 244, 202, 175 + Math.floor(pulse * 75));
                g.lineWidth = 4;
                const shellR = visualR + 11;
                for (let side = 0; side < 6; side++) {
                    const a0 = side / 6 * Math.PI * 2 + Math.PI / 6;
                    const a1 = (side + 1) / 6 * Math.PI * 2 + Math.PI / 6;
                    g.moveTo(ex + Math.cos(a0) * shellR, ey + Math.sin(a0) * shellR);
                    g.lineTo(ex + Math.cos(a1) * shellR, ey + Math.sin(a1) * shellR); g.stroke();
                }
            }

            if (e.type === 'triune_priest' && e.miniSkillState !== '') {
                const phase = e.miniSkillPhase ?? 0;
                const col = phase === 0 ? new Color(255, 139, 55, 245)
                    : phase === 1 ? new Color(142, 234, 255, 245) : new Color(216, 247, 255, 245);
                const pulse = 0.5 + 0.5 * Math.sin(this._visualTime * 10);
                const coreY = ey + (phase - 1) * visualR * 0.44;
                g.fillColor = new Color(col.r, col.g, col.b, 30 + Math.floor(pulse * 35));
                g.circle(ex, coreY, 11 + pulse * 5); g.fill();
                g.strokeColor = col; g.lineWidth = 2.5 + pulse * 1.5;
                g.circle(ex, coreY, 10 + pulse * 3); g.stroke();
            }

            if (e.type === 'rail_butcher' && e.miniSkillState === 'rail_windup') {
                const [endX, endY] = this._toLocal(e.x + Math.cos(e.miniSkillAngle) * 1400, e.y + Math.sin(e.miniSkillAngle) * 1400);
                const aim = Math.atan2(endY - ey, endX - ex), ux = Math.cos(aim), uy = Math.sin(aim);
                const px = -uy, py = ux, halfW = 27;
                const progress = 1 - e.miniSkillTimer / Math.max(0.01, e.miniSkillMax);
                drawChargeLane(g, ex, ey, aim, 1400, halfW, progress);
                this._placeEnemyArt('fx_enemy_rail', ex, ey, 28 + progress * 35, 24, aim * 180 / Math.PI);
            } else if (e.type === 'rail_butcher' && e.miniSkillState === 'rail_drag') {
                const [px, py] = this._toLocal(this._player.x, this._player.y);
                const a = Math.atan2(ey - py, ex - px), ux = Math.cos(a), uy = Math.sin(a);
                const warned = e.miniSkillTimer > 1.8;
                const length = Math.hypot(ex - px, ey - py);
                if (warned) {
                    // 磁场蓄能聚在两端，不以瞄准细线穿过英雄。
                    this._placeEnemyArt('fx_enemy_arc', ex, ey, 34, 34, this._visualTime * 70);
                    drawEnergyArc(g, px, py, 29, 3, 0, Math.PI * 1.5, this._visualTime, '#83c9ff', 0.55);
                } else {
                    drawEnergyBeam(g, px, py, ex, ey, 7, this._visualTime, '#83c9ff', 0.7);
                    for (let fragment = 0; fragment < 3; fragment++) {
                        const d = ((this._visualTime * 190 + fragment * length / 3) % Math.max(1, length));
                        this._placeEnemyArt('fx_enemy_rail', px + ux * d, py + uy * d, 28, 16, a * 180 / Math.PI);
                    }
                }
            }

            if (e.type === 'bell_devourer' && e.miniSkillState === 'bell_rings') {
                const elapsed = e.miniSkillMax - Math.max(0, e.miniSkillTimer);
                const phase = Math.min(5, Math.floor(elapsed / 0.32));
                const ringR = (elapsed - phase * 0.32) * 360;
                const gap = (phase % 2) * Math.PI / 3 + phase * Math.PI / 3;
                const halfGap = 0.34;
                drawEnergyArc(g, ex, ey, Math.max(2, ringR), 14,
                    -gap + halfGap, -gap + Math.PI * 2 - halfGap, this._visualTime, '#edbd69');
            }
            if (e.type === 'bell_devourer' && (e.miniSkillState === 'bell_echo_warn' || e.miniSkillState === 'bell_echo_play')) {
                const points = e.miniPoints ?? [];
                g.strokeColor = new Color(189, 115, 255, e.miniSkillState === 'bell_echo_warn' ? 190 : 245);
                g.lineWidth = e.miniSkillState === 'bell_echo_warn' ? 3 : 7;
                for (let i = 1; i < points.length; i++) {
                    const [x0, y0] = this._toLocal(points[i - 1].x, points[i - 1].y);
                    const [x1, y1] = this._toLocal(points[i].x, points[i].y);
                    drawEnergyBeam(g, x0, y0, x1, y1, 2, this._visualTime, '#bd73ff', 0.25);
                }
                // 真正伤害沿旧轨迹反向移动；释放主体跟随当前碰撞采样点。
                if (e.miniSkillState === 'bell_echo_play' && points.length) {
                    const progress = 1 - Math.max(0, e.miniSkillTimer) / 1.2;
                    const index = Math.max(0, Math.min(points.length - 1, Math.floor((1 - progress) * points.length)));
                    const [x, y] = this._toLocal(points[index].x, points[index].y);
                    this._placeEnemyArt('fx_enemy_bell_wave', x, y, 70, 70, this._visualTime * 90);
                }
            }
            if (e.type === 'bell_devourer' && e.miniSkillState === 'bell_silence') {
                const pulse = 0.5 + 0.5 * Math.sin(this._visualTime * 4);
                g.strokeColor = new Color(255, 240, 166, 175 + Math.floor(pulse * 70)); g.lineWidth = 3.5;
                for (let side = 0; side < 6; side++) {
                    const a0 = side / 6 * Math.PI * 2 + Math.PI / 6;
                    const a1 = (side + 1) / 6 * Math.PI * 2 + Math.PI / 6;
                    g.moveTo(ex + Math.cos(a0) * 165, ey + Math.sin(a0) * 165);
                    g.lineTo(ex + Math.cos(a1) * 165, ey + Math.sin(a1) * 165); g.stroke();
                }
            }
            if (e.type === 'bell_devourer' && e.miniSkillState === 'bell_counter') {
                const ratio = Math.max(0, e.bellAbsorbHp / 300);
                const pulse = 0.5 + 0.5 * Math.sin(this._visualTime * 9);
                const size = visualR * (2.35 + pulse * 0.16);
                this._placeEnemyArt('fx_enemy_bell_wave', ex, ey, size, size,
                    this._visualTime * 18, 145 + pulse * 70);
                g.strokeColor = new Color(255, 240, 166, 185 + Math.floor(pulse * 60));
                g.lineWidth = 3.5;
                g.arc(ex, ey, visualR + 9, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * ratio, false); g.stroke();
            }
            if (e.type === 'bell_devourer' && e.miniSkillState === 'bell_counter_release') {
                const elapsed = e.miniSkillMax - Math.max(0, e.miniSkillTimer);
                const phase = Math.floor(elapsed / 0.34);
                if (phase >= 0 && phase < e.bellCounterWaves) {
                    const ringR = (elapsed - phase * 0.34) * 390;
                    this._placeEnemyArt('fx_enemy_bell_wave', ex, ey, Math.max(30, ringR * 2.1), Math.max(30, ringR * 2.1),
                        phase * 37, 205);
                    g.strokeColor = new Color(255, 240, 166, 215); g.lineWidth = 4;
                    g.circle(ex, ey, Math.max(2, ringR)); g.stroke();
                }
            }

            if (e.type === 'rivet_beast') {
                // 正面120°装甲扇面：蓝白=减伤有效，碎裂灰=撞墙后的侧后方输出窗口。
                const aim = Math.atan2(e.combatFacingY, e.combatFacingX);
                const active = e.frontGuardBroken <= 0;
                g.strokeColor = active ? new Color(175, 230, 255, 205) : new Color(125, 132, 140, 120);
                g.lineWidth = active ? 3.2 : 1.5;
                g.arc(ex, ey, visualR + 7, aim - Math.PI / 3, aim + Math.PI / 3, false); g.stroke();
            } else if (e.type === 'gold_scavenger') {
                // 极短金色足迹仅用于传达逃跑速度；能量色不覆盖暗铜主体。
                const pulse = 0.5 + 0.5 * Math.sin(this._visualTime * 15 + e.x * 0.02);
                g.strokeColor = new Color(255, 205, 70, 80 + Math.floor(pulse * 90));
                g.lineWidth = 2;
                const bx = ex - e.combatFacingX * (visualR + 5);
                const by = ey - e.combatFacingY * (visualR + 5);
                g.moveTo(bx, by); g.lineTo(bx - e.combatFacingX * 13, by - e.combatFacingY * 13); g.stroke();
            } else if (e.type === 'arc_leech') {
                for (const linked of e.arcLinks || []) {
                    if (!linked.alive) continue;
                    const [lx, ly] = this._toLocal(linked.x, linked.y);
                    const pulse = 0.5 + 0.5 * Math.sin(this._visualTime * 13 + linked.x * 0.03);
                    g.strokeColor = new Color(90, 235, 255, 105 + Math.floor(pulse * 105));
                    g.lineWidth = 2.2;
                    drawEnergyBeam(g, ex, ey, lx, ly, 3, this._visualTime, '#85eaff', 0.6 + pulse * 0.3);
                }
            } else if (e.blastCountdown > 0) {
                // 自爆引信（熔爆蜱 / 被尸潮共振点燃的腐肉）：倒计时进度填满爆心圈，范围与结算同为 92。
                const progress = 1 - e.blastCountdown / Math.max(0.01, e.blastCountdownMax);
                const pulse = 0.5 + 0.5 * Math.sin(this._visualTime * (10 + progress * 18));
                drawAttackSector(g, ex, ey, 0, 92, Math.PI, progress, '#ffad56');
                this._placeEnemyArt('fx_enemy_ember_brand', ex, ey, 24 + progress * 16, 24 + progress * 16, 0, 180);
            }

            if (e.rangedAimWindup > 0 && e.rangedAimWindupMax > 0) {
                const progress = 1 - e.rangedAimWindup / e.rangedAimWindupMax;
                const [tx, ty] = this._toLocal(e.rangedAimTargetX, e.rangedAimTargetY);
                const aim = Math.atan2(ty - ey, tx - ex);
                const frost = e.type === 'frost_acolyte';
                const size = 14 + progress * 20;
                // 枪口聚能提示发射时机，不用贯穿战场的细线锁住玩家。
                this._placeEnemyArt(frost ? 'fx_enemy_frost' : 'fx_enemy_needle',
                    ex + Math.cos(aim) * visualR * 0.75, ey + Math.sin(aim) * visualR * 0.75,
                    size, size, aim * 180 / Math.PI, 80 + progress * 170);
            }

            if (e instanceof BossController) {
                // 弹幕技能蓄力：大范围脉冲环提示“即将发射”。
                if (e.skillWindup > 0 && e.skillWindupMax > 0) {
                    const progress = 1 - e.skillWindup / e.skillWindupMax;
                    const art = UNIT_ATTACK_ART[e.hitSource] ?? 'fx_enemy_ember_brand';
                    const size = 26 + progress * 22;
                    // 蓄力收束到武器/身体，不能伪装成一片范围伤害圆盘。
                    this._placeEnemyArt(art, ex, ey + r * 0.45, size, size, 0, 100 + progress * 140);
                }
                // 冲锋前摇只标出通道两侧，冲锋由实体位移和释放动作承担。
                if (e.chargeWindup > 0 && e.chargeWindupMax > 0) {
                    const progress = 1 - e.chargeWindup / e.chargeWindupMax;
                    const [tx, ty] = this._toLocal(e.chargeTargetX, e.chargeTargetY);
                    drawChargeLane(g, ex, ey, Math.atan2(ty - ey, tx - ex),
                        Math.hypot(tx - ex, ty - ey), r, progress);
                }
                // 机械高达·横劈蓄力：主角方向高亮大扇形。
                // 用采样描点画扇面（不依赖 Graphics.arc 的角度方向语义），
                // 角度范围/半径与 BossController 的横劈伤害判定严格一致。
                if (e.mechSlashT > 0) {
                    const prog = 1 - e.mechSlashT / 2;
                    const pulse = 0.55 + 0.45 * Math.sin(this._visualTime * 14);
                    const reach = 280;
                    const half = 1.05; // 与 BossController 横劈判定角度一致
                    const a = -e.mechSlashAngle; // 画布角 → 本地角（y 翻转）
                    drawAttackSector(g, ex, ey, a, reach, half, prog, '#eeb47c');
                }
                // 机械高达·天空坠击：锁定目标圈（飞空期间 Boss 贴图淡出）
                if (e.mechSkyT > 0) {
                    const [sx, sy] = this._toLocal(e.mechSkyTargetX, e.mechSkyTargetY);
                    const pulse = 0.5 + 0.5 * Math.sin(this._visualTime * 9);
                    drawAttackSector(g, sx, sy, 0, 170, Math.PI, pulse, '#ee9672');
                    this._placeEnemyArt('fx_ground_dust', sx, sy, 72, 72, 0, 110);
                }
            }

            // Hit-flash: brief white ring pulse on the sprite's own tint instead of a
            // Graphics circle, so the underlying art stays visible under the flash.
            if (e.sprite && e.flashTimer > 0) {
                const baseTint = Color.fromHEX(new Color(), e.tintColor ?? '#ffffff');
                const t = e.flashTimer / 0.22;
                e.sprite.color = new Color(
                    Math.min(255, baseTint.r + (255 - baseTint.r) * t),
                    Math.min(255, baseTint.g + (255 - baseTint.g) * t),
                    Math.min(255, baseTint.b + (255 - baseTint.b) * t),
                    255);
            } else if (e.sprite) {
                const baseTint = Color.fromHEX(new Color(), e.tintColor ?? '#ffffff');
                // 隐身（毒刺鬼水母）降透明度；机械高达飞空期间完全消失（只留锁定圈）
                const faded = e.invisible || (e instanceof BossController && e.mechSkyT > 0);
                e.sprite.color = faded
                    ? new Color(baseTint.r, baseTint.g, baseTint.b, e.invisible ? 60 : 0)
                    : baseTint;
            }

            // A 图小红槽常驻普通/精英头顶；隐身/飞空隐藏，首领由顶部大槽承托。
            if ((!e.isBoss || showGuides) && !hidden) {
                const clip = e.actorAnimation.clip;
                const frame = e.actorAnimation.currentFrame;
                const actorScale = clip?.displayScale ?? 1;
                const displayedVisualR = visualR * actorScale;
                const topOffset = frame
                    ? animationFrameTopOffset(
                        visualR * 2, frame.pivot[1], actorScale,
                        animationAlphaTop(clip.sheet, frame.index),
                    )
                    : displayedVisualR;
                const bar = entityHealthBar(bodyX, bodyY, r, displayedVisualR, topOffset);
                const { x: rx, y: ry, width: rw, height: rh } = bar;
                drawCombatEnemyBar(g, rx, ry, rw, rh, e.hp / e.maxHp, e.isElite || e.isMiniBoss,
                    e.shieldActive && e.maxShieldHp > 0 ? e.shieldHp / e.maxShieldHp : 0);
            }
        }

        // 灭世机神·天罚网格激光：3×3 战场网格的危险带覆盖在所有实体之上。
        // warn：红橙闪烁随倒计时增强（给足 2 秒走位读秒）；fire：橙色辉光 + 白热核心。
        // 判定在画布空间（网格均分），渲染经 _toLocalRect 转本地坐标，两者严格同源。
        const grid = this._invGrid;
        if (grid) {
            const colW = CANVAS_W / 3, rowH = PLAYFIELD_BOTTOM / 3;
            const isWarn = grid.phase === 'warn';
            const urgency = isWarn ? 1 - grid.timer / 2 : 1;   // 预警越临近发射越亮
            const pulse = 0.5 + 0.5 * Math.sin(this._visualTime * (isWarn ? 13 : 26));
            for (let i = 0; i < 3; i++) {
                const bands: [number, number, number, number][] = [];
                if (grid.cols[i]) bands.push([i * colW, 0, colW, PLAYFIELD_BOTTOM]);
                if (grid.rows[i]) bands.push([0, i * rowH, CANVAS_W, rowH]);
                for (const [bx, by, bw, bh] of bands) {
                    const [lx, ly, lw, lh] = this._toLocalRect(bx, by, bw, bh);
                    if (isWarn) {
                        g.fillColor = new Color(255, 70, 40, Math.floor((26 + 64 * urgency) * (0.45 + 0.55 * pulse)));
                        g.fillRect(lx, ly, lw, lh);
                        g.strokeColor = new Color(255, 130, 70, Math.floor(90 + 130 * urgency * pulse));
                        g.lineWidth = 2;
                        g.rect(lx, ly, lw, lh); g.stroke();
                    } else {
                        g.fillColor = new Color(255, 110, 35, 35);
                        g.fillRect(lx, ly, lw, lh);
                        const vertical = bh > bw;
                        const count = vertical ? 4 : 3;
                        for (let beam = 0; beam < count; beam++) {
                            const t = (beam + 0.5) / count;
                            const ax = vertical ? lx + lw * t : lx;
                            const ay = vertical ? ly : ly + lh * t;
                            const ex = vertical ? ax : lx + lw;
                            const ey = vertical ? ly + lh : ay;
                            drawEnergyBeam(g, ax, ay, ex, ey, (vertical ? lw : lh) / count * 0.36,
                                this._visualTime + beam * 0.17, '#ffae51');
                            const len = Math.hypot(ex - ax, ey - ay);
                            for (let d = 55; d < len; d += 145) this._placeEnemyArt('fx_enemy_ember_brand',
                                ax + (ex - ax) * d / len, ay + (ey - ay) * d / len,
                                64, 64, this._visualTime * 80 + d, 180);
                        }
                    }
                }
            }
        }

        // 弹体均持有独立 Sprite；旋转与真实速度方向一致。
        for (const b of this._bullets.active) {
            const [bx, by] = this._toLocal(b.x, b.y);
            if (b.node && b.node.active) {
                const projectileArt = enemyProjectileArt(b.enemyFx, b.hitSource);
                const clip = projectileArt && EFFECT_ANIMATIONS[projectileArt.key];
                if (clip && b.sprite) applyAnimationFrame(b.sprite, clip, clip.frames[Math.floor(b.life * 16) % clip.frames.length]);
                b.node.setPosition(Math.round(bx), Math.round(by), 0);
                const art = (b.isEnemyBullet || b.owner === 'enemy') ? enemyProjectileArt(b.enemyFx, b.hitSource) : undefined;
                b.node.setRotationFromEuler(0, 0, art?.spin !== undefined
                    ? b.life * art.spin : -Math.atan2(b.vy, b.vx) * 180 / Math.PI);
                continue;
            }
            const radius = b.radius ?? 5;
            const art = enemyProjectileArt(b.enemyFx, b.hitSource);
            const width = enemyProjectileSize(radius, art);
            const angle = art.spin !== undefined ? this._visualTime * art.spin
                : -Math.atan2(b.vy, b.vx) * 180 / Math.PI;
            this._placeEnemyArt(art.key, bx, by, width, width * art.aspect, angle, 255);        }

        // Player — Sprite node (char_<id> battle token, set up in PlayerController.init)
        // carries the visual; Graphics only draws the shield ring overlay.
        if (this._player && (!this._player.dead || this._player.actorAnimation.action === 'defeated')) {
            const p = this._player;
            const [px, py] = this._toLocal(p.x, p.y);
            const walkPose = advanceLocomotion(
                p.locomotion, p.x, p.y, this._visualDt, 82, p.locomotionKind,
            );
            const facingPose = updateDirectionalFacing(
                p.directionalFacing,
                p.facingX,
                p.facingY,
                this._visualDt,
            );
            // 实习刺客隐身：贴图与脚下阴影同步降为残影级透明（玩家仍能看清自己位置）
            const stealthed = !!(p as any).untargetable;
            g.fillColor = new Color(0, 0, 0, stealthed ? 45 : 125);
            g.ellipse(px, py - 25, 21 * walkPose.shadowScale, 6.5 * walkPose.shadowScale); g.fill();
            if (p.sprite) {
                const alpha = stealthed ? 85 : 255;
                const cur = p.sprite.color;
                if (cur.a !== alpha) p.sprite.color = new Color(cur.r, cur.g, cur.b, alpha);
            }
            this._syncDirectionalFrame(p, walkPose, facingPose);
            if (p.actorAnimation.clip) {
                p.node.setPosition(px, py, 0);
                const scale = p.actorAnimation.clip.displayScale ?? 1;
                p.node.setScale(new Vec3(p.animationMirror * scale, scale, 1));
                p.node.setRotationFromEuler(0, 0, 0);
                return;
            }
            p.node.setPosition(Math.round(px), Math.round(py + walkPose.bodyLift), 0);
            // 移动时由完整动作帧和轻微重心倾斜表达步态；静止保留极轻呼吸。
            // 呼吸只允许等比缩放。旧版横向放大时纵向同时缩小，角色会周期性
            // 变胖/变瘦，看起来像素材被拉伸；移动时仍完全关闭呼吸缩放。
            const breathe = walkPose.moving ? 0 : Math.sin(this._visualTime * 3.2) * 0.006;
            const facing = facingPose.mirror;
            const uniformScale = 1 + breathe;
            p.node.setScale(new Vec3(
                facing * facingPose.turnScaleX * uniformScale * walkPose.bodyScaleX,
                uniformScale * walkPose.bodyScaleY,
                1,
            ));
            p.node.setRotationFromEuler(
                0, 0, walkPose.bodyRollDeg * facing + facingPose.turnLeanDeg,
            );
        }
    }

    private _drawParticles() {
        const g = this._particleGfx;
        g.clear();
        if (!this._inCombat()) return;

        for (const p of this._particles.particles) {
            if (p.life <= 0) continue;
            const alpha = Math.floor(p.alpha * 255);
            const c = Color.fromHEX(new Color(), p.color);
            const [px, py] = this._toLocal(p.x, p.y);

            if (p.type === 'dot') {
                // glow 粒子：先叠两层放大+低透明度的光晕，再画高亮实心核心，
                // 撑出"发光"的体积感——此前 glow 字段完全没被渲染消费，
                // 所有粒子（包括爆炸/暴击/治疗）看起来都是同一种平淡实心圆，
                // 就是用户反馈"特效很low"的根因之一。
                if (p.glow) {
                    const glowR = (p.radius ?? p.size) * 1.75;
                    g.fillColor = new Color(c.r, c.g, c.b, Math.floor(alpha * 0.16));
                    g.circle(px, py, glowR); g.fill();
                    g.fillColor = new Color(c.r, c.g, c.b, Math.floor(alpha * 0.38));
                    g.circle(px, py, glowR * 0.55); g.fill();
                    // 核心略微提亮（往白色混合），让发光粒子的中心更"刺眼"
                    const core = new Color(
                        Math.min(255, c.r + (255 - c.r) * 0.5),
                        Math.min(255, c.g + (255 - c.g) * 0.5),
                        Math.min(255, c.b + (255 - c.b) * 0.5),
                        alpha);
                    g.fillColor = core;
                    g.circle(px, py, p.size); g.fill();
                } else {
                    g.fillColor = new Color(c.r, c.g, c.b, alpha);
                    g.circle(px, py, p.size); g.fill();
                }

            } else if (p.type === 'ring') {
                if (p.glow) {
                    g.strokeColor = new Color(c.r, c.g, c.b, Math.floor(alpha * 0.3));
                    g.lineWidth = 6;
                    g.circle(px, py, p.radius); g.stroke();
                }
                g.strokeColor = new Color(c.r, c.g, c.b, alpha);
                g.lineWidth = 2;
                g.circle(px, py, p.radius); g.stroke();

            } else if (p.type === 'line') {
                const [px2, py2] = this._toLocal(p.x2!, p.y2!);
                drawEnergyBeam(g, px, py, px2, py2, (p.lineWidth ?? 2) * 0.75,
                    this._visualTime, p.color, alpha / 255);
            }
        }

        // 玩家 Sprite 是 GameLayer 的子节点；若护盾也画在 GameLayer 根 Graphics，
        // Cocos 会先画 Graphics 再画角色，护盾绝大部分必然被 82px 角色遮住。
        // ParticleLayer 位于所有实体之上，持续护盾在这里最后绘制，形成真正覆盖
        // 角色轮廓的能量罩。半径按战斗 Sprite 而非16px碰撞半径计算。
        if (this._player && !this._player.dead && this._player.shield > 0) {
            const p = this._player;
            const [px, py] = this._toLocal(p.x, p.y);
            const shieldRatio = p.maxShield > 0
                ? Math.max(0, Math.min(1, p.shield / p.maxShield)) : 1;
            const shieldR = Math.max(44, (p.radius ?? 20) + 12);
            const pulse = 0.5 + 0.5 * Math.sin(this._visualTime * 4.8);
            g.fillColor = new Color(65, 150, 255, 12 + Math.floor(10 * shieldRatio));
            g.circle(px, py, shieldR); g.fill();
            g.strokeColor = new Color(90, 175, 255, 155 + Math.floor(50 * pulse));
            g.lineWidth = 2.2;
            g.circle(px, py, shieldR); g.stroke();
            const spin = -this._visualTime * 0.85;
            g.strokeColor = new Color(225, 246, 255, 205 + Math.floor(40 * pulse));
            g.lineWidth = 3;
            for (let seg = 0; seg < 4; seg++) {
                const start = spin + seg * Math.PI / 2;
                g.arc(px, py, shieldR + 2.5, start, start + 0.48, false); g.stroke();
            }
            // 上半部高光让它读成罩在角色前方的透明穹顶，而不是脚下光圈。
            g.strokeColor = new Color(195, 232, 255, 115 + Math.floor(55 * pulse));
            g.lineWidth = 1.6;
            g.arc(px, py + 3, shieldR * 0.82, Math.PI * 0.12, Math.PI * 0.88, false); g.stroke();
        }
    }

    /**
     * One-shot art FX (explosion/heal/poison/cold_arrow/hex_ring) — reads
     * ParticleManager.spriteFx (pure data, decays in ParticleManager.update())
     * and re-acquires pool nodes every frame rather than tracking a stable
     * id mapping: with only ≤24 concurrent FX this full-reacquire is cheap
     * and much simpler than diffing entries across frames.
     */
    private _drawSpriteFx() {
        this._fxPool.releaseAll();
        this._contactFxPool.releaseAll();
        this._groundFxPool.releaseAll();
        if (!this._inCombat()) return;

        for (const fx of this._particles.spriteFx) {
            const node = (fx.playerContact ? this._contactFxPool : fx.layer === 'ground' ? this._groundFxPool : this._fxPool).acquire();
            if (!node) continue;

            // 先分配保证名额，同时抬到出手弧刃上方，避免近战释放图遮住真实受击。
            if (fx.playerContact) node.setSiblingIndex(this._particleLayer.children.length - 1);

            const sprite = node.getComponent(Sprite)!;
            const frame = spriteFxFrame(fx);
            if (frame && fx.animation) applyAnimationFrame(sprite, fx.animation, frame);
            else {
                // 同一池节点可能上一帧还在画偏心枪口特效，旧图必须恢复中心锚点。
                node.getComponent(UITransform)!.setAnchorPoint(0.5, 0.5);
                sprite.trim = false;
                applyArtSprite(sprite, fx.key);
            }

            const sourceX = fx.follow?.alive === false ? fx.x : (fx.follow?.x ?? fx.x);
            const sourceY = fx.follow?.alive === false ? fx.y : (fx.follow ? fx.follow.y + (fx.followOffsetY ?? 0) : fx.y);
            const [fx_x, fx_y] = this._toLocal(sourceX, sourceY);
            node.setPosition(Math.round(fx_x), Math.round(fx_y), 0);

            // 播放进度：0=刚生成，1=即将消失。此前直接用 t(=life/maxLife) 线性
            // 驱动透明度+固定尺寸，特效表现是"一张图突然出现、匀速变淡后消失"，
            // 完全没有动画层次——这正是用户反馈"特效也很low"的根因之一。
            // 现在改成有节奏的三段式：
            //   1) 前12%：从60%尺寸快速"弹出"到100%（pop-in，制造冲击感）；
            //   2) 全程：尺寸持续小幅膨胀（爆炸/寒冰扩散的既视感）；
            //   3) 后40%：透明度加速衰减（早期饱满显示，收尾快速消散不拖泥带水）。
            const t = Math.max(0, Math.min(1, fx.life / fx.maxLife));
            const progress = 1 - t; // 0→1，随时间推进

            let scaleT: number;
            let fadeT: number;
            let rotation = fx.rotationDeg ?? 0;
            if (frame) {
                // 形变和消散由真实帧提供；旋转仅确定发射朝向，不随时间转动。
                scaleT = 1;
                fadeT = 1;
            } else if (fx.motion === 'aura') {
                // 持续状态：轻微呼吸+缓慢旋转，最后18%才收束，不抢走角色本体。
                scaleT = 0.96 + Math.sin(progress * Math.PI * 10) * 0.035;
                fadeT = progress < 0.82 ? 1 : Math.max(0, 1 - (progress - 0.82) / 0.18);
                rotation += progress * 120;
            } else if (fx.motion === 'slash') {
                // 挥斩：更快弹出、更少膨胀，避免弧刃像爆炸一样向四周发胖。
                const popIn = progress < 0.08 ? progress / 0.08 : 1;
                scaleT = (0.68 + 0.32 * popIn) * (1 + progress * 0.16);
                fadeT = progress < 0.52 ? 1 : Math.max(0, 1 - (progress - 0.52) / 0.48);
            } else {
                const popIn = progress < 0.12 ? (progress / 0.12) : 1;
                const growth = 1 + progress * 0.35;
                scaleT = (0.6 + 0.4 * popIn) * growth;
                fadeT = progress < 0.6 ? 1 : Math.max(0, 1 - (progress - 0.6) / 0.4);
            }
            const alpha = Math.floor(fadeT * (fx.baseAlpha ?? 1) * 255);
            node.setRotationFromEuler(0, 0, rotation);

            // 可选染色（hex_ring 按符文颜色）：与白色 alpha 合成，无 color 时行为不变
            if (fx.color) {
                const c = Color.fromHEX(new Color(), fx.color);
                sprite.color = new Color(c.r, c.g, c.b, alpha);
            } else {
                sprite.color = new Color(255, 255, 255, alpha);
            }

            const size = 64 * fx.scale * scaleT;
            node.getComponent(UITransform)!.setContentSize(size, size);
        }
    }

    // ── floating text (Label node pool — Graphics cannot render text) ──

    private _floatLabels: Node[] = [];
    private readonly FLOAT_POOL_SIZE = 32;

    private _initFloatTextPool() {
        for (let i = 0; i < this.FLOAT_POOL_SIZE; i++) {
            const n = new Node(`Float${i}`);
            n.setParent(this._uiLayer);
            n.addComponent(UITransform).setContentSize(220, 30);
            const lbl = n.addComponent(Label);
            lbl.fontSize = 16;
            lbl.color = new Color(255, 255, 255, 255);
            styleLabel(lbl);
            n.active = false;
            this._floatLabels.push(n);
        }
    }

    private _refreshFloatText() {
        const items = this._floatText.items;
        for (let i = 0; i < this._floatLabels.length; i++) {
            const node = this._floatLabels[i];
            const item = items[i];
            if (!item) { node.active = false; continue; }
            node.active = true;
            const [lx, ly] = this._toLocal(item.x, item.y);
            node.setPosition(new Vec3(Math.round(lx + this._shake.x), Math.round(ly + this._shake.y), 0));
            const lbl = node.getComponent(Label)!;
            lbl.string   = item.text;
            lbl.fontSize = item.crit ? item.size + 4 : item.size;
            const col = Color.fromHEX(new Color(), item.color);
            lbl.color = new Color(col.r, col.g, col.b, Math.max(0, Math.floor(item.alpha * 255)));
            styleLabel(lbl); // fontSize 每帧可能变化（暴击+4），outlineWidth 需要跟着重新选取
        }
    }

    private _buildHudData(): HudData {
        const p = this._player;
        return {
            hp: p.hp, maxHp: p.maxHp,
            shield: p.shield, maxShield: p.maxShield,
            gold: this._economy.gold,
            wave: this._waveMgr.wave, chapter: mapOf(this._chapter), chapterLabel: `图${mapOf(this._chapter)}-${chapterInMap(this._chapter)}`,
            heroId: this._char?.id, heroName: this._char?.name,
            testRoom: this.state === 'testRoom',
            difficultyName: this._difficulty?.name,
            augments: this._augMgr.all(),
            skills: p.getSkillStates(),
            stacks: this._collectStacks(),
            initialPassive: this._char ? { name: this._char.name, desc: this._char.desc } : undefined,
            bossHp:    this._boss?.hp,
            bossMaxHp: this._boss?.maxHp,
            bossName:  this._boss?.name,
        }
    }

    /** 底部叠层信息（HUD StackRow）：可叠层强化（_stacks/stackMax 约定）+
     *  部分英雄技能层数（盗神赃印至多5 / 亡灵法师灵魂至多60）。 */
    private _collectStacks(): HudData['stacks'] {
        const out: { name: string; cur: number; max: number }[] = [];
        for (const a of this._augMgr.all()) {
            if (typeof (a as any)._stacks === 'number' && (a as any).stackMax > 0) {
                out.push({ name: a.name, cur: (a as any)._stacks, max: (a as any).stackMax });
            }
        }
        const p: any = this._player;
        if (p?.stats?.klepto) {
            const loot = (Array.isArray(p._buffs) ? p._buffs : []).find((b: any) => b.id === 'loot_mark');
            const n = (loot?.mods?._stacks ?? 0) as number;
            if (n > 0) out.push({ name: '赃印', cur: n, max: 5 });
        }
        if (p?.stats?.soulHarvest) {
            out.push({ name: '灵魂', cur: Math.min(60, p.stats._souls || 0), max: 60 });
        }
        return out;
    }

    /** M键：暂停战斗并弹出角色属性/词条详情面板。 */
    private _openStats() {
        this._pauseReturn = this.state === 'testRoom' ? 'testRoom' : 'playing';
        this._setState('stats');
        // 先激活再填充：Graphics 在节点未激活时下发的绘制命令激活后可能丢失
        // （表现为面板只剩文字、底板全透明）；onEnable/refresh 里也会重画兜底。
        this._statsUI.node.active = true;
        this._statsUI.refresh(this._buildStatsData());
    }

    private _buildStatsData(): StatsPanelData {
        const p   = this._player;
        const st  = p.stats;
        const pct = (v: number) => `${Math.round(v * 100)}%`;
        return {
            charId:     this._char?.id ?? 'kai',
            charName:   this._char?.name  ?? '角色',
            charColor:  this._char?.color ?? '#ffd700',
            passiveDesc: this._char?.desc ?? '',
            stats: [
                { label: '生命',     value: `${Math.ceil(p.hp)} / ${Math.round(st.maxHp)}` },
                { label: '护盾',     value: `${Math.ceil(p.shield)} / ${Math.round(p.maxShield)}` },
                { label: '攻击力',   value: `${Math.round(p.getDamage(this))}` },
                { label: '攻击速度', value: `${p.getAtkSpd().toFixed(2)} /秒` },
                { label: '移动速度', value: `${Math.round(p.getSpeed())}` },
                { label: '护甲',     value: `${Math.round(st.armor)}` },
                { label: '暴击率',   value: pct(st.critRate || 0) },
                { label: '暴击伤害', value: `+${pct(st.critDmg || 0)}` },
                { label: '攻击吸血', value: pct(st.lifestealRate || 0) },
                { label: '拾取范围', value: `${Math.round(st.goldPickupRange ?? 60)}` },
                { label: '冷却缩减', value: pct(st.cdReduction || 0) },
                { label: '金币',     value: `${this._economy.gold}` },
            ],
            progress: `进度  图${mapOf(this._chapter)}-${chapterInMap(this._chapter)} · 第${this._waveMgr.wave}波 · 击杀 ${this.kills} · 得分 ${this.score}`,
            augments:    this._augMgr.all(),
            skillStates: p.getSkillStates(),
            skillIcons: this._char?.skillIcons ?? { q: 'skill_kai_q', e: 'skill_kai_e', r: 'skill_kai_r' },
        };
    }

    // ── public game API (called by systems / augments) ────────

    moveInArena(x: number, y: number, dx: number, dy: number, radius: number) {
        return moveInArena(this._arena, x, y, dx, dy, radius);
    }

    movePlayerBody(dx: number, dy: number, _dt = 0) {
        // 2026-11-25 玩家调整：角色与怪物没有碰撞体积——移动只受地形约束，
        // 直接穿过怪物（原 CrowdEscape 被围消散机制随之退役，不会再被兵堆堵路围殴）
        const p = this._player;
        return moveInArena(this._arena, p.x, p.y, dx, dy, p.radius);
    }

    moveEnemyBody(enemy: EnemyBase, dx: number, dy: number) {
        return moveEnemyBody(enemy, this._player, this._enemies, dx, dy, (x, y, mx, my, radius) =>
            moveInArena(this._arena, x, y, mx, my, radius));
    }

    dashInArena(x: number, y: number, dx: number, dy: number, radius: number) {
        return dashInArena(this._arena, x, y, dx, dy, radius);
    }

    arenaSteerTarget(x: number, y: number, targetX: number, targetY: number, radius: number) {
        return arenaSteerTarget(this._arena, { x, y }, { x: targetX, y: targetY }, radius);
    }

    arenaLineClear(ax: number, ay: number, bx: number, by: number): boolean {
        return arenaLineClear(this._arena, ax, ay, bx, by);
    }

    firstArenaBulletHit(ax: number, ay: number, bx: number, by: number, radius: number) {
        return firstArenaBulletHit(this._arena, ax, ay, bx, by, radius);
    }



    /**
     * Spawn an enemy of the given type. If x/y omitted, spawns just outside a random edge.
     * bossKey 仅对 type==='boss' 生效：number=1-based 图号（测试房章节 Boss），省略则用正式局全局章号，
     * 'mech' | 'abyss' = 测试房文档专属 Boss（TEST_BOSSES）。
     */
    spawnEnemy(type: string, x?: number, y?: number, bossKey?: string | number): EnemyBase {
        // EnemyBase/BossController are plain TS classes (not cc.Component),
        // so they're constructed with `new`, not addComponent(). Keep the node
        // hidden until its world position and art settings are fully configured;
        // otherwise its default local origin briefly appears at screen center.
        const eNode = new Node(`Enemy_${type}`);
        eNode.active = false;
        eNode.setParent(this._gameLayer);
        eNode.addComponent(UITransform).setContentSize(64, 64);
        const eSprite = eNode.addComponent(Sprite);
        eSprite.sizeMode = Sprite.SizeMode.CUSTOM;
        eSprite.trim = false;

        let enemy: EnemyBase;
        if (type === 'boss') {
            const boss = new BossController();
            boss.node = eNode;
            boss.sprite = eSprite;
            if (typeof bossKey === 'string') boss.initBossKind(bossKey, this);
            else {
                // 显式章号优先（测试房 boss_chN 点卡，N=图号 → 投影到该图章 1）；
                // 正式局恒为所选全局章号（Boss 波=W15）
                const ch = typeof bossKey === 'number' ? globalChapter(bossKey, 1) : this._chapter;
                boss.initBoss(ch, this);
            }
            // boss精英(海克斯28)：持有期间 Boss 入场生命上限 -10%
            if (this._augMgr.ownedOf('hex28')) {
                boss.maxHp = Math.max(1, Math.round(boss.maxHp * 0.9));
                boss.hp = Math.min(boss.hp, boss.maxHp);
            }
            this._boss = boss;
            enemy = boss;
            this.bossFightT = 0; // 「速杀艺术」：Boss 开战计时从登场清零
            this._audio.playBgm('boss');
            this._audio.playSfx('boss_roar');
        } else {
            enemy = new EnemyBase();
            enemy.node = eNode;
            enemy.sprite = eSprite;
            // 波内成长以 WaveManager 的关内波次为准：W1 战斗期间 GameManager._wave
            // 尚为 0（_onWaveCleared 才自增），测试房 wm.wave 也为 0——统一钳到
            // 1，避免首波小兵/测试房数值被 (1-1×0.03) 悄悄打折。
            enemy.init(type, Math.max(1, this._waveMgr.wave), this);
        }

        // 测试房「数值调试」：敌人血量倍率，只对本次生成单位生效（不追溯在场单位）
        if (this.testEnemyHpMult !== 1) {
            enemy.maxHp = Math.max(1, Math.round(enemy.maxHp * this.testEnemyHpMult));
            enemy.hp = Math.max(1, Math.min(enemy.maxHp, Math.round(enemy.hp * this.testEnemyHpMult)));
        }

        let ex: number, ey: number;
        if (x !== undefined && y !== undefined) {
            const p = this._player;
            if (p?.alive) {
                const minDistance = Math.max(180, enemy.radius + p.radius + enemy.meleeRange + 80);
                [ex, ey] = EnemyBase.safeSpawnPos(x, y, enemy.radius, p.x, p.y, minDistance);
            } else {
                [ex, ey] = EnemyBase.safeSpawnPos(x, y, enemy.radius, CANVAS_W / 2, CANVAS_H / 2, 0);
            }
        } else {
            [ex, ey] = EnemyBase.randomEdgePos(enemy.radius);
        }
        const safeSpawn = safeArenaPoint(this._arena, ex, ey, enemy.radius);
        enemy.x = safeSpawn.x; enemy.y = safeSpawn.y;
        ex = safeSpawn.x; ey = safeSpawn.y;
        enemy.updateVisualAnimation(0, this._player);
        const animationSheets = new Set<string>();
        const set = ACTOR_ANIMATIONS[enemy.spriteKey] ?? {};
        for (const view of Object.keys(set)) for (const action of Object.keys(set[view])) {
            animationSheets.add(set[view][action].sheet);
        }
        preloadArt(Array.from(animationSheets));

        // 方向动作帧矩阵预热 + 初始静止帧
        enemy.locomotionFrameKey = enemy.spriteKey;
        preloadArt(enemy.directionalFrames === false
            ? [enemy.spriteKey]
            : directionalArtKeys(enemy.spriteKey));
        applyArtSprite(eSprite, enemy.spriteKey);
        eSprite.color = Color.fromHEX(new Color(), enemy.tintColor ?? '#ffffff');
        // 渲染直径叠加 visualScale（默认1，Boss=1.8）：只放大贴图显示尺寸，
        // 碰撞体积/近战判定距离/边界clamp仍只读 enemy.radius 本身，不受影响。
        const diameter = (enemy.radius ?? 18) * 2 * (enemy.visualScale ?? 1);
        eNode.getComponent(UITransform)!.setContentSize(diameter, diameter);
        const [lx, ly] = this._toLocal(ex, ey);
        eNode.setPosition(lx, ly, 0);
        eNode.active = true;
        this._enemies.push(enemy);

        return enemy;
    }

    /** Remove a dead / destroyed enemy from the list. */
    removeEnemy(e: EnemyBase) {
        const idx = this._enemies.indexOf(e);
        if (idx >= 0) {
            this._enemies.splice(idx, 1);
            if (e.dead) this._corpses.add(e);
            else e.node?.destroy();
        }
        if (e === this._boss) {
            this._boss = undefined;
            if (this.state === 'playing') this._audio.playBgm(this._chapterBgm());
        }
    }

    /**
     * Return the living enemy closest to (x, y), or undefined.
     * 隐身/飞空等视觉隐藏且无敌的敌人不吃自动索敌优先级——锁着它只会把火力
     * 全灌进"免疫"里，看起来就像英雄失去了攻击目标；场上没有可见敌人时仍
     * 回退锁定隐藏目标，保证英雄不会完全丢失目标（隐身结束立刻恢复输出）。
     */
    getNearestEnemy(x: number, y: number): EnemyBase | undefined {
        const isHidden = (e: any) => !!e.invisible || ((e as any).mechSkyT ?? 0) > 0;
        let best: EnemyBase | undefined;
        let bestHidden: EnemyBase | undefined;
        let bestD = Infinity;
        let bestHiddenD = Infinity;
        for (const e of this._enemies) {
            if (e.dead) continue;
            if (!arenaLineClear(this._arena, x, y, e.x, e.y)) continue;
            const dx = e.x - x, dy = e.y - y;
            const d  = dx * dx + dy * dy;
            if (isHidden(e)) {
                if (d < bestHiddenD) { bestHiddenD = d; bestHidden = e; }
            } else if (d < bestD) {
                bestD = d; best = e;
            }
        }
        return best ?? bestHidden;
    }

    /**
     * 敌人最密集的位置：以150为半径统计每个存活敌人的邻居数，
     * 取邻居最多者的邻域质心。放置类技能（黑洞/冰场）释放在这里，
     * 不再依赖鼠标指向。
     */
    getEnemyClusterPoint(): { x: number; y: number } | undefined {
        const alive = this._enemies.filter(e => !e.dead && e.alive);
        if (alive.length === 0) return undefined;
        const R = 150;
        let best = alive[0], bestCount = -1;
        for (const a of alive) {
            let count = 0;
            for (const b of alive) if (Vec.dist(a.x, a.y, b.x, b.y) <= R) count++;
            if (count > bestCount) { bestCount = count; best = a; }
        }
        let sx = 0, sy = 0, n = 0;
        for (const b of alive) {
            if (Vec.dist(best.x, best.y, b.x, b.y) <= R) { sx += b.x; sy += b.y; n++; }
        }
        return n > 0 ? { x: sx / n, y: sy / n } : { x: best.x, y: best.y };
    }

    /** Return all living enemies within radius r of (x, y). */
    getEnemiesInRadius(x: number, y: number, r: number): EnemyBase[] {
        const r2 = r * r;
        return this._enemies.filter(e => {
            if (e.dead) return false;
            const dx = e.x - x, dy = e.y - y;
            return dx * dx + dy * dy <= r2;
        });
    }

    /** Called by EnemyBase when it dies. */
    onEnemyKilled(e: EnemyBase) {
        this._economy.spawnDrop(e.x, e.y, (e.goldValue ?? 1) * GameConfig.get('killGoldMult'));
        this._augMgr.dispatchKill(this._player, e, 0, this);
        this._particles.explode(e.x, e.y, e.color ?? '#cc4444');
        this.removeEnemy(e);
    }

    /** Called by PlayerController when HP reaches 0. */
    onPlayerDeath() {
        if (this._playerDeathPending) return;
        // v3「不屈徽记」：消耗复活充能——30% 生命原地复活 + 2 秒无敌
        // （仅正式局；充能在开局时由 core_revive 材料转换而来）。
        const p: any = this._player;
        if (this.state === 'playing' && p?.reviveCharge > 0) {
            p.reviveCharge = 0;
            p.alive = true;
            p.hp = Math.max(1, Math.round(p.maxHp * 0.3));
            p.shield = 0; p.dots = [];
            p.resetVisualAnimation();
            p.applyBuff('respawn_iframe', 2, { invincible: true });
            this._particles.hexActivate(p.x, p.y, '#ff9a56');
            this._floatText.spawn(p.x, p.y - 60, '不屈徽记·复活！', '#ffb066', 20, true);
            this._audio.playSfx?.('augment_pick');
            return;
        }
        this._player.beginDefeat();
        this._particles.explode(this._player.x, this._player.y, '#40c8ff');
        this._audio.playSfx('player_die');
        // 测试房间沙盒：不写档案、不进 gameover，3 秒后满血回中央重生
        if (this.state === 'testRoom') {
            this._scheduleTestRespawn();
            return;
        }
        this._recordRun(false);
        if (this._player.actorAnimation.clip) this._playerDeathPending = true;
        else this._setState('gameover');
    }

    /** 测试房间重生：3s 后满血回中央 + 2s 无敌（runId 校验防止跨局定时器误触发）。 */
    private _scheduleTestRespawn() {
        const runId = this._runId;
        this._floatText.spawn(CANVAS_W / 2, 200, '3 秒后重生…', '#88ccff', 20, true);
        setTimeout(() => {
            if (this.state !== 'testRoom' || this._runId !== runId) return;
            const p = this._player;
            if (!p) return;
            p.hp = p.maxHp;
            p.shield = 0;
            p.alive = true;
            p.dots = [];
            p.x = CANVAS_W / 2;
            p.y = CANVAS_H / 2;
            p.resetVisualAnimation();
            p.applyBuff('respawn_iframe', 2, { invincible: true });
            this._particles.hexActivate(CANVAS_W / 2, CANVAS_H / 2, '#88ccff');
            this._floatText.spawn(CANVAS_W / 2, 200, '已重生', '#88ffb0', 20, true);
        }, 3000);
    }

    /** 局末：把本局数据写入玩家档案(SaveSystem)，新解锁成就弹中央浮字并记入结算面板。 */
    private _recordRun(won: boolean) {
        if (this._runRecorded) return; // 一局只记一次（先通关后死亡不重复计）
        this._runRecorded = true;
        // "到达第 N 节点"防刷：开局送死不算到达——至少打到 W5（首个小高潮）
        // 或通关才记所选章，否则按第 1 章计。
        const reached = (won || this._waveMgr.wave >= 5) ? this._chapter : 1;
        const unlocked = SaveSystem.recordRun({
            charId:        this._player?.charId ?? '',
            chapter:       reached,
            wave:          this._waveMgr.wave,
            kills:         this.kills,
            bossKills:     this.bossKills,
            eliteKills:    this.eliteKills,
            miniBossKills: this.miniBossKills,
            clutchKills:   this.clutchKills,
            fastBossKills: this.fastBossKills,
            scavengerGrabs: this.scavengerGrabs,
            // 「完美防线」/「一毛不拔」：只在通关局成立（输局无伤/零消费不发）
            flawlessWin:   won && !this.damagedThisRun,
            noSpendWin:    won && !this.goldSpentThisRun,
            // 「一力破万法」：本局持有实例的最高档位（Lv3 满档即达成）
            maxAugLevel:   Math.max(0, ...this._augMgr.all().map(a => a.level ?? 1)),
            goldEarned:    this.achievementTracker?.goldEarned ?? this._economy.earnedThisRun,
            maxCombo:      this.maxCombo,
            augmentCount:  this._augMgr.all().length,
            achievementStats: this.achievementTracker?.finish(won, this._player, this),
            won,
        });
        this._newAchievements.push(...unlocked.map(a => `${a.icon} ${a.name}`));
        for (const a of unlocked) {
            this._floatText.spawn(CANVAS_W / 2, 180, `成就解锁：${a.icon} ${a.name}`, '#ffd655', 22, true);
        }
    }

    // ── turret / clone summon system ────────────────────────────

    /** 召唤单位复用正式角色动作集；只保存轻量时钟/朝向，不创建独立实体节点。 */
    private _initSummonActor(
        summon: any, actorKey: string, displaySize: number, tint: string, alpha: number,
    ): void {
        summon._actorKey = actorKey;
        summon._actorAnimation = new ActorAnimation();
        summon._actorFacing = createDirectionalFacingState('side');
        summon._actorFacingPose = updateDirectionalFacing(summon._actorFacing, 1, 0, 0);
        summon._actorDisplaySize = displaySize;
        summon._actorTint = tint;
        summon._actorAlpha = alpha;
        summon._actorLastX = summon.x;
        summon._actorLastY = summon.y;

        const sheets = new Set<string>();
        const set = ACTOR_ANIMATIONS[actorKey];
        for (const viewKey in (set ?? {})) {
            const view = (set as any)[viewKey];
            for (const actionKey in (view ?? {})) {
                const clip = view[actionKey];
                if (clip?.sheet) sheets.add(clip.sheet);
            }
        }
        preloadArt(Array.from(sheets));
    }

    private _updateSummonActor(summon: any, dt: number): void {
        const animation: ActorAnimation | undefined = summon._actorAnimation;
        const state = summon._actorFacing;
        const set = ACTOR_ANIMATIONS[summon._actorKey];
        if (!animation || !state || !set) return;

        const moveX = summon.x - (summon._actorLastX ?? summon.x);
        const moveY = summon.y - (summon._actorLastY ?? summon.y);
        let faceX = moveX;
        let faceY = moveY;
        if (Number.isFinite(summon._aim)) {
            faceX = Math.cos(summon._aim);
            faceY = Math.sin(summon._aim);
        }
        summon._actorFacingPose = updateDirectionalFacing(state, faceX, faceY, dt);
        const view = summon._actorFacingPose.view;
        if (summon._actorRequested === 'attack') {
            animation.play('attack', set[view]?.attack, true);
            summon._actorRequested = undefined;
        } else if (!animation.locked) {
            const moving = Math.hypot(moveX, moveY) > 0.15;
            const action: 'idle' | 'walk' | 'run' = summon.kind === 'waterClone' && summon._phase === 'dash'
                ? 'run'
                : moving ? 'walk' : 'idle';
            animation.play(action, set[view]?.[action]);
        }
        animation.update(dt);
        summon._actorLastX = summon.x;
        summon._actorLastY = summon.y;
    }

    spawnTurret(player: any, dmgMult = 1, followOwner = false, lifeOverride?: number, dropArtId?: string, deployDist = 68): void {
        // 被动：炮台类词条效果×1.5（对齐 CharacterDB.ts vivian 的 desc 描述）
        const turretMult = player.stats?.turretBonus || 1;
        // 炮台军团(turret_army)：持有炮台类词条(tags含'turret')时，数量×3、
        // 攻速×1.5。旧阈值是"≥3个炮台词条"，但炮台类词条只有'turret'一种且
        // 同名词条不可重复装备，3个永远凑不齐——对任何角色都是死词条，降为≥1。
        // 每次召唤时动态判定，不缓存 flag —— 避免"先装turret_army、后装炮台词条"
        // 时永远不生效的顺序依赖问题。
        const armyActive = this._augMgr.active.filter(a => (a.tags?.indexOf('turret') ?? -1) >= 0).length >= 1;
        const spawnCount  = armyActive ? 3 : 1;
        const fireInterval = armyActive ? 0.6 / 1.5 : 0.6;
        const deployAim = Math.atan2(this._input.mouse.y - player.y, this._input.mouse.x - player.x);
        const existingDeployed = this._turrets.filter(t => t.kind === 'turret' && !t.followOwner).length;
        for (let n = 0; n < spawnCount; n++) {
            const followIndex = this._turrets.filter(t => t.followOwner).length;
            const followSide = followIndex % 2 === 0 ? -1 : 1;
            // 部署炮台沿瞄准方向扇形落位，避免随机刷在玩家脚下。重复部署时
            // 轻微错开角度；炮台军团一次生成3座时天然展开为左/中/右阵列。
            const fanIndex = n - (spawnCount - 1) / 2;
            const deployAngle = deployAim + fanIndex * 0.62 + existingDeployed * 0.18;
            const deployDistance = deployDist;
            const t: any = {
                x: followOwner
                    ? player.x + followSide * 52
                    : clamp(player.x + Math.cos(deployAngle) * deployDistance, 28, CANVAS_W - 28),
                y: followOwner
                    ? player.y + 34
                    : clamp(player.y + Math.sin(deployAngle) * deployDistance, 28, PLAYFIELD_BOTTOM - 28),
                r: 14, alive: true, _timer: 0,
                kind: 'turret', _aim: 0, dropArtId,
                dmg: player.getDamage(this) * dmgMult * turretMult,
                owner: player, followOwner,
                _followX: followSide * 52, _followY: 34,
                // v3 掉落道具（僚机/哨戒炮/诱饵假人）用 lifeOverride 指定存活秒数
                _life: lifeOverride ?? (followOwner ? Number.POSITIVE_INFINITY : 12),
            };
            t.update = (dt: number, g: GameManager) => {
                t._life -= dt; t._timer -= dt;
                t._fireAnimT = Math.max(0, (t._fireAnimT ?? 0) - dt);
                if (t._life <= 0) { t.alive = false; return; }
                // 超频指令（薇薇安E）：限时伤害/攻速乘区，到期回落
                if (t._buffTimer > 0) {
                    t._buffTimer -= dt;
                    if (t._buffTimer <= 0) { t.dmgMult = 1; t.spdMult = 1; }
                }
                if (t.followOwner) {
                    const targetX = player.x + t._followX;
                    const targetY = player.y + t._followY;
                    const followT = Math.min(1, dt * 9);
                    t.x += (targetX - t.x) * followT;
                    t.y += (targetY - t.y) * followT;
                }
                if (t._timer <= 0) {
                    t._timer = fireInterval / (t.spdMult ?? 1);
                    const target = (t.focusTarget && !t.focusTarget.dead) ? t.focusTarget : g.getNearestEnemy(t.x, t.y);
                    if (target) {
                        const [dx, dy] = Vec.normalize(target.x - t.x, target.y - t.y);
                        t._aim = Math.atan2(dy, dx);
                        t._fireAnimT = 0.18;
                        g.bullets.fire(t.x, t.y, dx, dy, t.dmg * (t.dmgMult ?? 1), {
                            color: '#2af', r: 5, owner: 'turret', charKey: 'vivian',
                        });
                    }
                }
            };
            this._turrets.push(t);
        }
    }

    spawnOrbitTurret(player: any, count = 6): void {
        const turretMult = player.stats?.turretBonus || 1;
        for (let i = 0; i < count; i++) {
            const angle0 = (i / count) * Math.PI * 2;
            const t: any = {
                _angle: angle0, _orbitR: 80, _orbitSpd: 2,
                r: 10, alive: true, _timer: 0, _life: 8,
                kind: 'orbitTurret', _aim: angle0,
                dmg: player.getDamage(this) * 0.8 * turretMult, owner: player,
                x: player.x + Math.cos(angle0) * 80,
                y: player.y + Math.sin(angle0) * 80,
            };
            t.update = (dt: number, g: GameManager) => {
                t._life -= dt; t._timer -= dt;
                t._fireAnimT = Math.max(0, (t._fireAnimT ?? 0) - dt);
                if (t._life <= 0) { t.alive = false; return; }
                // 超频指令（薇薇安E）：限时伤害/攻速乘区，到期回落
                if (t._buffTimer > 0) {
                    t._buffTimer -= dt;
                    if (t._buffTimer <= 0) { t.dmgMult = 1; t.spdMult = 1; }
                }
                t._angle += t._orbitSpd * dt;
                t.x = player.x + Math.cos(t._angle) * t._orbitR;
                t.y = player.y + Math.sin(t._angle) * t._orbitR;
                if (t._timer <= 0) {
                    t._timer = 0.4 / (t.spdMult ?? 1);
                    const target = g.getNearestEnemy(t.x, t.y);
                    if (target) {
                        const [dx, dy] = Vec.normalize(target.x - t.x, target.y - t.y);
                        t._aim = Math.atan2(dy, dx);
                        t._fireAnimT = 0.18;
                        g.bullets.fire(t.x, t.y, dx, dy, t.dmg * (t.dmgMult ?? 1), {
                            color: '#00aaff', r: 4, owner: 'turret', charKey: 'vivian',
                        });
                    }
                }
            };
            this._turrets.push(t);
        }
    }

    /**
     * 海克斯13/14 无人机：跟随玩家常驻的召唤物（复用炮台渲染与子弹链路）。
     * 攻击型：攻 30/40/50、攻速 1.0、上限 3 架；
     * 支援型：攻 5/10/15、攻速 0.5、每 3 秒恢复主角 20% 已损失生命、上限 2 架。
     */
    spawnHexDrone(player: any, kind: 'attack' | 'support', level: number): void {
        const tag = kind === 'attack' ? 'hexDroneAttack' : 'hexDroneSupport';
        const cap = kind === 'attack' ? 3 : 2;
        const alive = this._turrets.filter(t => t.hexTag === tag && t.alive).length;
        if (alive >= cap) return;
        const lvl = Math.min(3, Math.max(1, level));
        const dmgTable = kind === 'attack' ? [30, 40, 50] : [5, 10, 15];
        const hpTable  = kind === 'attack' ? [25, 50, 75] : [50, 75, 125];
        const interval = kind === 'attack' ? 1.0 : 2.0;
        const side = (alive % 2 === 0 ? -1 : 1) * (56 + Math.floor(alive / 2) * 40);
        const t: any = {
            x: player.x + side, y: player.y + 30, r: 12, alive: true, _timer: 0.5,
            kind: 'turret', hexTag: tag, _aim: 0,
            dmg: dmgTable[lvl - 1], hp: hpTable[lvl - 1],
            owner: player, followOwner: true,
            _followX: side, _followY: 30,
            _life: Number.POSITIVE_INFINITY, _healT: 3,
        };
        t.update = (dt: number, g: GameManager) => {
            const targetX = player.x + t._followX;
            const targetY = player.y + t._followY;
            const followT = Math.min(1, dt * 9);
            t.x += (targetX - t.x) * followT;
            t.y += (targetY - t.y) * followT;
            t._timer -= dt;
            if (t._timer <= 0) {
                t._timer = interval;
                const target = g.getNearestEnemy(t.x, t.y);
                if (target) {
                    const [dx, dy] = Vec.normalize(target.x - t.x, target.y - t.y);
                    t._aim = Math.atan2(dy, dx);
                    g.bullets.fire(t.x, t.y, dx, dy, t.dmg, {
                        color: kind === 'attack' ? '#7ad0ff' : '#7dffb0',
                        r: 4, owner: 'turret', charKey: 'vivian',
                    });
                }
            }
            if (kind === 'support') {
                t._healT -= dt;
                if (t._healT <= 0) {
                    t._healT = 3;
                    const missing = Math.max(0, player.stats.maxHp - player.hp);
                    if (missing > 1) player.heal(missing * 0.2, false);
                }
            }
        };
        this._turrets.push(t);
        this._audio.playSfx('hex_activate', 0.6);
    }

    /** 卖出/卸下无人机海克斯时回收场上对应无人机。 */
    despawnHexDrones(kind: 'attack' | 'support'): void {
        const tag = kind === 'attack' ? 'hexDroneAttack' : 'hexDroneSupport';
        for (const t of this._turrets) if (t.hexTag === tag) t.alive = false;
    }

    spawnClone(player: any): void {
        // 分身不属于"炮台类词条"，不吃 turretBonus 加成——仅炮台/轨道炮台享受该被动。
        const c: any = {
            x: player.x + 80, y: player.y, r: player.radius,
            alive: true, _timer: 0, _life: 8, owner: player, kind: 'clone',
        };
        this._initSummonActor(c, player.spriteKey ?? `char_token_${player.charId}`, 82, '#d8a6ff', 205);
        c.update = (dt: number, g: GameManager) => {
            c._life -= dt; c._timer -= dt;
            if (c._life <= 0) { c.alive = false; return; }
            c.x += (player.x + 80 - c.x) * 0.05;
            c.y += (player.y - c.y) * 0.05;
            if (c._timer <= 0) {
                c._timer = 0.25;
                const target = g.getNearestEnemy(c.x, c.y);
                if (target) {
                    const [dx, dy] = Vec.normalize(target.x - c.x, target.y - c.y);
                    const dmg = player.getDamage(this) * 0.6;
                    c._aim = Math.atan2(dy, dx);
                    c._actorRequested = 'attack';
                    g.bullets.fire(c.x, c.y, dx, dy, dmg, {
                        color: '#aa66ff', r: 6, owner: 'clone', charKey: player.charId,
                    });
                }
            }
        };
        this._turrets.push(c);
        this._floatText.spawn(player.x, player.y - 50, '暗影分身！', '#aa66ff', 18, true);
        this._particles.hexActivate(player.x, player.y, '#aa66ff');
    }

    /**
     * 炮台军团(turret_army 词条)：持有≥3个"炮台类"词条(tags含'turret')时永久激活，
     * 之后新召唤的炮台数量×3、攻速×1.5（对齐 AugmentDB.ts 的 desc 描述）。
     * 之前的实现是数当前存活炮台实例数≥3，且只在装备瞬间生效一次性提升dmg×1.2——
     * 与描述完全不符（多数玩家装备时并没有3个存活炮台实例），已改为持久 flag。
     */
    checkTurretArmy(player: any): void {
        const turretAugCount = this._augMgr.active.filter(a => (a.tags?.indexOf('turret') ?? -1) >= 0).length;
        const wasActive = !!player.stats?._turretArmyActive;
        // 与 spawnTurret 的动态判定保持一致：≥1 即激活（炮台类词条只有'turret'一种）。
        const nowActive = turretAugCount >= 1;
        if (player.stats) player.stats._turretArmyActive = nowActive;
        if (nowActive && !wasActive) {
            this._floatText.spawn(CANVAS_W / 2, 200, '炮台军团激活！', '#4488ff', 22, true);
        }
    }

    // ── crowd control ────────────────────────────────────────

    slowEnemiesAround(x: number, y: number, radius: number, mult: number, duration: number): void {
        const r2 = radius * radius;
        for (const e of this._enemies) {
            if (!e.dead && (e.x - x) ** 2 + (e.y - y) ** 2 <= r2) {
                e.slowMult   = mult;
                e._slowTimer = duration;
            }
        }
    }

    freezeAllEnemies(duration: number): void {
        for (const e of this._enemies) {
            if (!e.dead) { e.slowMult = 0; e._slowTimer = duration; }
        }
        this._iceZones.push({ x: CANVAS_W / 2, y: CANVAS_H / 2, r: 9999, timer: duration });
        this._audio.playSfx('freeze');
    }

    slowAllEnemies(mult: number, duration: number): void {
        for (const e of this._enemies) {
            if (!e.dead) {
                e.slowMult   = Math.min(e.slowMult || 1, mult);
                e._slowTimer = Math.max(e._slowTimer || 0, duration);
            }
        }
    }

    attractEnemies(x: number, y: number, radius: number): void {
        const r2 = radius * radius;
        for (const e of this._enemies) {
            if (e.dead) continue;
            const dx = x - e.x, dy = y - e.y;
            if (dx * dx + dy * dy <= r2) {
                const dist = Math.hypot(dx, dy) || 1;
                e.knockbackX += (dx / dist) * 8;
                e.knockbackY += (dy / dist) * 8;
            }
        }
        this._particles.explode(x, y, '#cc44ff', radius * 0.4);
    }

    // ── area / aoe damage ────────────────────────────────────

    spawnIceZone(x: number, y: number, r: number, dur: number): void {
        this._iceZones.push({ x, y, r, timer: dur, duration: dur, field: true });
        const r2 = r * r;
        for (const e of this._enemies) {
            if (!e.dead && (e.x - x) ** 2 + (e.y - y) ** 2 <= r2) {
                e.frozen = Math.max(e.frozen ?? 0, 0.35);
                e.slowMult = Math.min(e.slowMult ?? 1, 0.35);
                e._slowTimer = Math.max(e._slowTimer ?? 0, 0.18);
            }
        }
    }

    spawnDeathZone(x: number, y: number, r: number, dur: number, dps: number): void {
        this._deathZones.push({ x, y, r, timer: dur, dps });
    }

    spawnVortex(player: any): void {
        const x = Math.random() * CANVAS_W;
        const y = Math.random() * PLAYFIELD_BOTTOM;
        const dmg = (player?.getDamage?.(this) ?? 10) * 0.2;
        this.spawnDeathZone(x, y, 80, 8, dmg);
        this._particles.explode(x, y, '#8844ff', 60);
    }

    /**
     * 黑洞引擎（black_hole 词条）：在当前敌人最密集处生成黑洞。
     * 黑洞存活 5 秒，每帧把吸附半径 160 内的敌人拉向中心，到期以玩家
     * 攻击×2×mult 在半径 140 内结算爆炸（可暴击，走 applyAttackDamage）。
     * 自驱动对象挂进 _turrets，与时空奇点能量球共用驱动/回收管线。
     * 场上没有存活敌人时返回 false（词条保持就绪，稍后重试）。
     */
    spawnAutoBlackHole(player: any, mult = 1): boolean {
        const c = this.getEnemyClusterPoint();
        if (!c) return false;
        const hole: any = {
            x: c.x, y: c.y, r: 22, alive: true, kind: 'blackhole',
            _t: 5, _pulse: 0, owner: player,
            update: (dt: number, g: any) => {
                hole._t -= dt;
                hole._pulse -= dt;
                if (hole._pulse <= 0) {
                    hole._pulse = 0.5;
                    g.particles?.hexActivate?.(hole.x, hole.y, '#cc44ff');
                }
                // 持续牵引：吸附半径 160 内敌人被拉向洞心（比例插值，近处更稳）
                for (const e of g.enemies || []) {
                    if (!e.alive || e.dead) continue;
                    const d = Math.hypot(e.x - hole.x, e.y - hole.y);
                    if (d >= 160 || d <= 4) continue;
                    const pull = Math.min(1, dt * 4);
                    e.x += (hole.x - e.x) * pull;
                    e.y += (hole.y - e.y) * pull;
                }
                if (hole._t > 0) return;
                hole.alive = false;
                const dmg = (player?.getDamage?.(g) ?? 0) * 2 * mult;
                g.particles?.explode?.(hole.x, hole.y, '#cc44ff', 140);
                g.screenShake?.shake?.(10, 0.35);
                g.audio?.playSfx?.('explode', 0.8);
                for (const e of g.enemies || []) {
                    if (!e.alive || e.dead) continue;
                    if (Math.hypot(e.x - hole.x, e.y - hole.y) >= 140
                        || !g.arenaLineClear(hole.x, hole.y, e.x, e.y)) continue;
                    if (player?.applyAttackDamage) player.applyAttackDamage(e, g, dmg);
                    else e.takeDamage(dmg, player, g);
                }
            },
        };
        this._turrets.push(hole);
        this._particles.explode(c.x, c.y, '#cc44ff', 50);
        return true;
    }

    damageAllEnemies(dmg: number): void {
        for (const e of this._enemies) {
            if (!e.dead) e.takeDamage(dmg, this._player, this);
        }
    }

    /**
     * boss精英(海克斯28)：立即削减当前 Boss 的生命上限百分比
     * （装备时调 0.10 = 切掉 10% 最大生命；场上没有 Boss 时静默跳过，
     * 后续入场的 Boss 由 spawnEnemy 处按持有状态压低 maxHp）。
     */
    cutBossHp(frac: number, player: any): void {
        const b = this._boss;
        if (!b?.alive || b.dead) return;
        b.takeDamage(b.maxHp * frac, player, this);
        this._floatText.spawn(b.x, b.y - 60, `生命上限 -${Math.round(frac * 100)}%`, '#ff5ad8', 18, true);
    }

    /**
     * 化气为剑(海克斯26)：召唤环绕飞剑。剑数 = 攻击力/10（四舍五入，1~16 把）
     * 并每帧按当前攻击力重算——攻速转化、商店攻击加成都会实时改变剑数。
     * 飞剑环绕主角旋转，碰撞到的敌人按 1.5×攻击力走完整命中链结算
     * （可暴击/可消耗洞察标记），对同一目标内置 0.5 秒命中冷却。
     */
    spawnQiSwords(player: any): void {
        if (this._turrets.some(t => t.kind === 'qiSwords' && t.alive)) return;
        const sw: any = {
            x: player.x, y: player.y, r: 10, alive: true, kind: 'qiSwords',
            _angle: 0, _cds: new Map<any, number>(), _pts: [] as [number, number][], owner: player,
        };
        sw.update = (dt: number, g: GameManager) => {
            // 卖出词条/主角死亡时自毁（stats.swordMode 由 onLevel 维护）
            if (!player.alive || !player.stats?.swordMode) { sw.alive = false; return; }
            const dmg = player.getDamage?.(g) ?? player.stats.damage ?? 0;
            const count = Math.max(1, Math.min(16, Math.round(dmg / 10)));
            sw._angle = (sw._angle + dt * 2.6) % (Math.PI * 2);
            sw._pts.length = 0;
            const orbitR = 90;
            for (let i = 0; i < count; i++) {
                const a = sw._angle + (i / count) * Math.PI * 2;
                sw._pts.push([player.x + Math.cos(a) * orbitR, player.y + Math.sin(a) * orbitR]);
            }
            // 命中冷却衰减（目标死亡/到点即清除）
            for (const [k, v] of sw._cds) {
                const nv = v - dt;
                if (nv <= 0 || !k.alive || k.dead) sw._cds.delete(k);
                else sw._cds.set(k, nv);
            }
            for (const [sx, sy] of sw._pts) {
                for (const e of (g.enemies || [])) {
                    if (!e.alive || e.dead || e.invisible || (((e as any).mechSkyT ?? 0) > 0) || sw._cds.has(e)) continue;
                    if (Vec.dist(e.x, e.y, sx, sy) > 14 + (e.radius ?? 12)) continue;
                    sw._cds.set(e, 0.5);
                    const hit = dmg * 1.5;
                    if (player.applyAttackDamage) player.applyAttackDamage(e, g, hit);
                    else e.takeDamage(hit, player, g);
                }
            }
            sw.x = player.x; sw.y = player.y;
        };
        this._turrets.push(sw);
        this._particles.hexActivate?.(player.x, player.y, '#ffe296');
    }

    despawnQiSwords(): void {
        for (const t of this._turrets) if (t.kind === 'qiSwords') t.alive = false;
    }

    /**
     * 保命分身(海克斯32)：血量低于10%时向鼠标方向丢出一个嘲讽假人分身。
     * 假人沿鼠标方向飞行约 0.35 秒后落定（2026-11-12 修正：旧版直接生成在
     * 离玩家最远的场地角落，常落在画面焦点之外），落定瞬间发出嘲讽（浮字+
     * 粒子）。
     * 2026-11-25 仇恨牵引实装：假人存续期间，敌人 AI 的目标参数整体替换为
     * 假人（见 _updatePlaying 的 e.update 调用）——近战转火围殴假人、远程
     * 照常瞄准开火（子弹命中判定在 BulletController），假人有血量可被击破，
     * 到期/破碎/玩家阵亡即失效。持续 6 秒；同一时间最多一个。
     * 冷却（30秒）由词条 onUpdate 维护。
     */
    spawnLifeClone(player: any): void {
        if (this._lifeClone?.alive) return;
        // 丢出方向 = 玩家→鼠标；无鼠标信息/鼠标压在身上时朝上方丢
        const m = this._input?.mouse;
        let [dx, dy] = m ? Vec.normalize(m.x - player.x, m.y - player.y) : [0, 0];
        if (dx === 0 && dy === 0) [dx, dy] = [0, -1];
        const sx = player.x, sy = player.y;
        const tx = clamp(sx + dx * 320, 30, CANVAS_W - 30);
        const ty = clamp(sy + dy * 320, 30, PLAYFIELD_BOTTOM - 30);
        // 假人血量：吃得住一轮围殴但不至无敌（玩家maxHp×1.5，下限300）
        const cloneHp = Math.max(300, Math.round((player.stats?.maxHp ?? 80) * 1.5));
        const clone: any = {
            x: sx, y: sy, r: 18, radius: 18, alive: true, kind: 'lifeClone',
            hp: cloneHp, maxHp: cloneHp,
            // 敌人 AI 以玩家同形接口使用假人（瞄准/攻击/技能判定）
            stats: {}, untargetable: false,
            moveX: 0, moveY: 0, lastMoveX: 0, lastMoveY: 0,
            _t: 6, _fly: 0.35, _sx: sx, _sy: sy, _tx: tx, _ty: ty, _taunted: false,
            owner: player,
            applyBuff() { /* 控制类减益对假人无意义，直接吞掉 */ },
            takeDamage(dmg: number, g: GameManager) {
                if (!clone.alive || clone._fly > 0) return;
                clone.hp -= dmg;
                if (clone.hp <= 0) {
                    clone.alive = false;
                    if (g._lifeClone === clone) g._lifeClone = null;
                    g._floatText?.spawn(clone.x, clone.y - 40, '假人破碎', '#b18cff', 15, true);
                    g._particles?.explode?.(clone.x, clone.y, '#b18cff', 60);
                    g._audio?.playSfx?.('hit', 0.5);
                }
            },
        };
        clone.update = (dt: number, g: GameManager) => {
            if (clone._fly > 0) {
                // 飞行段：起点→落点插值；落定瞬间发出嘲讽
                clone._fly -= dt;
                const t = 1 - Math.max(0, clone._fly) / 0.35;
                clone.x = clone._sx + (clone._tx - clone._sx) * t;
                clone.y = clone._sy + (clone._ty - clone._sy) * t;
                if (clone._fly <= 0 && !clone._taunted) {
                    clone._taunted = true;
                    g._floatText.spawn(clone.x, clone.y - 46, '嘲讽！', '#b18cff', 16, true);
                    g._particles.emit?.({ x: clone.x, y: clone.y, count: 10, color: '#b18cff',
                        speedMin: 60, speedMax: 200, lifeMin: 0.2, lifeMax: 0.4, glow: true });
                }
            }
            clone._t -= dt;
            if (clone._t <= 0 || !player.alive) {
                clone.alive = false;
                if (g._lifeClone === clone) g._lifeClone = null;
            }
        };
        this._lifeClone = clone;
        this._turrets.push(clone);
        this._floatText.spawn(player.x, player.y - 46, '保命分身！', '#b18cff', 16, true);
        this._particles.hexActivate?.(player.x, player.y, '#b18cff');
    }

    despawnLifeClone(): void {
        if (this._lifeClone) { this._lifeClone.alive = false; this._lifeClone = null; }
    }

    // ── 亡灵法师·莫提斯（mortis）：骸骨军团 + 灵魂收割 ──────

    /** 怪物死亡钩子（EnemyBase._die 调用）：骸骨军团复苏判定。 */
    tryRaiseSkeleton(e: any): void {
        const p = this._player;
        if (!p?.stats?.skeletonRaiser || !e || e.x === undefined) return;
        if (Vec.dist(e.x, e.y, p.x, p.y) > 600) return;
        const count = this._turrets.filter(t => t.kind === 'skeleton' && t.alive && !t._noCap).length;
        if (count >= 8) return;
        if (!Rng.chance(0.25)) return;
        spawnSkeletonServant(this, p, e.x, e.y, 25);
        this._particles.hexActivate?.(e.x, e.y, '#a8e06e');
    }

    /** 怪物死亡钩子：灵魂收割吸取1个灵魂（含仆从击杀）。
     *  （与既有 onEnemyKilled——经济掉落+词条分发——是两条独立钩子。） */
    onEnemySlain(e: any): void {
        // 深海恐惧死亡：常驻水柱随主人退场消散（多只 abyss 同场时等最后一只死）
        if (e?.bossKind === 'abyss' && this.state === 'testRoom' &&
            !this._enemies.some(x => x !== e && x.alive && (x as any).bossKind === 'abyss')) {
            this._dissolvePillars();
        }
        const p = this._player;
        if (!p?.stats?.soulHarvest) return;
        this.grantSoul(p);
    }

    /** 水柱消散：水花粒子反馈后清空（深海恐惧死亡时调用，清场走 clearTestField）。 */
    private _dissolvePillars(): void {
        if (!this._pillars.length) return;
        for (const z of this._pillars) {
            this._particles.enemyBurst(z.x, z.y, 'water', 26);
        }
        this._pillars = [];
        this._abyssStormShots = 0;
        if (this._boss?.bossKind === 'abyss') this._boss.abyssShieldMode = false;
    }

    /** 吸取1层灵魂（上限60），并按每满20层折算E冷却扁平缩减（-1秒/档）。 */
    grantSoul(p: any): void {
        const s = p.stats;
        if ((s._souls || 0) >= 60) return;
        s._souls = (s._souls || 0) + 1;
        s.eCdFlatReduction = Math.floor(Math.min(60, s._souls) / 20);
        if (s._souls % 10 === 0) {
            this._floatText.spawn?.(p.x, p.y - 40, `灵魂 ×${s._souls}`, '#a8e06e', 13, false);
        }
    }

    /** 头顶灵魂层数显示（_drawEntities 每帧调用）：跟随玩家逻辑根，只同步变化值。 */
    private _syncSoulHeadLabel(): void {
        const p = this._player;
        const show = this._inCombat() && !!p?.alive && !!p?.stats?.soulHarvest;
        if (!show) {
            if (this._soulLabelNode?.active) this._soulLabelNode.active = false;
            return;
        }
        if (!this._soulLabelNode) {
            this._soulLabelNode = new Node('SoulCount');
            this._soulLabelNode.setParent(this._gameLayer);
            const lbl = this._soulLabelNode.addComponent(Label);
            lbl.fontSize = 13;
            lbl.lineHeight = 18;
            lbl.color = new Color(168, 224, 110, 255);   // 与灵魂浮字同色 #a8e06e
            styleLabel(lbl);
            this._soulLabel = lbl;
        }
        this._soulLabelNode.active = true;
        const souls = Math.min(60, p.stats._souls || 0);
        if (souls !== this._soulLabelValue) {
            this._soulLabelValue = souls;
            this._soulLabel!.string = `灵魂 ${souls}/60`;
        }
        const [px, py] = this._toLocal(p.x, p.y);
        this._soulLabelNode.setPosition(Math.round(px), Math.round(py + 52), 0);
    }

    /** 骸骨仇恨牵引：500码内最近的骸骨仆从（无则返回 null，敌人照常追主角）。 */
    nearestSkeleton(x: number, y: number): any {
        let best: any = null, bd = 500;
        for (const t of this._turrets) {
            if (t.kind === 'skeleton' && t.alive) {
                const d = Math.hypot(t.x - x, t.y - y);
                if (d < bd) { bd = d; best = t; }
            }
        }
        return best;
    }

    /** 盗神·薇娅：窃取结果/赃技释放的反馈文案（技能名仍由 PlayerController 统一显示）。 */
    announceSteal(msg: string): void {
        // 长状态消息放在场地上方，和角色头顶的短技能名分区。
        this._floatText.spawn?.(CANVAS_W / 2, 156, msg, '#f0c04a', 14, false);
        this._audio?.playSfx?.('skill_q', 0.6);
    }

    /**
     * 滑稽猴彩蛋：拾取玩偶猴 → 写入档案并解锁隐藏成就「这不是真的我哟」。
     * 沙盒原则：测试房拾取只保留彩蛋浮字（掉落本身可验收），不写档案、
     * 不解锁成就（同 dropBossEquipment 的正式局守卫）。
     */
    onJokerDollPicked(x: number, y: number): void {
        this._floatText.spawn(x, Math.max(70, y - 30), '玩偶猴？这不是真的我哟……', '#ffd24d', 18, true);
        if (this.state !== 'playing') return;
        const unlocked = SaveSystem.recordJokerDoll();
        for (const a of unlocked) {
            this._floatText.spawn(CANVAS_W / 2, 180, `成就解锁：${a.icon} ${a.name}`, '#ffd655', 22, true);
            this._audio.playSfx('augment_pick', 0.9);
        }
    }

    /**
     * 宇宙法则(cosmos_law)：激活后5s内所有敌人变色（标记为"友方"），
     * 5s后统一对全场造成各自最大HP×60%的AoE伤害并还原颜色。
     * "互相攻击"部分在 hexblast-py 原版同样未实现互攻AI逻辑（仅变色+延迟AOE），
     * 此处对齐 hexblast-py 的行为，记为已知半成品限制。
     */
    activateCosmos(player: any): void {
        if (this._cosmosActive) return;
        this._cosmosActive = true;
        const savedColors: string[] = [];
        for (let i = 0; i < this._enemies.length; i++) {
            const e = this._enemies[i];
            if (!e.dead) { savedColors[i] = e.color; e.color = '#cc44ff'; }
        }
        this._floatText.spawn(CANVAS_W / 2, 200, '🌌 宇宙法则激活！', '#cc44ff', 28, true);
        this._shake.add(10, 500);
        // 5s 后爆炸结算
        setTimeout(() => {
            for (let i = 0; i < this._enemies.length; i++) {
                const e = this._enemies[i];
                if (!e.dead) {
                    if (savedColors[i]) e.color = savedColors[i];
                    e.takeDamage(e.maxHp * 0.6, player, this);
                }
            }
            this._cosmosActive = false;
            this._shake.add(18, 800);
            this._particles.explode(CANVAS_W / 2, CANVAS_H / 2, '#cc44ff', 200);
        }, 5000);
    }
    private _cosmosActive = false;
    /** 保命分身(海克斯32)：当前存活的分身引用（清场/到期/卖出时置空）。 */
    private _lifeClone: any = null;

    laserSweep(player: any): void {
        const dmg = player.getDamage(this) * 3;
        for (const e of this._enemies) {
            if (e.dead) continue;
            e.takeDamage(dmg, player, this);
            this._particles.hit(e.x, e.y, '#f8f');
        }
        this._shake.add(12, 400);
        this._hitStop.trigger(120);
    }

    triggerRandomAugment(player: any): void {
        const active = this._augMgr.active;
        if (!active.length) return;
        const aug = Rng.pick(active);
        if (aug.onKill) {
            const fake: any = { x: player.x, y: player.y, alive: false };
            aug.onKill(player, fake, 0, this);
        }
    }

    /** Module-level explosion helper (data/AugmentDB.spawnExplosion) exposed as game.spawnExplosion(). */
    spawnExplosion(player: any, x: number, y: number, dmg: number, radius: number): void {
        spawnExplosionHelper(player, x, y, dmg, radius, this);
    }

    /** Convenient pass-throughs for sub-systems ────────────── */

    get screenShake()  { return this._shake; }
    get hitStop()      { return this._hitStop; }
    get floatingText() { return this._floatText; }
    get particles()    { return this._particles; }
    get audio()        { return this._audio; }
    get economy()      { return this._economy; }
    get augManager()      { return this._augMgr; }
    /** Alias — some call sites use game.augmentManager instead of game.augManager. */
    get augmentManager()  { return this._augMgr; }

    /** 固定池节点只更新位置、尺寸及缓存贴图，不在逐帧路径创建节点。 */
    private _drawLootArt(id: string, x: number, y: number, age: number, life: number): void {
        const visual = dropVisual(id);
        const node = visual && this._lootPool?.acquire();
        if (!node || !visual) return;
        node.getComponent(UITransform)!.setContentSize(visual.size, visual.size);
        const sprite = node.getComponent(Sprite)!;
        applyArtSprite(sprite, visual.artKey);
        const alpha = life < 3 ? 170 + Math.round(85 * (0.5 + Math.sin(age * 9) * 0.5)) : 255;
        sprite.color = new Color(255, 255, 255, alpha);
        node.setScale(new Vec3(1, 1, 1));
        node.setPosition(Math.round(x), Math.round(y + Math.sin(age * 3.5) * 2), 0);
    }

    /** 即时入仓奖励短暂展示本体，不改变正式掉落/拾取时机。 */
    private _showLootReward(id: string, x: number, y: number): void {
        if (!dropVisual(id)) return;
        this._lootRewards.push({ id, x, y, until: this._visualTime + 2.4 });
        if (this._lootRewards.length > 8) this._lootRewards.shift();
    }

    /**
     * v4 第 10 节：章节 Boss 击杀必掉 1 件装备（拾取即入仓库永久保留）。
     * 防刷去重：未拥有的 affix×品质组合优先；全拥有后改掉核心币包（40 币）。
     * 仅正式局生效：测试房杀 Boss 不写正式存档（沙盒原则）。
     */
    dropBossEquipment(boss: EnemyBase): void {
        if (this.state !== 'playing') return;
        // 镜像军队 ×2 Boss 同波双杀只掉一件
        if (this._bossEquipDropWave === this._waveMgr.wave) return;
        this._bossEquipDropWave = this._waveMgr.wave;
        // boss.chapter 为图号 1~6（测试房 Boss 基准图）→ 投影到该图章 1 的全局章号
        const chapterId = Math.max(1, Math.min(TOTAL_CHAPTERS,
            (boss.chapter ? globalChapter(boss.chapter, 1) : this._chapter)));
        const owned = SaveSystem.ownedEquipmentKeys();
        // 后台 Boss 装备掉率：未掷中改发核心币包（图鉴集齐路径不变）
        if (!Rng.chance(GameConfig.get('bossEquipChance'))) {
            SaveSystem.addCoreCoins(40);
            this._showLootReward('core_coin', boss.x, boss.y);
            this._floatText.spawn(CANVAS_W / 2, 240, '战利品溜走了 → 核心币 ×40', '#ffd655', 18, true);
            this._audio.playSfx('augment_pick');
            return;
        }
        // v3「X-剑刃模组」（图5 Boss 专属被动）：解锁第 6 词缀「高频刃」
        const equip = rollEquipmentDrop(chapterId, owned, Math.random,
            SaveSystem.hasBossUnique('xblade_mod'));
        if (equip) {
            SaveSystem.addEquipment(equip);
            this._showLootReward(`equip_${equip.affix}`, boss.x, boss.y);
            this._floatText.spawn(CANVAS_W / 2, 240,
                `战利品入仓：${equipmentLabel(equip)}（仓库出售可得核心币）`,
                '#ffd655', 18, true);
        } else {
            SaveSystem.addCoreCoins(40);
            this._showLootReward('core_coin', boss.x, boss.y);
            this._floatText.spawn(CANVAS_W / 2, 240, '装备图鉴集齐 → 核心币 ×40', '#ffd655', 18, true);
        }
        this._audio.playSfx('augment_pick');
    }

    /** 章节金币乘率（v5 30 档曲线 1.0~1.75）× 难度金币系数（金币不再吃 statMult）。 */
    get goldDropMult(): number {
        return tunedGoldStage(this._chapter)
            * difficultyGoldMult(this._difficulty?.id);
    }

    /** v3「掠夺者图腾」（图1 Boss 专属被动）：小兵金币掉落 +5%。 */
    get gruntGoldMult(): number {
        return SaveSystem.hasBossUnique('unsc_totem') ? 1.05 : 1;
    }

    // ── v3 掉落改版：材料 / 局内道具 / Boss 专属 ────────────────

    /**
     * 局末结算：剩余金币按 200:1 兑换核心币（不足 1 枚按 1 枚，有剩余金即保底）。
     * 一局只结算一次（通关/阵亡共用；_goldSettled 防重入）。
     */
    private _settleGoldCoins(): number {
        if (this._goldSettled) return this._coinsEarned;
        this._goldSettled = true;
        // 方案D 点金手Lv3「黄金之手」：局末兑换比改善为 X:1
        const rate = (this._player as any)?.stats?.perkSettleRate > 0
            ? (this._player as any).stats.perkSettleRate : GameConfig.get('settleGoldRate');
        this._coinsEarned = settleGoldToCoreCoins(
            this._economy.gold, rate, GameConfig.get('settleMinCoin'));
        if (this._coinsEarned > 0) SaveSystem.addCoreCoins(this._coinsEarned);
        return this._coinsEarned;
    }

    /**
     * 敌人死亡的 v3 掉落判定（EnemyBase._die 调用；一次击杀材料/道具各最多 1 件）。
     * 档位：grunt / elite / miniboss / boss；Boss 档走专属掉落（25% + 软保底 + 按件去重）。
     */
    rollDropsFor(enemy: EnemyBase, tier: DropTier): void {
        if (this.state !== 'playing') return; // 沙盒原则：测试房不掉 v3 物品
        const luck = (this._dropLuckTimer > 0 ? 2 : 1) * GameConfig.get('materialDropMult');
        const mapId = mapOf(this._chapter);
        // ── Boss 专属（仅正式局图末 Boss；chapter 即图号） ──
        if (tier === 'boss') {
            const bossId = `ch${Math.min(6, Math.max(1, enemy.chapter || mapId))}`;
            const owned = SaveSystem.bossUniqueSet();
            const roll = rollBossUnique(bossId, owned, SaveSystem.pityOf(bossId),
                GameConfig.get('bossUniqueChance'), Math.round(GameConfig.get('bossPityMax')), Math.random);
            SaveSystem.setPity(bossId, roll.nextPity);
            if (roll.def) {
                this._grantBossUnique(roll.def, enemy);
            } else if (roll.fallback) {
                // 全拥有转保底包：该图图域材料 ×2 + 核心币 ×40
                SaveSystem.addMaterial(MAP_MATERIAL_IDS[mapId - 1], 2);
                SaveSystem.addCoreCoins(40);
                this._showLootReward('core_coin', enemy.x, enemy.y);
                this._showLootReward(MAP_MATERIAL_IDS[mapId - 1], enemy.x + 44, enemy.y);
                this._floatText.spawn(CANVAS_W / 2, 210, '专属已集齐 → 保底包（材料×2 + 核心币×40）', '#ffd655', 16, true);
            }
            return; // Boss 不再吃通用材料/道具
        }
        // ── 材料 ──
        const mat = rollMaterialFor(tier, mapId, enemy.type, {
            eliteBonus: SaveSystem.hasBossUnique('abyss_eye') ? 0.1 : 0, // 深渊之瞳
            luckMult: luck, rand: Math.random,
        });
        if (mat) {
            const def = materialDef(mat);
            this._economy.spawnDrop(enemy.x, enemy.y, 0, `mat:${mat}`);
            this._floatText.spawn(enemy.x, enemy.y - 46, `掉落材料：${def?.name ?? mat}`, '#7fe3ff', 13, false);
            return; // 材料与道具互斥：一次掉落只出一件，视觉不打架
        }
        // ── 局内道具（掘金客的金虫琥珀在截获分支特判，这里跳过） ──
        if (enemy.type === 'gold_scavenger') return;
        const use = rollConsumableFor(tier, enemy.type, this._dropLuckTimer > 0 ? 2 : 1, Math.random);
        if (use) this._economy.spawnDrop(enemy.x, enemy.y, 0, `use:${use.id}`);
    }

    /** Boss 专属入档：永久记录 + 消耗型充能 + 中央浮字。 */
    private _grantBossUnique(def: BossUniqueDef, enemy: EnemyBase): void {
        SaveSystem.addBossUnique(def.id);
        this._showLootReward(def.id, enemy.x + 44, enemy.y);
        if (def.charge) SaveSystem.addMaterial(def.charge, 1);
        this._floatText.spawn(CANVAS_W / 2, 240, `专属入仓：${def.name}`, '#ffb84d', 20, true);
        this._particles.hexActivate(enemy.x, enemy.y, '#ffb84d');
        this._audio.playSfx('augment_pick');
    }

    /** Economy 拾取转发：mat: 材料 / use: 道具 / relic: 收藏品。 */
    onSpecialDropPicked(kind: string, x: number, y: number): void {
        if (kind.startsWith('mat:')) {
            const id = kind.slice(4);
            SaveSystem.addMaterial(id, 1);
            const def = materialDef(id);
            this._floatText.spawn(x, y - 20, `入库：${def?.name ?? id}`, '#7fe3ff', 14, false);
            return;
        }
        if (kind.startsWith('relic:')) {
            const id = kind.slice(6);
            if (id === 'amber_bug') {
                SaveSystem.addRelic('amber_bug', 1);
                this._economy.addGold(6);
                this._floatText.spawn(x, y - 20, '金虫琥珀！截获金币翻倍 +6', '#ffd75a', 15, true);
            }
            return;
        }
        if (kind.startsWith('use:')) {
            const def = consumableDef(kind.slice(4));
            if (def) this._applyConsumable(def, x, y);
        }
    }

    /** 局内道具效果分发（34 条；数值与 DropDB.CONSUMABLES 同源）。 */
    private _applyConsumable(def: ConsumableDef, x: number, y: number): void {
        const p: any = this._player;
        const name = (c: string, big = false) =>
            this._floatText.spawn(x, y - (big ? 52 : 34), `${def.name}·${c}`, '#c9a6ff', big ? 17 : 14, big);
        switch (def.effect) {
            case 'shield':  p.shield += (def.id === 'turtle_shell' ? 30 : 25); name('护盾+' + (def.id === 'turtle_shell' ? 30 : 25)); break;
            case 'heal':    p.heal(p.stats.maxHp * (def.value ?? 0.08)); name(`回复${Math.round((def.value ?? 0.08) * 100)}%`); break;
            case 'dmgUp':   p.applyBuff('drop_dmg', def.value ?? 60, { dmgMult: 1.15 }); name('伤害+15% 60s'); break;
            case 'atkSpdUp':p.applyBuff('drop_as', def.value ?? 60, { atkSpd: 1.10 }); name('攻速+10% 60s'); break;
            case 'speedUp': p.applyBuff('drop_sp', def.value ?? 60, { speed: 1.08 }); name('移速+8% 60s'); break;
            case 'armorUp': p.applyBuff('drop_ar', 60, { armorFlat: def.id === 'stone_heart' ? 15 : 10 }); name('护甲+' + (def.id === 'stone_heart' ? 15 : 10) + ' 60s'); break;
            case 'strongSlowHit': p.applyBuff('drop_slowhit_s', 3, {}); p.stats.dropStrongSlow = true; name('攻击强减速 3s'); break;
            case 'slowHit': p.applyBuff('drop_slowhit', 60, {}); p.stats.dropSlow = true; name('攻击减速 60s'); break;
            case 'acidHit': p.applyBuff('drop_acid', 60, {}); p.stats.dropAcid = true; name('酸蚀附武 60s'); break;
            case 'poisonHit': p.applyBuff('drop_poison', 60, {}); p.stats.dropPoison = true; name('剧毒附武 60s'); break;
            case 'killSplash': p.applyBuff('drop_splash', 60, {}); p.stats.dropKillSplash = true; name('击杀溅射 60s'); break;
            case 'wingman': this.spawnTurret(p, 0.5, true, 20); name('僚机协战 20s'); break;
            case 'turret':  this.spawnTurret(p, 0.4, false, 10); name('哨戒炮 10s'); break;
            case 'decoy':   this.spawnTurret(p, 0.05, false, 5, 'decoy', 200); name('诱饵假人 5s'); break; // 2026-11-09 用户调整：离玩家稍远处生成（鼠标方向200码），不再贴身跟随
            case 'pull': {
                const target = this._enemies
                    .filter((e: any) => e.alive && (e.isElite || e.isBoss))
                    .sort((a: any, b: any) => Vec.dist(a.x, a.y, p.x, p.y) - Vec.dist(b.x, b.y, p.x, p.y))[0];
                if (target) {
                    target.x = p.x + 90; target.y = p.y;
                    target.stunned = Math.max(target.stunned ?? 0, 0.5);
                    this._particles.hit?.(target.x, target.y, '#ffaa66');
                    name('锁链拉拽！', true);
                }
                break;
            }
            case 'reflect': p.applyBuff('drop_reflect', 5, {}); name('棱镜·弹幕反弹 5s', true); break;
            case 'guaranteedCrit': p.stats.dropCritShots = (p.stats.dropCritShots ?? 0) + 3; name('必暴 ×3'); break;
            case 'powerShot': p.stats.dropPowerShot = 2; name('下一击 ×2'); break;
            case 'bombShot': p.stats.dropBombShot = true; name('下一击范围爆炸'); break;
            case 'resetCd': p.resetCooldowns?.(); name('Q/E/R 冷却归零', true); break;
            case 'skillRune': p.reduceCooldownsPercent?.(0.2); name('当前冷却 -20%'); break;
            case 'massStun': {
                const dur = def.id === 'ink_sac' ? 3 : 1.5;
                for (const e of this._enemies) {
                    if (!e.alive) continue;
                    if (def.id === 'ink_sac' && Vec.dist(e.x, e.y, p.x, p.y) > 300) continue;
                    if (def.id === 'knell_tongue' && e.isBoss) continue;
                    e.stunned = Math.max(e.stunned ?? 0, dur);
                }
                name(def.id === 'ink_sac' ? '墨汁弥漫 3s' : '葬钟响起 1.5s', true);
                break;
            }
            case 'freezeBurst': {
                for (const e of this._enemies) {
                    if (e.alive && Vec.dist(e.x, e.y, p.x, p.y) <= 260) e.frozen = Math.max(e.frozen ?? 0, 1);
                }
                this._particles.hit?.(p.x, p.y, '#a8ecff');
                name('深寒冻结 1s');
                break;
            }
            case 'chainLightning': {
                let dmg = p.getDamage(this) * 0.5;
                const targets = this._enemies
                    .filter((e: any) => e.alive)
                    .sort((a: any, b: any) => Vec.dist(a.x, a.y, p.x, p.y) - Vec.dist(b.x, b.y, p.x, p.y))
                    .slice(0, 3);
                for (const t of targets) {
                    t.takeDamage(dmg, p, this);
                    this._particles.hit?.(t.x, t.y, '#7df4ff');
                }
                name(`连锁闪电 ×${targets.length}`);
                break;
            }
            case 'blastImmune': p.stats.dropBlastImmune = true; name('本局免疫爆炸', true); break;
            case 'collideImmune': p.applyBuff('drop_phase', 60, {}); name('60s 内免疫一次受击'); break;
            case 'riskAtkSpd': p.applyBuff('drop_risk', 60, { atkSpd: 1.08, takenMult: 1.05 }); name('攻速+8%·易伤+5% 60s'); break;
            case 'dice': p.diceBuffs?.(Math.random); name('混沌骰子·命运已掷', true); break;
            case 'luckUp': this._dropLuckTimer = 60; name('掉率翻倍 60s', true); break;
            case 'goldBag': this._economy.addGold(def.value ?? 40); name(`+${def.value ?? 40} 金币`); break;
            case 'cursedGold': {
                this._economy.addGold(def.value ?? 150);
                for (let i = 0; i < 6; i++) {
                    const a = i * Math.PI / 3;
                    this.spawnEnemy('grunt',
                        clamp(p.x + Math.cos(a) * 320, 40, CANVAS_W - 40),
                        clamp(p.y + Math.sin(a) * 320, 40, PLAYFIELD_BOTTOM - 40));
                }
                this._floatText.spawn(CANVAS_W / 2, 260, '诅咒金币袋：+150 金币 · 伏击来袭！', '#ff6b6b', 19, true);
                break;
            }
            case 'cloakShard': {
                SaveSystem.addRelic('cloak_shard', 1);
                const n = SaveSystem.relicCount('cloak_shard');
                if (n >= 5) {
                    // 5 碎片合成充能：下局开局隐身 5 秒
                    SaveSystem.addMaterial('core_stealth', 1);
                    this._floatText.spawn(x, y - 40, '暗影斗篷铸成！下局开局隐身 5 秒', '#b48cff', 17, true);
                } else {
                    this._floatText.spawn(x, y - 34, `暗影斗篷碎片 ${n}/5`, '#b48cff', 13, false);
                }
                break;
            }
            default: break;
        }
    }

    /** v3「澜镜棱壳」：反弹敌方子弹（BulletController 命中玩家前调用；true=已反弹）。 */
    tryReflectBullet(b: any): boolean {
        const p: any = this._player;
        if (!p?.alive || !p.hasBuff?.('drop_reflect')) return false;
        const shooter = this._enemies
            .filter((e: any) => e.alive)
            .sort((a: any, c: any) => Vec.dist(a.x, a.y, b.x, b.y) - Vec.dist(c.x, c.y, b.x, b.y))[0];
        if (shooter) {
            shooter.takeDamage(b.damage, p, this);
            this._particles.hit?.(b.x, b.y, '#8eeaff');
            this._floatText.spawn(b.x, b.y - 14, '反弹！', '#8eeaff', 13, true);
        }
        return true;
    }

    /** v3「焚芯余烬」：击杀溅射（EnemyBase._die 末尾调用，玩家持有 buff 时）。 */
    dropKillSplash(enemy: EnemyBase): void {
        const p: any = this._player;
        if (!p?.hasBuff?.('drop_splash')) return;
        spawnExplosionHelper(p, enemy.x, enemy.y, p.getDamage(this) * 0.25, 70, this);
    }

    // ── 测试房：海克斯授予面板支持 ─────────────────────────

    /** 测试房：点击卡片循环 未持有→Lv1→Lv2→Lv3→卸下（force 绕过一次性/解锁限制）。
     *  功能性海克斯无卸下循环：升档优先，满档后叠加新实例（无上限，可反复叠加）。 */
    grantTestAugment(hexId: string): void {
        const def = AUGMENT_DB.find(a => a.id === hexId);
        if (def?.category === '功能') {
            this._augMgr.equip({ id: hexId } as AugDef, this._player, this, { force: true });
            return;
        }
        const existing = this._augMgr.ownedOf(hexId);
        if (existing) {
            if ((existing.level ?? 1) >= 3) this._augMgr.unequip(hexId, this._player, this);
            else this._augMgr.equip({ id: hexId } as AugDef, this._player, this, { force: true });
        } else {
            this._augMgr.equip({ id: hexId } as AugDef, this._player, this, { force: true });
        }
    }

    /** 测试房：当前持有列表（技能+功能，授予面板高亮用）。 */
    getTestAugments(): AugDef[] {
        return this._augMgr.all();
    }
    get bullets()         { return this._bullets; }
    /** Alias — some call sites use game.bulletPool instead of game.bullets. */
    get bulletPool()       { return this._bullets; }
    /** Shim so BossController's game.enemyBullets?.push({...}) forwards into the pooled bullet system. */
    get enemyBullets() {
        return {
            push: (b: any) => this._bullets.spawn({
                x: b.x, y: b.y, vx: b.vx, vy: b.vy,
                damage: b.damage, radius: b.radius ?? 6,
                color: b.color ?? '#ff8844', owner: 'enemy',
                isEnemyBullet: true, homing: b.homing ?? false,
                lifeTime: b.life ?? 3,
                enemyFx: b.enemyFx, hitSource: b.hitSource,
                pierceShield: b.pierceShield ?? false,
                dot: b.dot,
                bounceLeft: b.bounceLeft ?? 0,
                bounceExplode: b.bounceExplode ?? false,
                explodeOnExpire: b.explodeOnExpire ?? false,
                explodeRadius: b.explodeRadius,
                explodeColor: b.explodeColor,
                srcBossTag: b.srcBossTag,
            }),
        };
    }
    /** 清除带来源标记的在场敌弹（Boss 升空"直接消失"时带走自己的弹幕）。 */
    clearTaggedEnemyBullets(tag: string): void {
        this._bullets.clearTaggedEnemyBullets(tag);
    }
    get turrets()      { return this._turrets; }
    get input()        { return this._input; }
    get enemies()      { return this._enemies as readonly EnemyBase[]; }
    get player()       { return this._player; }
    /** 正式章节的事件统计；测试房不绑定。 */
    achievementTracker?: AchievementTracker;
    private _achievementSaveAt = 0;

    private _persistAchievementProgress(): void {
        if (!this.achievementTracker?.active || this.state === 'testRoom') return;
        const fresh = SaveSystem.recordAchievementStats(this.achievementTracker.stats);
        this.achievementTracker.dirty = false;
        this._newAchievements.push(...fresh.map(a => `${a.icon} ${a.name}`));
        for (const a of fresh) this._floatText.spawn(CANVAS_W / 2, 180, `成就解锁：${a.name}`, '#ffd655', 22, true);
    }
    get runId()        { return this._runId; }
    get wave()         { return this._waveMgr.wave; }
    get chapter()      { return this._chapter; }

    // ── shop item applicator ──────────────────────────────────

    private _applyShopItem(item: ShopItem) {
        const p = this._player;
        switch (item.effect) {
            case 'heal':   p.heal(item.value ?? 30); break;
            case 'maxhp':  p.maxHp += (item.value ?? 20); p.hp += (item.value ?? 20); break;
            case 'shield': p.maxShield += (item.value ?? 20); p.shield = p.maxShield; break;
            case 'speed':  p.moveSpeed *= 1 + (item.value ?? 0.1); break;
            case 'damage': p.damageMulti *= 1 + (item.value ?? 0.15); break;
            case 'augment':
                const opts = this._augMgr.shopOptions(3, Math.max(1, this._waveMgr.templateWave()));
                // 商店与强化选择都是全屏模态层。两者同时 active 时，创建顺序较早
                // 的强化卡会透过商店半透明底板显示，形成“售罄后商店突然透明”的
                // 视觉穿帮。购买神秘强化时暂停商店，选完再原样恢复售罄状态。
                this._shopUI.hide();
                this._augUI.show(opts, this._buildAugShopCtx(() => { this._shopUI.resume(); }));
                break;
        }
    }

    // ── boss ref ──────────────────────────────────────────────
    private _boss?: BossController;
}
