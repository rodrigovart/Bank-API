import assert from "node:assert/strict";
import { test } from "node:test";
import { migrate } from "../../src/adapters/database/database.ts";
import { databaseReader } from "../../src/adapters/database/reader.ts";
import { databaseWriter } from "../../src/adapters/database/writer.ts";
import type { Bill, Connection, CreditCard, Transaction } from "../../src/domain/bank.ts";
import type { StoredTransaction } from "../../src/domain/choices.ts";
import type { AccountReading } from "../../src/domain/read-bank.ts";
import { testDatabase } from "../support/database.ts";

const connection: Connection = {
  bank: "banco-x",
  state: "connected",
  lastUpdatedAt: "2026-01-10T03:00:00.000Z",
};
const card = (id: string): CreditCard => ({
  id,
  kind: "credit_card",
  name: "Cartão X",
  currency: "BRL",
  limitCents: 500000,
  usedLimitCents: 1000,
});
const bill = (id: string): Bill => ({
  id,
  dueDay: "2026-02-05",
  closingDay: "2026-01-29",
  totalCents: 1000,
  minimumPaymentCents: null,
  currency: "BRL",
});
const purchase = (id: string, fields: Partial<Transaction> = {}): Transaction => ({
  id,
  accountId: "não é gravado",
  day: "2026-01-10",
  description: "Loja X",
  amountCents: 1000,
  currency: "BRL",
  direction: "out",
  status: "posted",
  purpose: "regular",
  installment: { number: 1, total: 2 },
  billId: null,
  billMonth: "2026-02",
  ...fields,
});
const reading = (cardId: string, transactions: Transaction[], bills: Bill[] = []): AccountReading[] => [
  { account: card(cardId), transactions, bills },
];
const YEAR = { from: "2025-01-01", to: "2026-12-31", accountId: null };

async function setup(context: Parameters<typeof testDatabase>[0]) {
  const pool = await testDatabase(context);
  const reader = databaseReader(pool);
  const all = async () => (await reader.transactions(YEAR, null, 100)).transactions;
  return { pool, reader, writer: databaseWriter(pool), all };
}

test("devolve o que foi gravado, com os nossos identificadores", async (context) => {
  const { reader, writer, all } = await setup(context);
  await writer.saveReading(connection, reading("k", [purchase("t", { billId: "f" })], [bill("f")]));

  const [bank] = await reader.banks();
  const [account] = bank?.accounts ?? [];
  assert.ok(account && bank?.syncedAt);
  assert.deepEqual(bank, {
    ...connection,
    syncedAt: bank.syncedAt,
    accounts: [{ ...card("k"), id: account.id, removedAt: null }],
  });
  const [savedBill] = (await reader.bills(account.id)) ?? [];
  assert.deepEqual(savedBill, { ...bill("f"), id: savedBill?.id });
  const [saved] = await all();
  assert.ok(saved && savedBill);
  assert.deepEqual(saved, {
    ...purchase("t", { id: saved.id, accountId: account.id, billId: savedBill.id }),
    categoryId: "other",
    countsInTotals: true,
    recurringBillId: null,
    isManual: false,
  });
  assert.doesNotMatch(JSON.stringify([bank, savedBill, saved]), /"(k|t|f)"/);
});

test("gravar de novo não duplica, e pendente que é lançado continua o mesmo", async (context) => {
  const { writer, all } = await setup(context);
  await writer.saveReading(connection, reading("k", [purchase("t", { status: "pending" })]));
  const [before] = await all();
  await writer.saveReading(connection, reading("k", [purchase("t")]));
  assert.deepEqual(await all(), [{ ...before, status: "posted" }]);
});

test("reconectar troca todos os identificadores do fornecedor e nenhum dos nossos", async (context) => {
  const { reader, writer, all } = await setup(context);
  const old = purchase("antigo", { day: "2025-02-01", billId: "f1", description: "Loja Y" });
  await writer.saveReading(connection, reading("k1", [purchase("a"), purchase("b"), old], [bill("f1")]));
  const before = { banks: (await reader.banks())[0]?.accounts, transactions: await all() };
  assert.equal(before.transactions.length, 3);

  // O antigo já saiu da janela de meses que a Pluggy devolve, e o vínculo com a fatura precisa ficar.
  await writer.saveReading(connection, reading("k2", [purchase("c"), purchase("d")], [bill("f2")]));
  assert.deepEqual({ banks: (await reader.banks())[0]?.accounts, transactions: await all() }, before);
});

test("lançamento que some deixa de aparecer e volta o mesmo", async (context) => {
  const { writer, all } = await setup(context);
  const other = purchase("x", { day: "2026-01-01", description: "Outra" });
  await writer.saveReading(connection, reading("k", [purchase("t"), other]));
  const before = await all();
  await writer.saveReading(connection, reading("k", [other]));
  assert.equal((await all()).length, 1);
  await writer.saveReading(connection, reading("k", [purchase("voltou"), other]));
  assert.deepEqual(await all(), before);
});

