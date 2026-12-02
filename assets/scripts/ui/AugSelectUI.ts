import {
    _decorator, Component, Node, Label, Graphics, Sprite,
    Color, Vec3, UITransform, HorizontalTextAlignment, VerticalTextAlignment
} from 'cc';
import { AugDef } from '../data/AugmentDB';
import { RARITY_COLOR, RARITY_LABEL } from '../core/Constants';
import { AugmentCardFx, drawAugmentCardFace } from './AugmentCardFx';
import { styleLabel } from '../core/LabelUtils';
import { applyArtSprite } from '../core/SpriteUtils';
import { applyHexButtonSkin, attachEnableRedraw, HexButtonSkin,
    keyboardFocusTarget, registerKeyboardFocus,
    AUGMENT_SHOP_PALETTE as SHOP } from '../core/UIStyle';
import { visibleDesignWidth } from '../core/ScreenFit';
import { OwnedAugmentBar } from './OwnedAugmentBar';

const { ccclass } = _decorator;

interface CardSlot {
    root:        Node;
    receipt:     Node;
    bg:          Graphics;
    iconSprite:  Sprite;
    tierLabel:   Label;
    nameLabel:   Label;
    descLabel:   Label;
    rarityLabel: Label;
    priceLabel:  Label;
    /** 左上角出现率徽标：本卡稀有度在本波的出现概率（随刷新/波次更新）。 */
    odds:        Label;
    /** 固定按钮（卡片左上角小页签）：刷新时保留该卡，定价+5%（一次性）。 */
    pinBtn:      Node;
    pinSkin:     HexButtonSkin;
    pinLabel:    Label;
}

/** 商店上下文： GameManager 提供（金币/购买/固定/刷新/卖出/继续）。 */
export interface AugShopCtx {
    gold(): number;
    buy(card: AugDef): boolean;
    /** 固定强化：收取一次性 +5% 附加费（同一强化只收一次），刷新与下次开页都保留。 */
    pin(card: AugDef): void;
    /** 取消固定：解除跨波保留（附加费不退）。 */
    unpin(card: AugDef): void;
    /** 当前固定中的海克斯 id（开页回显"已固定"状态）。 */
    pinnedIds(): string[];
    refreshCost(): number;
    /** 剩余免费刷新次数（开局战备包显示在刷新按钮上；缺省按 0）。 */
    freeRefreshes?: () => number;
    refresh(): AugDef[] | null;
    owned(): AugDef[];
    /** 与实际退款共用管理器计价，包含该份强化历次升级的实付。 */
    sellValue?(inst: AugDef): number;
    sell(inst: AugDef): boolean;
    /** 当前波次三档稀有度的出现概率（百分比，和为 100）。 */
    odds(): { silver: number; gold: number; prismatic: number };
    /** 技能格上限（兑换台「战术扩容」后为 6；缺省按 5 显示）。 */
    slotCap?(): number;
    done(): void;
}

/**
 * AugSelectUI — 每波清场后的海克斯商店（《海克斯.docx》）。
 * 三张卡按稀有度定价，可花钱刷新（首次 5 金币，3 次后每次溢价 75%），
 * 也可卖出已持有海克斯（回收购买价 75%）。跳过则直接进入下一波。
 * 卡片左上角"固定 +5%"页签：刷新与后续波次开页都保留该卡（占前几张，
 * 见 AugmentManager.pinCard/shopOptions），代价是该卡定价 +5%
 * （同一强化无论固定几次只收一次附加费）；购买后自动解除固定。
 */
@ccclass('AugSelectUI')
export class AugSelectUI extends Component {
    private _cards:    CardSlot[] = [];
    private _ownedBar?: OwnedAugmentBar;
    private _goldLbl!: Label;
    private _oddsLbl!: Label;
    private _refreshLbl!: Label;
    private _refreshSkin!: HexButtonSkin;
    private _options:  AugDef[]  = [];
    private _bought:   Set<string> = new Set();
    /** 固定中的强化 id：本页刷新不被替换，且跨波次保留（show 时从 ctx 恢复）。 */
    private _pinned:   Set<string> = new Set();
    private _ctx?:     AugShopCtx;
    private _dimNode!: Node;
    private _drawDim!: () => void;
    /** 购买碎裂特效层：建在卡片之后、按钮/弹窗之前——碎片盖住卡片但压不过模态。 */
    private _shatterRoot!: Node;
    /** 各次购买独立播放，支持连续购买多张。 */
    private _shatterFxs: AugmentCardFx[] = [];
    /** 标题后缀「· 开局战备包」（战备包模式显示，普通波次隐藏）。 */
    private _titleSuffix?: Label;
    private _continueLbl!: Label;
    onButtonSfx?: () => void;
    onPickSfx?: () => void;

