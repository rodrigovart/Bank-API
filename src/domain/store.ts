import type { Account, Bill, Connection, Day, Month } from "./bank.ts";
import type { StoredTransaction } from "./choices.ts";
import type { AccountReading } from "./read-bank.ts";

/** `removedAt` marca a conta que deixou de vir do banco: o histórico continua, mas o saldo não entra em soma. */
export type StoredAccount = Account & { removedAt: string | null };

export type StoredBank = Connection & {
  /** Quando os dados guardados foram lidos por inteiro pela última vez. */
  syncedAt: string | null;
  accounts: StoredAccount[];
};

export type TransactionFilter = {
  from: Day;
  to: Day;
  accountId: string | null;
  /** Procura no nome do lançamento e no da categoria do gasto, sem ligar para acento nem maiúscula. */
  text?: string | undefined;
};
/** Posição do último lançamento recebido. */
export type TransactionCursor = { day: Day; id: string };
export type TransactionPage = { transactions: StoredTransaction[]; next: TransactionCursor | null };

/** A soma de um mês, separada por tudo o que uma tela agrupa. Só o que entra nas somas. */
export type MonthTotal = {
  month: Month;
  direction: "in" | "out";
  currency: string;
  categoryId: string;
  /** `null` é dinheiro vivo. */
  accountId: string | null;
  amountCents: number;
};

/** O que as rotas leem. */
export interface BankReader {
  banks(): Promise<StoredBank[]>;
  transactions(
    filter: TransactionFilter,
    after: TransactionCursor | null,
    limit: number,
  ): Promise<TransactionPage>;
  /** Os que têm lançamento, do mais novo ao mais antigo. */
  months(): Promise<Month[]>;
  /** As somas de cada mês, com os dois incluídos. */
  totals(from: Month, to: Month): Promise<MonthTotal[]>;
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
