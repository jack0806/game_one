// ============================================================
//  AugmentManager.ts — 海克斯管理器（等级/定价/卖出）
// ============================================================
// 2026-09-14 按用户《海克斯.docx》重做：
//  · 格子：初始 5 个（文档：任务可解锁到 8，暂未实现任务钩子）；
//    功能性海克斯不占这 5 格（独立 functional 列表），且可无限叠加购买
//    ——优先升级未满档实例，全部满档后重复购买 = 叠加新实例，效果独立叠乘；
//  · 等级：同一海克斯再次获得即升 1 档（Lv.1→2→3），升档不占新格子；
//  · 一次性海克斯（15/17）每局只能选择一次：生效即消耗、不占格子，
//    本局商店不再刷出（16/18 为持久型，正常升档占格）；
//  · 定价：基准价 × 同稀有度购买次数溢价（银/金 +10%/次，彩 +100%/次）；
//  · 卖出：卸下词条回收购买价 75%（退款经 GameManager 走 Economy）。
import { AUGMENT_DB, AugmentDef, HexRarity, rarityForLevel, ELEMENT_HEX_IDS } from '../data/AugmentDB';
import { Rng } from '../core/MathUtils';
import { GameConfig } from '../data/GameConfig';

/** 稀有度出售溢价：银/金每买 1 张该稀有度涨价 10%，彩涨 100%。 */
const SURGE_RATE: Record<HexRarity, number> = { silver: 0.10, gold: 0.10, prismatic: 1.0 };

export class AugmentManager {
    /** 技能/持久型海克斯（占 maxSlots 格）。 */
    active: AugmentDef[]   = [];
    /** 功能性海克斯：不占 5 格的独立持有列表（可升档/卖出，数量无上限）。 */
    functional: AugmentDef[] = [];
    /** 文档：角色初始 5 个海克斯待开发格子。 */
    maxSlots: number       = 5;
    /** 海克斯15 进阶蓝图：下一个新获得的海克斯 +1 档（消费后清零）。 */
    nextLevelBonus         = 0;
    /** 进阶蓝图(hex15·2026-11-25 重做)：购后本局买入的银/金档三档技能卡直升彩档。 */
    blueprintPromote       = false;
    /**
     * 每英雄专属强化池（2026-11-25）：白名单外的卡不进刷新池。
     * null = 不过滤（默认全池）；由 GameManager 开局按 HeroAugPool 注入。
     */
    heroPoolFilter: string[] | null = null;
    /** 本局各稀有度已购张数（定价溢价用）。 */
    boughtPerRarity: Record<string, number> = { silver: 0, gold: 0, prismatic: 0 };
    /** 本局已选用过的一次性海克斯 id（只能选择一次，商店不再刷出）。 */
    private _oneShotUsed: Set<string> = new Set();
    /** 再来一次·强化版(hex29)：本次强化选择页剩余的免费刷新次数（每次开启重置为5）。 */
    freeRefreshes = 0;
    /** 合理避税(hex30)：刷新费用乘区（0.5 = 费用减半）。 */
    refreshCostMult = 1;
    /** v3「无限核」充能：开局换来的额外免费刷新次数（开局消费一次即清零）。 */
    freeRefreshBonus = 0;
    /** v3「变异图谱」被动：金色海克斯权重乘区（1.03；未拥有为 1）。 */
    goldWeightMult = 1;
    /** 本局累计刷新总次数（付费 / hex29 免费 / 战备包免费都计入）：
     *  刷新金彩保底回升用——刷得越多，刷新出的金/彩权重越高。 */
    totalRefreshes = 0;
    /** 固定强化：已收过 +5% 附加费的海克斯 id（同一强化无论固定几次只收一次）。 */
    private _pinCharged: Set<string> = new Set();
    /** 固定强化的货架卡实例：跨波次保留，下次开页占前几张，直到购买或手动取消。 */
    pinnedCards: AugmentDef[] = [];

