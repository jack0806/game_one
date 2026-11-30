// 英雄展示图与单位图鉴共用的等比图像视口，遮罩负责限制卡框边界。
import { Color, Graphics, Mask, Node, Rect, Size, Sprite, SpriteFrame, UITransform, Vec2 } from 'cc';
import { imageLayout, imageCrop, ImageFitMode } from './ImageLayout';
import { loadArtSprite } from './SpriteUtils';
import { attachEnableRedraw } from './UIStyle';

const croppedFrames = new WeakMap<SpriteFrame, Map<string, SpriteFrame>>();

export function createPortraitViewport(parent: Node, name: string, width: number, height: number,
                                       x = 0, y = 0, radius = 8): Sprite {
    const viewport = new Node(name); viewport.setParent(parent); viewport.setPosition(x, y);
    viewport.addComponent(UITransform).setContentSize(width, height);
    const mask = viewport.addComponent(Mask); mask.type = Mask.Type.GRAPHICS_STENCIL;
    const g = viewport.getComponent(Graphics) ?? viewport.addComponent(Graphics);
    const drawMask = () => {
        g.clear(); g.fillColor = Color.WHITE;
        g.roundRect(-width / 2, -height / 2, width, height, radius); g.fill();
    };
    drawMask(); attachEnableRedraw(viewport, drawMask);
    const image = new Node('Image'); image.setParent(viewport);
    image.addComponent(UITransform).setContentSize(width, height);
    const sprite = image.addComponent(Sprite);
    sprite.sizeMode = Sprite.SizeMode.CUSTOM;
    sprite.trim = true;
    return sprite;
}

export function fitPortraitFrame(sprite: Sprite, frame: SpriteFrame, width: number, height: number,
                                 mode: ImageFitMode = 'contain', topAligned = false): void {
    // 使用导入器记录的可见裁切区域；透明留白不占展示面积，轮廓宽高比仍保持不变。
    // 先裁源图再等比排版，Sprite 自身也不超出视口；原生模拟器重启遮罩时不会漏出整张立绘。
    if (mode === 'cover') {
        let variants = croppedFrames.get(frame);
        if (!variants) { variants = new Map(); croppedFrames.set(frame, variants); }
        const key = `${width}:${height}:${topAligned}`;
        let cropped = variants.get(key);
        if (!cropped) {
            frame.packable = false;
            const crop = imageCrop(frame.rect.width, frame.rect.height, width, height, topAligned);
            cropped = new SpriteFrame(); cropped.texture = frame.texture;
            cropped.rect = new Rect(frame.rect.x + crop.x, frame.rect.y + crop.y, crop.width, crop.height);
            cropped.originalSize = new Size(crop.width, crop.height);
            cropped.offset = new Vec2(0, 0); cropped.packable = false;
            variants.set(key, cropped);
        }
        frame = cropped;
    }
    const layout = imageLayout(frame.rect.width, frame.rect.height, width, height, mode);
    sprite.spriteFrame = frame;
    sprite.node.getComponent(UITransform)!.setContentSize(layout.width, layout.height);
    sprite.node.setPosition(layout.x, layout.y);
}

export function loadPortraitArt(parent: Node, key: string, width: number, height: number,
                                x = 0, y = 0, mode: ImageFitMode = 'contain', topAligned = false): Sprite {
    const sprite = createPortraitViewport(parent, `Portrait_${key}`, width, height, x, y);
    loadArtSprite(key, frame => {
        if (frame && sprite.isValid) fitPortraitFrame(sprite, frame, width, height, mode, topAligned);
    });
    return sprite;
}
