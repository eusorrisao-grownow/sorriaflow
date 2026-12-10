// Contas (SaaS): cada cliente que se cadastra ganha uma conta com a própria empresa,
// a primeira unidade e o dono. Nada de uma conta aparece para outra (ver rede.mjs).
//
// Aqui também ficam os links por e-mail: confirmar o cadastro e redefinir a senha.
//
// O cadastro só existe com SAAS=1. Na instalação própria há uma conta só, a Principal,
// e a pessoa entra pelo /api/auth/setup de sempre. O "esqueci minha senha" vale nas duas.
import crypto from 'node:crypto';
import { uid } from './db.mjs';
import {
  createRateLimiter,
  createSession,
  estenderStatus,
  hashPassword,
  setSessionCookie,
  validatePasswordStrength,
} from './auth-security.mjs';
import { MODO_SAAS, obterConta, redeDb } from './rede.mjs';
import { criarUnidade, dadosDeEndereco } from './rede-routes.mjs';
import { registrarAuditoria } from './auditoria.mjs';
import { enviarEmail, montarEmail } from './email.mjs';

export const DIAS_DE_TESTE = Math.max(0, Number(process.env.SAAS_DIAS_TESTE || 7) || 0);
const NOME_DO_PRODUTO = process.env.PRODUTO_NOME || 'Grownow';

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const texto = (v, max = 120) => String(v ?? '').trim().slice(0, max);
const agora = () => new Date().toISOString();
const sha256 = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');

function erro(status, mensagem, code) {
  return Object.assign(new Error(mensagem), { status, code });
}

// ─── Esquema ────────────────────────────────────────────────────────────────
try {
  redeDb.exec('ALTER TABLE auth_users ADD COLUMN email_confirmado_em TEXT');
} catch {}
redeDb.exec(`
  -- Links de uso único mandados por e-mail. Guarda só o hash: quem lê o banco não ganha link válido.
  CREATE TABLE IF NOT EXISTS auth_tokens (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    tipo TEXT NOT NULL CHECK (tipo IN ('confirmar_email', 'redefinir_senha')),
    token_hash TEXT NOT NULL UNIQUE,
    expira_em TEXT NOT NULL,
    usado_em TEXT,
    criado_em TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_auth_tokens_user ON auth_tokens(user_id, tipo);
`);

const VALIDADE_MIN = { confirmar_email: 3 * 24 * 60, redefinir_senha: 60 };

/** Cria um link novo e invalida os anteriores do mesmo tipo (vale só o último e-mail). */
function criarToken(userId, tipo) {
  const bruto = crypto.randomBytes(32).toString('hex');
  const t = agora();
  redeDb.prepare('UPDATE auth_tokens SET usado_em = ? WHERE user_id = ? AND tipo = ? AND usado_em IS NULL').run(t, userId, tipo);
  redeDb
    .prepare('INSERT INTO auth_tokens (id, user_id, tipo, token_hash, expira_em, usado_em, criado_em) VALUES (?, ?, ?, ?, ?, NULL, ?)')
    .run(uid('tok'), userId, tipo, sha256(bruto), new Date(Date.now() + VALIDADE_MIN[tipo] * 60_000).toISOString(), t);
  return bruto;
}

/** Gasta o link: devolve o id da pessoa, ou null (não existe, já usado, vencido ou de outro tipo). */
function usarToken(bruto, tipo) {
  const valor = String(bruto || '');
  if (!/^[a-f0-9]{64}$/.test(valor)) return null;
  const t = agora();
  // Marca como usado só se ainda valia: dois cliques ao mesmo tempo não usam o mesmo link duas vezes.
  const r = redeDb
    .prepare('UPDATE auth_tokens SET usado_em = ? WHERE token_hash = ? AND tipo = ? AND usado_em IS NULL AND expira_em > ? RETURNING user_id')
    .get(t, sha256(valor), tipo, t);
  return r?.user_id || null;
}

/**
 * Endereço que vai nos links. Com APP_URL, sempre ele. Sem APP_URL, só fora do SaaS (ou nos
 * testes) usa o endereço da requisição: no SaaS, um Host forjado mandaria o link da senha
 * de alguém para o site de um atacante.
 */
export function enderecoDoApp(req) {
  const configurado = String(process.env.APP_URL || '').trim().replace(/\/+$/, '');
  if (configurado) return configurado;
  if (MODO_SAAS && process.env.NODE_ENV !== 'test') return null;
  return `${req.protocol}://${req.get('host')}`;
}

// ─── Robôs: Cloudflare Turnstile ────────────────────────────────────────────
// Com TURNSTILE_SECRET (e TURNSTILE_SITE_KEY na tela), o cadastro exige o desafio.
export const TURNSTILE_SITE_KEY = String(process.env.TURNSTILE_SITE_KEY || '');

