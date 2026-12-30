import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { databaseCategories } from "../../src/adapters/database/categories.ts";
import { databaseReader } from "../../src/adapters/database/reader.ts";
import { databaseRecurringBills } from "../../src/adapters/database/recurring-bills.ts";
import { databaseTransactionChoices } from "../../src/adapters/database/transaction-choices.ts";
import { databaseWriter } from "../../src/adapters/database/writer.ts";
import type { Connection, Transaction } from "../../src/domain/bank.ts";
import type { NewTransaction, RecurringBill } from "../../src/domain/choices.ts";
import { testDatabase } from "../support/database.ts";

const NOW = new Date("2026-03-15T12:00:00Z");
const MONTH = "2026-03";
const connection: Connection = { bank: "banco-x", state: "connected", lastUpdatedAt: null };
const fromBank = (
  id: string,
  description: string,
  amountCents: number,
  fields: Partial<Transaction> = {},
) => ({
  id,
  accountId: "não é gravado",
  day: "2026-03-10",
  description,
  amountCents,
  currency: "BRL",
  direction: "out" as const,
  status: "posted" as const,
  purpose: "regular" as const,
  installment: null,
  billId: null,
  billMonth: null,
  ...fields,
});

/** Um banco com uma conta e um cartão. `read` faz a leitura diária da conta. */
async function setup(context: Parameters<typeof testDatabase>[0]) {
  const pool = await testDatabase(context);
  const writer = databaseWriter(pool);
  const reader = databaseReader(pool);
  const checking = { id: "c", kind: "checking" as const, name: "Conta", currency: "BRL", balanceCents: 0 };
  const card = { id: "k", kind: "credit_card" as const, name: "Cartão", currency: "BRL" };
  const read = (transactions: Transaction[]) =>
    writer.saveReading(connection, [
      { account: checking, transactions, bills: [] },
      { account: { ...card, limitCents: null, usedLimitCents: null }, transactions: [], bills: [] },
    ]);
  await read([]);
  const accounts = (await reader.banks())[0]?.accounts ?? [];
  const idOf = (kind: string) => accounts.find((account) => account.kind === kind)?.id ?? null;
  const all = async () =>
    (await reader.transactions({ from: "2025-01-01", to: "2027-12-31", accountId: null }, null, 500))
      .transactions;
  const bills = databaseRecurringBills(pool, () => NOW);
  const accountId = idOf("checking");
  const bill = (fields: Partial<RecurringBill> = {}): RecurringBill => ({
    id: randomUUID(),
    name: "Condomínio",
    amountCents: 42000,
    amountVaries: false,
    dayOfMonth: 10,
    categoryId: "rent",
    accountId,
    ...fields,
  });
  const entry = (fields: Partial<NewTransaction> = {}): NewTransaction => ({
    id: randomUUID(),
    description: "Feira",
    amountCents: 4500,
    direction: "out",
    categoryId: "groceries",
    accountId: null,
    day: "2026-03-14",
    repeatsMonthly: false,
    ...fields,
  });
  const paymentOf = async (id: string, month = MONTH) => {
    const payments = (await all()).filter(
      ({ recurringBillId, day }) => recurringBillId === id && day.startsWith(month),
    );
    assert.ok(payments.length <= 1, "Dois lançamentos pagaram a mesma conta");
    const shown = (await bills.ofMonth(month)).find((item) => item.id === id)?.payment;
    assert.equal(shown?.transactionId, payments[0]?.id);
    return payments[0] ?? null;
  };
  return {
    pool,
    reader,
    writer,
    read,
    all,
    bills,
    bill,
    entry,
    paymentOf,
    accountId,
    cardId: idOf("credit_card"),
    categories: databaseCategories(pool),
    transactions: databaseTransactionChoices(pool, () => NOW),
  };
}
const refused = (reason: string) => ({ name: "ChoiceError", reason });
const ten = <T>(work: () => Promise<T>) => Promise.all(Array.from({ length: 10 }, work));

// Categorias

