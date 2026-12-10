/**
 * E-mail pelo Resend: chave e remetente vão certos, erros do Resend viram mensagem clara,
 * e o painel da plataforma mostra a situação e manda um e-mail de teste.
 * Usa um Resend simulado (RESEND_API_URL); nada sai para a internet.
 *   node scripts/test-email-resend.mjs
 */
import assert from 'node:assert/strict';
import http from 'node:http';
import { startTestServer } from './lib/servidor-de-teste.mjs';

const recebidos = [];
let resposta = { status: 200, corpo: { id: 'email_1' } };
const resend = http.createServer((req, res) => {
  let corpo = '';
  req.on('data', (c) => (corpo += c));
  req.on('end', () => {
    recebidos.push({ auth: req.headers.authorization, corpo: JSON.parse(corpo || '{}') });
    res.writeHead(resposta.status, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(resposta.corpo));
  });
});
await new Promise((r) => resend.listen(0, '127.0.0.1', r));
const RESEND_API_URL = `http://127.0.0.1:${resend.address().port}/emails`;
const env = {
  SAAS: '1',
  ZAPFLOW_LIMITE_API: '5000',
  ZAPFLOW_LIMITE_CADASTRO: '1000',
  RESEND_API_URL,
  RESEND_API_KEY: 're_chave_de_teste',
  EMAIL_FROM: 'Grownow <nao-responda@grownow.local>',
  APP_URL: 'https://app.grownow.local',
};

try {
  {
    const { api, stop, novoCliente } = await startTestServer({ env });
    try {
      const saude = (await api('/api/plataforma/saude')).json.email;
      assert.equal(saude.configurado, true);
      assert.deepEqual(saude.problemas, []);
      assert.ok(!JSON.stringify(saude).includes('re_chave_de_teste'), 'a chave nunca aparece no painel');

      // E-mail de teste para o administrador.
      let r = await api('/api/plataforma/email-teste', { method: 'POST' });
      assert.equal(r.status, 200, r.text);
      const teste = recebidos.at(-1);
      assert.equal(teste.auth, 'Bearer re_chave_de_teste');
      assert.equal(teste.corpo.from, env.EMAIL_FROM);
      assert.deepEqual(teste.corpo.to, [r.json.para]);
      assert.match(teste.corpo.subject, /teste de e-mail/);
      assert.ok(teste.corpo.html.includes('https://app.grownow.local'));
      assert.ok((await api('/api/plataforma/saude')).json.email.ultimoOk);

      // Cadastro manda a confirmação pelo Resend, com o link do APP_URL.
      const c = novoCliente();
      r = await c('/api/contas/cadastro', { method: 'POST', body: { nome: 'Dora Lins', empresa: 'Doces da Dora', email: 'dora@doces.local', senha: 'SenhaForte123', aceitouTermos: true } });
      assert.equal(r.status, 200, r.text);
      const conf = recebidos.find((e) => e.corpo.to?.[0] === 'dora@doces.local');
      assert.ok(conf, 'confirmação de cadastro enviada');
      assert.ok(conf.corpo.html.includes('https://app.grownow.local/'), 'link sai do APP_URL');

      // Cliente não manda e-mail de teste.
      assert.equal((await c('/api/plataforma/email-teste', { method: 'POST' })).status, 403);

      // Domínio não verificado: erro explicado e registrado na saúde.
      resposta = { status: 403, corpo: { statusCode: 403, message: 'The grownow.local domain is not verified. Please, add and verify your domain.' } };
      r = await api('/api/plataforma/email-teste', { method: 'POST' });
      assert.equal(r.status, 502);
      assert.match(r.json.error, /domínio do remetente não está verificado/);
      assert.match((await api('/api/plataforma/saude')).json.email.ultimoErro.mensagem, /não está verificado/);

      // Chave errada.
      resposta = { status: 401, corpo: { statusCode: 401, message: 'API key is invalid' } };
      r = await api('/api/plataforma/email-teste', { method: 'POST' });
      assert.match(r.json.error, /confira a RESEND_API_KEY/);

      // Voltou a funcionar: o erro some da saúde.
      resposta = { status: 200, corpo: { id: 'email_2' } };
      assert.equal((await api('/api/plataforma/email-teste', { method: 'POST' })).status, 200);
      assert.equal((await api('/api/plataforma/saude')).json.email.ultimoErro, null);
    } finally {
      await stop();
    }
  }

  // Sem configuração: o painel diz o que falta e o teste não é enviado.
  {
    const { api, stop } = await startTestServer({ env: { ...env, RESEND_API_KEY: '', EMAIL_FROM: 'sem-formato' } });
    try {
      const saude = (await api('/api/plataforma/saude')).json.email;
      assert.equal(saude.configurado, false);
      assert.ok(saude.problemas.some((p) => /RESEND_API_KEY/.test(p)));
      assert.ok(saude.problemas.some((p) => /EMAIL_FROM/.test(p)));
      const antes = recebidos.length;
      const r = await api('/api/plataforma/email-teste', { method: 'POST' });
      assert.equal(r.status, 400);
      assert.match(r.json.error, /falta RESEND_API_KEY/);
      assert.equal(recebidos.length, antes);
    } finally {
      await stop();
    }
  }
  console.log('✅ E-mail pelo Resend: envio, erros explicados e teste pelo painel funcionando.');
} finally {
  resend.close();
}
