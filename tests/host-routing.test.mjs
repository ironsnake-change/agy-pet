import test from 'node:test';
import assert from 'node:assert/strict';
import { createNavigator } from '../overlay/main/navigation.js';
import bridge from '../overlay/main/win32-bridge.js';
const { inspectNavigationTarget, closeBridge } = bridge;

const id = '12345678-1234-4321-8123-123456789abc';
const standard = {pid:1,hwnd:'101',path:'C:\\Apps\\Antigravity.exe',title:'Project'};
const lab = {pid:2,hwnd:'102',path:'C:\\Apps\\Antigravity Lab.exe',title:'Project'};

for (const [host, expected] of [['antigravity', standard], ['agy-lab', lab]]) {
  test(`${host} routes only to the originating application and verifies the UI result`, async () => {
    const nav = createNavigator(async (op,payload) => {
      if (op === 'windows') return {windows:[standard,lab],executable:expected.path};
      assert.equal(payload.hwnd,expected.hwnd);
      return {live:true,focused:true,executable:expected.path};
    }, async payload => {
      assert.equal(payload.conversationId,id);
      assert.equal(payload.hwnd,expected.hwnd);
      return {direct:true,focused:true};
    });
    const result = await nav.navigateToConversation({host,conversationId:id},{openExternal:assert.fail});
    assert.equal(result.direct,true);
    assert.equal(result.dispatched,false);
  });
}

test('a lost foreground during navigation never dispatches a late URL', async () => {
  const nav = createNavigator(async op => op === 'windows' ? {windows:[lab],executable:lab.path} :
    {live:true,focused:true,executable:lab.path}, async () => ({direct:false,focused:false}));
  const result = await nav.navigateToConversation({conversationId:id},{openExternal:assert.fail});
  assert.equal(result.reason,'focus-lost');
  assert.equal(result.direct,false);
});

test('Win32 helper starts and enumerates without moving focus', {skip:process.platform!=='win32'}, async t => {
  t.after(closeBridge);
  const result = await inspectNavigationTarget();
  assert.notEqual(result.reason,'helper-timeout');
  assert.notEqual(result.reason,'invalid-window-list');
});
