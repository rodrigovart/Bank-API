import { buildApp } from "../../src/app.ts";
import type { BankReader } from "../../src/domain/store.ts";

export const SERVICE_KEY = "chave-falsa-de-teste-com-32-caracteres";

export const fakeReader: BankReader = {
  banks: async () => [],
  transactions: async () => ({ transactions: [], next: null }),
  bills: async () => [],
};

export const testApp = (reader: BankReader = fakeReader, docs = false) =>
  buildApp({ logLevel: "silent", serviceKey: SERVICE_KEY, docs, reader });