    private readonly CARD_W = 380;
    private readonly CARD_H = 348;
    private readonly GAP    = 26;

    onLoad() {
        this._buildDimmer();
        this._buildTitle();
        this._buildCards();
        // 碎裂特效层建在卡片与操作行之间：碎片盖在卡面之上、按钮与卖出弹窗之下
        this._shatterRoot = new Node('ShatterFx');
        this._shatterRoot.setParent(this.node);
        this._buildActionRow();
        this._ownedBar = new OwnedAugmentBar(this.node, () => this._populate(), () => this.onButtonSfx?.());
        this.node.active = false;
    }

    // ── public API ────────────────────────────────────────────

    show(options: AugDef[], ctx: AugShopCtx, starter = false) {
        this._clearShatter();
        this._options = options;
        this._ctx     = ctx;
        this._bought  = new Set();
        // 固定状态跨波次保留：从管理器恢复"已固定"回显与刷新保留逻辑
        this._pinned  = new Set(ctx.pinnedIds());
        this._ownedBar?.show(ctx);
        // 开局战备包模式：标题后缀亮出、按钮为「开始战斗」（随时结束战备期）；
        // 普通波清空无后缀、按钮为「继续战斗」
        if (this._titleSuffix) this._titleSuffix.node.active = starter;
        if (this._continueLbl) this._continueLbl.string = starter ? '开始战斗' : '继续战斗';
        // 三选一是模态弹窗，必须盖在商店等后创建的面板之上：每次显示都把本节点
        // 移到 UI 层末尾（绘制顺序最顶），否则会被商店商品压在下面。
        if (this.node.parent) this.node.setSiblingIndex(this.node.parent.children.length - 1);
        // 先激活再填充：Graphics 在未激活节点上下发的绘制命令，激活后会丢失。
        this.node.active = true;
        this.fitToVisible();
        this._populate();
    }

    hide() { this._clearShatter(); this._ownedBar?.hide(); this.node.active = false; }

    onDisable() { this._clearShatter(); this._ownedBar?.hide(); }
    onDestroy() { this._clearShatter(); }

    handleEscape(): boolean { return this._ownedBar?.handleEscape() ?? false; }

    fitToVisible(): void {
        if (!this._dimNode) return;
        this._dimNode.getComponent(UITransform)!.setContentSize(visibleDesignWidth(), 720);
        this._drawDim();
        this._ownedBar?.fitToVisible();
    }

    // ── builders ──────────────────────────────────────────────

    private _buildDimmer() {
        const n = new Node('Dimmer'); n.setParent(this.node);
        n.addComponent(UITransform).setContentSize(visibleDesignWidth(), 720);
        this._dimNode = n;
        const g = n.addComponent(Graphics);
        // 完全不透明遮罩：弹窗期间压住底下的商店商品/战场画面，避免文字被
        // 压花的商品图标干扰(见用户反馈"移到上面 为不透明模式")。
        const draw = () => {
            g.clear();
            g.fillColor = SHOP.background;
            const width = visibleDesignWidth();
            g.fillRect(-width / 2, -360, width, 720);
        };
        this._drawDim = draw;
        draw();
        // 遮罩是构建期一次性绘制：节点 停用→再激活（如神秘强化二级弹窗往返回来）
        // 后内容会丢、战场会透出来，激活时重画兜底。
        attachEnableRedraw(n, draw);
    }

