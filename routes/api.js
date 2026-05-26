// routes/api.js - 대시보드 데이터 API
const express = require('express');
const router = express.Router();
const db = require('../lib/db');
const { sendDailyReport } = require('../lib/mailer');

// 로그인 확인 미들웨어
function requireAuth(req, res, next) {
  if (req.isAuthenticated && req.isAuthenticated()) return next();
  if (req.session && req.session.user) return next();
  return res.status(401).json({ error: '로그인이 필요합니다' });
}
function requireAdmin(req, res, next) {
  const u = req.user || (req.session && req.session.user);
  if (u && u.role === 'admin') return next();
  return res.status(403).json({ error: '관리자(팀장) 권한이 필요합니다' });
}
function currentUser(req) {
  return req.user || (req.session && req.session.user) || null;
}

// ── 현재 로그인 사용자 정보 ──
router.get('/me', requireAuth, (req, res) => {
  res.json(currentUser(req));
});

// ── 팀원 목록 ──
router.get('/team', requireAuth, (req, res) => {
  const rows = db
    .prepare('SELECT id,name,email,avatar,role,region FROM users ORDER BY role DESC, name')
    .all();
  res.json(rows);
});

// ── 업무 목록 ──
router.get('/tasks', requireAuth, (req, res) => {
  const rows = db
    .prepare(
      `SELECT t.*, u.name AS assignee_name, u.region AS assignee_region
       FROM tasks t LEFT JOIN users u ON t.assignee_id = u.id
       ORDER BY CASE t.priority WHEN 'high' THEN 0 WHEN 'normal' THEN 1 ELSE 2 END, t.created_at DESC`
    )
    .all();
  res.json(rows);
});

// ── 업무 배정 (팀장만) ──
router.post('/tasks', requireAuth, requireAdmin, (req, res) => {
  const { title, detail, assignee_id, priority, region, due_date } = req.body;
  if (!title) return res.status(400).json({ error: '제목은 필수입니다' });
  const u = currentUser(req);
  const info = db
    .prepare(
      `INSERT INTO tasks (title,detail,assignee_id,assigner_id,priority,region,due_date)
       VALUES (?,?,?,?,?,?,?)`
    )
    .run(title, detail || '', assignee_id || null, u.id, priority || 'normal', region || '', due_date || '');
  res.json({ id: info.lastInsertRowid });
});

// ── 업무 상태 변경 (담당자 또는 팀장) ──
router.patch('/tasks/:id', requireAuth, (req, res) => {
  const { status } = req.body;
  db.prepare('UPDATE tasks SET status=? WHERE id=?').run(status, req.params.id);
  res.json({ ok: true });
});

// ── 업무 삭제 (팀장만) ──
router.delete('/tasks/:id', requireAuth, requireAdmin, (req, res) => {
  db.prepare('DELETE FROM tasks WHERE id=?').run(req.params.id);
  res.json({ ok: true });
});

// ── 채팅 메시지 조회 ──
router.get('/messages', requireAuth, (req, res) => {
  const channel = req.query.channel || 'general';
  const rows = db
    .prepare('SELECT * FROM messages WHERE channel=? ORDER BY created_at DESC LIMIT 100')
    .all(channel);
  res.json(rows.reverse());
});

// ── 포스트잇 ──
router.get('/postits', requireAuth, (req, res) => {
  res.json(db.prepare('SELECT * FROM postits ORDER BY created_at DESC').all());
});
router.post('/postits', requireAuth, (req, res) => {
  const u = currentUser(req);
  const { body, color } = req.body;
  if (!body) return res.status(400).json({ error: '내용을 입력하세요' });
  const info = db
    .prepare('INSERT INTO postits (user_id,body,color) VALUES (?,?,?)')
    .run(u.id, body, color || 'yellow');
  res.json({ id: info.lastInsertRowid });
});
router.delete('/postits/:id', requireAuth, (req, res) => {
  db.prepare('DELETE FROM postits WHERE id=?').run(req.params.id);
  res.json({ ok: true });
});

