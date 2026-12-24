const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const vm = require('node:vm');

const code = readFileSync(join(__dirname, '../app.js'), 'utf8');
const origin = 'https://www.free4talk.com';

function harness() {
  const els = new Map(), messages = [], handlers = {}, timers = [], storage = new Map();
  const makeEl = () => {
    const classes = new Set();
    return {
      hidden: false, textContent: '', children: [],
      dataset: {}, style: { setProperty() {} },
      classList: {
        add: c => classes.add(c), remove: c => classes.delete(c),
        contains: c => classes.has(c),
        toggle(c, yes) { if (yes === undefined ? !classes.has(c) : yes) classes.add(c); else classes.delete(c); }
      },
      setAttribute() {}, addEventListener() {}, querySelectorAll: () => [],
      append(el) { this.children.push(el); }, focus() {},
      animate() { return { finished: Promise.resolve() }; }
    };
  };
  const get = id => { if (!els.has(id)) els.set(id, makeEl()); return els.get(id); };
  const parent = { postMessage(msg, target) { messages.push({ msg, target }); } };
  let audio;
  const document = { getElementById: get, body: makeEl(), addEventListener() {},
    createElement: makeEl, querySelectorAll: () => [], documentElement: {} };
  const window = { parent, matchMedia: () => ({matches: true}), addEventListener: (type, fn) => handlers[type] = fn };
  const context = vm.createContext({ document, window, URLSearchParams, getComputedStyle: () => ({getPropertyValue: () => '#fff'}),
    localStorage: {getItem: k => storage.get(k) ?? null, setItem: (k,v) => storage.set(k,v)},
    Audio: class { constructor() { audio = this; this.paused = true; this.currentTime = 0; }
      play() { this.paused=false; return Promise.resolve(); } pause() {this.paused=true;} },
    setInterval: () => 1, clearInterval() {}, setTimeout(fn) {timers.push(fn); return timers.length;}, clearTimeout() {} });
  vm.runInContext(code, context);
  const evaluate = expr => vm.runInContext(expr, context);
  const receive = (cmd, data, from, source = parent, senderOrigin = origin) => handlers.message({source, origin: senderOrigin, data:{cmd,data,from}});
  function init(role) {
    receive('ME', {id:'me',role});
    receive('PARTICIPANT_LIST', [{id:'me',role},{id:'peer',role: role==='OWNER'?'GUEST':'OWNER'}]);
    receive('DISPLAY_MODE', 'NORMAL');
    receive('READY');
  }
  return { messages, get, init, receive, evaluate, audio: () => audio, parent, timers };
}

