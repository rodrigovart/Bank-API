import assert from "node:assert/strict";
import { test } from "node:test";
import type { Account, BankSource, Connection, ConnectionState } from "../../src/domain/bank.ts";
import { readBank } from "../../src/domain/read-bank.ts";

const checking: Account = { id: "c", kind: "checking", name: "Conta", currency: "BRL", balanceCents: 1000 };
const card: Account = {
  id: "k",
  kind: "credit_card",
  name: "Cartão",
  currency: "BRL",
  limitCents: 5000,
  usedLimitCents: 0,
};
const at = (state: ConnectionState, lastUpdatedAt = "2026-01-10T03:00:00Z"): Connection => ({
  bank: "banco-x",
  state,
  lastUpdatedAt,
});

/** Devolve uma situação a cada consulta e anota o que foi lido. */
function fakeSource(...connections: Connection[]) {
  const reads: string[] = [];
  const source: BankSource = {
    connection: async () => connections.shift() ?? assert.fail("situação consultada vezes demais"),
    accounts: async () => {
      reads.push("contas");
      return [checking, card];
    },
    transactions: async ({ id }) => {
      reads.push(`lançamentos ${id}`);
      return [];
    },
    bills: async (id) => {
      reads.push(`faturas ${id}`);
      return [];
    },
  };
  return { source, reads };
}

for (const state of ["connected", "outdated"] as const) {
  test(`lê contas, lançamentos e faturas de um banco ${state}`, async () => {
    const { source, reads } = fakeSource(at(state), at(state));
    const { accounts } = await readBank(source, "banco-x");
    assert.equal(accounts?.length, 2);
    assert.deepEqual(reads, ["contas", "lançamentos c", "lançamentos k", "faturas k"]);
  });
}

for (const state of ["needs_reconnection", "updating"] as const) {
  test(`não lê nada de um banco ${state}`, async () => {
    const { source, reads } = fakeSource(at(state));
    assert.deepEqual(await readBank(source, "banco-x"), { connection: at(state), accounts: null });
    assert.deepEqual(reads, []);
  });
}

test("descarta a leitura quando a autorização vence no meio", async () => {
  const { source } = fakeSource(at("connected"), at("needs_reconnection"));
  const { connection, accounts } = await readBank(source, "banco-x");
  assert.equal(connection.state, "needs_reconnection");
  assert.equal(accounts, null);
});

test("descarta a leitura que misturou duas atualizações do banco", async () => {
  const { source } = fakeSource(at("connected"), at("connected", "2026-01-10T04:00:00Z"));
  assert.equal((await readBank(source, "banco-x")).accounts, null);
});
