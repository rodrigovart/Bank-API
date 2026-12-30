import type { Account, Bill, Transaction } from "../../domain/bank.ts";
import type { StoredTransaction } from "../../domain/choices.ts";

export type AccountRow = {
  id: string;
  source_id: string;
  bank: string;
  kind: Account["kind"];
  name: string;
  currency: string;
  balance_cents: number | null;
  limit_cents: number | null;
  used_limit_cents: number | null;
  removed_at: string | null;
};

export type TransactionRow = {
  id: string;
  /** Vazio no que foi lançado à mão. */
  source_id: string | null;
  /** Vazio no dinheiro vivo. */
  account_id: string | null;
  day: string;
  description: string;
  amount_cents: number;
  currency: string;
  direction: Transaction["direction"];
  status: Transaction["status"];
  purpose: Transaction["purpose"];
  installment_number: number | null;
  installment_total: number | null;
  bill_id: string | null;
  bill_month: string | null;
  category_id: string;
  counts_choice: boolean | null;
  recurring_bill_id: string | null;
};

/** Se o lançamento entra nas somas, em SQL. Só está escrito aqui. */
export const COUNTS_IN_TOTALS = "coalesce(counts_choice, purpose = 'regular')";
/** O mesmo que `nameKey`, em SQL: a busca não traz o histórico inteiro para comparar aqui. */
export const nameKeyOf = (column: string): string =>
  `lower(regexp_replace(regexp_replace(normalize(${column}, NFD), '[\\u0300-\\u036f]', '', 'g'), '\\s+', ' ', 'g'))`;
/** Para ler um lançamento com `storedTransactionOf`. */
export const STORED_COLUMNS = `transactions.*, ${COUNTS_IN_TOTALS} AS counts_in_totals`;
export type StoredTransactionRow = TransactionRow & { counts_in_totals: boolean };

export type BillRow = {
  id: string;
  source_id: string;
  due_day: string;
  closing_day: string | null;
  total_cents: number;
  minimum_payment_cents: number | null;
  currency: string;
};

export function accountOf(row: AccountRow): Account {
  const { id, kind, name, currency } = row;
  if (kind === "credit_card") {
    return { id, kind, name, currency, limitCents: row.limit_cents, usedLimitCents: row.used_limit_cents };
  }
  // A tabela garante o saldo de toda conta que não é cartão.
  if (row.balance_cents === null) throw new Error("Conta sem saldo no banco de dados.");
  return { id, kind, name, currency, balanceCents: row.balance_cents };
}

export function storedTransactionOf(row: StoredTransactionRow): StoredTransaction {
  return {
    ...transactionOf(row),
    accountId: row.account_id,
    categoryId: row.category_id,
    countsInTotals: row.counts_in_totals,
    recurringBillId: row.recurring_bill_id,
    isManual: row.source_id === null,
  };
}

/** Só o que veio do banco. O resto vem de `storedTransactionOf`. */
export function transactionOf(row: TransactionRow): Omit<Transaction, "accountId"> {
  const { installment_number: number, installment_total: total } = row;
  return {
    id: row.id,
    day: row.day,
    description: row.description,
    amountCents: row.amount_cents,
    currency: row.currency,
    direction: row.direction,
    status: row.status,
    purpose: row.purpose,
    installment: number === null || total === null ? null : { number, total },
    billId: row.bill_id,
    billMonth: row.bill_month,
  };
}

export function billOf(row: BillRow): Bill {
  return {
    id: row.id,
    dueDay: row.due_day,
    closingDay: row.closing_day,
    totalCents: row.total_cents,
    minimumPaymentCents: row.minimum_payment_cents,
    currency: row.currency,
  };
}