async function passouNoTurnstile(token, ip) {
  const segredo = process.env.TURNSTILE_SECRET;
  if (!segredo) return true;
  if (!token) return false;
  // Nos testes não sai para a internet: estes dois segredos dizem o resultado.
  if (process.env.NODE_ENV === 'test' && segredo === 'teste-passa') return true;
  if (process.env.NODE_ENV === 'test' && segredo === 'teste-falha') return false;
  try {
    const r = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ secret: segredo, response: String(token).slice(0, 2048), remoteip: ip || '' }),
      signal: AbortSignal.timeout(10_000),
    });
    return Boolean((await r.json())?.success);
  } catch (err) {
    console.error('[turnstile] não deu para conferir:', err?.message || err);
    return false;
  }
}

// ─── Limites ────────────────────────────────────────────────────────────────
const limite = (padrao) => Number(process.env.ZAPFLOW_LIMITE_CADASTRO) || padrao;
// Por IP: poucos cadastros por hora; pedidos de senha um pouco mais.
const limiteDeCadastro = createRateLimiter({ windowMs: 60 * 60 * 1000, max: limite(5) });
const limiteDeEmail = createRateLimiter({ windowMs: 15 * 60 * 1000, max: limite(10) });
// Por e-mail: no máximo 3 links por hora para a mesma caixa (ninguém enche a caixa de outro).
const pedidosPorEmail = new Map();
function podeMandarPara(email) {
  const k = String(email).toLowerCase();
  const t = Date.now();
  const arr = (pedidosPorEmail.get(k) || []).filter((x) => t - x < 60 * 60 * 1000);
  // Fixo de propósito (não muda nem nos testes): é o que protege a caixa de outra pessoa.
  if (arr.length >= 3) return false;
  arr.push(t);
  pedidosPorEmail.set(k, arr);
  if (pedidosPorEmail.size > 10000) for (const [x, v] of pedidosPorEmail) if (!v.length || t - v[v.length - 1] > 3600000) pedidosPorEmail.delete(x);
  return true;
}

// ─── Criar conta ────────────────────────────────────────────────────────────
/**
 * Cria conta + empresa + primeira unidade + dono, tudo ou nada.
 * Devolve { conta, empresaId, unidade, userId }.
 */
export function criarConta({ nomeEmpresa, segmento = '', dono, unidade = {}, diasDeTeste = DIAS_DE_TESTE }) {
  const nome = texto(nomeEmpresa);
  if (nome.length < 2) throw erro(400, 'Informe o nome da empresa.');
  const nomeDono = texto(dono?.nome);
  const email = texto(dono?.email, 160).toLowerCase();
  const senha = String(dono?.senha || '');
  if (nomeDono.length < 2) throw erro(400, 'Informe seu nome.');
  if (!EMAIL.test(email)) throw erro(400, 'Informe um e-mail válido.');
  const erroSenha = validatePasswordStrength(senha);
  if (erroSenha) throw erro(400, erroSenha);
  // Mesma resposta para qualquer e-mail já usado: não diz de qual conta ele é.
  if (redeDb.prepare('SELECT 1 FROM auth_users WHERE email = ?').get(email)) throw erro(409, 'Este e-mail já tem cadastro. Faça login.', 'EMAIL_EM_USO');

  const t = agora();
  const contaId = uid('conta');
  const empresaId = uid('emp');
  const userId = uid('usr');
  const testeAte = diasDeTeste ? new Date(Date.now() + diasDeTeste * 86400000).toISOString() : null;

  redeDb.exec('BEGIN');
  try {
    redeDb
      .prepare('INSERT INTO contas (id, nome, status, teste_ate, principal, criado_em, atualizado_em) VALUES (?, ?, ?, ?, 0, ?, ?)')
      .run(contaId, nome, testeAte ? 'teste' : 'ativa', testeAte, t, t);
    redeDb
      .prepare('INSERT INTO rede_empresas (id, conta_id, nome, segmento, criado_em, atualizado_em) VALUES (?, ?, ?, ?, ?, ?)')
      .run(empresaId, contaId, nome, texto(segmento), t, t);
    redeDb
      .prepare("INSERT INTO auth_users (id, name, email, role, password_hash, dono, ativo, conta_id, created_at, updated_at) VALUES (?, ?, ?, 'admin', ?, 1, 1, ?, ?, ?)")
      .run(userId, nomeDono, email, hashPassword(senha), contaId, t, t);
    redeDb.exec('COMMIT');
  } catch (err) {
    redeDb.exec('ROLLBACK');
    throw err;
  }

  // A unidade cria o arquivo do banco: fica fora da transação e, se falhar, desfaz o resto.
  let primeira;
  try {
    primeira = criarUnidade({ empresaId, nome: texto(unidade.nome) || 'Matriz', endereco: dadosDeEndereco(unidade), copiarDe: null });
  } catch (err) {
    redeDb.exec('BEGIN');
    redeDb.prepare('DELETE FROM auth_users WHERE id = ?').run(userId);
    redeDb.prepare('DELETE FROM rede_empresas WHERE id = ?').run(empresaId);
    redeDb.prepare('DELETE FROM contas WHERE id = ?').run(contaId);
    redeDb.exec('COMMIT');
    throw err;
  }
  return { conta: obterConta(contaId), empresaId, unidade: primeira, userId };
}

