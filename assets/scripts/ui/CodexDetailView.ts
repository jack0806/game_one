// 图鉴长文阅读器：固定字号、实际测量段落高度，滚轮与可拖拽滚动条共用 ScrollView。
import { Color, Graphics, HorizontalTextAlignment, Label, Mask, Node, ScrollView, UITransform, Vec2, Vec3, VerticalTextAlignment } from 'cc';
import { styleLabel } from '../core/LabelUtils';
import { attachEnableRedraw, UI_PALETTE } from '../core/UIStyle';
import type { CodexSection } from '../data/CodexCombatDB';

export class CodexDetailView {
    private readonly content: Node;
    private readonly scroll: ScrollView;
    private readonly bar: Node;
    private readonly barGraphics: Graphics;
    private thumbHeight = 0;
    private thumbY = 0;
    private grabbing = false;
    private grabOffset = 0;

    constructor(parent: Node, x: number, y: number, private readonly width: number, private readonly height: number,
        private readonly options: { autoHideScrollbar?: boolean; boldBody?: boolean } = {}) {
        const root = new Node('CodexReader'); root.setParent(parent); root.setPosition(x, y);
        root.addComponent(UITransform).setContentSize(width, height);
        const viewport = new Node('Viewport'); viewport.setParent(root);
        viewport.addComponent(UITransform).setContentSize(width, height);
        // 矩形内建遮罩由引擎自动恢复，不依赖一次性的自定义 Graphics。
        viewport.addComponent(Mask).type = Mask.Type.GRAPHICS_RECT;
        this.content = new Node('Content'); this.content.setParent(viewport);
        const transform = this.content.addComponent(UITransform);
        transform.setAnchorPoint(0.5, 1); transform.setContentSize(width, height);
        this.content.setPosition(0, height / 2);
        this.scroll = root.addComponent(ScrollView);
        this.scroll.content = this.content; this.scroll.horizontal = false; this.scroll.vertical = true;
        this.scroll.inertia = false; this.scroll.elastic = false; this.scroll.cancelInnerEvents = true;
        // 滚动条放在 ScrollView 外，避免正文拖拽识别发出 TOUCH_CANCEL 抢走滑块拖动。
        this.bar = new Node('Scrollbar'); this.bar.setParent(parent); this.bar.setPosition(x + width / 2 + 14, y);
        this.bar.addComponent(UITransform).setContentSize(24, height);
        this.barGraphics = this.bar.addComponent(Graphics);
        root.on(ScrollView.EventType.SCROLLING, () => this.drawBar());
        attachEnableRedraw(this.bar, () => this.drawBar());
        const localY = (event: any) => {
            const p = event.getUILocation();
            return this.bar.getComponent(UITransform)!.convertToNodeSpaceAR(new Vec3(p.x, p.y, 0)).y;
        };
        this.bar.on(Node.EventType.TOUCH_START, (event: any) => {
            const y = localY(event);
            this.grabbing = Math.abs(y - this.thumbY) <= this.thumbHeight / 2;
            this.grabOffset = y - this.thumbY;
            if (!this.grabbing) this.setOffset(this.scroll.getScrollOffset().y + (y > this.thumbY ? -height : height));
            this.drawBar(); event.propagationStopped = true;
        });
        this.bar.on(Node.EventType.TOUCH_MOVE, (event: any) => {
            if (this.grabbing) {
                const track = height - this.thumbHeight;
                const ratio = track > 0 ? (track / 2 - (localY(event) - this.grabOffset)) / track : 0;
                this.setOffset(ratio * this.scroll.getMaxScrollOffset().y);
            }
            event.propagationStopped = true;
        });
        const release = () => { this.grabbing = false; this.drawBar(); };
        this.bar.on(Node.EventType.TOUCH_END, release); this.bar.on(Node.EventType.TOUCH_CANCEL, release);
    }

    setSections(sections: CodexSection[]): void {
        this.scroll.stopAutoScroll(); this.grabbing = false;
        for (const child of [...this.content.children]) { child.active = false; child.setParent(null); child.destroy(); }
        let top = 4;
        for (const section of sections) {
            top += this.paragraph(section.title, top, 18, UI_PALETTE.cyan) + 6;
            top += this.paragraph(section.text, top, 17, UI_PALETTE.text) + 22;
        }
        this.content.getComponent(UITransform)!.setContentSize(this.width, Math.max(this.height, top));
        this.scroll.scrollToTop(0); this.drawBar();
    }

    private paragraph(text: string, top: number, fontSize: number, color: Color): number {
        const node = new Node('Paragraph'); node.setParent(this.content);
        const transform = node.addComponent(UITransform); transform.setAnchorPoint(0, 1);
        transform.setContentSize(this.width - 16, 30); node.setPosition(-this.width / 2 + 4, -top);
        const label = node.addComponent(Label); label.string = text;
        label.fontSize = fontSize; label.lineHeight = Math.round(fontSize * 1.55); label.color = color;
        label.horizontalAlign = HorizontalTextAlignment.LEFT; label.verticalAlign = VerticalTextAlignment.TOP;
        label.enableWrapText = true; label.overflow = Label.Overflow.RESIZE_HEIGHT;
        styleLabel(label, { outline: false, bold: fontSize >= 18 || this.options.boldBody !== false }); label.updateRenderData(true);
        return transform.contentSize.height;
    }

    private setOffset(y: number): void {
        const max = Math.max(0, this.scroll.getMaxScrollOffset().y);
        this.scroll.scrollToOffset(new Vec2(0, Math.max(0, Math.min(max, y))), 0);
        this.drawBar();
    }

    private drawBar(): void {
        const max = Math.max(0, this.scroll.getMaxScrollOffset().y);
        this.bar.active = !this.options.autoHideScrollbar || max > 0;
        const g = this.barGraphics; g.clear();
        this.thumbHeight = max > 0 ? Math.max(40, this.height * this.height / (this.height + max)) : this.height;
        const ratio = max > 0 ? Math.max(0, Math.min(1, this.scroll.getScrollOffset().y / max)) : 0;
        this.thumbY = (this.height - this.thumbHeight) * (0.5 - ratio);
        g.fillColor = new Color(55, 80, 100, 180);
        g.roundRect(-3, -this.height / 2, 6, this.height, 3); g.fill();
        g.fillColor = this.grabbing ? UI_PALETTE.reward : UI_PALETTE.cyan;
        g.roundRect(-4, this.thumbY - this.thumbHeight / 2, 8, this.thumbHeight, 4); g.fill();
    }
}
