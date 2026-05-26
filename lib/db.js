// lib/db.js - 순수 JS SQLite(sql.js) 기반 DB 어댑터
// better-sqlite3 동기 API(prepare/get/all/run/exec/transaction)를 모방하여
// 네이티브 빌드 없이 어디서나 동작하도록 구성.
const initSqlJs = require('sql.js');
const path = require('path');
const fs = require('fs');

const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, '..', 'data');
if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
const DB_FILE = path.join(DATA_DIR, 'worksphere.sqlite');

let SQL = null;     // sql.js 모듈
let raw = null;     // 실제 Database 인스턴스

function persist() {
  try {
    const data = raw.export();
    fs.writeFileSync(DB_FILE, Buffer.from(data));
  } catch (e) {
    console.error('[DB] 저장 실패:', e.message);
  }
}

let inTx = false;

// better-sqlite3 스타일 어댑터 (모든 db.* 호출이 이 객체를 사용)
const db = {
  prepare(sql) {
    return {
      run(...params) {
        raw.run(sql, params.length ? params : undefined);
        const res = raw.exec('SELECT last_insert_rowid() AS id');
        const lastInsertRowid = res.length ? res[0].values[0][0] : 0;
        const changes = raw.getRowsModified();
        if (!inTx) persist();
        return { lastInsertRowid, changes };
      },
      get(...params) {
        const stmt = raw.prepare(sql);
        if (params.length) stmt.bind(params);
        const row = stmt.step() ? stmt.getAsObject() : undefined;
        stmt.free();
        return row;
      },
      all(...params) {
        const stmt = raw.prepare(sql);
        if (params.length) stmt.bind(params);
        const rows = [];
        while (stmt.step()) rows.push(stmt.getAsObject());
        stmt.free();
        return rows;
      },
    };
  },
  exec(sql) {
    raw.run(sql);
    if (!inTx) persist();
  },
  pragma() { /* sql.js에선 불필요 - no-op */ },
  transaction(fn) {
    // sql.js는 인메모리/동기 - SQL 레벨 트랜잭션 없이 일괄 실행 후 한 번만 저장
    return (...args) => {
      inTx = true;
      try {
        return fn(...args);
      } finally {
        inTx = false;
        persist();
      }
    };
  },
};

// ─────────────────────────────────────────────
// 비동기 초기화 (서버 시작 전에 await)
// ─────────────────────────────────────────────
const ready = (async () => {
  SQL = await initSqlJs();
  if (fs.existsSync(DB_FILE)) {
    raw = new SQL.Database(fs.readFileSync(DB_FILE));
  } else {
    raw = new SQL.Database();
  }

  // 스키마
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      google_id TEXT UNIQUE, email TEXT, name TEXT, avatar TEXT,
      role TEXT DEFAULT 'member', region TEXT,
      created_at TEXT DEFAULT (datetime('now','localtime'))
    );
    CREATE TABLE IF NOT EXISTS tasks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL, detail TEXT, assignee_id INTEGER, assigner_id INTEGER,
      status TEXT DEFAULT 'todo', priority TEXT DEFAULT 'normal', region TEXT, due_date TEXT,
      created_at TEXT DEFAULT (datetime('now','localtime'))
    );
    CREATE TABLE IF NOT EXISTS messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER, user_name TEXT, avatar TEXT,
      channel TEXT DEFAULT 'general', body TEXT NOT NULL,
      created_at TEXT DEFAULT (datetime('now','localtime'))
    );
    CREATE TABLE IF NOT EXISTS postits (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER, body TEXT NOT NULL, color TEXT DEFAULT 'yellow',
      created_at TEXT DEFAULT (datetime('now','localtime'))
    );
    CREATE TABLE IF NOT EXISTS settlements (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      date TEXT, region TEXT, revenue INTEGER DEFAULT 0, cost INTEGER DEFAULT 0,
      tasks_done INTEGER DEFAULT 0,
      created_at TEXT DEFAULT (datetime('now','localtime'))
    );
  `);

  const seeded = db.prepare('SELECT COUNT(*) c FROM users').get().c;
  if (seeded === 0) {
    const regions = ['서울','부산','대구','인천','광주','대전','울산','경기'];
    const demoUsers = [
      ['관리자(팀장)','admin@worksphere.local','admin','서울'],
      ['김서연','seoyeon@worksphere.local','member','서울'],
      ['이준호','junho@worksphere.local','member','부산'],
      ['박민지','minji@worksphere.local','member','대구'],
      ['최우진','woojin@worksphere.local','member','인천'],
      ['정하윤','hayoon@worksphere.local','member','경기'],
    ];
    const insUser = db.prepare('INSERT INTO users (google_id,email,name,avatar,role,region) VALUES (?,?,?,?,?,?)');
    demoUsers.forEach((u,i)=> insUser.run(`demo-${i}`, u[1], u[0], '', u[2], u[3]));

    const insTask = db.prepare('INSERT INTO tasks (title,detail,assignee_id,assigner_id,status,priority,region,due_date) VALUES (?,?,?,?,?,?,?,?)');
    const today = new Date().toISOString().slice(0,10);
    insTask.run('2분기 마케팅 기획안 작성','신제품 런칭 캠페인 기획',2,1,'doing','high','서울',today);
    insTask.run('부산 지점 재고 실사','월말 재고 점검 및 보고',3,1,'todo','normal','부산',today);
    insTask.run('대구 고객사 미팅 정리','회의록 작성 및 공유',4,1,'done','normal','대구',today);
    insTask.run('인천 물류 동선 최적화','배송 효율 개선안 제출',5,1,'todo','high','인천',today);
    insTask.run('경기 신규 거래처 발굴','잠재 거래처 리스트업',6,1,'doing','low','경기',today);

    const insMsg = db.prepare('INSERT INTO messages (user_id,user_name,avatar,channel,body) VALUES (?,?,?,?,?)');
    insMsg.run(1,'관리자(팀장)','','general','안녕하세요 팀원 여러분! 이번 주 업무 분장 확인 부탁드립니다 📌');
    insMsg.run(2,'김서연','','general','네 확인했습니다! 마케팅 기획안 작업 시작할게요.');
    insMsg.run(3,'이준호','','general','부산 지점 재고 실사 오늘 중으로 마무리하겠습니다.');

    const insPost = db.prepare('INSERT INTO postits (user_id,body,color) VALUES (?,?,?)');
    insPost.run(1,'금요일 17시 주간 회의','pink');
    insPost.run(1,'월말 결산 메일 발송 잊지 말 것!','yellow');
    insPost.run(1,'신규 입사자 온보딩 자료 준비','blue');

    const insSettle = db.prepare('INSERT INTO settlements (date,region,revenue,cost,tasks_done) VALUES (?,?,?,?,?)');
    const seedTx = db.transaction(()=>{
      for (let d=90; d>=0; d--){
        const dt=new Date(); dt.setDate(dt.getDate()-d);
        const ds=dt.toISOString().slice(0,10);
        regions.forEach(r=>{
          const base=3000000+Math.floor(Math.random()*5000000);
          const rev=base+Math.floor(Math.random()*2000000);
          const cost=Math.floor(rev*(0.4+Math.random()*0.3));
          const done=Math.floor(Math.random()*8);
          insSettle.run(ds,r,rev,cost,done);
        });
      }
    });
    seedTx();
    console.log('[DB] 시드 데이터 생성 완료');
  }
})();

module.exports = db;
module.exports.ready = ready;
