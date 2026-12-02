import {
    BlockInputEvents, Color, Graphics, HorizontalTextAlignment, Label, Node,
    Sprite, UITransform, Vec3, VerticalTextAlignment,
} from 'cc';
import type { AugDef } from '../data/AugmentDB';
import { RARITY_LABEL } from '../core/Constants';
import { styleLabel } from '../core/LabelUtils';
import { applyArtSprite } from '../core/SpriteUtils';
import { visibleDesignWidth } from '../core/ScreenFit';
import {
    applyHexButtonSkin, attachEnableRedraw, HexButtonSkin,
    registerKeyboardFocus, registerKeyboardModalScope, AUGMENT_SHOP_PALETTE as SHOP,
} from '../core/UIStyle';
import { CodexDetailView } from './CodexDetailView';

export interface OwnedAugmentContext {
    owned(): AugDef[];
    slotCap?(): number;
    sellValue?(inst: AugDef): number;
    sell(inst: AugDef): boolean;
}

interface OwnedSlot {
    root: Node;
    g: Graphics;
    icon: Sprite;
    name: Label;
    level: Label;
    inst?: AugDef;
    functional: boolean;
    hovered: boolean;
    focused: boolean;
}

/** 商店底部构筑栏：技能槽常驻、功能独立分页，浏览与出售分两步。 */
export class OwnedAugmentBar {
    private ctx?: OwnedAugmentContext;
    private readonly root: Node;
    private readonly skills: OwnedSlot[] = [];
    private readonly functions: OwnedSlot[] = [];
    private readonly count: Label;
    private readonly functionCount: Label;
    private readonly empty: Label;
    private readonly help: Label;
    private readonly pager: Node;
    private readonly pageLabel: Label;
    private readonly prev: HexButtonSkin;
    private readonly next: HexButtonSkin;
    private page = 0;
    private readonly preview: Node;
    private readonly previewName: Label;
    private readonly previewDesc: Label;
    private readonly previewMeta: Label;
    private readonly overlay: Node;
    private readonly detailTitle: Label;
    private readonly detailMeta: Label;
    private readonly detailIcon: Sprite;
    private readonly reader: CodexDetailView;
    private readonly refund: Label;
    private readonly warning: Label;
    private readonly saleButton: Node;
    private readonly saleLabel: Label;
    private readonly backButton: Node;
    private readonly backLabel: Label;
    private selected?: AugDef;
    private confirming = false;

