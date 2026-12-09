/**
 * SaaS: depois do prazo de retenção (90 dias sem acesso), os dados da conta são apagados.
 * Antes, o dono recebe um aviso; conta suspensa pela plataforma não é apagada sozinha.
 *   node scripts/test-retencao.mjs
 */
import assert from 'node:assert/strict';
import { startTestServer } from './lib/servidor-de-teste.mjs';

const DIA = 86400000;
const senha = 'SenhaForte123';

// ─── Regra pura ─────────────────────────────────────────────────────────────
{
  process.env.NODE_ENV = 'test';
  process.env.ZAPFLOW_TEST_MEMORY = '1';
  const { prazoDaExclusao, semAcessoDesde } = await import('../server/billing/retencao.mjs');
  const agora = Date.parse('2027-06-01T12:00:00Z');
  const em = (dias) => new Date(agora + dias * DIA).toISOString();
  const op = { tolerancia: 5, retencao: 90, aviso: 7 };
  const conta = (c) => ({ principal: 0, atualizado_em: em(-200), ...c });

  assert.equal(prazoDaExclusao(conta({ status: 'ativa', pago_ate: em(10) }), agora, op).acao, 'nada', 'pagando: nada');
  assert.equal(prazoDaExclusao(conta({ status: 'teste', teste_ate: em(3) }), agora, op).acao, 'nada', 'em teste: nada');
  assert.equal(prazoDaExclusao(conta({ status: 'suspensa', atualizado_em: em(-500) }), agora, op).acao, 'nada', 'suspensa: nunca sozinha');
  assert.equal(prazoDaExclusao(conta({ status: 'ativa', principal: 1, pago_ate: em(-500) }), agora, op).acao, 'nada', 'principal: nunca');
  assert.equal(prazoDaExclusao(conta({ status: 'cancelada', pago_ate: em(-500), dados_apagados_em: em(-1) }), agora, op).acao, 'nada', 'já apagada');

  // Teste acabou há 10 dias: falta muito.
  let p = prazoDaExclusao(conta({ status: 'teste', teste_ate: em(-10) }), agora, op);
  assert.equal(p.acao, 'nada');
  assert.equal(p.apagarEm, em(80));
  // A 7 dias do prazo: avisa.
  assert.equal(prazoDaExclusao(conta({ status: 'teste', teste_ate: em(-84) }), agora, op).acao, 'avisar');
  // Prazo passou e ninguém foi avisado (servidor ficou desligado): avisa e dá mais 7 dias.
  p = prazoDaExclusao(conta({ status: 'cancelada', pago_ate: em(-120) }), agora, op);
  assert.equal(p.acao, 'avisar');
  assert.equal(p.apagarEm, em(7));
  // Avisada há 3 dias: espera.
  assert.equal(prazoDaExclusao(conta({ status: 'cancelada', pago_ate: em(-120), aviso_exclusao_em: em(-3) }), agora, op).acao, 'esperar_aviso');
  // Avisada há 7 dias: apaga.
  assert.equal(prazoDaExclusao(conta({ status: 'cancelada', pago_ate: em(-120), aviso_exclusao_em: em(-7) }), agora, op).acao, 'apagar');
  // Aviso antigo, de antes de a conta voltar e sair de novo: não vale, avisa de novo.
  assert.equal(prazoDaExclusao(conta({ status: 'cancelada', pago_ate: em(-120), aviso_exclusao_em: em(-130) }), agora, op).acao, 'avisar');
  // Atraso conta depois da tolerância.
  assert.equal(semAcessoDesde(conta({ status: 'inadimplente', inadimplente_desde: em(-30) }), agora, 5), agora - 25 * DIA);
  assert.equal(semAcessoDesde(conta({ status: 'ativa', pago_ate: em(-30) }), agora, 5), agora - 25 * DIA);
  console.log('✅ Retenção: regra do prazo (aviso antes, suspensa e principal nunca).');
}

