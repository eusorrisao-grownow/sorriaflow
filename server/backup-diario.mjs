// Backup diário da instalação inteira (todas as contas e unidades), para recuperar a VPS se ela cair.
//
// 1) Na VPS: uma cópia consistente de cada banco (VACUUM INTO, sem parar o sistema) em
//    data/backups/diario/AAAA-MM-DD/, mais a chave de criptografia dos segredos. Guarda BACKUP_DIAS dias (7).
// 2) Fora da VPS (opcional, recomendado): envia a mesma cópia para um armazenamento compatível com S3
//    (Cloudflare R2, Backblaze B2, Amazon S3…), compactada e criptografada com BACKUP_SENHA (AES-256-GCM).
//    Sem a senha ninguém abre, nem quem tiver acesso ao armazenamento. Para abrir: scripts/abrir-backup.mjs.
//
// Fotos, áudios e sessões do WhatsApp não entram (são grandes); use o backup de volume do Dokploy/Coolify
// para eles, se quiser. Este módulo não importa o resto do sistema: dá para testar e usar sozinho.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { DatabaseSync } from 'node:sqlite';

const MAGICO = Buffer.from('SFBK1');

// ─── Criptografia do arquivo ────────────────────────────────────────────────
export function criptografar(dados, senha) {
  const sal = crypto.randomBytes(16);
  const iv = crypto.randomBytes(12);
  const chave = crypto.scryptSync(senha, sal, 32);
  const c = crypto.createCipheriv('aes-256-gcm', chave, iv);
  const corpo = Buffer.concat([c.update(zlib.gzipSync(dados)), c.final()]);
  return Buffer.concat([MAGICO, sal, iv, c.getAuthTag(), corpo]);
}

export function descriptografar(arquivo, senha) {
  if (!arquivo.subarray(0, 5).equals(MAGICO)) throw new Error('Não é um backup do Grownow.');
  const sal = arquivo.subarray(5, 21);
  const iv = arquivo.subarray(21, 33);
  const tag = arquivo.subarray(33, 49);
  const d = crypto.createDecipheriv('aes-256-gcm', crypto.scryptSync(senha, sal, 32), iv);
  d.setAuthTag(tag);
  try {
    return zlib.gunzipSync(Buffer.concat([d.update(arquivo.subarray(49)), d.final()]));
  } catch {
    throw new Error('Senha errada ou arquivo corrompido.');
  }
}

// ─── Assinatura AWS (SigV4), usada pelo S3 e compatíveis ─────────────────────
const sha256 = (dados) => crypto.createHash('sha256').update(dados).digest('hex');
const hmac = (chave, texto) => crypto.createHmac('sha256', chave).update(texto).digest();
const codificar = (s) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);

/** Devolve os cabeçalhos assinados (Authorization, x-amz-date e os que vieram). */
export function assinarAws({ metodo, url, regiao, servico, chave, segredo, cabecalhos = {}, hashDoCorpo, agora = new Date() }) {
  const u = new URL(url);
  const amzData = agora.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  const dia = amzData.slice(0, 8);
  const todos = { ...Object.fromEntries(Object.entries(cabecalhos).map(([k, v]) => [k.toLowerCase(), String(v).trim()])), host: u.host, 'x-amz-date': amzData };
  const nomes = Object.keys(todos).sort();
  const consulta = [...u.searchParams.entries()]
    .map(([k, v]) => [codificar(k), codificar(v)])
    .sort(([a, x], [b, y]) => (a === b ? (x < y ? -1 : 1) : a < b ? -1 : 1))
    .map(([k, v]) => `${k}=${v}`)
    .join('&');
  const pedido = [metodo, u.pathname || '/', consulta, nomes.map((n) => `${n}:${todos[n]}\n`).join(''), nomes.join(';'), hashDoCorpo].join('\n');
  const escopo = `${dia}/${regiao}/${servico}/aws4_request`;
  const paraAssinar = ['AWS4-HMAC-SHA256', amzData, escopo, sha256(pedido)].join('\n');
  const k = hmac(hmac(hmac(hmac(`AWS4${segredo}`, dia), regiao), servico), 'aws4_request');
  const assinatura = crypto.createHmac('sha256', k).update(paraAssinar).digest('hex');
  return { ...todos, authorization: `AWS4-HMAC-SHA256 Credential=${chave}/${escopo}, SignedHeaders=${nomes.join(';')}, Signature=${assinatura}` };
}

