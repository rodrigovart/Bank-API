import type pg from "pg";
import type { Day, Month } from "../../domain/bank.ts";
import { CASH_CURRENCY } from "../../domain/choices.ts";
import {
  BillLinker,
  type Expense,
  type LinkChanges,
  type PayableBill,
} from "../../domain/recurring-bills.ts";
import { COUNTS_IN_TOTALS } from "./rows.ts";

type Queryable = Pick<pg.PoolClient, "query">;

/** Liga as contas fixas aos gastos destes meses. Precisa rodar dentro de `changingChoices`. */
export async function linkBillPayments(db: Queryable, months: Month[]): Promise<void> {
  const linker = await billLinker(db, months);
  if (!linker) return;
  linker.link(months);
  await saveLinks(db, linker.changes);
}

/** `null` quando não há o que ligar. */
export async function billLinker(db: Queryable, months: Month[]): Promise<BillLinker | null> {
  const first = months.reduce<Month | null>(
    (min, month) => (min === null || month < min ? month : min),
    null,
  );
  const bills = await payableBills(db);
  if (first === null || bills.length === 0) return null;
  return new BillLinker(bills, await expensesSince(db, `${first}-01`));
}

/** Com `id`, só a dela. */
export async function payableBills(db: Queryable, id: string | null = null): Promise<PayableBill[]> {
  const { rows } = await db.query<PayableBill>(
    `SELECT recurring_bills.id, key, amount_cents AS "amountCents", amount_varies AS "amountVaries",
       account_id AS "accountId", coalesce(currency, $2) AS currency
     FROM recurring_bills LEFT JOIN accounts ON accounts.id = account_id
     WHERE $1::uuid IS NULL OR recurring_bills.id = $1 ORDER BY day_of_month, key`,
    [id, CASH_CURRENCY],
  );
  return rows;
}

/** Com `fromOpenAccounts`, só o que pode virar uma conta fixa: a conta ainda existe e a moeda é a dela. */
export async function expensesSince(db: Queryable, day: Day, fromOpenAccounts = false): Promise<Expense[]> {
  const { rows } = await db.query<Expense>(
    `SELECT transactions.id, day, description, amount_cents AS "amountCents", transactions.currency,
       account_id AS "accountId", category_id AS "categoryId", ${COUNTS_IN_TOTALS} AS "countsInTotals",
       installment_number IS NOT NULL AS "isInstallment", recurring_bill_id AS "recurringBillId",
       is_bill_placeholder AS "isPlaceholder"
     FROM transactions LEFT JOIN accounts ON accounts.id = account_id
     WHERE transactions.removed_at IS NULL AND direction = 'out' AND day >= $1
       AND (NOT $2 OR (accounts.removed_at IS NULL AND transactions.currency = coalesce(accounts.currency, $3)))`,
    [day, fromOpenAccounts, CASH_CURRENCY],
  );
  return rows;
}

export async function saveLinks(db: Queryable, { links, replaced, amounts }: LinkChanges): Promise<void> {
  if (links.size > 0) {
    await db.query(
      `UPDATE transactions SET recurring_bill_id = line.bill
       FROM unnest($1::uuid[], $2::uuid[]) AS line (id, bill) WHERE line.id = transactions.id`,
      [[...links.keys()], [...links.values()]],
    );
  }
  if (replaced.size > 0) {
    await db.query("DELETE FROM transactions WHERE id = ANY($1::uuid[]) AND is_bill_placeholder", [
      [...replaced],
    ]);
  }
  if (amounts.size > 0) {
    await db.query(
      `UPDATE recurring_bills SET amount_cents = line.amount
       FROM unnest($1::uuid[], $2::bigint[]) AS line (id, amount) WHERE line.id = recurring_bills.id`,
      [[...amounts.keys()], [...amounts.values()]],
    );
  }
}
