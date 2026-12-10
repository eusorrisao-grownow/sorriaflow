/**
 * SaaS: limites do plano (empresas, unidades, números de WhatsApp, pessoas) e troca de plano.
 *   node scripts/test-limites.mjs
 */
import assert from 'node:assert/strict';
import { startTestServer } from './lib/servidor-de-teste.mjs';

const senha = 'SenhaForte123';
let n = 0;
const email = () => `pessoa${++n}@loja.local`;
const numero = (nome) => ({ nome, cor: '#16a34a', provedor: 'evolution', config: { url: 'https://evo.exemplo.invalid', apiKey: 'chave', instancia: nome.toLowerCase() } });

// ─── 1. Com SAAS: o teste grátis segue o plano mais barato (Essencial) ─────
{
  const { api, stop, novoCliente } = await startTestServer({ env: { SAAS: '1', ZAPFLOW_LIMITE_API: '5000', ZAPFLOW_LIMITE_CADASTRO: '1000' } });
  try {
    const ana = novoCliente();
    const cad = await ana('/api/contas/cadastro', { method: 'POST', body: { nome: 'Ana Lima', empresa: 'Loja da Ana', email: 'ana@loja.local', senha, aceitouTermos: true } });
    assert.equal(cad.status, 200, cad.text);
    const contaId = cad.json.conta.id;
    const empresaId = (await ana('/api/rede')).json.empresas[0].id;
    const assinatura = async () => (await ana('/api/auth/status')).json.assinatura;

    let a = await assinatura();
    assert.equal(a.limites.plano, 'Essencial');
    assert.deepEqual(a.uso, { empresas: 1, unidades: 1, numeros: 0, usuarios: 1 });

    // Unidade e empresa: o Essencial dá 1 de cada, e o cadastro já usou.
    const unid = await ana('/api/rede/unidades', { method: 'POST', body: { empresaId, nome: 'Filial' } });
    assert.equal(unid.status, 403, unid.text);
    assert.equal(unid.json.code, 'LIMITE_DO_PLANO');
    assert.equal(unid.json.recurso, 'unidades');
    assert.match(unid.json.error, /Essencial permite até 1 unidade/);
    const emp = await ana('/api/rede/empresas', { method: 'POST', body: { nome: 'Segunda' } });
    assert.equal(emp.status, 403);
    assert.equal(emp.json.recurso, 'empresas');
    assert.equal((await ana('/api/rede')).json.empresas.length, 1, 'nada foi criado');

    // Pessoas: 3 no total (a dona conta).
    const p1 = await ana('/api/rede/pessoas', { method: 'POST', body: { nome: 'Pessoa Um', email: email(), senha } });
    assert.equal(p1.status, 200, p1.text);
    assert.equal((await ana('/api/rede/pessoas', { method: 'POST', body: { nome: 'Pessoa Dois', email: email(), senha } })).status, 200);
    const p3 = await ana('/api/rede/pessoas', { method: 'POST', body: { nome: 'Pessoa Três', email: email(), senha } });
    assert.equal(p3.status, 403);
    assert.equal(p3.json.recurso, 'usuarios');
    // Desativar libera a vaga; reativar quando está cheio, não.
    assert.equal((await ana(`/api/rede/pessoas/${p1.json.pessoa.id}/desativar`, { method: 'POST', body: {} })).status, 200);
    assert.equal((await ana('/api/rede/pessoas', { method: 'POST', body: { nome: 'Pessoa Três', email: email(), senha } })).status, 200);
    const reat = await ana(`/api/rede/pessoas/${p1.json.pessoa.id}/reativar`, { method: 'POST', body: {} });
    assert.equal(reat.status, 403);
    assert.equal(reat.json.code, 'LIMITE_DO_PLANO');

    // Números de WhatsApp: 1. O botão antigo "Conectar" também respeita, quando criaria um.
    assert.equal((await ana('/api/whatsapp/numeros', { method: 'POST', body: numero('Vendas') })).status, 200);
    const num2 = await ana('/api/whatsapp/numeros', { method: 'POST', body: numero('Suporte') });
    assert.equal(num2.status, 403);
    assert.equal(num2.json.recurso, 'numeros');
    a = await assinatura();
    assert.deepEqual(a.uso, { empresas: 1, unidades: 1, numeros: 1, usuarios: 3 });

    // Plano Profissional (3 unidades, 3 números, 10 pessoas, 1 empresa).
    await api('/api/_teste/conta', { method: 'POST', body: { contaId, planoId: 'profissional' } });
    assert.equal((await ana('/api/rede/unidades', { method: 'POST', body: { empresaId, nome: 'Filial 1' } })).status, 200);
    const f2 = await ana('/api/rede/unidades', { method: 'POST', body: { empresaId, nome: 'Filial 2' } });
    assert.equal(f2.status, 200);
    assert.equal((await ana('/api/rede/unidades', { method: 'POST', body: { empresaId, nome: 'Filial 3' } })).status, 403, 'a 4ª unidade passa de 3');
    assert.equal((await ana('/api/rede/empresas', { method: 'POST', body: { nome: 'Segunda' } })).status, 403, 'continua 1 empresa');
    assert.equal((await ana('/api/whatsapp/numeros', { method: 'POST', body: numero('Suporte') })).status, 200);
    assert.equal((await ana(`/api/rede/pessoas/${p1.json.pessoa.id}/reativar`, { method: 'POST', body: {} })).status, 200);
    // Arquivar libera a vaga de unidade; reativar cheia não passa.
    assert.equal((await ana(`/api/rede/unidades/${f2.json.unidade.id}/arquivar`, { method: 'POST', body: {} })).status, 200);
    assert.equal((await ana('/api/rede/unidades', { method: 'POST', body: { empresaId, nome: 'Filial 3' } })).status, 200);
    assert.equal((await ana(`/api/rede/unidades/${f2.json.unidade.id}/reativar`, { method: 'POST', body: {} })).status, 403);

    // Voltar para o Essencial com 3 unidades e 4 pessoas: recusado, dizendo o que sobra.
    const desce = await ana('/api/billing/assinar', { method: 'POST', body: { planoId: 'essencial' } });
    assert.equal(desce.status, 409);
    assert.equal(desce.json.code, 'ACIMA_DO_PLANO');
    assert.match(desce.json.error, /3 unidades/);
    // Para cima passa da conferência (aqui para na cobrança, que não está configurada).
    assert.equal((await ana('/api/billing/assinar', { method: 'POST', body: { planoId: 'rede' } })).status, 503);

    // Conta ativa sem plano (cortesia dada pela plataforma): sem limite.
    await api('/api/_teste/conta', { method: 'POST', body: { contaId, status: 'ativa', planoId: null } });
    assert.equal((await assinatura()).limites, null);
    assert.equal((await ana('/api/rede/empresas', { method: 'POST', body: { nome: 'Segunda' } })).status, 200);

    // A plataforma (conta Principal) não tem limite.
    for (const nome of ['P1', 'P2', 'P3']) assert.equal((await api('/api/rede/empresas', { method: 'POST', body: { nome } })).status, 200);
  } finally {
    await stop();
  }
}

