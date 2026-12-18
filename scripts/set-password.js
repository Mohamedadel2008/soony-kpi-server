#!/usr/bin/env node
'use strict';

/**
 * Change the admin password (or the team view code) from the command line.
 *
 *   node scripts/set-password.js                  → asks for the new password
 *   node scripts/set-password.js "NewPass!2027"   → sets it directly
 *   node scripts/set-password.js --team "code"    → changes the team view code
 *
 * Only a scrypt hash is written to the database; the password itself is never
 * stored or printed.
 */

const path = require('path');
const fs = require('fs');
const readline = require('readline');
const Database = require('better-sqlite3');
const { hashPassword } = require('../src/auth');

function ask(question, hidden) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    if (hidden) {
      rl._writeToOutput = function writeToOutput(chunk) {
        if (rl.stdoutMuted) rl.output.write('*');
        else rl.output.write(chunk);
      };
    }
    rl.question(question, (answer) => {
      rl.close();
      if (hidden) process.stdout.write('\n');
      resolve(answer);
    });
    if (hidden) rl.stdoutMuted = true;
  });
}

async function main() {
  const args = process.argv.slice(2);
  const isTeam = args.includes('--team');
  const valueArgs = args.filter((arg) => arg !== '--team');
  const dataDir = process.env.DATA_DIR
    ? path.resolve(process.env.DATA_DIR)
    : path.join(__dirname, '..', 'data');
  const dbFile = path.join(dataDir, 'kpi.db');

  if (!fs.existsSync(dbFile)) {
    console.error(`مفيش قاعدة بيانات على ${dbFile}`);
    console.error('شغّل السيرفر مرة واحدة (npm start) عشان القاعدة تتعمل، وبعدها ارجع للأمر ده.');
    process.exit(1);
  }

  const db = new Database(dbFile);
  const key = isTeam ? 'team_code_hash' : 'admin_password_hash';

  let secret = valueArgs[0];
  if (!secret) {
    secret = await ask(isTeam ? 'رمز الفريق الجديد: ' : 'كلمة السر الجديدة: ', true);
    const again = await ask('أعد كتابته للتأكيد: ', true);
    if (secret !== again) {
      console.error('الكتابتين مش متطابقتين. مفيش تغيير.');
      process.exit(1);
    }
  }

  if (!isTeam && String(secret).length < 8) {
    console.error('كلمة السر لازم 8 حروف على الأقل. مفيش تغيير.');
    process.exit(1);
  }
  if (isTeam && String(secret).trim().length < 4) {
    console.error('رمز الفريق لازم 4 حروف على الأقل. مفيش تغيير.');
    process.exit(1);
  }

  db.prepare(
    'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
  ).run(key, hashPassword(String(secret).trim()));

  if (!isTeam) {
    // Any open admin session stops working after a password change.
    db.prepare("DELETE FROM sessions WHERE role = 'admin'").run();
  }
  db.close();

  console.log(isTeam ? 'تم تحديث رمز الفريق.' : 'تم تغيير كلمة سر المدير. أي جلسة مدير مفتوحة اتقفلت.');
}

main().catch((err) => {
  console.error('حصل خطأ:', err.message);
  process.exit(1);
});