    /**
     * 固定强化（商店卡片"固定"按钮）：刷新与后续波次开页都保留该卡，代价是
     * 定价 +5%。附加费按海克斯 id 只收一次——反复固定/后续波次再固定同一强化
     * 都不叠加；固定状态跨波次保存在 pinnedCards，直到购买（equip 自动解除）
     * 或手动取消（unpinCard）。
     */
    pinCard(card: AugmentDef): void {
        if (!this.pinnedCards.some(p => p.id === card.id)) this.pinnedCards.push(card);
        if (this._pinCharged.has(card.id)) return;
        this._pinCharged.add(card.id);
        // 附加费率后台可调（pinFeeRate，默认 5%）
        card._price = Math.round((card._price ?? 0) * (1 + GameConfig.get('pinFeeRate')));
    }

    /** 取消固定：解除跨波保留（已收的 +5% 附加费不退，防固定↔取消刷价）。 */
    unpinCard(id: string): void {
        const i = this.pinnedCards.findIndex(p => p.id === id);
        if (i >= 0) this.pinnedCards.splice(i, 1);
    }

    /** 全部持有（技能 + 功能），展示/统计/事件分发用。 */
    all(): AugmentDef[] {
        return this.active.concat(this.functional);
    }

    /** 按 id 查两份持有列表中的实例。 */
    ownedOf(id: string): AugmentDef | undefined {
        return this.active.find(a => a.id === id) ?? this.functional.find(a => a.id === id);
    }

    /**
     * 元素暴击（hex19）解锁条件（2026-11-09 改版）：持有任意 4 种元素海克斯
     * （风/火/土/水/雷/冰/光/暗 八选四，任意档位、技能格或功能格均可），
     * 不再要求特定四张全齐。
     */
    elementSetComplete(): boolean {
        return ELEMENT_HEX_IDS.filter(id => !!this.ownedOf(id)).length >= 4;
    }

    // ── 定价 ──────────────────────────────────────────────

    /**
     * 当前买下这张卡的价格（按档位稀有度基准价 × 同稀有度累计溢价；
     * 卖出回收 75%）。后台 augPriceMult 为定价总乘区。
     */
    priceOf(def: AugmentDef, level = 1): number {
        const rarity = rarityForLevel(def, level);
        const base = def.prices[Math.min(def.prices.length, Math.max(1, level)) - 1];
        const surge = 1 + SURGE_RATE[rarity] * (this.boughtPerRarity[rarity] || 0);
        return Math.round(base * surge * GameConfig.get('augPriceMult'));
    }

    /** 记一次成功购买（涨价与回收价都以实付为准）。 */
    recordPurchase(rarity: HexRarity, paid: number): void {
        this.boughtPerRarity[rarity] = (this.boughtPerRarity[rarity] || 0) + 1;
    }

    /** 记一次刷新（付费与免费都算）：累计次数驱动刷新金/彩权重回升。 */
    recordRefresh(): void {
        this.totalRefreshes++;
    }

    /** 卖出回收价 = 实付 × 回收率（默认 75%，后台 augSellRate 可调）。 */
    sellValue(inst: AugmentDef): number {
        return Math.round((inst.paid ?? 0) * GameConfig.get('augSellRate'));
    }

    // ── 生成选项 ──────────────────────────────────────────

    /**
     * 当前波次的三档稀有度权重（商店页"出现率"标注与 rollOptions 共用）。
     * 2026-10-20 玩家调整：金银彩占比随波次显著上升——开局约 银83/金17/彩0，
     * W10 约 银63/金30/彩7，末段（W15）约 银52/金37/彩12（luck=1；
     * 后台 augRarityLuck 仍可整体加成金彩）。
     */
    rarityWeights(wave: number): Record<HexRarity, number> {
        const silver = Math.max(48, 78 - wave * 2);
        const gold = Math.min(34, 14 + wave * 1.4) * GameConfig.get('augRarityLuck')
            * (this.goldWeightMult ?? 1);   // v3「变异图谱」：金色出现率被动 ×1.03
        const prismatic = Math.min(12, Math.max(0, wave - 3) * 0.9) * GameConfig.get('augRarityLuck');
        // 加成砍掉/加上的权重回填银色，保持三档总量近似不变（luck=1 即原值）
        return { silver: silver + (Math.min(34, 14 + wave * 1.4) - gold) + (Math.min(12, Math.max(0, wave - 3) * 0.9) - prismatic), gold, prismatic };
    }

