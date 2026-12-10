// Painel da plataforma (SaaS): só o administrador da plataforma (você) vê todas as contas,
// suspende, reativa, estende o teste, dá cortesia, troca o plano e edita os planos.
// Os dados de negócio dos clientes (contatos, conversas…) não aparecem aqui: só conta, uso e cobrança.
import { redeDb, MODO_SAAS, obterConta, ID_CONTA_PRINCIPAL } from './rede.mjs';
import { estenderStatus } from './auth-security.mjs';
import { situacaoDaConta } from './billing/situacao.mjs';
import { planoDaConta } from './billing/eventos.mjs';
import { usoDaConta, planoQueVale } from './billing/limites.mjs';
import { reconciliarNumerosDasContas } from './billing/numeros.mjs';
import { estadoDoBackup } from './backup-diario.mjs';
import { estadoDoEmail, enviarEmail, montarEmail } from './email.mjs';
import { prazoDaExclusao, exclusaoAutomaticaLigada } from './billing/retencao.mjs';
import { bancosAbertos } from './rede.mjs';

try {
  redeDb.exec('ALTER TABLE auth_users ADD COLUMN plataforma_admin INTEGER NOT NULL DEFAULT 0');
} catch {}

/**
 * Administrador da plataforma: quem tem a marca plataforma_admin. Enquanto ninguém tem,
 * vale o dono da conta Principal (quem fez a instalação).
 */
export function ehAdminDaPlataforma(user) {
  if (!MODO_SAAS || !user?.id) return false;
  const u = redeDb.prepare('SELECT dono, conta_id, plataforma_admin, ativo FROM auth_users WHERE id = ?').get(user.id);
  if (!u || !u.ativo) return false;
  if (u.plataforma_admin) return true;
  const alguem = redeDb.prepare('SELECT 1 FROM auth_users WHERE plataforma_admin = 1 AND ativo = 1 LIMIT 1').get();
  return !alguem && Boolean(u.dono) && u.conta_id === ID_CONTA_PRINCIPAL;
}

estenderStatus((user) => (MODO_SAAS && user ? { plataformaAdmin: ehAdminDaPlataforma(user) } : {}));

const agora = () => new Date().toISOString();
const DIA = 86400000;
const erro = (status, mensagem) => Object.assign(new Error(mensagem), { status });

function exigirAdmin(req) {
  if (!MODO_SAAS) throw erro(404, 'Painel da plataforma só existe no modo SaaS.');
  if (!ehAdminDaPlataforma(req.authUser)) throw erro(403, 'Só o administrador da plataforma.');
}

function contaCliente(id, { alterar = true } = {}) {
  const conta = obterConta(id);
  if (!conta || conta.principal) throw erro(404, 'Conta não encontrada.');
  // Dados apagados pela retenção: a conta fica só como histórico, sem pessoas nem unidades.
  if (alterar && conta.dados_apagados_em) throw erro(409, 'Os dados desta conta já foram apagados.');
  return conta;
}

function ultimoAcesso(contaId) {
  const s = redeDb.prepare('SELECT MAX(s.last_seen_at) AS em FROM auth_sessions s JOIN auth_users u ON u.id = s.user_id WHERE u.conta_id = ?').get(contaId)?.em;
  const l = redeDb.prepare("SELECT MAX(created_at) AS em FROM auth_audit_log WHERE conta_id = ? AND event = 'login_ok'").get(contaId)?.em;
  return [s, l].filter(Boolean).sort().at(-1) || null;
}

function resumo(conta, { comUso = true } = {}) {
  const dono = redeDb.prepare('SELECT id, name, email, email_confirmado_em FROM auth_users WHERE conta_id = ? AND dono = 1 ORDER BY created_at LIMIT 1').get(conta.id);
  const plano = conta.plano_id ? planoDaConta(conta.plano_id) : null;
  const limites = planoQueVale(conta);
  return {
    id: conta.id,
    nome: conta.nome,
    status: conta.status,
    situacao: situacaoDaConta(conta),
    plano: plano ? { id: plano.id, nome: plano.nome, precoCentavos: plano.precoCentavos } : null,
    limites: limites ? { plano: limites.nome, ...limites.limites } : null,
    testeAte: conta.teste_ate,
    pagoAte: conta.pago_ate,
    inadimplenteDesde: conta.inadimplente_desde,
    canceladaEm: conta.cancelada_em,
    provedor: conta.provedor,
    temAssinatura: Boolean(conta.provedor_assinatura_id),
    criadoEm: conta.criado_em,
    ultimoAcesso: ultimoAcesso(conta.id),
    dono: dono ? { nome: dono.name, email: dono.email, emailConfirmado: Boolean(dono.email_confirmado_em) } : null,
    uso: comUso ? usoDaConta(conta.id) : null,
    exclusao: dadosDaExclusao(conta),
  };
}

