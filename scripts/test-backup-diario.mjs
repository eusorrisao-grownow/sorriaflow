/**
 * Backup diário: cópia consistente dos bancos, retenção, criptografia, envio para armazenamento
 * compatível com S3 (assinatura AWS v4) e, no SaaS, WhatsApp por QR fora do ar em conta bloqueada.
 *   node scripts/test-backup-diario.mjs
 */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { assinarAws, criptografar, descriptografar, fazerBackupDiario, agoraEmBrasilia, destinoExterno } from '../server/backup-diario.mjs';
import { startTestServer } from './lib/servidor-de-teste.mjs';

// ─── 1. Assinatura AWS v4: exemplo oficial da documentação (IAM ListUsers) ──
{
  const h = assinarAws({
    metodo: 'GET',
    url: 'https://iam.amazonaws.com/?Action=ListUsers&Version=2010-05-08',
    regiao: 'us-east-1',
    servico: 'iam',
    chave: 'AKIDEXAMPLE',
    segredo: 'wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY',
    cabecalhos: { 'Content-Type': 'application/x-www-form-urlencoded; charset=utf-8' },
    hashDoCorpo: crypto.createHash('sha256').update('').digest('hex'),
    agora: new Date('2015-08-30T12:36:00Z'),
  });
  assert.equal(
    h.authorization,
    'AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE/20150830/us-east-1/iam/aws4_request, SignedHeaders=content-type;host;x-amz-date, Signature=5d672d79c15b13162d9279b0855cfba6789a8edb4c82c400e06b5924a6f2b5d7'
  );
}

// ─── 2. Criptografia ───────────────────────────────────────────────────────
{
  const dados = Buffer.from('conteúdo secreto '.repeat(100));
  const enc = criptografar(dados, 'senha-bem-comprida');
  assert.ok(!enc.includes(Buffer.from('conteúdo secreto')), 'o arquivo não deixa ver o conteúdo');
  assert.deepEqual(descriptografar(enc, 'senha-bem-comprida'), dados);
  assert.throws(() => descriptografar(enc, 'senha-errada-aqui'), /Senha errada/);
  assert.throws(() => descriptografar(Buffer.from('qualquer coisa'), 'x'), /Não é um backup/);
}

// ─── 3. Backup local: cópia consistente com o banco em uso, e retenção ────
const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'sf-backup-'));
const dados = path.join(raiz, 'data');
fs.mkdirSync(path.join(dados, 'unidades'), { recursive: true });
const bancos = {};
for (const nome of ['rede.sqlite', 'crm.sqlite', 'unidades/uni_a.sqlite']) {
  const c = new DatabaseSync(path.join(dados, nome));
  c.exec("PRAGMA journal_mode = WAL; CREATE TABLE t (v TEXT); INSERT INTO t VALUES ('" + nome + "')");
  bancos[nome] = c; // continua aberto e com dados no WAL, como no servidor
}
fs.writeFileSync(path.join(dados, '.secret.key'), 'a'.repeat(64));
try {
  const r = await fazerBackupDiario({ dados, externo: null, agora: new Date('2026-12-09T12:00:00Z') });
  assert.equal(r.dia, '2026-12-09');
  assert.deepEqual(r.arquivos.sort(), ['.secret.key', 'crm.sqlite', 'rede.sqlite', 'unidades/uni_a.sqlite']);
  for (const nome of ['rede.sqlite', 'crm.sqlite', 'unidades/uni_a.sqlite']) {
    const copia = new DatabaseSync(path.join(r.pasta, nome), { readOnly: true });
    assert.equal(copia.prepare('SELECT v FROM t').get().v, nome, `${nome} copiado com os dados do WAL`);
    copia.close();
  }
  assert.equal(fs.statSync(path.join(r.pasta, '.secret.key')).mode & 0o777, 0o600);
  assert.equal(JSON.parse(fs.readFileSync(path.join(r.pasta, 'manifesto.json'))).arquivos.length, 4);

  // Retenção: 10 dias seguidos, guarda os 7 mais novos.
  for (let d = 10; d <= 19; d++) await fazerBackupDiario({ dados, externo: null, dias: 7, agora: new Date(`2026-12-${d}T12:00:00Z`) });
  const pastas = fs.readdirSync(path.join(dados, 'backups', 'diario')).sort();
  assert.deepEqual(pastas, ['2026-12-13', '2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17', '2026-12-18', '2026-12-19']);

  // Data de Brasília (o dia vira 3 h depois de UTC).
  assert.deepEqual(agoraEmBrasilia(new Date('2026-12-10T02:30:00Z')), { dia: '2026-12-09', hora: 23 });

  // ─── 4. Envio para fora (S3 de mentira) ─────────────────────────────────
  const recebidos = new Map();
  const s3 = http.createServer((req, res) => {
    const partes = [];
    req.on('data', (c) => partes.push(c));
    req.on('end', () => {
      const corpo = Buffer.concat(partes);
      const hash = crypto.createHash('sha256').update(corpo).digest('hex');
      // Refaz a assinatura com o que chegou: confere que host, caminho, hash e data são os assinados.
      const esperado = assinarAws({
        metodo: req.method,
        url: `http://${req.headers.host}${req.url}`,
        regiao: 'auto',
        servico: 's3',
        chave: 'CHAVE',
        segredo: 'SEGREDO',
        cabecalhos: { 'x-amz-content-sha256': hash, 'content-type': req.headers['content-type'] },
        hashDoCorpo: hash,
        agora: new Date(req.headers['x-amz-date'].replace(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/, '$1-$2-$3T$4:$5:$6Z')),
      });
      if (req.method !== 'PUT' || req.headers.authorization !== esperado.authorization || req.headers['x-amz-content-sha256'] !== hash) {
        res.writeHead(403).end('assinatura');
        return;
      }
      recebidos.set(decodeURIComponent(req.url), corpo);
      res.writeHead(200).end();
    });
  });
  await new Promise((ok) => s3.listen(0, '127.0.0.1', ok));
  const env = { BACKUP_S3_ENDPOINT: `http://127.0.0.1:${s3.address().port}`, BACKUP_S3_BUCKET: 'meus-backups', BACKUP_S3_CHAVE: 'CHAVE', BACKUP_S3_SEGREDO: 'SEGREDO', BACKUP_SENHA: 'uma senha bem grande' };
  try {
    assert.equal(destinoExterno({}), null, 'sem configuração, só local');
    await assert.rejects(fazerBackupDiario({ dados, externo: { ...destinoExterno(env), senha: '' }, agora: new Date('2026-12-20T12:00:00Z') }), /BACKUP_SENHA/);
    const r2 = await fazerBackupDiario({ dados, externo: destinoExterno(env), agora: new Date('2026-12-21T12:00:00Z') });
    assert.equal(r2.enviado, true);
    assert.ok(fs.existsSync(path.join(r2.pasta, '.enviado')));
    assert.deepEqual([...recebidos.keys()].sort(), [
      '/meus-backups/grownow/2026-12-21/.secret.key.gz.enc',
      '/meus-backups/grownow/2026-12-21/crm.sqlite.gz.enc',
      '/meus-backups/grownow/2026-12-21/manifesto.json.gz.enc',
      '/meus-backups/grownow/2026-12-21/rede.sqlite.gz.enc',
      '/meus-backups/grownow/2026-12-21/unidades/uni_a.sqlite.gz.enc',
    ]);
    // O que foi para fora abre com a senha e é o mesmo banco.
    const rede = descriptografar(recebidos.get('/meus-backups/grownow/2026-12-21/rede.sqlite.gz.enc'), env.BACKUP_SENHA);
    assert.deepEqual(rede, fs.readFileSync(path.join(r2.pasta, 'rede.sqlite')));
    // Armazenamento recusando (credencial errada): o backup avisa o erro.
    await assert.rejects(fazerBackupDiario({ dados, externo: { ...destinoExterno(env), segredo: 'errado' }, agora: new Date('2026-12-22T12:00:00Z') }), /403/);
  } finally {
    s3.close();
  }
} finally {
  for (const c of Object.values(bancos)) c.close();
  fs.rmSync(raiz, { recursive: true, force: true });
}

