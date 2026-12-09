// Cobrança do SaaS: tela "Meu plano", assinar, trocar, cancelar, notificações do provedor
// e o bloqueio (402) de conta sem pagamento. Sem SAAS=1 nada disto age.
import { redeDb, MODO_SAAS, ehDono, contaDoUsuario, contaAtual, obterConta, contaLiberada } from '../rede.mjs';
import { estenderStatus, createRateLimiter } from '../auth-security.mjs';
import { enderecoDoApp } from '../contas.mjs';
import { situacaoDaConta } from './situacao.mjs';
import { listarPlanos, obterPlano, planoDaConta, aplicarEvento, guardarAssinatura } from './eventos.mjs';
import { PROVEDORES, provedorAtivo } from './provedor.mjs';
import { usoDaConta, limitesDaConta, excessosParaPlano } from './limites.mjs';
import { reconciliarNumerosDasContas, unidadesPausadas } from './numeros.mjs';

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const MENSAGEM_DO_BLOQUEIO = {
  teste_acabou: 'O período de teste acabou. Escolha um plano para continuar.',
  pagamento_atrasado: 'O pagamento da assinatura não foi confirmado. Regularize para continuar.',
  cancelada: 'A assinatura foi cancelada. Assine de novo para continuar.',
  suspensa: 'Esta conta está suspensa. Fale com o suporte.',
};

/** O que a tela precisa saber da assinatura (entra no /api/auth/status). */
export function resumoDaAssinatura(contaId, user) {
  const conta = obterConta(contaId);
  if (!conta || conta.principal) return null;
  const plano = conta.plano_id ? planoDaConta(conta.plano_id) : null;
  const situacao = situacaoDaConta(conta);
  return {
    status: conta.status,
    plano: plano ? { id: plano.id, nome: plano.nome, precoCentavos: plano.precoCentavos } : null,
    testeAte: conta.teste_ate,
    pagoAte: conta.pago_ate,
    temAssinatura: Boolean(conta.provedor_assinatura_id),
    liberada: situacao.liberada,
    motivo: situacao.motivo,
    mensagem: situacao.motivo ? MENSAGEM_DO_BLOQUEIO[situacao.motivo] : null,
    aviso: situacao.aviso,
    diasRestantes: situacao.diasRestantes,
    podeAssinar: ehDono(user),
    cobrancaConfigurada: Boolean(provedorAtivo()),
    uso: usoDaConta(conta.id),
    limites: limitesDaConta(conta.id),
  };
}

estenderStatus((user) => (MODO_SAAS && user ? { assinatura: resumoDaAssinatura(contaDoUsuario(user), user) } : {}));