/** Quando os dados da conta serão (ou foram) apagados pela retenção. */
function dadosDaExclusao(conta) {
  if (conta.dados_apagados_em) return { apagadaEm: conta.dados_apagados_em };
  const p = prazoDaExclusao(conta);
  if (!p.apagarEm) return null;
  return { apagarEm: p.apagarEm, avisadaEm: conta.aviso_exclusao_em || null, automatica: exclusaoAutomaticaLigada() };
}

/** Receita mensal: contas ativas, pagas em dia, com assinatura (cortesia não conta). */
function totais(contas) {
  const por = (f) => contas.filter(f).length;
  return {
    contas: contas.length,
    emTeste: por((c) => c.status === 'teste' && c.situacao.liberada),
    pagantes: por((c) => c.status === 'ativa' && c.temAssinatura && c.situacao.liberada),
    cortesia: por((c) => c.status === 'ativa' && !c.temAssinatura),
    atrasadas: por((c) => c.situacao.aviso === 'atrasado'),
    bloqueadas: por((c) => !c.situacao.liberada && !c.exclusao?.apagadaEm),
    apagadas: por((c) => Boolean(c.exclusao?.apagadaEm)),
    receitaMensalCentavos: contas.filter((c) => c.status === 'ativa' && c.temAssinatura && c.situacao.liberada && c.plano).reduce((s, c) => s + c.plano.precoCentavos, 0),
    novas7dias: por((c) => Date.parse(c.criadoEm) > Date.now() - 7 * DIA),
  };
}

function atualizar(contaId, campos) {
  const chaves = Object.keys(campos);
  redeDb.prepare(`UPDATE contas SET ${chaves.map((k) => `${k} = ?`).join(', ')}, atualizado_em = ? WHERE id = ?`).run(...chaves.map((k) => campos[k]), agora(), contaId);
  console.log(`[plataforma] conta ${contaId}: ${chaves.map((k) => `${k}=${campos[k]}`).join(', ')}`);
  // Suspendeu, reativou, estendeu: o WhatsApp por QR sai do ar ou volta na hora.
  reconciliarNumerosDasContas().catch(() => {});
}

const LIMITES = ['empresas', 'unidades', 'numeros', 'usuarios'];
function lerLimites(entrada) {
  const limites = {};
  for (const k of LIMITES) {
    const v = entrada?.[k];
    if (v === null || v === undefined || v === '') continue; // sem limite
    const n = Math.floor(Number(v));
    if (!Number.isFinite(n) || n < 1 || n > 100000) throw erro(400, `Limite de ${k} inválido.`);
    limites[k] = n;
  }
  return limites;
}

const formatarPlano = (p) => ({ id: p.id, nome: p.nome, precoCentavos: p.preco_centavos, limites: JSON.parse(p.limites || '{}'), ativo: Boolean(p.ativo), ordem: p.ordem });