    /**
     * 刷新后的三档稀有度权重：起步金色砍到基础的 40%、彩色压到 ≤1%
     * （被砍掉的部分回填银色）——刷新只能概率出金色，极小概率出彩色。
     * 2026-11-18 玩家二改：回升不以基础货架为上限——本局累计刷新总次数
     * （整个关卡跨波次累计，付费/免费都算）把三档权重从折扣起点线性推向
     * 固定目标 银33/金33/彩34，刷满 refreshRecoverCount 次后三档均分，
     * 之后保持不变（再刷不涨也不降）。
     */
    refreshRarityWeights(wave: number): Record<HexRarity, number> {
        const base = this.rarityWeights(wave);
        // 折扣起点：金=基础×0.4、彩≤1，被砍部分回填银色（总量与基础一致）
        const startGold = base.gold * 0.4;
        const startPrism = Math.min(1, base.prismatic * 0.25);
        const start = {
            silver: base.silver + (base.gold - startGold) + (base.prismatic - startPrism),
            gold: startGold,
            prismatic: startPrism,
        };
        // 回升目标（玩家定稿 2026-11-18）：三档均分 银33/金33/彩34
        const t = Math.min(1, this.totalRefreshes / GameConfig.get('refreshRecoverCount'));
        const to = (a: number, b: number) => a + (b - a) * t;
        return {
            silver: to(start.silver, 33),
            gold: to(start.gold, 33),
            prismatic: to(start.prismatic, 34),
        };
    }

