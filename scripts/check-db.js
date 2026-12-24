#!/usr/bin/env node
// scripts/check-db.js
// Diagnose MySQL login problems (e.g. ER_ACCESS_DENIED_ERROR) on the server.
//
//   node scripts/check-db.js
//
// For each connection group it shows the values the app will really use, where
// each one came from (.env or an already-set process/PM2 variable, which dotenv
// will NOT override), common .env mistakes, and then tries to log in.
// Passwords are never printed: only their length and any suspicious characters.

const path = require('path');
const fs = require('fs');
const dotenv = require('dotenv');
const mysql = require('mysql2/promise');

const ENV_PATH = path.resolve(__dirname, '..', '.env');
const fileVars = fs.existsSync(ENV_PATH) ? dotenv.parse(fs.readFileSync(ENV_PATH)) : null;
const preset = { ...process.env }; // what existed before .env was loaded
if (fileVars) dotenv.config({ path: ENV_PATH });

console.log(`.env file: ${fileVars ? ENV_PATH : `NOT FOUND at ${ENV_PATH}`}\n`);

// Raw-line checks dotenv hides: an unquoted '#' silently cuts the value short,
// a key listed twice (the later one wins), Windows line endings, blank values.
if (fileVars) {
  const raw = fs.readFileSync(ENV_PATH, 'utf8');
  if (raw.includes('\r')) console.log('WARN: .env has Windows (CRLF) line endings — run: sed -i "s/\\r$//" .env');
  const seen = {};
  raw.split(/\n/).forEach((line, i) => {
    const m = line.match(/^\s*(?:export\s+)?([\w.-]+)\s*=(.*)$/);
    if (!m || !/_DB_/.test(m[1])) return;
    const [, key, rawVal] = m;
    const v = rawVal.replace(/\r$/, '').trim();
    if (seen[key]) console.log(`WARN: ${key} is defined twice (lines ${seen[key]} and ${i + 1}) — the later one wins.`);
    seen[key] = i + 1;
    if (!v) console.log(`WARN: ${key} is EMPTY (line ${i + 1}).`);
    else if (!/^["'`]/.test(v) && v.includes('#')) {
      console.log(`WARN: ${key} (line ${i + 1}) contains an unquoted '#': everything from '#' on is dropped.`);
      console.log(`      Wrap the value in double quotes: ${key}="..."`);
    }
  });
  console.log('');
}

function pick(prefix, key, fallback) {
  for (const name of [`${prefix}_DB_${key}`, `DB_${key}`]) {
    if (process.env[name] !== undefined && process.env[name] !== '') {
      let source = '.env';
      if (preset[name] !== undefined) {
        source = fileVars && fileVars[name] !== undefined && fileVars[name] !== preset[name]
          ? 'PROCESS/PM2 ENV — OVERRIDES a different value in .env!'
          : 'process/PM2 env';
      }
      return { name, value: process.env[name], source };
    }
  }
  return { name: '(default)', value: fallback, source: 'hard-coded default' };
}

function passwordInfo(pw) {
  if (!pw) return 'EMPTY';
  const notes = [`length ${pw.length}`];
  if (pw !== pw.trim()) notes.push('has leading/trailing whitespace');
  if (/^["']|["']$/.test(pw)) notes.push('starts/ends with a quote character');
  if (/\r/.test(pw)) notes.push('contains \\r (Windows line ending in .env)');
  return notes.join(', ');
}

async function check(label, prefix, fallbackDb) {
  const host = pick(prefix, 'HOST', 'localhost');
  const port = pick(prefix, 'PORT', '3306');
  const user = pick(prefix, 'USER', 'root');
  const pass = pick(prefix, 'PASSWORD', '');
  const db = pick(prefix, 'NAME', fallbackDb);

  console.log(`=== ${label} ===`);
  for (const [k, v] of [['host', host], ['port', port], ['user', user], ['database', db]]) {
    console.log(`  ${k.padEnd(9)}: ${v.value}   [${v.name} from ${v.source}]`);
  }
  console.log(`  password : ${passwordInfo(pass.value)}   [${pass.name} from ${pass.source}]`);

  try {
    const conn = await mysql.createConnection({
      host: host.value, port: Number(port.value) || 3306,
      user: user.value, password: pass.value, database: db.value, connectTimeout: 10000,
    });
    const [[r]] = await conn.query('SELECT CURRENT_USER() AS cu, USER() AS u, DATABASE() AS d');
    console.log(`  RESULT   : OK — logged in as ${r.cu} (client ${r.u}), database ${r.d}\n`);
    await conn.end();
  } catch (err) {
    console.log(`  RESULT   : FAILED — ${err.code}: ${err.message}`);
    if (err.code === 'ER_ACCESS_DENIED_ERROR') {
      console.log('             The password does not match the MySQL row for this user + client IP.');
      console.log('             (Each user@host row in MySQL has its own password.)');
    } else if (err.code === 'ER_DBACCESS_DENIED_ERROR') {
      console.log('             Login works but this user has no privileges on that database.');
    }
    console.log('');
  }
}

(async () => {
  await check('diceapp (DICEAPP_DB_*)', 'DICEAPP', 'diceapp');
  await check('default (DEFAULT_DB_*)', 'DEFAULT', 'atlas_applications');
})();