test("banco que precisa reconectar mantém contas, lançamentos e a data da leitura", async (context) => {
  const { reader, writer, all } = await setup(context);
  await writer.saveReading(connection, reading("k", [purchase("t")]));
  const [before] = await reader.banks();
  await writer.saveConnection({ ...connection, state: "needs_reconnection" });
  assert.deepEqual(await reader.banks(), [{ ...before, state: "needs_reconnection" }]);
  assert.equal((await all()).length, 1);
});

test("falha no meio não grava metade", async (context) => {
  const { reader, writer } = await setup(context);
  await assert.rejects(writer.saveReading(connection, reading("k", [purchase("t", { amountCents: -1 })])));
  assert.deepEqual(await reader.banks(), []);
});

test("as páginas trazem tudo uma vez, do mais novo ao mais antigo", async (context) => {
  const { reader, writer } = await setup(context);
  const days = ["2026-01-03", "2026-01-02", "2026-01-02", "2026-01-02", "2026-01-01", "2025-12-31"];
  const transactions = days.map((day, index) => purchase(`t${index}`, { day }));
  await writer.saveReading(connection, reading("k", transactions));
  const filter = { from: "2026-01-01", to: "2026-01-31", accountId: null };
  const seen: StoredTransaction[] = [];
  let page = await reader.transactions(filter, null, 2);
  seen.push(...page.transactions);
  while (page.next) {
    page = await reader.transactions(filter, page.next, 2);
    seen.push(...page.transactions);
  }
  assert.deepEqual(
    seen.map(({ day }) => day),
    days.slice(0, 5),
  );
  assert.equal(new Set(seen.map(({ id }) => id)).size, 5);
});

test("faturas de cartão que não existe", async (context) => {
  const { reader } = await setup(context);
  assert.equal(await reader.bills("11111111-2222-4333-8444-555555555555"), null);
});

test("duas sincronizações ao mesmo tempo: só uma roda, e a trava é solta mesmo com erro", async (context) => {
  const { writer } = await setup(context);
  const { promise: hold, resolve: finish } = Promise.withResolvers<void>();
  const { promise: started, resolve: start } = Promise.withResolvers<void>();
  const first = writer.exclusively(() => {
    start();
    return hold;
  });
  await started;
  assert.equal(await writer.exclusively(async () => assert.fail("não podia rodar")), false);
  finish();
  assert.equal(await first, true);
  await assert.rejects(
    writer.exclusively(async () => Promise.reject(new Error("falhou"))),
    /falhou/,
  );
  assert.equal(await writer.exclusively(async () => {}), true);
});

test("migrar ao mesmo tempo, ou de novo, não repete arquivo", async (context) => {
  const { pool } = await setup(context);
  await pool.query(
    "DROP TABLE place_rules, dismissed_places, transactions, recurring_bills, categories, bills, accounts, banks, migrations",
  );
  await Promise.all([migrate(pool), migrate(pool)]);
  await migrate(pool);
  const { rows } = await pool.query<{ file: string }>("SELECT file FROM migrations ORDER BY file");
  assert.deepEqual(rows[0]?.file, "001-bancos.sql");
  assert.equal(new Set(rows.map(({ file }) => file)).size, rows.length);
});

test("conta que deixa de vir fica marcada, mantém o histórico e volta a valer se reaparecer", async (context) => {
  const { reader, writer, all } = await setup(context);
  const accounts = async () => (await reader.banks())[0]?.accounts ?? [];
  await writer.saveReading(connection, reading("k", [purchase("t")]));

  await writer.saveReading(connection, []);
  assert.equal((await accounts())[0]?.removedAt, null);

  const renamed = [{ account: { ...card("k2"), name: "Outro nome" }, transactions: [], bills: [] }];
  await writer.saveReading(connection, renamed);
  const removed = (await accounts()).filter(({ removedAt }) => removedAt !== null);
  assert.deepEqual(
    removed.map(({ name }) => name),
    ["Cartão X"],
  );
  assert.equal((await all()).length, 1);

  await writer.saveReading(connection, [...renamed, ...reading("k", [purchase("t")])]);
  assert.ok((await accounts()).every(({ removedAt }) => removedAt === null));
});

test("a fatura paga por outro banco é reconhecida, e desfeita se o recebimento sumir", async (context) => {
  const { writer, all } = await setup(context);
  const checking = { id: "c", kind: "checking" as const, name: "Conta", currency: "BRL", balanceCents: 0 };
  const boleto = purchase("boleto", { description: "Boleto 0231", installment: null, billMonth: null });
  const other = { ...connection, bank: "banco-y" };
  await writer.saveReading(other, [{ account: checking, transactions: [boleto], bills: [] }]);
  const purposeOfBoleto = async () =>
    (await all()).find(({ description }) => description === "Boleto 0231")?.purpose;
  assert.equal(await purposeOfBoleto(), "regular");

  const kept = purchase("x", { day: "2026-01-01" });
  const received = purchase("r", {
    direction: "in",
    purpose: "card_bill",
    day: "2026-01-12",
    description: "Recebido",
  });
  await writer.saveReading(connection, reading("k", [kept, received]));
  assert.equal(await purposeOfBoleto(), "card_bill");
  await writer.saveReading(connection, reading("k", [kept]));
  assert.equal(await purposeOfBoleto(), "regular");
});