    /**
     * 三选一卡池（等级即稀有度）：银档 → 各家族的 Lv.1 卡，金档 → Lv.2，
     * 彩档 → Lv.3。已持有的技能海克斯只会刷出比当前更高的档位（升级卡）；
     * 功能性海克斯可无限叠加购买——持有后任何档位都持续可刷（满档后再买
     * = 叠加新实例）；一次性海克斯本局选用后整局不再刷出。
     * 卡池权重（2026-09-21 玩家调整）：
     *  · 功能性海克斯出现概率提升（权重 ×3，前期也买得起、后期可叠加）；
     *  · 技能格买满后，未持有的技能海克斯明显降频（×0.3）——装不上的卡
     *    少刷，把位置让给功能/升级卡；已持有技能的升级卡不受影响；
     *  · opts.firstWave（第一章第一轮）：三张卡必定全部是功能性海克斯
     *    （银档 Lv.1，数值小但可无限叠购）；
     *  · opts.refresh（付费刷新）：稀有度改走 refreshRarityWeights，
     *    金色只概率出现、彩色极小概率；随本局累计刷新次数回升（见上）。
     */
    rollOptions(n = 3, wave = 1, opts?: { firstWave?: boolean; refresh?: boolean; forceRarity?: HexRarity }): AugmentDef[] {
        const weights = opts?.refresh ? this.refreshRarityWeights(wave) : this.rarityWeights(wave);
        const results: AugmentDef[] = [];
        const slotsFull = this.active.length >= this.maxSlots;
        // 2026-11-09 元素倾向：持有 ≥2 张元素卡时，元素卡出现率提升
        //（GameConfig perkElementLuck，默认 ×3）——引导凑齐四种激活元素暴击。
        const elemLuck = this._heldElementCount() >= 2 ? GameConfig.get('perkElementLuck') : 1;

        for (let i = 0; i < n; i++) {
            // v3「混沌棱镜」：forceRarity 只强制第一张（首开必出彩卡通道）
            const rarity = opts?.forceRarity && i === 0 ? opts.forceRarity
                : opts?.firstWave ? 'silver' : this._rollRarity(weights);
            if (!rarity) continue;
            const level = rarity === 'silver' ? 1 : rarity === 'gold' ? 2 : 3;
            const pool: AugmentDef[] = [];
            const poolWeights: number[] = [];
            for (const a of AUGMENT_DB) {
                // 每英雄专属强化池：白名单外的卡不进池（null = 默认全池）
                if (this.heroPoolFilter && this.heroPoolFilter.indexOf(a.id) < 0) continue;
                // 该海克斯没有这一档；单档海克斯（蓝图/壁垒/元素暴击）只进
                // 自身稀有度的卡池（彩单档进彩档池、银单档进银档池）——否则
                // 彩色卡会从银档池漏出，破坏"彩色极小概率"的档位概率
                if (a.prices.length <= 1
                    ? rarityForLevel(a, 1) !== rarity
                    : a.prices.length < level) continue;
                if (results.find(r => r.id === a.id)) continue;
                if (a.oneShot && this._oneShotUsed.has(a.id)) continue;
                // 固定卡已由 shopOptions 前置占位（本页刷新由 UI 保留原实例），不再重复刷出
                if (this.pinnedCards.some(p => p.id === a.id)) continue;
                // 第一章第一轮：只刷功能性海克斯
                if (opts?.firstWave && a.category !== '功能') continue;
                // 元素暴击：未集齐四种元素海克斯时不进卡池（购买条件未解锁）
                if (a.id === 'hex19' && !this.elementSetComplete()) continue;
                const elemBoost = elemLuck > 1 && ELEMENT_HEX_IDS.indexOf(a.id) >= 0 ? elemLuck : 1;
                const owned = this.ownedOf(a.id);
                if (owned && !a.oneShot) {
                    // 单档技能卡已持有（元素暴击/闪电网链/天雷等）：没有更高档可升，
                    // 重复购买既不加属性也不提供额外效果——整局不再刷出（2026-11-09 玩家调整）
                    if (a.prices.length <= 1) continue;
                    if (a.category === '功能') {
                        // 功能性无限叠加（银档可重复购）；金档及以上只作"升级通道"——
                        // 已拥有同档及以上实例后不再刷出（特权只由最高档实例提供，
                        // 重复购高价档 = 纯叠数值，正是要封掉的膨胀口）
                        const highest = this.functional
                            .filter(f => f.id === a.id)
                            .reduce((m, f) => Math.max(m, f.level ?? 1), 0);
                        if (level >= 2 && highest >= level) continue;
                        pool.push(a); poolWeights.push(3);
                        continue;
                    }
                    if ((owned.level ?? 1) >= level) continue;   // 只刷更高档升级卡
                    pool.push(a); poolWeights.push(1 * elemBoost);
                    continue;
                }
                let w = 1;
                if (a.category === '功能') w = 3;                   // 功能化强化出现率提升
                else {
                    if (slotsFull && a.category === '技能') w = 0.3;     // 满格后新技能卡降频
                    // 2026-11-09 玩家调整：三档卡未购买银档时，金/彩档刷出概率下降
                    //（越级直出更稀有——从银档买起才恢复常规升级节奏）
                    if (a.prices.length > 1 && level >= 2) {
                        w *= level === 2 ? GameConfig.get('augSkipGoldMult') : GameConfig.get('augSkipPrismMult');
                    }
                    // 2026-11-25 单档金色技能卡（天雷/闪电网链/实习刺客/保命分身/
                    // 风行节奏）：没有银档入口、只能从金档池出现，天然比多档家族卡
                    // 难见（实测 ~1%/槽，20 刷不见概率过半）——权重提校正可见度
                    if (a.prices.length <= 1 && a.rarity === 'gold') {
                        w *= GameConfig.get('augGoldSingleMult');
                    }
                }
                pool.push(a); poolWeights.push(w * elemBoost);
            }
            if (!pool.length) continue;
            const def = pool[Rng.weighted(poolWeights)];
            const owned = this.ownedOf(def.id);
            // "升级至 Lv.X"标记只对确实会升级现有实例的卡生效；
            // 功能性全部满档后，购买是叠加新实例而非升级
            const isUpgrade = !!owned && (def.category === '功能'
                ? this.functional.some(a => a.id === def.id && (a.level ?? 1) < 3)
                : true);
            results.push(this._makeCard(def, level, isUpgrade));
        }
        // 2026-11-09 元素闭环：集齐任意四种元素且尚未持有/未固定元素暴击时，
        // 本次刷新必出一张 hex19（替换第一张）——辛苦凑齐四元素的下一刷必有兑现入口。
        // 英雄池过滤同样适用：hex19 不在白名单时不硬塞（白名单外的卡不可见）。
        if (this.elementSetComplete() && !this.ownedOf('hex19') &&
            !this._oneShotUsed.has('hex19') && !this.pinnedCards.some(p => p.id === 'hex19') &&
            !(this.heroPoolFilter && this.heroPoolFilter.indexOf('hex19') < 0) &&
            !results.find(r => r.id === 'hex19') && results.length > 0) {
            const def = AUGMENT_DB.find(a => a.id === 'hex19');
            if (def) results[0] = this._makeCard(def, 1, false);
        }
        return results;
    }

