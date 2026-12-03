const { q, one } = require('./db');

// Notification interne + e-mail (SendGrid si SENDGRID_API_KEY, sinon log console)
async function notify(schoolId, userId, title, body, link) {
  await q(`insert into notifications (school_id, user_id, title, body, link) values ($1,$2,$3,$4,$5)`,
    [schoolId, userId, title, body, link || null]);
  const u = await one(`select email from users where id = $1 and school_id = $2`, [userId, schoolId]);
  if (!u) return 'NO_USER';
  try {
    return await sendEmail(u.email, title, body); // 'SENT' | 'SIMULATED'
  } catch (e) {
    console.error('email', e.message);
    return 'FAILED';
  }
}

async function sendEmail(to, subject, text) {
  const key = process.env.SENDGRID_API_KEY;
  if (!key) { console.log(`[email simulé] à=${to} sujet="${subject}"`); return 'SIMULATED'; }
  const r = await fetch('https://api.sendgrid.com/v3/mail/send', {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      personalizations: [{ to: [{ email: to }] }],
      from: { email: process.env.MAIL_FROM || 'no-reply@example.com' },
      subject, content: [{ type: 'text/plain', value: text }],
    }),
  });
  if (!r.ok) throw new Error('SendGrid ' + r.status);
  return 'SENT';
}

module.exports = { notify, sendEmail };
