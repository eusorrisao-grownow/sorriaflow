// Mercado Pago: assinatura mensal no cartão pela API de Assinaturas (/preapproval).
//   MP_ACCESS_TOKEN     token de produção (ou de teste) da sua conta Mercado Pago
//   MP_WEBHOOK_SECRET   "assinatura secreta" das notificações (Suas integrações > Webhooks)
// A notificação só diz "mudou a assinatura X": o estado verdadeiro é sempre lido na API.
import crypto from 'node:crypto';

const NOME_DO_PRODUTO = process.env.PRODUTO_NOME || 'Grownow';
const api = () => String(process.env.MP_API_URL || 'https://api.mercadopago.com').replace(/\/+$/, '');

async function chamar(metodo, caminho, corpo) {
  const res = await fetch(api() + caminho, {
    method: metodo,
    headers: {
      Authorization: `Bearer ${process.env.MP_ACCESS_TOKEN}`,
      'Content-Type': 'application/json',
      ...(metodo === 'POST' ? { 'X-Idempotency-Key': crypto.randomUUID() } : {}),
    },
    body: corpo ? JSON.stringify(corpo) : undefined,
    signal: AbortSignal.timeout(15_000),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    console.error(`[mercadopago] ${metodo} ${caminho} → ${res.status}`, json?.message || '');
    throw Object.assign(new Error('O Mercado Pago não respondeu como esperado. Tente de novo em instantes.'), { status: 502, detalhe: json?.message });
  }
  return json;
}

const reais = (centavos) => Math.round(Number(centavos)) / 100;

/** "ts=…,v1=…" → { ts, v1 } */
function lerCabecalhoDeAssinatura(valor) {
  const partes = {};
  for (const pedaco of String(valor || '').split(',')) {
    const [k, ...v] = pedaco.split('=');
    if (k && v.length) partes[k.trim()] = v.join('=').trim();
  }
  return partes;
}

/** O id que vem na notificação (na URL ?data.id=… ou no corpo). */
function idDaNotificacao(req) {
  const q = req.query || {};
  const id = q['data.id'] ?? q.data?.id ?? req.body?.data?.id ?? q.id ?? '';
  return String(id);
}

function tipoDaNotificacao(req) {
  return String(req.body?.type || req.query?.type || req.body?.topic || req.query?.topic || '');
}

export const mercadopago = {
  nome: 'mercadopago',
  configurado: () => Boolean(process.env.MP_ACCESS_TOKEN),

  /** Cria a assinatura "pendente" e devolve o link onde o cliente põe o cartão. */
  async criarAssinatura({ conta, plano, email, voltarPara }) {
    const r = await chamar('POST', '/preapproval', {
      reason: `${NOME_DO_PRODUTO} · plano ${plano.nome}`,
      external_reference: conta.id,
      payer_email: email,
      back_url: voltarPara,
      status: 'pending',
      auto_recurring: { frequency: 1, frequency_type: 'months', transaction_amount: reais(plano.precoCentavos), currency_id: 'BRL' },
    });
    if (!r?.id || !r?.init_point) throw Object.assign(new Error('O Mercado Pago não devolveu o link de pagamento.'), { status: 502 });
    return { assinaturaId: String(r.id), link: String(r.init_point) };
  },

  /** Estado atual da assinatura lá no Mercado Pago. */
  async lerAssinatura(assinaturaId) {
    const r = await chamar('GET', `/preapproval/${encodeURIComponent(assinaturaId)}`);
    return { status: String(r.status || ''), link: r.init_point ? String(r.init_point) : null, contaId: String(r.external_reference || ''), proximaCobranca: r.next_payment_date || null };
  },

  /** Troca o valor de uma assinatura que já está paga (troca de plano). */
  async trocarPlano(assinaturaId, plano) {
    await chamar('PUT', `/preapproval/${encodeURIComponent(assinaturaId)}`, {
      reason: `${NOME_DO_PRODUTO} · plano ${plano.nome}`,
      auto_recurring: { transaction_amount: reais(plano.precoCentavos), currency_id: 'BRL' },
    });
  },

  async cancelarAssinatura(assinaturaId) {
    await chamar('PUT', `/preapproval/${encodeURIComponent(assinaturaId)}`, { status: 'cancelled' });
  },

  /**
   * Confere o cabeçalho x-signature (HMAC-SHA256 com a assinatura secreta).
   * Modelo do Mercado Pago: "id:<data.id>;request-id:<x-request-id>;ts:<ts>;"
   */
  validarWebhook(req) {
    const segredo = process.env.MP_WEBHOOK_SECRET;
    if (!segredo) {
      console.error('[mercadopago] MP_WEBHOOK_SECRET não configurado: notificação recusada.');
      return false;
    }
    const { ts, v1 } = lerCabecalhoDeAssinatura(req.headers['x-signature']);
    if (!ts || !v1 || !/^[a-f0-9]{64}$/i.test(v1)) return false;
    let id = idDaNotificacao(req);
    if (/^[a-z0-9]+$/i.test(id)) id = id.toLowerCase();
    const requestId = req.headers['x-request-id'];
    let modelo = '';
    if (id) modelo += `id:${id};`;
    if (requestId) modelo += `request-id:${requestId};`;
    modelo += `ts:${ts};`;
    const esperado = crypto.createHmac('sha256', segredo).update(modelo).digest();
    const recebido = Buffer.from(v1, 'hex');
    return recebido.length === esperado.length && crypto.timingSafeEqual(recebido, esperado);
  },

  /**
   * Lê a notificação e consulta a API. Devolve o evento padrão, ou null quando não muda nada.
   * Tópicos: subscription_preapproval (a assinatura mudou) e
   *          subscription_authorized_payment (uma cobrança mensal foi feita ou recusada).
   */
  async lerEvento(req) {
    const tipo = tipoDaNotificacao(req);
    const id = idDaNotificacao(req);
    if (!id) return null;

    if (tipo === 'subscription_preapproval' || tipo === 'preapproval') {
      const a = await this.lerAssinatura(id);
      const base = { provedor: 'mercadopago', contaId: a.contaId, assinaturaId: id };
      if (a.status === 'authorized') return { ...base, id: `pre:${id}:authorized:${a.proximaCobranca || ''}`, tipo: 'paga', pagoAte: a.proximaCobranca };
      if (a.status === 'paused') return { ...base, id: `pre:${id}:paused`, tipo: 'atrasada' };
      if (a.status === 'cancelled') return { ...base, id: `pre:${id}:cancelled`, tipo: 'cancelada' };
      return null; // pending: ainda não pagou
    }

    if (tipo === 'subscription_authorized_payment' || tipo === 'authorized_payment') {
      const pagamento = await chamar('GET', `/authorized_payments/${encodeURIComponent(id)}`);
      const assinaturaId = String(pagamento?.preapproval_id || '');
      if (!assinaturaId) return null;
      const status = String(pagamento?.payment?.status || '');
      if (status === 'approved') {
        const a = await this.lerAssinatura(assinaturaId);
        return { provedor: 'mercadopago', id: `pag:${id}:approved`, contaId: a.contaId, assinaturaId, tipo: 'paga', pagoAte: a.proximaCobranca };
      }
      if (status === 'rejected' || status === 'cancelled') {
        const a = await this.lerAssinatura(assinaturaId);
        return { provedor: 'mercadopago', id: `pag:${id}:${status}`, contaId: a.contaId, assinaturaId, tipo: 'atrasada' };
      }
      return null; // em processamento / nova tentativa
    }
    return null; // outros tópicos (payment, merchant_order…) não mudam a conta
  },
};
