import type { Day, Month } from "./bank.ts";
import { monthOf, previousMonth } from "./calendar.ts";
import { ChoiceError } from "./choice-error.ts";
import type { BillSuggestion } from "./choices.ts";
import { cleanName, nameKey } from "./names.ts";

export type Expense = {
  id: string;
  day: Day;
  description: string;
  amountCents: number;
  currency: string;
  accountId: string | null;
  categoryId: string;
  countsInTotals: boolean;
  isInstallment: boolean;
  recurringBillId: string | null;
  /** Lançado pelo app em "paguei", à espera do que virá do banco. */
  isPlaceholder: boolean;
};

export type PayableBill = {
  id: string;
  key: string;
  amountCents: number;
  amountVaries: boolean;
  accountId: string | null;
  currency: string;
};

export type LinkChanges = {
  /** Que conta fixa cada lançamento paga agora, por `id` do lançamento. */
  links: Map<string, string | null>;
  /** Lançamentos do app que deram lugar ao do banco. */
  replaced: Set<string>;
  /** O novo valor esperado das contas que variam. */
  amounts: Map<string, number>;
};

/**
 * Liga cada conta fixa ao gasto que a pagou. Não grava: junta em `changes` o que mudou.
 *
 * O nome igual basta, mesmo no que está fora das somas, como uma fatura cadastrada como conta fixa.
 * O que a pessoa marcou à mão dá lugar ao lançamento de verdade: contar os dois dobraria o gasto.
 */
export class BillLinker {
  readonly changes: LinkChanges = { links: new Map(), replaced: new Set(), amounts: new Map() };
  readonly #bills: PayableBill[];
  readonly #expenses: Expense[];

  /** `expenses` vai do primeiro mês que será ligado até o último lançamento guardado. */
  constructor(bills: PayableBill[], expenses: Expense[]) {
    this.#bills = bills;
    this.#expenses = expenses
      .map((expense) => ({ ...expense }))
      .sort((a, b) => (a.day === b.day ? (a.id < b.id ? -1 : 1) : a.day < b.day ? -1 : 1));
  }

  /** Repetir não muda nada. */
  link(months: Iterable<Month>): void {
    const byMonth = Map.groupBy(this.#expenses, ({ day }) => monthOf(day));
    // Do mais antigo para o mais novo: a previsão de uma conta que varia fica com o último pagamento.
    for (const month of [...new Set(months)].sort()) {
      const expenses = byMonth.get(month) ?? [];
      const byName = Map.groupBy(expenses, ({ description }) => nameKey(description));
      for (const bill of this.#bills) this.#linkBill(bill, expenses, byName.get(bill.key) ?? []);
    }
  }

  /** Procura um gasto que possa ser o pagamento. `false` quando não há, e o app precisa lançar um. */
  markPaid(bill: PayableBill, month: Month): boolean {
    const expenses = this.#of(month);
    if (expenses.some(({ recurringBillId }) => recurringBillId === bill.id)) return true;
    // O banco pode usar outro nome, como "DEB AUT 0231" para a internet.
    const payment = expenses.find((expense) => couldPay(expense, bill));
    if (payment) this.#setPayment(payment, bill);
    return payment !== undefined;
  }

  markUnpaid(bill: PayableBill, month: Month): void {
    for (const payment of this.#of(month).filter(({ recurringBillId }) => recurringBillId === bill.id)) {
      if (payment.isPlaceholder) {
        this.changes.replaced.add(payment.id);
      } else if (nameKey(payment.description) === bill.key) {
        // Desligar não adiantaria: a próxima leitura do banco ligaria de novo.
        throw new ChoiceError(
          "conflict",
          "O Extrato tem um lançamento com o nome desta conta. É ele que a marca como paga.",
        );
      } else {
        this.#connect(payment, null);
      }
    }
  }

  #of(month: Month): Expense[] {
    return this.#expenses.filter(({ day }) => monthOf(day) === month);
  }

  #linkBill(bill: PayableBill, expenses: Expense[], named: Expense[]): void {
    const linked = expenses.filter(({ recurringBillId }) => recurringBillId === bill.id);
    const placeholder = linked.find(({ isPlaceholder }) => isPlaceholder);
    const payment =
      linked.find(({ isPlaceholder }) => !isPlaceholder) ??
      named.find(({ recurringBillId }) => recurringBillId === null) ??
      (placeholder && expenses.find((expense) => couldPay(expense, placeholder)));
    if (!payment) return;
    // Quando o banco muda a data, dois pagamentos podem cair no mesmo mês.
    for (const other of linked) if (other !== payment) this.#connect(other, null);
    if (placeholder) this.changes.replaced.add(placeholder.id);
    if (payment.recurringBillId === null) this.#setPayment(payment, bill);
  }

