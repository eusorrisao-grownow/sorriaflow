/**
 * SaaS: cadastro de conta, confirmação de e-mail, "esqueci minha senha" e anti-robô.
 *   node scripts/test-cadastro.mjs
 */
import assert from 'node:assert/strict';
import { startTestServer } from './lib/servidor-de-teste.mjs';

const senha = 'SenhaForte123';
const linkDe = (email, parametro) => {
  const m = email.texto.match(new RegExp(`[?&]${parametro}=([a-f0-9]{64})`));
  assert.ok(m, `o e-mail traz o link com ${parametro}`);
  return m[1];
};

// ─── 1. Cadastro, confirmação e senha ──────────────────────────────────────
{
  const { api, stop, novoCliente } = await startTestServer({ env: { SAAS: '1', ZAPFLOW_LIMITE_API: '5000', ZAPFLOW_LIMITE_CADASTRO: '1000' } });
  try {
    const emails = async () => (await api('/api/_teste/emails')).json.emails;

    // A tela de entrada sabe que o cadastro está aberto.
    const st0 = await novoCliente()('/api/auth/status');
    assert.equal(st0.json.saas, true);
    assert.equal(st0.json.cadastroAberto, true);
    assert.equal(st0.json.turnstileSiteKey, null, 'sem chave, sem desafio anti-robô');

    // Sem aceitar os termos, não cria.
    const semTermos = await novoCliente()('/api/contas/cadastro', { method: 'POST', body: { empresa: 'Loja', nome: 'Ana Lima', email: 'ana@loja.local', senha } });
    assert.equal(semTermos.status, 400);
    assert.equal(semTermos.json.code, 'TERMOS');
    // Senha fraca e e-mail inválido.
    assert.equal((await novoCliente()('/api/contas/cadastro', { method: 'POST', body: { empresa: 'Loja', nome: 'Ana Lima', email: 'ana@loja.local', senha: '123', aceitouTermos: true } })).status, 400);
    assert.equal((await novoCliente()('/api/contas/cadastro', { method: 'POST', body: { empresa: 'Loja', nome: 'Ana Lima', email: 'nao-e-email', senha, aceitouTermos: true } })).status, 400);

    // Cadastro certo: entra na hora, conta em teste e e-mail de confirmação na caixa.
    const ana = novoCliente();
    const cad = await ana('/api/contas/cadastro', { method: 'POST', body: { empresa: 'Loja da Ana', nome: 'Ana Lima', email: 'Ana@Loja.local', senha, aceitouTermos: true } });
    assert.equal(cad.status, 200, cad.text);
    assert.equal(cad.json.conta.status, 'teste');
    assert.ok(cad.json.conta.testeAte > new Date().toISOString(), 'o teste termina no futuro');
    const st1 = await ana('/api/auth/status');
    assert.equal(st1.json.authenticated, true, 'o cadastro já deixa logado');
    assert.equal(st1.json.user.email, 'ana@loja.local', 'e-mail guardado em minúsculas');
    assert.equal(st1.json.emailConfirmado, false);
    assert.equal(st1.json.user.dono, true);

    let caixa = await emails();
    const confirmacao = caixa.filter((e) => e.para === 'ana@loja.local' && e.assunto.includes('Confirme'));
    assert.equal(confirmacao.length, 1, 'chegou um e-mail de confirmação');
    assert.ok(!confirmacao[0].texto.includes(senha), 'a senha nunca vai no e-mail');

    // Reenviar troca o link: o antigo para de valer.
    const tokenVelho = linkDe(confirmacao[0], 'confirmar');
    assert.equal((await ana('/api/auth/reenviar-confirmacao', { method: 'POST', body: {} })).status, 200);
    caixa = await emails();
    const tokenNovo = linkDe(caixa.filter((e) => e.para === 'ana@loja.local' && e.assunto.includes('Confirme')).at(-1), 'confirmar');
    assert.notEqual(tokenNovo, tokenVelho);
    assert.equal((await novoCliente()('/api/auth/confirmar-email', { method: 'POST', body: { token: tokenVelho } })).status, 400, 'link antigo não vale');

    // Confirmar pelo link funciona até deslogado (outro navegador), e só uma vez.
    const conf = await novoCliente()('/api/auth/confirmar-email', { method: 'POST', body: { token: tokenNovo } });
    assert.equal(conf.status, 200, conf.text);
    assert.equal((await novoCliente()('/api/auth/confirmar-email', { method: 'POST', body: { token: tokenNovo } })).status, 400, 'o mesmo link não vale duas vezes');
    assert.equal((await ana('/api/auth/status')).json.emailConfirmado, true);
    assert.equal((await ana('/api/auth/reenviar-confirmacao', { method: 'POST', body: {} })).json.jaConfirmado, true);
    // Lixo no lugar do token.
    for (const token of ['', 'abc', 'x'.repeat(64), undefined]) {
      assert.equal((await novoCliente()('/api/auth/confirmar-email', { method: 'POST', body: { token } })).status, 400);
    }

    // ─── Esqueci minha senha ───
    const visitante = novoCliente();
    const pedido = await visitante('/api/auth/esqueci', { method: 'POST', body: { email: 'ana@loja.local' } });
    assert.equal(pedido.status, 200);
    // E-mail que não existe: exatamente a mesma resposta (não revela quem tem conta) e nenhum e-mail sai.
    const antes = (await emails()).length;
    const fantasma = await visitante('/api/auth/esqueci', { method: 'POST', body: { email: 'ninguem@loja.local' } });
    assert.equal(fantasma.status, 200);
    assert.deepEqual(fantasma.json, pedido.json, 'mesma resposta para e-mail que não existe');
    assert.equal((await emails()).length, antes, 'e nenhum e-mail sai para quem não tem conta');

    const redef = (await emails()).filter((e) => e.para === 'ana@loja.local' && e.assunto.includes('Redefinir')).at(-1);
    const tokenSenha = linkDe(redef, 'redefinir');
    // Link de confirmação não serve para trocar senha (tipos separados).
    assert.equal((await visitante('/api/auth/redefinir', { method: 'POST', body: { token: tokenNovo, senha: 'OutraSenha456' } })).status, 400);
    // Senha fraca: recusa sem gastar o link.
    assert.equal((await visitante('/api/auth/redefinir', { method: 'POST', body: { token: tokenSenha, senha: 'fraca' } })).status, 400);
    const troca = await visitante('/api/auth/redefinir', { method: 'POST', body: { token: tokenSenha, senha: 'OutraSenha456' } });
    assert.equal(troca.status, 200, troca.text);
    assert.equal((await visitante('/api/auth/redefinir', { method: 'POST', body: { token: tokenSenha, senha: 'MaisUma789' } })).status, 400, 'o link da senha vale uma vez só');

    // Trocou a senha: a sessão que estava aberta caiu, a senha velha não entra e a nova entra.
    assert.equal((await ana('/api/auth/status')).json.authenticated, false, 'sessões antigas encerradas');
    assert.equal((await novoCliente().entrar('ana@loja.local', senha)).status, 401);
    assert.equal((await novoCliente().entrar('ana@loja.local', 'OutraSenha456')).status, 200);

    // Limite por caixa: no máximo 3 e-mails de senha por hora para o mesmo endereço.
    const contar = async () => (await emails()).filter((e) => e.para === 'ana@loja.local' && e.assunto.includes('Redefinir')).length;
    const jaTinha = await contar();
    for (let i = 0; i < 5; i++) await visitante('/api/auth/esqueci', { method: 'POST', body: { email: 'ana@loja.local' } });
    assert.ok((await contar()) - jaTinha <= 2, 'não enche a caixa de ninguém');

    // E-mail repetido no cadastro.
    const repetido = await novoCliente()('/api/contas/cadastro', { method: 'POST', body: { empresa: 'Outra', nome: 'Outra Pessoa', email: 'ana@loja.local', senha, aceitouTermos: true } });
    assert.equal(repetido.status, 409);

    console.log('   cadastro, confirmação de e-mail e redefinição de senha: ok');
  } finally {
    stop();
  }
}

