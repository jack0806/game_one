'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {Graphics}=require('cc');
const {CodexDetailView}=require('../dist/ui/CodexDetailView');

function reader(autoHideScrollbar) {
    const view=Object.create(CodexDetailView.prototype);
    view.options={autoHideScrollbar};view.height=224;view.bar={active:true};view.barGraphics=new Graphics();
    view.range=0;view.scroll={getMaxScrollOffset:()=>({y:view.range}),getScrollOffset:()=>({y:0})};
    return view;
}

test('强化短说明不显示滚动条，换成长说明后显示，换回短说明后再次隐藏',()=>{
    const view=reader(true);
    view.drawBar();assert.equal(view.bar.active,false);
    view.range=500;view.drawBar();assert.equal(view.bar.active,true);
    assert.ok(view.thumbHeight<view.height);
    view.range=0;view.drawBar();assert.equal(view.bar.active,false);
});

test('图鉴阅读器未启用自动隐藏时保留既有滚动条行为',()=>{
    const view=reader(undefined);view.drawBar();assert.equal(view.bar.active,true);
});
