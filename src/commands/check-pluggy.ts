/**
 * Confere a ligação com a Pluggy usando o `.env`: `npm run pluggy:check`.
 * Só lê, não grava, e mostra apenas situação e quantidades: nada de valor, descrição, identificador ou chave.
 */
import { PluggyClient } from "../adapters/pluggy/client.ts";
import { pluggySource } from "../adapters/pluggy/source.ts";
import { loadPluggyConfig } from "../config.ts";
import { BankSourceError } from "../domain/bank.ts";
import { readBank } from "../domain/read-bank.ts";

const { credentials, itemIds } = loadPluggyConfig(process.env);
const source = pluggySource(new PluggyClient(credentials), itemIds);

for (const bank of itemIds.keys()) {
  try {
    const { connection, accounts } = await readBank(source, bank);
    console.log(
      `${bank}: ${connection.state}, atualizado em ${connection.lastUpdatedAt ?? "data desconhecida"}`,
    );
    if (!accounts) console.log("  sem leitura confiável agora");
    for (const { account, transactions, bills } of accounts ?? []) {
      const pending = transactions.filter(({ status }) => status === "pending").length;
      console.log(
        `  ${account.kind}: ${transactions.length} lançamentos (${pending} pendentes), ${bills.length} faturas`,
      );
    }
  } catch (error) {
    if (!(error instanceof BankSourceError)) throw error;
    console.error(`${bank}: ${error.message}`);
    process.exitCode = 1;
  }
}
