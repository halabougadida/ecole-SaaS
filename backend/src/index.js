// .env.local (écrit par « neon deploy ») prioritaire, puis .env ; cherché dans backend/ puis à la racine du projet
for (const f of ['.env.local', '../.env.local', '.env', '../.env']) { try { process.loadEnvFile(f); } catch { /* absent */ } }
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const path = require('path');
const fs = require('fs');
const { migrate, rows, q } = require('./db');
const { HttpError } = require('./crud');

const app = express();
app.set('trust proxy', 1);
app.use(helmet({ contentSecurityPolicy: false, crossOriginResourcePolicy: { policy: 'cross-origin' } }));
app.use(cors({ origin: process.env.CORS_ORIGIN ? process.env.CORS_ORIGIN.split(',') : true }));
app.use(express.json({ limit: '1mb' }));

app.get('/health', (_req, res) => res.json({ ok: true }));

const authLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 30, standardHeaders: true, legacyHeaders: false });
app.use('/api/auth/login', authLimiter);
app.use('/api/auth/register-school', authLimiter);

const homework = require('./routes/homework');
app.use('/api/auth', require('./routes/auth'));
app.use('/api/platform', require('./routes/platform'));
app.use('/api/timetable', require('./routes/timetable'));
app.use('/api/grades', require('./routes/grades'));
app.use('/api/payments', require('./routes/payments'));
app.use('/api/homework', homework.homework);
app.use('/api/files', homework.files);
app.use('/api/messages', require('./routes/messages'));
app.use('/api/bi', require('./routes/bi'));
app.use('/api', require('./routes/resources'));
app.use('/api', require('./routes/admin'));
app.use('/api', require('./routes/misc'));

// Frontend (build Vite) servi par le même serveur si présent
const dist = path.join(__dirname, '../../frontend/dist');
if (fs.existsSync(dist)) {
  app.use(express.static(dist));
  app.get(/^\/(?!api).*/, (_req, res) => res.sendFile(path.join(dist, 'index.html')));
}

app.use((err, _req, res, _next) => {
  if (err instanceof HttpError) return res.status(err.status).json({ error: err.message });
  if (err.name === 'MulterError') return res.status(400).json({ error: err.message });
  console.error(err);
  res.status(500).json({ error: 'Erreur serveur' });
});

// Relances automatiques des impayés (1 par famille / 30 jours) si AUTO_REMINDERS=true
async function autoReminders() {
  const { sendReminders } = require('./routes/payments');
  const schools = await rows(`select id, current_year from schools where status in ('ACTIVE','TRIAL')`);
  for (const s of schools) {
    const recent = (await q(`select entity_id from audit_logs where school_id=$1 and action='REMIND' and created_at > now() - interval '30 days'`, [s.id])).rows.map((x) => x.entity_id);
    const stu = (await q(`select id from students where school_id=$1 and deleted_at is null and status='ACTIVE'`, [s.id])).rows.map((x) => x.id).filter((id) => !recent.includes(id));
    if (stu.length) await sendReminders({ user: { schoolId: s.id, id: null }, school: { currentYear: s.currentYear } }, stu);
  }
}

const port = process.env.PORT || 3000;
if (require.main === module) {
  migrate().then(() => {
    app.listen(port, () => console.log(`API prête sur http://localhost:${port}`));
    if (process.env.AUTO_REMINDERS === 'true') setInterval(() => autoReminders().catch(console.error), 24 * 3600 * 1000);
  }).catch((e) => { console.error('Migration impossible', e); process.exit(1); });
}

module.exports = app;
