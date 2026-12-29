import { type Account, type BankSource, BankSourceError } from "../../domain/bank.ts";
import type { PluggyClient } from "./client.ts";
import { toAccount, toBill, toConnection, toTransaction } from "./translate.ts";

/** Lê os bancos pela Pluggy. O `itemId`, que identifica a conexão lá, não sai deste arquivo. */
export function pluggySource(client: PluggyClient, itemIds: ReadonlyMap<string, string>): BankSource {
  // O lançamento só se converte sabendo a moeda da conta. O tamanho é o número de contas do usuário.
  const known = new Map<string, Account>();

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
      const accounts = (await client.pages("/accounts", { itemId: itemIdOf(bank) })).map(toAccount);
      for (const account of accounts) known.set(account.id, account);
      return accounts;
    },

    async transactions(accountId) {
      const account = known.get(accountId);
      if (!account) throw new BankSourceError("not_found", "Leia as contas do banco antes dos lançamentos.");
      const transactions = await client.cursor("/v2/transactions", { accountId });
      return transactions.map((transaction) => toTransaction(transaction, account));
    },

    async bills(cardId) {
      return (await client.pages("/bills", { accountId: cardId })).map(toBill);
    },
  };
}
