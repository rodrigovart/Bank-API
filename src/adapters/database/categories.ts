import type pg from "pg";
import { ChoiceError } from "../../domain/choice-error.ts";
import { type Categories, type Category, OTHER_CATEGORY, validCategory } from "../../domain/choices.ts";
import { nameKey } from "../../domain/names.ts";
import { changingChoices } from "./database.ts";
import { requireCategory } from "./references.ts";

type Queryable = Pick<pg.PoolClient, "query">;

export function databaseCategories(pool: pg.Pool): Categories {
  return {
    async all() {
      const { rows } = await pool.query<Category & { transactionCount: number }>(
        `SELECT id, name, symbol, monthly_limit_cents AS "monthlyLimitCents",
           (SELECT count(*) FROM transactions WHERE category_id = categories.id AND removed_at IS NULL)
             AS "transactionCount"
         FROM categories ORDER BY position, id`,
      );
      return rows;
    },

    async add(category) {
      const { id, name, symbol, monthlyLimitCents } = validCategory(category);
      await changingChoices(pool, async (db) => {
        const { rowCount } = await db.query("SELECT 1 FROM categories WHERE id = $1", [id]);
        // O mesmo pedido outra vez, porque a resposta do primeiro se perdeu.
        if (rowCount !== 0) return;
        await requireFreeName(db, id, name);
        await db.query(
          `INSERT INTO categories (id, name, key, symbol, monthly_limit_cents, position)
           SELECT $1, $2, $3, $4, $5, coalesce(max(position), -1) + 1 FROM categories`,
          [id, name, nameKey(name), symbol, monthlyLimitCents],
        );
      });
    },

    async update(category) {
      const { id, name, symbol, monthlyLimitCents } = validCategory(category);
      await changingChoices(pool, async (db) => {
        await requireCategory(db, id);
        await requireFreeName(db, id, name);
        await db.query(
          "UPDATE categories SET name = $2, key = $3, symbol = $4, monthly_limit_cents = $5 WHERE id = $1",
          [id, name, nameKey(name), symbol, monthlyLimitCents],
        );
      });
    },

    async delete(id, destinationId) {
      if (id === OTHER_CATEGORY) throw new ChoiceError("conflict", "Essa categoria não pode ser apagada.");
      if (id === destinationId)
        throw new ChoiceError("invalid", "Escolha outra categoria para os lançamentos.");
      await changingChoices(pool, async (db) => {
        await requireCategory(db, id);
        await requireCategory(db, destinationId);
        // Mover e apagar vão na mesma gravação: uma falha no meio não deixa lançamento sem categoria.
        for (const table of ["transactions", "place_rules", "recurring_bills"]) {
          await db.query(`UPDATE ${table} SET category_id = $2 WHERE category_id = $1`, [id, destinationId]);
        }
        await db.query("DELETE FROM categories WHERE id = $1", [id]);
      });
    },

    async placeRules() {
      const { rows } = await pool.query<{ place: string; categoryId: string }>(
        `SELECT place, category_id AS "categoryId" FROM place_rules ORDER BY place`,
      );
      return rows;
    },
  };
}

async function requireFreeName(db: Queryable, id: string, name: string): Promise<void> {
  const { rowCount } = await db.query("SELECT 1 FROM categories WHERE key = $1 AND id <> $2", [
    nameKey(name),
    id,
  ]);
  if (rowCount !== 0) throw new ChoiceError("conflict", "Já existe uma categoria com esse nome.");
}
