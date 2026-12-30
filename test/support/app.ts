import { buildApp } from "../../src/app.ts";
import type { Categories, RecurringBills, TransactionChoices } from "../../src/domain/choices.ts";
import type { BankReader } from "../../src/domain/store.ts";

export const SERVICE_KEY = "chave-falsa-de-teste-com-32-caracteres";

export const fakeReader: BankReader = {
  banks: async () => [],
  transactions: async () => ({ transactions: [], next: null }),
  months: async () => [],
  totals: async () => [],
  bills: async () => [],
};

const nothing = async () => {};
const categories: Categories = {
  all: async () => [],
  add: nothing,
  update: nothing,
  delete: nothing,
  placeRules: async () => [],
};
const transactions: TransactionChoices = {
  find: async () => null,
  add: nothing,
  update: nothing,
  delete: nothing,
};
const recurringBills: RecurringBills = {
  ofMonth: async () => [],
  add: nothing,
  update: nothing,
  delete: nothing,
  setPaid: nothing,
  suggestion: async () => null,
  dismissSuggestion: nothing,
};

const choices = { categories, transactions, recurringBills };

export const testApp = (reader: BankReader = fakeReader, docs = false) =>
  buildApp({ logLevel: "silent", logBodies: false, serviceKey: SERVICE_KEY, docs, reader, ...choices });

/** O servidor com o log ligado, e as linhas que ele escreveu. */
export function loggedApp(logBodies: boolean, reader: BankReader = fakeReader) {
  const lines: string[] = [];
  const app = buildApp({
    logLevel: "info",
    logBodies,
    logStream: { write: (line) => lines.push(line) },
    serviceKey: SERVICE_KEY,
    docs: false,
    reader,
    ...choices,
  });
  return { app, lines };
}