// ─── E-mails ────────────────────────────────────────────────────────────────
async function mandarConfirmacao(req, user) {
  const base = enderecoDoApp(req);
  if (!base) return console.error('[contas] sem APP_URL: o e-mail de confirmação não foi enviado.');
  const link = `${base}/?confirmar=${criarToken(user.id, 'confirmar_email')}`;
  const { html, texto: txt } = montarEmail({
    titulo: `Confirme seu e-mail, ${String(user.name || '').split(' ')[0] || 'tudo certo'}`,
    texto: `Sua conta no ${NOME_DO_PRODUTO} foi criada. Confirme que este e-mail é seu para manter o acesso e receber avisos da sua conta.`,
    botao: 'Confirmar meu e-mail',
    link,
    rodape: 'O link vale por 3 dias. Se não foi você que criou a conta, ignore esta mensagem.',
  });
  await enviarEmail({ para: user.email, assunto: `Confirme seu e-mail no ${NOME_DO_PRODUTO}`, html, texto: txt });
}

async function mandarRedefinicao(req, user) {
  const base = enderecoDoApp(req);
  if (!base) return console.error('[contas] sem APP_URL: o e-mail de redefinir senha não foi enviado.');
  const link = `${base}/?redefinir=${criarToken(user.id, 'redefinir_senha')}`;
  const { html, texto: txt } = montarEmail({
    titulo: 'Redefinir sua senha',
    texto: `Alguém pediu para trocar a senha da sua conta no ${NOME_DO_PRODUTO}. Se foi você, crie uma senha nova pelo botão abaixo.`,
    botao: 'Criar senha nova',
    link,
    rodape: 'O link vale por 1 hora e só funciona uma vez. Se não foi você, ignore: sua senha continua a mesma.',
  });
  await enviarEmail({ para: user.email, assunto: `Redefinir senha no ${NOME_DO_PRODUTO}`, html, texto: txt });
}

