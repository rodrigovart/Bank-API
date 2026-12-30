import assert from "node:assert/strict";
import { test } from "node:test";
import { fakeReader, SERVICE_KEY, testApp } from "./support/app.ts";

test("GET /health responde que está de pé", async () => {
  const response = await testApp().inject("/health");
  assert.equal(response.statusCode, 200);
  assert.deepEqual(response.json(), { status: "ok" });
});

test("erro interno não revela o detalhe", async () => {
  const app = testApp();
  app.get("/falha", async () => {
    throw new Error("senha do banco: 1234");
  });

  const response = await app.inject("/falha");
  assert.equal(response.statusCode, 500);
  assert.deepEqual(response.json(), { error: "Erro interno." });
});

test("erro de quem chamou mantém o status", async () => {
  const app = testApp();
  app.post("/eco", async (request) => request.body);

  const response = await app.inject({
    method: "POST",
    url: "/eco",
    headers: { "content-type": "application/json" },
    payload: "{",
  });
  assert.equal(response.statusCode, 400);
});

const authorization = `Bearer ${SERVICE_KEY}`;
const ID = "11111111-2222-4333-8444-555555555555";
const DATA_ROUTES = ["/v1/banks", "/v1/transactions?from=2026-01-01&to=2026-01-31", `/v1/cards/${ID}/bills`];
const OTHER_READS = [
  "/v1/totals?from=2026-01&to=2026-12",
  "/v1/months",
  "/v1/categories",
  "/v1/place-rules",
  "/v1/recurring-bills?month=2026-01",
  "/v1/recurring-bills/suggestion",
];

for (const url of [...DATA_ROUTES, ...OTHER_READS]) {
  test(`${url} exige a chave do serviço`, async () => {
    for (const header of [undefined, "", SERVICE_KEY, "Bearer errada", `${authorization}x`]) {
      const headers = header === undefined ? {} : { authorization: header };
      const response = await testApp().inject({ url, headers });
      assert.equal(response.statusCode, 401);
      assert.deepEqual(response.json(), { error: "Acesso não autorizado." });
    }
    assert.equal((await testApp().inject({ url, headers: { authorization } })).statusCode, 200);
  });
}

test("a próxima página volta como cursor", async () => {
  const cursors: unknown[] = [];
  const app = testApp({
    ...fakeReader,
    transactions: async (_filter, after) => {
      cursors.push(after);
      return { transactions: [], next: { day: "2026-01-10", id: ID } };
    },
  });
  const url = "/v1/transactions?from=2026-01-01&to=2026-01-31";
  const { next } = (await app.inject({ url, headers: { authorization } })).json();
  await app.inject({ url: `${url}&after=${next}`, headers: { authorization } });
  assert.deepEqual(cursors, [null, { day: "2026-01-10", id: ID }]);
});

for (const query of [
  "",
  "?from=2026-01-01",
  "?from=2026-02-31&to=2026-03-01",
  "?from=2026-01-01&to=2026-01-31&limit=501",
  "?from=2026-01-01&to=2026-01-31&accountId=1",
  // O PostgreSQL recusa este prefixo, e a resposta seria um erro nosso.
  `?from=2026-01-01&to=2026-01-31&accountId=urn:uuid:${ID}`,
  "?from=2026-01-01&to=2026-01-31&after=x",
  `?from=2026-01-01&to=2026-01-31&after=2026-02-31_${ID}`,
  // O PostgreSQL não tem o ano 0, e a consulta falharia.
  "?from=0000-01-01&to=2026-01-31",
  "?from=2026-01-01&to=0000-12-31",
  `?from=2026-01-01&to=2026-01-31&after=0000-01-01_${ID}`,
]) {
  test(`recusa /v1/transactions${query}`, async () => {
    const response = await testApp().inject({ url: `/v1/transactions${query}`, headers: { authorization } });
    assert.equal(response.statusCode, 400);
  });
}

test("cartão que não existe é 404", async () => {
  const app = testApp({ ...fakeReader, bills: async () => null });
  assert.equal(
    (await app.inject({ url: `/v1/cards/${ID}/bills`, headers: { authorization } })).statusCode,
    404,
  );
});

test("a resposta leva todos os campos do contrato e nenhum além dele", async () => {
  const account = {
    id: "a",
    kind: "checking" as const,
    name: "Conta",
    currency: "BRL",
    balanceCents: -5,
    removedAt: null,
  };
  const card = {
    id: "k",
    kind: "credit_card" as const,
    name: "Cartão",
    currency: "BRL",
    limitCents: 100,
    usedLimitCents: null,
    removedAt: "2026-01-10T03:00:00.000Z",
  };
  const bank = { bank: "banco-x", state: "connected" as const, lastUpdatedAt: null, syncedAt: null };
  const common = {
    accountId: "k",
    day: "2026-01-10",
    description: "Loja X",
    amountCents: 100,
    currency: "BRL",
  };
  const kinds = {
    direction: "out" as const,
    status: "posted" as const,
    purpose: "regular" as const,
    billId: null,
    categoryId: "rent",
    countsInTotals: false,
    recurringBillId: null,
    isManual: false,
  };
  const transactions = [
    { id: "1", ...common, ...kinds, installment: null, billMonth: null },
    { id: "2", ...common, ...kinds, installment: { number: 1, total: 2 }, billMonth: "2026-02" },
  ];
  const bill = {
    id: "f",
    dueDay: "2026-02-05",
    closingDay: null,
    totalCents: 100,
    minimumPaymentCents: null,
    currency: "BRL",
  };
  const extra = { taxNumber: "111.111.111-11" };
  const app = testApp({
    ...fakeReader,
    banks: async () => [{ ...bank, ...extra, accounts: [{ ...account, ...extra }, card] }],
    transactions: async () => ({
      transactions: transactions.map((item) => ({ ...item, ...extra })),
      next: null,
    }),
    bills: async () => [{ ...bill, ...extra }],
  });
  const bodies = await Promise.all(
    DATA_ROUTES.map(async (url) => (await app.inject({ url, headers: { authorization } })).json()),
  );
  assert.deepEqual(bodies, [
    { banks: [{ ...bank, accounts: [account, card] }] },
    { transactions, next: null },
    { bills: [bill] },
  ]);
});
