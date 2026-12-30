import type pg from "pg";
import { OTHER_CATEGORY } from "../../domain/choices.ts";
import { nameKey } from "../../domain/names.ts";

/** Em que categoria um lançamento novo do banco entra. A escolha da pessoa para o lugar vale mais que a da conta fixa. */
export async function categoryByPlace(
  db: Pick<pg.PoolClient, "query">,
): Promise<(description: string) => string> {
  const { rows } = await db.query<{ place: string; category_id: string }>(
    `SELECT place, category_id FROM place_rules
     UNION ALL SELECT key, category_id FROM recurring_bills WHERE key NOT IN (SELECT place FROM place_rules)`,
  );
  const categories = new Map(rows.map(({ place, category_id }) => [place, category_id]));
  return (description) => categories.get(nameKey(description)) ?? OTHER_CATEGORY;
}
