const PARENT = 'https://www.free4talk.com';
const parent = window.pomodoroPreviewTransport || window.parent;
const storagePrefix = window.pomodoroPreviewTransport ? 'preview-' : '';
const KEY = 'pomodoro-state';
const NAMES = { focus: 'Tập trung', short: 'Nghỉ ngắn', long: 'Nghỉ dài' };
const PHASES = ['focus', 'short', 'long'];
const LIMITS = { focus: [1, 180], short: [1, 60], long: [1, 90] };
const CHIMES = ['polaris', 'pollux', 'capella'];
const MAX_AVATARS = 6;
const $ = id => document.getElementById(id);
const post = msg => parent.postMessage(msg, PARENT);
const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const SPRING = 'cubic-bezier(.34,1.56,.64,1)';

const store = {
  get(key) {
    try {
      return localStorage.getItem(storagePrefix + key);
    } catch (e) {
      return null;
    }
  },
  set(key, value) {
    try {
      localStorage.setItem(storagePrefix + key, value);
    } catch (e) { /* trình duyệt chặn storage */ }
  },
};

let me = {};
let people = [];
let ready = false;
let minimized = false;
let synced = false; // đã có trạng thái thật (OWNER: sau READY, khách: sau STATE đầu tiên)
let seenKey = '';
let shownIds = '';

// endAt chỉ có nghĩa trên máy này; khi gửi đi ta gửi số ms còn lại
let state = {
  phase: 'focus',
  done: 0,
  running: false,
  left: 25 * 60000,
  endAt: 0,
  mins: { focus: 25, short: 5, long: 15 },
};

const isOwner = () => me.role === 'OWNER';
const remaining = () => (state.running ? state.endAt - Date.now() : state.left);
const snapshot = () => ({ ...state, left: Math.max(0, remaining()), endAt: 0 });
const phaseKey = () => `${state.phase}:${state.done}`;

function validParticipant(p) {
  return p && typeof p.id === 'string' && p.id.length > 0
    && ['OWNER', 'GUEST'].includes(p.role);
}

function validState(s) {
  return s && PHASES.includes(s.phase)
    && Number.isSafeInteger(s.done) && s.done >= 0
    && typeof s.running === 'boolean'
    && Number.isFinite(s.left) && s.left >= 0 && s.left <= LIMITS[s.phase][1] * 60000
    && s.mins && PHASES.every(p => Number.isInteger(s.mins[p])
      && s.mins[p] >= LIMITS[p][0] && s.mins[p] <= LIMITS[p][1]);
}

function load(s) {
  state = { ...s, endAt: s.running ? Date.now() + s.left : 0 };
}

function send(to, data) {
  if (to) post({ cmd: 'MESSAGE', protocol: 'TCP', to, data });
}

// ========================
// Chuông: dùng lại một thẻ Audio. Chrome/Firefox cho phát sau khi người dùng
// chạm vào app một lần; Safari cần một lần nghe thử trong Cài đặt.

const chime = new Audio();
chime.volume = 0.6;
let chimeOn = store.get('pomodoro-chime-on') !== '0';
let chimeName = CHIMES.includes(store.get('pomodoro-chime')) ? store.get('pomodoro-chime') : CHIMES[0];
let warned = false;
chime.src = `sounds/${chimeName}.mp3`;

function playChime() {
  if (minimized) return Promise.resolve();
  chime.currentTime = 0;
  return chime.play();
}

function ringChime() {
  if (!chimeOn || minimized) return;
  playChime().catch(() => {
    if (warned) return;
    warned = true;
    toast('Trình duyệt đang chặn chuông. Mở Cài đặt và chạm vào một tiếng chuông để cho phép.');
  });
}

// ========================
// Hiệu ứng

let toastTimer = 0;
function toast(text) {
  const el = $('toast');
  el.textContent = text;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 4200);
}

const cssVar = name => getComputedStyle(document.body).getPropertyValue(name).trim();

