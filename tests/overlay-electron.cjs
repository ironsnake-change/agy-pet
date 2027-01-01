// Run with Electron, not node --test. No runtime pet, desktop clicks or LS connection needed.
const { app, BrowserWindow, ipcMain, screen } = require("electron");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const assert = require("node:assert/strict");
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-pet-window-"));
app.setPath("userData", path.join(dir, "profile"));
app.on("quit", () => {
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* Chromium can still hold profile locks. */ }
});
const { registerIpcHandlers } = require("../overlay/main/ipc-handlers");
const { ConfigStore } = require("../overlay/main/config-store");
const { StateStore } = require("../overlay/main/state-store");
const { PetManager } = require("../overlay/main/pet-manager");

async function run() {
  const configStore = new ConfigStore(dir);
  const petManager = new PetManager(dir);
  const pet = petManager.importFolder(path.resolve(__dirname, "../examples/minimal-orb"));
  configStore.update({activePetId:pet.id, behavior:{snapToEdges:false}});
  const stateStore = new StateStore();
  const win = new BrowserWindow({x:200,y:100,width:440,height:660,frame:false,thickFrame:false,transparent:true,
    focusable:false,show:false,resizable:false,skipTaskbar:true,hasShadow:false,
    webPreferences:{preload:path.resolve(__dirname,"../overlay/preload/preload.js"),backgroundThrottling:false}});
  const wc = win.webContents;
  const script = code => wc.executeJavaScript(code);
  const frame = () => script("new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r(true))))");
  let saves = 0;
  registerIpcHandlers({getOverlayWindow:()=>win,configStore,stateStore,petManager,getHookServer:()=>null,
    clampAndSaveOverlayPosition:bounds=>{saves++;return bounds;}});
  ipcMain.removeHandler("bubble:focus-project");
  let clicks = 0;
  ipcMain.handle("bubble:focus-project",()=>{clicks++;return {ok:false,reason:"test"};});
  const errors=[];
  const check = (name, fn) => {try{fn();}catch(e){errors.push(`${name}: ${e.message}`);}};
  await win.loadFile(path.resolve(__dirname,"../overlay/renderer/index.html"));
  await frame();
  const bubble = {conversationId:"test",projectName:"Project",latestResponse:"first",status:"running"};
  const update = async text => {
    wc.send("state:update",{petState:"idle",bubbles:[{...bubble,latestResponse:text}]});
    await frame();
  };
  await update("first");
  const button = await script(`(()=>{const b=document.querySelector('.btn-jump');window.original=b;const r=b.getBoundingClientRect();return {x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)}})()`);
  const mouse = type=>wc.sendInputEvent({type,...button,button:"left",clickCount:1});
  mouse("mouseMove");await frame();mouse("mouseDown");await frame();
  await update("second");
  const retained = await script("window.original.isConnected");
  mouse("mouseUp");await frame();
  check("preserve target across updates",()=>assert.ok(retained));
  check("one click during rerender",()=>assert.equal(clicks,1));
  const sprite = await script(`(()=>{try{const r=AgyOverlay.createSpriteSheetRenderer(document.createElement('canvas'));r.start({url:document.querySelector('#pet-img').src,frames:1},{},32,32,false);r.stop();return 'ok'}catch(e){return e.message}})()`);
  check("spritesheet",()=>assert.equal(sprite,"ok"));
  win.setBounds({x:200,y:100,width:440,height:660});
  const start = win.getBounds();
  const dispatch = (type,x,y,buttons) => script(`(()=>{const el=document.querySelector('#pet-shell');el.dispatchEvent(new ${type.startsWith('pointer')?'PointerEvent':'MouseEvent'}('${type}',{bubbles:true,screenX:${x},screenY:${y},button:0,buttons:${buttons},pointerId:7,isPrimary:true,clientX:220,clientY:575}));return true;})()`);
  const prefix = "pointer";
  const drag = async (dx,dy) => {
    await dispatch(prefix+"down",450,675,1);
    for(let i=1;i<=30;i++) await dispatch(prefix+"move",450+i*dx,675+i*dy,1);
    await dispatch(prefix+"up",450+30*dx,675+30*dy,0);
    await frame();
  };
  await drag(3,3);
  const mid=win.getBounds();
  await drag(-3,-3);
  const end=win.getBounds();
  check("absolute displacement",()=>assert.ok(Math.abs(mid.x-start.x-90)<=1 && Math.abs(mid.y-start.y-90)<=1));
  check("no drift",()=>assert.ok(Math.abs(end.x-start.x)<=1 && Math.abs(end.y-start.y)<=1));
  check("no growth",()=>assert.ok(Math.abs(end.width-440)<=1 && Math.abs(end.height-660)<=1));
  check("two completed drags",()=>assert.equal(saves,2));
  await dispatch(prefix+"down",450,675,1);
  await script("window.dispatchEvent(new Event('blur'));true");
  await dispatch(prefix+"move",530,710,0);await frame();
  const afterBlur=win.getBounds();
  check("lost button / blur",()=>assert.deepEqual(afterBlur,end));
  console.log(JSON.stringify({scale:screen.getPrimaryDisplay().scaleFactor,retained,clicks,sprite,start,mid,end,afterBlur,saves,errors}));
  win.destroy();
  assert.equal(errors.length,0,errors.join("\n"));
}
app.whenReady().then(run).then(()=>app.exit(0),err=>{console.error(err);app.exit(1);});
