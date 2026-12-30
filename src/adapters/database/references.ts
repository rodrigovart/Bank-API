import type pg from "pg";
import { ChoiceError } from "../../domain/choice-error.ts";
import { CASH_CURRENCY } from "../../domain/choices.ts";

type Queryable = Pick<pg.PoolClient, "query">;

export async function requireCategory(db: Queryable, id: string): Promise<void> {
  const { rowCount } = await db.query("SELECT 1 FROM categories WHERE id = $1", [id]);
  if (rowCount === 0) throw new ChoiceError("not_found", "Essa categoria não existe mais.");
}

/** Conta que deixou de vir do banco guarda o histórico, mas não recebe nada novo. `null` é dinheiro vivo. */
export async function openAccount(
  db: Queryable,
  id: string | null,
): Promise<{ isCard: boolean; currency: string }> {
  if (id === null) return { isCard: false, currency: CASH_CURRENCY };
  const { rows } = await db.query<{ isCard: boolean; currency: string }>(
    `SELECT kind = 'credit_card' AS "isCard", currency FROM accounts WHERE id = $1 AND removed_at IS NULL`,
    [id],
  );
  if (!rows[0]) throw new ChoiceError("not_found", "Essa conta não está mais no app.");
  return rows[0];
}
