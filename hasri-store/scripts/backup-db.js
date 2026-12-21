'use strict';

const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');

const projectRoot = path.resolve(__dirname, '..');
const sourcePath = path.resolve(process.env.STORE_DB_PATH || path.join(projectRoot, 'data', 'store.db'));
const backupDir = path.resolve(process.env.BACKUP_DIR || path.join(path.dirname(sourcePath), 'backups'));
const backupPath = path.join(backupDir, 'store-backup.db');
const tempPath = path.join(backupDir, `.store-backup-${process.pid}.tmp`);

async function main() {
  if (!fs.existsSync(sourcePath)) {
    throw new Error(`SQLite database not found: ${sourcePath}`);
  }
  fs.mkdirSync(backupDir, { recursive: true });

  let source;
  try {
    source = new Database(sourcePath, { readonly: true, fileMustExist: true });
    // SQLite's online backup API includes committed WAL data in a consistent snapshot.
    await source.backup(tempPath);
  } finally {
    if (source && source.open) source.close();
  }

  const check = new Database(tempPath, { readonly: true, fileMustExist: true });
  const integrity = check.pragma('integrity_check', { simple: true });
  check.close();
  if (integrity !== 'ok') {
    throw new Error(`Backup integrity check failed: ${integrity}`);
  }

  // A single stable target is atomically replaced on each run; no dated copies accumulate.
  try {
    fs.renameSync(tempPath, backupPath);
  } catch (error) {
    if (!['EEXIST', 'EPERM'].includes(error.code)) throw error;
    fs.rmSync(backupPath, { force: true });
    fs.renameSync(tempPath, backupPath);
  }

  for (const suffix of ['-wal', '-shm']) {
    fs.rmSync(`${tempPath}${suffix}`, { force: true });
  }
  const bytes = fs.statSync(backupPath).size;
  console.log(`SQLite backup verified and updated: ${backupPath} (${bytes.toLocaleString()} bytes)`);
}

main().catch(error => {
  for (const file of [tempPath, `${tempPath}-wal`, `${tempPath}-shm`]) {
    try { fs.rmSync(file, { force: true }); } catch (_) {}
  }
  console.error(`SQLite backup failed: ${error.message}`);
  process.exitCode = 1;
});
