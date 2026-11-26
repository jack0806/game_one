/** 实体身体分离（2026-11-25 玩家调整：英雄与怪物之间没有碰撞体积，
 *  玩家移动只受地形约束、直接穿过怪物；本模块只剩敌人之间的占位分离）。 */
export interface CombatBody { x: number; y: number; radius: number; alive?: boolean; dead?: boolean; isBoss?: boolean; isMiniBoss?: boolean; mechSkyT?: number }
export function contactDistance(a: CombatBody, b: CombatBody): number {
    return a.radius * (a.isBoss ? 1.15 : 1) + b.radius * (b.isBoss ? 1.15 : 1) + 3;
}
export type BodyMove = (x: number, y: number, dx: number, dy: number, radius: number) => { x: number; y: number };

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

/** 敌群占位分离（玩家无碰撞体积后互不阻挡）；被前排挡住时沿两侧寻找空位。
 *  player 仅作为绕行评分的接近目标，不再是物理障碍。 */
export function moveEnemyBody(enemy: CombatBody, player: CombatBody, neighbors: CombatBody[],
    dx: number, dy: number, move: BodyMove): { x: number; y: number } {
    const distance = Math.hypot(enemy.x - player.x, enemy.y - player.y);
    // 2026-11-25 玩家调整：英雄与怪物无碰撞——障碍表只含其他敌人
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
