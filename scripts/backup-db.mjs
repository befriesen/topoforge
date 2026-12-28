import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const dbPath = process.env.DATABASE_PATH || path.resolve(process.cwd(), 'data', 'topoforge.db');
const backupDir = process.env.BACKUP_DIR || path.resolve(path.dirname(dbPath), 'backups');
const retainDays = Number(process.env.BACKUP_RETAIN_DAYS || 30);

if (!fs.existsSync(dbPath)) {
  console.error(`Database not found at ${dbPath}`);
  process.exit(1);
}

fs.mkdirSync(backupDir, { recursive: true });
const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
const destPath = path.join(backupDir, `topoforge-${stamp}.db`);

// Safe online WAL-compatible snapshot using SQLite VACUUM INTO
const db = new DatabaseSync(dbPath);
db.exec(`VACUUM INTO '${destPath.replace(/'/g, "''")}'`);
db.close();

// Prune backups older than retainDays
const cutoffMs = Date.now() - retainDays * 24 * 60 * 60 * 1000;
let pruned = 0;
for (const file of fs.readdirSync(backupDir)) {
  if (!file.startsWith('topoforge-') || !file.endsWith('.db')) continue;
  const full = path.join(backupDir, file);
  const stat = fs.statSync(full);
  if (stat.mtimeMs < cutoffMs) {
    fs.unlinkSync(full);
    pruned++;
  }
}

console.log(`Backup created: ${destPath} (pruned ${pruned} old backup(s))`);
