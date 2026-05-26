// lib/auth.js - 구글 OAuth + 관리자 로그인
const passport = require('passport');
const GoogleStrategy = require('passport-google-oauth20').Strategy;
const db = require('./db');

// 구글 인증 정보가 설정되어 있는지 여부
const GOOGLE_ENABLED =
  !!process.env.GOOGLE_CLIENT_ID && !!process.env.GOOGLE_CLIENT_SECRET;

// 관리자(팀장) 계정 - 환경변수로 지정, 기본값은 데모용
const ADMIN_EMAIL = process.env.ADMIN_EMAIL || 'admin@worksphere.local';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'admin1234';

passport.serializeUser((user, done) => done(null, user.id));
passport.deserializeUser((id, done) => {
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(id);
  done(null, user || false);
});

if (GOOGLE_ENABLED) {
  passport.use(
    new GoogleStrategy(
      {
        clientID: process.env.GOOGLE_CLIENT_ID,
        clientSecret: process.env.GOOGLE_CLIENT_SECRET,
        callbackURL:
          (process.env.BASE_URL || 'http://localhost:3000') +
          '/auth/google/callback',
      },
      (accessToken, refreshToken, profile, done) => {
        const email = profile.emails?.[0]?.value || '';
        const avatar = profile.photos?.[0]?.value || '';
        let user = db.prepare('SELECT * FROM users WHERE google_id = ?').get(profile.id);

        // 관리자 이메일로 로그인하면 자동으로 admin 권한 부여
        const role = email === ADMIN_EMAIL ? 'admin' : 'member';

        if (!user) {
          // 이메일이 이미 있으면 연결, 아니면 신규 생성
          const existing = db.prepare('SELECT * FROM users WHERE email = ?').get(email);
          if (existing) {
            db.prepare(
              'UPDATE users SET google_id=?, avatar=?, name=?, role=? WHERE id=?'
            ).run(profile.id, avatar, profile.displayName, role === 'admin' ? 'admin' : existing.role, existing.id);
            user = db.prepare('SELECT * FROM users WHERE id=?').get(existing.id);
          } else {
            const info = db
              .prepare(
                'INSERT INTO users (google_id,email,name,avatar,role,region) VALUES (?,?,?,?,?,?)'
              )
              .run(profile.id, email, profile.displayName, avatar, role, '서울');
            user = db.prepare('SELECT * FROM users WHERE id=?').get(info.lastInsertRowid);
          }
        }
        return done(null, user);
      }
    )
  );
}

module.exports = { passport, GOOGLE_ENABLED, ADMIN_EMAIL, ADMIN_PASSWORD };
