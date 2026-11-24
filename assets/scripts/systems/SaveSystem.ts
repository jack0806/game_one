// ============================================================
//  SaveSystem.ts — 多槽位玩家存档 + 成就系统
// ============================================================
// 跨局持久化玩家数据(总局数/累计击杀/最远进度/最高连击等)，存于
// Cocos 的 sys.localStorage(web 为浏览器 localStorage，原生平台为
// 本地文件，API 一致)。提供 3 个独立存档槽：首页「进入游戏」先选槽，
// 之后大厅/成就墙/局末统计都读写当前选中槽。
import { sys } from 'cc';
import { equipmentKey, EQUIP_AFFIXES } from '../data/EquipmentDB';
import { MATERIALS } from '../data/DropDB';
import { TOTAL_CHAPTERS } from '../data/LevelIndex';
import { ACHIEVEMENTS, AchievementDef, AchievementStats, freshAchievementStats, LEGACY_ACHIEVEMENTS } from '../data/AchievementDB';
export { ACHIEVEMENTS } from '../data/AchievementDB';
export type { AchievementDef } from '../data/AchievementDB';
import { AchievementAdmin, CustomAchievementSpec } from './AchievementAdmin';

/** 一局结束时的汇总数据（由 GameManager 在死亡/通关时填写）。 */
export interface RunSummary {
    charId: string;        // 本局使用的角色
    chapter: number;       // 最远到达章节(1-based)
    wave: number;          // 最远到达波次
    kills: number;         // 本局击杀
    bossKills: number;     // 本局大首领击杀（仅图末章 Boss）
    /** v5：本局精英击杀（elite_grunt，含图池刷出的）。 */
    eliteKills?: number;
    /** v5：本局小首领击杀（暗影猎手 + MINI_BOSSES 全族）。 */
    miniBossKills?: number;
    /** v5.1：本局「逆命者」击杀——大Boss倒下瞬间玩家存活且HP<10%。 */
    clutchKills?: number;
    /** v5.1：本局「速杀艺术」击杀——大Boss登场到倒下不足阈值秒数。 */
    fastBossKills?: number;
    /** v5.1：本局掘金客截获数（出生5秒内击杀）。 */
    scavengerGrabs?: number;
    /** v5.1：「完美防线」——本局通关且全程未被实际命中（护盾抵挡亦算受伤）。 */
    flawlessWin?: boolean;
    /** v5.1：「一毛不拔」——本局通关且海克斯商店零金币消费（含付费刷新）。 */
    noSpendWin?: boolean;
    /** v5.1：本局持有海克斯实例的最高档位（Lv3 满档触发「一力破万法」）。 */
    maxAugLevel?: number;
    goldEarned: number;    // 本局累计获得金币(含已花费)
    maxCombo: number;      // 本局最高连击
    augmentCount: number;  // 本局装备的强化数
    achievementStats?: AchievementStats;
    won: boolean;          // 是否通关本章
}

