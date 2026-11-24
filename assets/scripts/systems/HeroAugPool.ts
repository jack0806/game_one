import { sys } from 'cc';

/**
 * HeroAugPool — 每英雄专属强化池（2026-11-25）。
 * 测试房「强化池」面板配置：白名单外的强化不会出现在该英雄的刷新池里。
 * 未配置（无记录 / 空数组）= 默认全池，不影响现有体验。
 * 存储走 localStorage 独立键，不进正式存档槽位（测试工具性质，随浏览器/设备走）。
 */
const STORE_KEY = 'hexblast_heroAugPools_v1';

type HeroPools = Record<string, string[]>;

function parseRaw(raw: string | null): HeroPools {
    if (!raw) return {};
    try {
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== 'object') return {};
        const out: HeroPools = {};
        for (const hero of Object.keys(parsed)) {
            const list = parsed[hero];
            if (Array.isArray(list)) out[hero] = list.filter((id: any) => typeof id === 'string');
        }
        return out;
    } catch (_e) {
        return {};
    }
}

/** 读取全部英雄的池配置。 */
export function loadHeroPools(): HeroPools {
    try {
        return parseRaw(sys.localStorage.getItem(STORE_KEY));
    } catch (_e) {
        return {};
    }
}

/** 整体保存池配置。 */
export function saveHeroPools(pools: HeroPools): void {
    try {
        sys.localStorage.setItem(STORE_KEY, JSON.stringify(pools));
    } catch (_e) { /* 存储不可用时静默：功能退化为全池 */ }
}

/**
 * 某英雄的刷新池白名单（AugmentManager.heroPoolFilter 口径）：
 * 返回 null 表示不过滤（默认全池）；返回非空 id 列表则只刷出列表内的强化。
 */
export function heroPoolFilterOf(heroId: string, pools?: HeroPools): string[] | null {
    const list = (pools ?? loadHeroPools())[heroId];
    return Array.isArray(list) && list.length > 0 ? list : null;
}

/** 写入单个英雄的池（空数组即清除该英雄配置，回到默认全池）。 */
export function setHeroPool(heroId: string, ids: string[]): void {
    const pools = loadHeroPools();
    if (ids && ids.length > 0) pools[heroId] = ids;
    else delete pools[heroId];
    saveHeroPools(pools);
}