    /** 当前持有的元素海克斯张数（元素倾向/元素闭环用）。 */
    private _heldElementCount(): number {
        return ELEMENT_HEX_IDS.filter(id => !!this.ownedOf(id)).length;
    }

    /**
     * 开页货架（波间商店/开局战备/神秘强化共用）：固定的海克斯占前几张
     * （跨波次保留，直到购买或取消固定，连同已上浮的定价），其余槽位现场
     * 刷新。失效固定卡自动丢弃：一次性已用、技能卡已满档（买不进去）。
     */
    shopOptions(n = 3, wave = 1, opts?: { firstWave?: boolean; refresh?: boolean }): AugmentDef[] {
        this.pinnedCards = this.pinnedCards.filter(p => this._pinStillValid(p));
        const out = this.pinnedCards.slice(0, n);
        // rollOptions 已排除固定卡 id，新刷出的不会与固定卡重复
        for (const r of this.rollOptions(n - out.length, wave, opts)) {
            if (out.length >= n) break;
            out.push(r);
        }
        return out;
    }

    private _pinStillValid(p: AugmentDef): boolean {
        const def = AUGMENT_DB.find(a => a.id === p.id) ?? p;
        if (def.oneShot && this._oneShotUsed.has(def.id)) return false;
        const owned = this.ownedOf(def.id);
        // 单档技能卡已持有后固定卡同样失效（重复购买无效果）
        return !(owned && def.category !== '功能' &&
            (def.prices.length <= 1 || (owned.level ?? 1) >= 3));
    }

    private _rollRarity(weights: Record<HexRarity, number>): HexRarity | null {
        const entries = (Object.keys(weights) as HexRarity[]).filter(k => weights[k] > 0);
        const total = entries.reduce((s, k) => s + weights[k], 0);
        if (total <= 0) return null;
        let r = Math.random() * total;
        for (const k of entries) {
            r -= weights[k];
            if (r <= 0) return k;
        }
        return entries[entries.length - 1];
    }

    /** 生成一张可购买卡（档位稀有度着色、文案、当前含溢价价格）。 */
    private _makeCard(def: AugmentDef, level: number, isUpgrade: boolean): AugmentDef {
        return {
            ...def,
            level,
            tier: level,
            rarity: rarityForLevel(def, level),
            desc: def.descAt(level),
            _isUpgrade: isUpgrade,
            _price: this.priceOf(def, level),
        };
    }

    // ── 装备 / 升档 / 卸下 ────────────────────────────────