/** 玩家档案（localStorage 持久化的全部字段）。 */
export interface PlayerProfile {
    version: number;
    /** 事件统计独立版本；原 achievements ID 完整保留。 */
    achievementStats?: AchievementStats;
    /** 档案创建时间戳(ms)；旧档无此字段时按 0 处理，首次记录时补齐。 */
    createdAt: number;
    /** 最近一次写入时间戳(ms)，存档选择页显示「最后游玩」。 */
    updatedAt: number;
    totalRuns: number;         // 完成局数
    totalWins: number;         // 通关局数
    totalKills: number;        // 累计击杀
    bossKills: number;         // 累计大首领击杀（仅图末章 Boss）
    /** v5：累计精英击杀（elite_grunt，含图池刷出的；旧档缺省 0）。 */
    eliteKills: number;
    /** v5：累计小首领击杀（暗影猎手 + MINI_BOSSES 全族；旧档缺省 0）。 */
    miniBossKills: number;
    /** v5.1：累计「逆命者」击杀——大Boss倒下瞬间玩家存活且HP<10%（旧档缺省 0）。 */
    clutchKills?: number;
    /** v5.1：累计「速杀艺术」击杀——大Boss登场到倒下不足阈值秒数（旧档缺省 0）。 */
    fastBossKills?: number;
    /** v5.1：单局最多掘金客截获数（出生5秒内击杀；旧档缺省 0）。 */
    bestScavengerGrabs?: number;
    /** v5.1：无伤通关局数（全程未被实际命中且通关；旧档缺省 0）。 */
    flawlessWins?: number;
    /** v5.1：海克斯商店零消费通关局数（旧档缺省 0）。 */
    noSpendWins?: number;
    /** v5.1：历史单局海克斯最高档位（旧档缺省 0）。 */
    bestAugLevel?: number;
    /** v3：仓库材料库存（materialId → 数量；旧档缺省空）。 */
    materials?: Record<string, number>;
    /** 2026-11-24 海克斯商店「兑换·第6格」：不屈徽记+熔火核心各1换永久第6技能格（一次性）。 */
    augSlotExchanged?: boolean;
    /** v3：Boss 专属收藏记录（已拥有即该件绝版；消耗型的充能另记 materials）。 */
    bossUniques?: string[];
    /** v3：Boss 专属软保底计数（bossId → 连续未掉次数）。 */
    bossPity?: Record<string, number>;
    /** v3：收藏品计数（金虫琥珀 / 暗影斗篷碎片等）。 */
    relics?: Record<string, number>;
    bestChapter: number;       // 最远章节(1-based)
    bestWave: number;
    totalGoldEarned: number;   // 累计获得金币
    bestCombo: number;         // 历史最高连击
    bestAugmentCount: number;  // 单局最多强化数
    bestKillsInRun: number;    // 单局最多击杀
    charsPlayed: string[];     // 使用过的角色id
    achievements: string[];    // 已解锁成就id
    /** v4：核心币余额（通关结算金币折算 20% 封顶 80；元进度货币）。 */
    coreCoins: number;
    /** v5：已通关的最高全局章号（1~30；解锁链=chaptersCleared+1，第 1 章恒解锁）。 */
    chaptersCleared: number;
    /** v4：装备仓库（跨局永久；uid/affix/quality，见 data/EquipmentDB.ts）。 */
    equipments: any[];
    /** v4：出战装备格（3 格，存装备 uid；空位为 null）。 */
    equipLoadout: (string | null)[];
    /** v4：旧档一次性迁移标记（六章连打时代的 bestWave → 章节解锁链）。 */
    migratedV4?: boolean;
    /** 滑稽猴彩蛋：已拾取的玩偶猴数量（≥1 解锁隐藏成就「这不是真的我哟」）。 */
    jokerDolls: number;
    /** v5：大厅商店「下一局生效」战备补给——开局金币（开局入账后清零；旧档缺省 0）。 */
    shopStartGold?: number;
    /** v5：大厅商店「下一局生效」战备补给——开局海克斯连抽次数（开局消费后清零）。 */
    shopStartDraws?: number;
    /** v5：大厅商店「下一局生效」战备补给——开局护盾值（开局挂上后清零）。 */
    shopStartShield?: number;
}

/** 存档槽概览（存档选择页渲染用；exists=false 即空槽）。 */
export interface SaveSlotSummary {
    /** 槽位下标(0-based)，显示时 +1。 */
    slot: number;
    exists: boolean;
    profile: PlayerProfile | null;
}


/**
 * 自建成就的进度来源白名单：全部是 PlayerProfile 已有统计字段，
 * 不为自建成就改战斗内核（与任务线挑战星同一原则）。
 */
export const ACHIEVEMENT_STAT_FIELDS: { key: string; label: string; read: (p: PlayerProfile) => number }[] = [
    { key: 'totalRuns',         label: '累计局数',     read: p => p.totalRuns },
    { key: 'totalWins',         label: '通关局数',     read: p => p.totalWins },
    { key: 'totalKills',        label: '累计击杀',     read: p => p.totalKills },
    { key: 'bossKills',         label: '累计大首领击杀', read: p => p.bossKills },
    { key: 'eliteKills',        label: '累计精英击杀', read: p => p.eliteKills ?? 0 },
    { key: 'miniBossKills',     label: '累计小首领击杀', read: p => p.miniBossKills ?? 0 },
    { key: 'chaptersCleared',   label: '已通关章号',   read: p => p.chaptersCleared ?? 0 },
    { key: 'bestWave',          label: '最远波次',     read: p => p.bestWave ?? 0 },
    { key: 'totalGoldEarned',   label: '累计金币',     read: p => p.totalGoldEarned ?? 0 },
    { key: 'bestCombo',         label: '最高连击',     read: p => p.bestCombo ?? 0 },
    { key: 'bestAugmentCount',  label: '单局最多强化', read: p => p.bestAugmentCount ?? 0 },
    { key: 'bestKillsInRun',    label: '单局最多击杀', read: p => p.bestKillsInRun ?? 0 },
    { key: 'charsPlayedCount',  label: '使用过英雄数', read: p => p.charsPlayed.length },
    { key: 'coreCoins',         label: '核心币余额',   read: p => p.coreCoins ?? 0 },
    { key: 'equipmentsCount',   label: '仓库装备数',   read: p => p.equipments.length },
    { key: 'jokerDolls',        label: '玩偶猴数',     read: p => p.jokerDolls ?? 0 },
    { key: 'clutchKills',       label: '濒死反杀数',   read: p => p.clutchKills ?? 0 },
    { key: 'fastBossKills',     label: '速杀Boss数',   read: p => p.fastBossKills ?? 0 },
    { key: 'bestScavengerGrabs', label: '单局最多截获', read: p => p.bestScavengerGrabs ?? 0 },
    { key: 'flawlessWins',      label: '无伤通关局数', read: p => p.flawlessWins ?? 0 },
    { key: 'noSpendWins',       label: '零消费通关局数', read: p => p.noSpendWins ?? 0 },
    { key: 'bestAugLevel',      label: '海克斯最高档位', read: p => p.bestAugLevel ?? 0 },
];

