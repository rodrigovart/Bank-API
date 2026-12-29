import assert from "node:assert/strict";
import { test } from "node:test";
import { loadConfig, loadPluggyConfig } from "../src/config.ts";

test("sem ambiente, atende só a própria máquina", () => {
  assert.deepEqual(loadConfig({}), { host: "127.0.0.1", port: 3001, logLevel: "info" });
});

test("usa os valores do ambiente", () => {
  const config = loadConfig({ HOST: "0.0.0.0", PORT: "8080", LOG_LEVEL: "warn" });
  assert.deepEqual(config, { host: "0.0.0.0", port: 8080, logLevel: "warn" });
});

for (const PORT of ["abc", "-1", "80.5", "65536", "0x10"]) {
  test(`recusa a porta ${PORT}`, () => {
    assert.throws(() => loadConfig({ PORT }), /PORT/);
  });
}

test("recusa um nível de log desconhecido", () => {
  assert.throws(() => loadConfig({ LOG_LEVEL: "tudo" }), /LOG_LEVEL/);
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
