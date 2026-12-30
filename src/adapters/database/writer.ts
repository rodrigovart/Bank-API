import type pg from "pg";
import type { Account, Connection, Purpose } from "../../domain/bank.ts";
import { type Movement, unmarkedBillPayments } from "../../domain/bill-payments.ts";
import { monthOf } from "../../domain/calendar.ts";
import { accountLook, billLook, match, transactionLook, vanished } from "../../domain/match.ts";
import type { AccountReading } from "../../domain/read-bank.ts";
import type { BankWriter } from "../../domain/store.ts";
import { linkBillPayments } from "./bill-links.ts";
import { categoryByPlace } from "./category-by-place.ts";
import { changingChoices, LOCKS } from "./database.ts";
import {
  type AccountRow,
  accountOf,
  type BillRow,
  billOf,
  type TransactionRow,
  transactionOf,
} from "./rows.ts";

export function databaseWriter(pool: pg.Pool): BankWriter {
  return {
    async saveConnection(connection) {
      await upsertBank(pool, connection);
    },

    async saveReading(connection, readings) {
      await changingChoices(pool, async (client) => {
        await upsertBank(client, connection);
        const ids = await saveAccounts(
          client,
          connection.bank,
          readings.map(({ account }) => account),
        );
        const categoryOf = await categoryByPlace(client);
        for (const [index, reading] of readings.entries()) {
          const accountId = ids[index];
          if (accountId === undefined) throw new Error("Conta gravada sem identificador.");
          await saveBills(client, accountId, reading);
          await saveTransactions(client, accountId, reading, categoryOf);
        }
        await updatePurposes(client);
        const months = readings.flatMap(({ transactions }) => transactions.map(({ day }) => monthOf(day)));
        await linkBillPayments(client, months);
        await client.query("UPDATE banks SET synced_at = now() WHERE bank = $1", [connection.bank]);
      });
    },

    async exclusively(work) {
      // A trava é da conexão: se o processo morrer, o PostgreSQL a solta sozinho.
      const client = await pool.connect();
      let broken = true;
      try {
        const { rows } = await client.query<{ ok: boolean }>("SELECT pg_try_advisory_lock($1) AS ok", [
          LOCKS.sync,
        ]);
        if (!rows[0]?.ok) {
          broken = false;
          return false;
        }
        try {
          await work();
        } finally {
          await client.query("SELECT pg_advisory_unlock($1)", [LOCKS.sync]);
          broken = false;
        }
        return true;
      } finally {
        // Sem a certeza de que soltou a trava, fecha a conexão em vez de devolvê-la ao pool.
        client.release(broken);
      }
    },
  };
}

type Queryable = Pick<pg.PoolClient, "query">;

async function upsertBank(db: Queryable, { bank, state, lastUpdatedAt }: Connection): Promise<void> {
  await db.query(
    `INSERT INTO banks (bank, state, last_updated_at) VALUES ($1, $2, $3)
     ON CONFLICT (bank) DO UPDATE SET state = excluded.state, last_updated_at = excluded.last_updated_at`,
    [bank, state, lastUpdatedAt],
  );
}

/** Devolve o nosso `id` de cada conta, na ordem recebida. Conta que não veio é marcada, e não apagada. */
async function saveAccounts(db: Queryable, bank: string, accounts: Account[]): Promise<string[]> {
  const { rows } = await db.query<AccountRow>("SELECT * FROM accounts WHERE bank = $1", [bank]);
  const stored = rows.map((row) => ({ ...accountOf(row), sourceId: row.source_id }));
  const { items } = match<Account>(stored, accounts, accountLook);

  const ids: string[] = [];
  for (const { incoming, storedId } of items) {
    const card = incoming.kind === "credit_card" ? incoming : null;
    const values = [
      storedId,
      incoming.id,
      bank,
      incoming.kind,
      incoming.name,
      incoming.currency,
      incoming.kind === "credit_card" ? null : incoming.balanceCents,
      card?.limitCents ?? null,
      card?.usedLimitCents ?? null,
    ];
    const saved = await db.query<{ id: string }>(
      `INSERT INTO accounts (id, source_id, bank, kind, name, currency, balance_cents, limit_cents, used_limit_cents)
       VALUES (coalesce($1::uuid, gen_random_uuid()), $2, $3, $4, $5, $6, $7, $8, $9)
       ON CONFLICT (id) DO UPDATE SET source_id = excluded.source_id, kind = excluded.kind, name = excluded.name,
         currency = excluded.currency, balance_cents = excluded.balance_cents, limit_cents = excluded.limit_cents,
         used_limit_cents = excluded.used_limit_cents, removed_at = NULL
       RETURNING id`,
      values,
    );
    ids.push(...saved.rows.map(({ id }) => id));
  }
  // Leitura sem conta nenhuma não prova que todas sumiram.
  if (ids.length > 0) {
    await db.query(
      "UPDATE accounts SET removed_at = now() WHERE bank = $1 AND removed_at IS NULL AND id <> ALL($2::uuid[])",
      [bank, ids],
    );
  }
  return ids;
}

