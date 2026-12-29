import assert from "node:assert/strict";
import { test } from "node:test";
import { loadConfig, loadDatabaseUrl, loadPluggyConfig } from "../src/config.ts";

const SERVICE_KEY = "chave-falsa-de-teste-com-32-caracteres";

test("sem ambiente, atende só a própria máquina", () => {
  assert.deepEqual(loadConfig({ SERVICE_KEY }), {
    host: "127.0.0.1",
    port: 3001,
    logLevel: "info",
    serviceKey: SERVICE_KEY,
    docs: false,
  });
});

test("usa os valores do ambiente", () => {
  const config = loadConfig({ HOST: "0.0.0.0", PORT: "8080", LOG_LEVEL: "warn", SERVICE_KEY });
  assert.deepEqual(config, {
    host: "0.0.0.0",
    port: 8080,
    logLevel: "warn",
    serviceKey: SERVICE_KEY,
    docs: false,
  });
});

for (const PORT of ["abc", "-1", "80.5", "65536", "0x10"]) {
  test(`recusa a porta ${PORT}`, () => {
    assert.throws(() => loadConfig({ PORT, SERVICE_KEY }), /PORT/);
  });
}

test("recusa um nível de log desconhecido", () => {
  assert.throws(() => loadConfig({ LOG_LEVEL: "tudo", SERVICE_KEY }), /LOG_LEVEL/);
});

const ITEM = "11111111-2222-4333-8444-555555555555";
const pluggy = (PLUGGY_ITEM_IDS: string) => ({
  PLUGGY_CLIENT_ID: "id-falso",
  PLUGGY_CLIENT_SECRET: "segredo-falso",
  PLUGGY_ITEM_IDS,
});

test("lê o itemId de cada banco", () => {
  const { itemIds } = loadPluggyConfig(pluggy(`itau:${ITEM}, mercado-pago:${ITEM}`));
  assert.deepEqual([...itemIds.keys()], ["itau", "mercado-pago"]);
  assert.equal(itemIds.get("itau"), ITEM);
});

test("exige as chaves da Pluggy", () => {
  assert.throws(() => loadPluggyConfig({ PLUGGY_ITEM_IDS: `itau:${ITEM}` }), /PLUGGY_CLIENT_ID/);
});

for (const itemIds of [
  "",
  ITEM,
  "itau:segredo",
  `itau:${ITEM}:x`,
  `itau:${ITEM},`,
  `itau:${ITEM},itau:${ITEM}`,
]) {
  test(`recusa PLUGGY_ITEM_IDS "${itemIds.replaceAll(ITEM, "<uuid>")}" sem repetir o conteúdo`, () => {
    assert.throws(
      () => loadPluggyConfig(pluggy(itemIds)),
      (error: Error) => /PLUGGY_ITEM_IDS/.test(error.message) && !/segredo|1111/.test(error.message),
    );
  });
}

test("não sobe sem uma chave de serviço longa, e não a repete no erro", () => {
  for (const SERVICE_KEY of [undefined, "", "curta"]) {
    assert.throws(
      () => loadConfig(SERVICE_KEY === undefined ? {} : { SERVICE_KEY }),
      (error: Error) => /SERVICE_KEY/.test(error.message) && !/curta/.test(error.message),
    );
  }
});

test("exige o endereço do PostgreSQL, sem repetir a senha no erro", () => {
  assert.equal(loadDatabaseUrl({ DATABASE_URL: "postgresql://localhost/x" }), "postgresql://localhost/x");
  for (const DATABASE_URL of ["", "mysql://u:secreta@host/x"]) {
    assert.throws(
      () => loadDatabaseUrl({ DATABASE_URL }),
      (error: Error) => /DATABASE_URL/.test(error.message) && !/secreta/.test(error.message),
    );
  }
});

test("a documentação só liga na própria máquina", () => {
  assert.equal(loadConfig({ SERVICE_KEY, DOCS: "true" }).docs, true);
  assert.throws(() => loadConfig({ SERVICE_KEY, DOCS: "true", HOST: "0.0.0.0" }), /DOCS/);
});