/**
 * 合并后台成就管理后的生效成就全集（成就墙展示与局末判定共用）：
 * 静态表套用 overrides（过滤下架）+ 自建成就。后台改动即改即生效。
 */
export function buildMergedAchievements(): AchievementDef[] {
    const out: AchievementDef[] = [];
    const overrides = AchievementAdmin.overrides();
    for (const base of ACHIEVEMENTS) {
        const o = overrides[base.id];
        if (o?.retired) continue;
        out.push({
            ...base,
            name: o?.name ?? base.name,
            desc: o?.desc ?? base.desc,
            goal: o?.goal ?? base.goal,
            rarity: (o?.rarity ?? base.rarity) as AchievementDef['rarity'],
            category: o?.category ?? base.category,
            reward: o?.reward ?? base.reward,
            rewardCoins: o?.rewardCoins ?? base.rewardCoins,
            hidden: o?.hidden ?? base.hidden,
        });
    }
    for (const c of AchievementAdmin.custom()) {
        out.push(customToDef(c));
    }
    return out;
}

/** 自建成就规格 → 运行时成就定义（进度读白名单统计字段，非法字段恒 0）。 */
function customToDef(c: CustomAchievementSpec): AchievementDef {
    const field = ACHIEVEMENT_STAT_FIELDS.find(f => f.key === c.statField);
    const read = field?.read;
    return {
        id: c.id,
        name: c.name,
        desc: c.desc,
        icon: '🛠️',
        artKey: 'summon',
        rarity: c.rarity,
        category: c.category ?? c.rarity,
        reward: c.reward,
        rewardCoins: c.rewardCoins,
        hidden: c.hidden,
        goal: c.goal,
        progress: read ?? (() => 0),
    };
}

function freshProfile(): PlayerProfile {
    return {
        version: 2, achievementStats: freshAchievementStats(),
        createdAt: 0, updatedAt: 0,
        totalRuns: 0, totalWins: 0, totalKills: 0, bossKills: 0,
        eliteKills: 0, miniBossKills: 0,
        bestChapter: 0, bestWave: 0, totalGoldEarned: 0,
        bestCombo: 0, bestAugmentCount: 0, bestKillsInRun: 0,
        charsPlayed: [], achievements: [],
        coreCoins: 0, chaptersCleared: 0,
        equipments: [], equipLoadout: [null, null, null],
        materials: {}, bossUniques: [], bossPity: {}, relics: {},
        migratedV4: true, jokerDolls: 0,
        shopStartGold: 0, shopStartDraws: 0, shopStartShield: 0,
    };
}

/** 从 localStorage 原文解析档案；损坏/不存在时返回 null（区别于空白新档）。 */
function parseProfileRaw(raw: string | null): PlayerProfile | null {
    if (!raw) return null;
    try {
        const data = JSON.parse(raw);
        if (data && typeof data === 'object') {
            const p = Object.assign(freshProfile(), data);
            const saved = data.achievementStats;
            const stats = Object.assign(freshAchievementStats(), saved && typeof saved === 'object' ? saved : {});
            stats.values = Object.assign({}, stats.values);
            for (const key of ['equipmentKeys', 'equippedAffixes', 'hexIds', 'winsByHero', 'hardBossHeroes', 'hardBossMaps', 'buildWins']) {
                // Creator网页构建的loose展开不支持Set；显式Array.from保留原始条目。
                const items = Array.isArray(stats[key]) ? stats[key] : [];
                stats[key] = Array.from(new Set(items.filter(item =>
                    key === 'hardBossMaps' ? typeof item === 'number' && item >= 1 && item <= 6 : typeof item === 'string')));
            }
            for (const e of p.equipments ?? []) {
                const key = equipmentKey(e);
                if (stats.equipmentKeys.indexOf(key) < 0) stats.equipmentKeys.push(key);
            }
            p.achievementStats = stats;
            p.achievements = Array.isArray(data.achievements)
                ? Array.from(new Set(data.achievements.filter(id => typeof id === 'string'))) : [];
            return p;
        }
    } catch (_e) { /* 存档损坏按空槽处理，不中断游戏 */ }
    return null;
}

