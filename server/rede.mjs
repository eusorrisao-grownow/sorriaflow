// Grownow Rede: o banco central (rede.sqlite) e a escolha da unidade de cada requisição.
//
// O rede.sqlite guarda só o que é da conta inteira: empresas, unidades, pessoas,
// sessões e quem acessa o quê. Os dados de negócio (clientes, pedidos, conversas,
// financeiro...) ficam no banco de cada unidade, aberto por db.mjs.
import { AsyncResource } from 'node:async_hooks';
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { situacaoDaConta } from './billing/situacao.mjs';
import {
  BANCO_EM_MEMORIA,
  bancoPrincipal,
  configurarUnidades,
  contextoAtual,
  entrarNoContexto,
  getSetting,
  naUnidade,
  prepararBancoDeUnidade,
  uid,
} from './db.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.resolve(__dirname, '..', 'data');
const UNIDADES_DIR = path.join(DATA_DIR, 'unidades');

export const COOKIE_UNIDADE = 'zapflow_unidade';
export const HEADER_UNIDADE = 'x-zapflow-unidade';

export const redeDb = new DatabaseSync(BANCO_EM_MEMORIA ? ':memory:' : path.join(DATA_DIR, 'rede.sqlite'));

redeDb.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;

  CREATE TABLE IF NOT EXISTS rede_empresas (
    id TEXT PRIMARY KEY,
    nome TEXT NOT NULL,
    segmento TEXT NOT NULL DEFAULT '',
    cor TEXT NOT NULL DEFAULT '#22c55e',
    icone TEXT NOT NULL DEFAULT 'building-2',
    status TEXT NOT NULL DEFAULT 'ativa',
    criado_em TEXT NOT NULL,
    atualizado_em TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS rede_unidades (
    id TEXT PRIMARY KEY,
    empresa_id TEXT NOT NULL REFERENCES rede_empresas(id),
    nome TEXT NOT NULL,
    principal INTEGER NOT NULL DEFAULT 0,
    arquivo TEXT,
    cep TEXT NOT NULL DEFAULT '',
    endereco TEXT NOT NULL DEFAULT '',
    cidade TEXT NOT NULL DEFAULT '',
    uf TEXT NOT NULL DEFAULT '',
    lat REAL,
    lng REAL,
    raio_km REAL NOT NULL DEFAULT 10,
    gestor_user_id TEXT,
    status TEXT NOT NULL DEFAULT 'ativa',
    criado_em TEXT NOT NULL,
    atualizado_em TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_rede_unidades_empresa ON rede_unidades(empresa_id);

  -- Quem entra em quê. tipo 'empresa' libera todas as unidades da empresa.
  CREATE TABLE IF NOT EXISTS rede_acessos (
    user_id TEXT NOT NULL,
    tipo TEXT NOT NULL CHECK (tipo IN ('empresa', 'unidade')),
    alvo_id TEXT NOT NULL,
    criado_em TEXT NOT NULL,
    PRIMARY KEY (user_id, tipo, alvo_id)
  );

  -- Conta: o cliente (quem assina). Cada conta tem as próprias empresas e pessoas,
  -- e nada de uma aparece para outra. Instalação própria: uma conta só, a "Principal".
  CREATE TABLE IF NOT EXISTS contas (
    id TEXT PRIMARY KEY,
    nome TEXT NOT NULL,
    plano_id TEXT,
    status TEXT NOT NULL DEFAULT 'ativa' CHECK (status IN ('teste', 'ativa', 'inadimplente', 'suspensa', 'cancelada')),
    teste_ate TEXT,
    principal INTEGER NOT NULL DEFAULT 0,
    criado_em TEXT NOT NULL,
    atualizado_em TEXT NOT NULL
  );
`);
try {
  redeDb.exec('ALTER TABLE rede_empresas ADD COLUMN conta_id TEXT');
} catch {}
// Cobrança (SaaS): quem cobra, a assinatura lá no provedor e até quando está pago.
for (const coluna of ['provedor TEXT', 'provedor_cliente_id TEXT', 'provedor_assinatura_id TEXT', 'pago_ate TEXT', 'inadimplente_desde TEXT', 'cancelada_em TEXT']) {
  try {
    redeDb.exec(`ALTER TABLE contas ADD COLUMN ${coluna}`);
  } catch {}
}
redeDb.exec('CREATE INDEX IF NOT EXISTS idx_rede_empresas_conta ON rede_empresas(conta_id)');

/** Instalação SaaS (vários clientes num servidor). Sem SAAS=1, tudo funciona como antes. */
export const MODO_SAAS = process.env.SAAS === '1';

// ─── Abertura dos bancos de unidade ─────────────────────────────────────────
const conexoes = new Map();
// Último uso de cada banco aberto: os parados há muito tempo são fechados (fecharBancosParados).
const ultimoUso = new Map();

function abrirBancoDaUnidade(unidadeId) {
  const aberta = conexoes.get(unidadeId);
  if (aberta) {
    ultimoUso.set(unidadeId, Date.now());
    return aberta;
  }
  const u = redeDb.prepare('SELECT * FROM rede_unidades WHERE id = ?').get(unidadeId);
  if (!u) throw Object.assign(new Error('Unidade não encontrada.'), { status: 404 });
  if (u.principal) return bancoPrincipal;
  let arquivo = ':memory:';
  if (!BANCO_EM_MEMORIA) {
    fs.mkdirSync(UNIDADES_DIR, { recursive: true });
    arquivo = path.join(UNIDADES_DIR, u.arquivo || `${u.id}.sqlite`);
  }
  const conn = new DatabaseSync(arquivo);
  // Guarda antes de preparar: os ganchos de esquema usam `db`, que volta aqui.
  conexoes.set(unidadeId, conn);
  ultimoUso.set(unidadeId, Date.now());
  try {
    prepararBancoDeUnidade(conn, unidadeId);
  } catch (err) {
    conexoes.delete(unidadeId);
    try {
      conn.close();
    } catch {}
    throw err;
  }
  return conn;
}

// ─── Migração: o Grownow de sempre vira "Empresa 1 / Unidade principal" ────
function agora() {
  return new Date().toISOString();
}

/** A conta "Principal": dona de tudo que existia antes das contas (e, no SaaS, da plataforma). */
function garantirContaPrincipal() {
  const existente = redeDb.prepare('SELECT id FROM contas WHERE principal = 1').get();
  const id = existente?.id || uid('conta');
  if (!existente) {
    const t = agora();
    redeDb.prepare("INSERT INTO contas (id, nome, status, principal, criado_em, atualizado_em) VALUES (?, 'Principal', 'ativa', 1, ?, ?)").run(id, t, t);
  }
  // Empresa sem conta (instalação antiga ou criada por código velho) é da Principal.
  redeDb.prepare('UPDATE rede_empresas SET conta_id = ? WHERE conta_id IS NULL').run(id);
  return id;
}

export const ID_CONTA_PRINCIPAL = garantirContaPrincipal();

function garantirUnidadePrincipal() {
  const existente = redeDb.prepare('SELECT * FROM rede_unidades WHERE principal = 1').get();
  if (existente) return existente;
  const perfil = getSetting('company_profile', {}) || {};
  const workspace = getSetting('workspace_profile', {}) || {};
  const nome = String(perfil.companyName || workspace.businessName || 'Minha Empresa').trim().slice(0, 120) || 'Minha Empresa';
  const t = agora();
  const empresaId = uid('emp');
  const unidadeId = uid('uni');
  redeDb
    .prepare('INSERT INTO rede_empresas (id, conta_id, nome, segmento, criado_em, atualizado_em) VALUES (?, ?, ?, ?, ?, ?)')
    .run(empresaId, ID_CONTA_PRINCIPAL, nome, String(perfil.segment || '').slice(0, 120), t, t);
  redeDb
    .prepare(
      "INSERT INTO rede_unidades (id, empresa_id, nome, principal, arquivo, criado_em, atualizado_em) VALUES (?, ?, 'Unidade principal', 1, 'crm.sqlite', ?, ?)"
    )
    .run(unidadeId, empresaId, t, t);
  return redeDb.prepare('SELECT * FROM rede_unidades WHERE id = ?').get(unidadeId);
}

const unidadePrincipal = garantirUnidadePrincipal();
export const ID_UNIDADE_PRINCIPAL = unidadePrincipal.id;
configurarUnidades({ abrir: abrirBancoDaUnidade, principalId: ID_UNIDADE_PRINCIPAL });

/** Copia o login antigo (que morava no banco da unidade) para o banco da rede. Roda uma vez. */
export function migrarLoginParaRede() {
  const temNaRede = redeDb.prepare('SELECT COUNT(*) c FROM auth_users').get().c;
  if (temNaRede) return;
  let tabelas = [];
  try {
    tabelas = bancoPrincipal
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('auth_users', 'auth_sessions', 'auth_audit_log')")
      .all()
      .map((r) => r.name);
  } catch {}
  if (!tabelas.includes('auth_users')) return;
  const copiar = (tabela) => {
    if (!tabelas.includes(tabela)) return;
    const linhas = bancoPrincipal.prepare(`SELECT * FROM ${tabela}`).all();
    for (const l of linhas) {
      const cols = Object.keys(l);
      redeDb
        .prepare(`INSERT OR IGNORE INTO ${tabela} (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`)
        .run(...cols.map((c) => l[c]));
    }
  };
  redeDb.exec('BEGIN');
  try {
    copiar('auth_users');
    copiar('auth_sessions');
    copiar('auth_audit_log');
    // Quem existia antes era o administrador da instalação: vira dono da rede.
    redeDb.prepare('UPDATE auth_users SET dono = 1').run();
    redeDb.exec('COMMIT');
  } catch (err) {
    redeDb.exec('ROLLBACK');
    throw err;
  }
}

// ─── Consultas ──────────────────────────────────────────────────────────────
export function obterUnidade(id) {
  return redeDb.prepare('SELECT * FROM rede_unidades WHERE id = ?').get(String(id || '')) || null;
}

/** Dono da conta: enxerga e administra todas as empresas e unidades da conta dele (só dela). */
export function ehDono(user) {
  if (!user?.id) return false;
  return Boolean(redeDb.prepare('SELECT dono FROM auth_users WHERE id = ?').get(user.id)?.dono);
}

// ─── Contas ─────────────────────────────────────────────────────────────────
// Toda consulta ao rede.sqlite que pega empresa, unidade ou pessoa por id vindo
// de fora (URL, corpo) passa por aqui, para nunca alcançar outra conta.

/** Conta da pessoa (aceita o objeto do usuário ou o id). */
export function contaDoUsuario(user) {
  const id = typeof user === 'string' ? user : user?.id;
  if (!id) return null;
  return redeDb.prepare('SELECT conta_id FROM auth_users WHERE id = ?').get(String(id))?.conta_id || null;
}

export function contaDaEmpresa(empresaId) {
  return redeDb.prepare('SELECT conta_id FROM rede_empresas WHERE id = ?').get(String(empresaId || ''))?.conta_id || null;
}

export function contaDaUnidade(unidadeId) {
  return (
    redeDb
      .prepare('SELECT e.conta_id FROM rede_unidades u JOIN rede_empresas e ON e.id = u.empresa_id WHERE u.id = ?')
      .get(String(unidadeId || ''))?.conta_id || null
  );
}

/** Conta da unidade em que a requisição (ou rotina) está rodando. */
export function contaAtual() {
  return contaDaUnidade(contextoAtual()?.unidadeId || ID_UNIDADE_PRINCIPAL);
}

export function obterConta(id) {
  return redeDb.prepare('SELECT * FROM contas WHERE id = ?').get(String(id || '')) || null;
}

/** Unidade, só se for da conta. Fora dela, é como se não existisse. */
export function unidadeDaConta(unidadeId, contaId) {
  const u = obterUnidade(unidadeId);
  return u && contaId && contaDaUnidade(u.id) === contaId ? u : null;
}

export function empresaDaConta(empresaId, contaId) {
  if (!contaId) return null;
  return redeDb.prepare('SELECT * FROM rede_empresas WHERE id = ? AND conta_id = ?').get(String(empresaId || ''), contaId) || null;
}

export function pessoaDaConta(userId, contaId) {
  if (!contaId) return null;
  return redeDb.prepare('SELECT * FROM auth_users WHERE id = ? AND conta_id = ?').get(String(userId || ''), contaId) || null;
}

/** As duas pessoas são da mesma conta? */
export function mesmaConta(a, b) {
  const ca = contaDoUsuario(a);
  return Boolean(ca) && ca === contaDoUsuario(b);
}

/** Todas as unidades ativas da rede (para tarefas do servidor, como reconectar os números). */
export function idsDasUnidadesAtivas() {
  if (!MODO_SAAS) return redeDb.prepare("SELECT id FROM rede_unidades WHERE status = 'ativa' ORDER BY principal DESC, criado_em").all().map((r) => r.id);
  // No SaaS, conta bloqueada (teste acabou, sem pagar, suspensa) para de rodar tarefas e avisos.
  return redeDb
    .prepare(
      "SELECT c.*, u.id AS unidade_id FROM rede_unidades u LEFT JOIN rede_empresas e ON e.id = u.empresa_id LEFT JOIN contas c ON c.id = e.conta_id WHERE u.status = 'ativa' ORDER BY u.principal DESC, u.criado_em"
    )
    .all()
    .filter((r) => r.principal === null || situacaoDaConta(r).liberada)
    .map((r) => r.unidade_id);
}

/** A conta pode usar o sistema agora? Fora do SaaS, sempre. */
export function contaLiberada(contaId) {
  if (!MODO_SAAS || !contaId) return true;
  return situacaoDaConta(obterConta(contaId)).liberada;
}

/** Ids das unidades ativas da conta. */
export function idsDasUnidadesDaConta(contaId) {
  return redeDb
    .prepare(
      "SELECT u.id FROM rede_unidades u JOIN rede_empresas e ON e.id = u.empresa_id WHERE e.conta_id = ? AND u.status = 'ativa' AND e.status = 'ativa' ORDER BY u.principal DESC, e.nome, u.nome"
    )
    .all(contaId)
    .map((r) => r.id);
}

/** Ids das unidades ativas que a pessoa pode abrir, na ordem: principal primeiro, depois por nome. */
export function unidadesPermitidas(user) {
  if (!user?.id) return [];
  const contaId = contaDoUsuario(user);
  if (!contaId) return [];
  if (ehDono(user)) return idsDasUnidadesDaConta(contaId);
  // Acesso que aponta para outra conta (gravado por engano) não vale.
  return redeDb
    .prepare(
      `SELECT DISTINCT u.id FROM rede_unidades u
       JOIN rede_empresas e ON e.id = u.empresa_id
       JOIN rede_acessos a ON a.user_id = ?
         AND ((a.tipo = 'unidade' AND a.alvo_id = u.id) OR (a.tipo = 'empresa' AND a.alvo_id = u.empresa_id))
       WHERE u.status = 'ativa' AND e.status = 'ativa' AND e.conta_id = ?
       ORDER BY u.principal DESC, e.nome, u.nome`
    )
    .all(user.id, contaId)
    .map((r) => r.id);
}

export function podeAbrirUnidade(user, unidadeId) {
  return unidadesPermitidas(user).includes(unidadeId);
}

// ─── Escolha da unidade em cada requisição ──────────────────────────────────
function lerCookie(req, nome) {
  const header = req.headers.cookie;
  if (!header) return '';
  for (const parte of header.split(';')) {
    const i = parte.indexOf('=');
    if (i !== -1 && parte.slice(0, i).trim() === nome) {
      try {
        return decodeURIComponent(parte.slice(i + 1).trim());
      } catch {
        return '';
      }
    }
  }
  return '';
}

/**
 * Primeiro filtro do servidor. Descobre qual unidade a requisição pediu
 * (cabeçalho, ?u= ou cookie) e roda o resto dentro dela.
 * - Pedido explícito (cabeçalho ou ?u=) de unidade inexistente ou arquivada: 404.
 * - Sem pedido: unidade principal. Pixels, webhooks e links antigos continuam
 *   caindo onde sempre caíram.
 * Quem está logado ainda passa por `conferirAcessoAUnidade`, depois do login.
 */
export function escolherUnidadeMiddleware(req, res, next) {
  const explicita = String(req.headers[HEADER_UNIDADE] || (typeof req.query?.u === 'string' ? req.query.u : '') || '').trim();
  const doCookie = lerCookie(req, COOKIE_UNIDADE);
  let unidadeId = ID_UNIDADE_PRINCIPAL;
  let origem = 'padrao';
  if (explicita) {
    const u = obterUnidade(explicita);
    if (!u || u.status !== 'ativa') return res.status(404).json({ error: 'Unidade não encontrada ou arquivada.' });
    unidadeId = u.id;
    origem = 'explicita';
  } else if (doCookie) {
    const u = obterUnidade(doCookie);
    if (u && u.status === 'ativa') {
      unidadeId = u.id;
      origem = 'cookie';
    }
  }
  req.contextoUnidade = { unidadeId, origem, leitura: req.method === 'GET' || req.method === 'HEAD' };
  return entrarNoContexto(req.contextoUnidade, next);
}

/**
 * Leitura de corpo, arquivos estáticos e afins continuam a requisição em outro
 * contexto assíncrono. Este embrulho devolve a requisição à unidade dela.
 */
export function manterUnidade(middleware) {
  return (req, res, next) => {
    const store = req.contextoUnidade;
    if (!store) return middleware(req, res, next);
    return entrarNoContexto(store, () => middleware(req, res, AsyncResource.bind(next)));
  };
}

/** Depois do login: a pessoa só fica numa unidade que ela pode abrir. */
export function conferirAcessoAUnidade(req, res, next) {
  const store = req.contextoUnidade;
  if (!store) return next();
  const user = req.authUser;
  if (user && req.authType === 'session') {
    const permitidas = unidadesPermitidas(user);
    if (!permitidas.includes(store.unidadeId)) {
      if (store.origem === 'explicita') return res.status(403).json({ error: 'Você não tem acesso a esta unidade.', code: 'UNIDADE_SEM_ACESSO' });
      if (!permitidas.length) return res.status(403).json({ error: 'Sua conta ainda não tem acesso a nenhuma unidade.', code: 'SEM_UNIDADE' });
      store.unidadeId = permitidas[0];
      store.origem = 'acesso';
    }
  }
  req.unidadeId = store.unidadeId;
  return entrarNoContexto(store, next);
}

export { naUnidade };

/** Para uso em código que precisa saber a unidade sem ter `req` (ex.: rotinas). */
export function unidadeDaRequisicao() {
  return contextoAtual()?.unidadeId || ID_UNIDADE_PRINCIPAL;
}

export function caminhoDoBancoDaUnidade(unidade) {
  if (BANCO_EM_MEMORIA) return null;
  if (unidade.principal) return path.join(DATA_DIR, 'crm.sqlite');
  return path.join(UNIDADES_DIR, unidade.arquivo || `${unidade.id}.sqlite`);
}

export function bancoDaUnidade(unidadeId) {
  return abrirBancoDaUnidade(unidadeId);
}

export function fecharBancoDaUnidade(unidadeId) {
  const conn = conexoes.get(unidadeId);
  // Banco em memória (testes) some ao fechar; arquivada já não abre de qualquer jeito.
  if (!conn || BANCO_EM_MEMORIA) return;
  conexoes.delete(unidadeId);
  ultimoUso.delete(unidadeId);
  try {
    conn.close();
  } catch {}
}

/**
 * Fecha os bancos de unidade sem uso há mais de `ociosoMs` (padrão: ZAPFLOW_BANCO_OCIOSO_MIN, 30 min).
 * Com centenas de clientes, cada banco aberto ocupa memória; o próximo acesso reabre sozinho.
 */
export function fecharBancosParados(ociosoMs = (Number(process.env.ZAPFLOW_BANCO_OCIOSO_MIN) || 30) * 60000) {
  const limite = Date.now() - ociosoMs;
  let fechados = 0;
  for (const [id, em] of [...ultimoUso]) {
    if (em > limite) continue;
    fecharBancoDaUnidade(id);
    if (!conexoes.has(id)) fechados += 1;
  }
  return fechados;
}

export function bancosAbertos() {
  return conexoes.size;
}

if (!BANCO_EM_MEMORIA) setInterval(() => fecharBancosParados(), 5 * 60000).unref();