test("as categorias nascem prontas, sem limite, e mudam sem trocar de identificador", async (context) => {
  const { categories } = await setup(context);
  const first = await categories.all();
  assert.equal(first.length, 15);
  assert.ok(first.every(({ monthlyLimitCents }) => monthlyLimitCents === null));

  await categories.update({ id: "rent", name: " Casa  própria ", symbol: "housing", monthlyLimitCents: 5 });
  const pets = { id: randomUUID(), name: "Bichos", symbol: "pets", monthlyLimitCents: null };
  await ten(() => categories.add(pets));
  const after = await categories.all();
  assert.equal(after.length, 16);
  assert.deepEqual(after.at(-1), { ...pets, transactionCount: 0 });
  assert.deepEqual(
    after.find(({ id }) => id === "rent"),
    { id: "rent", name: "Casa própria", symbol: "housing", monthlyLimitCents: 5, transactionCount: 0 },
  );
});

test("nome repetido, vazio ou de categoria que não existe é recusado", async (context) => {
  const { categories } = await setup(context);
  const category = { id: randomUUID(), name: "SAUDE", symbol: "pets", monthlyLimitCents: null };
  await assert.rejects(categories.add(category), refused("conflict"));
  await assert.rejects(categories.add({ ...category, name: " " }), refused("invalid"));
  await assert.rejects(categories.update({ ...category, name: "Outra" }), refused("not_found"));
  // O próprio nome, com acento, não é uma repetição.
  await categories.update({ id: "health", name: "Saude", symbol: "health", monthlyLimitCents: null });
});

test("apagar uma categoria leva tudo o que é dela para outra", async (context) => {
  const { categories, transactions, bills, bill, entry, all } = await setup(context);
  const gift = entry({ categoryId: "gifts" });
  await transactions.add(gift);
  await transactions.update(gift.id, { categoryId: "gifts", countsInTotals: true, placeRule: "set" });
  const party = bill({ categoryId: "gifts" });
  await bills.add(party);
  assert.equal((await categories.all()).find(({ id }) => id === "gifts")?.transactionCount, 1);

  await assert.rejects(categories.delete("other", "health"), refused("conflict"));
  await assert.rejects(categories.delete("gifts", "gifts"), refused("invalid"));
  await assert.rejects(categories.delete("gifts", "sumiu"), refused("not_found"));
  await categories.delete("gifts", "health");

  assert.equal((await all())[0]?.categoryId, "health");
  assert.deepEqual(await categories.placeRules(), [{ place: "feira", categoryId: "health" }]);
  assert.equal((await bills.ofMonth(MONTH))[0]?.categoryId, "health");
  assert.equal((await categories.all()).length, 14);
});

// Lançamentos

test("a escolha da pessoa sobrevive a outra leitura do banco", async (context) => {
  const { read, all, transactions } = await setup(context);
  await read([fromBank("1", "Loja X", 100)]);
  const [before] = await all();
  assert.ok(before);
  await transactions.update(before.id, { categoryId: "gifts", countsInTotals: false, placeRule: "keep" });
  await read([fromBank("1", "Loja X", 120)]);
  assert.deepEqual(await all(), [
    { ...before, amountCents: 120, categoryId: "gifts", countsInTotals: false },
  ]);
});

test("a escolha feita em uma parcela pendente continua depois que a fatura fecha", async (context) => {
  const { read, all, transactions } = await setup(context);
  const installment = { number: 2, total: 3 };
  const other = fromBank("z", "Mercado", 100);
  await read([other, fromBank("a", "Loja", 1000, { status: "pending", installment, day: "2026-02-10" })]);
  const chosen = (await all()).find(({ description }) => description === "Loja");
  assert.ok(chosen);
  await transactions.update(chosen.id, { categoryId: "gifts", countsInTotals: false, placeRule: "keep" });
  // Entre sair da fatura aberta e entrar na fechada, a parcela passa um tempo sem vir.
  await read([{ ...other, day: "2026-02-01" }]);
  assert.equal((await all()).length, 1);
  await read([other, fromBank("b", "Loja", 1000, { installment, day: "2026-03-14" })]);
  const after = (await all()).filter(({ description }) => description === "Loja");
  assert.deepEqual(
    after.map(({ id, day, status, categoryId, countsInTotals }) => [
      id,
      day,
      status,
      categoryId,
      countsInTotals,
    ]),
    [[chosen.id, "2026-03-14", "posted", "gifts", false]],
  );
});

