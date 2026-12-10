/**
 * SaaS: painel da plataforma. Só o administrador vê as contas, suspende, reativa, estende o teste,
 * dá cortesia, troca o plano e edita os planos.
 *   node scripts/test-plataforma.mjs
 */
import assert from 'node:assert/strict';
import { startTestServer } from './lib/servidor-de-teste.mjs';

const senha = 'SenhaForte123';
const DIA = 86400000;

{
  const { api, stop, novoCliente } = await startTestServer({ env: { SAAS: '1', ZAPFLOW_LIMITE_API: '5000', ZAPFLOW_LIMITE_CADASTRO: '1000' } });
  try {
    const cadastrar = async (nome, empresa, email) => {
      const c = novoCliente();
      const r = await c('/api/contas/cadastro', { method: 'POST', body: { nome, empresa, email, senha, aceitouTermos: true } });
      assert.equal(r.status, 200, r.text);
      return { c, contaId: r.json.conta.id };
    };
    const ana = await cadastrar('Ana Lima', 'Loja da Ana', 'ana@loja.local');
    const bruno = await cadastrar('Bruno Reis', 'Pet do Bruno', 'bruno@pet.local');
    await ana.c('/api/contacts', { method: 'POST', body: { name: 'SEGREDO_DO_CLIENTE', phone: '5521911112222' } });

    // Quem é administrador.
    assert.equal((await api('/api/auth/status')).json.plataformaAdmin, true, 'quem instalou administra a plataforma');
    assert.equal((await ana.c('/api/auth/status')).json.plataformaAdmin, false);
    for (const [m, p] of [
      ['GET', '/api/plataforma/contas'],
      ['GET', `/api/plataforma/contas/${bruno.contaId}`],
      ['POST', `/api/plataforma/contas/${bruno.contaId}/suspender`],
      ['POST', `/api/plataforma/contas/${ana.contaId}/cortesia`],
      ['GET', '/api/plataforma/planos'],
      ['PATCH', '/api/plataforma/planos/essencial'],
    ]) {
      assert.equal((await ana.c(p, { method: m, body: m === 'GET' ? undefined : { precoCentavos: 100 } })).status, 403, `cliente não usa ${m} ${p}`);
    }

    // Lista, totais, busca e filtro.
    let lista = await api('/api/plataforma/contas');
    assert.equal(lista.status, 200, lista.text);
    assert.equal(lista.json.contas.length, 2, 'a conta da plataforma não aparece');
    assert.equal(lista.json.totais.emTeste, 2);
    assert.equal(lista.json.totais.novas7dias, 2);
    const linhaAna = lista.json.contas.find((c) => c.id === ana.contaId);
    assert.equal(linhaAna.dono.email, 'ana@loja.local');
    assert.equal(linhaAna.dono.emailConfirmado, false);
    assert.deepEqual(linhaAna.uso, { empresas: 1, unidades: 1, numeros: 0, usuarios: 1 });
    assert.ok(linhaAna.ultimoAcesso, 'último acesso registrado');
    assert.equal((await api('/api/plataforma/contas?busca=PET')).json.contas.length, 1);
    assert.equal((await api('/api/plataforma/contas?busca=bruno@')).json.contas[0].id, bruno.contaId);

    // Detalhe: pessoas, empresas e unidades. Dados de negócio do cliente não aparecem.
    const det = await api(`/api/plataforma/contas/${ana.contaId}`);
    assert.equal(det.status, 200);
    assert.equal(det.json.pessoas.length, 1);
    assert.equal(det.json.empresas[0].unidades.length, 1);
    assert.ok(!det.text.includes('SEGREDO_DO_CLIENTE'));
    assert.ok(!det.text.includes('password'), 'nada de senha');
    assert.equal((await api('/api/plataforma/contas/conta_nao_existe')).status, 404);

    // Suspender bloqueia na hora; reativar devolve ao teste.
    assert.equal((await api(`/api/plataforma/contas/${ana.contaId}/suspender`, { method: 'POST', body: {} })).status, 200);
    const susp = await ana.c('/api/bootstrap');
    assert.equal(susp.status, 402);
    assert.equal(susp.json.motivo, 'suspensa');
    assert.equal((await api('/api/plataforma/contas?filtro=bloqueadas')).json.contas.length, 1);
    const reat = await api(`/api/plataforma/contas/${ana.contaId}/reativar`, { method: 'POST', body: {} });
    assert.equal(reat.json.conta.status, 'teste');
    assert.equal(reat.json.aviso, null);
    assert.equal((await ana.c('/api/bootstrap')).status, 200);

    // Teste vencido: estender libera e soma a partir de hoje.
    await api('/api/_teste/conta', { method: 'POST', body: { contaId: bruno.contaId, testeAte: new Date(Date.now() - DIA).toISOString() } });
    assert.equal((await bruno.c('/api/bootstrap')).status, 402);
    assert.equal((await api(`/api/plataforma/contas/${bruno.contaId}/estender-teste`, { method: 'POST', body: { dias: 0 } })).status, 400);
    const est = await api(`/api/plataforma/contas/${bruno.contaId}/estender-teste`, { method: 'POST', body: { dias: 10 } });
    assert.equal(est.status, 200, est.text);
    const novoFim = Date.parse(est.json.conta.testeAte);
    assert.ok(Math.abs(novoFim - (Date.now() + 10 * DIA)) < 60000, 'dez dias a partir de agora');
    assert.equal((await bruno.c('/api/bootstrap')).status, 200);

    // Plano da conta: muda os limites.
    assert.equal((await api(`/api/plataforma/contas/${bruno.contaId}/plano`, { method: 'POST', body: { planoId: 'ouro' } })).status, 400);
    assert.equal((await api(`/api/plataforma/contas/${bruno.contaId}/plano`, { method: 'POST', body: { planoId: 'rede' } })).json.conta.limites.plano, 'Rede');
    assert.equal((await bruno.c('/api/auth/status')).json.assinatura.limites.plano, 'Rede');

    // Cortesia: liberada sem cobrar e sem limite (sem plano).
    const cort = await api(`/api/plataforma/contas/${ana.contaId}/cortesia`, { method: 'POST', body: {} });
    assert.equal(cort.json.conta.status, 'ativa');
    assert.equal(cort.json.conta.limites, null);
    lista = await api('/api/plataforma/contas');
    assert.equal(lista.json.totais.cortesia, 1);
    assert.equal(lista.json.totais.receitaMensalCentavos, 0, 'cortesia não é receita');

    // Planos: criar, mudar preço, tirar de venda (quem já tem continua com os limites).
    const planos = await api('/api/plataforma/planos');
    assert.equal(planos.json.planos.length, 3);
    assert.equal(planos.json.planos.find((p) => p.id === 'rede').contas, 1);
    const novo = await api('/api/plataforma/planos', { method: 'POST', body: { nome: 'Clínica Grande', precoCentavos: 99900, limites: { usuarios: 50, numeros: '', empresas: 2 } } });
    assert.equal(novo.status, 200, novo.text);
    assert.equal(novo.json.plano.id, 'clinica-grande');
    assert.deepEqual(novo.json.plano.limites, { usuarios: 50, empresas: 2 }, 'vazio = sem limite');
    assert.equal((await api('/api/plataforma/planos', { method: 'POST', body: { nome: 'Clínica Grande', precoCentavos: 100 } })).status, 409);
    assert.equal((await api('/api/plataforma/planos', { method: 'POST', body: { nome: 'Barato', precoCentavos: 50 } })).status, 400);
    assert.equal((await api('/api/plataforma/planos/essencial', { method: 'PATCH', body: { precoCentavos: 12700 } })).json.plano.precoCentavos, 12700);
    assert.equal((await api('/api/plataforma/planos/rede', { method: 'PATCH', body: { ativo: false } })).status, 200);
    const aVenda = (await bruno.c('/api/billing/assinatura')).json.planos;
    assert.ok(!aVenda.some((p) => p.id === 'rede'), 'fora de venda não aparece para assinar');
    assert.equal(aVenda.find((p) => p.id === 'essencial').precoCentavos, 12700);
    assert.equal((await bruno.c('/api/auth/status')).json.assinatura.limites.plano, 'Rede', 'quem já tinha continua com os limites');
    assert.equal((await bruno.c('/api/billing/assinar', { method: 'POST', body: { planoId: 'rede' } })).status, 400, 'não dá para assinar plano fora de venda');
    for (const id of ['essencial', 'profissional']) await api(`/api/plataforma/planos/${id}`, { method: 'PATCH', body: { ativo: false } });
    assert.equal((await api('/api/plataforma/planos/clinica-grande', { method: 'PATCH', body: { ativo: false } })).status, 409, 'sempre fica um à venda');
  } finally {
    await stop();
  }
}

// ─── Instalação própria: não existe ──────────────────────────────────────
{
  const { api, stop } = await startTestServer();
  try {
    assert.equal((await api('/api/auth/status')).json.plataformaAdmin, undefined);
    assert.equal((await api('/api/plataforma/contas')).status, 404);
  } finally {
    await stop();
  }
}

console.log('✅ Painel da plataforma funcionando.');