export class SaveSystem {
    /** 存档槽数量（首页进入游戏后任选其一）。 */
    static readonly SLOT_COUNT = 3;
    /** 旧单档案时代的存储 key；仅在迁移时读取，不再写入。 */
    private static readonly LEGACY_KEY = 'hexblast_profile_v1';
    /** 槽位存储 key 前缀，实际 key 为 `${BASE}${槽位号1-based}`。 */
    private static readonly KEY_BASE = 'hexblast_slot_v1_';
    private static _slot = 0;
    private static _cache: PlayerProfile | null = null;
    // 2026-10-30 改动点：原 onSlotSaved 镜像同步回调（存档服务器上传用）已随登录体系移除。

    /** 槽位实际使用的 localStorage key。 */
    static slotKey(slot: number): string {
        return this.KEY_BASE + (slot + 1);
    }

    /** 当前选中的槽位(0-based)。未选择过时默认 0 号槽。 */
    static currentSlot(): number {
        return this._slot;
    }

    /** 切换当前槽位：换槽即清内存缓存，后续 load/save/recordRun 都作用于新槽。 */
    static selectSlot(slot: number): void {
        const s = Math.min(Math.max(0, Math.floor(slot)), this.SLOT_COUNT - 1);
        if (s === this._slot) { this._cache = null; return; }
        this._slot = s;
        this._cache = null;
    }

    /** 全部槽位概览（存档选择页用）；只读存储，不动当前槽与缓存。 */
    static listSlots(): SaveSlotSummary[] {
        const out: SaveSlotSummary[] = [];
        for (let i = 0; i < this.SLOT_COUNT; i++) {
            let p: PlayerProfile | null = null;
            try {
                p = parseProfileRaw(sys.localStorage.getItem(this.slotKey(i)));
            } catch (_e) { p = null; }
            out.push({ slot: i, exists: !!p, profile: p });
        }
        return out;
    }

    /** 删除槽位存档（存档选择页两步确认后调用）。当前槽被删则缓存一并失效。 */
    static deleteSlot(slot: number): void {
        try { sys.localStorage.removeItem(this.slotKey(slot)); } catch (_e) { /* 忽略 */ }
        if (slot === this._slot) this._cache = null;
    }

    /**
     * 导出全部槽位为存档码（UTF-8 安全的 base64 JSON）。
     * 用途：跨浏览器/换设备迁移存档（localStorage 按浏览器+地址隔离，
     * 换环境后贴入存档码即可恢复——单机版的"账号"）。
     */
    static exportSaveCode(): string {
        const slots: (PlayerProfile | null)[] = [];
        for (let i = 0; i < this.SLOT_COUNT; i++) {
            try { slots.push(parseProfileRaw(sys.localStorage.getItem(this.slotKey(i)))); }
            catch (_e) { slots.push(null); }
        }
        const json = JSON.stringify({ v: 1, exportedAt: Date.now(), slots });
        const bytes = new TextEncoder().encode(json);
        let bin = '';
        for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
        return btoa(bin);
    }

    /** 导入存档码：覆盖全部槽位并清缓存；格式非法返回 false（不动现有存档）。 */
    static importSaveCode(code: string): boolean {
        try {
            const bin = atob(code.trim());
            const bytes = new Uint8Array(bin.length);
            for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
            const data = JSON.parse(new TextDecoder().decode(bytes));
            if (!data || data.v !== 1 || !Array.isArray(data.slots)) return false;
            for (let i = 0; i < this.SLOT_COUNT; i++) {
                const p = data.slots[i] ? parseProfileRaw(JSON.stringify(data.slots[i])) : null;
                if (p) sys.localStorage.setItem(this.slotKey(i), JSON.stringify(p));
                else sys.localStorage.removeItem(this.slotKey(i));
            }
            this._cache = null;
            return true;
        } catch (_e) { return false; }
    }

    /**
     * 旧单档案（hexblast_profile_v1）一次性迁移到 1 号槽：
     * 仅当旧 key 存在且所有槽位都为空时执行，避免覆盖任何新档。
     * GameManager 启动时调用；幂等，迁移失败（损坏旧档）静默跳过。
     */
    static migrateLegacyProfile(): void {
        try {
            const raw = sys.localStorage.getItem(this.LEGACY_KEY);
            if (!raw) return;
            for (let i = 0; i < this.SLOT_COUNT; i++) {
                if (sys.localStorage.getItem(this.slotKey(i))) return;
            }
            const p = parseProfileRaw(raw);
            if (p) sys.localStorage.setItem(this.slotKey(0), JSON.stringify(p));
        } catch (_e) { /* 旧档损坏时跳过迁移 */ }
    }