    /**
     * 购买/授予一张卡。card.level 缺省 1；传入已持有的 id 时按 +1 档处理。
     * 功能性海克斯走 functional 列表不占 5 格，且可无限叠加购买：优先升级
     * 未满档实例，全部满档后再次购买 = 叠加一个新实例（效果独立叠乘）。
     * 实付价（card._price/paid）由本方法累计到对应实例，卖出回收以它为准。
     * 一次性海克斯（15/17）每局只能选择一次，生效即消耗不入列。opts.force
     * 供测试房沙盒无限授予（绕过每局一次限制）。
     * 返回是否成功（技能格满/技能已满级/一次性已用过返回 false）。
     */
    equip(card: AugmentDef, player: any, game: any, opts?: { force?: boolean }): boolean {
        const ok = this._equip(card, player, game, opts);
        // 买入即解除固定：持有后旧货架卡的档位/定价已过期，防低价囤卡
        if (ok) this.unpinCard(card.id);
        return ok;
    }

    private _equip(card: AugmentDef, player: any, game: any, opts?: { force?: boolean }): boolean {
        const def = AUGMENT_DB.find(a => a.id === card.id) ?? card;

        // 元素暴击解锁门槛：未集齐四元素时不可装备（测试房 force 绕过）
        if (def.id === 'hex19' && !this.elementSetComplete() && !opts?.force) return false;

        // 一次性（15/17）：每局只能选择一次，立即生效并消耗（不占格子）
        if (def.oneShot) {
            if (this._oneShotUsed.has(def.id) && !opts?.force) return false;
            this._oneShotUsed.add(def.id);
            const oneShot = { ...def, level: card.level ?? 1 };
            oneShot.onLevel?.(player, game, 0, card.level ?? 1);
            return true;
        }

        const isFunctional = def.category === '功能';
        const list = isFunctional ? this.functional : this.active;
        const paid = card.paid ?? card._price ?? 0;

        if (isFunctional) {
            // 优先升级一个未满档实例（+1 档，或直取卡面更高档位）
            const upgradable = list.find(a => a.id === def.id && (a.level ?? 1) < 3);
            if (upgradable) {
                const from = upgradable.level ?? 1;
                const to = Math.min(3, Math.max(from + 1, card.level ?? from + 1));
                upgradable.level = to;
                upgradable.tier = to;
                upgradable.rarity = rarityForLevel(def, to);
                upgradable.desc = def.descAt(to);
                upgradable.paid = (upgradable.paid ?? 0) + paid;
                upgradable.onLevel?.(player, game, from, to);
                return true;
            }
            // 全部满档：叠加新实例（无限购买，效果独立叠乘），不占技能格
        } else {
            const existing = list.find(a => a.id === def.id);
            if (existing) {
                // 单档卡已持有：无更高档可升，重复购买既不加属性也不提供
                // 额外效果——拒绝（测试房 force 仍可授予）（2026-11-09 玩家调整）
                if (def.prices.length <= 1 && !opts?.force) return false;
                const from = existing.level ?? 1;
                if (from >= 3) return false;
                let to = Math.min(3, Math.max(from + 1, card.level ?? from + 1));
                // 进阶蓝图（2026-11-25 重做）：升级卡同样直取彩档
                if (this.blueprintPromote && to < 3) to = 3;
                existing.level = to;
                existing.tier = to;
                existing.rarity = rarityForLevel(def, to);
                existing.desc = def.descAt(to);
                existing.paid = (existing.paid ?? 0) + paid;
                existing.onLevel?.(player, game, from, to);
                return true;
            }
            // 技能/持久型一次性占格，满 5 格拒绝
            if (this.active.length >= this.maxSlots) return false;
        }

        // 海克斯15：新获得的第一个海克斯提升一档
        let level = card.level ?? 1;
        if (this.nextLevelBonus > 0) {
            level = Math.min(3, level + this.nextLevelBonus);
            this.nextLevelBonus = 0;
        }
        // 进阶蓝图（2026-11-25 重做）：购后本局买入的银/金档三档技能卡直升彩档。
        // 只对技能卡生效——功能性三档卡 40 金银档直升 800 金彩档特权会击穿经济。
        if (this.blueprintPromote && def.prices.length >= 3 && def.category === '技能' && level < 3) {
            level = 3;
        }
        const inst: AugmentDef = {
            ...def,
            level, tier: level,
            rarity: rarityForLevel(def, level),
            desc: def.descAt(level),
            paid,
        };
        list.push(inst);
        inst.onLevel?.(player, game, 0, level);
        return true;
    }

