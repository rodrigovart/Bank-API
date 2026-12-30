/** Guarda uma cópia criptografada do banco de dados: `npm run backup`. É o que a tarefa diária chama. */
import { saveBackup } from "../adapters/backup/files.ts";
import { migrate, openDatabase } from "../adapters/database/database.ts";
import { loadBackupConfig, loadDatabaseUrl } from "../config.ts";

const { folder, publicKey } = loadBackupConfig(process.env);
const pool = openDatabase(loadDatabaseUrl(process.env));
try {
  await migrate(pool);
  console.log(`Backup guardado em ${await saveBackup(pool, folder, publicKey, new Date())}.`);
} finally {
  await pool.end();
}
