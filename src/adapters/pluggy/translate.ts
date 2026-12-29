import type { Account, Bill, Connection, ConnectionState, Purpose, Transaction } from "../../domain/bank.ts";
import { calendarDay, dayOfInstant, type JsonObject, toCents } from "./json.ts";

const STATES: Record<string, ConnectionState> = {
  UPDATED: "connected",
  UPDATING: "updating",
  OUTDATED: "outdated",
  LOGIN_ERROR: "needs_reconnection",
  WAITING_USER_INPUT: "needs_reconnection",
  WAITING_USER_ACTION: "needs_reconnection",
};

/**
 * Categorias da Pluggy que não são consumo (`GET /categories`). As transferências em geral são `05`; as `04` são só as
 * da mesma pessoa, com uma subcategoria por meio, como Pix e TED.
 */
function purposeOf(categoryId: string | null): Purpose {
  if (categoryId?.startsWith("04")) return "own_transfer";
  return categoryId === "05100000" ? "card_bill" : "regular";
}

export function toConnection(item: JsonObject, bank: string, now: Date): Connection {
  let state = item.oneOf("status", STATES);
  if (state === "connected" && item.text("executionStatus") !== "SUCCESS") state = "outdated";

  const consentExpiresAt = item.optionalText("consentExpiresAt");
  if (consentExpiresAt && new Date(consentExpiresAt) <= now) state = "needs_reconnection";

  return { bank, state, lastUpdatedAt: item.optionalText("lastUpdatedAt") };
}

/** Dono, CPF e número da conta ficam de fora de propósito: nada no Bank precisa deles. */
export function toAccount(account: JsonObject): Account {
  const id = account.text("id");
  const name = account.text("name").trim();
  const currency = account.text("currencyCode");
  const kind = account.oneOf("subtype", {
    CHECKING_ACCOUNT: "checking",
    SAVINGS_ACCOUNT: "savings",
    CREDIT_CARD: "credit_card",
  } as const);

  if (kind !== "credit_card") {
    return { id, kind, name, currency, balanceCents: toCents(account.number("balance"), "balance") };
  }

  const credit = account.optionalObject("creditData");
  const limit = credit?.optionalNumber("creditLimit") ?? null;
  const available = credit?.optionalNumber("availableCreditLimit") ?? null;
  const limitCents = limit === null ? null : toCents(limit, "creditLimit");
  // Pela documentação, `balance` seria o limite usado, mas há banco em que ele não bate com os limites.
  const usedLimitCents =
    limitCents === null || available === null
      ? null
      : limitCents - toCents(available, "availableCreditLimit");
  return { id, kind, name, currency, limitCents, usedLimitCents };
}

export function toTransaction(
  transaction: JsonObject,
  account: Pick<Account, "id" | "currency">,
): Transaction {
  const card = transaction.optionalObject("creditCardMetadata");
  return {
    id: transaction.text("id"),
    accountId: account.id,
    day: dayOfInstant(transaction.text("date"), "date"),
    description: hideCpf(transaction.text("description").trim()),
    ...amountOf(transaction, account.currency),
    // O sinal do valor muda entre conta e cartão. O `type` diz o sentido nos dois.
    direction: transaction.oneOf("type", { CREDIT: "in", DEBIT: "out" } as const),
    purpose: purposeOf(transaction.optionalText("categoryId")),
    status: transaction.oneOf("status", { POSTED: "posted", PENDING: "pending" } as const),
    installment: installmentOf(card),
    billId: card?.optionalText("billId") ?? null,
    billMonth: monthOf(card?.optionalText("billForecastDate") ?? null),
  };
}

export function toBill(bill: JsonObject): Bill {
  const closingDate = bill.optionalText("billClosingDate");
  const minimum = bill.optionalNumber("minimumPaymentAmount");
  return {
    id: bill.text("id"),
    dueDay: calendarDay(bill.text("dueDate"), "dueDate"),
    closingDay: closingDate === null ? null : calendarDay(closingDate, "billClosingDate"),
    totalCents: toCents(bill.number("totalAmount"), "totalAmount"),
    minimumPaymentCents: minimum === null ? null : toCents(minimum, "minimumPaymentAmount"),
    currency: bill.text("totalAmountCurrencyCode"),
  };
}

/** Compra no exterior usa o valor já convertido. Sem ele, mantém a moeda original, para ninguém somar dólar com real. */
function amountOf(transaction: JsonObject, accountCurrency: string) {
  const original = transaction.text("currencyCode");
  const converted =
    original === accountCurrency ? null : transaction.optionalNumber("amountInAccountCurrency");
  const amount = converted ?? transaction.number("amount");
  return {
    amountCents: Math.abs(toCents(amount, "amount")),
    currency: converted === null ? original : accountCurrency,
  };
}

function installmentOf(card: JsonObject | null): Transaction["installment"] {
  const number = card?.optionalNumber("installmentNumber") ?? null;
  const total = card?.optionalNumber("totalInstallments") ?? null;
  return number === null || total === null || total < 2 ? null : { number, total };
}

/** Mês fora do formato vira "não informado": é uma previsão, e não vale perder o lançamento por ela. */
function monthOf(value: string | null): string | null {
  return value !== null && /^\d{4}-(0[1-9]|1[0-2])$/.test(value) ? value : null;
}

/** Alguns bancos põem o CPF de quem pagou ou recebeu na descrição. */
function hideCpf(text: string): string {
  return text.replace(/(?<!\d)\d{3}\.?\d{3}\.?\d{3}-?\d{2}(?!\d)/g, "***.***.***-**");
}