    /** 读取当前槽档案（带内存缓存；localStorage 损坏/不存在时回退空白档案）。 */
    static load(): PlayerProfile {
        if (this._cache) return this._cache;
        let p: PlayerProfile;
        try {
            p = parseProfileRaw(sys.localStorage.getItem(this.slotKey(this._slot))) ?? freshProfile();
        } catch (_e) { p = freshProfile(); }
        // v4 一次性迁移：六章连打时代（全局波次 5/章）的老档按 bestWave 折算
        // 章节解锁链，避免老玩家进度清零。新档 bestWave=0 折算结果为 0，
        // 迁移后置标记不再重复执行（新制通关走 recordChapterCleared）。
        if (!p.migratedV4) {
            p.migratedV4 = true;
            const legacyCleared = Math.min(6, Math.floor((p.bestWave ?? 0) / 5));
            if (legacyCleared > (p.chaptersCleared ?? 0)) p.chaptersCleared = legacyCleared;
        }
        // v5 一次性迁移（提案 3.1 规则 B，2026-10-09 定稿）：v4 的 6 章制档
        // 折算进 30 节点链——旧"通关第 N 章"打过图 N 的大 Boss ≈ 新"图 N 全通"，
        // 即全局 N×5。v4 迁移先跑，产出旧语义 1~6 后再统一放大。
        if ((p.version ?? 1) < 2) {
            p.version = 2;
            const oldCleared = Math.min(6, Math.max(0, p.chaptersCleared ?? 0));
            const oldBest = Math.min(6, Math.max(0, p.bestChapter ?? 0));
            p.chaptersCleared = Math.min(TOTAL_CHAPTERS, oldCleared * 5);
            p.bestChapter = Math.min(TOTAL_CHAPTERS, Math.max(oldBest * 5, p.chaptersCleared));
            try { sys.localStorage.setItem(this.slotKey(this._slot), JSON.stringify(p)); } catch (_e) { /* 存储失败下次再迁 */ }
        }
        // v5.1 进度自愈（2026-10-19）：v5 语义下"能进入第 k 章"必然意味着
        // "已通关第 k-1 章"（章节解锁链 = chaptersCleared + 1），因此
        // chaptersCleared ≥ bestChapter - 1 是硬下界。老档/历史版本写入造成的
        // 通关链丢失（如存档卡显示"最远 图4-5"而战区页 0/30 全锁）在此对齐，
        // 幂等且立即落盘。
        const floorCleared = Math.max(0, (p.bestChapter ?? 0) - 1);
        if ((p.chaptersCleared ?? 0) < floorCleared) {
            p.chaptersCleared = Math.min(TOTAL_CHAPTERS, floorCleared);
            try { sys.localStorage.setItem(this.slotKey(this._slot), JSON.stringify(p)); } catch (_e) { /* 下次 load 再修 */ }
        }
        this._cache = p;
        return p;
    }

    static save(): void {
        if (!this._cache) return;
        this._cache.updatedAt = Date.now();
        if (!this._cache.createdAt) this._cache.createdAt = this._cache.updatedAt;
        try {
            sys.localStorage.setItem(this.slotKey(this._slot), JSON.stringify(this._cache));
        } catch (_e) { /* 隐私模式/存储满时静默失败 */ }
        // 2026-10-30 改动点：原「存档服务器镜像同步」（onSlotSaved → AccountService.uploadSlot）
        // 已移除——跨设备同步交由 Steam 云存档，本地槽文件即云同步单元。
    }

    // 2026-10-30 改动点：原 exportSlot / importSlot（账号登录后逐槽合并用）已随存档服务器移除。

    /** 局末记录一局数据，返回本次新解锁的成就列表（供浮字/弹提示）。 */
    static recordRun(run: RunSummary): AchievementDef[] {
        const p = this.load();
        if (run.achievementStats) this.mergeAchievementStats(run.achievementStats);
        p.totalRuns++;
        if (run.won) p.totalWins++;
        p.totalKills    += run.kills;
        p.bossKills     += run.bossKills;
        p.eliteKills    = (p.eliteKills ?? 0) + (run.eliteKills ?? 0);
        p.miniBossKills = (p.miniBossKills ?? 0) + (run.miniBossKills ?? 0);
        p.clutchKills   = (p.clutchKills ?? 0) + (run.clutchKills ?? 0);
        p.fastBossKills = (p.fastBossKills ?? 0) + (run.fastBossKills ?? 0);
        if ((run.scavengerGrabs ?? 0) > (p.bestScavengerGrabs ?? 0)) p.bestScavengerGrabs = run.scavengerGrabs;
        if (run.flawlessWin) p.flawlessWins  = (p.flawlessWins ?? 0) + 1;
        if (run.noSpendWin)  p.noSpendWins   = (p.noSpendWins ?? 0) + 1;
        if ((run.maxAugLevel ?? 0) > (p.bestAugLevel ?? 0)) p.bestAugLevel = run.maxAugLevel;
        p.totalGoldEarned += run.goldEarned;
        if (run.chapter > p.bestChapter) p.bestChapter = run.chapter;
        if (run.wave     > p.bestWave)   p.bestWave   = run.wave;
        if (run.maxCombo > p.bestCombo)  p.bestCombo  = run.maxCombo;
        if (run.augmentCount > p.bestAugmentCount) p.bestAugmentCount = run.augmentCount;
        if (run.kills    > p.bestKillsInRun) p.bestKillsInRun = run.kills;
        if (run.charId && p.charsPlayed.indexOf(run.charId) < 0) p.charsPlayed.push(run.charId);
        const unlocked = this.checkAchievements();
        this.save();
        return unlocked;
    }