// ── 결산 분석: 일/주/월/분기/연 ──
router.get('/settlements', requireAuth, (req, res) => {
  const period = req.query.period || 'daily'; // daily|weekly|monthly|quarterly|yearly
  const rows = db.prepare('SELECT * FROM settlements ORDER BY date').all();

  // 기간별 집계 키 생성 함수
  const keyOf = (dateStr) => {
    const d = new Date(dateStr);
    const y = d.getFullYear();
    const m = d.getMonth(); // 0-11
    switch (period) {
      case 'daily':
        return dateStr;
      case 'weekly': {
        const onejan = new Date(y, 0, 1);
        const week = Math.ceil(((d - onejan) / 86400000 + onejan.getDay() + 1) / 7);
        return `${y}-W${String(week).padStart(2, '0')}`;
      }
      case 'monthly':
        return `${y}-${String(m + 1).padStart(2, '0')}`;
      case 'quarterly':
        return `${y}-Q${Math.floor(m / 3) + 1}`;
      case 'yearly':
        return `${y}`;
      default:
        return dateStr;
    }
  };

  const agg = {};
  rows.forEach((r) => {
    const k = keyOf(r.date);
    if (!agg[k]) agg[k] = { label: k, revenue: 0, cost: 0, profit: 0, tasks: 0 };
    agg[k].revenue += r.revenue;
    agg[k].cost += r.cost;
    agg[k].profit += r.revenue - r.cost;
    agg[k].tasks += r.tasks_done;
  });

  let series = Object.values(agg);
  // 일간은 최근 14개, 주간 12개, 나머지는 전체
  if (period === 'daily') series = series.slice(-14);
  if (period === 'weekly') series = series.slice(-12);

  res.json(series);
});

// ── 지도용 지역별 현황 데이터 ──
router.get('/regions', requireAuth, (req, res) => {
  // 대한민국 주요 도시 좌표
  const coords = {
    서울: [37.5665, 126.978],
    부산: [35.1796, 129.0756],
    대구: [35.8714, 128.6014],
    인천: [37.4563, 126.7052],
    광주: [35.1595, 126.8526],
    대전: [36.3504, 127.3845],
    울산: [35.5384, 129.3114],
    경기: [37.4138, 127.5183],
  };
  const today = new Date().toISOString().slice(0, 10);
  const result = Object.keys(coords).map((region) => {
    // 오늘 결산
    const s = db
      .prepare(
        'SELECT SUM(revenue) rev, SUM(tasks_done) done FROM settlements WHERE region=? AND date=?'
      )
      .get(region, today) || {};
    // 진행 중 업무 수
    const t = db
      .prepare("SELECT COUNT(*) c FROM tasks WHERE region=? AND status!='done'")
      .get(region);
    // 소속 팀원 수
    const m = db.prepare('SELECT COUNT(*) c FROM users WHERE region=?').get(region);
    return {
      region,
      lat: coords[region][0],
      lng: coords[region][1],
      revenue: s.rev || 0,
      tasks_done: s.done || 0,
      open_tasks: t.c,
      members: m.c,
    };
  });
  res.json(result);
});

// ── 일일 결산 메일 발송 (보너스) ──
router.post('/send-report', requireAuth, requireAdmin, async (req, res) => {
  try {
    const result = await sendDailyReport(req.body.to);
    if (!result.ok)
      return res.json({
        ok: false,
        message:
          '메일 환경변수(MAIL_USER, MAIL_PASS)가 설정되지 않았습니다. Railway 환경변수를 확인하세요.',
      });
    res.json({ ok: true, message: `${result.to} 로 일일 결산 리포트를 발송했습니다.` });
  } catch (e) {
    res.status(500).json({ ok: false, message: '발송 실패: ' + e.message });
  }
});

module.exports = router;