    private _buildTitle() {
        const n = new Node('Title'); n.setParent(this.node);
        n.setPosition(new Vec3(-492, 310, 0));
        n.addComponent(UITransform).setContentSize(208, 40);
        const lbl = n.addComponent(Label);
        lbl.string = '海克斯强化';
        lbl.fontSize = 26;
        lbl.lineHeight = 34;
        lbl.overflow = Label.Overflow.SHRINK;
        lbl.color = SHOP.text;
        lbl.horizontalAlign = HorizontalTextAlignment.LEFT;
        styleLabel(lbl, { outline: false });

        // 标题后缀：开局战备包模式下显示（show 时切换显隐）
        const suffix = new Node('TitleSuffix'); suffix.setParent(this.node);
        suffix.setPosition(new Vec3(-210, 282, 0));
        suffix.addComponent(UITransform).setContentSize(280, 22);
        const slbl = suffix.addComponent(Label);
        slbl.string = '· 开局战备包';
        slbl.fontSize = 13;
        slbl.lineHeight = 18;
        slbl.overflow = Label.Overflow.SHRINK;
        slbl.color = SHOP.gold;
        slbl.horizontalAlign = HorizontalTextAlignment.LEFT;
        styleLabel(slbl, { outline: false });
        suffix.active = false;
        this._titleSuffix = slbl;

        const g = new Node('Gold'); g.setParent(this.node);
        g.setPosition(new Vec3(486, 310, 0));
        g.addComponent(UITransform).setContentSize(220, 36);
        this._goldLbl = g.addComponent(Label);
        this._goldLbl.fontSize = 22;
        this._goldLbl.lineHeight = 28;
        this._goldLbl.overflow = Label.Overflow.SHRINK;
        this._goldLbl.color = SHOP.gold;
        this._goldLbl.horizontalAlign = HorizontalTextAlignment.RIGHT;
        styleLabel(this._goldLbl, { outline: false });

        // 海克斯强度标注：三档稀有度本波出现率（与 rollOptions 权重同源）
        const oN = new Node('Odds'); oN.setParent(this.node);
        oN.setPosition(new Vec3(-128, 310, 0));
        oN.addComponent(UITransform).setContentSize(480, 24);
        this._oddsLbl = oN.addComponent(Label);
        this._oddsLbl.fontSize = 13;
        this._oddsLbl.lineHeight = 18;
        this._oddsLbl.overflow = Label.Overflow.SHRINK;
        this._oddsLbl.color = SHOP.muted;
        this._oddsLbl.horizontalAlign = HorizontalTextAlignment.LEFT;
        styleLabel(this._oddsLbl, { outline: false, bold: false });
    }

    private _buildCards() {
        const total = 3 * this.CARD_W + 2 * this.GAP;
        const x0    = -total / 2 + this.CARD_W / 2;
        for (let i = 0; i < 3; i++) {
            this._cards.push(this._mkCard(i, x0 + i * (this.CARD_W + this.GAP)));
        }
    }

