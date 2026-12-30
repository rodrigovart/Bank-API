import type pg from "pg";
import { dayIn, monthOf } from "../../domain/calendar.ts";
import { ChoiceError } from "../../domain/choice-error.ts";
import { type TransactionChoices, validTransaction } from "../../domain/choices.ts";
import { nameKey } from "../../domain/names.ts";
import { linkBillPayments } from "./bill-links.ts";
import { changingChoices } from "./database.ts";
import { insertBillIfNew } from "./recurring-bills.ts";
import { openAccount, requireCategory, wasAlreadyAdded } from "./references.ts";
import { STORED_COLUMNS, type StoredTransactionRow, storedTransactionOf } from "./rows.ts";

type Queryable = Pick<pg.PoolClient, "query">;

export function databaseTransactionChoices(pool: pg.Pool, now = () => new Date()): TransactionChoices {
  return {
    async find(id) {
      const row = await findRow(pool, id);
      if (!row) return null;
      const { rows } = await pool.query<{ category_id: string }>(
        "SELECT category_id FROM place_rules WHERE place = $1",
        [nameKey(row.description)],
      );
      return { transaction: storedTransactionOf(row), placeCategoryId: rows[0]?.category_id ?? null };
    },

    async add(transaction) {
      const today = dayIn(now());
      const entry = validTransaction(transaction, today);
      const { id, description, amountCents, direction, categoryId, accountId, day } = entry;
      await changingChoices(pool, async (db) => {
        const fields = {
          description,
          amount_cents: amountCents,
          direction,
          category_id: categoryId,
          account_id: accountId,
          day,
        };
        if (await wasAlreadyAdded(db, "transactions", id, fields)) return;
        await requireCategory(db, categoryId);
        const { isCard, currency } = await openAccount(db, accountId);
        if (isCard && direction === "in") {
          throw new ChoiceError(
            "invalid",
            "Em um cartão não entra dinheiro. Escolha uma conta ou o dinheiro vivo.",
          );
        }
        await db.query(
          `INSERT INTO transactions (id, account_id, day, description, amount_cents, currency, direction, status, category_id)
           VALUES ($1, $2, $3, $4, $5, $6, $7, 'posted', $8)`,
          [id, accountId, day, description, amountCents, currency, direction, categoryId],
        );
        if (entry.repeatsMonthly) {
          await insertBillIfNew(db, { name: description, amountCents, day, categoryId, accountId });
        }
        await linkBillPayments(db, [monthOf(day)]);
      });
    },

    async update(id, { categoryId, countsInTotals, placeRule }) {
      await changingChoices(pool, async (db) => {
        const row = await requireRow(db, id);
        await requireCategory(db, categoryId);
        await db.query(
          // Igual ao que o `purpose` diz não é uma escolha: o lançamento continua acompanhando.
          `UPDATE transactions SET category_id = $2, counts_choice = nullif($3::boolean, purpose = 'regular')
           WHERE id = $1`,
          [id, categoryId, countsInTotals],
        );
        const place = nameKey(row.description);
        if (placeRule === "remove") await db.query("DELETE FROM place_rules WHERE place = $1", [place]);
        if (placeRule === "set") {
          await db.query(
            "INSERT INTO place_rules VALUES ($1, $2) ON CONFLICT (place) DO UPDATE SET category_id = excluded.category_id",
            [place, categoryId],
          );
        }
      });
    },

    async delete(id) {
      await changingChoices(pool, async (db) => {
        const row = await requireRow(db, id);
        if (row.source_id !== null) {
          throw new ChoiceError("conflict", "Só dá para apagar o que você lançou à mão.");
        }
        await db.query("DELETE FROM transactions WHERE id = $1", [id]);
        // Se pagava uma conta fixa, outro lançamento do mês pode ser o pagamento.
        await linkBillPayments(db, [monthOf(row.day)]);
      });
    },
  };
}

async function findRow(db: Queryable, id: string): Promise<StoredTransactionRow | undefined> {
  const { rows } = await db.query<StoredTransactionRow>(
    `SELECT ${STORED_COLUMNS} FROM transactions WHERE id = $1 AND removed_at IS NULL`,
    [id],
  );
  return rows[0];
}

async function requireRow(db: Queryable, id: string): Promise<StoredTransactionRow> {
  const row = await findRow(db, id);
  if (!row) throw new ChoiceError("not_found", "Esse lançamento não existe mais.");
  return row;
}
