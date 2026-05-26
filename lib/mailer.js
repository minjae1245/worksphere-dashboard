// lib/mailer.js - 일일 결산 메일 발송 (보너스 기능)
const nodemailer = require('nodemailer');
const db = require('./db');

const MAIL_ENABLED = !!process.env.MAIL_USER && !!process.env.MAIL_PASS;

let transporter = null;
if (MAIL_ENABLED) {
  transporter = nodemailer.createTransport({
    service: 'gmail',
    auth: {
      user: process.env.MAIL_USER, // 보내는 Gmail 주소
      pass: process.env.MAIL_PASS, // Gmail 앱 비밀번호(16자리)
    },
  });
}

// 오늘 결산 데이터를 모아 HTML 리포트로 생성
function buildDailyReport() {
  const today = new Date().toISOString().slice(0, 10);
  const rows = db
    .prepare('SELECT region, revenue, cost, tasks_done FROM settlements WHERE date = ?')
    .all(today);

  const totalRev = rows.reduce((s, r) => s + r.revenue, 0);
  const totalCost = rows.reduce((s, r) => s + r.cost, 0);
  const totalProfit = totalRev - totalCost;
  const totalTasks = rows.reduce((s, r) => s + r.tasks_done, 0);
  const won = (n) => '₩' + n.toLocaleString('ko-KR');

  const tableRows = rows
    .map(
      (r) => `<tr>
        <td style="padding:8px;border-bottom:1px solid #eee">${r.region}</td>
        <td style="padding:8px;border-bottom:1px solid #eee;text-align:right">${won(r.revenue)}</td>
        <td style="padding:8px;border-bottom:1px solid #eee;text-align:right">${won(r.cost)}</td>
        <td style="padding:8px;border-bottom:1px solid #eee;text-align:right">${won(r.revenue - r.cost)}</td>
        <td style="padding:8px;border-bottom:1px solid #eee;text-align:center">${r.tasks_done}건</td>
      </tr>`
    )
    .join('');

  const html = `
  <div style="font-family:'Malgun Gothic',sans-serif;max-width:640px;margin:auto;border:1px solid #e5e5e5;border-radius:12px;overflow:hidden">
    <div style="background:#0f3d3e;color:#fff;padding:24px">
      <h1 style="margin:0;font-size:20px">📊 WorkSphere 일일 결산 리포트</h1>
      <p style="margin:6px 0 0;opacity:.8">${today}</p>
    </div>
    <div style="padding:24px">
      <div style="display:flex;gap:12px;margin-bottom:20px">
        <div style="flex:1;background:#f6f9f9;padding:16px;border-radius:8px">
          <div style="font-size:12px;color:#888">총 매출</div>
          <div style="font-size:18px;font-weight:700;color:#0f3d3e">${won(totalRev)}</div>
        </div>
        <div style="flex:1;background:#f6f9f9;padding:16px;border-radius:8px">
          <div style="font-size:12px;color:#888">순이익</div>
          <div style="font-size:18px;font-weight:700;color:#1d9e6b">${won(totalProfit)}</div>
        </div>
        <div style="flex:1;background:#f6f9f9;padding:16px;border-radius:8px">
          <div style="font-size:12px;color:#888">완료 업무</div>
          <div style="font-size:18px;font-weight:700;color:#c4622d">${totalTasks}건</div>
        </div>
      </div>
      <table style="width:100%;border-collapse:collapse;font-size:14px">
        <thead>
          <tr style="background:#0f3d3e;color:#fff">
            <th style="padding:10px;text-align:left">지역</th>
            <th style="padding:10px;text-align:right">매출</th>
            <th style="padding:10px;text-align:right">비용</th>
            <th style="padding:10px;text-align:right">이익</th>
            <th style="padding:10px;text-align:center">완료</th>
          </tr>
        </thead>
        <tbody>${tableRows}</tbody>
      </table>
      <p style="margin-top:24px;font-size:12px;color:#aaa;text-align:center">
        본 메일은 WorkSphere 대시보드에서 자동 발송되었습니다.
      </p>
    </div>
  </div>`;

  return { html, today, totalRev, totalProfit, totalTasks };
}

// 메일 발송 실행
async function sendDailyReport(to) {
  if (!MAIL_ENABLED) {
    return { ok: false, reason: 'MAIL_NOT_CONFIGURED' };
  }
  const { html, today } = buildDailyReport();
  const recipient = to || process.env.MAIL_TO || process.env.MAIL_USER;
  await transporter.sendMail({
    from: `"WorkSphere 대시보드" <${process.env.MAIL_USER}>`,
    to: recipient,
    subject: `[WorkSphere] ${today} 일일 결산 리포트`,
    html,
  });
  return { ok: true, to: recipient };
}

module.exports = { sendDailyReport, buildDailyReport, MAIL_ENABLED };
