import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { databaseCategories } from "../src/adapters/database/categories.ts";
import { databaseReader } from "../src/adapters/database/reader.ts";
import { databaseRecurringBills } from "../src/adapters/database/recurring-bills.ts";
import { databaseTransactionChoices } from "../src/adapters/database/transaction-choices.ts";
import { buildApp } from "../src/app.ts";
import { fakeReader, SERVICE_KEY, testApp } from "./support/app.ts";
import { testDatabase } from "./support/database.ts";

const ID = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
const ACCOUNT_ID = "bbbbbbbb-bbbb-4ccc-8ddd-eeeeeeeeeeee";
const headers = { authorization: `Bearer ${SERVICE_KEY}` };
const category = { id: ID, name: "Bichos", symbol: "pets", monthlyLimitCents: 5000 };
const entry = {
  id: ID,
  description: "Feira",
  amountCents: 100,
  direction: "out",
  categoryId: ID,
  accountId: null,
  day: "2026-01-10",
  repeatsMonthly: false,
};
const bill = {
  id: ID,
  name: "Aluguel",
  amountCents: 100,
  amountVaries: false,
  dayOfMonth: 31,
  categoryId: "rent",
  accountId: null,
};
const choices = { categoryId: "gifts", countsInTotals: false, placeRule: "set" };

type Call = ["POST" | "PUT" | "DELETE", string, object?];
const WRITES: Call[] = [
  ["POST", "/v1/categories", category],
  ["PUT", `/v1/categories/${ID}`, { ...category, name: "Animais" }],
  ["POST", "/v1/transactions", entry],
  ["PUT", `/v1/transactions/${ID}/choices`, choices],
  ["DELETE", `/v1/categories/${ID}?moveTo=gifts`],
  ["DELETE", `/v1/transactions/${ID}`],
  ["POST", "/v1/recurring-bills", bill],
  ["PUT", `/v1/recurring-bills/${ID}`, { ...bill, dayOfMonth: 1 }],
  ["PUT", `/v1/recurring-bills/${ID}/payment`, { isPaid: true }],
  ["DELETE", `/v1/recurring-bills/${ID}`],
  ["POST", "/v1/recurring-bills/suggestion/dismissal", { name: "Cinema" }],
];

async function realApp(context: TestContext) {
  const pool = await testDatabase(context);
  await pool.query("INSERT INTO banks (bank, state) VALUES ('banco-x', 'connected')");
  await pool.query(
    `INSERT INTO accounts (id, source_id, bank, kind, name, currency, balance_cents)
     VALUES ($1, 'c', 'banco-x', 'checking', 'Conta', 'BRL', 0)`,
    [ACCOUNT_ID],
  );
  return buildApp({
    logLevel: "silent",
    logBodies: false,
    serviceKey: SERVICE_KEY,
    docs: false,
    reader: databaseReader(pool),
    categories: databaseCategories(pool),
    transactions: databaseTransactionChoices(pool),
    recurringBills: databaseRecurringBills(pool),
  });
}

test("toda gravação exige a chave do serviço", async () => {
  for (const [method, url, payload = {}] of WRITES) {
    const options = { method, url, ...(method === "DELETE" ? {} : { payload }) };
    assert.equal((await testApp().inject(options)).statusCode, 401, `${method} ${url}`);
    assert.equal((await testApp().inject({ ...options, headers })).statusCode, 204, `${method} ${url}`);
  }
});

test("as gravações passam pela rota e aparecem na leitura, com a letra do identificador que for", async (context) => {
  const app = await realApp(context);
  const get = async (url: string) => (await app.inject({ url, headers })).json();
  const send = async ([method, url, payload]: Call) => {
    const path = url.replace(ID, ID.toUpperCase());
    const response = await app.inject({ method, url: path, headers, ...(payload && { payload }) });
    assert.equal(response.statusCode, 204, `${method} ${url}: ${response.body}`);
  };
  for (const call of WRITES.slice(0, 4)) await send(call);
  assert.deepEqual(await get(`/v1/transactions/${ID}`), {
    transaction: {
      id: ID,
      accountId: null,
      day: "2026-01-10",
      description: "Feira",
      amountCents: 100,
      currency: "BRL",
      direction: "out",
      status: "posted",
      purpose: "regular",
      installment: null,
      billId: null,
      billMonth: null,
      categoryId: "gifts",
      countsInTotals: false,
      recurringBillId: null,
      isManual: true,
    },
    placeCategoryId: "gifts",
  });
  assert.deepEqual(await get("/v1/place-rules"), { rules: [{ place: "feira", categoryId: "gifts" }] });
  assert.deepEqual((await get("/v1/categories")).categories.at(-1), {
    ...category,
    name: "Animais",
    transactionCount: 0,
  });
  for (const call of WRITES.slice(4, 9)) await send(call);
  const { bills } = await get(`/v1/recurring-bills?month=${new Date().toISOString().slice(0, 7)}`);
  assert.equal(bills[0].dayOfMonth, 1);
  assert.equal(bills[0].payment.amountCents, 100);
  assert.equal(bills[0].payment.currency, "BRL");
  for (const call of WRITES.slice(9)) await send(call);
  assert.deepEqual(await get("/v1/recurring-bills/suggestion"), { suggestion: null });
});

