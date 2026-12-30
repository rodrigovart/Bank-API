import { randomUUID } from "node:crypto";
import type pg from "pg";
import type { Day } from "../../domain/bank.ts";
import { dayIn, monthOf } from "../../domain/calendar.ts";
import { ChoiceError } from "../../domain/choice-error.ts";
import {
  type BillPayment,
  type MonthBill,
  type RecurringBill,
  type RecurringBills,
  validBill,
} from "../../domain/choices.ts";
import { nameKey } from "../../domain/names.ts";
import { suggestBill } from "../../domain/recurring-bills.ts";
import { billLinker, expensesSince, linkBillPayments, payableBills, saveLinks } from "./bill-links.ts";
import { changingChoices } from "./database.ts";
import { openAccount, requireCategory, wasAlreadyAdded } from "./references.ts";

type Queryable = Pick<pg.PoolClient, "query">;

export function databaseRecurringBills(pool: pg.Pool, now = () => new Date()): RecurringBills {
  return {
    async ofMonth(month) {
      const { rows } = await pool.query<Omit<MonthBill, "payment"> & { payment: BillPayment | null }>(
        `SELECT recurring_bills.id, recurring_bills.name, recurring_bills.amount_cents AS "amountCents",
           amount_varies AS "amountVaries", day_of_month AS "dayOfMonth", recurring_bills.category_id AS "categoryId",
           recurring_bills.account_id AS "accountId", coalesce(accounts.currency, 'BRL') AS currency, payment
         FROM recurring_bills LEFT JOIN accounts ON accounts.id = recurring_bills.account_id
         LEFT JOIN LATERAL (
           SELECT jsonb_build_object('transactionId', id, 'day', day, 'amountCents', amount_cents,
             'currency', transactions.currency) AS payment
           FROM transactions
           WHERE recurring_bill_id = recurring_bills.id AND removed_at IS NULL
             AND day >= ($1 || '-01')::date AND day < ($1 || '-01')::date + interval '1 month'
           ORDER BY day, id LIMIT 1
         ) AS paid ON true
         ORDER BY day_of_month, recurring_bills.key`,
        [month],
      );
      return rows;
    },

    async add(bill) {
      const valid = validBill(bill);
      await changingChoices(pool, async (db) => {
        const fields = {
          name: valid.name,
          amount_varies: valid.amountVaries,
          day_of_month: valid.dayOfMonth,
          category_id: valid.categoryId,
          account_id: valid.accountId,
          // O valor que varia muda sozinho quando a conta encontra o último pagamento.
          ...(!valid.amountVaries && { amount_cents: valid.amountCents }),
        };
        if (await wasAlreadyAdded(db, "recurring_bills", bill.id, fields)) return;
        await requireValidReferences(db, valid);
        await insertBill(db, valid);
        await linkBillPayments(db, [monthOf(dayIn(now()))]);
      });
    },

    async update(bill) {
      const valid = validBill(bill);
      await changingChoices(pool, async (db) => {
        await requireBill(db, bill.id);
        const { currency } = await requireValidReferences(db, valid);
        await db.query(
          `UPDATE recurring_bills SET name = $2, key = $3, amount_cents = $4, amount_varies = $5, day_of_month = $6,
             category_id = $7, account_id = $8 WHERE id = $1`,
          columnsOf(valid),
        );
        const month = monthOf(dayIn(now()));
        // O que o app lançou neste mês acompanha a conta. O que veio do banco não muda.
        await db.query(
          `UPDATE transactions SET description = $2, amount_cents = $3, category_id = $4, account_id = $5, currency = $6
           WHERE recurring_bill_id = $1 AND is_bill_placeholder AND day >= $7`,
          [
            bill.id,
            valid.name,
            valid.amountCents,
            valid.categoryId,
            valid.accountId,
            currency,
            `${month}-01`,
          ],
        );
        await linkBillPayments(db, [month]);
      });
    },

    async delete(id) {
      await changingChoices(pool, async (db) => {
        const { key } = await requireBill(db, id);
        await db.query(
          `UPDATE transactions SET recurring_bill_id = NULL, is_bill_placeholder = false WHERE recurring_bill_id = $1`,
          [id],
        );
        await db.query("DELETE FROM recurring_bills WHERE id = $1", [id]);
        // Quem apaga já respondeu: sem isto, o app perguntaria em seguida se ela é uma conta fixa.
        await dismiss(db, key);
      });
    },

    async setPaid(id, isPaid) {
      const today = dayIn(now());
      const month = monthOf(today);
      await changingChoices(pool, async (db) => {
        const bill = await requireBill(db, id);
        const linker = await billLinker(db, [month]);
        if (!linker) return;
        if (!isPaid) linker.markUnpaid(bill, month);
        else if (!linker.markPaid(bill, month)) await insertPlaceholder(db, id, today);
        await saveLinks(db, linker.changes);
      });
    },

    async suggestion() {
      const today = dayIn(now());
      // Um ano basta para reconhecer uma repetição, e a leitura não cresce com o histórico.
      const yearAgo = `${Number(today.slice(0, 4)) - 1}${today.slice(4, 7)}-01`;
      const [expenses, { rows }] = await Promise.all([
        expensesSince(pool, yearAgo, true),
        pool.query<{ key: string }>(
          "SELECT key FROM recurring_bills UNION SELECT place FROM dismissed_places",
        ),
      ]);
      return suggestBill(expenses, new Set(rows.map(({ key }) => key)), today);
    },

    async dismissSuggestion(name) {
      await dismiss(pool, nameKey(name));
    },
  };
}

