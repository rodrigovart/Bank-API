import type { KeyObject } from "node:crypto";
import { readFile, rm, writeFile } from "node:fs/promises";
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
  try {
    // `wx` nunca escreve por cima de outro backup.
    await writeFile(path, file, { flag: "wx", mode: 0o600 });
    // A pasta pode ser um armazenamento pela rede: só vale o que dá para ler de volta.
    if (!(await readFile(path)).equals(file)) throw new Error("O backup gravado não confere com o original.");
    return path;
  } catch (error) {
    // O incompleto não pode ficar com nome de backup bom. No EEXIST, o arquivo é outro, e fica.
    // Se a retenção do armazenamento impedir de apagar, a restauração ainda o recusa. O erro que importa é o primeiro.
    if (!(error instanceof Error && "code" in error && error.code === "EEXIST"))
      await rm(path, { force: true }).catch(() => {});
    throw error;
  }
}

export async function restoreBackup(
  pool: pg.Pool,
  path: string,
  privateKey: KeyObject,
): Promise<Record<string, number>> {
  return restoreSnapshot(pool, open(await readFile(path), privateKey));
}
