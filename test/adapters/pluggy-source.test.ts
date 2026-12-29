import assert from "node:assert/strict";
import { test } from "node:test";
import { PluggyClient } from "../../src/adapters/pluggy/client.ts";
import { pluggySource } from "../../src/adapters/pluggy/source.ts";
import { readBank } from "../../src/domain/read-bank.ts";

const ANSWERS: Record<string, unknown> = {
  "/auth": { apiKey: "chave" },
  "/items/item-1": { status: "UPDATED", executionStatus: "SUCCESS", lastUpdatedAt: "2026-01-10T03:00:00Z" },
  "/accounts": {
    totalPages: 1,
    results: [{ id: "k1", subtype: "CREDIT_CARD", name: "Cartão X", balance: 0, currencyCode: "BRL" }],
  },
  "/v2/transactions": {
    next: null,
    results: [
      {
        id: "t1",
        description: "Loja X",
        currencyCode: "BRL",
        amount: 10,
        date: "2026-01-10T15:00:00Z",
        type: "DEBIT",
        status: "POSTED",
      },
    ],
  },
  "/bills": {
    totalPages: 1,
    results: [{ id: "b1", dueDate: "2026-02-05T00:00:00Z", totalAmount: 10, totalAmountCurrencyCode: "BRL" }],
  },
};

const fetcher: typeof fetch = async (input) => {
  const answer = ANSWERS[new URL(String(input)).pathname];
  return answer ? Response.json(answer) : new Response(null, { status: 404 });
};
const source = () =>
  pluggySource(
    new PluggyClient({ clientId: "id-falso", clientSecret: "segredo-falso" }, fetcher),
    new Map([["banco-x", "item-1"]]),
  );

test("lê um banco inteiro sem deixar escapar o itemId", async () => {
  const reading = await readBank(source(), "banco-x");
  assert.equal(reading.connection.bank, "banco-x");
  assert.equal(reading.accounts?.[0]?.transactions[0]?.accountId, "k1");
  assert.equal(reading.accounts?.[0]?.bills[0]?.dueDay, "2026-02-05");
  assert.doesNotMatch(JSON.stringify(reading), /item-1/);
});

test("banco fora da configuração não chama a Pluggy", async () => {
  await assert.rejects(source().connection("outro"), { reason: "not_found" });
});

test("lê os lançamentos de uma conta já guardada, sem buscar as contas antes", async () => {
  const transactions = await source().transactions({ id: "k1", currency: "BRL" });
  assert.equal(transactions[0]?.accountId, "k1");
});
