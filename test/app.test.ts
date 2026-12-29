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

for (const url of DATA_ROUTES) {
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
  "?from=2026-01-01&to=2026-01-31&after=x",
  `?from=2026-01-01&to=2026-01-31&after=2026-02-31_${ID}`,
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
