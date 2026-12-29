import type pg from "pg";
import type { Connection } from "../../domain/bank.ts";
import type { BankReader } from "../../domain/store.ts";
import {
  type AccountRow,
  accountOf,
  type BillRow,
  billOf,
  type TransactionRow,
  transactionOf,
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

    async transactions({ from, to, accountId }, after, limit) {
      // Um a mais diz se existe próxima página sem contar tudo.
      const { rows } = await pool.query<TransactionRow>(
        `SELECT * FROM transactions
         WHERE removed_at IS NULL AND day BETWEEN $1 AND $2 AND ($3::uuid IS NULL OR account_id = $3)
           AND ($4::date IS NULL OR (day, id) < ($4::date, $5::uuid))
         ORDER BY day DESC, id DESC LIMIT $6`,
        [from, to, accountId, after?.day ?? null, after?.id ?? null, limit + 1],
      );
      const transactions = rows.slice(0, limit).map(transactionOf);
      const last = transactions.at(-1);
      return { transactions, next: rows.length > limit && last ? { day: last.day, id: last.id } : null };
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
