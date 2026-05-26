// server.js - WorkSphere 메인 서버
require('dotenv').config();
const express = require('express');
const session = require('express-session');
const http = require('http');
const path = require('path');
const cron = require('node-cron');
const { Server } = require('socket.io');

const db = require('./lib/db');
const { passport, GOOGLE_ENABLED, ADMIN_EMAIL, ADMIN_PASSWORD } = require('./lib/auth');
const { sendDailyReport, MAIL_ENABLED } = require('./lib/mailer');
const apiRoutes = require('./routes/api');

const app = express();
const server = http.createServer(app);
const io = new Server(server);

const PORT = process.env.PORT || 3000;
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');

app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// 세션 (메모리 스토어 - 네이티브 모듈 불필요, 데모/과제용으로 충분)
const sessionMiddleware = session({
  secret: process.env.SESSION_SECRET || 'worksphere-secret-key',
  resave: false,
  saveUninitialized: false,
  cookie: { maxAge: 1000 * 60 * 60 * 24 * 7 }, // 7일
});
app.use(sessionMiddleware);
app.use(passport.initialize());
app.use(passport.session());

// ─────────────────────────────────────────────
// 인증 라우트
// ─────────────────────────────────────────────

// 구글 로그인
if (GOOGLE_ENABLED) {
  app.get(
    '/auth/google',
    passport.authenticate('google', { scope: ['profile', 'email'] })
  );
  app.get(
    '/auth/google/callback',
    passport.authenticate('google', { failureRedirect: '/login' }),
    (req, res) => res.redirect('/')
  );
}

// 관리자(팀장) 로그인 - 아이디/비밀번호
app.post('/auth/admin', (req, res) => {
  const { email, password } = req.body;
  if (email === ADMIN_EMAIL && password === ADMIN_PASSWORD) {
    let user = db.prepare('SELECT * FROM users WHERE email=?').get(ADMIN_EMAIL);
    if (!user) {
      const info = db
        .prepare('INSERT INTO users (email,name,role,region) VALUES (?,?,?,?)')
        .run(ADMIN_EMAIL, '관리자(팀장)', 'admin', '서울');
      user = db.prepare('SELECT * FROM users WHERE id=?').get(info.lastInsertRowid);
    } else {
      db.prepare('UPDATE users SET role=? WHERE id=?').run('admin', user.id);
      user.role = 'admin';
    }
    req.session.user = user;
    return res.json({ ok: true });
  }
  res.status(401).json({ ok: false, message: '관리자 정보가 일치하지 않습니다.' });
});

// 데모 팀원 로그인 (구글 설정 전 테스트용)
app.post('/auth/demo', (req, res) => {
  const user = db.prepare("SELECT * FROM users WHERE email=?").get(req.body.email);
  if (!user) return res.status(404).json({ ok: false, message: '데모 사용자를 찾을 수 없습니다.' });
  req.session.user = user;
  res.json({ ok: true });
});

// 설정 상태 (프론트에서 어떤 로그인 버튼을 보여줄지 판단)
app.get('/auth/status', (req, res) => {
  res.json({ google: GOOGLE_ENABLED, mail: MAIL_ENABLED });
});

// 로그아웃
app.get('/auth/logout', (req, res) => {
  req.logout?.(() => {});
  req.session.destroy(() => res.redirect('/login'));
});

// ─────────────────────────────────────────────
// 페이지 라우트
// ─────────────────────────────────────────────
function isLoggedIn(req) {
  return (req.isAuthenticated && req.isAuthenticated()) || (req.session && req.session.user);
}

app.get('/login', (req, res) => {
  if (isLoggedIn(req)) return res.redirect('/');
  res.sendFile(path.join(__dirname, 'public', 'login.html'));
});

app.get('/', (req, res) => {
  if (!isLoggedIn(req)) return res.redirect('/login');
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

// API
app.use('/api', apiRoutes);

// 정적 파일
app.use(express.static(path.join(__dirname, 'public')));

// ─────────────────────────────────────────────
// Socket.io - 실시간 업무용 채팅
// ─────────────────────────────────────────────
io.use((socket, next) => sessionMiddleware(socket.request, {}, next));

io.on('connection', (socket) => {
  socket.on('chat:send', (data) => {
    const sess = socket.request.session;
    const user = (sess && sess.passport && db.prepare('SELECT * FROM users WHERE id=?').get(sess.passport.user)) ||
      (sess && sess.user);
    if (!user) return;
    const channel = data.channel || 'general';
    const info = db
      .prepare('INSERT INTO messages (user_id,user_name,avatar,channel,body) VALUES (?,?,?,?,?)')
      .run(user.id, user.name, user.avatar || '', channel, data.body);
    const msg = db.prepare('SELECT * FROM messages WHERE id=?').get(info.lastInsertRowid);
    io.emit('chat:new', msg);
  });
});

// ─────────────────────────────────────────────
// Cron - 매일 18시 일일 결산 메일 자동 발송 (보너스)
// ─────────────────────────────────────────────
if (MAIL_ENABLED) {
  cron.schedule(
    '0 18 * * *',
    async () => {
      try {
        const r = await sendDailyReport();
        console.log('[CRON] 일일 결산 메일 발송:', r);
      } catch (e) {
        console.error('[CRON] 메일 발송 실패:', e.message);
      }
    },
    { timezone: 'Asia/Seoul' }
  );
  console.log('[CRON] 매일 18:00(KST) 일일 결산 메일 자동 발송 예약됨');
}

// DB 초기화가 끝난 뒤 서버 시작
db.ready.then(() => {
  server.listen(PORT, () => {
    console.log(`\n🌐 WorkSphere 대시보드 실행 중 → http://localhost:${PORT}`);
    console.log(`   구글 로그인: ${GOOGLE_ENABLED ? '✅ 활성' : '❌ 미설정(데모 로그인 사용)'}`);
    console.log(`   메일 발송  : ${MAIL_ENABLED ? '✅ 활성' : '❌ 미설정'}\n`);
  });
}).catch((e) => {
  console.error('DB 초기화 실패:', e);
  process.exit(1);
});
