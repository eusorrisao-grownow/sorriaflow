#!/usr/bin/env node
/**
 * Abre um arquivo do backup diário que foi para fora da VPS (.gz.enc).
 *   BACKUP_SENHA='sua senha' node scripts/abrir-backup.mjs rede.sqlite.gz.enc rede.sqlite
 * Para restaurar a instalação: pare o servidor, ponha rede.sqlite, crm.sqlite, unidades/*.sqlite
 * e .secret.key dentro de data/ e suba de novo.
 */
import fs from 'node:fs';
import { descriptografar } from '../server/backup-diario.mjs';

const [entrada, saida] = process.argv.slice(2);
if (!entrada || !saida || !process.env.BACKUP_SENHA) {
  console.error("Uso: BACKUP_SENHA='sua senha' node scripts/abrir-backup.mjs <arquivo.gz.enc> <arquivo de saída>");
  process.exit(1);
}
fs.writeFileSync(saida, descriptografar(fs.readFileSync(entrada), process.env.BACKUP_SENHA), { mode: 0o600 });
console.log(`Pronto: ${saida}`);
