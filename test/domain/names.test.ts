import assert from "node:assert/strict";
import { test } from "node:test";
import { cleanName, nameKey } from "../../src/domain/names.ts";

test("o mesmo lugar tem a mesma chave", () => {
  for (const name of ["PADARIA  AURÓRA", " Padaria Aurora ", "padaria\taurora"])
    assert.equal(nameKey(name), "padaria aurora");
});

test("o nome perde os espaços a mais e mantém o resto", () => {
  assert.equal(cleanName("  Água   e luz ", 40, "a conta"), "Água e luz");
  // Um emoji de família é uma letra só para quem lê.
  assert.equal(cleanName("👨‍👩‍👧‍👦", 1, "a conta"), "👨‍👩‍👧‍👦");
});

test("nome vazio, invisível, comprido ou com caractere de controle é recusado", () => {
  for (const name of ["", "  ", "\u200b", "\u0000", "a\u0000b", "x".repeat(41)])
    assert.throws(() => cleanName(name, 40, "a conta"), { name: "ChoiceError", reason: "invalid" });
});
