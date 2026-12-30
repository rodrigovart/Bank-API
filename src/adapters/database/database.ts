import { readdir, readFile } from "node:fs/promises";
import pg from "pg";

const MIGRATIONS = new URL("./migrations/", import.meta.url);
/** Números quaisquer, só diferentes entre si: identificam cada trava no PostgreSQL. */
export const LOCKS = { migration: 7201, sync: 7202, choices: 7203 } as const;

const { builtins } = pg.types;
const parsers: Record<number, (value: string) => unknown> = {
  // `date` viraria um Date no fuso da máquina, e o dia poderia mudar.
  [builtins.DATE]: (value) => value,
  [builtins.TIMESTAMPTZ]: (value) => new Date(value).toISOString(),
  // Centavos cabem com folga em um inteiro seguro. Se um dia não couberem, é melhor falhar que arredondar.
  [builtins.INT8]: (value) => {
    const number = Number(value);
    if (!Number.isSafeInteger(number)) throw new Error("Inteiro grande demais no banco de dados.");
    return number;
  },
};

export function openDatabase(url: string): pg.Pool {
  const types = {
    getTypeParser: ((oid: number, format?: "text" | "binary") =>
      parsers[oid] ?? pg.types.getTypeParser(oid, format as "text")) as typeof pg.types.getTypeParser,
  };
  const pool = new pg.Pool({
    connectionString: url,
    types,
    max: 5,
    connectionTimeoutMillis: 10_000,
    statement_timeout: 30_000,
  });
  // Conexão ociosa que cai emite `error`. Sem ouvinte, derrubaria o processo; o pool já a descarta sozinho.
  pool.on("error", () => {});
  return pool;
}

export async function inTransaction<T>(
  pool: pg.Pool,
  work: (client: pg.PoolClient) => Promise<T>,
): Promise<T> {
  const client = await pool.connect();
  let broken = false;
  try {
    await client.query("BEGIN");
    const result = await work(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    // Se nem o ROLLBACK passa, a conexão não volta para o pool. O erro que importa é o primeiro.
    await client.query("ROLLBACK").catch(() => {
      broken = true;
    });
    throw error;
  } finally {
    client.release(broken);
  }
}

/**
 * Toda gravação que olha as escolhas da pessoa entra aqui, inclusive a leitura dos bancos: uma por vez.
 * Assim, entre conferir e gravar nada muda, e um toque duplo grava uma vez só.
 */
export async function changingChoices<T>(
  pool: pg.Pool,
  work: (client: pg.PoolClient) => Promise<T>,
): Promise<T> {
  return inTransaction(pool, async (client) => {
    await client.query("SELECT pg_advisory_xact_lock($1)", [LOCKS.choices]);
    return work(client);
  });
}

/** Aplica, em ordem, os arquivos que ainda não rodaram. Dois processos ao mesmo tempo esperam um pelo outro. */
export async function migrate(pool: pg.Pool): Promise<void> {
  await inTransaction(pool, (client) => applyMigrations(client));
}

/** Precisa rodar dentro de uma transação. Sem `files`, aplica todos. */
export async function applyMigrations(client: pg.PoolClient, files?: string[]): Promise<void> {
  const wanted = files ?? (await readdir(MIGRATIONS)).filter((file) => file.endsWith(".sql")).sort();
  await client.query("SELECT pg_advisory_xact_lock($1)", [LOCKS.migration]);
  await client.query("CREATE TABLE IF NOT EXISTS migrations (file text PRIMARY KEY)");
  const { rows } = await client.query<{ file: string }>("SELECT file FROM migrations");
  const applied = new Set(rows.map(({ file }) => file));
  for (const file of wanted.filter((name) => !applied.has(name))) {
    await client.query(await readFile(new URL(file, MIGRATIONS), "utf8"));
    await client.query("INSERT INTO migrations VALUES ($1)", [file]);
  }
}
