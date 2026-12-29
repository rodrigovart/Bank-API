/**
 * Lê os bancos e guarda: `npm run sync`. É o que a tarefa diária chama.
 * Pode rodar de novo sem medo: não duplica, e duas ao mesmo tempo não se misturam.
 */
import { migrate, openDatabase } from "../adapters/database/database.ts";
import { databaseWriter } from "../adapters/database/writer.ts";
import { PluggyClient } from "../adapters/pluggy/client.ts";
import { pluggySource } from "../adapters/pluggy/source.ts";
import { loadDatabaseUrl, loadPluggyConfig } from "../config.ts";
import { syncBanks } from "../domain/sync.ts";

const { credentials, itemIds } = loadPluggyConfig(process.env);
const pool = openDatabase(loadDatabaseUrl(process.env));
try {
  await migrate(pool);
  const source = pluggySource(new PluggyClient(credentials), itemIds);
  const results = await syncBanks(source, databaseWriter(pool), itemIds.keys());
  if (results === null) console.log("Outra sincronização já está em andamento.");
  for (const { bank, outcome } of results ?? []) {
    console.log(`${bank}: ${outcome}`);
    if (outcome !== "saved" && outcome !== "skipped") process.exitCode = 1;
  }
} finally {
  await pool.end();
}