    /**
     * 检查全部成就，把新达成的 id 写入档案并返回成就定义列表。
     * 判定走合并列表（含后台覆盖/自建）；核心币类奖励（rewardCoins）
     * 在解锁同帧入档，天然防重复发放。
     */
    static checkAchievements(): AchievementDef[] {
        const p = this.load();
        const fresh: AchievementDef[] = [];
        const all = buildMergedAchievements();
        // 元成就迭代到稳定，仍通过原始ID防止重复领奖。
        for (let pass = 0; pass <= all.length; pass++) {
            const before = p.achievements.length;
            for (const a of all) {
                if (p.achievements.indexOf(a.id) < 0 && a.progress(p) >= a.goal) {
                    p.achievements.push(a.id);
                    if (a.rewardCoins && a.rewardCoins > 0) p.coreCoins += a.rewardCoins;
                    fresh.push(a);
                }
            }
            if (p.achievements.length === before) break;
        }
        return fresh;
    }

    static mergeAchievementStats(incoming: AchievementStats): void {
        const p = this.load();
        const out = p.achievementStats ?? (p.achievementStats = freshAchievementStats());
        for (const key of Object.keys(incoming.values)) {
            const value = incoming.values[key];
            if (Number.isFinite(value)) out.values[key] = Math.max(out.values[key] ?? 0, value);
        }
        for (const key of ['equipmentKeys', 'equippedAffixes', 'hexIds', 'winsByHero', 'hardBossHeroes', 'hardBossMaps', 'buildWins']) {
            out[key] = Array.from(new Set(out[key].concat(incoming[key])));
        }
    }

    static recordAchievementStats(stats: AchievementStats): AchievementDef[] {
        this.mergeAchievementStats(stats);
        const fresh = this.checkAchievements();
        this.save();
        return fresh;
    }

    /** 退出现役的已解锁旧成就作为历史荣誉展示，不进入160分母或再次发奖。 */
    static legacyAchievements(): AchievementDef[] {
        const active = new Set(ACHIEVEMENTS.map(a => a.id));
        const p = this.load();
        return LEGACY_ACHIEVEMENTS.filter(a => !active.has(a.id) && p.achievements.indexOf(a.id) >= 0)
            .map(a => ({ ...a, category: '历史荣誉', icon: '★', reward: '旧版已领取', goal: 1, progress: () => 1 }));
    }

    /** 生效成就全集（后台覆盖/下架/自建已合并）；成就墙页与后台管理共用。 */
    static allAchievements(): AchievementDef[] {
        return buildMergedAchievements();
    }

    /**
     * 滑稽猴彩蛋：拾取一只玩偶猴（正式局内即时调用，不等人局末结算）。
     * 返回本次新解锁的成就（供浮字提示）。测试房拾取在 GameManager
     * 层被 playing 守卫拦截，不会走到这里（沙盒不写档案）。
     */
    static recordJokerDoll(): AchievementDef[] {
        const p = this.load();
        p.jokerDolls = (p.jokerDolls ?? 0) + 1;
        const fresh = this.checkAchievements();
        this.save();
        return fresh;
    }

    // ── v4：核心币与章节解锁链（《关卡设计-15波.md》2.2 / 9.1） ──

    /** 核心币入账（通关结算折算，20% 封顶 80/局）。 */
    static addCoreCoins(amount: number): void {
        if (amount <= 0) return;
        const p = this.load();
        p.coreCoins += Math.round(amount);
        this.save();
    }

    /** 当前核心币余额。 */
    static coreCoins(): number {
        return this.load().coreCoins ?? 0;
    }

    /** 大厅商店扣款（余额不足返回 false 且不扣）。 */
    static spendCoreCoins(amount: number): boolean {
        if (amount <= 0) return true;
        const p = this.load();
        if ((p.coreCoins ?? 0) < amount) return false;
        p.coreCoins -= amount;
        this.save();
        return true;
    }

