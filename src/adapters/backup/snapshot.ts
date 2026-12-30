import type pg from "pg";
import { applyMigrations, inTransaction, migrate } from "../database/database.ts";

/** Na ordem em que podem ser gravadas: cada uma só aponta para as de cima. */
const TABLES = ["banks", "accounts", "bills", "transactions"] as const;

/** As linhas vão como o PostgreSQL as escreve em JSON. Passar pelos tipos do Node poderia mudar data ou centavo. */
type Snapshot = { migrations: string[]; tables: Record<(typeof TABLES)[number], string> };

export async function takeSnapshot(pool: pg.Pool): Promise<string> {
  return inTransaction(pool, async (client) => {
    // Todas as tabelas no mesmo instante, mesmo com uma sincronização gravando.
    await client.query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY");
    const { rows: found } = await client.query<{ name: string }>(
      "SELECT tablename AS name FROM pg_tables WHERE schemaname = current_schema() AND tablename <> 'migrations'",
    );
    const forgotten = found.filter(({ name }) => !TABLES.some((table) => table === name));
    if (forgotten.length > 0)
      throw new Error(`O backup não conhece: ${forgotten.map(({ name }) => name).join(", ")}.`);

    const { rows: migrations } = await client.query<{ file: string }>(
      "SELECT file FROM migrations ORDER BY file",
    );
    const tables: [string, string][] = [];
    for (const table of TABLES) {
      const { rows } = await client.query<{ data: string }>(
        `SELECT coalesce(json_agg(t), '[]')::text AS data FROM ${table} t`,
      );
      tables.push([table, rows[0]?.data ?? "[]"]);
    }
    return JSON.stringify({
      migrations: migrations.map(({ file }) => file),
      tables: Object.fromEntries(tables),
    });
  });
}

/** Devolve quantas linhas gravou em cada tabela. */
export async function restoreSnapshot(pool: pg.Pool, content: string): Promise<Record<string, number>> {
  const { migrations, tables } = readSnapshot(content);
  const counts = await inTransaction(pool, async (client) => {
    const { rows } = await client.query(
      "SELECT 1 FROM pg_class WHERE relnamespace = current_schema()::regnamespace LIMIT 1",
    );
    if (rows.length > 0) throw new Error("O banco de dados não está vazio. Restaure em um novo.");
    // As tabelas nascem como eram no dia do backup, e as mudanças posteriores passam pelos dados.
    await applyMigrations(client, migrations);
    const counts: Record<string, number> = {};
    for (const table of TABLES) {
      try {
        const { rowCount } = await client.query(
          `INSERT INTO ${table} SELECT * FROM json_populate_recordset(NULL::${table}, $1::json)`,
          [tables[table]],
        );
        counts[table] = rowCount ?? 0;
      } catch (error) {
        // O erro do PostgreSQL cita os valores da linha recusada.
        const code = error instanceof Error && "code" in error ? error.code : "sem código";
        throw new Error(`Não foi possível restaurar a tabela ${table} (${code}).`);
      }
    }
    return counts;
  });
  await migrate(pool);
  return counts;
}

function readSnapshot(content: string): Snapshot {
  let snapshot: Partial<Snapshot> | null = null;
  try {
    snapshot = JSON.parse(content);
  } catch {
    // O erro original cita um pedaço do conteúdo.
  }
  const isValid =
    Array.isArray(snapshot?.migrations) &&
    snapshot.migrations.every((file) => /^[\w-]+\.sql$/.test(file)) &&
    TABLES.every((table) => typeof snapshot.tables?.[table] === "string");
  if (!isValid) throw new Error("O conteúdo do backup está fora do formato.");
  return snapshot as Snapshot;
}
