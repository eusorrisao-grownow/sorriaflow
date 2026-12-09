// SaaS: apaga os dados de quem cancelou ou parou de pagar, depois do prazo prometido nos termos
// (SAAS_DIAS_RETENCAO, padrão 90 dias contados de quando o acesso acabou).
//
// - O dono recebe um e-mail SAAS_DIAS_AVISO_EXCLUSAO dias antes (padrão 7). Sem esse aviso
//   registrado há pelo menos esse tempo, nada é apagado — mesmo que o prazo já tenha passado.
// - Conta suspensa pela plataforma NÃO é apagada sozinha (pode ser investigação, abuso…): você decide.
// - A conta Principal (a plataforma) nunca é apagada.
// - Ficam: a linha da conta (marcada com dados_apagados_em), os eventos de cobrança e os
//   registros de acesso e auditoria (a lei pede que sejam guardados por um tempo).
// - Desligar: SAAS_EXCLUSAO_AUTOMATICA=0.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { redeDb, MODO_SAAS, obterConta, caminhoDoBancoDaUnidade, fecharBancoDaUnidade } from '../rede.mjs';
import { BANCO_EM_MEMORIA } from '../db.mjs';
import { situacaoDaConta, DIAS_DE_TOLERANCIA } from './situacao.mjs';

const DIA = 86400000;
const DATA_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'data');

for (const coluna of ['aviso_exclusao_em TEXT', 'dados_apagados_em TEXT']) {
  try {
    redeDb.exec(`ALTER TABLE contas ADD COLUMN ${coluna}`);
  } catch {}
}

const numero = (v, padrao) => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : padrao;
};
export const DIAS_DE_RETENCAO = numero(process.env.SAAS_DIAS_RETENCAO, 90);
export const DIAS_DE_AVISO = numero(process.env.SAAS_DIAS_AVISO_EXCLUSAO, 7);

const ms = (iso) => (iso ? Date.parse(iso) : NaN);

/**
 * Desde quando a conta está sem acesso (ms), ou null se ela não entra na fila de exclusão
 * (liberada, suspensa, principal ou já apagada).
 */
export function semAcessoDesde(conta, agora = Date.now(), tolerancia = DIAS_DE_TOLERANCIA) {
  if (!conta || conta.principal || conta.dados_apagados_em || conta.status === 'suspensa') return null;
  if (situacaoDaConta(conta, agora, tolerancia).liberada) return null;
  const folga = tolerancia * DIA;
  const primeiro = (...v) => v.find((x) => !Number.isNaN(x));
  let desde;
  switch (conta.status) {
    case 'teste':
      desde = ms(conta.teste_ate);
      break;
    case 'ativa':
      desde = ms(conta.pago_ate) + folga;
      break;
    case 'inadimplente':
      desde = ms(conta.inadimplente_desde) + folga;
      break;
    case 'cancelada':
      desde = primeiro(ms(conta.pago_ate), ms(conta.cancelada_em), ms(conta.atualizado_em));
      break;
  }
  // Sem data confiável: conta a partir da última mudança, nunca antes.
  if (desde === undefined || Number.isNaN(desde)) desde = ms(conta.atualizado_em);
  return Number.isNaN(desde) ? null : Math.min(desde, agora);
}

/**
 * Regra pura: o que fazer com a conta agora.
 * @returns {{ acao: 'nada'|'avisar'|'apagar'|'esperar_aviso', apagarEm: string|null }}
 *  esperar_aviso: o prazo passou, mas o aviso foi dado há menos de DIAS_DE_AVISO (ou não foi dado).
 */
export function prazoDaExclusao(conta, agora = Date.now(), { tolerancia = DIAS_DE_TOLERANCIA, retencao = DIAS_DE_RETENCAO, aviso = DIAS_DE_AVISO } = {}) {
  const desde = semAcessoDesde(conta, agora, tolerancia);
  if (desde === null) return { acao: 'nada', apagarEm: null };
  const apagarEm = desde + retencao * DIA;
  // O aviso só vale se foi dado depois que o acesso acabou desta vez (voltou e saiu de novo = novo aviso).
  const avisadaEm = ms(conta.aviso_exclusao_em);
  const avisoValido = !Number.isNaN(avisadaEm) && avisadaEm >= desde;
  const quandoApaga = avisoValido ? Math.max(apagarEm, avisadaEm + aviso * DIA) : null;
  const iso = new Date(quandoApaga ?? Math.max(apagarEm, agora + aviso * DIA)).toISOString();
  if (!avisoValido) return { acao: agora >= apagarEm - aviso * DIA ? 'avisar' : 'nada', apagarEm: iso };
  if (agora >= quandoApaga) return { acao: 'apagar', apagarEm: iso };
  return { acao: agora >= apagarEm ? 'esperar_aviso' : 'nada', apagarEm: iso };
}