test("escolher igual ao que a leitura concluiu continua acompanhando a conclusão", async (context) => {
  const { pool, read, all, transactions } = await setup(context);
  await read([fromBank("1", "Transferência", 100, { purpose: "own_transfer" })]);
  const [saved] = await all();
  assert.ok(saved && !saved.countsInTotals);
  const edit = { categoryId: "other", placeRule: "keep" as const };
  const choice = async () =>
    (await pool.query("SELECT counts_choice FROM transactions")).rows[0].counts_choice;
  await transactions.update(saved.id, { ...edit, countsInTotals: true });
  assert.equal(await choice(), true);
  await transactions.update(saved.id, { ...edit, countsInTotals: false });
  assert.equal(await choice(), null);
});

test("o lugar escolhido vale para o próximo lançamento, e não para os antigos", async (context) => {
  const { read, all, transactions, bills, bill } = await setup(context);
  await bills.add(bill({ name: "Padaria Aurora", categoryId: "utilities", amountCents: 1 }));
  await read([fromBank("1", "PADARIA  AURORA", 100)]);
  const [first] = await all();
  assert.ok(first);
  assert.equal(first.categoryId, "utilities", "Sem regra, vale a categoria da conta fixa");
  await transactions.update(first.id, { categoryId: "restaurants", countsInTotals: true, placeRule: "set" });
  assert.equal((await transactions.find(first.id))?.placeCategoryId, "restaurants");
  await read([
    fromBank("1", "PADARIA  AURORA", 100),
    fromBank("2", "Padaria Auróra", 200),
    fromBank("3", "Café", 1),
  ]);
  const categoryOf = async (cents: number) =>
    (await all()).find(({ amountCents }) => amountCents === cents)?.categoryId;
  assert.equal(await categoryOf(200), "restaurants");
  assert.equal(await categoryOf(1), "other");

  await transactions.update(first.id, { categoryId: "gifts", countsInTotals: true, placeRule: "remove" });
  assert.equal((await transactions.find(first.id))?.placeCategoryId, null);
});

test("lançar à mão grava uma vez, e a leitura do banco não mexe nele", async (context) => {
  const { read, all, transactions, entry, accountId } = await setup(context);
  const market = entry({ accountId, description: "  Feira   do bairro " });
  await ten(() => transactions.add(market));
  await transactions.add(
    entry({ description: "Venda", direction: "in", day: "2026-03-15", repeatsMonthly: true }),
  );
  const before = await all();
  assert.deepEqual(
    before.map(({ description, categoryId, accountId, isManual }) => [
      description,
      categoryId,
      accountId,
      isManual,
    ]),
    [
      ["Venda", "other", null, true],
      ["Feira do bairro", "groceries", accountId, true],
    ],
  );
  // Uma leitura que começa antes do dia dele e não o traz não prova que ele sumiu.
  const bank = fromBank("1", "Loja X", 100, { day: "2026-03-01" });
  await read([bank]);
  await read([bank]);
  assert.deepEqual((await all()).slice(0, 2), before);

  await transactions.delete(market.id);
  await assert.rejects(transactions.delete(market.id), refused("not_found"));
  const imported = (await all()).find(({ isManual }) => !isManual);
  await assert.rejects(transactions.delete(imported?.id ?? ""), refused("conflict"));
});

test("lançamento que não pode existir é recusado", async (context) => {
  const { transactions, entry, cardId, all } = await setup(context);
  await assert.rejects(transactions.add(entry({ day: "2026-03-16" })), refused("invalid"));
  await assert.rejects(transactions.add(entry({ description: " " })), refused("invalid"));
  await assert.rejects(transactions.add(entry({ categoryId: "sumiu" })), refused("not_found"));
  await assert.rejects(transactions.add(entry({ accountId: randomUUID() })), refused("not_found"));
  await assert.rejects(transactions.add(entry({ accountId: cardId, direction: "in" })), refused("invalid"));
  const edit = { categoryId: "gifts", countsInTotals: true, placeRule: "keep" as const };
  await assert.rejects(transactions.update(randomUUID(), edit), refused("not_found"));
  assert.deepEqual(await all(), []);
});