// ─── 2. SAAS_PLANO_TESTE escolhe o plano do teste ──────────────────────────
{
  const { stop, novoCliente } = await startTestServer({ env: { SAAS: '1', SAAS_PLANO_TESTE: 'rede', ZAPFLOW_LIMITE_CADASTRO: '1000' } });
  try {
    const c = novoCliente();
    await c('/api/contas/cadastro', { method: 'POST', body: { nome: 'Caio Melo', empresa: 'Ótica', email: 'caio@otica.local', senha, aceitouTermos: true } });
    assert.equal((await c('/api/auth/status')).json.assinatura.limites.plano, 'Rede');
    assert.equal((await c('/api/rede/empresas', { method: 'POST', body: { nome: 'Ótica 2' } })).status, 200);
  } finally {
    await stop();
  }
}

// ─── 3. Instalação própria: sem limite nenhum ──────────────────────────────
{
  const { api, stop } = await startTestServer();
  try {
    for (const nome of ['E1', 'E2']) assert.equal((await api('/api/rede/empresas', { method: 'POST', body: { nome } })).status, 200);
    assert.equal((await api('/api/whatsapp/numeros', { method: 'POST', body: numero('Alfa') })).status, 200);
    assert.equal((await api('/api/whatsapp/numeros', { method: 'POST', body: numero('Beta') })).status, 200);
  } finally {
    await stop();
  }
}

console.log('✅ Limites do plano funcionando.');
