import test from 'node:test';
import assert from 'node:assert/strict';
import { createDrag, placement, resolveOverlayBounds } from '../overlay/main/overlay-position.js';

const displays = [
  {id:1, workArea:{x:0,y:0,width:1707,height:960}},
  {id:2, workArea:{x:-1536,y:-100,width:1536,height:840}}
];
const screen = {
  getAllDisplays: () => displays, getPrimaryDisplay: () => displays[0],
  getDisplayNearestPoint: p => displays[Number(p.x < 0)]
};

test('fractional DPI: 1000 moves do not compound position or dimensions', () => {
  let bounds = {x:200,y:100,width:440,height:660};
  const win = {isDestroyed:()=>false, getBounds:()=>bounds, setBounds:b=>{bounds={...b,x:b.x-1,width:b.width+1};}};
  const saved = [];
  const drag = createDrag(()=>win, b=>saved.push(b));
  drag.begin();
  for (let i=1; i<=1000; ++i) drag.move({dx:i%120,dy:i%80});
  drag.end(); drag.end(); drag.move({dx:12,dy:4});
  assert.deepEqual(saved,[{x:240,y:140,width:440,height:660}]);
  drag.begin(); drag.end();
  assert.equal(saved.length,1);
});

test('drag, snap, restore and monitor removal use the same logical work area', () => {
  for (const p of [{x:-1499,y:32},{x:-1800,y:150},{x:1260,y:299},{x:400,y:-40}]) {
    const {position,bounds} = placement(screen,p,true);
    assert.deepEqual(resolveOverlayBounds(screen,position), bounds);
    assert.equal(bounds.width,440);
    assert.equal(bounds.height,660);
  }
  assert.equal(placement(screen,{x:-1499,y:32},true).bounds.x,-1499);
  assert.equal(placement(screen,{x:1260,y:299},true).bounds.x,1267);
  assert.equal(placement(screen,{x:1260,y:299},false).bounds.x,1260);
  assert.equal(resolveOverlayBounds(screen,{monitorId:'gone',normX:1,normY:1}).y,300);
});

test('125% DIP round-off is not carried into the next drag; external moves reset the origin', () => {
  let bounds = {x:200, y:100};
  const win = {isDestroyed:()=>false, getBounds:()=>bounds, setBounds: b => {
    const dip = n => Math.floor(Math.floor(n * 1.25) / 1.25);
    bounds = {...b, x:dip(b.x), y:dip(b.y)};
  }};
  const drag = createDrag(()=>win, b=>b);
  for (let i=0; i<100; i++) {
    for (const d of [90,-90]) {
      drag.begin(); drag.move({dx:d,dy:d}); drag.end();
    }
  }
  assert.deepEqual([bounds.x,bounds.y], [200,100]);
  win.setBounds({x:400,y:120});
  drag.begin(); drag.move({dx:4,dy:4}); drag.end();
  assert.deepEqual([bounds.x,bounds.y], [404,124]);
});