function ringCenter() {
  const r = $('ringwrap').getBoundingClientRect();
  return { x: r.left + r.width / 2, y: r.top + r.height / 2, size: r.width };
}

// Đổi chặng: màu mới loang ra từ giữa vòng tròn
function switchPhase(next, animate) {
  const body = document.body;
  const prev = PHASES.find(p => body.classList.contains(p));
  if (prev === next) return;
  const old = cssVar('--bg');
  PHASES.forEach(p => body.classList.toggle(p, p === next));
  if (!animate || reduced || !prev) return;
  const base = $('bgbase');
  const flood = document.createElement('i');
  flood.className = 'flood';
  flood.style.background = cssVar('--bg');
  base.style.background = old;
  base.after(flood);
  const { x, y } = ringCenter();
  const radius = Math.hypot(Math.max(x, window.innerWidth - x), Math.max(y, window.innerHeight - y));
  flood
    .animate(
      [{ clipPath: `circle(0px at ${x}px ${y}px)` }, { clipPath: `circle(${radius}px at ${x}px ${y}px)` }],
      { duration: 950, easing: 'cubic-bezier(.5,0,.2,1)', fill: 'forwards' }
    )
    .finished.then(() => {
      base.style.background = '';
      flood.remove();
    })
    .catch(() => {
      base.style.background = '';
      flood.remove();
    });
}

function burst() {
  if (reduced) return;
  const { x, y, size } = ringCenter();
  const colors = ['#ffffff', '#fff3c4', cssVar('--leafc'), '#ffd1c9'];
  for (let i = 0; i < 26; i += 1) {
    const bit = document.createElement('i');
    bit.className = i % 3 === 0 ? 'bit sq' : 'bit';
    bit.style.left = `${x}px`;
    bit.style.top = `${y}px`;
    bit.style.background = colors[i % colors.length];
    document.body.append(bit);
    const angle = (Math.PI * 2 * i) / 26 + Math.random() * 0.5;
    const dist = size * (0.55 + Math.random() * 0.55);
    const dx = Math.cos(angle) * dist;
    const dy = Math.sin(angle) * dist;
    bit
      .animate(
        [
          { transform: 'translate(-50%,-50%) scale(.3) rotate(0deg)', opacity: 1 },
          { transform: `translate(calc(-50% + ${dx}px),calc(-50% + ${dy}px)) scale(1) rotate(${(Math.random() - 0.5) * 540}deg)`, opacity: 0 },
        ],
        { duration: 900 + Math.random() * 600, easing: 'cubic-bezier(.15,.8,.3,1)' }
      )
      .finished.then(() => bit.remove())
      .catch(() => bit.remove());
  }
}

// Mỗi khi sang chặng mới (trên mọi máy): vòng đầy lại, ăn mừng nếu vừa xong một phiên tập trung
function onPhaseChange() {
  const ring = $('ring');
  ring.classList.add('refill');
  setTimeout(() => ring.classList.remove('refill'), 1100);
  if (reduced) return;
  $('ringwrap').animate(
    [{ transform: 'scale(1)' }, { transform: 'scale(1.07)' }, { transform: 'scale(1)' }],
    { duration: 650, easing: SPRING }
  );
  if (state.phase !== 'focus') burst();
}

let digitText = '';
function setTime(text) {
  const box = $('time');
  if (text.length !== digitText.length) {
    box.textContent = '';
    [...text].forEach(ch => {
      const span = document.createElement('span');
      span.className = ch === ':' ? 'colon' : 'd';
      span.textContent = ch;
      box.append(span);
    });
    box.classList.toggle('wide', text.length > 5);
  } else {
    [...text].forEach((ch, i) => {
      const span = box.children[i];
      if (span.textContent === ch) return;
      span.textContent = ch;
      if (!reduced) {
        span.animate(
          [{ transform: 'translateY(-32%)', opacity: 0 }, { transform: 'none', opacity: 1 }],
          { duration: 280, easing: SPRING }
        );
      }
    });
  }
  digitText = text;
}