// ─── Rotas ──────────────────────────────────────────────────────────────────
export function registerContasRoutes(app) {
  const ipDe = (req) => String(req.ip || '');

  // Esqueci minha senha: a resposta é sempre a mesma, exista o e-mail ou não.
  const RESPOSTA_ESQUECI = { ok: true, mensagem: 'Se este e-mail tiver cadastro, enviamos um link para criar uma senha nova. Confira também o spam.' };
  app.post('/api/auth/esqueci', limiteDeEmail, async (req, res) => {
    const email = texto(req.body?.email, 160).toLowerCase();
    if (!EMAIL.test(email)) return res.status(400).json({ error: 'Informe um e-mail válido.' });
    const user = redeDb.prepare('SELECT id, name, email, ativo FROM auth_users WHERE email = ?').get(email);
    if (user?.ativo && podeMandarPara(email)) {
      await mandarRedefinicao(req, user);
      registrarAuditoria({ tipo: 'login', userId: user.id, userNome: user.name, acao: 'senha_pedida', metodo: 'POST', caminho: '/api/auth/esqueci', ip: ipDe(req), agente: req.headers['user-agent'] });
    }
    res.json(RESPOSTA_ESQUECI);
  });

  // Troca a senha com o link. Quem tem o link provou que o e-mail é dele: confirma também.
  app.post('/api/auth/redefinir', limiteDeEmail, (req, res) => {
    const senha = String(req.body?.senha || '');
    const erroSenha = validatePasswordStrength(senha);
    if (erroSenha) return res.status(400).json({ error: erroSenha });
    const userId = usarToken(req.body?.token, 'redefinir_senha');
    if (!userId) return res.status(400).json({ error: 'Este link não vale mais (já foi usado ou passou de 1 hora). Peça outro.', code: 'LINK_INVALIDO' });
    const user = redeDb.prepare('SELECT id, name, ativo FROM auth_users WHERE id = ?').get(userId);
    if (!user?.ativo) return res.status(400).json({ error: 'Este link não vale mais. Peça outro.', code: 'LINK_INVALIDO' });
    const t = agora();
    redeDb.prepare('UPDATE auth_users SET password_hash = ?, email_confirmado_em = COALESCE(email_confirmado_em, ?), updated_at = ? WHERE id = ?').run(hashPassword(senha), t, t, user.id);
    // Senha nova: todas as sessões abertas (inclusive a de quem pediu o link à toa) caem.
    redeDb.prepare('DELETE FROM auth_sessions WHERE user_id = ?').run(user.id);
    registrarAuditoria({ tipo: 'login', userId: user.id, userNome: user.name, acao: 'senha_redefinida', metodo: 'POST', caminho: '/api/auth/redefinir', ip: ipDe(req), agente: req.headers['user-agent'] });
    res.json({ ok: true, mensagem: 'Senha trocada. Entre com a senha nova.' });
  });

  if (!MODO_SAAS) return;

  // Cadastro público: cria a conta, já entra, começa o período de teste e manda o e-mail de confirmação.
  app.post('/api/contas/cadastro', limiteDeCadastro, async (req, res) => {
    const b = req.body || {};
    if (!(await passouNoTurnstile(b.turnstileToken, ipDe(req)))) {
      return res.status(400).json({ error: 'Não conseguimos confirmar que você não é um robô. Tente de novo.', code: 'ROBO' });
    }
    if (b.aceitouTermos !== true) return res.status(400).json({ error: 'Para criar a conta, aceite os termos de uso.', code: 'TERMOS' });
    let r;
    try {
      r = criarConta({
        nomeEmpresa: b.empresa,
        segmento: b.segmento,
        dono: { nome: b.nome, email: b.email, senha: b.senha },
        unidade: b.unidade || {},
      });
    } catch (err) {
      if (err.status && err.status < 500) return res.status(err.status).json({ error: err.message, code: err.code });
      throw err;
    }
    setSessionCookie(req, res, createSession(r.userId, req));
    registrarAuditoria({ tipo: 'conta', userId: r.userId, userNome: texto(b.nome), contaId: r.conta.id, unidadeId: r.unidade.id, acao: 'cadastro', metodo: 'POST', caminho: '/api/contas/cadastro', ip: ipDe(req), agente: req.headers['user-agent'] });
    const user = redeDb.prepare('SELECT id, name, email FROM auth_users WHERE id = ?').get(r.userId);
    await mandarConfirmacao(req, user);
    res.json({
      ok: true,
      user: { id: user.id, name: user.name, email: user.email, role: 'admin' },
      conta: { id: r.conta.id, nome: r.conta.nome, status: r.conta.status, testeAte: r.conta.teste_ate },
      unidade: { id: r.unidade.id, nome: r.unidade.nome },
    });
  });

  // Link do e-mail de confirmação (funciona logado ou não, até em outro navegador).
  app.post('/api/auth/confirmar-email', limiteDeEmail, (req, res) => {
    const userId = usarToken(req.body?.token, 'confirmar_email');
    if (!userId) return res.status(400).json({ error: 'Este link não vale mais (já foi usado ou venceu). Peça outro pelo aviso no painel.', code: 'LINK_INVALIDO' });
    redeDb.prepare('UPDATE auth_users SET email_confirmado_em = COALESCE(email_confirmado_em, ?) WHERE id = ?').run(agora(), userId);
    res.json({ ok: true, mensagem: 'E-mail confirmado. Obrigado!' });
  });

  // Mandar de novo (logado).
  app.post('/api/auth/reenviar-confirmacao', limiteDeEmail, async (req, res) => {
    if (req.authType !== 'session' || !req.authUser) return res.status(403).json({ error: 'Entre na sua conta primeiro.' });
    const user = redeDb.prepare('SELECT id, name, email, email_confirmado_em FROM auth_users WHERE id = ?').get(req.authUser.id);
    if (user.email_confirmado_em) return res.json({ ok: true, jaConfirmado: true });
    if (!podeMandarPara(user.email)) return res.status(429).json({ error: 'Já mandamos alguns e-mails agora há pouco. Confira o spam ou tente daqui a uma hora.' });
    await mandarConfirmacao(req, user);
    res.json({ ok: true, mensagem: `Enviamos de novo para ${user.email}.` });
  });

  // Só nos testes: os e-mails "enviados", para os testes clicarem nos links.
  if (process.env.NODE_ENV === 'test') {
    app.get('/api/_teste/emails', async (_req, res) => {
      const { emailsDeTeste } = await import('./email.mjs');
      res.json({ emails: emailsDeTeste() });
    });
  }
}

/** Para o /api/auth/status: o que a tela de entrada precisa saber. */
estenderStatus((user) => infoDoCadastro(user));
export function infoDoCadastro(user) {
  if (!MODO_SAAS) return { saas: false };
  const confirmado = user ? Boolean(redeDb.prepare('SELECT email_confirmado_em FROM auth_users WHERE id = ?').get(user.id)?.email_confirmado_em) : null;
  return { saas: true, cadastroAberto: true, diasDeTeste: DIAS_DE_TESTE, turnstileSiteKey: TURNSTILE_SITE_KEY || null, emailConfirmado: confirmado };
}