test("repetir é o mesmo pedido, com o identificador em maiúsculas ou não", async (context) => {
  const app = await realApp(context);
  const requests: [string, object][] = [
    ["/v1/transactions", { ...entry, categoryId: "GIFTS" }],
    ["/v1/recurring-bills", { ...bill, categoryId: "RENT" }],
  ];
  for (const [url, fields] of requests)
    for (const accountId of [ACCOUNT_ID.toUpperCase(), ACCOUNT_ID.toUpperCase(), ACCOUNT_ID]) {
      const payload = { ...fields, accountId };
      const response = await app.inject({ method: "POST", url, payload, headers });
      assert.equal(response.statusCode, 204, `${url}: ${response.body}`);
    }
});

test("a recusa diz o motivo com o status certo", async (context) => {
  const app = await realApp(context);
  const post = (url: string, payload: object) => app.inject({ method: "POST", url, payload, headers });
  const repeated = await post("/v1/categories", { ...category, name: "saude" });
  assert.equal(repeated.statusCode, 409);
  assert.deepEqual(repeated.json(), { error: "Já existe uma categoria com esse nome." });
  assert.equal((await post("/v1/categories", { ...category, name: " " })).statusCode, 422);
  assert.equal((await post("/v1/transactions", { ...entry, categoryId: "sumiu" })).statusCode, 404);
  assert.equal((await app.inject({ url: `/v1/transactions/${ID}`, headers })).statusCode, 404);
});

test("entrada fora do formato é erro de quem chamou, e nunca do servidor", async (context) => {
  const app = await realApp(context);
  const wrong: Call[] = [
    ["POST", "/v1/categories", { ...category, id: "rent" }],
    ["POST", "/v1/categories", { ...category, name: "a\u0000" }],
    ["POST", "/v1/categories", { ...category, symbol: "../x" }],
    ["POST", "/v1/categories", { id: ID, name: "Bichos", symbol: "pets" }],
    ["POST", "/v1/transactions", { ...entry, id: `urn:uuid:${ID}` }],
    ["POST", "/v1/transactions", { ...entry, accountId: "" }],
    ["POST", "/v1/transactions", { ...entry, day: "2026-02-31" }],
    ["POST", "/v1/transactions", { ...entry, day: "0000-01-01" }],
    ["POST", "/v1/transactions", { ...entry, repeatsMonthly: undefined }],
    ["POST", "/v1/recurring-bills", { ...bill, dayOfMonth: 32 }],
    ["PUT", `/v1/recurring-bills/${ID}/payment`, {}],
    ["PUT", "/v1/categories/a'b", category],
    ["DELETE", "/v1/categories/gifts"],
  ];
  for (const amountCents of [0, -1, 1.5, 1e15, null]) {
    wrong.push(["POST", "/v1/transactions", { ...entry, amountCents }]);
    wrong.push(["POST", "/v1/recurring-bills", { ...bill, amountCents }]);
  }
  for (const [method, url, payload] of wrong) {
    const { statusCode } = await app.inject({ method, url, headers, ...(payload && { payload }) });
    assert.ok(statusCode >= 400 && statusCode < 500, `${method} ${JSON.stringify(payload)}: ${statusCode}`);
  }
  for (const url of [
    "/v1/totals?from=2026-01",
    "/v1/totals?from=0000-01&to=2026-01",
    "/v1/totals?from=2026-13&to=2026-14",
    "/v1/recurring-bills",
    `/v1/transactions/urn:uuid:${ID}`,
  ]) {
    assert.equal((await app.inject({ url, headers })).statusCode, 400, url);
  }
});

test("a busca exige a chave, olha todo o histórico e recusa texto vazio", async () => {
  const filters: unknown[] = [];
  const app = testApp({
    ...fakeReader,
    transactions: async (...call) => {
      filters.push(call);
      return { transactions: [], next: filters.length > 1 ? { day: "2026-01-01", id: ID } : null };
    },
  });
  const search = (payload: object, extra: object = { headers }) =>
    app.inject({ method: "POST", url: "/v1/transactions/search", payload, ...extra });
  assert.equal((await search({ text: "pão", limit: 10 }, {})).statusCode, 401);
  for (const text of ["", "  ", "a\u0000", "x".repeat(101)])
    assert.equal((await search({ text, limit: 10 })).statusCode, 400);
  for (const limit of [0, 501]) assert.equal((await search({ text: "pão", limit })).statusCode, 400);
  assert.deepEqual(filters, []);
  assert.deepEqual((await search({ text: "pão", limit: 10 })).json(), { transactions: [], hasMore: false });
  const everything = { from: "0001-01-01", to: "9999-12-31", accountId: null, text: "pão" };
  assert.deepEqual(filters, [[everything, null, 10]]);
  assert.equal((await search({ text: "pão", limit: 10 })).json().hasMore, true);
});
