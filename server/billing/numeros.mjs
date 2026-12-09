// SaaS: WhatsApp por QR de conta bloqueada sai do ar (a sessão fica guardada) e volta sozinho
// quando a conta é liberada (pagou, a plataforma reativou ou estendeu o teste).
// Cada número por QR é um processo Node: conta que não paga não ocupa memória do servidor.
// (Números por API — Meta, Evolution… — já recebem 402 no webhook enquanto a conta está bloqueada.)
import { redeDb, MODO_SAAS } from '../rede.mjs';
import { situacaoDaConta } from './situacao.mjs';

/** Unidades cujos números foram tirados do ar pelo bloqueio (e devem voltar ao liberar). */
const pausadas = new Set();
let rodando = null;
let deNovo = false;

async function reconciliar() {
  const { pararUnidade, retomarNumerosDaUnidade } = await import('../wa-numeros.mjs');
  const linhas = redeDb
    .prepare(
      "SELECT c.*, u.id AS unidade_id FROM rede_unidades u JOIN rede_empresas e ON e.id = u.empresa_id JOIN contas c ON c.id = e.conta_id WHERE u.status = 'ativa' AND c.principal = 0"
    )
    .all();
  const mudou = { paradas: [], retomadas: [] };
  for (const l of linhas) {
    const liberada = situacaoDaConta(l).liberada;
    if (!liberada && !pausadas.has(l.unidade_id)) {
      pausadas.add(l.unidade_id);
      await pararUnidade(l.unidade_id).catch((e) => console.warn('[cobrança] parar números', l.unidade_id, e.message));
      mudou.paradas.push(l.unidade_id);
    } else if (liberada && pausadas.has(l.unidade_id)) {
      pausadas.delete(l.unidade_id);
      try {
        retomarNumerosDaUnidade(l.unidade_id);
      } catch (e) {
        console.warn('[cobrança] retomar números', l.unidade_id, e.message);
      }
      mudou.retomadas.push(l.unidade_id);
    }
  }
  if (mudou.paradas.length || mudou.retomadas.length) console.log(`[cobrança] números: ${mudou.paradas.length} unidade(s) fora do ar, ${mudou.retomadas.length} de volta.`);
  return mudou;
}

/** Confere todas as contas (uma rodada por vez). Chamada no intervalo e logo depois de cada mudança de conta. */
export function reconciliarNumerosDasContas() {
  if (!MODO_SAAS) return Promise.resolve();
  // Pedido no meio de uma rodada: faz mais uma no fim (a conta pode ter mudado depois de lida).
  if (rodando) {
    deNovo = true;
    return rodando;
  }
  rodando = (async () => {
    do {
      deNovo = false;
      await reconciliar();
    } while (deNovo);
  })().finally(() => (rodando = null));
  return rodando;
}

/** Só para testes. */
export function unidadesPausadas() {
  return [...pausadas];
}

if (MODO_SAAS && process.env.NODE_ENV !== 'test') {
  // Primeira rodada logo depois da subida (marca as contas que já estão bloqueadas), depois a cada 5 min.
  setTimeout(() => reconciliarNumerosDasContas().catch(() => {}), 15000).unref();
  setInterval(() => reconciliarNumerosDasContas().catch(() => {}), 5 * 60000).unref();
}
