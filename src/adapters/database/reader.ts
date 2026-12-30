import type pg from "pg";
import type { Connection, Month } from "../../domain/bank.ts";
import { nameKey } from "../../domain/names.ts";
import type { BankReader, MonthTotal } from "../../domain/store.ts";
import {
  type AccountRow,
  accountOf,
  type BillRow,
  billOf,
  COUNTS_IN_TOTALS,
  nameKeyOf,
  STORED_COLUMNS,
  type StoredTransactionRow,
  storedTransactionOf,
} from "./rows.ts";

type BankRow = {
  bank: string;
  state: Connection["state"];
  last_updated_at: string | null;
  synced_at: string | null;
  accounts: AccountRow[];
};

export function databaseReader(pool: pg.Pool): BankReader {
  return {
    async banks() {
      // Uma consulta só, para a situação e as contas serem do mesmo momento.
      const { rows } = await pool.query<BankRow>(
        `SELECT banks.*, coalesce(jsonb_agg(to_jsonb(accounts) ORDER BY accounts.kind, accounts.name, accounts.id)
           FILTER (WHERE accounts.id IS NOT NULL), '[]') AS accounts
         FROM banks LEFT JOIN accounts USING (bank) GROUP BY banks.bank ORDER BY banks.bank`,
      );
      return rows.map((row) => ({
        bank: row.bank,
        state: row.state,
        lastUpdatedAt: row.last_updated_at,
        syncedAt: row.synced_at,
        accounts: row.accounts.map((account) => ({
          ...accountOf(account),
          // Dentro do JSON a data não passa pelo conversor da conexão.
          removedAt: account.removed_at && new Date(account.removed_at).toISOString(),
        })),
      }));
    },

    async transactions({ from, to, accountId, text }, after, limit) {
      // Um a mais diz se existe próxima página sem contar tudo.
      const { rows } = await pool.query<StoredTransactionRow>(
        `SELECT ${STORED_COLUMNS} FROM transactions
         WHERE removed_at IS NULL AND day BETWEEN $1 AND $2 AND ($3::uuid IS NULL OR account_id = $3)
           AND ($4::date IS NULL OR (day, id) < ($4::date, $5::uuid))
           AND ($7::text IS NULL OR strpos(${nameKeyOf("description")}, $7) > 0 OR (
             direction = 'out' AND ${COUNTS_IN_TOTALS}
             AND category_id IN (SELECT id FROM categories WHERE strpos(key, $7) > 0)
           ))
         ORDER BY day DESC, id DESC LIMIT $6`,
        [
          from,
          to,
          accountId,
          after?.day ?? null,
          after?.id ?? null,
          limit + 1,
          text === undefined ? null : nameKey(text),
        ],
      );
      const transactions = rows.slice(0, limit).map(storedTransactionOf);
      const last = transactions.at(-1);
      return { transactions, next: rows.length > limit && last ? { day: last.day, id: last.id } : null };
    },

    async months() {
      const { rows } = await pool.query<{ month: Month }>(
        `SELECT DISTINCT to_char(day, 'YYYY-MM') AS month FROM transactions
         WHERE removed_at IS NULL ORDER BY month DESC`,
      );
      return rows.map(({ month }) => month);
    },

    async totals(from, to) {
      const { rows } = await pool.query<MonthTotal>(
        `SELECT to_char(day, 'YYYY-MM') AS month, direction, currency, category_id AS "categoryId",
           account_id AS "accountId", sum(amount_cents)::bigint AS "amountCents"
         FROM transactions
         WHERE removed_at IS NULL AND ${COUNTS_IN_TOTALS}
           AND day >= ($1 || '-01')::date AND day < ($2 || '-01')::date + interval '1 month'
         GROUP BY 1, 2, 3, 4, 5 ORDER BY 1, 2, 3, 4, 5`,
        [from, to],
      );
      return rows;
    },

    async bills(cardId) {
      const card = await pool.query("SELECT 1 FROM accounts WHERE id = $1 AND kind = 'credit_card'", [
        cardId,
      ]);
      if (card.rowCount === 0) return null;
      const { rows } = await pool.query<BillRow>(
        "SELECT * FROM bills WHERE account_id = $1 ORDER BY due_day DESC, id",
        [cardId],
      );
      return rows.map(billOf);
    },
  };
}