/** Um lançamento que "repete todo mês" cria a conta. Se ela já existe, ele é só mais um pagamento. */
export async function insertBillIfNew(
  db: Queryable,
  { day, ...bill }: Omit<RecurringBill, "id" | "amountVaries" | "dayOfMonth"> & { day: Day },
): Promise<void> {
  const { rowCount } = await db.query("SELECT 1 FROM recurring_bills WHERE key = $1", [nameKey(bill.name)]);
  if (rowCount !== 0) return;
  await insertBill(db, { ...bill, id: randomUUID(), amountVaries: false, dayOfMonth: Number(day.slice(8)) });
}

async function insertBill(db: Queryable, bill: RecurringBill): Promise<void> {
  await db.query(
    `INSERT INTO recurring_bills (id, name, key, amount_cents, amount_varies, day_of_month, category_id, account_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
    columnsOf(bill),
  );
  await db.query("DELETE FROM dismissed_places WHERE place = $1", [nameKey(bill.name)]);
}

const columnsOf = (bill: RecurringBill) => [
  bill.id,
  bill.name,
  nameKey(bill.name),
  bill.amountCents,
  bill.amountVaries,
  bill.dayOfMonth,
  bill.categoryId,
  bill.accountId,
];

async function insertPlaceholder(db: Queryable, billId: string, today: Day): Promise<void> {
  // Em uma conta que saiu, o lançamento do banco viria por outra e não tomaria o lugar deste: contaria duas vezes.
  const { rowCount } = await db.query(
    `INSERT INTO transactions (id, account_id, day, description, amount_cents, currency, direction, status, category_id,
       recurring_bill_id, is_bill_placeholder)
     SELECT gen_random_uuid(), account_id, $2, recurring_bills.name, amount_cents, coalesce(currency, 'BRL'), 'out',
       'posted', category_id, recurring_bills.id, true
     FROM recurring_bills LEFT JOIN accounts ON accounts.id = account_id
     WHERE recurring_bills.id = $1 AND accounts.removed_at IS NULL`,
    [billId, today],
  );
  if (rowCount === 0) {
    throw new ChoiceError(
      "conflict",
      "A conta de onde ela sai não está mais no app. Escolha outra antes de marcar como paga.",
    );
  }
}

async function dismiss(db: Queryable, place: string): Promise<void> {
  await db.query("INSERT INTO dismissed_places VALUES ($1) ON CONFLICT DO NOTHING", [place]);
}

async function requireBill(db: Queryable, id: string) {
  const [bill] = await payableBills(db, id);
  if (!bill) throw new ChoiceError("not_found", "Essa conta fixa não existe mais.");
  return bill;
}

async function requireValidReferences(db: Queryable, bill: RecurringBill): Promise<{ currency: string }> {
  await requireCategory(db, bill.categoryId);
  const account = await openAccount(db, bill.accountId);
  const { rowCount } = await db.query("SELECT 1 FROM recurring_bills WHERE key = $1 AND id <> $2", [
    nameKey(bill.name),
    bill.id,
  ]);
  if (rowCount !== 0) throw new ChoiceError("conflict", "Já existe uma conta fixa com esse nome.");
  return account;
}
