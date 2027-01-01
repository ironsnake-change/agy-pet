import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import os from 'node:os';
import fs from 'node:fs';
import { ConfigStore } from '../overlay/main/config-store.js';
import { TranscriptTailer } from '../overlay/main/transcript-tailer.js';
import { PetManager } from '../overlay/main/pet-manager.js';

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-pet-test-'));
  t.after(() => fs.rmSync(dir, {recursive: true, force: true}));
  return dir;
}

test('Studio and overlay preserve unrelated changes from the other process', t => {
  const dir = fixture(t);
  const overlay = new ConfigStore(dir);
  const studio = new ConfigStore(dir);
  overlay.update({position: {normX: 0.29}});
  studio.update({scale: 1.3});
  assert.equal(overlay.reload().position.normX, 0.29);
  studio.update({bubble: {privacyMode: true}});
  overlay.update({position: {normY: 0.81}});
  assert.equal(studio.reload().bubble.privacyMode, true);
});

test('split UTF-8 JSONL records survive polling, truncation and a final line without newline', t => {
  const file = path.join(fixture(t), 'transcript.jsonl');
  const tailer = new TranscriptTailer();
  t.after(() => tailer.closeAll());
  const row = Buffer.from(JSON.stringify({role:'assistant',content:'确认完成'})+'\n');
  const cut = row.indexOf('确')+1;
  fs.writeFileSync(file, row.subarray(0, cut));
  tailer.watch('a',file);
  fs.appendFileSync(file,row.subarray(cut));
  assert.equal(tailer.readIncremental('a'), '确认完成');
  fs.writeFileSync(file,'');
  assert.equal(tailer.readIncremental('a'), null);
  fs.appendFileSync(file,JSON.stringify({role:'assistant',content:'next'}));
  assert.equal(tailer.readIncremental('a'), 'next');
});

test('missing bubble anchor uses -8, including after JSON round-trip', t => {
  const dir = fixture(t);
  const manager = new PetManager(dir);
  const folder = path.join(dir,'pets','demo');
  fs.mkdirSync(folder);
  const manifest = path.join(folder, 'pet.json');
  fs.writeFileSync(manifest, '{}');
  assert.equal(manager.getPet('demo').bubbleAnchor.offsetY, -8);
  fs.writeFileSync(manifest, JSON.stringify({bubbleAnchor:{offsetY:0}}));
  assert.equal(manager.getPet('demo').bubbleAnchor.offsetY, 0);
});

import { StateStore } from '../overlay/main/state-store.js';

test('outside-of-project groups subagents by root, not all independent conversations', () => {
  const store = new StateStore();
  for (const [cid,root] of [['main','main'],['other','other'],['child','main']]) {
    const p = store.handleHookEnvelope({projectId:'outside-of-project',event:{conversationId:cid}});
    store.applyConversationSync(cid,{rootConversationId:root},p.revision);
  }
  assert.deepEqual(store.getVisibleBubbles().map(b=>b.rootConversationId).sort(), ['main','other']);
  store.handleHookEnvelope({event:{conversationId:'main',hookEventName:'Stop'}});
  assert.equal(store.getVisibleBubbles().length,2);
});

test('sleep transition is emitted once rather than once a second forever', () => {
  const store = new StateStore();
  const states = [];
  store.on('change', snapshot => states.push(snapshot.petState));
  const initial = store.lastActivityAt + store.idleToSleepMs;
  for (let i = 0; i < 100; i++) store.tick(initial + i * 1000);
  assert.deepEqual(states,['sleep']);
});
