import assert from "node:assert/strict";
import { test } from "node:test";
import type { Transaction } from "../../src/domain/bank.ts";
import { match, matchTransactions, transactionLook, vanished } from "../../src/domain/match.ts";

const item = (id: string, fields: Partial<Transaction> = {}): Transaction => ({
  id,
  accountId: "a",
  day: "2026-01-10",
  description: "Loja X",
  amountCents: 1000,
  currency: "BRL",
  direction: "out",
  status: "posted",
  purpose: "regular",
  installment: null,
  billId: null,
  billMonth: null,
  ...fields,
});
const stored = (id: string, sourceId: string, fields: Partial<Transaction> = {}) => ({
  ...item(id, fields),
  sourceId,
});
const ids = (result: ReturnType<typeof match<Transaction>>) => result.items.map(({ storedId }) => storedId);

test("o identificador do fornecedor vale mais que a aparência", () => {
  const result = match(
    [stored("1", "x")],
    [item("x", { description: "Outro nome", day: "2026-01-12" })],
    transactionLook,
  );
  assert.deepEqual(ids(result), ["1"]);
  assert.deepEqual(result.missing, []);
});

test("com identificadores novos, compras iguais continuam sendo duas", () => {
  const result = match(
    [stored("1", "x"), stored("2", "y")],
    [item("n1"), item("n2"), item("n3")],
    transactionLook,
  );
  assert.deepEqual(ids(result), ["1", "2", null]);
});

test("compra nova igual não toma o lugar da que manteve o identificador", () => {
  const result = match([stored("1", "x")], [item("novo"), item("x")], transactionLook);
  assert.deepEqual(ids(result), [null, "1"]);
});

test("parcelas da mesma compra não se confundem", () => {
  const second = { installment: { number: 2, total: 3 } };
  const result = match(
    [stored("1", "x", second)],
    [item("n", { installment: { number: 3, total: 3 } })],
    transactionLook,
  );
  assert.deepEqual(ids(result), [null]);
  assert.equal(result.missing.length, 1);
});

test("só some o que está dentro do período lido", () => {
  const missing = [item("antigo", { day: "2025-01-01" }), item("sumiu", { day: "2026-01-11" })];
  assert.deepEqual(
    vanished(missing, [item("x")]).map(({ id }) => id),
    ["sumiu"],
  );
  assert.deepEqual(vanished(missing, []), []);
});

const second = { installment: { number: 2, total: 3 } };
const pending = { status: "pending" as const };

test("parcela lançada com outro identificador e a data da cobrança é a mesma que estava pendente", () => {
  const result = matchTransactions(
    [
      stored("1", "x", { ...pending, ...second }),
      stored("2", "y", { ...pending, installment: { number: 3, total: 3 } }),
    ],
    [item("n", { ...second, day: "2026-02-27", description: "LOJA  X" })],
  );
  assert.deepEqual(ids(result), ["1"]);
  assert.deepEqual(
    result.missing.map(({ id }) => id),
    ["2"],
  );
});

test("compra à vista só é a mesma se for lançada poucos dias depois", () => {
  const before = () => [stored("1", "x", pending)];
  assert.deepEqual(ids(matchTransactions(before(), [item("n", { day: "2026-01-13" })])), ["1"]);
  assert.deepEqual(ids(matchTransactions(before(), [item("n", { day: "2026-01-14" })])), [null]);
});

test("na dúvida, a compra lançada entra como nova", () => {
  const others: Partial<Transaction>[] = [
    { amountCents: 1001 },
    { description: "Loja Y" },
    { currency: "USD" },
    { direction: "in" },
    { installment: { number: 2, total: 4 } },
    { installment: null },
    { status: "pending" },
  ];
  for (const other of others) {
    const incoming = item("n", { ...second, day: "2026-01-11", ...other });
    const result = matchTransactions([stored("1", "x", { ...pending, ...second })], [incoming]);
    assert.deepEqual(ids(result), [null], JSON.stringify(other));
  }
  const alreadyPosted = matchTransactions(
    [stored("1", "x", second)],
    [item("n", { ...second, day: "2026-01-11" })],
  );
  assert.deepEqual(ids(alreadyPosted), [null]);
});

test("cada pendente vira um lançamento só, o de data mais próxima", () => {
  const result = matchTransactions(
    [
      stored("1", "x", { ...pending, day: "2026-01-10" }),
      stored("2", "y", { ...pending, day: "2026-01-12" }),
    ],
    [item("a", { day: "2026-01-13" }), item("b", { day: "2026-01-11" }), item("c", { day: "2026-01-13" })],
  );
  assert.deepEqual(ids(result), ["2", "1", null]);
});