const ids = (sql, ...p) => redeDb.prepare(sql).all(...p).map((r) => r.id);
const marcas = (lista) => lista.map(() => '?').join(',') || "''";

function apagarPasta(dir) {
  if (dir) fs.rmSync(dir, { recursive: true, force: true });
}

/**
 * Apaga tudo da conta: bancos e pastas de cada unidade, empresas, pessoas, sessões, chat, mural…
 * Mantém a linha da conta (com dados_apagados_em), cobrança e registros de acesso/auditoria.
 */
export async function apagarDadosDaConta(contaId, agora = new Date()) {
  const conta = obterConta(contaId);
  if (!conta || conta.principal) throw new Error('Esta conta não pode ser apagada.');
  if (conta.dados_apagados_em) return { jaApagada: true };

  const empresas = ids('SELECT id FROM rede_empresas WHERE conta_id = ?', contaId);
  const unidades = redeDb.prepare(`SELECT * FROM rede_unidades WHERE empresa_id IN (${marcas(empresas)}) AND principal = 0`).all(...empresas);
  const pessoas = ids('SELECT id FROM auth_users WHERE conta_id = ?', contaId);
  const unidadeIds = unidades.map((u) => u.id);

  // 1) Arquivos de cada unidade: WhatsApp fora do ar, banco fechado, pastas apagadas.
  const wa = await import('../wa-numeros.mjs');
  const { pastaDeAudio } = await import('../pasta-de-audio.mjs');
  for (const u of unidades) {
    await wa.pararUnidade(u.id).catch((e) => console.warn('[retenção] parar números', u.id, e.message));
    fecharBancoDaUnidade(u.id);
    const banco = caminhoDoBancoDaUnidade(u);
    if (banco) for (const sufixo of ['', '-wal', '-shm', '-journal']) fs.rmSync(banco + sufixo, { force: true });
    apagarPasta(path.dirname(wa.pastaDaSessao(u.id, 'x')));
    apagarPasta(wa.pastaDeMidia(u.id));
    apagarPasta(pastaDeAudio(u.id));
    if (!BANCO_EM_MEMORIA) {
      const id = u.id.replace(/[^\w-]/g, '');
      apagarPasta(path.join(DATA_DIR, 'unidades', id));
      apagarPasta(path.join(DATA_DIR, 'backups', id)); // backups que o cliente gerou pela tela
    }
  }

  // 2) Linhas do rede.sqlite. Cada tabela pelas colunas que tem (tabela nova entra sozinha).
  const MANTER = new Set(['contas', 'billing_eventos', 'auth_audit_log', 'rede_auditoria', 'planos', 'rede_migracoes', 'sqlite_sequence']);
  // Apagadas no fim, nesta ordem (rede_unidades aponta para rede_empresas).
  const NO_FIM = new Set(['rede_unidades', 'rede_empresas', 'auth_users']);
  const salas = ['rede@' + contaId, ...unidadeIds.map((id) => `uni:${id}`), ...empresas.map((id) => `emp:${id}`)];
  const alvos = [contaId, ...empresas, ...unidadeIds];
  const eventos = ids(`SELECT id FROM rede_eventos WHERE alvo_id IN (${marcas(alvos)}) OR criado_por IN (${marcas(pessoas)})`, ...alvos, ...pessoas);
  const mural = ids(`SELECT id FROM rede_mural WHERE alvo_id IN (${marcas(alvos)}) OR autor_id IN (${marcas(pessoas)})`, ...alvos, ...pessoas);
  const regras = [
    ['conta_id', [contaId]],
    ['empresa_id', empresas],
    ['unidade_id', unidadeIds],
    ['user_id', pessoas],
    ['autor_id', pessoas],
    ['evento_id', eventos],
    ['post_id', mural],
    ['sala', salas],
  ];
  const tabelas = redeDb.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((r) => r.name);
  const apagadas = {};
  redeDb.exec('BEGIN');
  try {
    for (const t of ['rede_eventos', 'rede_mural']) {
      const lista = t === 'rede_eventos' ? eventos : mural;
      if (lista.length) redeDb.prepare(`DELETE FROM ${t} WHERE id IN (${marcas(lista)})`).run(...lista);
    }
    for (const t of tabelas) {
      if (MANTER.has(t) || NO_FIM.has(t)) continue;
      const colunas = new Set(redeDb.prepare(`PRAGMA table_info(${t})`).all().map((c) => c.name));
      for (const [coluna, valores] of regras) {
        if (!colunas.has(coluna) || !valores.length) continue;
        // Modelos de cargo da plataforma (empresa_id NULL) nunca caem aqui: IN não pega NULL.
        const n = redeDb.prepare(`DELETE FROM ${t} WHERE ${coluna} IN (${marcas(valores)})`).run(...valores).changes;
        if (n) apagadas[t] = (apagadas[t] || 0) + n;
      }
    }
    // Unidades e empresas por último (outras tabelas apontam para elas pelo id).
    if (unidadeIds.length) redeDb.prepare(`DELETE FROM rede_unidades WHERE id IN (${marcas(unidadeIds)})`).run(...unidadeIds);
    if (empresas.length) redeDb.prepare(`DELETE FROM rede_empresas WHERE id IN (${marcas(empresas)})`).run(...empresas);
    if (pessoas.length) redeDb.prepare(`DELETE FROM auth_users WHERE id IN (${marcas(pessoas)})`).run(...pessoas);
    redeDb.prepare('UPDATE contas SET dados_apagados_em = ?, provedor_cliente_id = NULL, atualizado_em = ? WHERE id = ?').run(agora.toISOString(), agora.toISOString(), contaId);
    redeDb.exec('COMMIT');
  } catch (err) {
    redeDb.exec('ROLLBACK');
    throw err;
  }
  console.log(`[retenção] conta ${contaId} (${conta.nome}): dados apagados — ${unidades.length} unidade(s), ${pessoas.length} pessoa(s).`);
  return { unidades: unidades.length, pessoas: pessoas.length, empresas: empresas.length, linhas: apagadas };
}

