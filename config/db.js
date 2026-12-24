// config/db.js
// Two MySQL connection pools (mysql2 / promise API), mirroring the two CodeIgniter
// database groups the original app used:
//
//   - `diceapp`  : the primary admissions database. Almost every read (schools,
//                  certifications, specialisations, countries/states/cities, agents,
//                  academic years) and the master writes (isdi_admsn_appln,
//                  isdi_admsn_documents_uploads, applicant status) go here.
//   - `defaultDb`: the secondary store that receives the per-year application row
//                  (isdi_admsn_appln_uni / isdi_admsn_appln_ay_11) and whose
//                  insert_id drives the application id.
//
// Point the .env values at your EXISTING ATLAS databases — this file only connects,
// it never creates or migrates tables.

const path = require('path');
const fs = require('fs');

// Load .env from the project root, NOT from process.cwd(). PM2 (and cron) often
// start the process from another directory, in which case a bare
// require('dotenv').config() silently finds nothing and every DB_* value falls
// back to root / no password ("Access denied for user 'root' (using password: NO)").
const ENV_PATH = path.resolve(__dirname, '..', '.env');
if (fs.existsSync(ENV_PATH)) {
  // override: .env always wins over stale values PM2 may have saved from an
  // earlier start (dotenv otherwise keeps any variable that is already set).
  require('dotenv').config({ path: ENV_PATH, override: true });
} else {
  console.warn(`[db] No .env file found at ${ENV_PATH} — using process environment only.`);
}
const mysql = require('mysql2');

// Read a setting: group-specific key first, then the shared DB_* key. Values are
// trimmed and stray surrounding quotes / Windows \r removed, so a hand-edited
// .env cannot silently send a slightly different password.
function env(prefix, key) {
  for (const name of [`${prefix}_DB_${key}`, `DB_${key}`]) {
    let v = process.env[name];
    if (v === undefined) continue;
    v = v.replace(/\r/g, '').trim().replace(/^(["'])(.*)\1$/, '$2');
    if (v !== '') return v;
  }
  return undefined;
}

const settings = {};

function makePool(prefix, fallbackName) {
  const cfg = {
    host: env(prefix, 'HOST') || 'localhost',
    port: Number(env(prefix, 'PORT')) || 3306,
    user: env(prefix, 'USER') || 'root',
    password: env(prefix, 'PASSWORD') || '',
    database: env(prefix, 'NAME') || fallbackName,
  };
  if (!env(prefix, 'USER') || !env(prefix, 'PASSWORD')) {
    console.warn(`[db] ${prefix}_DB_USER / ${prefix}_DB_PASSWORD (or DB_USER / DB_PASSWORD) are not set — falling back to defaults.`);
  }
  settings[prefix] = cfg;
  return mysql.createPool({
    ...cfg,
    waitForConnections: true,
    connectionLimit: Number(env(prefix, 'CONNECTION_LIMIT')) || 10,
    queueLimit: 0,
    dateStrings: true,
  }).promise();
}

const diceapp = makePool('DICEAPP', 'diceapp');
const defaultDb = makePool('DEFAULT', 'atlas_applications');

// Verify both connections at startup so a bad password fails loudly (but never crashes).
(async () => {
  for (const [name, prefix, pool] of [['diceapp', 'DICEAPP', diceapp], ['default', 'DEFAULT', defaultDb]]) {
    const s = settings[prefix];
    try {
      const conn = await pool.getConnection();
      console.log(`[db] Connected to MySQL group "${name}" (${s.user}@${s.host}/${s.database})`);
      conn.release();
    } catch (err) {
      console.error(`[db] MySQL group "${name}" connection FAILED:`, err.code, '-', err.message);
      // What was actually sent (password length only, never the password).
      console.error(`[db]   sent: host=${s.host}:${s.port} user=${s.user} database=${s.database} password length=${s.password.length}`);
      if (err.code === 'ER_ACCESS_DENIED_ERROR') {
        console.error(`[db]   MySQL rejected this user/password for the client IP shown above. Fix the password for that user@IP row on the MySQL server, or ${prefix}_DB_PASSWORD in .env.`);
      } else {
        console.error('[db]   Check your .env DB_* values.');
      }
    }
  }
})();

module.exports = { diceapp, defaultDb };
