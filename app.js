const PARENT = 'https://www.free4talk.com';
const KEY = 'pomodoro-state';
const NAMES = { focus: 'Tập trung', short: 'Nghỉ ngắn', long: 'Nghỉ dài' };
const $ = id => document.getElementById(id);
const post = msg => window.parent.postMessage(msg, PARENT);

let me = {};
let people = [];
let ready = false;
let minimized = false;
let audio = null;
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

function load(s) {
  state = { ...s, endAt: s.running ? Date.now() + s.left : 0 };
}

function send(to, data) {
  if (to) post({ cmd: 'MESSAGE', protocol: 'TCP', to, data });
}

function broadcast() {
  if (!ready || !isOwner()) return;
  const to = people.filter(p => p.id !== me.id).map(p => p.id).join('|');
  send(to, { type: 'STATE', state: snapshot() });
  try {
    localStorage.setItem(KEY, JSON.stringify({ id: me.id, at: Date.now(), state: snapshot() }));
  } catch (e) { /* trình duyệt chặn storage */ }
}

// OWNER đóng rồi mở lại trong cùng phòng thì ID không đổi
function restore() {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY));
    if (!saved || saved.id !== me.id) return;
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

function beep() {
  if (!audio || minimized) return;
  [0, 0.3, 0.6].forEach(delay => {
    const osc = audio.createOscillator();
    const gain = audio.createGain();
    gain.gain.value = 0.15;
    osc.frequency.value = 880;
    osc.connect(gain).connect(audio.destination);
    osc.start(audio.currentTime + delay);
    osc.stop(audio.currentTime + delay + 0.18);
  });
}

function render() {
  const sec = Math.ceil(Math.max(0, remaining()) / 1000);
  $('time').textContent = `${String(Math.floor(sec / 60)).padStart(2, '0')}:${String(sec % 60).padStart(2, '0')}`;
  if (!ready) return;
  document.body.classList.remove('focus', 'short', 'long', 'mini');
  document.body.classList.add(state.phase);
  if (minimized) document.body.classList.add('mini');
  $('phase').textContent = NAMES[state.phase] + (state.running ? '' : ' (đang dừng)');
  $('round').textContent = `Đã xong ${state.done} phiên tập trung`;
  $('toggle').textContent = state.running ? 'Tạm dừng' : 'Bắt đầu';
  $('controls').hidden = !isOwner();
  $('settings').hidden = !isOwner();
  let status = '';
  if (!isOwner()) {
    status = people.some(p => p.role === 'OWNER')
      ? 'Chủ phiên đang điều khiển đồng hồ'
      : 'Chủ phiên đã rời, đồng hồ vẫn chạy tiếp trên máy bạn';
  }
  $('status').textContent = status;
}

// Chỉ dựng lại iframe khi danh sách ID thay đổi, tránh nhấp nháy
function renderPeople() {
  const ids = people.map(p => p.id).join('|');
  if (ids === shownIds) return;
  shownIds = ids;
  $('people').textContent = '';
  people.forEach(({ id }) => {
    const frame = document.createElement('iframe');
    frame.src = `${PARENT}/external-app-client.html?${new URLSearchParams({ type: 'avatar', id, width: '40px', height: '40px' })}`;
    frame.setAttribute('sandbox', 'allow-scripts allow-same-origin');
    $('people').append(frame);
  });
}

function tick() {
  // Mỗi máy tự chuyển chặng, nên OWNER rời đi đồng hồ vẫn đúng
  if (ready && state.running && remaining() <= 0) {
    nextPhase();
    beep();
    broadcast();
  }
  render();
}

window.addEventListener('message', event => {
  if (event.source !== window.parent || event.origin !== PARENT) return;
  const msg = event.data;
  if (!msg || typeof msg !== 'object') return;
  const { cmd, data, from } = msg;
  if (cmd === 'ME') me = data;
  if (cmd === 'PARTICIPANT_LIST') {
    people = data;
    renderPeople();
    broadcast();
  }
  if (cmd === 'DISPLAY_MODE') minimized = data === 'MINIMIZED';
  if (cmd === 'READY') {
    ready = true;
    if (isOwner()) {
      restore();
      ['focus', 'short', 'long'].forEach(k => { $(k).value = state.mins[k]; });
      broadcast();
    } else {
      send(people.filter(p => p.role === 'OWNER').map(p => p.id).join('|'), { type: 'HELLO' });
    }
  }
  if (cmd === 'MESSAGE' && data) {
    const sender = people.find(p => p.id === from);
    if (data.type === 'HELLO') broadcast();
    // Chỉ tin trạng thái do OWNER gửi
    if (data.type === 'STATE' && !isOwner() && sender && sender.role === 'OWNER') load(data.state);
  }
  render();
});

function act(change) {
  if (!ready || !isOwner()) return;
  change();
  broadcast();
  render();
}

$('toggle').onclick = () => act(() => {
  state.left = Math.max(0, remaining());
  state.running = !state.running;
  state.endAt = state.running ? Date.now() + state.left : 0;
});
$('skip').onclick = () => act(nextPhase);
$('reset').onclick = () => act(() => {
  Object.assign(state, { phase: 'focus', done: 0, running: false, endAt: 0, left: state.mins.focus * 60000 });
});

['focus', 'short', 'long'].forEach(phase => {
  $(phase).onchange = event => act(() => {
    const input = event.target;
    const value = Math.min(Number(input.max), Math.max(1, Math.round(Number(input.value)) || state.mins[phase]));
    input.value = value;
    state.mins[phase] = value;
    if (state.phase === phase && !state.running) state.left = value * 60000;
  });
});

// Trình duyệt chỉ cho phát tiếng sau khi người dùng bấm
$('sound').onclick = () => {
  audio = audio || new AudioContext();
  audio.resume();
  $('sound').textContent = '🔔 Chuông đã bật';
  beep();
};

setInterval(tick, 250);
setInterval(broadcast, 5000);
post({ cmd: 'READY' });
