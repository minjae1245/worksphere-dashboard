/* WorkSphere 대시보드 클라이언트 로직 */
let ME = null;
let MAP = null;
let CHART = null;
const won = (n) => '₩' + Number(n || 0).toLocaleString('ko-KR');
const api = (url, opt) => fetch(url, opt).then((r) => r.json());
const palette = ['#e8a04b', '#4fd1a5', '#6fb3e0', '#e69ab8', '#f2c14e', '#7fd1c9'];

// ───────── 초기화 ─────────
async function init() {
  ME = await api('/api/me');
  if (!ME || ME.error) { location.href = '/login'; return; }

  document.getElementById('userName').textContent = ME.name;
  document.getElementById('userRole').textContent = ME.role === 'admin' ? '팀장 · 관리자' : '팀원';
  const ava = document.getElementById('userAvatar');
  if (ME.avatar) ava.src = ME.avatar;
  else { ava.style.display = 'none'; }
  if (ME.role === 'admin') document.body.classList.add('is-admin');

  startClock();
  await loadKPIs();
  await loadChart('daily');
  await loadMap();
  await loadTasks();
  await loadTeam();
  await loadPostits();
  await loadStatus();
  initChat();
  bindUI();
}

// ───────── 시계 ─────────
function startClock() {
  const el = document.getElementById('clock');
  const tick = () => {
    const d = new Date();
    el.textContent = d.toLocaleString('ko-KR', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
  };
  tick(); setInterval(tick, 30000);
}

// ───────── KPI ─────────
async function loadKPIs() {
  const regions = await api('/api/regions');
  const totalRev = regions.reduce((s, r) => s + r.revenue, 0);
  const totalDone = regions.reduce((s, r) => s + r.tasks_done, 0);
  const totalOpen = regions.reduce((s, r) => s + r.open_tasks, 0);
  const members = regions.reduce((s, r) => s + r.members, 0);
  // 오늘 일간 결산에서 순이익
  const daily = await api('/api/settlements?period=daily');
  const last = daily[daily.length - 1] || { profit: Math.round(totalRev * 0.5) };

  document.getElementById('kpiRev').textContent = won(totalRev);
  document.getElementById('kpiProfit').textContent = won(last.profit);
  document.getElementById('kpiOpen').textContent = totalOpen + '건';
  document.getElementById('kpiDone').textContent = totalDone + '건';

  document.getElementById('bigRev').textContent = won(totalRev);
  document.getElementById('bigProfit').textContent = won(last.profit);
  document.getElementById('bigMembers').textContent = members + '명';
  document.getElementById('bigDone').textContent = totalDone + '건';
}

// ───────── 결산 차트 ─────────
async function loadChart(period) {
  const data = await api('/api/settlements?period=' + period);
  const labels = data.map((d) => d.label);
  const rev = data.map((d) => d.revenue);
  const profit = data.map((d) => d.profit);
  const ctx = document.getElementById('settleChart');

  if (CHART) CHART.destroy();
  CHART = new Chart(ctx, {
    type: 'bar',
    data: {
      labels,
      datasets: [
        { label: '매출', data: rev, backgroundColor: 'rgba(232,160,75,.55)', borderRadius: 4, order: 2 },
        { label: '순이익', data: profit, type: 'line', borderColor: '#4fd1a5', backgroundColor: 'rgba(79,209,165,.15)',
          borderWidth: 2, tension: .35, fill: true, pointRadius: 2, order: 1 },
      ],
    },
    options: {
      responsive: true, maintainAspectRatio: false,
      plugins: {
        legend: { labels: { color: '#8fb0ae', boxWidth: 10, font: { size: 10 } } },
        tooltip: { callbacks: { label: (c) => c.dataset.label + ': ' + won(c.raw) } },
      },
      scales: {
        x: { ticks: { color: '#8fb0ae', font: { size: 9 } }, grid: { display: false } },
        y: { ticks: { color: '#8fb0ae', font: { size: 9 }, callback: (v) => (v / 1000000).toFixed(0) + 'M' },
          grid: { color: 'rgba(120,180,180,.08)' } },
      },
    },
  });
}

// ───────── 지도 (OpenStreetMap) ─────────
async function loadMap() {
  const regions = await api('/api/regions');
  MAP = L.map('map', { zoomControl: true, attributionControl: true }).setView([36.4, 127.8], 6.4);

  // OpenStreetMap 타일 (구글 API 불필요)
  L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 12, minZoom: 5,
    attribution: '© OpenStreetMap',
  }).addTo(MAP);

  const maxRev = Math.max(...regions.map((r) => r.revenue), 1);
  regions.forEach((r) => {
    const size = 14 + (r.revenue / maxRev) * 26; // 매출 규모에 따라 마커 크기
    const icon = L.divIcon({
      className: '',
      html: `<div class="region-dot" style="width:${size}px;height:${size}px"></div>`,
      iconSize: [size, size], iconAnchor: [size / 2, size / 2],
    });
    L.marker([r.lat, r.lng], { icon })
      .addTo(MAP)
      .bindPopup(
        `<b>${r.region}</b><br/>
         오늘 매출: ${won(r.revenue)}<br/>
         완료 업무: ${r.tasks_done}건<br/>
         진행중 업무: ${r.open_tasks}건<br/>
         소속 팀원: ${r.members}명`
      );
  });

  setTimeout(() => MAP.invalidateSize(), 300);
}

