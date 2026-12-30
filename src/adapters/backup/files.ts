import type { KeyObject } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type pg from "pg";
import { open, seal } from "./envelope.ts";
import { restoreSnapshot, takeSnapshot } from "./snapshot.ts";

/** Grava um arquivo novo, com a hora no nome, e devolve o caminho. */
export async function saveBackup(
  pool: pg.Pool,
  folder: string,
  publicKey: KeyObject,
  now: Date,
): Promise<string> {
  const file = seal(await takeSnapshot(pool), publicKey);
  const path = join(folder, `bank-api-${now.toISOString().replaceAll(":", "-")}.bkp`);
  // `wx` nunca escreve por cima de outro backup.
  await writeFile(path, file, { flag: "wx", mode: 0o600 });
  // A pasta pode ser um armazenamento pela rede: só vale o que dá para ler de volta.
  if (!(await readFile(path)).equals(file)) throw new Error("O backup gravado não confere com o original.");
  return path;
}

export async function restoreBackup(
  pool: pg.Pool,
  path: string,
  privateKey: KeyObject,
): Promise<Record<string, number>> {
  return restoreSnapshot(pool, open(await readFile(path), privateKey));
}