  #setPayment(payment: Expense, bill: PayableBill): void {
    this.#connect(payment, bill.id);
    if (!bill.amountVaries || payment.currency !== bill.currency || payment.amountCents === 0) return;
    const hasNewer = this.#expenses.some(
      ({ recurringBillId, day }) => recurringBillId === bill.id && day > payment.day,
    );
    if (!hasNewer) this.changes.amounts.set(bill.id, payment.amountCents);
  }

  #connect(expense: Expense, billId: string | null): void {
    expense.recurringBillId = billId;
    this.changes.links.set(expense.id, billId);
  }
}

/** Sem o nome para dizer, só vale o que conta como gasto: uma transferência de mesmo valor não paga o aluguel. */
function couldPay(
  expense: Expense,
  { amountCents, currency, accountId }: Pick<PayableBill, "amountCents" | "currency" | "accountId">,
): boolean {
  return (
    expense.recurringBillId === null &&
    !expense.isPlaceholder &&
    !expense.isInstallment &&
    expense.countsInTotals &&
    expense.amountCents === amountCents &&
    expense.currency === currency &&
    expense.accountId === accountId
  );
}

const MINIMUM_MONTHS = 3;
const LONGEST_DRIFT_DAYS = 5;

/**
 * Procura gastos que se repetem: o mesmo nome, uma vez por mês, mais ou menos no mesmo dia.
 * Na dúvida, não sugere. Uma pergunta errada cansa, e a pessoa sempre pode cadastrar a conta.
 */
export function suggestBill(
  expenses: Expense[],
  /** Nomes de contas já cadastradas ou que a pessoa recusou, vindos de `nameKey`. */
  ignored: Set<string>,
  today: Day,
): BillSuggestion | null {
  const candidates = expenses.filter(
    // Uma compra parcelada também se repete, mas acaba.
    (item) =>
      item.countsInTotals &&
      !item.isInstallment &&
      item.recurringBillId === null &&
      item.amountCents > 0 &&
      item.day <= today,
  );
  return (
    [...Map.groupBy(candidates, ({ description }) => nameKey(description))]
      .filter(([key]) => !ignored.has(key))
      .map(([, ofPlace]) => suggestionFrom(ofPlace, monthOf(today)))
      .filter((suggestion) => suggestion !== null)
      .sort((a, b) => b.monthCount - a.monthCount || (a.name < b.name ? -1 : 1))[0] ?? null
  );
}

function suggestionFrom(expenses: Expense[], currentMonth: Month): BillSuggestion | null {
  const latest = expenses.reduce((last, item) => (item.day > last.day ? item : last));
  const name = readableName(latest.description);
  if (name === null) return null;
  const byMonth = Map.groupBy(expenses, ({ day }) => monthOf(day));
  // A deste mês pode ainda não ter sido cobrada.
  let month = byMonth.has(currentMonth) ? currentMonth : previousMonth(currentMonth);
  const payments: Expense[] = [];
  for (let found = byMonth.get(month); found; found = byMonth.get(month)) {
    const [payment, second] = found;
    // Mais de uma vez no mês é um lugar que a pessoa frequenta, e não uma conta.
    if (!payment || second || payment.currency !== latest.currency || !isSameDay(payment, latest))
      return null;
    payments.push(payment);
    month = previousMonth(month);
  }
  if (payments.length < MINIMUM_MONTHS) return null;
  return {
    monthCount: payments.length,
    name,
    amountCents: latest.amountCents,
    amountVaries: new Set(payments.map(({ amountCents }) => amountCents)).size > 1,
    dayOfMonth: dayNumber(latest),
    categoryId: latest.categoryId,
    accountId: latest.accountId,
    currency: latest.currency,
  };
}

/** Só sugere o que dá para adicionar com um toque, com um nome que cabe nas listas. */
function readableName(description: string): string | null {
  try {
    return cleanName(description, 60, "a conta fixa");
  } catch (error) {
    if (error instanceof ChoiceError) return null;
    throw error;
  }
}

const dayNumber = ({ day }: Expense) => Number(day.slice(8));

/** O dia 31 e o dia 2 são vizinhos: um fim de semana empurra a cobrança para o mês seguinte. */
function isSameDay(first: Expense, second: Expense): boolean {
  const distance = Math.abs(dayNumber(first) - dayNumber(second));
  return Math.min(distance, 31 - distance) <= LONGEST_DRIFT_DAYS;
}