test('production entry contains the real UI; preview is explicitly scoped', () => {
  const html = readFileSync(join(__dirname,'../index.html'),'utf8');
  const preview = readFileSync(join(__dirname,'../preview.html'),'utf8');
  const shim = readFileSync(join(__dirname,'../preview-shim.js'),'utf8');
  assert.match(html, /id="ringwrap"/);
  assert.match(html, /if \(preview\) await import\('\.\/preview-shim\.js'\)/);
  assert.match(html, /window\.parent\.location\.origin === location\.origin/);
  assert.match(preview, /src="index\.html\?preview=1"/);
  assert.doesNotMatch(shim, /Object\.defineProperty\(window, 'parent'/);
});

test('READY sends once to the actual parent; owner activates only after handshake', () => {
  const h = harness();
  assert.equal(h.messages.length, 1);
  assert.equal(h.messages[0].msg.cmd, 'READY');
  assert.equal(h.messages[0].target, origin);
  h.receive('READY', null, null, {}, origin);
  assert.equal(h.evaluate('ready'),false);
  h.init('OWNER');
  assert.equal(h.evaluate('ready'),true);
  assert.equal(h.get('controls').hidden,false);
  h.get('toggle').onclick();
  assert.equal(h.evaluate('state.running'),true);
  h.receive('READY');
  assert.equal(h.evaluate('state.running'),true);
  assert.equal(h.messages.filter(m=>m.msg.cmd==='READY').length,1);
  assert.equal(h.messages.at(-1).msg.protocol,'TCP');
});

test('guest sync accepts only valid state from owner', () => {
  const h=harness(); h.init('GUEST');
  assert.equal(h.get('controls').hidden,true);
  assert.equal(h.messages.at(-1).msg.data.type,'HELLO');
  const state = {phase:'short',done:1,running:false,left:300000,mins:{focus:25,short:5,long:15}};
  h.receive('MESSAGE',{type:'STATE',state},'stranger');
  assert.equal(h.evaluate('state.phase'),'focus');
  h.receive('MESSAGE',{type:'STATE',state},'peer');
  assert.equal(h.evaluate('state.phase'),'short');
  h.receive('MESSAGE',{type:'STATE',state:{phase:'invalid'}},'peer');
  assert.equal(h.evaluate('state.phase'),'short');
});

test('minimized mode stops active playback and prevents new sound', async () => {
  const h=harness(); h.init('OWNER');
  await h.evaluate('playChime()');
  assert.equal(h.audio().paused,false);
  h.receive('DISPLAY_MODE','MINIMIZED');
  assert.equal(h.audio().muted,true);
  assert.equal(h.audio().paused,true);
  await h.evaluate('playChime()');
  assert.equal(h.audio().paused,true);
  h.receive('DISPLAY_MODE','NORMAL');
  assert.equal(h.audio().muted,false);
});

test('connection timeout reports failure without resending READY', () => {
  const h=harness();
  h.timers.at(-1)();
  assert.match(h.get('who').textContent,/Can't connect/);
  assert.equal(h.messages.length,1);
});

test('language defaults to English and switches to Vietnamese', () => {
  const h=harness(); h.init('OWNER');
  assert.equal(h.get('who').textContent,"You're the owner");
  h.get('lang').onclick();
  assert.equal(h.get('who').textContent,'Bạn là chủ phiên');
});

test('member list shows owner first with a role for everyone', () => {
  const h=harness(); h.init('GUEST');
  h.get('members-btn').onclick();
  const rows=h.get('mlist').children;
  assert.deepEqual(rows.map(li=>li.children.at(-1).textContent),['Owner','Guest']);
});

test('guest keeps asking for state until synced', () => {
  const h=harness(); h.init('GUEST');
  const hellos=()=>h.messages.filter(m=>m.msg.data?.type==='HELLO').length;
  assert.equal(h.get('who').textContent,'Syncing with owner…');
  h.evaluate('lastHello=0; tick()');
  assert.equal(hellos(),2);
  h.receive('MESSAGE',{type:'STATE',state:{phase:'focus',done:0,running:false,left:1500000,mins:{focus:25,short:5,long:15}}},'peer');
  h.evaluate('lastHello=0; tick()');
  assert.equal(hellos(),2);
  assert.equal(h.get('whopill').hidden,true);
});

test('owner keeps resending state and guests are forced back to it', () => {
  const o=harness(); o.init('OWNER');
  const states=()=>o.messages.filter(m=>m.msg.data?.type==='STATE').length;
  const before=states();
  o.evaluate('lastBeat=0; tick()');
  assert.equal(states(),before+1);
  const g=harness(); g.init('GUEST');
  const state={phase:'focus',done:0,running:true,left:900000,mins:{focus:25,short:5,long:15}};
  g.receive('MESSAGE',{type:'STATE',state},'peer');
  g.evaluate("state.phase='long'; state.running=false");
  g.receive('MESSAGE',{type:'STATE',state},'peer');
  assert.equal(g.evaluate('state.phase'),'focus');
  assert.equal(g.evaluate('state.running'),true);
});

test('guest still hears the chime when the owner changes phase first', () => {
  const h=harness(); h.init('GUEST');
  const mins={focus:25,short:5,long:15};
  h.receive('MESSAGE',{type:'STATE',state:{phase:'focus',done:0,running:true,left:500,mins}},'peer');
  assert.equal(h.audio().paused,true);
  h.receive('MESSAGE',{type:'STATE',state:{phase:'short',done:1,running:true,left:300000,mins}},'peer');
  assert.equal(h.audio().paused,false);
});