// Com a conta bloqueada ainda dá para: entrar e sair, ver e pagar o plano, e levar os próprios dados.
const SEMPRE_LIVRES = [/^\/api\/auth\//, /^\/api\/billing\//, /^\/api\/health$/];
const EXPORTAR = [/^\/api\/customers\/export\.csv$/, /^\/api\/backup-unidade(\/|$)/];

export function bloqueioDaContaMiddleware(req, res, next) {
  if (!MODO_SAAS) return next();
  const caminho = req.path.toLowerCase();
  if (!caminho.startsWith('/api/') || SEMPRE_LIVRES.some((r) => r.test(caminho))) return next();
  if (req.method === 'GET' && EXPORTAR.some((r) => r.test(caminho))) return next();
  const contaId = req.authUser ? contaDoUsuario(req.authUser) : contaAtual();
  if (contaLiberada(contaId)) return next();
  const { motivo } = situacaoDaConta(obterConta(contaId));
  res.status(402).json({ error: MENSAGEM_DO_BLOQUEIO[motivo] || 'Conta bloqueada.', code: 'CONTA_BLOQUEADA', motivo });
}

// Limite de requisições por conta (além do por IP): uma conta não ocupa o servidor dos outros.
// SAAS_LIMITE_API_CONTA por minuto (padrão 1200: várias pessoas da equipe usando ao mesmo tempo).
const limitePorConta = createRateLimiter({
  windowMs: 60 * 1000,
  max: Number(process.env.SAAS_LIMITE_API_CONTA) || 1200,
  chave: (req) => {
    const contaId = req.authUser ? contaDoUsuario(req.authUser) : contaAtual();
    const conta = contaId ? obterConta(contaId) : null;
    return conta && !conta.principal ? `conta:${conta.id}` : null;
  },
  mensagem: (s) => `Sua conta fez muitas requisições neste minuto. Aguarde ${s}s.`,
});

export function limiteDaContaMiddleware(req, res, next) {
  if (!MODO_SAAS || !req.path.toLowerCase().startsWith('/api/') || /^\/api\/(auth|billing)\//i.test(req.path)) return next();
  return limitePorConta(req, res, next);
}

function contaDoDono(req) {
  if (!MODO_SAAS) throw Object.assign(new Error('Cobrança desligada nesta instalação.'), { status: 404 });
  const conta = obterConta(contaDoUsuario(req.authUser));
  if (!conta || conta.principal) throw Object.assign(new Error('Esta conta não tem assinatura.'), { status: 400 });
  if (!ehDono(req.authUser)) throw Object.assign(new Error('Só o dono da conta cuida do plano.'), { status: 403 });
  return conta;
}

const responderErro = (res, err) => {
  if (!err.status || err.status >= 500) console.error('[cobrança]', err.detalhe || err.message);
  res.status(err.status || 500).json({ error: err.status ? err.message : 'Não foi possível falar com a cobrança agora.' });
};

export function registerBillingRoutes(app) {
  app.get('/api/billing/assinatura', (req, res) => {
    if (!MODO_SAAS) return res.status(404).json({ error: 'Cobrança desligada nesta instalação.' });
    res.json({ assinatura: resumoDaAssinatura(contaDoUsuario(req.authUser), req.authUser), planos: listarPlanos() });
  });

  // Assinar (ou trocar de plano). Devolve o link de pagamento do provedor.
  app.post('/api/billing/assinar', async (req, res) => {
    try {
      const conta = contaDoDono(req);
      const plano = obterPlano(req.body?.planoId);
      if (!plano) return res.status(400).json({ error: 'Escolha um plano.' });
      // Plano menor que o uso de hoje: primeiro desative o que sobra.
      const excessos = excessosParaPlano(conta.id, plano);
      if (excessos.length) {
        return res.status(409).json({ error: `Hoje sua conta tem ${excessos.join(' e ')}. Desative o que sobra ou escolha um plano maior.`, code: 'ACIMA_DO_PLANO' });
      }
      const provedor = provedorAtivo();
      if (!provedor) return res.status(503).json({ error: 'A cobrança ainda não foi configurada neste servidor.', code: 'COBRANCA_DESLIGADA' });
      const emailPagador = String(req.body?.emailPagador || req.authUser.email || '').trim().toLowerCase();
      if (!EMAIL.test(emailPagador)) return res.status(400).json({ error: 'Informe o e-mail da sua conta no Mercado Pago.' });
      const base = enderecoDoApp(req);
      if (!base) return res.status(500).json({ error: 'APP_URL não configurado no servidor.' });

      // Já tem assinatura neste provedor: reaproveita, troca o valor ou descarta a pendente.
      if (conta.provedor_assinatura_id && conta.provedor === provedor.nome) {
        const atual = await provedor.lerAssinatura(conta.provedor_assinatura_id).catch(() => null);
        if (atual?.status === 'authorized') {
          if (conta.plano_id === plano.id) return res.status(409).json({ error: 'Você já assina este plano.' });
          await provedor.trocarPlano(conta.provedor_assinatura_id, plano);
          redeDb.prepare('UPDATE contas SET plano_id = ?, atualizado_em = ? WHERE id = ?').run(plano.id, new Date().toISOString(), conta.id);
          return res.json({ ok: true, trocado: true, mensagem: `Plano trocado para ${plano.nome}. A próxima cobrança já vem com o valor novo.` });
        }
        if (atual?.status === 'pending' && atual.link && conta.plano_id === plano.id) return res.json({ ok: true, link: atual.link });
        if (atual?.status === 'pending') await provedor.cancelarAssinatura(conta.provedor_assinatura_id).catch(() => {});
      }

      const { assinaturaId, link } = await provedor.criarAssinatura({ conta, plano, email: emailPagador, voltarPara: `${base}/?plano=voltou` });
      guardarAssinatura(conta.id, { provedor: provedor.nome, assinaturaId, planoId: plano.id });
      res.json({ ok: true, link });
    } catch (err) {
      responderErro(res, err);
    }
  });

  // Cancelar: usa até o fim do período já pago.
  app.post('/api/billing/cancelar', async (req, res) => {
    try {
      const conta = contaDoDono(req);
      const provedor = PROVEDORES[conta.provedor];
      if (!conta.provedor_assinatura_id || !provedor) return res.status(400).json({ error: 'Não há assinatura para cancelar.' });
      await provedor.cancelarAssinatura(conta.provedor_assinatura_id);
      // Mesmo id do evento que a notificação vai trazer: ela chega e não conta de novo.
      aplicarEvento({ provedor: provedor.nome, id: `pre:${conta.provedor_assinatura_id}:cancelled`, contaId: conta.id, assinaturaId: conta.provedor_assinatura_id, tipo: 'cancelada' });
      reconciliarNumerosDasContas().catch(() => {});
      const pagoAte = obterConta(conta.id).pago_ate;
      res.json({ ok: true, mensagem: pagoAte && pagoAte > new Date().toISOString() ? 'Assinatura cancelada. Você usa até o fim do período já pago.' : 'Assinatura cancelada.' });
    } catch (err) {
      responderErro(res, err);
    }
  });

  // Notificações dos provedores (rota pública: quem garante é a assinatura do cabeçalho).
  for (const provedor of Object.values(PROVEDORES)) {
    app.post(`/api/billing/${provedor.nome}`, async (req, res) => {
      if (!MODO_SAAS || !provedor.configurado()) return res.status(404).json({ error: 'Cobrança desligada.' });
      if (!provedor.validarWebhook(req)) return res.status(401).json({ error: 'Assinatura da notificação inválida.' });
      try {
        const evento = await provedor.lerEvento(req);
        const r = evento ? aplicarEvento(evento) : { aplicado: false, motivo: 'sem_mudanca' };
        if (r.aplicado) reconciliarNumerosDasContas().catch(() => {});
        res.json({ ok: true, ...r });
      } catch (err) {
        // 500: o provedor tenta de novo mais tarde.
        console.error(`[cobrança] ${provedor.nome}: notificação não processada:`, err.detalhe || err.message);
        res.status(500).json({ error: 'Não processada; tente de novo.' });
      }
    });
  }

  // Só nos testes: mexer nas datas da conta para ver o bloqueio sem esperar dias.
  if (process.env.NODE_ENV === 'test' && MODO_SAAS) {
    app.post('/api/_teste/conta', (req, res) => {
      const { contaId, status, testeAte, pagoAte, inadimplenteDesde, planoId } = req.body || {};
      const conta = obterConta(contaId);
      if (!conta) return res.status(404).json({ error: 'Conta não encontrada.' });
      redeDb
        .prepare('UPDATE contas SET status = COALESCE(?, status), teste_ate = COALESCE(?, teste_ate), pago_ate = COALESCE(?, pago_ate), inadimplente_desde = COALESCE(?, inadimplente_desde) WHERE id = ?')
        .run(status ?? null, testeAte ?? null, pagoAte ?? null, inadimplenteDesde ?? null, conta.id);
      if (planoId !== undefined) redeDb.prepare('UPDATE contas SET plano_id = ? WHERE id = ?').run(planoId, conta.id);
      res.json({ ok: true, conta: obterConta(conta.id) });
    });
    // Roda a rotina de retenção num "agora" escolhido (avisa e apaga como faria sozinha).
    app.post('/api/_teste/retencao', async (req, res) => {
      const { rodarRetencao } = await import('./retencao.mjs');
      res.json(await rodarRetencao(Date.parse(req.body?.agora || '') || Date.now()));
    });
    // Roda a reconciliação dos números na hora e devolve as unidades fora do ar.
    app.post('/api/_teste/numeros-pausados', async (_req, res) => {
      await reconciliarNumerosDasContas();
      res.json({ unidades: unidadesPausadas() });
    });
  }
}
