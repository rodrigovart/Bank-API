import type { Account, Bill, Transaction } from "../../domain/bank.ts";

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
  source_id: string;
  account_id: string;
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
};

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

export function transactionOf(row: TransactionRow): Transaction {
  const { installment_number: number, installment_total: total } = row;
  return {
    id: row.id,
    accountId: row.account_id,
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