    /** 大厅商店：累加「下一局生效」战备补给（可重复购买，开局叠加）。 */
    static addShopSupply(gold = 0, draws = 0, shield = 0): void {
        if (gold <= 0 && draws <= 0 && shield <= 0) return;
        const p = this.load();
        p.shopStartGold   = (p.shopStartGold ?? 0) + Math.max(0, Math.round(gold));
        p.shopStartDraws  = (p.shopStartDraws ?? 0) + Math.max(0, Math.round(draws));
        p.shopStartShield = (p.shopStartShield ?? 0) + Math.max(0, Math.round(shield));
        this.save();
    }

    /** 大厅商店补给当前累计值（商店页展示"待生效"用）。 */
    static shopSupply(): { gold: number; draws: number; shield: number } {
        const p = this.load();
        return {
            gold: p.shopStartGold ?? 0,
            draws: p.shopStartDraws ?? 0,
            shield: p.shopStartShield ?? 0,
        };
    }

    /** 开局一次性消费全部战备补给并清零（只对购买后的下一局生效）。 */
    static consumeShopSupply(): { gold: number; draws: number; shield: number } {
        const p = this.load();
        const out = {
            gold: p.shopStartGold ?? 0,
            draws: p.shopStartDraws ?? 0,
            shield: p.shopStartShield ?? 0,
        };
        if (out.gold || out.draws || out.shield) {
            p.shopStartGold = 0; p.shopStartDraws = 0; p.shopStartShield = 0;
            this.save();
        }
        return out;
    }

    /** 记录通关全局章号（解锁链：通关第 k 节点解锁第 k+1 节点）。 */
    static recordChapterCleared(chapterId: number): void {
        const p = this.load();
        if (chapterId > (p.chaptersCleared ?? 0)) {
            p.chaptersCleared = chapterId;
            this.save();
        }
    }

    /** 已解锁的节点数（第 1 章恒解锁；1~30 线性链）。 */
    static unlockedChapterCount(): number {
        return Math.min(TOTAL_CHAPTERS, (this.load().chaptersCleared ?? 0) + 1);
    }

    // ── v4：装备仓库（《关卡设计-15波.md》第 10 节） ──

    /** 装备入仓（拾取即永久保留）；自动填入第一个空装备格。 */
    static addEquipment(equip: any): void {
        const p = this.load();
        p.equipments.push(equip);
        const stats = p.achievementStats ?? (p.achievementStats = freshAchievementStats());
        const key = equipmentKey(equip);
        if (stats.equipmentKeys.indexOf(key) < 0) stats.equipmentKeys.push(key);
        stats.values[91] = 1;
        const slot = p.equipLoadout.findIndex(s => s === null || s === undefined);
        if (slot >= 0) p.equipLoadout[slot] = equip.uid;
        this.save();
    }

    /** 设置出战装备格（uid 为 null 即卸下该格）。 */
    static setEquipSlot(slot: number, uid: string | null): void {
        const p = this.load();
        if (!p.equipLoadout || p.equipLoadout.length < 3) p.equipLoadout = [null, null, null];
        const i = Math.max(0, Math.min(2, Math.floor(slot)));
        // 卸下/换装时清掉其他格里的同 uid（一件装备只占一格）
        if (uid != null) p.equipLoadout = p.equipLoadout.map(s => (s === uid ? null : s));
        p.equipLoadout[i] = uid;
        this.save();
    }

    /** 当前出战装备（按 3 格配置解析；未配置时自动取仓库前 3 件兜底）。 */
    static equippedItems(): any[] {
        const p = this.load();
        const byUid = new Map((p.equipments ?? []).map(e => [e.uid, e]));
        const loadout = (p.equipLoadout ?? [null, null, null]);
        let picked = loadout.map(uid => (uid != null ? byUid.get(uid) : undefined)).filter(Boolean);
        // 显式空格保持空装，保证挑战条件与实际配装一致。
        return picked;
    }

    /** 局内卖出：从仓库与装备格移除（永久失去）。 */
    static removeEquipment(uid: string): void {
        const p = this.load();
        p.equipments = (p.equipments ?? []).filter(e => e.uid !== uid);
        p.equipLoadout = (p.equipLoadout ?? [null, null, null]).map(s => (s === uid ? null : s));
        this.save();
    }

    /** 已拥有装备的去重键集合（掉落表"未拥有优先"用）。 */
    static ownedEquipmentKeys(): Set<string> {
        return new Set((this.load().equipments ?? []).map(e => equipmentKey(e)));
    }

    // ── v3 掉落改版：材料 / Boss 专属 / 软保底 / 收藏品 ──────────

    /** 材料库存数（无此材料返回 0）。 */
    static materialCount(id: string): number {
        return this.load().materials?.[id] ?? 0;
    }

    /** 材料入仓（负数不会扣到 0 以下）。 */
    static addMaterial(id: string, n = 1): void {
        const p = this.load();
        p.materials = p.materials ?? {};
        p.materials[id] = Math.max(0, (p.materials[id] ?? 0) + n);
        this.save();
    }

