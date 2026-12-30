import type { Day, Month, Transaction } from "./bank.ts";
import { ChoiceError } from "./choice-error.ts";
import { cleanName } from "./names.ts";

/** Recebe o que ainda não tem lugar. Nunca é apagada. */
export const OTHER_CATEGORY = "other";
/** O dinheiro vivo não tem conta que diga a moeda. */
export const CASH_CURRENCY = "BRL";

export type Category = { id: string; name: string; symbol: string; monthlyLimitCents: number | null };
export type PlaceRule = { place: string; categoryId: string };

/** O lançamento como ficou guardado, com o que a pessoa escolheu. */
export type StoredTransaction = Omit<Transaction, "accountId"> & {
  /** `null` é dinheiro vivo. */
  accountId: string | null;
  categoryId: string;
  /** Se entra nas somas: a escolha da pessoa ou, sem ela, o que o `purpose` diz. */
  countsInTotals: boolean;
  recurringBillId: string | null;
  isManual: boolean;
};

export type NewTransaction = {
  id: string;
  description: string;
  amountCents: number;
  direction: "in" | "out";
  /** Só vale para gasto. */
  categoryId: string;
  accountId: string | null;
  day: Day;
  /** Vira também uma conta fixa. Só vale para gasto. */
  repeatsMonthly: boolean;
};

export type TransactionEdit = {
  categoryId: string;
  countsInTotals: boolean;
  /** Trocar a categoria de uma compra só (`keep`) não mexe na regra que o lugar já tinha. */
  placeRule: "keep" | "set" | "remove";
};

export type RecurringBill = {
  id: string;
  name: string;
  /** O valor esperado. Quando ele muda todo mês, é o do último pagamento. */
  amountCents: number;
  amountVaries: boolean;
  /** De 1 a 31. Em um mês mais curto, vale o último dia. */
  dayOfMonth: number;
  categoryId: string;
  accountId: string | null;
};

export type BillPayment = { transactionId: string; day: Day; amountCents: number; currency: string };
export type MonthBill = RecurringBill & { currency: string; payment: BillPayment | null };
export type BillSuggestion = Omit<RecurringBill, "id"> & {
  currency: string;
  /** Em quantos meses seguidos apareceu. */
  monthCount: number;
};

export interface Categories {
  all(): Promise<(Category & { transactionCount: number })[]>;
  add(category: Category): Promise<void>;
  update(category: Category): Promise<void>;
  /** Os lançamentos, as regras e as contas fixas dela passam para `destinationId`. */
  delete(id: string, destinationId: string): Promise<void>;
  placeRules(): Promise<PlaceRule[]>;
}

export interface TransactionChoices {
  /** `null` quando não existe. */
  find(id: string): Promise<{ transaction: StoredTransaction; placeCategoryId: string | null } | null>;
  add(transaction: NewTransaction): Promise<void>;
  update(id: string, edit: TransactionEdit): Promise<void>;
  /** Só o que foi lançado à mão. */
  delete(id: string): Promise<void>;
}

export interface RecurringBills {
  ofMonth(month: Month): Promise<MonthBill[]>;
  add(bill: RecurringBill): Promise<void>;
  update(bill: RecurringBill): Promise<void>;
  /** Os lançamentos que a pagaram continuam no Extrato. */
  delete(id: string): Promise<void>;
  /** Vale para o mês atual. Repetir não muda nada. */
  setPaid(id: string, isPaid: boolean): Promise<void>;
  suggestion(): Promise<BillSuggestion | null>;
  dismissSuggestion(name: string): Promise<void>;
}

export const validCategory = (category: Category): Category => ({
  ...category,
  name: cleanName(category.name, 40, "a categoria"),
});

export const validBill = (bill: RecurringBill): RecurringBill => ({
  ...bill,
  name: cleanName(bill.name, 60, "a conta fixa"),
});

export function validTransaction(transaction: NewTransaction, today: Day): NewTransaction {
  if (transaction.day > today) throw new ChoiceError("invalid", "Escolha hoje ou um dia que já passou.");
  const isExpense = transaction.direction === "out";
  return {
    ...transaction,
    description: cleanName(transaction.description, 60, "o lançamento"),
    categoryId: isExpense ? transaction.categoryId : OTHER_CATEGORY,
    repeatsMonthly: isExpense && transaction.repeatsMonthly,
  };
}
