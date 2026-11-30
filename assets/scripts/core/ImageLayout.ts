// 展示图一律等比缩放；cover 的溢出部分由固定视口裁切。
export type ImageFitMode = 'contain' | 'cover';

/** cover 在纹理内裁出视口比例，顶对齐优先保留头部；返回区域不会越过源图。 */
export function imageCrop(sourceW: number, sourceH: number, width: number, height: number, topAligned = false) {
    const w = Math.max(1, sourceW), h = Math.max(1, sourceH);
    const ratio = Math.max(1, width) / Math.max(1, height);
    const cropW = Math.min(w, h * ratio), cropH = Math.min(h, w / ratio);
    return { x: (w - cropW) / 2, y: topAligned ? 0 : (h - cropH) / 2, width: cropW, height: cropH };
}

export function imageLayout(sourceW: number, sourceH: number, width: number, height: number,
                            mode: ImageFitMode = 'contain', topAligned = false) {
    const w = Math.max(1, sourceW), h = Math.max(1, sourceH);
    const scale = mode === 'cover' ? Math.max(width / w, height / h) : Math.min(1, width / w, height / h);
    return { width: w * scale, height: h * scale, x: 0, y: topAligned ? (height - h * scale) / 2 : 0 };
}