    constructor(parent: Node, private readonly changed: () => void, private readonly sound: () => void) {
        this.root = new Node('OwnedBuildBar'); this.root.setParent(parent);
        const g = this.root.addComponent(Graphics);
        const draw = () => {
            g.clear();
            g.strokeColor = new Color(82, 99, 106, 150); g.lineWidth = 1;
            g.moveTo(-596, -202); g.lineTo(596, -202); g.stroke();
        };
        draw(); attachEnableRedraw(this.root, draw);
        this.count = this.label(this.root, 'BuildCount', -396, -225, 400, 22, 14);
        this.help = this.label(this.root, 'BrowseHint', 446, -270, 300, 48, 13, SHOP.muted);
        this.help.string = '悬停快速查看 · 点击打开详情\n出售入口在详情内';
        for (let i = 0; i < 6; i++) this.skills.push(this.buildSlot(i, false));
        this.functionCount = this.label(this.root, 'FunctionCount', -542, -329, 108, 28, 12, SHOP.muted);
        for (let i = 0; i < 4; i++) this.functions.push(this.buildSlot(i, true));
        this.empty = this.label(this.root, 'EmptyFunctions', -270, -329, 430, 28, 13, SHOP.muted);
        this.empty.string = '尚未持有功能强化';
        this.pager = new Node('FunctionPager'); this.pager.setParent(this.root);
        this.pageLabel = this.label(this.pager, 'Page', 530, -329, 62, 28, 13);
        this.pageLabel.horizontalAlign = HorizontalTextAlignment.CENTER;
        this.prev = this.button(this.pager, 'Previous', '‹', 484, -329, 28, 28, () => this.changePage(-1)).skin;
        this.next = this.button(this.pager, 'Next', '›', 576, -329, 28, 28, () => this.changePage(1)).skin;

        this.preview = new Node('OwnedPreview'); this.preview.setParent(this.root);
        this.preview.setPosition(new Vec3(446, -266, 0));
        const pg = this.preview.addComponent(Graphics);
        const drawPreview = () => {
            pg.clear(); pg.fillColor = new Color(33, 55, 68, 255);
            pg.roundRect(-166, -48, 316, 102, 3); pg.fill();
        };
        drawPreview(); attachEnableRedraw(this.preview, drawPreview);
        this.previewName = this.label(this.preview, 'Name', 0, 27, 300, 22, 16);
        this.previewDesc = this.label(this.preview, 'Summary', 0, -2, 300, 38, 13);
        this.previewDesc.verticalAlign = VerticalTextAlignment.TOP;
        this.previewMeta = this.label(this.preview, 'Meta', 0, -30, 300, 20, 11, SHOP.muted);
        this.preview.active = false;

        this.overlay = new Node('OwnedDetail'); this.overlay.setParent(parent);
        this.overlay.addComponent(UITransform).setContentSize(visibleDesignWidth(), 720);
        this.overlay.addComponent(BlockInputEvents);
        registerKeyboardModalScope(this.overlay);
        const dim = this.overlay.addComponent(Graphics);
        const drawOverlay = () => {
            dim.clear(); dim.fillColor = new Color(3, 8, 15, 218);
            dim.fillRect(-visibleDesignWidth() / 2, -360, visibleDesignWidth(), 720);
            dim.fillColor = SHOP.background;
            dim.roundRect(-380, -240, 760, 480, 4); dim.fill();
        };
        drawOverlay(); attachEnableRedraw(this.overlay, drawOverlay);
        const iconNode = new Node('Icon'); iconNode.setParent(this.overlay);
        iconNode.setPosition(new Vec3(-310, 184, 0));
        iconNode.addComponent(UITransform).setContentSize(58, 58);
        this.detailIcon = iconNode.addComponent(Sprite);
        this.detailTitle = this.label(this.overlay, 'Title', -12, 199, 506, 38, 25);
        this.detailMeta = this.label(this.overlay, 'Meta', -12, 161, 506, 28, 15, SHOP.muted);
        this.button(this.overlay, 'Close', '×', 330, 201, 42, 36, () => this.close());
        this.reader = new CodexDetailView(this.overlay, -10, 21, 650, 224,
            { autoHideScrollbar: true, boldBody: false });
        this.refund = this.label(this.overlay, 'Refund', 0, -126, 660, 28, 18, SHOP.gold);
        this.warning = this.label(this.overlay, 'Warning', 0, -156, 660, 26, 14, SHOP.muted);
        const back = this.button(this.overlay, 'Back', '关闭详情', 156, -202, 226, 46, () => this.back());
        this.backButton = back.node; this.backLabel = back.label;
        const sale = this.button(this.overlay, 'Sell', '出售强化', -156, -202, 226, 46,
            () => this.requestSale(), SHOP.danger);
        this.saleButton = sale.node; this.saleLabel = sale.label;
        this.overlay.active = false;
    }

    show(ctx: OwnedAugmentContext): void {
        this.ctx = ctx; this.page = 0; this.hide(); this.refresh();
        this.help.string = '悬停快速查看 · 点击打开详情\n出售入口在详情内';
    }

    hide(): void {
        this.close(); this.hidePreview();
        for (const slot of [...this.skills, ...this.functions]) { slot.hovered = false; slot.focused = false; }
    }

    fitToVisible(): void {
        this.overlay.getComponent(UITransform)!.setContentSize(visibleDesignWidth(), 720);
        this.hidePreview();
    }

    /** Esc 先撤销卖出确认，再关闭详情，不会跳过商店直接开战。 */
    handleEscape(): boolean {
        if (!this.overlay.active) return false;
        this.back(); return true;
    }

    refresh(): void {
        this.hidePreview();
        const owned = this.ctx?.owned() ?? [];
        const skills = owned.filter(inst => inst.category !== '功能');
        const functions = owned.filter(inst => inst.category === '功能');
        const cap = this.ctx?.slotCap?.() ?? 5;
        this.count.string = `当前构筑   技能 ${skills.length}/${cap} 格`;
        this.functionCount.string = `功能 ${functions.length} · 不占格`;
        for (let i = 0; i < this.skills.length; i++) {
            this.skills[i].root.active = i < cap;
            this.setSlot(this.skills[i], skills[i]);
        }
        const pages = Math.max(1, Math.ceil(functions.length / this.functions.length));
        this.page = Math.max(0, Math.min(this.page, pages - 1));
        this.pager.active = pages > 1;
        this.pageLabel.string = `${this.page + 1}/${pages}`;
        this.prev.setDisabled(this.page === 0); this.next.setDisabled(this.page === pages - 1);
        this.empty.node.active = functions.length === 0;
        for (let i = 0; i < this.functions.length; i++) {
            const slot = this.functions[i], inst = functions[this.page * this.functions.length + i];
            slot.root.active = !!inst; this.setSlot(slot, inst);
        }
        if (this.selected) {
            if (owned.indexOf(this.selected) < 0) this.close();
            else this.renderDetail();
        }
    }

