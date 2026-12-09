// Onde ficam os áudios gerados (voz da IA, gravação do microfone): uma pasta por unidade.
// A unidade principal continua em data/audio (os links antigos seguem valendo).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { unidadeAtualId } from './db.mjs';
import { ID_UNIDADE_PRINCIPAL } from './rede.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.resolve(__dirname, '..', 'data');
export const AUDIO_DA_PRINCIPAL = path.join(DATA_DIR, 'audio');
// Testes com banco em memória: nada vai para a pasta data/ de verdade.
const RAIZ_DE_TESTE = process.env.ZAPFLOW_TEST_MEMORY === '1' ? fs.mkdtempSync(path.join(os.tmpdir(), 'grownow-audio-')) : null;

export function pastaDeAudio(unidadeId = unidadeAtualId()) {
  const id = String(unidadeId || ID_UNIDADE_PRINCIPAL).replace(/[^\w-]/g, '');
  let dir;
  if (RAIZ_DE_TESTE) dir = path.join(RAIZ_DE_TESTE, id);
  else dir = unidadeId === ID_UNIDADE_PRINCIPAL || !unidadeId ? AUDIO_DA_PRINCIPAL : path.join(DATA_DIR, 'unidades', id, 'audio');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}
