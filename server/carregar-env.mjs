// Lê o arquivo .env da raiz, se existir, para quem roda com `npm start` (sem Docker).
// O que já veio do ambiente (Docker, Dokploy, terminal) sempre vale mais que o arquivo.
// Nos testes, o .env é ignorado: cada teste escolhe as próprias variáveis.
// Precisa ser o primeiro import do servidor, porque os outros módulos leem process.env ao carregar.
import fs from 'node:fs';
import path from 'node:path';
import { parseEnv } from 'node:util';
import { fileURLToPath } from 'node:url';

const arquivo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '.env');

if (process.env.NODE_ENV !== 'test' && fs.existsSync(arquivo)) {
  try {
    const lidas = parseEnv(fs.readFileSync(arquivo, 'utf8'));
    let n = 0;
    for (const [chave, valor] of Object.entries(lidas)) {
      if (process.env[chave] !== undefined) continue;
      process.env[chave] = valor;
      n += 1;
    }
    if (n) console.log(`[config] ${n} variável(is) lida(s) do arquivo .env.`);
  } catch (err) {
    console.warn('[config] não consegui ler o .env:', err.message);
  }
}