// ─── Servidor de verdade ───────────────────────────────────────────────────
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
    const carla = await cadastrar('Carla Dias', 'Ótica da Carla', 'carla@otica.local');
    assert.equal((await ana.c('/api/contacts', { method: 'POST', body: { name: 'CLIENTE_DA_ANA', phone: '5521911112222' } })).status, 200);
    assert.equal((await bruno.c('/api/contacts', { method: 'POST', body: { name: 'CLIENTE_DO_BRUNO', phone: '5521933334444' } })).status, 200);
    const unidadeAna = (await api(`/api/plataforma/contas/${ana.contaId}`)).json.empresas[0].unidades[0].id;

    const hoje = Date.now();
    const iso = (d) => new Date(hoje + d * DIA).toISOString();
    // Ana cancelou e o período pago acabou há 120 dias; Bruno foi suspenso há muito; Carla, teste acabou há 10 dias.
    await api('/api/_teste/conta', { method: 'POST', body: { contaId: ana.contaId, status: 'cancelada', pagoAte: iso(-120) } });
    await api('/api/_teste/conta', { method: 'POST', body: { contaId: bruno.contaId, status: 'suspensa', pagoAte: iso(-400) } });
    await api('/api/_teste/conta', { method: 'POST', body: { contaId: carla.contaId, testeAte: iso(-10) } });

    // 1ª rodada: só avisa a Ana (e-mail), não apaga nada.
    let r = await api('/api/_teste/retencao', { method: 'POST', body: { agora: iso(0) } });
    assert.deepEqual(r.json.avisadas, [ana.contaId], r.text);
    assert.deepEqual(r.json.apagadas, []);
    const emails = (await api('/api/_teste/emails')).json.emails;
    const aviso = emails.find((e) => e.para === 'ana@loja.local' && /apagados/.test(e.assunto));
    assert.ok(aviso, 'o dono recebe o aviso');
    let det = await api(`/api/plataforma/contas/${ana.contaId}`);
    assert.ok(det.json.conta.exclusao.apagarEm, 'o painel mostra quando apaga');
    assert.ok(det.json.conta.exclusao.avisadaEm);
    assert.equal(det.json.pessoas.length, 1, 'ainda não apagou');

    // Rodar de novo no mesmo dia não manda outro aviso.
    r = await api('/api/_teste/retencao', { method: 'POST', body: { agora: iso(1) } });
    assert.deepEqual(r.json.avisadas, []);
    assert.deepEqual(r.json.apagadas, []);

    // 8 dias depois: apaga a Ana. Bruno (suspenso) e Carla ficam.
    r = await api('/api/_teste/retencao', { method: 'POST', body: { agora: iso(8) } });
    assert.deepEqual(r.json.apagadas, [ana.contaId], r.text);
    assert.deepEqual(r.json.erros, []);

    det = await api(`/api/plataforma/contas/${ana.contaId}`);
    assert.equal(det.status, 200, 'a conta fica como histórico');
    assert.ok(det.json.conta.exclusao.apagadaEm);
    assert.equal(det.json.pessoas.length, 0);
    assert.equal(det.json.empresas.length, 0);
    assert.ok(!det.text.includes('CLIENTE_DA_ANA'));
    for (const acao of ['reativar', 'estender-teste', 'cortesia', 'suspender', 'plano']) {
      assert.equal((await api(`/api/plataforma/contas/${ana.contaId}/${acao}`, { method: 'POST', body: { dias: 7, planoId: null } })).status, 409, `${acao} em conta apagada`);
    }
    const lista = (await api('/api/plataforma/contas')).json;
    assert.equal(lista.totais.apagadas, 1);
    assert.equal((await api('/api/plataforma/contas?filtro=apagadas')).json.contas[0].id, ana.contaId);

    // A sessão da Ana caiu e o login não existe mais.
    assert.notEqual((await ana.c('/api/contacts')).status, 200, 'sessão antiga não abre nada');
    const login = await novoCliente()('/api/auth/login', { method: 'POST', body: { email: 'ana@loja.local', password: senha } });
    assert.notEqual(login.status, 200);
    // O banco da unidade dela foi embora: a unidade não existe mais.
    assert.equal((await api(`/api/plataforma/contas/${ana.contaId}`)).json.empresas.length, 0);
    assert.ok(unidadeAna);

    // Bruno e Carla intactos.
    det = await api(`/api/plataforma/contas/${bruno.contaId}`);
    assert.equal(det.json.pessoas.length, 1);
    assert.equal(det.json.conta.exclusao, null, 'suspensa não entra na fila');
    assert.equal((await api(`/api/plataforma/contas/${carla.contaId}`)).json.pessoas.length, 1);
    await api(`/api/plataforma/contas/${bruno.contaId}/reativar`, { method: 'POST' });
    await api(`/api/plataforma/contas/${bruno.contaId}/cortesia`, { method: 'POST' });
    const contatosBruno = await bruno.c('/api/contacts');
    assert.equal(contatosBruno.status, 200, contatosBruno.text);
    assert.ok(contatosBruno.text.includes('CLIENTE_DO_BRUNO'), 'dados do Bruno continuam');

    // O e-mail da Ana fica livre para um cadastro novo, que começa vazio.
    const nova = await cadastrar('Ana Lima', 'Loja Nova', 'ana@loja.local');
    assert.notEqual(nova.contaId, ana.contaId);
    const contatosNovos = await nova.c('/api/contacts');
    assert.ok(!contatosNovos.text.includes('CLIENTE_DA_ANA'), 'conta nova não herda nada');

    console.log('✅ Retenção: avisa o dono, apaga depois do prazo, mantém o histórico e não toca nas outras contas.');
  } finally {
    await stop();
  }
}