const CIRC = 2 * Math.PI * 42;
function setRing() {
  const total = state.mins[state.phase] * 60000;
  const e = Math.min(1, Math.max(0, 1 - remaining() / total));
  $('prog').style.strokeDashoffset = CIRC * (1 - e);
  $('bead').style.transform = `rotate(${e * 360}deg)`;
}

function renderDots() {
  const filled = state.phase === 'long' ? 4 : state.done % 4;
  [...$('dots').children].forEach((dot, i) => {
    const on = i < filled;
    if (on && !dot.classList.contains('on') && synced && !reduced) {
      dot.animate([{ transform: 'scale(.3)' }, { transform: 'scale(1.5)' }, { transform: 'scale(1)' }], { duration: 500, easing: SPRING });
    }
    dot.classList.toggle('on', on);
  });
}

function renderTabs() {
  const tabs = $('tabs');
  tabs.style.setProperty('--i', PHASES.indexOf(state.phase));
  tabs.querySelectorAll('button').forEach(btn => {
    btn.classList.toggle('on', btn.dataset.phase === state.phase);
    btn.disabled = !isOwner();
  });
}

function renderWho() {
  let text = 'Đang kết nối…';
  if (ready) {
    if (isOwner()) text = 'Bạn là chủ phiên';
    else text = people.some(p => p.role === 'OWNER') ? 'Đồng bộ với chủ phiên' : 'Chủ phiên đã rời, đồng hồ vẫn chạy';
  }
  $('who').textContent = text;
}

function render() {
  const sec = Math.ceil(Math.max(0, remaining()) / 1000);
  setTime(`${String(Math.floor(sec / 60)).padStart(2, '0')}:${String(sec % 60).padStart(2, '0')}`);
  setRing();
  if (!ready) return;
  const body = document.body;
  if (synced) {
    switchPhase(state.phase, true);
    if (seenKey !== phaseKey()) {
      seenKey = phaseKey();
      onPhaseChange();
    }
  }
  body.classList.toggle('running', state.running);
  body.classList.toggle('mini', minimized);
  $('phase').textContent = NAMES[state.phase] + (state.running ? '' : ' · đang dừng');
  const toggle = $('toggle');
  toggle.setAttribute('aria-label', state.running ? 'Tạm dừng' : 'Bắt đầu');
  $('controls').hidden = !isOwner();
  $('guestnote').hidden = isOwner();
  renderDots();
  renderTabs();
  renderWho();
  if ($('sheet').classList.contains('open')) renderSettings();
}

// Chỉ dựng lại iframe khi danh sách ID thay đổi, tránh nhấp nháy
function renderPeople() {
  const ids = people.map(p => p.id).join('|');
  if (ids === shownIds) return;
  shownIds = ids;
  const box = $('people');
  box.textContent = '';
  people.slice(0, MAX_AVATARS).forEach(({ id }, n) => {
    const wrap = document.createElement('span');
    wrap.className = 'av';
    wrap.style.setProperty('--n', n);
    const frame = document.createElement('iframe');
    frame.title = 'Ảnh đại diện';
    frame.src = `${PARENT}/external-app-client.html?${new URLSearchParams({ type: 'avatar', id, width: '34px', height: '34px' })}`;
    frame.setAttribute('sandbox', 'allow-scripts allow-same-origin');
    wrap.append(frame);
    box.append(wrap);
  });
  if (people.length > MAX_AVATARS) {
    const more = document.createElement('span');
    more.className = 'av more';
    more.style.setProperty('--n', MAX_AVATARS);
    more.textContent = `+${people.length - MAX_AVATARS}`;
    box.append(more);
  }
  $('count').textContent = people.length > 1 ? `${people.length} người học cùng` : 'Chỉ có bạn';
}

// ========================
// Cài đặt