// ───────── 업무 분장 (칸반) ─────────
let TASKS = [];
async function loadTasks() {
  TASKS = await api('/api/tasks');
  renderTasks();
}
function renderTasks() {
  ['todo', 'doing', 'done'].forEach((s) => {
    const col = document.getElementById('col-' + s);
    col.innerHTML = '';
    TASKS.filter((t) => t.status === s).forEach((t) => col.appendChild(taskCard(t)));
    const head = col.parentElement.querySelector('h4');
    const label = { todo: '할 일', doing: '진행중', done: '완료' }[s];
    head.innerHTML = `${label}<span>${TASKS.filter((x) => x.status === s).length}</span>`;
  });
}
function taskCard(t) {
  const el = document.createElement('div');
  el.className = 'task-card p-' + t.priority;
  el.draggable = true;
  el.dataset.id = t.id;
  el.innerHTML = `
    <div class="t-title">${esc(t.title)}</div>
    <div class="t-meta">
      <span>${t.assignee_name || '미배정'} · ${t.region || '-'}</span>
      ${ME.role === 'admin' ? `<span class="t-del" data-id="${t.id}">✕</span>` : ''}
    </div>`;
  el.addEventListener('dragstart', (e) => e.dataTransfer.setData('id', t.id));
  el.querySelector('.t-del')?.addEventListener('click', async (e) => {
    e.stopPropagation();
    await fetch('/api/tasks/' + t.id, { method: 'DELETE' });
    loadTasks();
  });
  return el;
}
function initKanbanDnD() {
  document.querySelectorAll('.kan-col').forEach((col) => {
    col.addEventListener('dragover', (e) => e.preventDefault());
    col.addEventListener('drop', async (e) => {
      e.preventDefault();
      const id = e.dataTransfer.getData('id');
      const status = col.dataset.status;
      await fetch('/api/tasks/' + id, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status }),
      });
      loadTasks();
    });
  });
}

// ───────── 팀원 현황 ─────────
async function loadTeam() {
  const team = await api('/api/team');
  const list = document.getElementById('teamList');
  list.innerHTML = '';
  team.forEach((m, i) => {
    const row = document.createElement('div');
    row.className = 'team-row';
    const color = palette[i % palette.length];
    row.innerHTML = `
      <div class="team-ava" style="background:${color}">${(m.name || '?')[0]}</div>
      <div class="team-info"><b>${esc(m.name)}</b><span>${m.region || '-'} · ${esc(m.email || '')}</span></div>
      <span class="team-tag ${m.role}">${m.role === 'admin' ? '팀장' : '팀원'}</span>`;
    list.appendChild(row);
  });
  // 모달 담당자 셀렉트 채우기
  const sel = document.getElementById('tAssignee');
  sel.innerHTML = team.filter((m) => m.role === 'member')
    .map((m) => `<option value="${m.id}">${esc(m.name)} (${m.region})</option>`).join('');
}

// ───────── 포스트잇 ─────────
async function loadPostits() {
  const items = await api('/api/postits');
  const board = document.getElementById('postitBoard');
  board.innerHTML = '';
  items.forEach((p) => {
    const el = document.createElement('div');
    el.className = 'postit ' + (p.color || 'yellow');
    el.innerHTML = `${esc(p.body)}<span class="p-del" data-id="${p.id}">✕</span>`;
    el.querySelector('.p-del').addEventListener('click', async () => {
      await fetch('/api/postits/' + p.id, { method: 'DELETE' });
      loadPostits();
    });
    board.appendChild(el);
  });
}

