// Planos e eventos de cobrança, iguais para qualquer provedor (Mercado Pago agora, Stripe depois).
// O provedor só traduz a notificação dele num evento padrão:
//   { provedor, id, contaId, assinaturaId, tipo: 'paga' | 'atrasada' | 'cancelada', pagoAte? }
// e aplicarEvento() muda a conta. O mesmo evento nunca vale duas vezes.
import { redeDb, obterConta } from '../rede.mjs';

redeDb.exec(`
  CREATE TABLE IF NOT EXISTS planos (
    id TEXT PRIMARY KEY,
    nome TEXT NOT NULL,
    preco_centavos INTEGER NOT NULL CHECK (preco_centavos > 0),
    limites TEXT NOT NULL DEFAULT '{}',
    mp_plan_id TEXT,
    stripe_price_id TEXT,
    ativo INTEGER NOT NULL DEFAULT 1,
    ordem INTEGER NOT NULL DEFAULT 0,
    criado_em TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS billing_eventos (
    provedor TEXT NOT NULL,
    evento_id TEXT NOT NULL,
    conta_id TEXT,
    tipo TEXT NOT NULL,
    criado_em TEXT NOT NULL,
    PRIMARY KEY (provedor, evento_id)
  );
`);

// Planos de partida (só quando a tabela está vazia). Preços e limites são exemplos:
// mude pelo painel da plataforma (fase 6) ou com SAAS_PLANOS (JSON com a mesma forma).
const PLANOS_DE_PARTIDA = [
  { id: 'essencial', nome: 'Essencial', preco_centavos: 9700, limites: { empresas: 1, unidades: 1, numeros: 1, usuarios: 3 } },
  { id: 'profissional', nome: 'Profissional', preco_centavos: 19700, limites: { empresas: 1, unidades: 3, numeros: 3, usuarios: 10 } },
  { id: 'rede', nome: 'Rede', preco_centavos: 39700, limites: { empresas: 3, unidades: 10, numeros: 10, usuarios: 30 } },
];

function planosDoAmbiente() {
  if (!process.env.SAAS_PLANOS) return PLANOS_DE_PARTIDA;
  try {
    const lista = JSON.parse(process.env.SAAS_PLANOS);
    if (Array.isArray(lista) && lista.every((p) => p?.id && p?.nome && Number(p?.preco_centavos) > 0)) return lista;
  } catch {}
  console.error('[cobrança] SAAS_PLANOS inválido; usando os planos de partida.');
  return PLANOS_DE_PARTIDA;
}

if (!redeDb.prepare('SELECT 1 FROM planos LIMIT 1').get()) {
  const ins = redeDb.prepare('INSERT INTO planos (id, nome, preco_centavos, limites, ordem, criado_em) VALUES (?, ?, ?, ?, ?, ?)');
  planosDoAmbiente().forEach((p, i) => ins.run(String(p.id), String(p.nome), Math.round(Number(p.preco_centavos)), JSON.stringify(p.limites || {}), i, new Date().toISOString()));
}

const lerPlano = (p) => (p ? { id: p.id, nome: p.nome, precoCentavos: p.preco_centavos, limites: JSON.parse(p.limites || '{}'), mpPlanId: p.mp_plan_id, stripePriceId: p.stripe_price_id } : null);

export function listarPlanos() {
  return redeDb.prepare('SELECT * FROM planos WHERE ativo = 1 ORDER BY ordem, preco_centavos').all().map(lerPlano);
}

/** Plano à venda (para assinar). */
export function obterPlano(id) {
  return lerPlano(redeDb.prepare('SELECT * FROM planos WHERE id = ? AND ativo = 1').get(String(id || '')));
}

/** Plano da conta, mesmo que já não esteja à venda (os limites e o nome continuam valendo). */
export function planoDaConta(id) {
  return lerPlano(redeDb.prepare('SELECT * FROM planos WHERE id = ?').get(String(id || '')));
}

const MES = 31 * 86400000;
const TIPOS = new Set(['paga', 'atrasada', 'cancelada']);

/**
 * Aplica um evento padrão na conta.
 * @returns {{ aplicado: boolean, motivo?: string }}
 */
export function aplicarEvento(evento) {
  const { provedor, id, contaId, assinaturaId, tipo } = evento || {};
  if (!provedor || !id || !TIPOS.has(tipo)) return { aplicado: false, motivo: 'evento_invalido' };
  const conta = obterConta(contaId);
  if (!conta || conta.principal) return { aplicado: false, motivo: 'conta_desconhecida' };
  // Só a assinatura atual da conta muda a conta: uma antiga (trocou de plano, cancelou) é ignorada.
  if (assinaturaId && conta.provedor_assinatura_id && assinaturaId !== conta.provedor_assinatura_id) return { aplicado: false, motivo: 'outra_assinatura' };

  const t = new Date().toISOString();
  redeDb.exec('BEGIN IMMEDIATE');
  try {
    const novo = redeDb.prepare('INSERT OR IGNORE INTO billing_eventos (provedor, evento_id, conta_id, tipo, criado_em) VALUES (?, ?, ?, ?, ?)').run(provedor, String(id), conta.id, tipo, t);
    if (!novo.changes) {
      redeDb.exec('COMMIT');
      return { aplicado: false, motivo: 'repetido' };
    }
    if (tipo === 'paga') {
      const pedido = evento.pagoAte && !Number.isNaN(Date.parse(evento.pagoAte)) ? new Date(evento.pagoAte).toISOString() : new Date(Date.now() + MES).toISOString();
      // Nunca encurta o que já foi pago (notificação atrasada chegando depois de uma nova).
      const pagoAte = conta.pago_ate && conta.pago_ate > pedido ? conta.pago_ate : pedido;
      redeDb
        .prepare("UPDATE contas SET status = 'ativa', pago_ate = ?, inadimplente_desde = NULL, cancelada_em = NULL, atualizado_em = ? WHERE id = ?")
        .run(pagoAte, t, conta.id);
    } else if (tipo === 'atrasada') {
      // Só quem estava em dia vira inadimplente; cancelada ou suspensa continua como está.
      redeDb
        .prepare("UPDATE contas SET status = 'inadimplente', inadimplente_desde = COALESCE(inadimplente_desde, ?), atualizado_em = ? WHERE id = ? AND status IN ('ativa', 'teste', 'inadimplente')")
        .run(t, t, conta.id);
    } else if (tipo === 'cancelada') {
      // Continua usando até o fim do período pago (pago_ate); suspensa pela plataforma continua suspensa.
      redeDb.prepare("UPDATE contas SET status = 'cancelada', cancelada_em = COALESCE(cancelada_em, ?), atualizado_em = ? WHERE id = ? AND status != 'suspensa'").run(t, t, conta.id);
    }
    redeDb.exec('COMMIT');
  } catch (err) {
    redeDb.exec('ROLLBACK');
    throw err;
  }
  console.log(`[cobrança] ${provedor}: conta ${conta.id} → ${tipo}`);
  return { aplicado: true };
}

/** Guarda a assinatura nova criada no provedor (antes do cliente pagar). */
export function guardarAssinatura(contaId, { provedor, assinaturaId, clienteId = null, planoId }) {
  redeDb
    .prepare('UPDATE contas SET provedor = ?, provedor_assinatura_id = ?, provedor_cliente_id = COALESCE(?, provedor_cliente_id), plano_id = ?, atualizado_em = ? WHERE id = ?')
    .run(provedor, assinaturaId, clienteId, planoId, new Date().toISOString(), contaId);
}
