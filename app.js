const PARENT = 'https://www.free4talk.com';
const KEY = 'pomodoro-state';
const NAMES = { focus: 'Tập trung', short: 'Nghỉ ngắn', long: 'Nghỉ dài' };
const $ = id => document.getElementById(id);
const post = msg => window.parent.postMessage(msg, PARENT);

let me = {};
let people = [];
let ready = false;
let minimized = false;
let shownIds = '';

// Tiếng chuông báo hết chặng (xem sounds/NOTICE.md). Dùng lại một thẻ Audio
// duy nhất: sau khi người dùng bấm, trình duyệt mới cho phát tự động.
const CHIMES = ['polaris', 'pollux', 'capella'];
const CHIME_KEY = 'pomodoro-chime';
const chime = new Audio();
chime.volume = 0.6;
let chimeOn = false;

function setChime(name) {
  chime.src = `sounds/${CHIMES.includes(name) ? name : CHIMES[0]}.mp3`;
}

function playChime() {
  chime.currentTime = 0;
  chime.play().catch(() => { /* bị chặn hoặc chưa tải xong */ });
}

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

// ========================
// Nhạc chung (YouTube)
//
// OWNER giữ danh sách và điều khiển. Mọi người có thể gửi yêu cầu thêm bài.
// idx === queue.length nghĩa là đã phát hết (không có bài hiện tại).
// Mọi máy đều tải player (tắt tiếng) để chạy đúng tiến độ; mỗi người tự bật tiếng.

const MUSIC_MAX = 50;
const ID_RE = /^[\w-]{11}$/;
const YT_STATE = { ENDED: 0, PLAYING: 1 };

let music = { queue: [], idx: 0, playing: false, pos: 0, posAt: 0 };
let listening = false;
let player = null;
let playerReady = false;
let curKey = null;

