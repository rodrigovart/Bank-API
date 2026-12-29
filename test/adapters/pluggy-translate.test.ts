import assert from "node:assert/strict";
import { test } from "node:test";
import { JsonObject, toCents } from "../../src/adapters/pluggy/json.ts";
import { toAccount, toBill, toConnection, toTransaction } from "../../src/adapters/pluggy/translate.ts";
import { type Account, BankSourceError } from "../../src/domain/bank.ts";

const NOW = new Date("2026-01-15T12:00:00Z");
const conta: Account = { id: "a1", kind: "checking", name: "Conta", currency: "BRL", balanceCents: 0 };

const connection = (fields: object) =>
  toConnection(new JsonObject({ status: "UPDATED", executionStatus: "SUCCESS", ...fields }), "banco-x", NOW);
const transaction = (fields: object) =>
  toTransaction(
    new JsonObject({
      id: "t1",
      description: "Loja X",
      currencyCode: "BRL",
      amount: 10,
      date: "2026-01-10T15:00:00.000Z",
      type: "DEBIT",
      status: "POSTED",
      ...fields,
    }),
    conta,
  );
const card = (creditData: object | null) =>
  toAccount(
    new JsonObject({
      id: "k1",
      subtype: "CREDIT_CARD",
      name: "CARTAO X      ",
      balance: 0,
      currencyCode: "BRL",
      creditData,
    }),
  );

for (const [fields, state] of [
  [{}, "connected"],
  [{ executionStatus: "PARTIAL_SUCCESS" }, "outdated"],
  [{ status: "OUTDATED", executionStatus: "ERROR" }, "outdated"],
  [{ status: "UPDATING", executionStatus: "ACCOUNTS_IN_PROGRESS" }, "updating"],
  [{ status: "LOGIN_ERROR", executionStatus: "USER_AUTHORIZATION_EXPIRED" }, "needs_reconnection"],
  [{ status: "WAITING_USER_INPUT" }, "needs_reconnection"],
  [{ consentExpiresAt: "2026-01-15T11:59:59Z" }, "needs_reconnection"],
  [{ consentExpiresAt: "9999-12-31T00:00:00Z" }, "connected"],
] as const) {
  test(`conexão ${JSON.stringify(fields)} fica ${state}`, () => {
    assert.equal(connection(fields).state, state);
  });
}

test("situação desconhecida é erro, e não banco conectado", () => {
  for (const status of ["NOVA", "constructor"]) {
    assert.throws(() => connection({ status }), BankSourceError);
  }
});

test("dinheiro vira centavos exatos", () => {
  for (const [value, cents] of [
    [0.1 + 0.2, 30],
    [1.15, 115],
    [4.35, 435],
    [-57.89, -5789],
    [1234567.89, 123456789],
    [-0.001, 0],
  ] as const) {
    assert.equal(toCents(value, "amount"), cents);
  }
});

test("conta não leva dono, CPF nem número", () => {
  const account = toAccount(
    new JsonObject({
      id: "a1",
      subtype: "CHECKING_ACCOUNT",
      name: "Conta",
      number: "0001/12345-0",
      owner: "Fulano de Tal",
      taxNumber: "111.111.111-11",
      balance: 12.34,
      currencyCode: "BRL",
    }),
  );
  assert.deepEqual(account, {
    id: "a1",
    kind: "checking",
    name: "Conta",
    currency: "BRL",
    balanceCents: 1234,
  });
});

test("limite usado é o total menos o disponível, mesmo com outro balance", () => {
  assert.deepEqual(card({ creditLimit: 1000, availableCreditLimit: 899.5 }), {
    id: "k1",
    kind: "credit_card",
    name: "CARTAO X",
    currency: "BRL",
    limitCents: 100000,
    usedLimitCents: 10050,
  });
});