    private _mkCard(idx: number, cx: number): CardSlot {
        // 卡牌解体后只保留终端回执，避免完整的“已售出”卡面削弱碎裂感。
        const receipt = new Node(`Receipt${idx}`); receipt.setParent(this.node);
        receipt.setPosition(new Vec3(cx, 50, 0));
        const receiptG = receipt.addComponent(Graphics);
        const drawReceipt = () => {
            receiptG.clear();
            receiptG.strokeColor = SHOP.gold; receiptG.lineWidth = 2;
            receiptG.moveTo(-48, 0); receiptG.lineTo(-43, -5); receiptG.lineTo(-34, 6); receiptG.stroke();
        };
        drawReceipt(); attachEnableRedraw(receipt, drawReceipt);
        const receiptText = new Node('Status'); receiptText.setParent(receipt);
        receiptText.setPosition(14, 0, 0);
        receiptText.addComponent(UITransform).setContentSize(100, 30);
        const receiptLabel = receiptText.addComponent(Label);
        receiptLabel.string = '已装载'; receiptLabel.fontSize = 16;
        receiptLabel.color = new Color(142, 180, 190, 210);
        styleLabel(receiptLabel, { outline: false });
        receipt.active = false;
        const root = new Node(`Card${idx}`); root.setParent(this.node);
        root.setPosition(new Vec3(cx, 50, 0));
        root.addComponent(UITransform).setContentSize(this.CARD_W, this.CARD_H);

        // background graphics
        const bgN = new Node('Bg'); bgN.setParent(root);
        const bg  = bgN.addComponent(Graphics);

        // 稀有度是卡面角落的文字标识，不再铺设彩色顶条。
        const rN = new Node('Rar'); rN.setParent(root);
        rN.setPosition(new Vec3(-126, -138, 0));
        rN.addComponent(UITransform).setContentSize(80, 28);
        const rarityLabel = rN.addComponent(Label);
        rarityLabel.fontSize = 12;
        rarityLabel.overflow = Label.Overflow.SHRINK;
        rarityLabel.lineHeight = 18;
        rarityLabel.horizontalAlign = HorizontalTextAlignment.LEFT;
        styleLabel(rarityLabel, { outline: false, bold: false });

        // 档位（银/金/彩即 Lv.1/2/3）—— 纯文本与说明文字同字体，星形符号在部分字体下描边发虚
        const tN = new Node('Tier'); tN.setParent(root);
        tN.setPosition(new Vec3(54, 78, 0));
        tN.addComponent(UITransform).setContentSize(212, 30);
        const tierLabel = tN.addComponent(Label);
        tierLabel.fontSize = 12; tierLabel.color = SHOP.cardMuted;
        tierLabel.lineHeight = 18;
        tierLabel.overflow = Label.Overflow.SHRINK;
        tierLabel.horizontalAlign = HorizontalTextAlignment.LEFT;
        styleLabel(tierLabel, { outline: false, bold: false });

        // name
        const nN = new Node('Name'); nN.setParent(root);
        nN.setPosition(new Vec3(54, 116, 0));
        nN.addComponent(UITransform).setContentSize(212, 40);
        const nameLabel = nN.addComponent(Label);
        nameLabel.fontSize = 24; nameLabel.color = SHOP.ink;
        nameLabel.lineHeight = 32;
        nameLabel.overflow = Label.Overflow.SHRINK;
        nameLabel.horizontalAlign = HorizontalTextAlignment.LEFT;
        styleLabel(nameLabel, { outline: false });

        // 词条图标承担卡片的第一视觉焦点。
        const iN = new Node('Icon'); iN.setParent(root);
        iN.setPosition(new Vec3(-118, 104, 0));
        iN.addComponent(UITransform).setContentSize(88, 88);
        const iconSprite = iN.addComponent(Sprite);
        iconSprite.sizeMode = Sprite.SizeMode.CUSTOM;

        // desc (word-wrap)
        const dN = new Node('Desc'); dN.setParent(root);
        dN.setPosition(new Vec3(0, -34, 0));
        dN.addComponent(UITransform).setContentSize(this.CARD_W - 48, 148);
        const descLabel = dN.addComponent(Label);
        descLabel.fontSize = 15;
        descLabel.lineHeight = 22;
        descLabel.color = SHOP.ink;
        descLabel.horizontalAlign = HorizontalTextAlignment.LEFT;
        descLabel.verticalAlign = VerticalTextAlignment.TOP;
        descLabel.overflow = Label.Overflow.SHRINK;
        descLabel.enableWrapText = true;
        styleLabel(descLabel, { outline: false, bold: false });

        // 售价
        const pN = new Node('Price'); pN.setParent(root);
        pN.setPosition(new Vec3(this.CARD_W / 2 - 95, -this.CARD_H / 2 + 38, 0));
        pN.addComponent(UITransform).setContentSize(138, 36);
        const priceLabel = pN.addComponent(Label);
        priceLabel.fontSize = 14;
        priceLabel.lineHeight = 20;
        priceLabel.overflow = Label.Overflow.SHRINK;
        priceLabel.color = SHOP.text;
        styleLabel(priceLabel, { outline: false });

        root.on(Node.EventType.TOUCH_END, () => this._buy(idx), this);
        // 点击热区始终与卡片尺寸一致，悬停由描边反馈。
        registerKeyboardFocus(root, this.CARD_W, this.CARD_H, {
            isDisabled: () => {
                const aug = this._options[idx];
                return !aug || this._bought.has(aug.id) || (this._ctx?.gold() ?? 0) < (aug._price ?? 0);
            },
        });

        // 固定页签：贴在卡片左上角边框外，避免与稀有度/档位文字争位。
        // 命中后必须阻断冒泡——否则同一触摸会先固定再触发整卡购买。
        const pinBtn = new Node('PinBtn'); pinBtn.setParent(root);
        // 独立操作行与卡面保留 16px 净距，避免按钮底边贴住卡面顶边。
        pinBtn.setPosition(new Vec3(-this.CARD_W / 2 + 48, this.CARD_H / 2 + 30, 0));
        pinBtn.addComponent(UITransform).setContentSize(92, 28);
        const pinSkin = applyHexButtonSkin(pinBtn, 92, 28, SHOP.button, false, { flat: true });
        const pl = new Node('L'); pl.setParent(pinBtn);
        pl.addComponent(UITransform).setContentSize(88, 28);
        const pinLabel = pl.addComponent(Label);
        pinLabel.fontSize = 13;
        pinLabel.lineHeight = 18;
        pinLabel.overflow = Label.Overflow.SHRINK;
        pinLabel.color = SHOP.text;
        styleLabel(pinLabel, { outline: false, bold: false });
        pinBtn.on(Node.EventType.TOUCH_END, (ev: any) => {
            ev.propagationStopped = true;
            this._togglePin(idx);
        }, this);
        registerKeyboardFocus(pinBtn, 92, 28, {
            isDisabled: () => !this._options[idx] || this._bought.has(this._options[idx].id),
        });

        // 出现率徽标：贴在卡片右上角边框外（左上角让位给固定页签），
        // 显示本卡稀有度在本波的出现概率（文案由 _populate 按稀有度从
        // ctx.odds() 回填，随刷新/波次实时变化）。
        const oddsN = new Node('OddsTag'); oddsN.setParent(root);
        oddsN.setPosition(new Vec3(this.CARD_W / 2 - 56, this.CARD_H / 2 + 30, 0));
        oddsN.addComponent(UITransform).setContentSize(110, 28);
        const oddsLbl = oddsN.addComponent(Label);
        oddsLbl.fontSize = 13;
        oddsLbl.lineHeight = 18;
        oddsLbl.overflow = Label.Overflow.SHRINK;
        oddsLbl.color = SHOP.muted;
        styleLabel(oddsLbl, { outline: false, bold: false });

        return { root, receipt, bg, iconSprite, tierLabel, nameLabel, descLabel, rarityLabel, priceLabel,
                 odds: oddsLbl, pinBtn, pinSkin, pinLabel };
    }

