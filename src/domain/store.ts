import type { Account, Bill, Connection, Day, Transaction } from "./bank.ts";
import type { AccountReading } from "./read-bank.ts";

/** `removedAt` marca a conta que deixou de vir do banco: o histórico continua, mas o saldo não entra em soma. */
export type StoredAccount = Account & { removedAt: string | null };

export type StoredBank = Connection & {
  /** Quando os dados guardados foram lidos por inteiro pela última vez. */
  syncedAt: string | null;
  accounts: StoredAccount[];
};

export type TransactionFilter = { from: Day; to: Day; accountId: string | null };
/** Posição do último lançamento recebido. */
export type TransactionCursor = { day: Day; id: string };
export type TransactionPage = { transactions: Transaction[]; next: TransactionCursor | null };

/** O que as rotas leem. */
export interface BankReader {
  banks(): Promise<StoredBank[]>;
  transactions(
    filter: TransactionFilter,
    after: TransactionCursor | null,
    limit: number,
  ): Promise<TransactionPage>;
  /** `null` quando o cartão não existe. */
  bills(cardId: string): Promise<Bill[] | null>;
}

/** O que a sincronização grava. */
export interface BankWriter {
  /** Atualiza só a situação. Contas e lançamentos ficam como estavam. */
  saveConnection(connection: Connection): Promise<void>;
  /** Grava a leitura inteira ou nada. */
  saveReading(connection: Connection, accounts: AccountReading[]): Promise<void>;
  /** Roda `work` se nenhuma outra sincronização estiver em andamento. Devolve se rodou. */
  exclusively(work: () => Promise<void>): Promise<boolean>;
}
