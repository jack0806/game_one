'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createRequire } = require('node:module');
const cc = require('cc');
const { keyboardFocusTarget, isKeyboardModalScope } = require('../dist/core/UIStyle');
const { AugmentManager } = require('../dist/systems/AugmentManager');
const { AUGMENT_DB } = require('../dist/data/AugmentDB');
const { makeMockGame, makePlayer } = require('./mockGame');

Object.assign(cc.Node.EventType, { MOUSE_ENTER: 'mouse-enter', MOUSE_LEAVE: 'mouse-leave', TOUCH_CANCEL: 'touch-cancel' });
class TestNode extends cc.Node {
    get parent() { return this._parent; }
    on(type, fn, target) { (this.handlers ??= []).push({type, fn, target}); return this; }
    emit(type) { for(const h of this.handlers ?? []) if(h.type === type) h.fn.call(h.target, { propagationStopped:false }); }
}
class Reader {
    constructor(parent, x, y, width, height) { Object.assign(this, {parent,x,y,width,height}); }
    setSections(sections) { this.sections = sections; }
}
const filename = path.join(__dirname, '../dist/ui/OwnedAugmentBar.js');
const compiledRequire = createRequire(filename);
const moduleBox = { exports:{} };
vm.runInNewContext(fs.readFileSync(filename, 'utf8'), {
    module:moduleBox, exports:moduleBox.exports,
    require:id => id === 'cc' ? {...cc, Node:TestNode}
        : id === './CodexDetailView' ? {CodexDetailView:Reader} : compiledRequire(id),
}, {filename});
const { OwnedAugmentBar } = moduleBox.exports;
const aug = (id, category='技能', extra={}) => ({id,name:id,category,icon:'hex01',rarity:'silver',level:1,paid:15,desc:'完整效果｜特权说明',...extra});
const click = node => node.emit(cc.Node.EventType.TOUCH_END);
const clickSlot = slot => click(slot.root.getChildByName('HitArea'));
function shop(initial=[], cap=5) {
    const model={owned:initial, gold:0, sold:[], changed:0, allowSale:true};
    const bar = new OwnedAugmentBar(new TestNode('Shop'),()=>model.changed++,()=>{});
    const ctx={owned:()=>model.owned,slotCap:()=>cap,sellValue:inst=>Math.round(inst.paid*.75),sell:inst=>{
        if(!model.allowSale) return false;
        const index=model.owned.indexOf(inst);
        if(index<0) return false;
        model.owned.splice(index,1);model.sold.push(inst);model.gold+=ctx.sellValue(inst);return true;
    }};
    bar.show(ctx);return {bar,model,ctx};
}

test('空构筑显示五个空技能槽，功能不占格；扩容显示六格且有真实图标和等级',()=>{
    const {bar}=shop();
    assert.equal(bar.skills.filter(s=>s.root.active).length,5);
    assert.match(bar.count.string,/0\/5/);assert.equal(bar.empty.node.active,true);
    assert.ok(bar.skills.every(s=>!s.inst));assert.equal(bar.overlay.active,false);
    const expanded=shop([aug('剑'),aug('暴击','功能')],6).bar;
    assert.equal(expanded.skills.filter(s=>s.root.active).length,6);
    assert.match(expanded.count.string,/1\/6/);assert.match(expanded.functionCount.string,/功能 1/);
    assert.equal(expanded.skills[0].icon.node.active,true);
    assert.equal(expanded.skills[0].level.string,'Lv1');
    assert.equal(keyboardFocusTarget(expanded.skills[1].root).isDisabled(),true);
});

test('功能分页独立于技能，首尾不越界，卖出末页最后一份后页码自动回退',()=>{
    const functions=Array.from({length:9},(_,i)=>aug('功能'+i,'功能'));
    const {bar,model}=shop([aug('常驻技能'),...functions]);
    const next=bar.pager.getChildByName('Next'),prev=bar.pager.getChildByName('Previous');
    click(prev);assert.equal(bar.page,0);
    click(next);click(next);click(next);assert.equal(bar.page,2);assert.equal(bar.pageLabel.string,'3/3');
    assert.equal(bar.functions[0].inst,functions[8]);assert.equal(bar.skills[0].inst.id,'常驻技能');
    assert.equal(bar.functions.filter(s=>s.root.active).length,1);
    clickSlot(bar.functions[0]);click(bar.saleButton);click(bar.saleButton);
    assert.equal(model.sold[0],functions[8]);assert.equal(bar.page,1);assert.equal(bar.pageLabel.string,'2/2');
});

