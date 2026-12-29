import assert from "node:assert/strict";
import { test } from "node:test";
import { PluggyClient } from "../../src/adapters/pluggy/client.ts";
import { BankSourceError, type BankSourceFailure } from "../../src/domain/bank.ts";

type Call = { url: URL; key: string | null; init: RequestInit };

/** Pluggy de mentira. `/auth` entrega chave-1, chave-2...; o resto vai para `answer`. */
function fakePluggy(answer: (call: Call) => Response | Promise<Response>, now?: () => number) {
  const calls: Call[] = [];
  let keys = 0;
  const fetcher: typeof fetch = async (input, init = {}) => {
    const url = new URL(String(input));
    if (url.pathname === "/auth") return Response.json({ apiKey: `chave-${++keys}` });
    const call = { url, key: new Headers(init.headers).get("x-api-key"), init };
    calls.push(call);
    return answer(call);
  };
  const client = new PluggyClient({ clientId: "id-falso", clientSecret: "segredo-falso" }, fetcher, now);
  return { client, calls, keysIssued: () => keys };
}

const failsWith = (reason: BankSourceFailure) => (error: unknown) =>
  error instanceof BankSourceError &&
  error.reason === reason &&
  !/falso|chave-|item-secreto/.test(error.message);

test("leituras ao mesmo tempo usam uma chave só", async () => {
  const { client, keysIssued } = fakePluggy(() => Response.json({}));
  await Promise.all([client.get("/a"), client.get("/b"), client.get("/c")]);
  assert.equal(keysIssued(), 1);
});

test("pede outra chave antes de a primeira vencer", async () => {
  let now = 0;
  const { client, calls } = fakePluggy(
    () => Response.json({}),
    () => now,
  );
  await client.get("/a");
  now = 111 * 60 * 1000;
  await client.get("/b");
  assert.deepEqual(
    calls.map(({ key }) => key),
    ["chave-1", "chave-2"],
  );
});

test("renova uma vez a chave recusada", async () => {
  const { client, calls } = fakePluggy(({ key }) =>
    key === "chave-1" ? new Response(null, { status: 403 }) : Response.json({ ok: "sim" }),
  );
  assert.equal((await client.get("/a")).text("ok"), "sim");
  assert.equal(calls.length, 2);
});

test("desiste quando a chave nova também é recusada", async () => {
  const { client, calls } = fakePluggy(() => new Response(null, { status: 401 }));
  await assert.rejects(client.get("/a"), failsWith("unauthorized"));
  assert.equal(calls.length, 2);
});

test("falha ao pedir a chave não fica guardada", async () => {
  let online = false;
  const fetcher: typeof fetch = async () => {
    if (!online) throw new TypeError("sem rede");
    return Response.json({ apiKey: "chave-1" });
  };
  const client = new PluggyClient({ clientId: "id-falso", clientSecret: "segredo-falso" }, fetcher);
  await assert.rejects(client.get("/a"), failsWith("unavailable"));
  online = true;
  await client.get("/a");
});

test("toda chamada tem tempo limite e não segue redirecionamento", async () => {
  const { client, calls } = fakePluggy(() => Response.json({}));
  await client.get("/a");
  assert.ok(calls[0]?.init.signal instanceof AbortSignal);
  assert.equal(calls[0]?.init.redirect, "error");
});

for (const [status, reason] of [
  [404, "not_found"],
  [429, "rate_limited"],
  [500, "unavailable"],
] as const) {
  test(`status ${status} vira ${reason}, sem o corpo nem o endereço na mensagem`, async () => {
    const { client } = fakePluggy(() => new Response("item-secreto", { status }));
    await assert.rejects(client.get("/items/item-secreto"), failsWith(reason));
  });
}

test("resposta que não é JSON é falha do serviço", async () => {
  const { client } = fakePluggy(() => new Response("<html>"));
  await assert.rejects(client.get("/a"), failsWith("unavailable"));
});

test("junta as páginas numeradas", async () => {
  const { client } = fakePluggy(({ url }) =>
    Response.json({ totalPages: 2, results: [{ id: `p${url.searchParams.get("page")}` }] }),
  );
  const results = await client.pages("/accounts", { itemId: "x" });
  assert.deepEqual(
    results.map((result) => result.text("id")),
    ["p1", "p2"],
  );
});

test("segue o cursor codificado, sem mudar de endereço", async () => {
  const { client, calls } = fakePluggy(({ url }) =>
    url.searchParams.get("after") === "abc=="
      ? Response.json({ results: [{ id: "2" }], next: null })
      : Response.json({ results: [{ id: "1" }], next: "https://outro.test/?accountId=y&after=abc%3D%3D" }),
  );
  const results = await client.cursor("/v2/transactions", { accountId: "x" });
  assert.equal(results.length, 2);
  assert.equal(calls[1]?.url.origin, "https://api.pluggy.ai");
  assert.equal(calls[1]?.url.searchParams.get("accountId"), "x");
});

test("cursor repetido ou ausente não vira laço infinito", async () => {
  for (const next of ["?after=igual", "?outra=coisa"]) {
    const { client } = fakePluggy(() => Response.json({ results: [], next }));
    await assert.rejects(client.cursor("/v2/transactions", {}), failsWith("invalid_response"));
  }
});
