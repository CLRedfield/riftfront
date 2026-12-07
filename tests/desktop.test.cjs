'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { runtime } = require('./helpers.cjs');

test('desktop slot hydration picks the newest valid disk save', () => {
  const r = runtime();
  const sample = JSON.parse(JSON.stringify(r.CZ.Storage.get()));
  const files = new Map([[1, JSON.stringify({...sample, updatedAt: 2000, meta:{...sample.meta,blackbox:314}})]]);
  r.ctx.localStorage.setItem('causeway_zero_v2_slot_1',JSON.stringify({...sample,updatedAt:1000}));
  r.ctx.czDesktop = { readSlot: slot => files.get(slot)||null, writeSlot:(slot, raw)=>{files.set(slot,raw);return true;} };
  const got = r.CZ.Storage.switchSlot(1);
  assert.equal(got.meta.blackbox,314);
  assert.equal(JSON.parse(r.ctx.localStorage.getItem('causeway_zero_v2_slot_1')).updatedAt,2000);
  got.meta.blackbox = 512;
  r.CZ.Storage.save();
  assert.equal(JSON.parse(files.get(1)).meta.blackbox,512);
});

test('desktop slot hydration mirrors a newer local copy and survives offline', () => {
  const r=runtime();
  const sample=JSON.parse(JSON.stringify(r.CZ.Storage.get()));
  const disk=new Map([[2,JSON.stringify({...sample,updatedAt:100})]]);
  const local={...sample,updatedAt:200,meta:{...sample.meta,blackbox:271}};
  r.ctx.localStorage.setItem('causeway_zero_v2_slot_2',JSON.stringify(local));
  r.ctx.czDesktop={readSlot:slot=>disk.get(slot)||null,writeSlot:(slot,raw)=>{disk.set(slot,raw);return true;}};
  assert.equal(r.CZ.Storage.switchSlot(2).meta.blackbox,271);
  assert.equal(JSON.parse(disk.get(2)).updatedAt,200);
  r.ctx.czDesktop={readSlot:()=>{throw Error('offline')},writeSlot:()=>{throw Error('offline')}};
  assert.doesNotThrow(()=>r.CZ.Storage.save());
  assert.equal(r.CZ.Steam.isSteamAvailable(),false);
});
