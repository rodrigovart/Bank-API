import { type BankSource, BankSourceError, type BankSourceFailure } from "./bank.ts";
import { readBank } from "./read-bank.ts";
import type { BankWriter } from "./store.ts";

export type SyncResult = {
  bank: string;
  /** `skipped` é um banco que não podia ser lido agora: os dados anteriores continuam. */
  outcome: "saved" | "skipped" | BankSourceFailure;
};

/** Sincroniza todos os bancos. `null` quando outra sincronização já está em andamento. */
export async function syncBanks(
  source: BankSource,
  writer: BankWriter,
  banks: Iterable<string>,
): Promise<SyncResult[] | null> {
  const results: SyncResult[] = [];
  const ran = await writer.exclusively(async () => {
    for (const bank of banks) results.push({ bank, outcome: await syncBank(source, writer, bank) });
  });
  return ran ? results : null;
}

/** Falha em um banco não impede os outros. Falha ao gravar, sim: ela é nossa e atinge todos. */
async function syncBank(
  source: BankSource,
  writer: BankWriter,
  bank: string,
): Promise<SyncResult["outcome"]> {
  let reading: Awaited<ReturnType<typeof readBank>>;
  try {
    reading = await readBank(source, bank);
  } catch (error) {
    if (error instanceof BankSourceError) return error.reason;
    throw error;
  }
  if (reading.accounts === null) {
    await writer.saveConnection(reading.connection);
    return "skipped";
  }
  await writer.saveReading(reading.connection, reading.accounts);
  return "saved";
}