let lastFocus = null;
function renderSettings() {
  PHASES.forEach(p => {
    const [lo, hi] = LIMITS[p];
    $(`v-${p}`).textContent = `${state.mins[p]} phút`;
    $(`minus-${p}`).disabled = !isOwner() || state.mins[p] <= lo;
    $(`plus-${p}`).disabled = !isOwner() || state.mins[p] >= hi;
  });
  $('ownernote').hidden = isOwner();
  $('sw').classList.toggle('on', chimeOn);
  $('sw').setAttribute('aria-checked', String(chimeOn));
  $('chips').classList.toggle('off', !chimeOn);
  document.querySelectorAll('.chip').forEach(chip => {
    const on = chip.dataset.chime === chimeName;
    chip.classList.toggle('on', on);
    chip.setAttribute('aria-checked', String(on));
  });
}

function openSheet() {
  lastFocus = document.activeElement;
  renderSettings();
  $('sheet').classList.add('open');
  $('sheet').setAttribute('aria-hidden', 'false');
  setTimeout(() => $('close').focus(), 50);
}

function closeSheet() {
  $('sheet').classList.remove('open');
  $('sheet').setAttribute('aria-hidden', 'true');
  if (lastFocus) lastFocus.focus();
}

$('gear').onclick = openSheet;
$('close').onclick = closeSheet;
$('scrim').onclick = closeSheet;
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && $('sheet').classList.contains('open')) closeSheet();
});

// Nút +/-: giữ để tăng giảm nhanh
function holdable(button, fn) {
  let delay = 0;
  let timer = 0;
  const stop = () => {
    clearTimeout(delay);
    clearInterval(timer);
  };
  button.addEventListener('pointerdown', () => {
    if (button.disabled) return;
    fn();
    delay = setTimeout(() => { timer = setInterval(fn, 70); }, 420);
  });
  ['pointerup', 'pointerleave', 'pointercancel'].forEach(name => button.addEventListener(name, stop));
  button.addEventListener('keydown', event => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      if (!button.disabled) fn();
    }
  });
}

function step(phase, delta) {
  act(() => {
    const [lo, hi] = LIMITS[phase];
    const value = Math.min(hi, Math.max(lo, state.mins[phase] + delta));
    state.mins[phase] = value;
    if (state.phase === phase && !state.running) state.left = value * 60000;
  });
  renderSettings();
  if (!reduced) {
    $(`v-${phase}`).animate([{ transform: 'scale(1.2)' }, { transform: 'scale(1)' }], { duration: 250, easing: SPRING });
  }
}

PHASES.forEach(phase => {
  holdable($(`minus-${phase}`), () => step(phase, -1));
  holdable($(`plus-${phase}`), () => step(phase, 1));
});

$('sw').onclick = () => {
  chimeOn = !chimeOn;
  store.set('pomodoro-chime-on', chimeOn ? '1' : '0');
  renderSettings();
  if (chimeOn) playChime().catch(() => {});
};

document.querySelectorAll('.chip').forEach(chip => {
  chip.onclick = () => {
    chimeName = chip.dataset.chime;
    chime.src = `sounds/${chimeName}.mp3`;
    store.set('pomodoro-chime', chimeName);
    renderSettings();
    playChime().catch(() => {});
  };
});

// ========================
// Đồng bộ

function broadcast() {
  if (!ready || !isOwner()) return;
  const to = people.filter(p => p.id !== me.id).map(p => p.id).join('|');
  send(to, { type: 'STATE', state: snapshot() });
  store.set(KEY, JSON.stringify({ id: me.id, at: Date.now(), state: snapshot() }));
}

// OWNER đóng rồi mở lại trong cùng phòng thì ID không đổi
function restore() {
  try {
    const saved = JSON.parse(store.get(KEY));
    if (!saved || saved.id !== me.id || !Number.isFinite(saved.at) || !validState(saved.state)) return;
    const s = saved.state;
    if (s.running) s.left -= Date.now() - saved.at;
    if (s.left > 0) load(s);
  } catch (e) { /* bỏ qua dữ liệu hỏng */ }
}

