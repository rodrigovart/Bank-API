import type pg from "pg";
import { applyMigrations, inTransaction } from "../database/database.ts";

/** Na ordem em que podem ser gravadas: cada uma só aponta para as de cima. */
const TABLES = [
  "banks",
  "accounts",
  "bills",
  "categories",
  "recurring_bills",
  "transactions",
  "place_rules",
  "dismissed_places",
] as const;

const INVALID = "O conteúdo do backup está fora do formato.";

/** As linhas vão como o PostgreSQL as escreve em JSON. Passar pelos tipos do Node poderia mudar data ou centavo. */
type Snapshot = { migrations: string[]; tables: Partial<Record<(typeof TABLES)[number], string>> };

export async function takeSnapshot(pool: pg.Pool): Promise<string> {
  return inTransaction(pool, async (client) => {
    // Todas as tabelas no mesmo instante, mesmo com uma sincronização gravando.
    await client.query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY");
    const known: Set<string> = new Set(TABLES);
    const forgotten = [...(await tablesOf(client))].filter((name) => !known.has(name));
    if (forgotten.length > 0) throw new Error(`O backup não conhece: ${forgotten.join(", ")}.`);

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
  return inTransaction(pool, async (client) => {
    const { rows } = await client.query(
      "SELECT 1 FROM pg_class WHERE relnamespace = current_schema()::regnamespace LIMIT 1",
    );
    if (rows.length > 0) throw new Error("O banco de dados não está vazio. Restaure em um novo.");
    // As tabelas nascem como eram no dia do backup, e as mudanças posteriores passam pelos dados, no fim.
    await applyMigrations(client, migrations);
    // Um backup antigo não tem as tabelas mais novas, e as mudanças do fim as criam.
    const existing = await tablesOf(client);
    if (TABLES.some((table) => existing.has(table) !== (tables[table] !== undefined)))
      throw new Error(INVALID);
    // As categorias de fábrica nascem com a tabela. Valem as do backup.
    await client.query(`TRUNCATE ${[...existing].join(", ")}`);
    const counts: Record<string, number> = {};
    for (const table of TABLES) {
      if (tables[table] === undefined) continue;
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
    await applyMigrations(client);
    return counts;
  });
}

async function tablesOf(client: pg.PoolClient): Promise<Set<string>> {
  const { rows } = await client.query<{ name: string }>(
    "SELECT tablename AS name FROM pg_tables WHERE schemaname = current_schema() AND tablename <> 'migrations'",
  );
  return new Set(rows.map(({ name }) => name));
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
    typeof snapshot.tables === "object" &&
    snapshot.tables !== null &&
    Object.values(snapshot.tables).every((rows) => typeof rows === "string");
  if (!isValid) throw new Error(INVALID);
  return snapshot as Snapshot;
}