test("limite que o banco não informou fica vazio, e não zero", () => {
  for (const creditData of [null, { creditLimit: null }]) {
    const account = card(creditData);
    assert.equal(account.kind === "credit_card" && account.usedLimitCents, null);
  }
});

test("o dia do lançamento é o de Brasília", () => {
  assert.equal(transaction({ date: "2026-02-01T02:59:59.000Z" }).day, "2026-01-31");
  assert.equal(transaction({ date: "2026-02-01T03:00:00.000Z" }).day, "2026-02-01");
});

test("o sentido vem do type, com qualquer sinal", () => {
  for (const amount of [-20.5, 20.5]) {
    const { amountCents, direction } = transaction({ amount, type: "DEBIT" });
    assert.deepEqual([amountCents, direction], [2050, "out"]);
  }
  assert.equal(transaction({ amount: -20, type: "CREDIT" }).direction, "in");
});

test("compra no exterior usa o valor convertido", () => {
  const foreign = { currencyCode: "USD", amount: 10 };
  const converted = transaction({ ...foreign, amountInAccountCurrency: 55.5 });
  assert.deepEqual([converted.amountCents, converted.currency], [5550, "BRL"]);
  const original = transaction(foreign);
  assert.deepEqual([original.amountCents, original.currency], [1000, "USD"]);
});

test("parcela futura traz número, total e mês da fatura", () => {
  const { installment, billMonth, billId, status } = transaction({
    status: "PENDING",
    creditCardMetadata: { installmentNumber: 2, totalInstallments: 6, billForecastDate: "2026-02" },
  });
  assert.deepEqual(
    [installment, billMonth, billId, status],
    [{ number: 2, total: 6 }, "2026-02", null, "pending"],
  );
});

test("mês de fatura fora do formato não derruba o lançamento", () => {
  assert.equal(transaction({ creditCardMetadata: { billForecastDate: "2026-13" } }).billMonth, null);
});

test("CPF na descrição é escondido", () => {
  for (const cpf of ["111.111.111-11", "11111111111"]) {
    assert.equal(transaction({ description: `PIX ${cpf} Fulano` }).description, "PIX ***.***.***-** Fulano");
  }
  assert.equal(transaction({ description: "PEDIDO 1111111111112" }).description, "PEDIDO 1111111111112");
});

test("vencimento e fechamento não mudam de dia", () => {
  const fields = {
    id: "b1",
    dueDate: "2026-02-05T00:00:00.000Z",
    totalAmount: 300.75,
    totalAmountCurrencyCode: "BRL",
  };
  const bill = toBill(new JsonObject({ ...fields, billClosingDate: "2026-01-29T00:00:00.000Z" }));
  assert.deepEqual([bill.dueDay, bill.closingDay, bill.totalCents], ["2026-02-05", "2026-01-29", 30075]);
  assert.equal(toBill(new JsonObject(fields)).closingDay, null);
});

test("dia que não existe é resposta inválida, e não erro ao gravar", () => {
  for (const day of ["2026-02-31", "0000-01-01", "2026-13-01"]) {
    const fields = { id: "b1", dueDate: day, totalAmount: 1, totalAmountCurrencyCode: "BRL" };
    assert.throws(() => toBill(new JsonObject(fields)), BankSourceError, day);
  }
});

test("campo fora do formato é erro que cita o nome, e não o valor", () => {
  assert.throws(
    () => transaction({ amount: "valor-secreto" }),
    (error: unknown) =>
      error instanceof BankSourceError && /amount/.test(error.message) && !/secreto/.test(error.message),
  );
});

for (const [categoryId, purpose] of [
  ["04000000", "own_transfer"],
  ["04020000", "own_transfer"],
  ["05100000", "card_bill"],
  ["05070000", "regular"],
  ["05090004", "regular"],
  [null, "regular"],
]) {
  test(`categoria ${categoryId} é ${purpose}`, () => {
    assert.equal(transaction({ categoryId }).purpose, purpose);
  });
}