// ─── 2. Anti-robô (Turnstile) e limite por IP ──────────────────────────────
{
  const { stop, novoCliente } = await startTestServer({ env: { SAAS: '1', TURNSTILE_SECRET: 'teste-falha', TURNSTILE_SITE_KEY: 'chave-publica' } });
  try {
    const st = await novoCliente()('/api/auth/status');
    assert.equal(st.json.turnstileSiteKey, 'chave-publica', 'a tela recebe a chave pública');
    const corpo = { empresa: 'Robô Ltda', nome: 'Robô', email: 'robo@x.local', senha, aceitouTermos: true };
    const semToken = await novoCliente()('/api/contas/cadastro', { method: 'POST', body: corpo });
    assert.equal(semToken.status, 400);
    assert.equal(semToken.json.code, 'ROBO');
    const reprovado = await novoCliente()('/api/contas/cadastro', { method: 'POST', body: { ...corpo, turnstileToken: 'qualquer' } });
    assert.equal(reprovado.json.code, 'ROBO', 'desafio reprovado: não cria');
    // Limite por IP: 5 cadastros por hora (as 2 tentativas acima já contaram).
    let ultimo;
    for (let i = 0; i < 5; i++) ultimo = await novoCliente()('/api/contas/cadastro', { method: 'POST', body: corpo });
    assert.equal(ultimo.status, 429, 'muitas tentativas do mesmo IP: 429');
  } finally {
    stop();
  }
}
{
  const { stop, novoCliente } = await startTestServer({ env: { SAAS: '1', TURNSTILE_SECRET: 'teste-passa', TURNSTILE_SITE_KEY: 'chave-publica' } });
  try {
    const ok = await novoCliente()('/api/contas/cadastro', { method: 'POST', body: { empresa: 'Gente Ltda', nome: 'Gente', email: 'gente@x.local', senha, aceitouTermos: true, turnstileToken: 'ok' } });
    assert.equal(ok.status, 200, ok.text);
  } finally {
    stop();
  }
}

// ─── 3. Sem SAAS: não há cadastro público ──────────────────────────────────
{
  const { stop, novoCliente } = await startTestServer();
  try {
    const st = await novoCliente()('/api/auth/status');
    assert.equal(st.json.saas, false);
    const r = await novoCliente()('/api/contas/cadastro', { method: 'POST', body: { empresa: 'X', nome: 'X Y', email: 'x@y.local', senha, aceitouTermos: true } });
    assert.notEqual(r.status, 200, 'instalação própria: ninguém se cadastra sozinho');
  } finally {
    stop();
  }
}

console.log('✅ Cadastro, e-mail, senha e anti-robô funcionando.');