async function saveBills(db: Queryable, accountId: string, { bills }: AccountReading): Promise<void> {
  const { rows } = await db.query<BillRow>("SELECT * FROM bills WHERE account_id = $1", [accountId]);
  const stored = rows.map((row) => ({ ...billOf(row), sourceId: row.source_id }));
  const { items } = match(stored, bills, billLook);
  const lines = items.map(({ incoming, storedId }) => ({
    id: storedId,
    source_id: incoming.id,
    due_day: incoming.dueDay,
    closing_day: incoming.closingDay,
    total_cents: incoming.totalCents,
    minimum_payment_cents: incoming.minimumPaymentCents,
    currency: incoming.currency,
  }));
  await db.query(
    `INSERT INTO bills (id, source_id, account_id, due_day, closing_day, total_cents, minimum_payment_cents, currency)
     SELECT coalesce(id, gen_random_uuid()), source_id, $1, due_day, closing_day, total_cents, minimum_payment_cents,
       currency
     FROM jsonb_to_recordset($2::jsonb) AS line (id uuid, source_id text, due_day date, closing_day date,
       total_cents bigint, minimum_payment_cents bigint, currency text)
     ON CONFLICT (id) DO UPDATE SET source_id = excluded.source_id, due_day = excluded.due_day,
       closing_day = excluded.closing_day, total_cents = excluded.total_cents,
       minimum_payment_cents = excluded.minimum_payment_cents, currency = excluded.currency`,
    [accountId, JSON.stringify(lines)],
  );
}

async function saveTransactions(
  db: Queryable,
  accountId: string,
  { transactions }: AccountReading,
  categoryOf: (description: string) => string,
): Promise<void> {
  // Os sumidos entram na comparação: se voltarem, até com outro identificador, são os mesmos.
  // O que a pessoa lançou à mão não veio do banco, e não some por faltar na leitura.
  const { rows } = await db.query<TransactionRow & { source_id: string }>(
    "SELECT * FROM transactions WHERE account_id = $1 AND source_id IS NOT NULL ORDER BY removed_at NULLS FIRST, id",
    [accountId],
  );
  const stored = rows.map((row) => ({ ...transactionOf(row), accountId, sourceId: row.source_id }));
  const { items, missing } = match(stored, transactions, transactionLook);
  const lines = items.map(({ incoming, storedId }) => ({
    id: storedId,
    source_id: incoming.id,
    day: incoming.day,
    description: incoming.description,
    amount_cents: incoming.amountCents,
    currency: incoming.currency,
    direction: incoming.direction,
    status: incoming.status,
    source_purpose: incoming.purpose,
    installment_number: incoming.installment?.number ?? null,
    installment_total: incoming.installment?.total ?? null,
    bill_source_id: incoming.billId,
    bill_month: incoming.billMonth,
    category_id: categoryOf(incoming.description),
  }));
  // O `category_id` só vale para o lançamento novo: o que a pessoa escolheu depois fica.
  await db.query(
    `INSERT INTO transactions (id, source_id, account_id, day, description, amount_cents, currency, direction, status,
       installment_number, installment_total, bill_id, bill_month, source_purpose, category_id)
     SELECT coalesce(line.id, gen_random_uuid()), line.source_id, $1, day, description, amount_cents, line.currency,
       direction, status, installment_number, installment_total, bills.id, bill_month, source_purpose, category_id
     FROM jsonb_to_recordset($2::jsonb) AS line (id uuid, source_id text, day date, description text,
       amount_cents bigint, currency text, direction text, status text, installment_number integer,
       installment_total integer, bill_source_id text, bill_month text,
       source_purpose text, category_id text)
     LEFT JOIN bills ON bills.account_id = $1 AND bills.source_id = line.bill_source_id
     ON CONFLICT (id) DO UPDATE SET source_id = excluded.source_id, day = excluded.day,
       description = excluded.description, amount_cents = excluded.amount_cents, currency = excluded.currency,
       direction = excluded.direction, status = excluded.status, installment_number = excluded.installment_number,
       installment_total = excluded.installment_total, bill_id = excluded.bill_id,
       bill_month = excluded.bill_month, source_purpose = excluded.source_purpose, removed_at = NULL`,
    [accountId, JSON.stringify(lines)],
  );
  await db.query(
    "UPDATE transactions SET removed_at = now() WHERE id = ANY($1::uuid[]) AND removed_at IS NULL",
    [vanished(missing, transactions).map(({ id }) => id)],
  );
}

/** Olha todos os bancos, e não só o que acabou de ser lido: a fatura de um costuma ser paga pela conta de outro. */
async function updatePurposes(db: Queryable): Promise<void> {
  const { rows } = await db.query<TransactionRow & { source_purpose: Purpose; is_card: boolean }>(
    `SELECT transactions.*, kind = 'credit_card' AS is_card
     FROM transactions JOIN accounts ON accounts.id = account_id WHERE transactions.removed_at IS NULL
       AND transactions.source_id IS NOT NULL
     ORDER BY day, transactions.id`,
  );
  const movements: Movement[] = rows.map((row) => ({
    ...transactionOf(row),
    purpose: row.source_purpose,
    isCard: row.is_card,
  }));
  await db.query(
    `UPDATE transactions SET purpose = concluded.purpose
     FROM (SELECT id, CASE WHEN id = ANY($1::uuid[]) THEN 'card_bill' ELSE source_purpose END AS purpose
           FROM transactions WHERE source_id IS NOT NULL) AS concluded
     WHERE concluded.id = transactions.id AND concluded.purpose <> transactions.purpose`,
    [[...unmarkedBillPayments(movements)]],
  );
}