    private buildSlot(index: number, functional: boolean): OwnedSlot {
        const width = functional ? 176 : 96, height = functional ? 34 : 62;
        const root = new Node(`${functional ? 'Function' : 'Skill'}Slot${index}`); root.setParent(this.root);
        root.setPosition(new Vec3(functional ? -414 + index * 184 : -596 + width / 2 + index * 108, functional ? -329 : -270, 0));
        root.addComponent(UITransform).setContentSize(width, height);
        const g = root.addComponent(Graphics);
        const iconNode = new Node('Icon'); iconNode.setParent(root);
        iconNode.setPosition(new Vec3(functional ? -66 : -8, functional ? 0 : 7, 0));
        iconNode.addComponent(UITransform).setContentSize(functional ? 24 : 34, functional ? 24 : 34);
        const icon = iconNode.addComponent(Sprite);
        const name = this.label(root, 'Name', functional ? 15 : 0, functional ? 0 : -20, functional ? 126 : 90, 20, 13);
        name.horizontalAlign = functional ? HorizontalTextAlignment.LEFT : HorizontalTextAlignment.CENTER;
        const level = this.label(root, 'Level', 29, 19, 34, 16, 11, SHOP.text);
        level.horizontalAlign = HorizontalTextAlignment.CENTER;
        const slot: OwnedSlot = { root, g, icon, name, level, functional, hovered: false, focused: false };
        const hit = new Node('HitArea'); hit.setParent(root); hit.addComponent(UITransform).setContentSize(width, height);
        hit.on(Node.EventType.MOUSE_ENTER, () => { slot.hovered = true; this.paintSlot(slot); this.showPreview(slot); });
        hit.on(Node.EventType.MOUSE_LEAVE, () => { slot.hovered = false; this.paintSlot(slot); this.hidePreview(); });
        hit.on(Node.EventType.TOUCH_END, (event: any) => { event.propagationStopped = true; this.open(slot); });
        registerKeyboardFocus(root, width, height, {
            isDisabled: () => !slot.inst,
            activate: () => this.open(slot),
            setFocused: focused => { slot.focused = focused; this.paintSlot(slot); if (focused) this.showPreview(slot); else this.hidePreview(); },
        });
        attachEnableRedraw(root, () => this.paintSlot(slot));
        return slot;
    }

    private setSlot(slot: OwnedSlot, inst?: AugDef): void {
        slot.inst = inst; slot.hovered = false; slot.focused = false;
        slot.icon.node.active = !!inst; slot.level.node.active = !!inst && !slot.functional;
        slot.name.string = inst ? `${inst.name}${slot.functional ? ` Lv${inst.level ?? 1}` : ''}` : '空技能格';
        slot.name.color = inst ? SHOP.text : SHOP.muted;
        slot.level.string = inst ? `Lv${inst.level ?? 1}` : '';
        if (inst) applyArtSprite(slot.icon, `ui_icon_${inst.icon}`);
        this.paintSlot(slot);
    }

    private paintSlot(slot: OwnedSlot): void {
        const { g, functional, inst } = slot, w = functional ? 176 : 96, h = functional ? 34 : 62;
        const highlighted = !!inst && (slot.hovered || slot.focused || this.selected === inst);
        g.clear();
        // 技能槽用明暗区分选择状态；功能栏保持紧凑，不叠框线和彩色顶条。
        if (!functional || highlighted) {
            g.fillColor = highlighted ? SHOP.selected : SHOP.pad;
            g.roundRect(-w / 2, -h / 2, w, h, 3); g.fill();
        }
        if (!inst) {
            g.strokeColor = new Color(103, 136, 155, 160); g.lineWidth = 1.5;
            g.moveTo(-6, 7); g.lineTo(6, 7); g.moveTo(0, 1); g.lineTo(0, 13); g.stroke();
        }
    }

    private showPreview(slot: OwnedSlot): void {
        const inst = slot.inst;
        if (!inst || this.overlay.active) return;
        this.previewName.string = `${inst.name}  Lv${inst.level ?? 1}`;
        this.previewName.color = SHOP.gold;
        const desc = this.description(inst).replace(/｜/g, ' · ');
        this.previewDesc.string = desc.length > 44 ? `${desc.slice(0, 44)}…` : desc;
        this.previewMeta.string = `${inst.category === '功能' ? '功能 · 不占格' : '占用 1 个技能格'}  ·  点击查看详情`;
        this.help.node.active = false;
        this.preview.active = true;
    }

    private hidePreview(): void {
        this.preview.active = false; this.help.node.active = true;
    }

    private open(slot: OwnedSlot): void {
        if (!slot.inst || (this.ctx?.owned() ?? []).indexOf(slot.inst) < 0) return;
        this.sound(); this.hidePreview(); this.selected = slot.inst; this.confirming = false;
        this.overlay.setSiblingIndex(this.overlay.parent!.children.length - 1);
        this.overlay.active = true; this.renderDetail(); this.paintSlot(slot);
    }

