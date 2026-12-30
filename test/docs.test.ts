import assert from "node:assert/strict";
import { test } from "node:test";
import { fakeReader, testApp } from "./support/app.ts";

type Operation = { summary?: string; security?: unknown[]; responses: Record<string, unknown> };

test("a documentação descreve todas as rotas, e as de dados pedem a chave", async () => {
  const app = testApp(fakeReader, true);
  const response = await app.inject("/docs/json");
  assert.equal(response.statusCode, 200);
  const { paths } = response.json<{ paths: Record<string, Record<string, Operation>> }>();
  assert.deepEqual(Object.keys(paths).sort(), [
    "/health",
    "/v1/banks",
    "/v1/cards/{cardId}/bills",
    "/v1/categories",
    "/v1/categories/{id}",
    "/v1/months",
    "/v1/place-rules",
    "/v1/recurring-bills",
    "/v1/recurring-bills/suggestion",
    "/v1/recurring-bills/suggestion/dismissal",
    "/v1/recurring-bills/{id}",
    "/v1/recurring-bills/{id}/payment",
    "/v1/totals",
    "/v1/transactions",
    "/v1/transactions/search",
    "/v1/transactions/{id}",
    "/v1/transactions/{id}/choices",
  ]);
  for (const [path, operations] of Object.entries(paths)) {
    for (const [method, operation] of Object.entries(operations)) {
      assert.ok(operation.summary, `${method} ${path}`);
      if (path === "/health") continue;
      assert.deepEqual(operation.security, [{ key: [] }], `${method} ${path}`);
      assert.ok(operation.responses[401], `${method} ${path}`);
    }
  }
  assert.equal((await app.inject("/docs/")).statusCode, 200);
  assert.equal((await app.inject("/v1/banks")).statusCode, 401);
});

test("desligada, a página não existe", async () => {
  for (const url of ["/docs", "/docs/", "/docs/json"]) {
    assert.equal((await testApp().inject(url)).statusCode, 404);
  }
});

test("a página não responde a outro nome de servidor, como o de um site ou proxy", async () => {
  const app = testApp(fakeReader, true);
  for (const url of ["/docs", "/docs/", "/docs/json", "/docs/static/index.html"]) {
    assert.equal((await app.inject({ url, headers: { host: "site.test:3000" } })).statusCode, 404, url);
  }
  assert.equal(
    (await app.inject({ url: "/docs/json", headers: { host: "127.0.0.1:3000" } })).statusCode,
    200,
  );
});
