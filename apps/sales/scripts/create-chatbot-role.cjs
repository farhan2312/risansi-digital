#!/usr/bin/env node
// Create (or re-grant) the read-only database role the chatbot connects as.
//
//   node --env-file=.env.local scripts/create-chatbot-role.cjs
//   node --env-file=.env.local scripts/create-chatbot-role.cjs --rotate
//
// Idempotent. Run it again after adding a table to the dictionary, or with
// --rotate to issue a new password.
//
// NOT A MIGRATION, on purpose. A role carries a password, and a migration file
// is committed to git — so putting this in migrations/ would publish the
// credential to everyone with repo access, for ever, including in the history
// after it was "removed". The password is generated here, written to a
// gitignored env file, and never printed.
//
// The allowlist IS the data dictionary. The role is granted SELECT on exactly
// the 66 tables the dictionary documents, so the 16 tables deliberately left
// out of it — the frozen complaint archives, page_activity, the upload logs,
// schema_migrations — are unreachable rather than merely undocumented. No
// default privileges are set, which means a table added later is NOT granted
// automatically: re-run this script, and until you do the bot cannot read a
// table nobody has reviewed.

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { Client } = require('pg');

const ROTATE = process.argv.includes('--rotate');
const ROLE = 'chatbot_ro';
const CRED_FILE = path.join(__dirname, '..', '.env.chatbot.local');

const admin = new Client({
  host: process.env.DB_HOST, port: Number(process.env.DB_PORT) || 5432,
  database: process.env.RISANSI_DB_NAME, user: process.env.DB_USER,
  password: process.env.DB_PASSWORD, ssl: { rejectUnauthorized: false },
});

// Azure rejects some punctuation in passwords and the URL-safe alphabet avoids
// any need to escape it in a connection string.
const newPassword = () => crypto.randomBytes(36).toString('base64url');

const ident = (s) => {
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(s)) throw new Error(`refusing to interpolate identifier ${s}`);
  return `"${s}"`;
};

// CREATE ROLE and ALTER ROLE are utility statements, and PostgreSQL does not
// accept bind parameters in those — so the password has to go into the SQL
// text. That is only safe because newPassword() emits base64url, whose whole
// alphabet is [A-Za-z0-9_-]: no quote, no backslash, nothing to escape. The
// assertion is what makes that a guarantee rather than an assumption, so a
// later change to the generator cannot quietly turn this into an injection.
const passwordLiteral = (s) => {
  if (!/^[A-Za-z0-9_-]+$/.test(s)) throw new Error('generated password is not injection-safe to inline');
  return `'${s}'`;
};