test("as somas separam o que a tela agrupa e deixam de fora o que não conta", async (context) => {
  const { read, reader, transactions, entry, accountId } = await setup(context);
  await read([
    fromBank("1", "Loja X", 100, { day: "2026-02-28" }),
    fromBank("2", "Loja X", 200, { day: "2026-03-01" }),
    fromBank("3", "Loja Y", 300, { day: "2026-03-31" }),
    fromBank("4", "Loja Z", 5, { currency: "USD" }),
    fromBank("5", "Fatura", 900, { purpose: "card_bill" }),
    fromBank("6", "Depois", 900, { day: "2026-04-01" }),
  ]);
  await transactions.add(entry());
  const row = { month: MONTH, direction: "out", currency: "BRL", categoryId: "other", accountId };
  assert.deepEqual(await reader.totals("2026-02", MONTH), [
    { ...row, month: "2026-02", amountCents: 100 },
    { ...row, categoryId: "groceries", accountId: null, amountCents: 4500 },
    { ...row, amountCents: 500 },
    { ...row, currency: "USD", amountCents: 5 },
  ]);
});

test("a busca ignora acento, maiúscula e espaço, e também acha pela categoria", async (context) => {
  const { reader, read, transactions, entry } = await setup(context);
  assert.deepEqual(await reader.months(), []);
  await read([
    fromBank("1", "PADARIA  SÃO JOÃO", 100, { day: "2024-02-29" }),
    fromBank("2", "100% Suco", 100),
    fromBank("3", "Fatura", 100, { purpose: "card_bill" }),
  ]);
  await transactions.add(entry({ description: "Feira" }));
  await transactions.add(entry({ description: "Salário", direction: "in" }));
  const search = async (text: string) => {
    const filter = { from: "0001-01-01", to: "9999-12-31", accountId: null, text };
    return (await reader.transactions(filter, null, 10)).transactions.map(({ description }) => description);
  };
  assert.deepEqual(await search(" padaria sao "), ["PADARIA  SÃO JOÃO"]);
  assert.deepEqual(await search("0%"), ["100% Suco"]);
  assert.deepEqual(await search("_"), []);
  assert.deepEqual(await search("MERCADO"), ["Feira"]);
  // Fatura paga e entrada não têm categoria na tela.
  assert.deepEqual((await search("eventuais")).sort(), ["100% Suco", "PADARIA  SÃO JOÃO"]);
  assert.deepEqual(await reader.months(), ["2026-03", "2024-02"]);
});

test("repetir com outros dados avisa, em vez de dizer que salvou", async (context) => {
  const { categories, transactions, bills, bill, entry, all, read } = await setup(context);
  const pets = { id: randomUUID(), name: "Bichos", symbol: "pets", monthlyLimitCents: null };
  const market = entry();
  const rent = bill();
  await categories.add(pets);
  await transactions.add(market);
  await bills.add(rent);
  await assert.rejects(categories.add({ ...pets, monthlyLimitCents: 5 }), refused("conflict"));
  await assert.rejects(bills.add({ ...rent, amountCents: 1 }), refused("conflict"));
  for (const fields of [{ amountCents: 5400 }, { day: "2026-03-13" }, { categoryId: "gifts" }]) {
    await assert.rejects(transactions.add({ ...market, ...fields }), refused("conflict"));
  }
  assert.deepEqual(
    (await all()).map(({ amountCents }) => amountCents),
    [4500],
  );

  // O mesmo pedido continua dando certo, mesmo quando o pagamento já mudou o valor de uma conta que varia.
  await read([fromBank("1", "Luz", 18700)]);
  const power = bill({ name: "Luz", amountCents: 15000, amountVaries: true });
  await bills.add(power);
  assert.equal((await bills.ofMonth(MONTH)).find(({ id }) => id === power.id)?.amountCents, 18700);
  await bills.add(power);
});

// Contas fixas

test("marcar como paga lança o gasto uma vez, e desmarcar o apaga", async (context) => {
  const { bills, bill, paymentOf, all, accountId } = await setup(context);
  const rent = bill();
  await ten(() => bills.add(rent));
  assert.equal(await paymentOf(rent.id), null);
  await ten(() => bills.setPaid(rent.id, true));
  const payment = await paymentOf(rent.id);
  assert.deepEqual(
    [payment?.description, payment?.amountCents, payment?.categoryId, payment?.accountId, payment?.day],
    ["Condomínio", 42000, "rent", accountId, "2026-03-15"],
  );
  assert.ok(payment?.isManual && payment.countsInTotals);
  await ten(() => bills.setPaid(rent.id, false));
  assert.deepEqual(await all(), []);
});