/** Configuração do armazenamento externo, ou null quando não está configurado. */
export function destinoExterno(env = process.env) {
  const c = {
    endpoint: String(env.BACKUP_S3_ENDPOINT || '').replace(/\/+$/, ''),
    regiao: env.BACKUP_S3_REGIAO || env.BACKUP_S3_REGION || 'auto',
    bucket: env.BACKUP_S3_BUCKET || '',
    chave: env.BACKUP_S3_CHAVE || env.BACKUP_S3_ACCESS_KEY || '',
    segredo: env.BACKUP_S3_SEGREDO || env.BACKUP_S3_SECRET_KEY || '',
    prefixo: String(env.BACKUP_S3_PREFIXO || 'grownow').replace(/^\/+|\/+$/g, ''),
    senha: env.BACKUP_SENHA || '',
  };
  if (!c.endpoint || !c.bucket || !c.chave || !c.segredo) return null;
  return c;
}

async function enviarParaFora(destino, nome, dados) {
  const chaveDoObjeto = [destino.prefixo, nome].filter(Boolean).join('/');
  const url = `${destino.endpoint}/${codificar(destino.bucket)}/${chaveDoObjeto.split('/').map(codificar).join('/')}`;
  const hash = sha256(dados);
  const cabecalhos = assinarAws({
    metodo: 'PUT',
    url,
    regiao: destino.regiao,
    servico: 's3',
    chave: destino.chave,
    segredo: destino.segredo,
    cabecalhos: { 'x-amz-content-sha256': hash, 'content-type': 'application/octet-stream' },
    hashDoCorpo: hash,
  });
  delete cabecalhos.host; // o fetch põe o host sozinho (o mesmo que foi assinado)
  const r = await fetch(url, { method: 'PUT', headers: cabecalhos, body: dados, signal: AbortSignal.timeout(120_000) });
  if (!r.ok) throw new Error(`armazenamento respondeu ${r.status}: ${(await r.text()).slice(0, 200)}`);
}

// ─── O backup ───────────────────────────────────────────────────────────────
/** Data de hoje em Brasília (AAAA-MM-DD) e a hora. */
export function agoraEmBrasilia(d = new Date()) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' }).formatToParts(d).map((x) => [x.type, x.value]));
  return { dia: `${p.year}-${p.month}-${p.day}`, hora: Number(p.hour) };
}

function copiarBanco(origem, destino) {
  const conn = new DatabaseSync(origem, { readOnly: true });
  try {
    conn.exec(`VACUUM INTO '${destino.replace(/'/g, "''")}'`);
  } finally {
    conn.close();
  }
}

/**
 * Faz o backup de hoje.
 * @param {{ dados: string, destino?: string, dias?: number, externo?: object|null, agora?: Date }} opcoes
 */