(async () => {
  await admin.connect();
  const q = async (sql, p = []) => (await admin.query(sql, p)).rows;

  const db = (await q('SELECT current_database() AS d'))[0].d;
  const existed = (await q('SELECT 1 FROM pg_roles WHERE rolname = $1', [ROLE])).length > 0;

  // Anything granted to PUBLIC lands on the new role whether we want it or
  // not, so it has to be reported rather than assumed absent.
  const publicGrants = await q(`
    SELECT table_name, privilege_type FROM information_schema.role_table_grants
     WHERE grantee = 'PUBLIC' AND table_schema = 'public' ORDER BY 1, 2`);
  if (publicGrants.length) {
    console.log(`WARNING: ${publicGrants.length} privilege(s) are granted to PUBLIC and`);
    console.log('reach every role, including this one:');
    for (const g of publicGrants.slice(0, 20)) console.log(`  ${g.table_name}: ${g.privilege_type}`);
  }

  const scope = (await q('SELECT table_name FROM data_dictionary_tables ORDER BY table_name'))
    .map(r => r.table_name);
  const dictRelations = ['data_dictionary_tables', 'data_dictionary_columns',
    'data_dictionary', 'data_dictionary_search'];

  // users is granted column by column so the bcrypt hash is unreadable rather
  // than merely unread. Everything except password_hash.
  const userCols = (await q(`
    SELECT column_name FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name = 'users'
       AND column_name <> 'password_hash'
     ORDER BY ordinal_position`)).map(r => r.column_name);

  let password = null;
  try {
    await admin.query('BEGIN');

    if (!existed) {
      password = newPassword();
      await admin.query(
        `CREATE ROLE ${ident(ROLE)} LOGIN PASSWORD ${passwordLiteral(password)}
           NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS
           CONNECTION LIMIT 10`);
      console.log(`created role ${ROLE}`);
    } else if (ROTATE) {
      password = newPassword();
      await admin.query(`ALTER ROLE ${ident(ROLE)} WITH PASSWORD ${passwordLiteral(password)}`);
      console.log(`rotated the password for ${ROLE}`);
    } else {
      console.log(`role ${ROLE} already exists — re-applying grants, password unchanged`);
    }

    // Guards. The grants below are what actually prevent writes; these stop an
    // accident becoming an incident, and keep one runaway question from
    // sitting on the production database.
    await admin.query(`ALTER ROLE ${ident(ROLE)} SET default_transaction_read_only = on`);
    await admin.query(`ALTER ROLE ${ident(ROLE)} SET statement_timeout = '15s'`);
    await admin.query(`ALTER ROLE ${ident(ROLE)} SET idle_in_transaction_session_timeout = '60s'`);
    await admin.query(`ALTER ROLE ${ident(ROLE)} SET lock_timeout = '5s'`);

    await admin.query(`GRANT CONNECT ON DATABASE ${ident(db)} TO ${ident(ROLE)}`);
    await admin.query(`GRANT USAGE ON SCHEMA public TO ${ident(ROLE)}`);

    let granted = 0;
    for (const t of scope) {
      if (t === 'users') continue;
      await admin.query(`GRANT SELECT ON ${ident(t)} TO ${ident(ROLE)}`);
      granted++;
    }
    await admin.query(
      `GRANT SELECT (${userCols.map(ident).join(', ')}) ON ${ident('users')} TO ${ident(ROLE)}`);
    for (const v of dictRelations) {
      await admin.query(`GRANT SELECT ON ${ident(v)} TO ${ident(ROLE)}`);
    }
    // The compatibility view over client_revenue_uploaded; the bot may meet it.
    await admin.query(`GRANT SELECT ON ${ident('client_revenue_monthly')} TO ${ident(ROLE)}`);

    await admin.query('COMMIT');
    console.log(`granted SELECT on ${granted} dictionary tables`
      + `, ${userCols.length} of users' columns (password_hash withheld)`
      + `, ${dictRelations.length} dictionary relations, 1 compatibility view`);
  } catch (e) {
    await admin.query('ROLLBACK');
    console.error('rolled back:', e.message);
    await admin.end();
    process.exit(1);
  }

  if (password) {
    const body = `# Read-only database credentials for the market-intelligence chatbot.\n`
      + `# Generated ${new Date().toISOString()} by scripts/create-chatbot-role.cjs.\n`
      + `# This file is gitignored. Move it to wherever the bot runs; do not commit it.\n`
      + `# Rotate with: node --env-file=.env.local scripts/create-chatbot-role.cjs --rotate\n`
      + `CHATBOT_DB_HOST=${process.env.DB_HOST}\n`
      + `CHATBOT_DB_PORT=${process.env.DB_PORT || 5432}\n`
      + `CHATBOT_DB_NAME=${process.env.RISANSI_DB_NAME}\n`
      + `CHATBOT_DB_USER=${ROLE}\n`
      + `CHATBOT_DB_PASSWORD=${password}\n`
      + `CHATBOT_DB_SSL=require\n`;
    fs.writeFileSync(CRED_FILE, body, { mode: 0o600 });
    console.log(`\ncredentials written to ${CRED_FILE}`);
    console.log('(gitignored — the password is not printed anywhere else)');
  }

  await admin.end();

  // ── Prove it, by connecting as the role ────────────────────────────────
  if (!password) {
    console.log('\nPassword unchanged, so the role cannot be tested from here.');
    console.log(`Re-run with --rotate to issue a new one and verify.`);
    return;
  }

  const bot = new Client({
    host: process.env.DB_HOST, port: Number(process.env.DB_PORT) || 5432,
    database: process.env.RISANSI_DB_NAME, user: ROLE, password,
    ssl: { rejectUnauthorized: false },
  });
  await bot.connect();
  console.log(`\nconnected as ${ROLE} — verifying:`);

  const check = async (label, sql, expect) => {
    try {
      const r = await bot.query(sql);
      const val = r.rows[0] ? Object.values(r.rows[0])[0] : '(no rows)';
      console.log(`  ${expect === 'allow' ? 'OK  ' : 'FAIL'} ${label}: ${val}`);
      return expect === 'allow';
    } catch (e) {
      const good = expect === 'deny';
      console.log(`  ${good ? 'OK  ' : 'FAIL'} ${label}: ${e.message.split('\n')[0]}`);
      return good;
    }
  };

  const results = [];
  results.push(await check('can read clients', `SELECT count(*) FROM clients WHERE deleted_at IS NULL`, 'allow'));
  results.push(await check('can read the dictionary', `SELECT count(*) FROM data_dictionary_search`, 'allow'));
  results.push(await check('can search by vector', `SELECT count(*) FROM data_dictionary_columns WHERE embedding IS NOT NULL`, 'allow'));
  results.push(await check("can read users' safe columns", `SELECT count(*) FROM users WHERE is_active`, 'allow'));
  results.push(await check('CANNOT read password_hash', `SELECT password_hash FROM users LIMIT 1`, 'deny'));
  results.push(await check('CANNOT insert', `INSERT INTO app_settings (key, value) VALUES ('x','y')`, 'deny'));
  results.push(await check('CANNOT update', `UPDATE clients SET city = city WHERE false`, 'deny'));
  results.push(await check('CANNOT delete', `DELETE FROM clients WHERE false`, 'deny'));
  results.push(await check('CANNOT create a table', `CREATE TABLE zzz_probe (i int)`, 'deny'));
  results.push(await check('CANNOT read page_activity', `SELECT count(*) FROM page_activity`, 'deny'));
  results.push(await check('CANNOT read a frozen archive', `SELECT count(*) FROM archive_complaints_20261028`, 'deny'));
  results.push(await check('CANNOT read schema_migrations', `SELECT count(*) FROM schema_migrations`, 'deny'));

  const guards = await bot.query(`SELECT current_setting('default_transaction_read_only') AS ro,
                                         current_setting('statement_timeout') AS t`);
  console.log(`  session guards: read-only=${guards.rows[0].ro}, statement_timeout=${guards.rows[0].t}`);

  await bot.end();
  const failed = results.filter(x => !x).length;
  console.log(`\n${results.length - failed}/${results.length} checks passed`
    + (failed ? ' — LOOK AT THE FAILURES ABOVE' : ''));
  if (failed) process.exitCode = 1;
})().catch(e => { console.error('ERR:', e.message); process.exit(1); });