    /** 刷新 / 跳过 按钮。 */
    private _buildActionRow() {
        const refresh = new Node('RefreshBtn'); refresh.setParent(this.node);
        refresh.setPosition(new Vec3(-530, -164, 0));
        refresh.addComponent(UITransform).setContentSize(132, 38);
        this._refreshSkin = applyHexButtonSkin(refresh, 132, 38, SHOP.button, false, { flat: true });
        const rl = new Node('L'); rl.setParent(refresh);
        rl.addComponent(UITransform).setContentSize(128, 36);
        this._refreshLbl = rl.addComponent(Label);
        this._refreshLbl.fontSize = 14;
        this._refreshLbl.lineHeight = 20;
        this._refreshLbl.overflow = Label.Overflow.SHRINK;
        this._refreshLbl.color = SHOP.text;
        styleLabel(this._refreshLbl, { outline: false });
        refresh.on(Node.EventType.TOUCH_END, () => this._refresh(), this);

        const hint = new Node('PinHint'); hint.setParent(this.node);
        hint.setPosition(new Vec3(-282, -164, 0));
        hint.addComponent(UITransform).setContentSize(320, 30);
        const hintLabel = hint.addComponent(Label);
        hintLabel.string = '已固定的强化会保留至下一波'; hintLabel.fontSize = 12;
        hintLabel.lineHeight = 18;
        hintLabel.overflow = Label.Overflow.SHRINK;
        hintLabel.color = SHOP.muted; hintLabel.horizontalAlign = HorizontalTextAlignment.LEFT;
        styleLabel(hintLabel, { outline: false, bold: false });

        const skip = new Node('SkipBtn'); skip.setParent(this.node);
        skip.setPosition(new Vec3(530, -164, 0));
        skip.addComponent(UITransform).setContentSize(132, 38);
        applyHexButtonSkin(skip, 132, 38, SHOP.action, false, { flat: true });
        const sl = new Node('L'); sl.setParent(skip);
        sl.addComponent(UITransform).setContentSize(128, 36);
        const skl = sl.addComponent(Label);
        skl.string = '继续战斗'; skl.fontSize = 14;
        skl.lineHeight = 20;
        skl.overflow = Label.Overflow.SHRINK;
        skl.color = SHOP.ink;
        styleLabel(skl, { outline: false });
        this._continueLbl = skl;
        skip.on(Node.EventType.TOUCH_END, () => this._skip(), this);
    }

    // ── 交互 ──────────────────────────────────────────────────

