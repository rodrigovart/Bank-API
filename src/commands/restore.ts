/** Recupera um backup em um banco vazio: `npm run restore -- <arquivo> <chave privada>`. */
import { createPrivateKey } from "node:crypto";
import { readFile } from "node:fs/promises";
import { restoreBackup } from "../adapters/backup/files.ts";
import { openDatabase } from "../adapters/database/database.ts";
import { loadDatabaseUrl } from "../config.ts";

const [file, keyFile] = process.argv.slice(2);
if (!file || !keyFile) throw new Error("Use: npm run restore -- <arquivo> <chave privada>");
const privateKey = createPrivateKey(await readFile(keyFile));
const pool = openDatabase(loadDatabaseUrl(process.env));
try {
  const counts = await restoreBackup(pool, file, privateKey);
  for (const [table, count] of Object.entries(counts)) console.log(`${table}: ${count}`);
} finally {
  await pool.end();
}