export function registerPlataformaRoutes(app) {
  const rota = (fn) => async (req, res) => {
    try {
      exigirAdmin(req);
      await fn(req, res);
    } catch (err) {
      if (!err.status) console.error('[plataforma]', err);
      res.status(err.status || 500).json({ error: err.status ? err.message : 'Não foi possível concluir.' });
    }
  };

  app.get(
    '/api/plataforma/contas',
    rota((req, res) => {
      const busca = String(req.query.busca || '').trim().toLowerCase();
      let contas = redeDb.prepare('SELECT * FROM contas WHERE principal = 0 ORDER BY criado_em DESC').all().map((c) => resumo(c));
      const tudo = totais(contas);
      if (busca) contas = contas.filter((c) => c.nome.toLowerCase().includes(busca) || c.dono?.email.includes(busca) || c.dono?.nome.toLowerCase().includes(busca));
      const filtro = String(req.query.filtro || '');
      const FILTROS = {
        teste: (c) => c.status === 'teste' && c.situacao.liberada,
        pagantes: (c) => c.status === 'ativa' && c.temAssinatura && c.situacao.liberada,
        cortesia: (c) => c.status === 'ativa' && !c.temAssinatura,
        atrasadas: (c) => c.situacao.aviso === 'atrasado',
        bloqueadas: (c) => !c.situacao.liberada && !c.exclusao?.apagadaEm,
        apagadas: (c) => Boolean(c.exclusao?.apagadaEm),
      };
      if (FILTROS[filtro]) contas = contas.filter(FILTROS[filtro]);
      res.json({ contas, totais: tudo });
    })
  );

  app.get(
    '/api/plataforma/contas/:id',
    rota((req, res) => {
      const conta = contaCliente(req.params.id, { alterar: false });
      const pessoas = redeDb
        .prepare('SELECT id, name AS nome, email, dono, ativo, email_confirmado_em, created_at FROM auth_users WHERE conta_id = ? ORDER BY dono DESC, created_at')
        .all(conta.id)
        .map((p) => ({ id: p.id, nome: p.nome, email: p.email, dono: Boolean(p.dono), ativo: Boolean(p.ativo), emailConfirmado: Boolean(p.email_confirmado_em), criadoEm: p.created_at }));
      const empresas = redeDb
        .prepare('SELECT id, nome, status FROM rede_empresas WHERE conta_id = ? ORDER BY criado_em')
        .all(conta.id)
        .map((e) => ({ ...e, unidades: redeDb.prepare('SELECT id, nome, status FROM rede_unidades WHERE empresa_id = ? ORDER BY principal DESC, criado_em').all(e.id) }));
      const cobrancas = redeDb.prepare('SELECT provedor, evento_id AS id, tipo, criado_em AS em FROM billing_eventos WHERE conta_id = ? ORDER BY criado_em DESC LIMIT 30').all(conta.id);
      res.json({ conta: resumo(conta), pessoas, empresas, cobrancas });
    })
  );

  // ─── Ações na conta ────────────────────────────────────────────────────
  app.post(
    '/api/plataforma/contas/:id/suspender',
    rota((req, res) => {
      const conta = contaCliente(req.params.id);
      atualizar(conta.id, { status: 'suspensa' });
      res.json({ ok: true, conta: resumo(obterConta(conta.id)) });
    })
  );

  // Reativar devolve a conta ao que ela era: paga (se tem data paga) ou em teste.
  app.post(
    '/api/plataforma/contas/:id/reativar',
    rota((req, res) => {
      const conta = contaCliente(req.params.id);
      const status = conta.pago_ate ? (conta.cancelada_em ? 'cancelada' : 'ativa') : 'teste';
      atualizar(conta.id, { status, inadimplente_desde: null });
      const r = resumo(obterConta(conta.id));
      res.json({ ok: true, conta: r, aviso: r.situacao.liberada ? null : 'Reativada, mas o teste ou o período pago já venceu: estenda o teste ou dê cortesia.' });
    })
  );

  app.post(
    '/api/plataforma/contas/:id/estender-teste',
    rota((req, res) => {
      const conta = contaCliente(req.params.id);
      const dias = Math.floor(Number(req.body?.dias));
      if (!Number.isFinite(dias) || dias < 1 || dias > 365) throw erro(400, 'Informe de 1 a 365 dias.');
      if (conta.status === 'ativa' && conta.provedor_assinatura_id) throw erro(409, 'Esta conta já paga a assinatura.');
      const base = Math.max(Date.now(), Date.parse(conta.teste_ate || '') || 0);
      atualizar(conta.id, { status: 'teste', teste_ate: new Date(base + dias * DIA).toISOString(), inadimplente_desde: null });
      res.json({ ok: true, conta: resumo(obterConta(conta.id)) });
    })
  );

  // Cortesia: liberada sem cobrança, até você mudar (ativa sem data paga e sem assinatura).
  app.post(
    '/api/plataforma/contas/:id/cortesia',
    rota((req, res) => {
      const conta = contaCliente(req.params.id);
      if (conta.provedor_assinatura_id && conta.status === 'ativa') throw erro(409, 'Esta conta tem assinatura ativa: cancele a assinatura antes.');
      atualizar(conta.id, { status: 'ativa', pago_ate: null, inadimplente_desde: null, cancelada_em: null, provedor_assinatura_id: null });
      res.json({ ok: true, conta: resumo(obterConta(conta.id)) });
    })
  );

  // Plano da conta (define os limites). Não muda o valor cobrado no Mercado Pago.
  app.post(
    '/api/plataforma/contas/:id/plano',
    rota((req, res) => {
      const conta = contaCliente(req.params.id);
      const planoId = req.body?.planoId ? String(req.body.planoId) : null;
      if (planoId && !redeDb.prepare('SELECT 1 FROM planos WHERE id = ?').get(planoId)) throw erro(400, 'Plano não encontrado.');
      atualizar(conta.id, { plano_id: planoId });
      res.json({ ok: true, conta: resumo(obterConta(conta.id)) });
    })
  );

  // Saúde da instalação: backup diário, bancos abertos e memória.
  app.get(
    '/api/plataforma/saude',
    rota((_req, res) => {
      const mem = process.memoryUsage();
      res.json({ backup: estadoDoBackup(), email: estadoDoEmail(), bancosAbertos: bancosAbertos(), memoriaMb: Math.round(mem.rss / 1048576), ligadoHaHoras: Math.round(process.uptime() / 360) / 10 });
    })
  );

  // Manda um e-mail de teste para o próprio administrador (confere chave, remetente e domínio).
  app.post(
    '/api/plataforma/email-teste',
    rota(async (req, res) => {
      const estado = estadoDoEmail();
      if (!estado.configurado) throw erro(400, `O e-mail não está configurado: ${estado.problemas.join('; ')}.`);
      const para = redeDb.prepare('SELECT email FROM auth_users WHERE id = ?').get(req.authUser.id)?.email;
      if (!para) throw erro(400, 'Sua conta não tem e-mail.');
      const produto = process.env.PRODUTO_NOME || 'Grownow';
      const email = montarEmail({
        titulo: 'O e-mail está funcionando',
        texto: `Este é um teste do ${produto}. Se chegou, os e-mails de confirmação de cadastro, senha e avisos de cobrança também vão chegar.`,
        botao: `Abrir o ${produto}`,
        link: process.env.APP_URL || 'https://resend.com',
      });
      const r = await enviarEmail({ para, assunto: `${produto}: teste de e-mail`, ...email });
      if (!r.enviado) throw erro(502, `Não foi enviado: ${r.detalhe || r.motivo}.`);
      res.json({ ok: true, para });
    })
  );

  // ─── Planos ────────────────────────────────────────────────────────────
  app.get(
    '/api/plataforma/planos',
    rota((_req, res) => {
      const planos = redeDb.prepare('SELECT * FROM planos ORDER BY ordem, preco_centavos').all().map(formatarPlano);
      const contas = Object.fromEntries(redeDb.prepare('SELECT plano_id, COUNT(*) AS c FROM contas WHERE principal = 0 AND plano_id IS NOT NULL GROUP BY plano_id').all().map((r) => [r.plano_id, r.c]));
      res.json({ planos: planos.map((p) => ({ ...p, contas: contas[p.id] || 0 })) });
    })
  );

  app.post(
    '/api/plataforma/planos',
    rota((req, res) => {
      const nome = String(req.body?.nome || '').trim().slice(0, 60);
      const id = String(req.body?.id || nome).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40);
      const preco = Math.round(Number(req.body?.precoCentavos));
      if (nome.length < 2 || !id) throw erro(400, 'Dê um nome ao plano.');
      if (!Number.isFinite(preco) || preco < 100) throw erro(400, 'O preço mínimo é R$ 1,00.');
      if (redeDb.prepare('SELECT 1 FROM planos WHERE id = ?').get(id)) throw erro(409, 'Já existe um plano com esse nome.');
      const ordem = (redeDb.prepare('SELECT MAX(ordem) AS m FROM planos').get().m ?? -1) + 1;
      redeDb.prepare('INSERT INTO planos (id, nome, preco_centavos, limites, ordem, criado_em) VALUES (?, ?, ?, ?, ?, ?)').run(id, nome, preco, JSON.stringify(lerLimites(req.body?.limites)), ordem, agora());
      res.json({ ok: true, plano: formatarPlano(redeDb.prepare('SELECT * FROM planos WHERE id = ?').get(id)) });
    })
  );

  // Preço novo vale para assinaturas novas; quem já assina continua pagando o valor de antes.
  app.patch(
    '/api/plataforma/planos/:id',
    rota((req, res) => {
      const p = redeDb.prepare('SELECT * FROM planos WHERE id = ?').get(String(req.params.id));
      if (!p) throw erro(404, 'Plano não encontrado.');
      const nome = req.body?.nome !== undefined ? String(req.body.nome).trim().slice(0, 60) : p.nome;
      const preco = req.body?.precoCentavos !== undefined ? Math.round(Number(req.body.precoCentavos)) : p.preco_centavos;
      const limites = req.body?.limites !== undefined ? JSON.stringify(lerLimites(req.body.limites)) : p.limites;
      const ativo = req.body?.ativo !== undefined ? (req.body.ativo ? 1 : 0) : p.ativo;
      if (nome.length < 2) throw erro(400, 'Dê um nome ao plano.');
      if (!Number.isFinite(preco) || preco < 100) throw erro(400, 'O preço mínimo é R$ 1,00.');
      if (!ativo && !redeDb.prepare('SELECT 1 FROM planos WHERE ativo = 1 AND id != ?').get(p.id)) throw erro(409, 'Deixe pelo menos um plano à venda.');
      redeDb.prepare('UPDATE planos SET nome = ?, preco_centavos = ?, limites = ?, ativo = ? WHERE id = ?').run(nome, preco, limites, ativo, p.id);
      res.json({ ok: true, plano: formatarPlano(redeDb.prepare('SELECT * FROM planos WHERE id = ?').get(p.id)) });
    })
  );
}

