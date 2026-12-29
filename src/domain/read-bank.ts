import type { Account, BankSource, Bill, Connection, Transaction } from "./bank.ts";

export type AccountReading = { account: Account; transactions: Transaction[]; bills: Bill[] };

export type BankReading = {
  connection: Connection;
  /** `null` quando não dá para confiar na leitura: quem guarda mantém o que já tem. */
  accounts: AccountReading[] | null;
};

const isReadable = ({ state }: Connection) => state === "connected" || state === "outdated";

/**
 * Lê tudo o que um banco tem.
 *
 * Autorização vencida faz as listas voltarem vazias, sem erro. Por isso a situação é conferida antes e
 * depois: se ela mudar no meio, a leitura é descartada em vez de parecer que o usuário não tem nada.
 */
export async function readBank(source: BankSource, bank: string): Promise<BankReading> {
  const before = await source.connection(bank);
  if (!isReadable(before)) return { connection: before, accounts: null };

  const accounts: AccountReading[] = [];
  for (const account of await source.accounts(bank)) {
    const transactions = await source.transactions(account.id);
    const bills = account.kind === "credit_card" ? await source.bills(account.id) : [];
    accounts.push({ account, transactions, bills });
  }

  const after = await source.connection(bank);
  const changed = after.state !== before.state || after.lastUpdatedAt !== before.lastUpdatedAt;
  return { connection: after, accounts: changed ? null : accounts };
}