test("marcar usa o gasto que já está lá, e nunca o que não conta como gasto", async (context) => {
  const { bills, bill, paymentOf, read, all, transactions } = await setup(context);
  const rent = bill();
  await bills.add(rent);
  const transfer = fromBank("1", "Transferência", 42000, { purpose: "own_transfer" });
  const installment = fromBank("2", "Sofá", 42000, { installment: { number: 1, total: 3 } });
  const gift = fromBank("3", "Presente", 42000);
  await read([transfer, installment, gift]);
  const giftId = (await all()).find(({ description }) => description === "Presente")?.id ?? "";
  await transactions.update(giftId, { categoryId: "gifts", countsInTotals: false, placeRule: "keep" });
  await bills.setPaid(rent.id, true);
  assert.equal((await paymentOf(rent.id))?.isManual, true);

  // O banco escreve de outro jeito: o que o app lançou dá lugar ao de verdade.
  await read([transfer, installment, gift, fromBank("4", "DEB AUT 0231", 42000)]);
  assert.equal((await paymentOf(rent.id))?.description, "DEB AUT 0231");
  assert.ok((await all()).every(({ isManual }) => !isManual));

  await bills.setPaid(rent.id, false);
  assert.equal(await paymentOf(rent.id), null);
  assert.equal((await all()).length, 4, "O que veio do banco continua no Extrato");
  await bills.setPaid(rent.id, true);
  assert.equal((await paymentOf(rent.id))?.description, "DEB AUT 0231");
});

test("o nome igual paga sozinho, um por mês, e não dá para desmarcar", async (context) => {
  const { bills, bill, paymentOf, read } = await setup(context);
  const rent = bill();
  await bills.add(rent);
  await bills.setPaid(rent.id, true);
  const readings = [
    fromBank("1", "CONDOMINIO", 43100),
    fromBank("2", "Condomínio", 5000, { day: "2026-03-11" }),
  ];
  for (let time = 0; time < 2; time++) await read(readings);
  const payment = await paymentOf(rent.id);
  assert.equal(payment?.amountCents, 43100);
  assert.equal(payment?.categoryId, "rent", "Entra na categoria da conta fixa");
  await assert.rejects(bills.setPaid(rent.id, false), refused("conflict"));
  assert.ok(await paymentOf(rent.id));
});

test("a leitura liga também os meses que já passaram", async (context) => {
  const { bills, bill, paymentOf, read } = await setup(context);
  const rent = bill();
  await bills.add(rent);
  await read([
    fromBank("1", "Condomínio", 42000, { day: "2026-01-10" }),
    fromBank("2", "Condomínio", 42000, { day: "2026-02-10" }),
  ]);
  assert.ok(await paymentOf(rent.id, "2026-01"));
  assert.ok(await paymentOf(rent.id, "2026-02"));
  assert.equal(await paymentOf(rent.id), null);
});

test("a conta que varia espera o valor do último pagamento", async (context) => {
  const { bills, bill, read } = await setup(context);
  const water = bill({ name: "Água", amountCents: 8000, amountVaries: true });
  const fixed = bill();
  for (const item of [water, fixed]) await bills.add(item);
  const march = [fromBank("1", "Água", 9500), fromBank("2", "Condomínio", 50000)];
  await read(march);
  // Um mês mais antigo que chega depois não muda a previsão.
  await read([...march, fromBank("3", "Água", 6000, { day: "2026-02-10" })]);
  const amounts = new Map((await bills.ofMonth(MONTH)).map(({ id, amountCents }) => [id, amountCents]));
  assert.equal(amounts.get(water.id), 9500);
  assert.equal(amounts.get(fixed.id), 42000);
});

test("mudar a conta muda o que o app lançou, e apagar a conta deixa o gasto", async (context) => {
  const { bills, bill, paymentOf, transactions, all } = await setup(context);
  const rent = bill();
  await bills.add(rent);
  await bills.setPaid(rent.id, true);
  await bills.update({
    ...rent,
    name: " Aluguel  novo",
    amountCents: 45500,
    categoryId: "utilities",
    accountId: null,
  });
  const payment = await paymentOf(rent.id);
  assert.ok(payment);
  assert.deepEqual(
    [payment.description, payment.amountCents, payment.categoryId, payment.accountId],
    ["Aluguel novo", 45500, "utilities", null],
  );
  await bills.delete(rent.id);
  assert.deepEqual(await all(), [{ ...payment, recurringBillId: null }]);
  await assert.rejects(bills.setPaid(rent.id, true), refused("not_found"));
  await assert.rejects(bills.update(rent), refused("not_found"));
  await transactions.delete(payment.id);
});

