import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import fs, { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import type pg from "pg";
import { open, seal } from "../../src/adapters/backup/envelope.ts";
import { restoreBackup, saveBackup } from "../../src/adapters/backup/files.ts";
import { restoreSnapshot, takeSnapshot } from "../../src/adapters/backup/snapshot.ts";
import { databaseReader } from "../../src/adapters/database/reader.ts";
import { testDatabase } from "../support/database.ts";

const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: 3072 });
const TABLES = [
  "banks",
  "accounts",
  "bills",
  "categories",
  "recurring_bills",
  "transactions",
  "place_rules",
  "dismissed_places",
];

/** Cada coluna que pode faltar aparece preenchida e vazia. */
async function fill(pool: pg.Pool) {
  await pool.query(`
    INSERT INTO banks VALUES ('banco-x', 'connected', '2026-01-10T03:00:00.123Z', NULL);
    INSERT INTO accounts (id, source_id, bank, kind, name, currency, balance_cents, limit_cents, removed_at) VALUES
      ('00000000-0000-4000-8000-000000000001', 'a', 'banco-x', 'checking', 'Conta “ç” 📱', 'BRL', 9007199254740991, NULL, NULL),
      ('00000000-0000-4000-8000-000000000002', 'b', 'banco-x', 'credit_card', 'Cartão', 'BRL', NULL, 5000, now());
    INSERT INTO bills VALUES
      ('00000000-0000-4000-8000-000000000003', 'f', '00000000-0000-4000-8000-000000000002', '2026-02-05', NULL, 1000, NULL, 'BRL');
    DELETE FROM categories WHERE id = 'gifts';
    UPDATE categories SET name = 'Mercado e feira', monthly_limit_cents = 90000 WHERE id = 'groceries';
    INSERT INTO recurring_bills VALUES
      ('00000000-0000-4000-8000-000000000004', 'Aluguel', 'aluguel', 180000, false, 31, 'rent', NULL);
    INSERT INTO place_rules VALUES ('padaria', 'groceries');
    INSERT INTO dismissed_places VALUES ('cinema');
    INSERT INTO transactions (day, description, amount_cents, currency, direction, status, category_id, counts_choice,
      recurring_bill_id, is_bill_placeholder) VALUES
      ('2026-01-05', 'Aluguel', 180000, 'BRL', 'out', 'posted', 'rent', true, '00000000-0000-4000-8000-000000000004', true);
    INSERT INTO transactions (source_id, account_id, day, description, amount_cents, currency, direction, status,
      installment_number, installment_total, bill_id, bill_month, purpose) VALUES
      ('t', '00000000-0000-4000-8000-000000000002', '2026-01-10', E'Loja ''X''\\n"Y" \\\\', 1000, 'BRL', 'out', 'posted',
        1, 2, '00000000-0000-4000-8000-000000000003', '2026-02', 'card_bill'),
      ('u', '00000000-0000-4000-8000-000000000001', '2026-01-11', 'Loja Z', 0, 'BRL', 'in', 'pending',
        NULL, NULL, NULL, NULL, 'regular')`);
}

const contents = (pool: pg.Pool) =>
  Promise.all(
    TABLES.map(async (table) => (await pool.query(`SELECT t::text FROM ${table} t ORDER BY 1`)).rows),
  );

/** Troca o que se lê de um arquivo, só durante o teste. */
function replaceFile(context: TestContext, ending: string, content: string) {
  const original = fs.readFile;
  fs.readFile = (async (path: string, options: "utf8") =>
    String(path).endsWith(ending) ? Buffer.from(content) : original(path, options)) as typeof fs.readFile;
  syncBuiltinESMExports();
  context.after(() => {
    fs.readFile = original;
    syncBuiltinESMExports();
  });
}

async function folder(context: TestContext) {
  const path = await mkdtemp(join(tmpdir(), "bank-backup-"));
  context.after(() => rm(path, { recursive: true }));
  return path;
}

test("o que foi guardado volta igual em um banco vazio", async (context) => {
  const pool = await testDatabase(context);
  await fill(pool);
  const path = await saveBackup(pool, await folder(context), publicKey, new Date("2026-01-15T12:00:00Z"));
  assert.match(path, /bank-api-2026-01-15T12-00-00\.000Z\.bkp$/);

  const restored = await testDatabase(context, true);
  assert.deepEqual(await restoreBackup(restored, path, privateKey), {
    banks: 1,
    accounts: 2,
    bills: 1,
    categories: 14,
    recurring_bills: 1,
    transactions: 3,
    place_rules: 1,
    dismissed_places: 1,
  });
  assert.deepEqual(await contents(restored), await contents(pool));
  assert.equal((await databaseReader(restored).banks()).length, 1);
});

test("o arquivo não deixa ler nada sem a chave privada", async (context) => {
  const pool = await testDatabase(context);
  await fill(pool);
  const path = await saveBackup(pool, await folder(context), publicKey, new Date());
  const file = await readFile(path);
  assert.doesNotMatch(file.toString("latin1"), /banco-x|Loja/);
  const other = generateKeyPairSync("rsa", { modulusLength: 3072 });
  assert.throws(() => open(file, other.privateKey), /chave é outra/);
});

