import type { Account, Bill, Transaction } from "./bank.ts";

/** O que já está guardado: o `id` é nosso e não muda. O `sourceId` é o do fornecedor, que muda ao reconectar. */
export type Stored<T> = T & { sourceId: string };

export type Matched<T> = {
  /** Cada item lido, com o nosso `id` quando ele já existia. */
  items: { incoming: T; storedId: string | null }[];
  /** Guardados que não vieram na leitura. */
  missing: Stored<T>[];
};

/**
 * Liga o que foi lido ao que está guardado: primeiro pelo identificador do fornecedor e, no que sobrar,
 * pela aparência. Cada guardado é usado uma vez só, porque duas compras iguais no mesmo dia são duas compras.
 */
export function match<T extends { id: string }>(
  stored: Stored<T>[],
  incoming: T[],
  look: (item: T) => string,
): Matched<T> {
  const bySourceId = new Map(stored.map((item) => [item.sourceId, item]));
  const unused = new Set(stored);
  const items = incoming.map((item) => {
    const same = bySourceId.get(item.id);
    if (same) unused.delete(same);
    return { incoming: item, storedId: same?.id ?? null };
  });

  const byLook = Map.groupBy(unused, look);
  for (const item of items) {
    if (item.storedId !== null) continue;
    const same = byLook.get(look(item.incoming))?.shift();
    if (!same) continue;
    unused.delete(same);
    item.storedId = same.id;
  }
  return { items, missing: [...unused] };
}

export const accountLook = ({ kind, name, currency }: Account) => JSON.stringify([kind, name, currency]);

export const billLook = ({ dueDay }: Bill) => dueDay;

export const transactionLook = (transaction: Transaction) => {
  const { day, amountCents, currency, direction, description, installment } = transaction;
  return JSON.stringify([day, amountCents, currency, direction, description, installment]);
};

/**
 * Dos lançamentos que não vieram, quais sumiram do banco.
 *
 * A Pluggy só devolve os últimos meses: o que é mais antigo que a leitura saiu da janela, e não do banco.
 * Leitura vazia de uma conta que tinha histórico também não prova nada.
 */
export function vanished<T extends Transaction>(missing: T[], incoming: Transaction[]): T[] {
  const first = incoming.reduce<string | null>(
    (min, { day }) => (min === null || day < min ? day : min),
    null,
  );
  return first === null ? [] : missing.filter(({ day }) => day >= first);
}
