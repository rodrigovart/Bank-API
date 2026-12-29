import assert from "node:assert/strict";
import { test } from "node:test";
import { type Movement, unmarkedBillPayments } from "../../src/domain/bill-payments.ts";

const paid = (id: string, fields: Partial<Movement> = {}): Movement => ({
  id,
  day: "2026-01-10",
  description: "Boleto 0231",
  amountCents: 1000,
  currency: "BRL",
  direction: "out",
  purpose: "regular",
  isCard: false,
  ...fields,
});
const received = (id: string, fields: Partial<Movement> = {}): Movement =>
  paid(id, { description: "Recebido", direction: "in", purpose: "card_bill", isCard: true, ...fields });
const found = (...movements: Movement[]) => [...unmarkedBillPayments(movements)];

test("o recebimento no cartão revela o boleto, mesmo virando o mês", () => {
  assert.deepEqual(found(paid("b", { day: "2026-01-31" }), received("r", { day: "2026-02-03" })), ["b"]);
  assert.deepEqual(found(paid("b", { description: "PAGTO CARTÃO" }), received("r")), ["b"]);
});

test("na dúvida, continua sendo gasto", () => {
  assert.deepEqual(found(paid("b")), []);
  assert.deepEqual(found(paid("b", { day: "2026-01-06" }), received("r")), [], "longe demais");
  assert.deepEqual(found(paid("b", { amountCents: 1001 }), received("r")), [], "outro valor");
  assert.deepEqual(found(paid("b", { currency: "USD" }), received("r")), [], "outra moeda");
  assert.deepEqual(found(paid("b", { description: "Streaming" }), received("r")), [], "coincidência");
  assert.deepEqual(found(paid("b"), received("r", { purpose: "regular" })), [], "estorno de uma compra");
  assert.deepEqual(found(paid("b", { isCard: true }), received("r")), [], "compra no cartão");
});

test("cada recebimento explica um pagamento só, e o já marcado vem primeiro", () => {
  assert.deepEqual(
    found(paid("b"), paid("m", { purpose: "card_bill", day: "2026-01-08" }), received("r")),
    [],
  );
  assert.deepEqual(found(paid("longe", { day: "2026-01-08" }), paid("perto"), received("r")), ["perto"]);
});