    /**
     * 卖出/卸下已持有的海克斯（技能或功能列表均支持）：
     * 数值型钩子按 onLevel(level, 0) 回退加成。
     * 返回该实例（含 paid 供退款），未找到返回 null。
     */
    unequip(target: string | AugmentDef, player: any, game: any): AugmentDef | null {
        // 旧调用可按 id 卸下；商店按实例出售，防止同名功能强化卖错档位/实付价。
        const matches = (inst: AugmentDef) => typeof target === 'string' ? inst.id === target : inst === target;
        let list = this.active;
        let idx = this.active.findIndex(matches);
        if (idx < 0) {
            list = this.functional;
            idx = this.functional.findIndex(matches);
        }
        if (idx < 0) return null;
        const inst = list[idx];
        inst.onLevel?.(player, game, inst.level ?? 1, 0);
        list.splice(idx, 1);
        return inst;
    }

    // ── 事件分发 ──────────────────────────────────────────
    dispatchHit(player: any, enemy: any, dmg: number, game: any): void {
        for (const a of this.all()) if (a.onHit) a.onHit(player, enemy, dmg, game);
    }
    /** 攻击发生暴击时分发（普攻/子弹暴击结算后由 PlayerController/BulletController 调用）。 */
    dispatchCrit(player: any, enemy: any, dmg: number, game: any): void {
        for (const a of this.all()) if (a.onCrit) a.onCrit(player, enemy, dmg, game);
    }
    dispatchKill(player: any, enemy: any, dmg: number, game: any): void {
        for (const a of this.all()) if (a.onKill) a.onKill(player, enemy, dmg, game);
    }
    /** 波间强化选择页打开时分发（方案 D 特权：生命涌泉 Lv2 涌泉活水）。 */
    dispatchShopOpen(player: any, game: any): void {
        for (const a of this.all()) if (a.onShopOpen) a.onShopOpen(player, game);
    }
    /**
     * 每帧分发 onUpdate。加速(海克斯31)的 cdReduction 在此统一缩放：
     * 词条内置计时器（天雷/无人机/黑洞引擎等冷却）按 (1+cdReduction) 加速
     * 走表，即"强化的冷却时间缩减"——无需每个词条单独适配。
     */
    dispatchUpdate(player: any, dt: number, game: any): void {
        const scale = 1 + (player?.stats?.cdReduction || 0);
        for (const a of this.all()) if (a.onUpdate) a.onUpdate(player, dt * scale, game);
    }
    dispatchWaveStart(player: any, game: any): void {
        for (const a of this.all()) if (a.onWaveStart) a.onWaveStart(player, game);
    }
    dispatchSkill(player: any, game: any): void {
        for (const a of this.all()) if (a.onSkill) a.onSkill(player, game);
    }
    /**
     * 玩家被实际命中时分发（takeDamage/takeTrueDamage 在无敌早退后调用；
     * 护盾抵挡亦算，DoT 不算）。受击流海克斯（荆棘甲壳/风行节奏）消费。
     */
    dispatchPlayerHit(player: any, game: any): void {
        for (const a of this.all()) if (a.onPlayerHit) a.onPlayerHit(player, game);
    }

    reset(): void {
        this.active = [];
        this.functional = [];
        this.maxSlots = 5;
        this.nextLevelBonus = 0;
        this.blueprintPromote = false;
        this.heroPoolFilter = null;
        this.boughtPerRarity = { silver: 0, gold: 0, prismatic: 0 };
        this._oneShotUsed = new Set();
        this.freeRefreshes = 0;
        this.refreshCostMult = 1;
        this.freeRefreshBonus = 0;
        this.goldWeightMult = 1;
        this.totalRefreshes = 0;
        this._pinCharged = new Set();
        this.pinnedCards = [];
    }
}
