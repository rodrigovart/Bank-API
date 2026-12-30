import assert from "node:assert/strict";
import { test } from "node:test";
import { type Expense, suggestBill } from "../../src/domain/recurring-bills.ts";

let count = 0;
const expense = (
  description: string,
  amountCents: number,
  day: string,
  fields: Partial<Expense> = {},
): Expense => ({
  id: String(++count),
  day,
  description,
  amountCents,
  currency: "BRL",
  accountId: "k",
  categoryId: "subscriptions",
  countsInTotals: true,
  isInstallment: false,
  recurringBillId: null,
  isPlaceholder: false,
  ...fields,
});
const monthly = (name: string, fields: Partial<Expense> = {}) =>
  ["2026-11-23", "2026-12-25", "2027-01-23"].map((day) => expense(name, 990, day, fields));
const suggest = (expenses: Expense[], ignored: string[] = [], today = "2027-02-10") =>
  suggestBill(expenses, new Set(ignored), today);

test("um gasto que se repete é sugerido", () => {
  assert.deepEqual(suggest([...monthly("Nuvem"), expense("Feira", 100, "2027-01-02")]), {
    monthCount: 3,
    name: "Nuvem",
    amountCents: 990,
    amountVaries: false,
    dayOfMonth: 23,
    categoryId: "subscriptions",
    accountId: "k",
    currency: "BRL",
  });
});

test("valor diferente quer dizer que varia, e o dia 31 é vizinho do dia 1", () => {
  const gas = [
    expense("Gás", 4000, "2026-11-30"),
    expense("GAS", 5200, "2026-12-31"),
    expense("Gás", 4700, "2027-01-02"),
    expense("Gás", 4700, "2027-02-01"),
  ];
  const suggestion = suggest(gas);
  assert.equal(suggestion?.amountVaries, true);
  assert.equal(suggestion?.monthCount, 4);
  assert.equal(suggestion?.amountCents, 4700);
});

test("na dúvida, não sugere", () => {
  const [first, second, third] = monthly("Nuvem");
  assert.ok(first && second && third);
  const cases: Record<string, Expense[]> = {
    "poucos meses": [second, third],
    "mais de uma vez no mês": [first, second, third, expense("Nuvem", 990, "2027-01-24")],
    "outro dia": [{ ...first, day: "2026-11-05" }, second, third],
    "parou de cobrar": monthly("Nuvem").map((item) => ({ ...item, day: item.day.replace(/^(\d+)/, "2025") })),
    parcelada: monthly("Nuvem", { isInstallment: true }),
    "fora das somas": monthly("Nuvem", { countsInTotals: false }),
    "já paga uma conta fixa": monthly("Nuvem", { recurringBillId: "b" }),
    "nome comprido": monthly("x".repeat(61)),
  };
  for (const [reason, expenses] of Object.entries(cases)) assert.equal(suggest(expenses), null, reason);
  assert.equal(suggest(monthly("Nuvem"), ["nuvem"]), null, "já respondida");
});

test("entre duas, vence a que se repete há mais tempo e, no empate, a primeira do alfabeto", () => {
  const older = [...monthly("Zelo"), expense("Zelo", 990, "2026-10-23")];
  assert.equal(suggest([...monthly("Alfa"), ...older])?.name, "Zelo");
  assert.equal(suggest([...monthly("Zelo"), ...monthly("Alfa")])?.name, "Alfa");
});