    /** 消耗 n 个材料（不足返回 false 且不扣）。 */
    static consumeMaterial(id: string, n = 1): boolean {
        const p = this.load();
        if ((p.materials?.[id] ?? 0) < n) return false;
        p.materials[id] -= n;
        this.save();
        return true;
    }

    /** 「兑换·第6格」是否已兑换过（一次性，跨局永久）。 */
    static isAugSlotExchanged(): boolean {
        return this.load().augSlotExchanged === true;
    }

    /**
     * 兑换第 6 技能格：消耗 不屈徽记(core_revive)+熔火核心(core_reforge) 各 1。
     * 任一不足则整体不扣（先扣的回滚）；成功即永久记录，二次调用恒 false。
     */
    static exchangeAugSlot(): boolean {
        if (this.load().augSlotExchanged) return false;
        if (!this.consumeMaterial('core_revive', 1)) return false;
        if (!this.consumeMaterial('core_reforge', 1)) {
            this.addMaterial('core_revive', 1); // 熔火核心不足：回滚已扣的不屈徽记
            return false;
        }
        const p = this.load();
        p.augSlotExchanged = true;
        this.save();
        return true;
    }

    /** 仅置「战术扩容」兑换标志（兑换台配方路径：材料已由 recipeConsume 统一扣除）。 */
    static markAugSlotExchanged(): void {
        const p = this.load();
        p.augSlotExchanged = true;
        this.save();
    }

    /** 单件/批量出售材料：按 DropDB 售价折核心币，返回本次所得核心币。 */
    static sellMaterial(id: string, n = 1): number {
        const def = MATERIALS.find(m => m.id === id);
        if (!def || def.sell <= 0) return 0;
        const have = this.materialCount(id);
        const sell = Math.min(n, have);
        if (sell <= 0) return 0;
        this.addMaterial(id, -sell);
        const coins = def.sell * sell;
        this.addCoreCoins(coins);
        return coins;
    }

    /** 一键出售全部可售材料，返回所得核心币总数。 */
    static sellAllMaterials(): number {
        let total = 0;
        for (const def of MATERIALS) {
            if (def.sell > 0) total += this.sellMaterial(def.id, this.materialCount(def.id));
        }
        return total;
    }

    /** 是否已拥有某件 Boss 专属（已拥有即该件绝版）。 */
    static hasBossUnique(id: string): boolean {
        return (this.load().bossUniques ?? []).indexOf(id) >= 0;
    }

    /** Boss 专属入档（永久记录，消耗型的充能另行写入 materials）。 */
    static addBossUnique(id: string): void {
        const p = this.load();
        p.bossUniques = p.bossUniques ?? [];
        if (p.bossUniques.indexOf(id) < 0) p.bossUniques.push(id);
        this.save();
    }

    /** 已拥有的 Boss 专属全集（掉落去重池用）。 */
    static bossUniqueSet(): Set<string> {
        return new Set(this.load().bossUniques ?? []);
    }

    /** 某 Boss 的专属软保底计数（连续未掉次数）。 */
    static pityOf(bossId: string): number {
        return this.load().bossPity?.[bossId] ?? 0;
    }

    /** 回写软保底计数。 */
    static setPity(bossId: string, n: number): void {
        const p = this.load();
        p.bossPity = p.bossPity ?? {};
        p.bossPity[bossId] = Math.max(0, Math.floor(n));
        this.save();
    }

    /** 收藏品计数（金虫琥珀 / 暗影斗篷碎片等）。 */
    static addRelic(id: string, n = 1): void {
        const p = this.load();
        p.relics = p.relics ?? {};
        p.relics[id] = (p.relics[id] ?? 0) + n;
        this.save();
    }

    static relicCount(id: string): number {
        return this.load().relics?.[id] ?? 0;
    }

    /**
     * 仓库重铸（熔火核心/万用重铸配方共用）：随机换成不同词缀、品质保留。
     * 不检查充能（调用方先 consumeMaterial('core_reforge')）。
     */
    static rerollEquipment(uid: string): any | null {
        const p = this.load();
        const eq = (p.equipments ?? []).find(e => e.uid === uid);
        if (!eq) return null;
        const pool = EQUIP_AFFIXES.filter(a => a.id !== eq.affix);
        const next = pool[Math.floor(Math.random() * pool.length)];
        eq.affix = next.id;
        this.save();
        return eq;
    }

    /** 已解锁成就的进度/解锁状态视图（成就墙渲染用）。 */
    static isUnlocked(a: AchievementDef): boolean {
        return this.load().achievements.indexOf(a.id) >= 0;
    }

    /** 清空内存缓存（下次 load 重新读存储）——测试与手动删档用。 */
    static resetCache(): void { this._cache = null; }
}