test('悬停与键盘焦点显示摘要，点击打开完整可滚动详情，浏览不会出售',()=>{
    const effect='完整长说明'.repeat(80)+'｜特权·最后一条';
    const {bar,model}=shop([aug('长文','技能',{desc:effect})]);
    const slot=bar.skills[0],hit=slot.root.getChildByName('HitArea');
    hit.emit(cc.Node.EventType.MOUSE_ENTER);assert.equal(bar.preview.active,true);
    assert.ok(bar.previewDesc.string.length<effect.length);
    hit.emit(cc.Node.EventType.MOUSE_LEAVE);assert.equal(bar.preview.active,false);
    const focus=keyboardFocusTarget(slot.root);focus.setFocused(true);assert.equal(bar.preview.active,true);
    focus.activate();assert.equal(bar.preview.active,false);assert.equal(bar.overlay.active,true);
    assert.equal(isKeyboardModalScope(bar.overlay),true);
    assert.ok(bar.reader.sections[0].text.endsWith('特权·最后一条'));
    assert.equal(bar.reader.height,224);assert.equal(model.sold.length,0);
    assert.equal(bar.handleEscape(),true);assert.equal(bar.overlay.active,false);
});

test('详情出售先确认、取消不成交，确认位置与初始出售错开且只成交一次',()=>{
    const inst=aug('精准','功能',{paid:15});const {bar,model}=shop([inst]);
    clickSlot(bar.functions[0]);
    assert.match(bar.refund.string,/回收 11/);
    const originalX=bar.saleButton.position.x;
    click(bar.saleButton);assert.equal(model.sold.length,0);assert.equal(bar.confirming,true);
    assert.notEqual(bar.saleButton.position.x,originalX);assert.equal(bar.backButton.position.x,originalX);
    click(bar.backButton);assert.equal(bar.confirming,false);assert.equal(model.owned.length,1);
    click(bar.saleButton);click(bar.saleButton);click(bar.saleButton);
    assert.deepEqual(model.sold,[inst]);assert.equal(model.gold,11);assert.equal(model.changed,1);
    assert.equal(bar.overlay.active,false);assert.equal(bar.empty.node.active,true);
});

test('同名功能强化按当前选中实例出售，显示该份实付与退款，不影响另一份',()=>{
    const first=aug('同名','功能',{level:3,paid:300}),second=aug('同名','功能',{level:1,paid:30});
    const {bar,model}=shop([first,second]);
    clickSlot(bar.functions[1]);assert.match(bar.refund.string,/实付 30/);assert.match(bar.refund.string,/回收 23/);
    click(bar.saleButton);assert.match(bar.warning.string,/仅卖出当前这一份/);click(bar.saleButton);
    assert.equal(model.sold[0],second);assert.equal(model.owned[0],first);assert.equal(model.gold,23);
});

test('目标过期后不按同名替代实例成交，退款失败保留强化并允许重试',()=>{
    const original=aug('旧目标','功能'),replacement={...original};const {bar,model}=shop([original]);
    clickSlot(bar.functions[0]);model.owned=[replacement];click(bar.saleButton);
    assert.equal(model.sold.length,0);assert.equal(bar.overlay.active,false);assert.equal(model.owned[0],replacement);
    clickSlot(bar.functions[0]);model.allowSale=false;click(bar.saleButton);click(bar.saleButton);
    assert.equal(model.owned[0],replacement);assert.match(bar.help.string,/出售失败/);
    model.allowSale=true;clickSlot(bar.functions[0]);click(bar.saleButton);click(bar.saleButton);
    assert.equal(model.owned.length,0);
});

test('Esc 只逐级撤销和关闭，隐藏并重开商店不会残留目标或分页',()=>{
    const items=Array.from({length:6},(_,i)=>aug('功能'+i,'功能'));
    const {bar,ctx,model}=shop(items);
    click(bar.pager.getChildByName('Next'));clickSlot(bar.functions[0]);click(bar.saleButton);
    bar.handleEscape();assert.equal(bar.confirming,false);assert.equal(bar.overlay.active,true);
    bar.handleEscape();assert.equal(bar.overlay.active,false);assert.equal(bar.handleEscape(),false);
    clickSlot(bar.functions[0]);click(bar.saleButton);bar.hide();bar.show(ctx);
    assert.equal(bar.page,0);assert.equal(bar.selected,undefined);assert.equal(bar.confirming,false);
    assert.equal(bar.preview.active,false);assert.equal(bar.overlay.active,false);assert.equal(model.sold.length,0);
});

test('详情回收额使用上下文计价，升级累计实付与自定义回收率一致',()=>{
    const inst=aug('升级过','技能',{paid:250,level:3});const {bar,ctx}=shop([inst]);
    ctx.sellValue=value=>Math.round(value.paid*.6);clickSlot(bar.skills[0]);
    assert.match(bar.refund.string,/实付 250/);assert.match(bar.refund.string,/回收 150/);
});

test('管理器按实例卖出重复功能，旧的按ID卸下调用兼容，过期实例不会删掉同名对象',()=>{
    const am=new AugmentManager(),p=makePlayer({stats:{critRate:.1}}),game=makeMockGame();
    const def=AUGMENT_DB.find(v=>v.id==='hex07');
    const first={...def,level:3,paid:300},second={...def,level:1,paid:30};
    am.functional=[first,second];
    assert.equal(am.unequip(second,p,game),second);assert.deepEqual(am.functional,[first]);
    assert.equal(am.unequip({...first},p,game),null);assert.deepEqual(am.functional,[first]);
    assert.equal(am.unequip(first.id,p,game),first);assert.equal(am.functional.length,0);
});