function parseVideoId(text) {
  const s = text.trim();
  if (ID_RE.test(s)) return s;
  let url;
  try {
    url = new URL(s);
  } catch (e) {
    return '';
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return '';
  const host = url.hostname.replace(/^(www|m|music)\./, '');
  let id = '';
  if (host === 'youtu.be') {
    [id] = url.pathname.slice(1).split('/');
  } else if (host === 'youtube.com') {
    if (url.pathname === '/watch') id = url.searchParams.get('v') || '';
    else {
      const m = url.pathname.match(/^\/(shorts|embed|live)\/([\w-]{11})/);
      if (m) [, , id] = m;
    }
  }
  return ID_RE.test(id) ? id : '';
}

// Dữ liệu nhạc nhận từ mạng hoặc từ localStorage đều đi qua đây
function cleanMusic(m) {
  if (!m || !Array.isArray(m.queue)) return null;
  const queue = m.queue
    .filter(t => t && typeof t.id === 'string' && ID_RE.test(t.id))
    .slice(0, MUSIC_MAX)
    .map((t, i) => ({ k: Number(t.k) || i + 1, id: t.id, title: String(t.title || '').slice(0, 100) }));
  const idx = Math.min(Math.max(0, Math.floor(Number(m.idx)) || 0), queue.length);
  return {
    queue,
    idx,
    playing: !!m.playing && idx < queue.length,
    pos: Math.max(0, Number(m.pos) || 0),
    posAt: Date.now(),
  };
}

function ownerPos() {
  const track = music.queue[music.idx];
  if (!playerReady || !track || curKey !== track.k) return 0;
  return player.getCurrentTime() || 0;
}

const musicSnapshot = () => ({
  queue: music.queue,
  idx: music.idx,
  playing: music.playing,
  pos: ownerPos(),
});

// Vị trí mà người nghe (không phải OWNER) nên đang ở
function guestPos() {
  return music.playing ? music.pos + (Date.now() - music.posAt) / 1000 : music.pos;
}

function applyVolume() {
  if (!playerReady) return;
  if (listening && !minimized) player.unMute();
  else player.mute();
}

function ensurePlayer() {
  if (player || window.__ytLoading) return;
  window.__ytLoading = true;
  window.onYouTubeIframeAPIReady = () => {
    player = new window.YT.Player('player', {
      host: 'https://www.youtube-nocookie.com',
      width: '320',
      height: '200',
      playerVars: { controls: 0, disablekb: 1, playsinline: 1, rel: 0, origin: window.location.origin },
      events: {
        onReady: () => {
          playerReady = true;
          player.mute();
          applyVolume();
          applyMusic();
        },
        onStateChange: onPlayerState,
        onError: onPlayerError,
      },
    });
  };
  const script = document.createElement('script');
  script.src = 'https://www.youtube.com/iframe_api';
  script.onerror = () => {
    window.__ytLoading = false;
    $('mmsg').textContent = 'Không tải được trình phát YouTube';
  };
  document.head.append(script);
}

// Đưa player về đúng trạng thái `music`
function applyMusic() {
  const track = music.queue[music.idx];
  if (!track) {
    if (playerReady) player.stopVideo();
    curKey = null;
    return;
  }
  ensurePlayer();
  if (!playerReady) return; // onReady sẽ gọi lại
  const pos = isOwner() ? undefined : guestPos();
  if (curKey !== track.k) {
    curKey = track.k;
    const args = { videoId: track.id, startSeconds: pos || 0 };
    if (music.playing) player.loadVideoById(args);
    else player.cueVideoById(args);
  } else if (player.getPlayerState() !== YT_STATE.ENDED) {
    if (music.playing) player.playVideo();
    else player.pauseVideo();
    if (pos !== undefined && Math.abs(player.getCurrentTime() - pos) > 3) player.seekTo(pos, true);
  }
  applyVolume();
}

function advance() {
  music.idx = Math.min(music.idx + 1, music.queue.length);
  music.playing = music.idx < music.queue.length;
}

function onPlayerState(event) {
  if (!isOwner()) return;
  const track = music.queue[music.idx];
  if (event.data === YT_STATE.ENDED && track && curKey === track.k) {
    advance();
    musicChanged();
  }
  if (event.data === YT_STATE.PLAYING && track && !track.title) {
    track.title = String((player.getVideoData() || {}).title || '').slice(0, 100);
    if (track.title) musicChanged();
  }
}

function onPlayerError() {
  // Video bị chặn nhúng, bị xoá, v.v.: OWNER bỏ qua, mọi người sẽ nhận trạng thái mới
  if (!isOwner() || !music.queue[music.idx]) return;
  $('mmsg').textContent = 'Có bài không phát được, đã bỏ qua';
  advance();
  musicChanged();
}

async function fetchTitle(id) {
  try {
    const watch = encodeURIComponent(`https://www.youtube.com/watch?v=${id}`);
    const res = await fetch(`https://www.youtube.com/oembed?format=json&url=${watch}`);
    if (!res.ok) return '';
    return String((await res.json()).title || '').slice(0, 100);
  } catch (e) {
    return '';
  }
}

function addTrack(id) {
  if (music.queue.length >= MUSIC_MAX) return false;
  const finished = music.idx >= music.queue.length;
  const track = { k: Math.max(0, ...music.queue.map(t => t.k)) + 1, id, title: '' };
  music.queue.push(track);
  if (finished) music.playing = true;
  musicChanged();
  fetchTitle(id).then(title => {
    if (title && !track.title) {
      track.title = title;
      musicChanged();
    }
  });
  return true;
}

function removeTrack(i) {
  music.queue.splice(i, 1);
  if (i < music.idx) music.idx -= 1;
  if (music.idx >= music.queue.length) {
    music.idx = music.queue.length;
    music.playing = false;
  }
}

function musicChanged() {
  applyMusic();
  broadcast();
  renderMusic();
}

function ownerMusic(change) {
  if (!ready || !isOwner()) return;
  change();
  musicChanged();
}

function renderMusic() {
  if (!ready) return;
  const owner = isOwner();
  const track = music.queue[music.idx];
  $('mcontrols').hidden = !owner;
  $('pbox').classList.toggle('empty', !track);
  $('now').textContent = track
    ? `${music.playing ? '▶' : '⏸'} ${track.title || `Video ${track.id}`}`
    : music.queue.length
      ? 'Đã phát hết danh sách'
      : 'Chưa có bài nào. Dán link YouTube bên dưới';
  $('mplay').textContent = music.playing ? '⏸' : '▶';
  $('add').querySelector('button').disabled = !people.some(p => p.role === 'OWNER');
  $('listen').textContent = listening ? '🔇 Tắt tiếng nhạc' : '🎵 Bật tiếng nhạc';
  const list = $('queue');
  list.textContent = '';
  music.queue.forEach((t, i) => {
    const li = document.createElement('li');
    if (i === music.idx) li.className = 'cur';
    const name = document.createElement(owner ? 'button' : 'span');
    name.className = 'qname';
    name.textContent = t.title || `Video ${t.id}`;
    li.append(name);
    if (owner) {
      name.onclick = () => ownerMusic(() => {
        music.idx = i;
        music.playing = true;
      });
      const del = document.createElement('button');
      del.className = 'qx';
      del.textContent = '✕';
      del.setAttribute('aria-label', 'Xoá khỏi danh sách');
      del.onclick = () => ownerMusic(() => removeTrack(i));
      li.append(del);
    }
    list.append(li);
  });
}

$('add').onsubmit = event => {
  event.preventDefault();
  const id = parseVideoId($('url').value);
  if (!id) {
    $('mmsg').textContent = 'Link YouTube không hợp lệ (chỉ nhận link một video)';
    return;
  }
  if (isOwner()) {
    $('mmsg').textContent = addTrack(id) ? 'Đã thêm vào danh sách' : 'Danh sách đã đầy';
  } else {
    send(people.filter(p => p.role === 'OWNER').map(p => p.id).join('|'), { type: 'ADD', id });
    $('mmsg').textContent = 'Đã gửi cho chủ phiên';
  }
  $('url').value = '';
};

$('mplay').onclick = () => ownerMusic(() => {
  if (music.idx >= music.queue.length) {
    if (!music.queue.length) return;
    music.idx = 0;
    music.playing = true;
  } else {
    music.playing = !music.playing;
  }
});
$('mnext').onclick = () => ownerMusic(() => {
  if (music.queue.length) advance();
});
$('mprev').onclick = () => ownerMusic(() => {
  if (music.idx === 0 && playerReady) player.seekTo(0, true);
  music.idx = Math.max(0, music.idx - 1);
  music.playing = music.idx < music.queue.length;
});

// Trình duyệt chỉ cho bật tiếng sau khi người dùng bấm
$('listen').onclick = () => {
  listening = !listening;
  applyVolume();
  renderMusic();
};

// ========================

function broadcast() {
  if (!ready || !isOwner()) return;
  const to = people.filter(p => p.id !== me.id).map(p => p.id).join('|');
  send(to, { type: 'STATE', state: snapshot(), music: musicSnapshot() });
  try {
    localStorage.setItem(
      KEY,
      JSON.stringify({
        id: me.id,
        at: Date.now(),
        state: snapshot(),
        music: { queue: music.queue, idx: music.idx },
      })
    );
  } catch (e) { /* trình duyệt chặn storage */ }
}

// OWNER đóng rồi mở lại trong cùng phòng thì ID không đổi
function restore() {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY));
    if (!saved || saved.id !== me.id) return;
    const restored = cleanMusic(saved.music);
    if (restored) music = { ...restored, playing: false };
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
  if (chimeOn && !minimized) playChime();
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
  if (cmd === 'DISPLAY_MODE') {
    minimized = data === 'MINIMIZED';
    applyVolume();
  }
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
    if (data.type === 'STATE' && !isOwner() && sender && sender.role === 'OWNER') {
      load(data.state);
      const m = cleanMusic(data.music);
      if (m) {
        music = m;
        applyMusic();
      }
    }
    // Ai trong phiên cũng được đề xuất bài, OWNER quyết định thêm
    if (data.type === 'ADD' && isOwner() && sender && typeof data.id === 'string' && ID_RE.test(data.id)) {
      addTrack(data.id);
    }
  }
  render();
  renderMusic();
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
function enableChime() {
  chimeOn = true;
  $('sound').textContent = '🔔 Chuông đã bật';
  playChime();
}

try {
  const saved = localStorage.getItem(CHIME_KEY);
  if (CHIMES.includes(saved)) $('chime').value = saved;
} catch (e) { /* trình duyệt chặn storage */ }
setChime($('chime').value);

$('sound').onclick = enableChime;
$('chime').onchange = () => {
  setChime($('chime').value);
  try {
    localStorage.setItem(CHIME_KEY, $('chime').value);
  } catch (e) { /* trình duyệt chặn storage */ }
  enableChime(); // vừa nghe thử vừa bật chuông
};

setInterval(tick, 250);
setInterval(broadcast, 5000);
post({ cmd: 'READY' });
