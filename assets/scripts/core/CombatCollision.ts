import { DT_MAX } from './Constants';

/** 身体占位与被围脱困；所有位移仍经过地形约束。 */
export interface CombatBody { x: number; y: number; radius: number; alive?: boolean; dead?: boolean; isBoss?: boolean; isMiniBoss?: boolean; mechSkyT?: number }
export function contactDistance(a: CombatBody, b: CombatBody): number {
    return a.radius * (a.isBoss ? 1.15 : 1) + b.radius * (b.isBoss ? 1.15 : 1) + 3;
}
export type BodyMove = (x: number, y: number, dx: number, dy: number, radius: number) => { x: number; y: number };

export interface CrowdGhostState { active: boolean; blockedTime: number }

function blocks(body: CombatBody): boolean {
    return body.alive !== false && !body.dead && (body.mechSkyT ?? 0) <= 0;
}

/** 扫掠本次位移，在首次接触处截断向内分量；只改变移动者，不给障碍单位施加推力。 */
export function moveCombatBody(body: CombatBody, dx: number, dy: number,
    obstacles: CombatBody[], move: BodyMove): { x: number; y: number } {
    if (!blocks(body)) return move(body.x, body.y, dx, dy, body.radius);
    let x = body.x, y = body.y;
    const travel = Math.hypot(dx, dy);
    const nearby = obstacles.filter(other => {
        if (other === body || !blocks(other)) return false;
        const reach = contactDistance(body, other) + travel + 1;
        return Math.abs(other.x - x) <= reach && Math.abs(other.y - y) <= reach;
    });
    if (!nearby.length) return move(x, y, dx, dy, body.radius);
    const steps = Math.max(1, Math.ceil(Math.hypot(dx, dy) / 6));
    for (let step = 0; step < steps; step++) {
        let vx = dx / steps, vy = dy / steps;
        for (let slide = 0; slide < 4; slide++) {
            // 地形先给出可行方向；身体滑动后再次检查地形，避免墙角滑入残骸。
            const terrain = move(x, y, vx, vy, body.radius);
            vx = terrain.x - x; vy = terrain.y - y;
            const length2 = vx * vx + vy * vy;
            if (length2 < 1e-10) break;
            let time = 1, hit: CombatBody | undefined;
            for (const other of nearby) {
                const ox = x - other.x, oy = y - other.y;
                const dot = ox * vx + oy * vy;
                if (dot >= 0) continue; // 已经离开接触面，可以自由后退或侧移。
                const radius = contactDistance(body, other);
                const c = ox * ox + oy * oy - radius * radius;
                const discriminant = dot * dot - length2 * c;
                if (discriminant < 0) continue;
                const t = c <= 0 ? 0 : (-dot - Math.sqrt(discriminant)) / length2;
                if (t >= 0 && t < time) { time = t; hit = other; }
            }
            if (!hit) { x += vx; y += vy; break; }
            const advance = Math.max(0, time - 0.001 / Math.sqrt(length2));
            const safe = move(x, y, vx * advance, vy * advance, body.radius);
            x = safe.x; y = safe.y;
            const length = Math.hypot(x - hit.x, y - hit.y) || 1;
            const nx = (x - hit.x) / length, ny = (y - hit.y) / length;
            vx *= 1 - time; vy *= 1 - time;
            const inward = Math.min(0, vx * nx + vy * ny);
            vx -= nx * inward; vy -= ny * inward;
        }
    }
    return { x, y };
}

/** 短距离试走各方向，包含沿身体/墙边滑行；任一方向可走通就不算被围死。 */
function hasEscapeRoute(body: CombatBody, obstacles: CombatBody[], move: BodyMove): boolean {
    const reach = Math.max(40, body.radius * 3);
    for (let i = 0; i < 24; i++) {
        const angle = i * Math.PI / 12;
        const point = moveCombatBody(body, Math.cos(angle) * reach, Math.sin(angle) * reach, obstacles, move);
        if (Math.hypot(point.x - body.x, point.y - body.y) >= reach * 0.75) return true;
    }
    return false;
}

