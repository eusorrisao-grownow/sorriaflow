/**
 * SaaS: cobrança (Mercado Pago simulado), notificações assinadas, eventos repetidos,
 * bloqueio 402 da conta sem pagamento e a regra de situação da conta.
 *   node scripts/test-cobranca.mjs
 */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import { startTestServer } from './lib/servidor-de-teste.mjs';
import { situacaoDaConta } from '../server/billing/situacao.mjs';

const DIA = 86400000;
const emDias = (n) => new Date(Date.now() + n * DIA).toISOString();
const senha = 'SenhaForte123';
const SEGREDO = 'segredo-do-webhook';

// ─── 1. A regra (sem servidor) ─────────────────────────────────────────────
{
  const agora = Date.now();
  const emDias = (n) => new Date(agora + n * DIA).toISOString();
  assert.equal(situacaoDaConta({ principal: 1, status: 'suspensa' }).liberada, true, 'a plataforma nunca bloqueia');
  assert.deepEqual(situacaoDaConta({ status: 'teste', teste_ate: emDias(3) }, agora).aviso, 'teste');
  assert.equal(situacaoDaConta({ status: 'teste', teste_ate: emDias(3) }, agora).diasRestantes, 3);
  assert.equal(situacaoDaConta({ status: 'teste', teste_ate: emDias(-1) }, agora).motivo, 'teste_acabou');
  assert.equal(situacaoDaConta({ status: 'ativa', pago_ate: null }, agora).liberada, true, 'ativa sem data: liberada à mão');
  assert.equal(situacaoDaConta({ status: 'ativa', pago_ate: emDias(10) }, agora).aviso, null);
  assert.equal(situacaoDaConta({ status: 'ativa', pago_ate: emDias(-2) }, agora, 5).aviso, 'atrasado', 'venceu: tolerância');
  assert.equal(situacaoDaConta({ status: 'ativa', pago_ate: emDias(-6) }, agora, 5).motivo, 'pagamento_atrasado');
  assert.equal(situacaoDaConta({ status: 'inadimplente', inadimplente_desde: emDias(-1) }, agora, 5).liberada, true);
  assert.equal(situacaoDaConta({ status: 'inadimplente', inadimplente_desde: emDias(-6) }, agora, 5).liberada, false);
  assert.equal(situacaoDaConta({ status: 'cancelada', pago_ate: emDias(4) }, agora).aviso, 'cancelando');
  assert.equal(situacaoDaConta({ status: 'cancelada', pago_ate: emDias(-1) }, agora).motivo, 'cancelada');
  assert.equal(situacaoDaConta({ status: 'suspensa' }, agora).motivo, 'suspensa');
}

// ─── Mercado Pago de mentira ───────────────────────────────────────────────
const mp = { assinaturas: new Map(), pagamentos: new Map(), chamadas: [], seq: 0 };
const servidorMp = http.createServer((req, res) => {
  let corpo = '';
  req.on('data', (c) => (corpo += c));
  req.on('end', () => {
    const json = corpo ? JSON.parse(corpo) : {};
    mp.chamadas.push({ metodo: req.method, url: req.url, auth: req.headers.authorization, corpo: json });
    const responder = (status, dados) => {
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(dados));
    };
    if (req.headers.authorization !== 'Bearer token-de-teste') return responder(401, { message: 'token' });
    let m;
    if (req.method === 'POST' && req.url === '/preapproval') {
      const id = `pre${++mp.seq}abc`;
      const a = { id, status: 'pending', init_point: `https://mp.teste/checkout/${id}`, next_payment_date: null, ...json };
      mp.assinaturas.set(id, a);
      return responder(201, a);
    }
    if ((m = req.url.match(/^\/preapproval\/([^/]+)$/))) {
      const a = mp.assinaturas.get(decodeURIComponent(m[1]));
      if (!a) return responder(404, { message: 'não existe' });
      if (req.method === 'PUT') {
        if (json.status) a.status = json.status;
        if (json.auto_recurring) a.auto_recurring = { ...a.auto_recurring, ...json.auto_recurring };
        if (json.reason) a.reason = json.reason;
      }
      return responder(200, a);
    }
    if ((m = req.url.match(/^\/authorized_payments\/([^/]+)$/))) {
      const p = mp.pagamentos.get(decodeURIComponent(m[1]));
      return p ? responder(200, p) : responder(404, { message: 'não existe' });
    }
    responder(404, { message: 'rota' });
  });
});
await new Promise((r) => servidorMp.listen(0, '127.0.0.1', r));
const MP_API_URL = `http://127.0.0.1:${servidorMp.address().port}`;

