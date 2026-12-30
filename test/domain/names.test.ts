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

test("o que não aparece na tela sai do nome", () => {
  const hidden =
    "00ad 061c 115f 180e 200b 200c 200d 200e 202e 2060 2800 3164 fe0f feff ffa0 e0001 e0061".split(" ");
  for (const code of hidden) {
    const invisible = String.fromCodePoint(Number.parseInt(code, 16));
    assert.equal(cleanName(`${invisible}Lu${invisible}z${invisible}`, 40, "a conta"), "Luz", code);
    assert.equal(cleanName(`Gatos🐈${invisible}`, 40, "a conta"), "Gatos🐈", code);
    assert.throws(() => cleanName(invisible, 40, "a conta"), { reason: "invalid" }, code);
  }
  for (const emoji of ["👩🏽‍💻", "❤️‍🔥", "❤️", "1️⃣", "🇧🇷", "🏴󠁧󠁢󠁥󠁮󠁧󠁿"])
    assert.equal(cleanName(emoji, 1, "a conta"), emoji);
});

test("nome vazio, invisível, comprido ou com caractere de controle é recusado", () => {
  for (const name of ["", "  ", "\u200b", "\u0000", "a\u0000b", "x".repeat(41)])
    assert.throws(() => cleanName(name, 40, "a conta"), { name: "ChoiceError", reason: "invalid" });
});
