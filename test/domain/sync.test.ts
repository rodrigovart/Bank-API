import assert from "node:assert/strict";
import { test } from "node:test";
import { type BankSource, BankSourceError, type ConnectionState } from "../../src/domain/bank.ts";
import type { BankWriter } from "../../src/domain/store.ts";
import { syncBanks } from "../../src/domain/sync.ts";

function fakeWriter(free = true) {
  const writes: string[] = [];
  const writer: BankWriter = {
    saveConnection: async ({ bank, state }) => void writes.push(`${bank} ${state}`),
    saveReading: async ({ bank }) => void writes.push(`${bank} inteiro`),
    exclusively: async (work) => {
      if (free) await work();
      return free;
    },
  };
  return { writer, writes };
}

const source = (states: Record<string, ConnectionState>): BankSource => ({
  connection: async (bank) => {
    const state = states[bank];
    if (!state) throw new BankSourceError("unavailable", "fora do ar");
    return { bank, state, lastUpdatedAt: null };
  },
  accounts: async () => [],
  transactions: async () => [],
  bills: async () => [],
});

test("um banco com problema não impede os outros nem perde dados", async () => {
  const { writer, writes } = fakeWriter();
  const results = await syncBanks(source({ b: "needs_reconnection", c: "connected" }), writer, [
    "a",
    "b",
    "c",
  ]);
  assert.deepEqual(results, [
    { bank: "a", outcome: "unavailable" },
    { bank: "b", outcome: "skipped" },
    { bank: "c", outcome: "saved" },
  ]);
  assert.deepEqual(writes, ["b needs_reconnection", "c inteiro"]);
});

test("não lê nada se outra sincronização está em andamento", async () => {
  const { writer, writes } = fakeWriter(false);
  assert.equal(await syncBanks(source({ a: "connected" }), writer, ["a"]), null);
  assert.deepEqual(writes, []);
});

test("falha ao gravar não passa por falha do banco", async () => {
  const { writer } = fakeWriter();
  writer.saveReading = async () => {
    throw new Error("disco cheio");
  };
  await assert.rejects(syncBanks(source({ a: "connected" }), writer, ["a"]), /disco cheio/);
});