export async function fazerBackupDiario({ dados, destino = path.join(dados, 'backups', 'diario'), dias = 7, externo = destinoExterno(), agora = new Date() }) {
  const { dia } = agoraEmBrasilia(agora);
  const pasta = path.join(destino, dia);
  const temporaria = `${pasta}.parcial`;
  fs.rmSync(temporaria, { recursive: true, force: true });
  fs.mkdirSync(path.join(temporaria, 'unidades'), { recursive: true });

  const arquivos = [];
  for (const nome of ['rede.sqlite', 'crm.sqlite']) {
    if (fs.existsSync(path.join(dados, nome))) {
      copiarBanco(path.join(dados, nome), path.join(temporaria, nome));
      arquivos.push(nome);
    }
  }
  const pastaUnidades = path.join(dados, 'unidades');
  if (fs.existsSync(pastaUnidades)) {
    for (const nome of fs.readdirSync(pastaUnidades).filter((n) => n.endsWith('.sqlite'))) {
      copiarBanco(path.join(pastaUnidades, nome), path.join(temporaria, 'unidades', nome));
      arquivos.push(`unidades/${nome}`);
    }
  }
  // Sem a chave, os segredos guardados (tokens, chaves de IA) não abrem depois de restaurar.
  if (fs.existsSync(path.join(dados, '.secret.key'))) {
    fs.copyFileSync(path.join(dados, '.secret.key'), path.join(temporaria, '.secret.key'));
    fs.chmodSync(path.join(temporaria, '.secret.key'), 0o600);
    arquivos.push('.secret.key');
  }
  const manifesto = { formato: 'grownow-backup-diario', versao: 1, dia, feitoEm: agora.toISOString(), arquivos };
  fs.writeFileSync(path.join(temporaria, 'manifesto.json'), JSON.stringify(manifesto, null, 2));
  fs.rmSync(pasta, { recursive: true, force: true });
  fs.renameSync(temporaria, pasta);

  // Guarda só os últimos `dias` backups locais.
  const antigos = fs
    .readdirSync(destino)
    .filter((n) => /^\d{4}-\d{2}-\d{2}$/.test(n))
    .sort()
    .reverse()
    .slice(Math.max(1, dias));
  for (const n of antigos) fs.rmSync(path.join(destino, n), { recursive: true, force: true });

  let enviado = false;
  if (externo) {
    if (!externo.senha || externo.senha.length < 12) throw new Error('BACKUP_SENHA (12 caracteres ou mais) é obrigatória para mandar o backup para fora da VPS.');
    for (const nome of [...arquivos, 'manifesto.json']) {
      await enviarParaFora(externo, `${dia}/${nome}.gz.enc`, criptografar(fs.readFileSync(path.join(pasta, nome)), externo.senha));
    }
    fs.writeFileSync(path.join(pasta, '.enviado'), new Date().toISOString());
    enviado = true;
  }
  return { dia, pasta, arquivos, enviado };
}

// ─── Agendamento ────────────────────────────────────────────────────────────
const estado = { ultimo: null, erro: null, rodando: false };
// Ligado por padrão no SaaS; na instalação própria, só com BACKUP_DIARIO=1. BACKUP_DIARIO=0 desliga.
const ligado = (saas) => process.env.BACKUP_DIARIO === '1' || (saas && process.env.BACKUP_DIARIO !== '0');
let saasLigado = false;
export function estadoDoBackup() {
  return { ...estado, externo: Boolean(destinoExterno()), ligado: ligado(saasLigado), hora: Number(process.env.BACKUP_HORA ?? 3) };
}

/** Confere a cada 20 min: passou da BACKUP_HORA (3h, Brasília) e ainda não fez hoje → faz. */
export function agendarBackupDiario({ dados, saas = false }) {
  saasLigado = saas;
  if (!ligado(saas) || process.env.NODE_ENV === 'test') return;
  const hora = Number(process.env.BACKUP_HORA ?? 3);
  const dias = Number(process.env.BACKUP_DIAS) || 7;
  const destino = path.join(dados, 'backups', 'diario');
  const conferir = async () => {
    const { dia, hora: agoraHora } = agoraEmBrasilia();
    // Feito = a pasta de hoje existe e, com armazenamento externo, o envio também terminou.
    const feito = fs.existsSync(path.join(destino, dia)) && (!destinoExterno() || fs.existsSync(path.join(destino, dia, '.enviado')));
    if (estado.rodando || agoraHora < hora || feito) return;
    if (estado.erro?.dia === dia && Date.now() - estado.erro.em < 60 * 60000) return; // falhou há pouco: espera 1 h
    estado.rodando = true;
    try {
      const r = await fazerBackupDiario({ dados, destino, dias });
      estado.ultimo = { dia: r.dia, em: new Date().toISOString(), arquivos: r.arquivos.length, enviado: r.enviado };
      estado.erro = null;
      console.log(`[backup] ${r.dia}: ${r.arquivos.length} arquivo(s)${r.enviado ? ', enviado para fora da VPS' : ' (só na VPS: configure BACKUP_S3_* para mandar para fora)'}.`);
    } catch (err) {
      estado.erro = { dia, em: Date.now(), mensagem: err.message };
      console.error('[backup] falhou:', err.message);
    } finally {
      estado.rodando = false;
    }
  };
  setTimeout(conferir, 60_000).unref();
  setInterval(conferir, 20 * 60000).unref();
}
