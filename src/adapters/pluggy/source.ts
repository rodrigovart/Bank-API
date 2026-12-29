import { type BankSource, BankSourceError } from "../../domain/bank.ts";
import type { PluggyClient } from "./client.ts";
import { toAccount, toBill, toConnection, toTransaction } from "./translate.ts";

/** Lê os bancos pela Pluggy. O `itemId`, que identifica a conexão lá, não sai deste arquivo. */
export function pluggySource(client: PluggyClient, itemIds: ReadonlyMap<string, string>): BankSource {
  const itemIdOf = (bank: string) => {
    const itemId = itemIds.get(bank);
    if (itemId === undefined) throw new BankSourceError("not_found", "Banco fora da configuração.");
    return itemId;
  };

  return {
    async connection(bank) {
      return toConnection(await client.get(`/items/${itemIdOf(bank)}`), bank, new Date());
    },

    async accounts(bank) {
      return (await client.pages("/accounts", { itemId: itemIdOf(bank) })).map(toAccount);
    },

    async transactions(account) {
      const transactions = await client.cursor("/v2/transactions", { accountId: account.id });
      return transactions.map((transaction) => toTransaction(transaction, account));
    },

    async bills(cardId) {
      return (await client.pages("/bills", { accountId: cardId })).map(toBill);
    },
  };
}
