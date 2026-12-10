// Todo provedor de cobrança faz as mesmas coisas, assim o resto do sistema não sabe quem cobra:
//   nome, configurado()
//   criarAssinatura({ conta, plano, email, voltarPara }) → { assinaturaId, link }
//   lerAssinatura(id) → { status, link, contaId, proximaCobranca }
//   trocarPlano(id, plano), cancelarAssinatura(id)
//   validarWebhook(req) → boolean
//   lerEvento(req) → evento padrão (ver eventos.mjs) ou null
// Stripe entra depois como mais um item aqui (stripe.mjs), com o webhook em /api/billing/stripe.
import { mercadopago } from './mercadopago.mjs';

export const PROVEDORES = { mercadopago };

/** O provedor usado nas assinaturas novas (SAAS_COBRANCA escolhe; padrão: Mercado Pago). */
export function provedorAtivo() {
  const p = PROVEDORES[process.env.SAAS_COBRANCA || 'mercadopago'];
  return p && p.configurado() ? p : null;
}