/** Notificação como o Mercado Pago manda: ?data.id=…&type=… e o cabeçalho x-signature. */
function notificar(cliente, tipo, id, { segredo = SEGREDO, requestId = crypto.randomUUID() } = {}) {
  const ts = String(Date.now());
  const v1 = crypto.createHmac('sha256', segredo).update(`id:${String(id).toLowerCase()};request-id:${requestId};ts:${ts};`).digest('hex');
  return cliente(`/api/billing/mercadopago?data.id=${encodeURIComponent(id)}&type=${tipo}`, {
    method: 'POST',
    body: { type: tipo, action: 'updated', data: { id } },
    headers: { 'x-signature': `ts=${ts},v1=${v1}`, 'x-request-id': requestId, Origin: 'https://www.mercadopago.com.br' },
  });
}

const env = { SAAS: '1', ZAPFLOW_LIMITE_API: '5000', ZAPFLOW_LIMITE_CADASTRO: '1000', MP_ACCESS_TOKEN: 'token-de-teste', MP_WEBHOOK_SECRET: SEGREDO, MP_API_URL };

try {
  // ─── 2. Assinar, pagar, recusar, trocar, cancelar ────────────────────────
  {
    const { api, stop, novoCliente } = await startTestServer({ env });
    try {
      const anonimo = novoCliente();
      const cadastrar = async (nome, empresa, email) => {
        const c = novoCliente();
        const r = await c('/api/contas/cadastro', { method: 'POST', body: { nome, empresa, email, senha, aceitouTermos: true } });
        assert.equal(r.status, 200, r.text);
        return { c, contaId: r.json.conta.id };
      };
      const ana = await cadastrar('Ana Lima', 'Loja da Ana', 'ana@loja.local');
      const bruno = await cadastrar('Bruno Reis', 'Pet do Bruno', 'bruno@pet.local');
      const assinaturaDe = async (c) => (await c('/api/auth/status')).json.assinatura;

      // Conta nova: em teste, liberada, com aviso de dias.
      let a = await assinaturaDe(ana.c);
      assert.equal(a.status, 'teste');
      assert.equal(a.liberada, true);
      assert.equal(a.aviso, 'teste');
      assert.equal(a.diasRestantes, 7);
      assert.equal(a.podeAssinar, true);
      assert.equal(a.cobrancaConfigurada, true);
      assert.equal((await api('/api/auth/status')).json.assinatura, null, 'a plataforma não tem assinatura');

      const tela = await ana.c('/api/billing/assinatura');
      assert.equal(tela.status, 200);
      assert.deepEqual(tela.json.planos.map((p) => p.id), ['essencial', 'profissional', 'rede']);

      // A plataforma não assina; plano inexistente não vale.
      assert.equal((await api('/api/billing/assinar', { method: 'POST', body: { planoId: 'essencial' } })).status, 400);
      assert.equal((await ana.c('/api/billing/assinar', { method: 'POST', body: { planoId: 'ouro' } })).status, 400);

      // Assinar: cria a assinatura pendente no MP com a conta como referência.
      const r1 = await ana.c('/api/billing/assinar', { method: 'POST', body: { planoId: 'profissional' } });
      assert.equal(r1.status, 200, r1.text);
      assert.match(r1.json.link, /^https:\/\/mp\.teste\/checkout\//);
      const preAna = [...mp.assinaturas.values()].at(-1);
      assert.equal(preAna.external_reference, ana.contaId);
      assert.equal(preAna.payer_email, 'ana@loja.local');
      assert.equal(preAna.auto_recurring.transaction_amount, 197);
      assert.equal(preAna.auto_recurring.currency_id, 'BRL');
      assert.match(preAna.back_url, /\/\?plano=voltou$/);
      // Clicar de novo no mesmo plano reaproveita o link (não cria outra assinatura).
      const r2 = await ana.c('/api/billing/assinar', { method: 'POST', body: { planoId: 'profissional' } });
      assert.equal(r2.json.link, r1.json.link);
      assert.equal(mp.assinaturas.size, 1);

      // Notificação falsa ou sem assinatura: recusada e nada muda.
      assert.equal((await notificar(anonimo, 'subscription_preapproval', preAna.id, { segredo: 'chute' })).status, 401);
      assert.equal((await anonimo(`/api/billing/mercadopago?data.id=${preAna.id}&type=subscription_preapproval`, { method: 'POST', body: {} })).status, 401);
      // Pendente (ainda não pagou): notificação válida, mas não muda nada.
      const pendente = await notificar(anonimo, 'subscription_preapproval', preAna.id);
      assert.equal(pendente.status, 200);
      assert.equal(pendente.json.aplicado, false);
      assert.equal((await assinaturaDe(ana.c)).status, 'teste');

      // Pagou: o MP autoriza; a notificação faz a conta virar ativa até a próxima cobrança.
      preAna.status = 'authorized';
      preAna.next_payment_date = emDias(30);
      const paga = await notificar(anonimo, 'subscription_preapproval', preAna.id);
      assert.equal(paga.status, 200, paga.text);
      assert.equal(paga.json.aplicado, true);
      a = await assinaturaDe(ana.c);
      assert.equal(a.status, 'ativa');
      assert.equal(a.plano.id, 'profissional');
      assert.equal(a.pagoAte, preAna.next_payment_date);
      assert.equal(a.aviso, null);
      // A mesma notificação de novo (o MP repete): não vale duas vezes.
      assert.equal((await notificar(anonimo, 'subscription_preapproval', preAna.id)).json.motivo, 'repetido');
      // Notificação forjada com a assinatura certa mas falando de outra assinatura da Ana: ignorada.
      const velha = { id: 'prevelha', status: 'cancelled', external_reference: ana.contaId };
      mp.assinaturas.set(velha.id, velha);
      assert.equal((await notificar(anonimo, 'subscription_preapproval', velha.id)).json.motivo, 'outra_assinatura');
      assert.equal((await assinaturaDe(ana.c)).status, 'ativa');
      // Referência apontando para a plataforma: ignorada.
      const daPlataforma = { id: 'preplat', status: 'authorized', external_reference: 'conta_qualquer', next_payment_date: emDias(30) };
      mp.assinaturas.set(daPlataforma.id, daPlataforma);
      assert.equal((await notificar(anonimo, 'subscription_preapproval', daPlataforma.id)).json.motivo, 'conta_desconhecida');

      // Cobrança do mês recusada: inadimplente, ainda usa (tolerância), com aviso.
      mp.pagamentos.set('ap1', { id: 'ap1', preapproval_id: preAna.id, payment: { id: 1, status: 'rejected' } });
      assert.equal((await notificar(anonimo, 'subscription_authorized_payment', 'ap1')).json.aplicado, true);
      a = await assinaturaDe(ana.c);
      assert.equal(a.status, 'inadimplente');
      assert.equal(a.liberada, true);
      assert.equal(a.aviso, 'atrasado');
      assert.equal((await ana.c('/api/bootstrap')).status, 200);
      // Passou da tolerância: bloqueia (402), mas plano, status e exportar continuam.
      await api('/api/_teste/conta', { method: 'POST', body: { contaId: ana.contaId, inadimplenteDesde: emDias(-10) } });
      const bloq = await ana.c('/api/bootstrap');
      assert.equal(bloq.status, 402);
      assert.equal(bloq.json.code, 'CONTA_BLOQUEADA');
      assert.equal(bloq.json.motivo, 'pagamento_atrasado');
      assert.equal((await ana.c('/api/contacts', { method: 'POST', body: { name: 'X', phone: '11999990000' } })).status, 402, 'escrita também bloqueia');
      assert.equal((await ana.c('/api/auth/status')).status, 200);
      assert.equal((await ana.c('/api/billing/assinatura')).status, 200);
      assert.equal((await ana.c('/api/customers/export.csv')).status, 200, 'leva os próprios dados');
      assert.equal((await bruno.c('/api/bootstrap')).status, 200, 'o bloqueio é só da conta da Ana');
      // A nova tentativa do MP passou: volta a ativa na hora.
      preAna.next_payment_date = emDias(31);
      mp.pagamentos.set('ap2', { id: 'ap2', preapproval_id: preAna.id, payment: { id: 2, status: 'approved' } });
      assert.equal((await notificar(anonimo, 'subscription_authorized_payment', 'ap2')).json.aplicado, true);
      a = await assinaturaDe(ana.c);
      assert.equal(a.status, 'ativa');
      assert.equal(a.pagoAte, preAna.next_payment_date);
      assert.equal((await ana.c('/api/bootstrap')).status, 200);

      // Trocar de plano com a assinatura paga: só muda o valor lá no MP.
      const troca = await ana.c('/api/billing/assinar', { method: 'POST', body: { planoId: 'rede' } });
      assert.equal(troca.status, 200, troca.text);
      assert.equal(troca.json.trocado, true);
      assert.equal(preAna.auto_recurring.transaction_amount, 397);
      assert.equal((await assinaturaDe(ana.c)).plano.id, 'rede');
      assert.equal((await ana.c('/api/billing/assinar', { method: 'POST', body: { planoId: 'rede' } })).status, 409, 'já assina este');
      assert.equal(mp.assinaturas.size, 3, 'troca não cria assinatura nova');

      // Cancelar: cancela no MP e usa até o fim do período pago.
      const canc = await ana.c('/api/billing/cancelar', { method: 'POST', body: {} });
      assert.equal(canc.status, 200, canc.text);
      assert.equal(preAna.status, 'cancelled');
      a = await assinaturaDe(ana.c);
      assert.equal(a.status, 'cancelada');
      assert.equal(a.liberada, true);
      assert.equal(a.aviso, 'cancelando');
      assert.equal((await notificar(anonimo, 'subscription_preapproval', preAna.id)).json.motivo, 'repetido', 'a notificação do cancelamento não conta de novo');

      // Teste acabou (Bruno): 402 com o motivo certo.
      await api('/api/_teste/conta', { method: 'POST', body: { contaId: bruno.contaId, testeAte: emDias(-1) } });
      const fim = await bruno.c('/api/bootstrap');
      assert.equal(fim.status, 402);
      assert.equal(fim.json.motivo, 'teste_acabou');
      a = await assinaturaDe(bruno.c);
      assert.equal(a.liberada, false);
      assert.match(a.mensagem, /teste acabou/);
      // O dono ainda consegue assinar daqui (o link sai mesmo bloqueado).
      assert.equal((await bruno.c('/api/billing/assinar', { method: 'POST', body: { planoId: 'essencial', emailPagador: 'pagador@mp.local' } })).status, 200);
      assert.equal([...mp.assinaturas.values()].at(-1).payer_email, 'pagador@mp.local');

      // Nenhuma chamada ao MP saiu sem o token.
      assert.ok(mp.chamadas.every((c) => c.auth === 'Bearer token-de-teste'));
    } finally {
      await stop();
    }
  }

  // ─── 3. SaaS sem Mercado Pago configurado ────────────────────────────────
  {
    const { stop, novoCliente } = await startTestServer({ env: { SAAS: '1', ZAPFLOW_LIMITE_CADASTRO: '1000' } });
    try {
      const c = novoCliente();
      await c('/api/contas/cadastro', { method: 'POST', body: { nome: 'Caio Melo', empresa: 'Ótica', email: 'caio@otica.local', senha, aceitouTermos: true } });
      assert.equal((await c('/api/auth/status')).json.assinatura.cobrancaConfigurada, false);
      const r = await c('/api/billing/assinar', { method: 'POST', body: { planoId: 'essencial' } });
      assert.equal(r.status, 503);
      assert.equal(r.json.code, 'COBRANCA_DESLIGADA');
      assert.equal((await notificar(novoCliente(), 'subscription_preapproval', 'pre1')).status, 404);
    } finally {
      await stop();
    }
  }

  // ─── 4. Instalação própria (sem SAAS): nada disso existe ─────────────────
  {
    const { api, stop } = await startTestServer({ env: { MP_ACCESS_TOKEN: 'token-de-teste', MP_WEBHOOK_SECRET: SEGREDO, MP_API_URL } });
    try {
      assert.equal((await api('/api/auth/status')).json.assinatura, undefined);
      assert.equal((await api('/api/billing/assinatura')).status, 404);
      assert.equal((await api('/api/bootstrap')).status, 200);
      assert.equal((await notificar(api, 'subscription_preapproval', 'pre1')).status, 404);
    } finally {
      await stop();
    }
  }
} finally {
  servidorMp.close();
}

console.log('✅ Cobrança, notificações e bloqueio da conta funcionando.');