test("arquivo mexido, cortado ou de outro tipo é recusado", () => {
  const file = seal("conteúdo", publicKey);
  assert.equal(open(file, privateKey), "conteúdo");
  for (const position of [10, 8 + 384, 8 + 384 + 12, file.length - 1]) {
    const changed = Buffer.from(file);
    changed[position] = (changed[position] ?? 0) ^ 1;
    assert.throws(() => open(changed, privateKey), /danificado/);
  }
  for (const size of [20, 8 + 384 + 14, file.length - 1])
    assert.throws(() => open(file.subarray(0, size), privateKey), /danificado/);
  assert.throws(() => open(Buffer.from("texto qualquer"), privateKey), /não é um backup/);
});

test("não escreve por cima de outro backup", async (context) => {
  const pool = await testDatabase(context);
  const path = await folder(context);
  const now = new Date();
  await saveBackup(pool, path, publicKey, now);
  await assert.rejects(saveBackup(pool, path, publicKey, now), /EEXIST/);
});

test("só restaura em banco vazio", async (context) => {
  const pool = await testDatabase(context);
  await fill(pool);
  const before = await contents(pool);
  await assert.rejects(restoreSnapshot(pool, await takeSnapshot(pool)), /não está vazio/);
  assert.deepEqual(await contents(pool), before);
});

test("tabela nova que ninguém incluiu no backup é erro, e não perda silenciosa", async (context) => {
  const pool = await testDatabase(context);
  await pool.query("CREATE TABLE goals (id text)");
  await assert.rejects(takeSnapshot(pool), /não conhece: goals/);
});

test("backup de uma versão antiga ganha as mudanças que vieram depois", async (context) => {
  const old = {
    migrations: ["001-bancos.sql"],
    tables: {
      banks: '[{"bank":"banco-x","state":"connected"}]',
      accounts: "[]",
      bills: "[]",
      transactions: "[]",
    },
  };
  const pool = await testDatabase(context, true);
  await restoreSnapshot(pool, JSON.stringify(old));
  assert.equal((await databaseReader(pool).banks())[0]?.bank, "banco-x");
  assert.equal((await pool.query("SELECT 1 FROM migrations")).rowCount, 4);
  assert.equal((await pool.query("SELECT 1 FROM categories")).rowCount, 15);
});

test("backup sem uma tabela que já existia no dia dele é recusado", async (context) => {
  const pool = await testDatabase(context);
  const snapshot = JSON.parse(await takeSnapshot(pool));
  delete snapshot.tables.place_rules;
  const empty = await testDatabase(context, true);
  await assert.rejects(restoreSnapshot(empty, JSON.stringify(snapshot)), /fora do formato/);
});

test("falha no meio não deixa nada gravado nem mostra o conteúdo", async (context) => {
  const pool = await testDatabase(context, true);
  const broken = {
    migrations: ["001-bancos.sql"],
    tables: {
      banks: '[{"bank":"banco-secreto","state":"connected"},{"bank":"banco-secreto","state":"connected"}]',
      accounts: "[]",
      bills: "[]",
      transactions: "[]",
    },
  };
  const isSilent = (error: Error) =>
    /banks \(23505\)/.test(error.message) &&
    !JSON.stringify(error, Object.getOwnPropertyNames(error)).includes("secreto");
  await assert.rejects(restoreSnapshot(pool, JSON.stringify(broken)), isSilent);
  for (const content of ["segredo", "null", "{}", JSON.stringify({ ...broken, migrations: ["../x.sql"] })])
    await assert.rejects(
      restoreSnapshot(pool, content),
      (error: Error) => !error.message.includes("segredo"),
    );
  const { rows } = await pool.query("SELECT 1 FROM pg_tables WHERE schemaname = current_schema()");
  assert.deepEqual(rows, []);
});

test("backup que não confere não fica na pasta com nome de backup bom", async (context) => {
  const pool = await testDatabase(context);
  const path = await folder(context);
  replaceFile(context, ".bkp", "cortado");
  await assert.rejects(saveBackup(pool, path, publicKey, new Date()), /não confere/);
  assert.deepEqual(await readdir(path), []);
});

test("mudança posterior que falha desfaz a restauração inteira", async (context) => {
  const pool = await testDatabase(context, true);
  const tables = {
    banks: '[{"bank":"x","state":"connected"}]',
    accounts: "[]",
    bills: "[]",
    transactions: "[]",
  };
  replaceFile(context, "003-proposito.sql", "SELECT 1/0");
  await assert.rejects(restoreSnapshot(pool, JSON.stringify({ migrations: ["001-bancos.sql"], tables })));
  const { rows } = await pool.query("SELECT 1 FROM pg_tables WHERE schemaname = current_schema()");
  assert.deepEqual(rows, []);
});