async function avisar(conta, apagarEm) {
  const dono = redeDb.prepare('SELECT name, email FROM auth_users WHERE conta_id = ? AND dono = 1 ORDER BY created_at LIMIT 1').get(conta.id);
  if (!dono?.email) return false;
  const { enviarEmail, montarEmail } = await import('../email.mjs');
  const produto = process.env.PRODUTO_NOME || 'Grownow';
  const data = new Date(apagarEm).toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' });
  const link = `${String(process.env.APP_URL || '').replace(/\/+$/, '')}/?plano`;
  const texto = `Olá, ${dono.name}. A conta "${conta.nome}" está sem acesso, e os dados dela (clientes, conversas, arquivos) serão apagados em ${data}. Para manter tudo, assine um plano antes disso. Se preferir, entre e exporte seus dados.`;
  const email = montarEmail({ titulo: 'Seus dados serão apagados', texto, botao: 'Ver planos', link });
  const r = await enviarEmail({ para: dono.email, assunto: `${produto}: seus dados serão apagados em ${data}`, ...email });
  return r.enviado;
}

/** Uma rodada: avisa quem está perto do prazo e apaga quem passou dele (com aviso dado a tempo). */
export async function rodarRetencao(agora = Date.now()) {
  const resultado = { avisadas: [], apagadas: [], erros: [] };
  const contas = redeDb.prepare('SELECT * FROM contas WHERE principal = 0 AND dados_apagados_em IS NULL').all();
  for (const conta of contas) {
    const { acao, apagarEm } = prazoDaExclusao(conta, agora);
    try {
      if (acao === 'avisar') {
        // Registra mesmo sem e-mail configurado: o prazo de aviso conta de agora.
        await avisar(conta, apagarEm);
        redeDb.prepare('UPDATE contas SET aviso_exclusao_em = ? WHERE id = ?').run(new Date(agora).toISOString(), conta.id);
        resultado.avisadas.push(conta.id);
      } else if (acao === 'apagar') {
        await apagarDadosDaConta(conta.id, new Date(agora));
        resultado.apagadas.push(conta.id);
      }
    } catch (err) {
      console.error('[retenção] conta', conta.id, err.message);
      resultado.erros.push({ conta: conta.id, erro: err.message });
    }
  }
  return resultado;
}

export function exclusaoAutomaticaLigada(env = process.env) {
  return env.SAAS === '1' && env.SAAS_EXCLUSAO_AUTOMATICA !== '0';
}

/** Confere a cada 6 horas (a primeira rodada, 5 minutos depois de subir). */
export function agendarRetencao() {
  if (!MODO_SAAS || !exclusaoAutomaticaLigada() || process.env.NODE_ENV === 'test') return;
  const rodar = () => rodarRetencao().catch((err) => console.error('[retenção]', err.message));
  setTimeout(rodar, 5 * 60000).unref();
  setInterval(rodar, 6 * 60 * 60000).unref();
}
