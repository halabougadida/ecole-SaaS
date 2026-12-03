// .env.local (écrit par « neon deploy ») prioritaire, puis .env ; cherché dans backend/ puis à la racine du projet
for (const f of ['.env.local', '../.env.local', '.env', '../.env']) { try { process.loadEnvFile(f); } catch { /* absent */ } }
const { migrate, q, one, repo, pool } = require('./db');
const { hash } = require('./auth');

async function main() {
  await migrate();

  // Plans de la plateforme
  for (const [name, price, st, us] of [['Starter', 0, 60, 20], ['Pro', 49, 300, 100], ['Premium', 99, 1000, 400]]) {
    await q(`insert into plans (name, price_monthly, max_students, max_users) values ($1,$2,$3,$4) on conflict (name) do nothing`, [name, price, st, us]);
  }

  // Super admin plateforme
  const email = process.env.SUPER_ADMIN_EMAIL || 'owner@platform.local';
  const pw = process.env.SUPER_ADMIN_PASSWORD || 'ChangeMe123!';
  if (!(await one(`select id from users where school_id is null and lower(email)=lower($1)`, [email]))) {
    await q(`insert into users (email, password_hash, name, role) values ($1,$2,'Propriétaire plateforme','SUPER_ADMIN')`, [email, hash(pw)]);
    console.log(`Super admin créé : ${email}`);
  } else if (process.env.SUPER_ADMIN_PASSWORD) {
    // Le mot de passe du fichier .env fait foi à chaque démarrage (évite d'être bloqué après l'avoir changé)
    await q(`update users set password_hash=$1 where school_id is null and lower(email)=lower($2)`, [hash(pw), email]);
  }

  if (process.env.SEED_DEMO === 'false') return pool.end();

  // Écoles de démonstration (3 établissements, 6 profils chacun) — SEED_FORCE=true pour les régénérer
  await require('./seedDemo').seedDemoSchools({ force: process.env.SEED_FORCE === 'true' });
  await pool.end();
}

main().catch((e) => { console.error(e); process.exit(1); });