function nextPhase() {
  if (state.phase === 'focus') {
    state.done += 1;
    state.phase = state.done % 4 === 0 ? 'long' : 'short';
  } else {
    state.phase = 'focus';
  }
  state.left = state.mins[state.phase] * 60000;
  if (state.running) state.endAt = Date.now() + state.left;
}

function tick() {
  // Mỗi máy tự chuyển chặng, nên OWNER rời đi đồng hồ vẫn đúng
  if (ready && state.running && remaining() <= 0) {
    nextPhase();
    ringChime();
    broadcast();
  }
  render();
}

function markSynced() {
  switchPhase(state.phase, false);
  seenKey = phaseKey();
  synced = true;
}

window.addEventListener('message', event => {
  if (event.source !== parent || event.origin !== PARENT) return;
  const msg = event.data;
  if (!msg || typeof msg !== 'object') return;
  const { cmd, data, from } = msg;
  if (cmd === 'ME' && validParticipant(data)) me = data;
  if (cmd === 'PARTICIPANT_LIST' && Array.isArray(data)) {
    people = data.filter(validParticipant);
    renderPeople();
    broadcast();
  }
  if (cmd === 'DISPLAY_MODE' && ['NORMAL', 'MINIMIZED'].includes(data)) {
    minimized = data === 'MINIMIZED';
    chime.muted = minimized;
    if (minimized) {
      chime.pause();
      chime.currentTime = 0;
    }
  }
  if (cmd === 'READY' && !ready) {
    if (!me.id || !['OWNER', 'GUEST'].includes(me.role)) return;
    ready = true;
    clearTimeout(connectionTimeout);
    if (isOwner()) {
      restore();
      markSynced();
      broadcast();
    } else {
      send(people.filter(p => p.role === 'OWNER').map(p => p.id).join('|'), { type: 'HELLO' });
    }
  }
  if (cmd === 'MESSAGE' && ready && data && typeof data === 'object') {
    const sender = people.find(p => p.id === from);
    if (data.type === 'HELLO' && sender) broadcast();
    // Chỉ tin trạng thái do OWNER gửi
    if (data.type === 'STATE' && !isOwner() && sender && sender.role === 'OWNER' && validState(data.state)) {
      load(data.state);
      if (!synced) markSynced();
    }
  }
  render();
});

function act(change) {
  if (!ready || !isOwner()) return;
  change();
  broadcast();
  render();
}

function squish(button) {
  if (reduced) return;
  button.animate(
    [
      { transform: 'scale(1)' },
      { transform: 'scale(.86,1.08)' },
      { transform: 'scale(1.07,.95)' },
      { transform: 'scale(1)' },
    ],
    { duration: 450, easing: 'ease-out' }
  );
}

$('toggle').onclick = () => {
  squish($('toggle'));
  act(() => {
    state.left = Math.max(0, remaining());
    state.running = !state.running;
    state.endAt = state.running ? Date.now() + state.left : 0;
  });
};
$('skip').onclick = () => act(nextPhase);
$('reset').onclick = () => act(() => {
  Object.assign(state, { phase: 'focus', done: 0, running: false, endAt: 0, left: state.mins.focus * 60000 });
});

$('tabs').querySelectorAll('button').forEach(btn => {
  btn.onclick = () => act(() => {
    const phase = btn.dataset.phase;
    Object.assign(state, { phase, running: false, endAt: 0, left: state.mins[phase] * 60000 });
  });
});

setInterval(tick, 250);
setInterval(broadcast, 5000);
render();
// Do not retry READY: the protocol requires a single initialization message.
const connectionTimeout = setTimeout(() => {
  if (!ready) $('who').textContent = 'Không kết nối được với Free4Talk';
}, 10000);
post({ cmd: 'READY' });
