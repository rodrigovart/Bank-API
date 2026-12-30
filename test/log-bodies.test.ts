import assert from "node:assert/strict";
import { test } from "node:test";
import { MAX_LINE_BYTES } from "../src/routes/log-bodies.ts";
import { fakeReader, loggedApp, SERVICE_KEY } from "./support/app.ts";

const headers = { authorization: `Bearer ${SERVICE_KEY}` };

const bodiesIn = (lines: string[]) =>
  lines.map((line) => JSON.parse(line)).filter(({ msg }) => msg === "Corpo da chamada");

test("ligado, o log tem o que a rota recebeu e respondeu", async () => {
  const { app, lines } = loggedApp(true);
  const payload = { text: "loja", limit: 10 };
  const response = await app.inject({ method: "POST", url: "/v1/transactions/search", headers, payload });
  assert.equal(response.statusCode, 200);

  const [entry, ...others] = bodiesIn(lines);
  assert.equal(others.length, 0);
  assert.equal(entry.method, "POST");
  assert.equal(entry.url, "/v1/transactions/search");
  assert.equal(entry.status, 200);
  assert.deepEqual(entry.requestBody, payload);
  assert.deepEqual(entry.responseBody, response.json());
});

test("desligado, nenhum corpo vai para o log", async () => {
  const { app, lines } = loggedApp(false, { ...fakeReader, months: async () => ["2026-01"] });
  await app.inject({ url: "/v1/months", headers });
  assert.ok(lines.length > 0);
  assert.ok(!lines.join("").includes("2026-01"));
});

test("a chave do serviço nunca vai para o log", async () => {
  const { app, lines } = loggedApp(true);
  await app.inject({ url: "/v1/months", headers });
  const refused = await app.inject({ url: "/v1/months", headers: { authorization: "Bearer chave-errada" } });
  assert.equal(refused.statusCode, 401);

  assert.equal(bodiesIn(lines).length, 2);
  for (const secret of [SERVICE_KEY, "chave-errada"]) assert.ok(!lines.join("").includes(secret));
});

test("corpo grande demais para uma linha entra inteiro, em partes", async () => {
  const months = Array.from({ length: 30_000 }, () => "2026-01");
  const { app, lines } = loggedApp(true, { ...fakeReader, months: async () => months });
  const response = await app.inject({ url: "/v1/months", headers });

  const parts = bodiesIn(lines);
  assert.ok(parts.length > 1);
  assert.deepEqual(
    parts.map(({ part, parts: total, status }) => [part, total, status]),
    parts.map((_, i) => [i + 1, parts.length, 200]),
  );
  assert.deepEqual(JSON.parse(parts.map(({ text }) => text).join("")).responseBody, response.json());
  assert.ok(lines.every((line) => Buffer.byteLength(line) <= MAX_LINE_BYTES));
});

test("o corte entre duas partes não quebra um emoji", async () => {
  // Os 3 sinais entre um texto e outro mudam a posição dos emojis: algum corte cai no meio de um emoji se a conta for por metades.
  const months = Array.from({ length: 2 }, () => "😀".repeat(40_000));
  const { app, lines } = loggedApp(true, { ...fakeReader, months: async () => months });
  const response = await app.inject({ url: "/v1/months", headers });

  const texts: string[] = bodiesIn(lines).map(({ text }) => text);
  assert.ok(texts.length > 1);
  assert.ok(texts.every((text) => text.isWellFormed()));
  assert.deepEqual(JSON.parse(texts.join("")).responseBody, response.json());
  assert.ok(lines.every((line) => Buffer.byteLength(line) <= MAX_LINE_BYTES));
});

test("CPF e campo de chave entram escondidos", async () => {
  const { app, lines } = loggedApp(true);
  const names = ["Pix 123.456.789-09 Fulano", "Pix 12345678909"];
  for (const text of names)
    await app.inject({
      method: "POST",
      url: "/v1/transactions/search",
      headers,
      payload: { text, limit: 10 },
    });
  const url = "/v1/transactions/search";
  await app.inject({
    method: "POST",
    url,
    headers,
    payload: { token: "segredo-x", nested: [{ itemId: "segredo-y" }] },
  });

  const log = lines.join("");
  for (const secret of ["123.456.789-09", "12345678909", "segredo-x", "segredo-y"])
    assert.ok(!log.includes(secret));
  assert.equal(bodiesIn(lines)[0].requestBody.text, "Pix [oculto] Fulano");
});