    private _populate() {
        const gold = this._ctx?.gold() ?? 0;
        this._goldLbl.string = `金币 ${gold.toLocaleString()}`;
        // 本波三档出现率（顶部总览 + 每张卡左上角的稀有度徽标共用）
        const odds = this._ctx?.odds();

        for (let i = 0; i < 3; i++) {
            const aug = this._options[i];
            const c   = this._cards[i];
            const sold = !!aug && this._bought.has(aug.id);
            c.receipt.active = sold;
            c.root.active = !!aug && !sold;
            if (aug && !sold) this._paintCard(c, aug, gold, odds);
        }

        // 再来一次·强化版(hex29)：refreshCost() 返回 0 表示免费刷新次数未用完
        const refreshCost = this._ctx?.refreshCost() ?? 5;
        const freeRefresh = refreshCost <= 0;
        const canRefresh = freeRefresh || gold >= refreshCost;
        // 免费刷新把剩余次数直接标在按钮上（开局战备包场景）
        const freeLeft = this._ctx?.freeRefreshes?.() ?? 0;
        this._refreshLbl.string = freeRefresh ? `免费刷新（剩 ${freeLeft}）`
            : canRefresh ? `刷新 ${refreshCost} 金币` : `刷新需 ${refreshCost} 金币`;
        this._refreshSkin.setDisabled(!canRefresh);
        this._refreshLbl.color = canRefresh ? SHOP.text : SHOP.muted;
        if (odds) {
            this._oddsLbl.string =
                `本波出现率   银色 ${odds.silver}%   ·   金色 ${odds.gold}%   ·   彩色 ${odds.prismatic}%`;
        }
        this._refreshChips();
    }

    private _paintCard(c: CardSlot, aug: AugDef, gold: number, odds?: { silver: number; gold: number; prismatic: number }) {
        const hex = RARITY_COLOR[aug.rarity] ?? '#888888';
        const col = Color.fromHEX(new Color(), hex);

        drawAugmentCardFace(c.bg, this.CARD_W, this.CARD_H, col);

        const price = aug._price ?? 0;
        const afford = gold >= price;
        c.rarityLabel.string = (RARITY_LABEL[aug.rarity] ?? aug.rarity) + (aug.oneShot ? ' · 一次性' : '');
        c.rarityLabel.color = aug.rarity === 'prismatic' ? new Color(119, 83, 106, 255) : SHOP.cardMuted;
        const lvl = aug.level ?? 1;
        const category = aug.category === '功能' ? '功能强化 · 不占格' : `${aug.category}强化`;
        c.tierLabel.string = `${category} · ${aug.oneShot ? '一次性' : `Lv.${lvl}`}`;
        if ((aug as any)._isUpgrade) c.tierLabel.string = `${category} · 升级至 Lv.${lvl}`;
        c.nameLabel.string = aug.name;
        c.descLabel.string = aug.desc ?? '';
        c.priceLabel.string = afford ? `${price} 金币  购入` : `金币不足 · ${price}`;
        c.priceLabel.color = afford ? SHOP.text : new Color(246, 181, 165, 255);
        c.iconSprite.color  = Color.WHITE;
        applyArtSprite(c.iconSprite, `ui_icon_${aug.icon}`);
        // 右上角出现率徽标：本卡稀有度在本波的出现概率（随刷新/波次实时变化）
        if (c.odds) {
            const pct = aug.rarity === 'gold' ? odds?.gold
                : aug.rarity === 'prismatic' ? odds?.prismatic
                : odds?.silver;
            c.odds.string = `出现率 ${pct ?? 0}%`;
            c.odds.node.active = true;
        }
        // 固定页签：已固定金色调；固定过的卡片售价已含一次性 +5% 附加费
        const pinned = this._pinned.has(aug.id);
        c.pinLabel.string = pinned ? '已固定' : '固定 +5%';
        c.pinSkin.setAccent(pinned ? SHOP.action : SHOP.button);
        c.pinLabel.color = pinned ? SHOP.ink : SHOP.text;
        c.pinBtn.active = true;
    }

    private _refreshChips() { this._ownedBar?.refresh(); }