// ─── 5. SaaS: conta bloqueada tira o WhatsApp por QR do ar; liberada, volta ──
{
  const { api, stop, novoCliente } = await startTestServer({ env: { SAAS: '1', ZAPFLOW_LIMITE_CADASTRO: '1000' } });
  try {
    const c = novoCliente();
    const cad = await c('/api/contas/cadastro', { method: 'POST', body: { nome: 'Ana Lima', empresa: 'Loja', email: 'ana@loja.local', senha: 'SenhaForte123', aceitouTermos: true } });
    const { conta, unidade } = cad.json;
    assert.deepEqual((await api('/api/_teste/numeros-pausados', { method: 'POST', body: {} })).json.unidades, []);
    await api('/api/_teste/conta', { method: 'POST', body: { contaId: conta.id, testeAte: new Date(Date.now() - 86400000).toISOString() } });
    assert.deepEqual((await api('/api/_teste/numeros-pausados', { method: 'POST', body: {} })).json.unidades, [unidade.id], 'bloqueada: fora do ar');
    await api(`/api/plataforma/contas/${conta.id}/estender-teste`, { method: 'POST', body: { dias: 5 } });
    assert.deepEqual((await api('/api/_teste/numeros-pausados', { method: 'POST', body: {} })).json.unidades, [], 'liberada: de volta');
    const saude = await api('/api/plataforma/saude');
    assert.equal(saude.status, 200);
    assert.equal(typeof saude.json.memoriaMb, 'number');
    assert.equal((await c('/api/plataforma/saude')).status, 403);

    // Termos e privacidade do serviço hospedado (públicos), avisando que faltam os dados da empresa.
    const termos = await novoCliente()('/termos');
    assert.equal(termos.status, 200);
    assert.match(termos.text, /Termos de Uso do Grownow/);
    assert.match(termos.text, /Dados da empresa responsável ainda não configurados/);
    assert.match(termos.text, /Matheus Mongarde/, 'aviso da licença MIT do software base');
    const priv = await novoCliente()('/privacidade');
    assert.equal(priv.status, 200);
    assert.match(priv.text, /LGPD/);
  } finally {
    await stop();
  }
}

console.log('✅ Backup diário, envio para fora e números de conta bloqueada funcionando.');