test("não lança em uma conta que saiu do banco", async (context) => {
  const { writer, bills, bill, all } = await setup(context);
  const rent = bill();
  await bills.add(rent);
  const renamed = { id: "n", kind: "checking" as const, name: "Outra", currency: "BRL", balanceCents: 0 };
  await writer.saveReading(connection, [{ account: renamed, transactions: [], bills: [] }]);
  await assert.rejects(bills.setPaid(rent.id, true), refused("conflict"));
  assert.deepEqual(await all(), []);
  await bills.update({ ...rent, accountId: null });
  await bills.setPaid(rent.id, true);
  assert.equal((await all()).length, 1);
});

test("apagar o lançamento reabre a conta", async (context) => {
  const { bills, bill, paymentOf, transactions } = await setup(context);
  const rent = bill();
  await bills.add(rent);
  await bills.setPaid(rent.id, true);
  await transactions.delete((await paymentOf(rent.id))?.id ?? "");
  assert.equal(await paymentOf(rent.id), null);
});

test("conta fixa que não pode existir é recusada", async (context) => {
  const { bills, bill } = await setup(context);
  const rent = bill();
  await bills.add(rent);
  for (const [fields, reason] of [
    [{ name: " " }, "invalid"],
    [{ name: "CONDOMINIO" }, "conflict"],
    [{ name: "Outra", categoryId: "sumiu" }, "not_found"],
    [{ name: "Outra", accountId: randomUUID() }, "not_found"],
  ] as const) {
    await assert.rejects(bills.add(bill(fields)), refused(reason));
  }
  // O próprio nome não é uma repetição.
  await bills.update(rent);
  assert.equal((await bills.ofMonth(MONTH)).length, 1);
});

test("o que repete todo mês cria a conta já paga, uma vez só", async (context) => {
  const { bills, transactions, entry, paymentOf } = await setup(context);
  for (const day of ["2026-03-14", "2026-03-15"])
    await transactions.add(entry({ day, repeatsMonthly: true }));
  const [created, second] = await bills.ofMonth(MONTH);
  assert.ok(created && !second);
  assert.deepEqual(
    [created.name, created.amountCents, created.dayOfMonth, created.categoryId, created.accountId],
    ["Feira", 4500, 14, "groceries", null],
  );
  assert.equal((await paymentOf(created.id))?.day, "2026-03-14");
});

test("a sugestão some quando é aceita, recusada ou apagada", async (context) => {
  const { bills, bill, read, accountId } = await setup(context);
  const days = ["2025-12-23", "2026-01-23", "2026-02-23"];
  await read(days.map((day, index) => fromBank(String(index), "Nuvem", 990, { day })));
  const suggestion = await bills.suggestion();
  assert.deepEqual(suggestion, {
    monthCount: 3,
    name: "Nuvem",
    amountCents: 990,
    amountVaries: false,
    dayOfMonth: 23,
    categoryId: "other",
    accountId,
    currency: "BRL",
  });
  const cloud = bill({ name: "Nuvem", amountCents: 990 });
  await bills.add(cloud);
  assert.equal(await bills.suggestion(), null);
  await bills.delete(cloud.id);
  assert.equal(await bills.suggestion(), null, "Quem apagou já respondeu");
  await bills.dismissSuggestion("NUVEM");
  assert.equal(await bills.suggestion(), null);
});

test("gravar durante a leitura dos bancos não duplica nem perde nada", async (context) => {
  const { bills, bill, read, all, paymentOf, transactions, entry } = await setup(context);
  const rent = bill();
  await bills.add(rent);
  const bank = [fromBank("1", "Condomínio", 42000), fromBank("2", "Loja X", 100)];
  await Promise.all([
    read(bank),
    bills.setPaid(rent.id, true),
    read(bank),
    transactions.add(entry()),
    bills.setPaid(rent.id, true),
  ]);
  assert.equal((await paymentOf(rent.id))?.isManual, false);
  assert.equal((await all()).length, 3);
});