/** 平时被身体挡住；持续尝试移动且四周无路时幽灵化，不伤害或移除挡路敌人。
 *  离开身体并出现出口后立即恢复，避免在穿过首领途中恢复碰撞导致反复卡住。
 *  幽灵只改变身体阻挡，伤害、技能、地形均沿用原有规则。 */
export function movePlayerCombatBody(body: CombatBody, dx: number, dy: number, dt: number,
    obstacles: CombatBody[], move: BodyMove, ghost: CrowdGhostState): { x: number; y: number } {
    const reach = Math.max(40, body.radius * 3) + Math.hypot(dx, dy) + 3;
    const nearby = obstacles.filter(other => other !== body && blocks(other) &&
        Math.hypot(other.x - body.x, other.y - body.y) <= contactDistance(body, other) + reach);
    const terrain = move(body.x, body.y, dx, dy, body.radius);
    const restoreIfClear = (point: { x: number; y: number }) => {
        const probe = { ...body, x: point.x, y: point.y };
        const overlaps = nearby.some(other => Math.hypot(other.x - point.x, other.y - point.y) < contactDistance(body, other) + 2);
        if (!overlaps && (!nearby.length || hasEscapeRoute(probe, nearby, move))) ghost.active = false;
    };
    if (ghost.active) {
        ghost.blockedTime = 0;
        restoreIfClear(terrain);
        return terrain;
    }
    const normal = moveCombatBody(body, dx, dy, nearby, move);
    const terrainTravel = Math.hypot(terrain.x - body.x, terrain.y - body.y);
    const bodyTravel = Math.hypot(normal.x - body.x, normal.y - body.y);
    // 只统计敌人造成的阻挡；抵墙、松开移动键不会积累脱困时间。
    if (nearby.length && terrainTravel > 0.01 && bodyTravel < terrainTravel * 0.35) {
        ghost.blockedTime += Math.max(0, Math.min(dt, DT_MAX));
        if (ghost.blockedTime >= 0.18 && !hasEscapeRoute(body, nearby, move)) {
            ghost.active = true;
            ghost.blockedTime = 0;
            restoreIfClear(terrain);
            return terrain;
        }
    } else ghost.blockedTime = 0;
    return normal;
}

/** 敌群占位分离；被前排挡住时沿两侧寻找空位。
 *  此处只移动敌人，player 作为绕行评分的接近目标，玩家侧的阻挡由上方函数处理。 */
export function moveEnemyBody(enemy: CombatBody, player: CombatBody, neighbors: CombatBody[],
    dx: number, dy: number, move: BodyMove): { x: number; y: number } {
    const distance = Math.hypot(enemy.x - player.x, enemy.y - player.y);
    // 敌人的占位绕行只避让其他敌人，不给英雄施加推力。
    const obstacles = distance < 260 ? neighbors : [];
    const direct = moveCombatBody(enemy, dx, dy, obstacles, move);
    const length = Math.hypot(dx, dy);
    if (length < 0.001 || distance <= contactDistance(enemy, player) + 2 ||
        dx * (player.x - enemy.x) + dy * (player.y - enemy.y) <= 0 ||
        Math.hypot(direct.x - enemy.x, direct.y - enemy.y) >= length * 0.65) return direct;
    let best = direct;
    const scorePoint = (point: { x: number; y: number }) => Math.hypot(point.x - player.x, point.y - player.y)
        - Math.hypot(point.x - enemy.x, point.y - enemy.y) * 0.45;
    let bestScore = scorePoint(direct);
    for (const angle of [0.65, -0.65, 1.15, -1.15]) {
        const cos = Math.cos(angle), sin = Math.sin(angle);
        const candidate = moveCombatBody(enemy, dx * cos - dy * sin, dx * sin + dy * cos, obstacles, move);
        // 正对前排背部时，第一步侧绕会略微远离目标；允许这段必要的切向移动。
        const score = scorePoint(candidate);
        if (score < bestScore - 0.001) { best = candidate; bestScore = score; }
    }
    return best;
}
