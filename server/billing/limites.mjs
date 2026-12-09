// Limites do plano (SaaS): empresas, unidades, números de WhatsApp e pessoas na equipe.
// Barra só o que é NOVO: quem já passou do limite (trocou para um plano menor à mão, por exemplo)
// não perde nada, só não cria mais.
import { redeDb, MODO_SAAS, obterConta, idsDasUnidadesDaConta } from '../rede.mjs';
import { db, naUnidade } from '../db.mjs';
import { obterPlano, listarPlanos, planoDaConta } from './eventos.mjs';

export const RECURSOS = {
  empresas: { um: 'empresa', varios: 'empresas' },
  unidades: { um: 'unidade', varios: 'unidades' },
  numeros: { um: 'número de WhatsApp', varios: 'números de WhatsApp' },
  usuarios: { um: 'pessoa na equipe', varios: 'pessoas na equipe' },
};

/** O plano que vale durante o teste grátis (SAAS_PLANO_TESTE; padrão: o mais barato). */
function planoDoTeste() {
  return obterPlano(process.env.SAAS_PLANO_TESTE) || listarPlanos()[0] || null;
}

/** O plano cujos limites valem para a conta agora, ou null (sem limite). */
export function planoQueVale(conta) {
  if (!MODO_SAAS || !conta || conta.principal) return null;
  if (conta.plano_id) return planoDaConta(conta.plano_id);
  // Em teste sem plano escolhido: o plano do teste. Ativa sem plano (cortesia): sem limite.
  return conta.status === 'teste' ? planoDoTeste() : null;
}

export function limitesDaConta(contaId) {
  const plano = planoQueVale(obterConta(contaId));
  return plano ? { plano: plano.nome, ...plano.limites } : null;
}

function contarNumeros(contaId) {
  let total = 0;
  for (const id of idsDasUnidadesDaConta(contaId)) {
    try {
      total += Number(naUnidade(id, () => db.prepare('SELECT COUNT(*) AS c FROM wa_numeros WHERE ativo = 1').get().c) || 0);
    } catch {}
  }
  return total;
}

/** Quanto a conta usa hoje (só o que está ativo). */
export function usoDaConta(contaId) {
  return {
    empresas: redeDb.prepare("SELECT COUNT(*) AS c FROM rede_empresas WHERE conta_id = ? AND status = 'ativa'").get(contaId).c,
    unidades: redeDb
      .prepare("SELECT COUNT(*) AS c FROM rede_unidades u JOIN rede_empresas e ON e.id = u.empresa_id WHERE e.conta_id = ? AND u.status = 'ativa' AND e.status = 'ativa'")
      .get(contaId).c,
    numeros: contarNumeros(contaId),
    usuarios: redeDb.prepare('SELECT COUNT(*) AS c FROM auth_users WHERE conta_id = ? AND ativo = 1').get(contaId).c,
  };
}

const quantos = (n, r) => `${n} ${n === 1 ? RECURSOS[r].um : RECURSOS[r].varios}`;

/**
 * Pode criar mais `quantidade` deste recurso? Devolve null (pode) ou o erro pronto para responder.
 * @param {'empresas'|'unidades'|'numeros'|'usuarios'} recurso
 */
export function passouDoLimite(contaId, recurso, quantidade = 1) {
  const limites = limitesDaConta(contaId);
  const max = limites?.[recurso];
  if (max == null) return null;
  const uso = usoDaConta(contaId)[recurso];
  if (uso + quantidade <= max) return null;
  return {
    status: 403,
    code: 'LIMITE_DO_PLANO',
    recurso,
    limite: max,
    uso,
    error: `Seu plano ${limites.plano} permite até ${quantos(max, recurso)}. Troque de plano em "Meu plano" para ter mais.`,
  };
}

/** Responde 403 e devolve true quando passou do limite (uso nas rotas: if (barrarPeloLimite(...)) return;). */
export function barrarPeloLimite(res, contaId, recurso, quantidade = 1) {
  const erro = passouDoLimite(contaId, recurso, quantidade);
  if (!erro) return false;
  const { status, ...corpo } = erro;
  res.status(status).json(corpo);
  return true;
}

/** O que impede trocar para este plano (a conta usa mais do que ele dá). Lista vazia: pode. */
export function excessosParaPlano(contaId, plano) {
  const uso = usoDaConta(contaId);
  return Object.keys(RECURSOS)
    .filter((r) => plano.limites?.[r] != null && uso[r] > plano.limites[r])
    .map((r) => `${quantos(uso[r], r)} (o plano ${plano.nome} permite ${plano.limites[r]})`);
}