    private description(inst: AugDef): string { return inst.desc || inst.descAt?.(inst.level ?? 1) || '暂无效果说明'; }

    private sellValue(inst: AugDef): number { return this.ctx?.sellValue?.(inst) ?? Math.round((inst.paid ?? 0) * 0.75); }

    private renderDetail(): void {
        const inst = this.selected!;
        const slotText = inst.category === '功能' ? '功能强化 · 不占格' : `${inst.category}强化 · 占用 1 格`;
        this.detailTitle.string = this.confirming ? `确认卖出 · ${inst.name}` : inst.name;
        this.detailTitle.color = SHOP.text;
        this.detailMeta.string = `Lv${inst.level ?? 1} · ${RARITY_LABEL[inst.rarity]} · ${slotText}`;
        applyArtSprite(this.detailIcon, `ui_icon_${inst.icon}`);
        this.reader.setSections([{ title: this.confirming ? '卖出后失去以下效果' : '当前完整效果', text: this.description(inst).replace(/｜/g, '\n\n') }]);
        this.refund.string = `累计实付 ${inst.paid ?? 0} 金币   ·   回收 ${this.sellValue(inst)} 金币`;
        this.warning.string = this.confirming
            ? inst.category === '功能' ? '仅卖出当前这一份功能强化，其余同名强化保留。' : '移除当前强化并释放 1 个技能格，本局可重新购入。'
            : '仅在确认卖出后移除强化；升级花费已计入累计实付。';
        // 两个阶段交换位置：连续点击详情里的出售按钮只会取消确认。
        this.saleButton.setPosition(new Vec3(this.confirming ? 156 : -156, -202, 0));
        this.backButton.setPosition(new Vec3(this.confirming ? -156 : 156, -202, 0));
        this.saleLabel.string = `${this.confirming ? '确认卖出' : '出售强化'}  +${this.sellValue(inst)}`;
        this.backLabel.string = this.confirming ? '取消卖出' : '关闭详情';
    }

    private requestSale(): void {
        const inst = this.selected;
        if (!inst || (this.ctx?.owned() ?? []).indexOf(inst) < 0) { this.close(); this.refresh(); return; }
        this.sound();
        if (!this.confirming) { this.confirming = true; this.renderDetail(); return; }
        // 先关闭确认，避免重复事件对同一实例再次成交；上下文收到精确实例。
        this.close();
        const sold = !!this.ctx?.sell(inst);
        this.help.string = sold ? `已卖出 ${inst.name}\n回收 ${this.sellValue(inst)} 金币` : '出售失败，强化仍保留\n请重新打开详情';
        this.refresh(); this.changed();
    }

    private back(): void {
        this.sound();
        if (this.confirming) { this.confirming = false; this.renderDetail(); }
        else this.close();
    }

    private close(): void {
        this.selected = undefined; this.confirming = false;
        this.overlay.active = false;
        for (const slot of [...this.skills, ...this.functions]) this.paintSlot(slot);
    }

    private changePage(step: number): void {
        const count = (this.ctx?.owned() ?? []).filter(inst => inst.category === '功能').length;
        const last = Math.max(0, Math.ceil(count / this.functions.length) - 1);
        const page = Math.max(0, Math.min(last, this.page + step));
        if (page !== this.page) { this.sound(); this.page = page; this.refresh(); }
    }

    private label(parent: Node, name: string, x: number, y: number, w: number, h: number,
        size: number, color = SHOP.text): Label {
        const node = new Node(name); node.setParent(parent); node.setPosition(new Vec3(x, y, 0));
        node.addComponent(UITransform).setContentSize(w, h);
        const label = node.addComponent(Label);
        label.fontSize = size; label.lineHeight = size + 5; label.color = color;
        label.horizontalAlign = HorizontalTextAlignment.LEFT; label.verticalAlign = VerticalTextAlignment.CENTER;
        label.overflow = Label.Overflow.SHRINK; label.enableWrapText = true;
        styleLabel(label, { outline: false, bold: size >= 18 });
        return label;
    }

    private button(parent: Node, name: string, text: string, x: number, y: number, w: number, h: number,
        activate: () => void, color = SHOP.button): { node: Node; label: Label; skin: HexButtonSkin } {
        const node = new Node(name); node.setParent(parent); node.setPosition(new Vec3(x, y, 0));
        node.addComponent(UITransform).setContentSize(w, h);
        const skin = applyHexButtonSkin(node, w, h, color, false, { flat: true });
        const label = this.label(node, 'Label', 0, 0, w - 10, h - 4, w < 60 ? 20 : 17);
        label.string = text; label.horizontalAlign = HorizontalTextAlignment.CENTER;
        node.on(Node.EventType.TOUCH_END, (event: any) => { event.propagationStopped = true; activate(); });
        return { node, label, skin };
    }
}
