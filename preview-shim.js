/* Giả lập trang Free4Talk cho bản xem trước. Không thuộc app. */
(() => {
  const PARENT = 'https://www.free4talk.com';
  const realParent = window.parent;
  let role = 'OWNER';
  try { role = sessionStorage.getItem('pv-role') || 'OWNER'; } catch (e) { /* bỏ qua */ }
  // Preview uses its own storage namespace; never clear production state.

  // Tua đồng hồ: cộng lệch vào Date.now
  let offset = 0;
  const realNow = Date.now.bind(Date);
  Date.now = () => realNow() + offset;

  const fake = new MessageChannel().port1;
  // Explicit mock transport; never replace the browser's real parent window.
  window.pomodoroPreviewTransport = fake;

  const dispatch = data => window.dispatchEvent(new MessageEvent('message', { data, origin: PARENT, source: fake }));
  const others = [{ id: 'u2', role: 'GUEST' }, { id: 'u3', role: 'GUEST' }, { id: 'u4', role: 'GUEST' }];
  const meP = { id: 'me', role };
  const list = () => (role === 'OWNER' ? [meP, ...others] : [{ id: 'host', role: 'OWNER' }, meP, ...others]);

  // Chủ phiên giả (khi xem với vai trò khách)
  const mins = { focus: 25, short: 5, long: 15 };
  const host = { phase: 'focus', done: 3, running: true, endAt: Date.now() + 17 * 60000 + 42000 };
  function hostState() {
    if (Date.now() >= host.endAt) {
      if (host.phase === 'focus') {
        host.done += 1;
        host.phase = host.done % 4 === 0 ? 'long' : 'short';
      } else host.phase = 'focus';
      host.endAt = Date.now() + mins[host.phase] * 60000;
    }
    return { phase: host.phase, done: host.done, running: host.running, left: Math.max(0, host.endAt - Date.now()), endAt: 0, mins };
  }
  const sendState = () => dispatch({ cmd: 'MESSAGE', from: 'host', data: { type: 'STATE', state: hostState() } });
  let hostTimer = 0;

  let mini = false;
  let initialized = false;
  fake.postMessage = msg => {
    if (!msg) return;
    if (msg.cmd === 'READY' && !initialized) {
      initialized = true;
      setTimeout(() => {
        dispatch({ cmd: 'ME', data: meP });
        dispatch({ cmd: 'PARTICIPANT_LIST', data: list() });
        dispatch({ cmd: 'DISPLAY_MODE', data: mini ? 'MINIMIZED' : 'NORMAL' });
        dispatch({ cmd: 'READY' });
        if (role !== 'OWNER') {
          clearInterval(hostTimer);
          setTimeout(sendState, 150);
          hostTimer = setInterval(sendState, 2000);
        }
        realParent.postMessage({ pv: 'ready', role }, location.origin);
      }, 30);
    }
    if (msg.cmd === 'MESSAGE' && msg.data && msg.data.type === 'HELLO' && role !== 'OWNER') sendState();
  };

  window.addEventListener('message', event => {
    if (event.source !== realParent || event.origin !== location.origin || !event.data || !event.data.pv) return;
    const { pv, value } = event.data;
    if (pv === 'role') {
      try { sessionStorage.setItem('pv-role', value); } catch (e) { /* bỏ qua */ }
      location.reload();
    }
    if (pv === 'mini') {
      mini = value;
      dispatch({ cmd: 'DISPLAY_MODE', data: mini ? 'MINIMIZED' : 'NORMAL' });
    }
    if (pv === 'forward') offset += value;
    if (pv === 'toEnd') {
      const [m, s] = document.getElementById('time').textContent.split(':').map(Number);
      offset += Math.max(0, m * 60 + s - 3) * 1000;
    }
    if (pv === 'settings') document.getElementById('gear').click();
  });

  // Ảnh đại diện thật nằm trong iframe của Free4Talk: không tải, thay bằng hình tròn màu
  const srcProp = Object.getOwnPropertyDescriptor(HTMLIFrameElement.prototype, 'src');
  Object.defineProperty(HTMLIFrameElement.prototype, 'src', {
    configurable: true,
    get() { return this.dataset.pvSrc || srcProp.get.call(this); },
    set(value) {
      if (String(value).startsWith(PARENT)) this.dataset.pvSrc = value;
      else srcProp.set.call(this, value);
    },
  });
  const hues = ['#ffd166', '#a0e7e5', '#ffb3c6', '#c3f0ca', '#cdb4db', '#ffc8a2'];
  new MutationObserver(records => {
    records.forEach(r => r.addedNodes.forEach(node => {
      if (!(node instanceof HTMLElement)) return;
      const frames = node.matches('iframe') ? [node] : node.querySelectorAll('iframe');
      frames.forEach(frame => {
        const url = new URL(frame.src);
        const id = url.searchParams.get('id') || '?';
        const holder = frame.parentElement;
        if (url.searchParams.get('type') === 'name') {
          holder.textContent = { me: 'Duc', host: 'Chi', u2: 'Lan', u3: 'Minh', u4: 'Alex' }[id] || id;
          return;
        }
        holder.style.background = hues[(id.charCodeAt(id.length - 1) || 0) % hues.length];
        holder.style.color = '#3a2a26';
        holder.style.display = 'grid';
        holder.style.placeItems = 'center';
        holder.style.fontSize = '15px';
        holder.textContent = id === 'me' ? 'B' : id === 'host' ? 'C' : id.slice(-1).toUpperCase();
      });
    }));
  }).observe(document, { childList: true, subtree: true });
})();