// ───────── 상태 표시 (구글/메일 활성) ─────────
async function loadStatus() {
  const s = await api('/auth/status');
  const pills = document.getElementById('statusPills');
  pills.innerHTML = `
    <span class="pill ${s.google ? 'on' : ''}">구글 로그인 ${s.google ? '활성' : '미설정'}</span>
    <span class="pill ${s.mail ? 'on' : ''}">메일 발송 ${s.mail ? '활성' : '미설정'}</span>
    <span class="pill on">실시간 채팅 활성</span>
    <span class="pill on">OSM 지도 활성</span>`;
}

// ───────── 채팅 (socket.io) ─────────
let socket;
function initChat() {
  socket = io();
  api('/api/messages').then((msgs) => {
    msgs.forEach(addMsg);
    scrollChat();
  });
  socket.on('chat:new', (m) => { addMsg(m); scrollChat(); });

  document.getElementById('chatForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const input = document.getElementById('chatBody');
    const body = input.value.trim();
    if (!body) return;
    socket.emit('chat:send', { body, channel: 'general' });
    input.value = '';
  });
}
function addMsg(m) {
  const log = document.getElementById('chatLog');
  const mine = m.user_id === ME.id;
  const el = document.createElement('div');
  el.className = 'chat-msg' + (mine ? ' mine' : '');
  const color = palette[(m.user_id || 0) % palette.length];
  const time = (m.created_at || '').slice(11, 16);
  el.innerHTML = `
    <div class="c-ava" style="background:${color}">${(m.user_name || '?')[0]}</div>
    <div class="chat-bubble">
      <div class="c-name">${esc(m.user_name)}</div>
      <div class="c-body">${esc(m.body)}</div>
      <div class="c-time">${time}</div>
    </div>`;
  log.appendChild(el);
}
function scrollChat() {
  const log = document.getElementById('chatLog');
  log.scrollTop = log.scrollHeight;
}

// ───────── UI 바인딩 ─────────
function bindUI() {
  initKanbanDnD();

  // 결산 기간 토글
  document.querySelectorAll('#periodSeg button').forEach((b) => {
    b.addEventListener('click', () => {
      document.querySelectorAll('#periodSeg button').forEach((x) => x.classList.remove('active'));
      b.classList.add('active');
      loadChart(b.dataset.p);
    });
  });

  // 포스트잇 추가
  document.getElementById('addPostit').addEventListener('click', async () => {
    const body = prompt('포스트잇 내용을 입력하세요');
    if (!body) return;
    const colors = ['yellow', 'pink', 'blue', 'mint'];
    const color = colors[Math.floor(Math.random() * colors.length)];
    await fetch('/api/postits', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ body, color }),
    });
    loadPostits();
  });

  // 업무 배정 모달 (팀장)
  const modal = document.getElementById('taskModal');
  document.getElementById('addTaskBtn')?.addEventListener('click', () => modal.classList.add('open'));
  document.getElementById('tCancel').addEventListener('click', () => modal.classList.remove('open'));
  document.getElementById('tSave').addEventListener('click', async () => {
    const payload = {
      title: document.getElementById('tTitle').value,
      detail: document.getElementById('tDetail').value,
      assignee_id: document.getElementById('tAssignee').value,
      priority: document.getElementById('tPriority').value,
      region: document.getElementById('tRegion').value,
    };
    if (!payload.title) return alert('제목을 입력하세요');
    await fetch('/api/tasks', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    modal.classList.remove('open');
    document.getElementById('tTitle').value = '';
    document.getElementById('tDetail').value = '';
    loadTasks();
  });

  // 일일 결산 메일 발송 (팀장)
  document.getElementById('sendMailBtn')?.addEventListener('click', async () => {
    const msg = document.getElementById('mailMsg');
    msg.textContent = '발송 중…'; msg.className = 'mail-msg';
    const to = document.getElementById('mailTo').value;
    const res = await api('/api/send-report', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ to }),
    });
    msg.textContent = res.message;
    msg.className = 'mail-msg ' + (res.ok ? 'ok' : 'err');
  });
}

// 유틸 - XSS 방지
function esc(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

init();
