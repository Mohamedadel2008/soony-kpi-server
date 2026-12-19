#!/usr/bin/env node
'use strict';

/**
 * تغيير كلمة سر المدير من الـ terminal.
 *
 *   node scripts/set-password.js                  → بيسألك على كلمة السر الجديدة
 *   node scripts/set-password.js "NewPass!2027"   → بيحددها على طول
 *
 * بيتخزن hash بس (scrypt). كلمة السر نفسها مش بتتخزن ولا بتتطبع.
 * أي جلسة مدير مفتوحة بتتلغي بعد التغيير.
 */

const path = require('path');
const fs = require('fs');
const readline = require('readline');
const Database = require('better-sqlite3');
const { hashPassword } = require('../src/password');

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

  let secret = args[0];
  if (!secret) {
    secret = await ask('كلمة السر الجديدة: ', true);
    const again = await ask('أعد كتابته للتأكيد: ', true);
    if (secret !== again) {
      console.error('الكتابتين مش متطابقتين. مفيش تغيير.');
      process.exit(1);
    }
  }

  if (String(secret).length < 8) {
    console.error('كلمة السر لازم 8 حروف على الأقل. مفيش تغيير.');
    process.exit(1);
  }

  db.prepare(
    'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
  ).run('admin_password_hash', hashPassword(String(secret)));

  // أي جلسة مفتوحة بتتلغي.
  db.prepare('DELETE FROM sessions').run();
  db.close();

  console.log('تم تغيير كلمة سر المدير. أي جلسة مفتوحة اتقفلت.');
}

main().catch((err) => {
  console.error('حصل خطأ:', err.message);
  process.exit(1);
});