    private _buy(idx: number) {
        const aug = this._options[idx];
        if (!aug || this._bought.has(aug.id)) { this.onButtonSfx?.(); return; }
        let ok = false;
        try {
            ok = !!this._ctx?.buy(aug);
        } catch (e) {
            // 2026-11-12 线上反馈排查：真机出现"扣了钱但卡未标记已购入"。若购买
            // 链路中途抛异常（金币已扣/装备已入列都发生在 equip 内部），以实际
            // 持有状态回填成败，保证 UI 与数据一致，并打出根因日志。
            console.warn('[AugSelectUI] ctx.buy 抛异常，按实际持有状态回填:', e);
            ok = !!this._ctx?.owned?.().some(o => o.id === aug.id);
        }
        if (ok) {
            this._bought.add(aug.id);
            // 反馈层（解固定/碎裂特效/音效）异常不允许吞掉购买结果
            try {
                // 买入即解除固定（equip 侧已 unpinCard）：同步清 UI 本地固定标记——
                // 否则本页刷新仍按固定卡把已购卡按原档位/原价顶回货架，可反复购买
                this._pinned.delete(aug.id);
                // 成交后播放独立卡面快照，原卡立即退出交互与键盘焦点。
                this._cardShatter(idx, aug.rarity);
                this.onPickSfx?.();
            } catch (e) {
                console.warn('[AugSelectUI] 购买反馈异常（购买本身已成功）:', e);
                this._clearShatter();
            }
        } else {
            this.onButtonSfx?.();
        }
        this._populate();
        if (this._bought.has(aug.id)) keyboardFocusTarget(this._cards[idx].root)?.setFocused(false);
    }

    /** 只采样纯图文节点，不复制卡片/固定按钮的输入事件。 */
    private _cardShatter(idx: number, rarity: AugDef['rarity']): void {
        const card = this._cards[idx];
        if (!card || !this._shatterRoot) return;
        const col = Color.fromHEX(new Color(), RARITY_COLOR[rarity] ?? '#888888');
        this._shatterFxs.push(new AugmentCardFx(this._shatterRoot, card.root,
            this.CARD_W, this.CARD_H, col, [card.rarityLabel.node, card.tierLabel.node,
                card.nameLabel.node, card.iconSprite.node, card.descLabel.node, card.priceLabel.node],
            rarity));
    }

    private _clearShatter(): void {
        for (const f of this._shatterFxs) f.destroy();
        this._shatterFxs = [];
        // 构造特效中途异常的半成品也要回收，不能留下一张悬空快照。
        for (const child of this._shatterRoot?.children ?? []) {
            child.active = false;
            child.destroy();
        }
    }

    update(dt: number) {
        if (!this._shatterFxs.length) return;
        try {
            for (let i = this._shatterFxs.length - 1; i >= 0; i--) {
                const f = this._shatterFxs[i];
                if (f.update(dt)) { f.destroy(); this._shatterFxs.splice(i, 1); }
            }
        } catch (e) {
            console.warn('[AugSelectUI] 碎裂特效更新异常，已清场:', e);
            this._clearShatter();
        }
    }

    private _refresh() {
        if ((this._ctx?.gold() ?? 0) < (this._ctx?.refreshCost() ?? 5)) {
            this.onButtonSfx?.();
            return;
        }
        const next = this._ctx?.refresh();
        this.onButtonSfx?.();
        if (next) {
            this._clearShatter();
            // 固定的强化不被刷新替换：保持原槽位（连同已上浮的定价）。
            const pinnedKeep = this._options.map(a => (a && this._pinned.has(a.id)) ? a : null);
            for (let i = 0; i < pinnedKeep.length && i < next.length; i++) {
                if (pinnedKeep[i]) next[i] = pinnedKeep[i]!;
            }
            this._options = next;
            this._bought = new Set();
        }
        this._populate();
    }

    /**
     * 固定强化：刷新与后续波次开页都保留该卡。首次固定通过 ctx.pin 收取
     * 一次性 +5% 附加费（同一强化反复固定/后续波次再固定都不叠加）；
     * 取消固定只解除保留，已收的附加费不退（防固定↔取消刷价）。
     */
    private _togglePin(idx: number) {
        const aug = this._options[idx];
        if (!aug || this._bought.has(aug.id)) { this.onButtonSfx?.(); return; }
        if (this._pinned.has(aug.id)) {
            this._pinned.delete(aug.id);
            this._ctx?.unpin?.(aug);
        } else {
            this._pinned.add(aug.id);
            this._ctx?.pin?.(aug);
        }
        this.onButtonSfx?.();
        this._populate();
    }

    private _skip() {
        this.onButtonSfx?.();
        this.hide();
        this._ctx?.done();
    }
}
