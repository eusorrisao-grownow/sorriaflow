/**
 * SaaS: uma conta (cliente) nunca enxerga nem altera nada de outra conta.
 *
 * Com SAAS=1, cria duas contas pelo cadastro público (X e Y). Planta iscas
 * ("CANARIO_...") na conta Y (cliente, produto, pessoa, cargo, empresa, unidade)
 * e na conta da plataforma (Principal). Depois o DONO da conta X, que vê tudo da
 * conta dele, varre todas as rotas do servidor, inclusive as visões "da rede
 * inteira" (pessoas, cargos, auditoria), e manda escritas com os ids da conta Y.
 * Nenhuma resposta pode trazer isca, e nada da conta Y pode mudar.
 *   node scripts/test-contas-isolamento.mjs
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startTestServer } from './lib/servidor-de-teste.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function rotasDoServidor() {
  const arquivos = [];
  const andar = (d) => {
    for (const f of fs.readdirSync(d, { withFileTypes: true })) {
      if (f.isDirectory()) andar(path.join(d, f.name));
      else if (f.name.endsWith('.mjs')) arquivos.push(path.join(d, f.name));
    }
  };
  andar(path.join(ROOT, 'server'));
  const rotas = new Set();
  for (const f of arquivos) {
    const src = fs.readFileSync(f, 'utf8');
    for (const m of src.matchAll(/app\.(get|post|put|patch|delete)\(\s*['`]([^'`$]+)['`]/g)) rotas.add(`${m[1].toUpperCase()} ${m[2]}`);
  }
  return [...rotas].sort();
}

const { api, stop, novoCliente, terminal } = await startTestServer({ guardarTerminal: true, env: { SAAS: '1', SAAS_PLANO_TESTE: 'rede', ZAPFLOW_LIMITE_API: '20000' } });
try {
  const senha = 'SenhaForte123';
  const sorte = () => Math.random().toString(36).slice(2, 8);

  // ─── Cadastro de duas contas ─────────────────────────────────────────
  const cadastrar = async (rotulo, extra = {}) => {
    const cli = novoCliente();
    const r = await cli('/api/contas/cadastro', {
      method: 'POST',
      body: { empresa: `Empresa ${rotulo}`, nome: `Dono ${rotulo}`, email: `dono.${rotulo.toLowerCase()}@teste.local`, senha, aceitouTermos: true, ...extra },
    });
    assert.equal(r.status, 200, r.text);
    assert.equal(r.json.conta.status, 'teste', 'conta nova começa no período de teste');
    return { cli, conta: r.json.conta, unidade: r.json.unidade.id };
  };
  const X = await cadastrar('X');
  const marcaY = `CANARIO_Y_${sorte()}`;
  const Y = await cadastrar('Y', { empresa: `${marcaY} empresa`, unidade: { nome: `${marcaY} unidade` } });

  // O cadastro já entra, e cai na unidade da própria conta.
  const redeX = await X.cli('/api/rede');
  assert.equal(redeX.status, 200, redeX.text);
  assert.equal(redeX.json.dono, true, 'quem cadastra é dono da própria conta');
  assert.equal(redeX.json.unidadeAtual.id, X.unidade);
  assert.deepEqual(redeX.json.empresas.flatMap((e) => e.unidades.map((u) => u.id)), [X.unidade], 'o dono de X só vê a unidade de X');

  // E-mail já usado: recusa, sem dizer de quem é.
  const repetido = await novoCliente()('/api/contas/cadastro', { method: 'POST', body: { empresa: 'Outra', nome: 'Alguém', email: 'dono.y@teste.local', senha, aceitouTermos: true } });
  assert.equal(repetido.status, 409);
  assert.ok(!repetido.text.includes('Empresa Y') && !repetido.text.includes(marcaY));

  // ─── Iscas na conta Y ────────────────────────────────────────────────
  const c = await Y.cli('/api/contacts', { method: 'POST', body: { name: `${marcaY} cliente`, phone: `55219${String(Date.now()).slice(-8)}` } });
  assert.equal(c.status, 200, c.text);
  // Foto do dono de Y: a lista de fotos da equipe de X não pode trazer nome nem foto dele.
  const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
  assert.equal((await Y.cli('/api/perfil/foto', { method: 'POST', body: { dataUrl: png } })).status, 200);
  const idDonoY = (await Y.cli('/api/auth/status')).json.user.id;
  assert.ok((await Y.cli('/api/perfil/fotos')).json.fotos.some((f) => f.id === idDonoY), 'Y vê a própria foto');
  assert.ok(!(await X.cli('/api/perfil/fotos')).json.fotos.some((f) => f.id === idDonoY), 'X não vê nome nem foto do dono de Y');
  const p = await Y.cli('/api/products', { method: 'POST', body: { name: `${marcaY} produto`, price: 10, stock: 5 } });
  assert.equal(p.status, 200, p.text);
  const empY2 = await Y.cli('/api/rede/empresas', { method: 'POST', body: { nome: `${marcaY} segunda empresa`, unidade: { nome: `${marcaY} filial` } } });
  assert.equal(empY2.status, 200, empY2.text);
  const cargoY = await Y.cli('/api/rede/cargos', {
    method: 'POST',
    body: { nome: `${marcaY} cargo`, icone: 'star', cor: '#16a34a', empresaId: empY2.json.empresa.id, permissoes: { modulos: { clientes: ['ver'] } } },
  });
  assert.equal(cargoY.status, 200, cargoY.text);
  const pessoaY = await Y.cli('/api/rede/pessoas', {
    method: 'POST',
    body: { nome: `${marcaY} pessoa`, email: `pessoa.${sorte()}@y.local`, senha, acessos: [{ tipo: 'unidade', alvoId: empY2.json.unidade.id, cargoId: cargoY.json.cargo.id }] },
  });
  assert.equal(pessoaY.status, 200, pessoaY.text);
  // Espaços "da rede inteira", que agora são da conta inteira: mural, recados do chat e agenda.
  const mural = await Y.cli('/api/equipe/mural', { method: 'POST', body: { escopo: 'rede', titulo: `${marcaY} mural`, texto: 'para a conta toda' } });
  assert.equal(mural.status, 200, mural.text);
  const recado = await Y.cli('/api/rede/chat/salas/rede/mensagens', { method: 'POST', body: { texto: `${marcaY} recado` } });
  assert.equal(recado.status, 200, recado.text);
  const amanha = new Date(Date.now() + 86400000);
  const evento = await Y.cli('/api/equipe/eventos', {
    method: 'POST',
    body: { tipo: 'reuniao', escopo: 'rede', titulo: `${marcaY} reunião`, inicio: amanha.toISOString(), fim: new Date(amanha.getTime() + 3600000).toISOString() },
  });
  assert.equal(evento.status, 200, evento.text);
  const donoY = (await Y.cli('/api/rede/eu')).json.pessoa.id;
  const idsY = {
    dono: donoY,
    mural: mural.json.post.id,
    evento: evento.json.evento.id,
    contato: c.json.id,
    produto: p.json.id || p.json.product?.id,
    unidade: Y.unidade,
    empresa: empY2.json.empresa.id,
    pessoa: pessoaY.json.pessoa.id,
    cargo: cargoY.json.cargo.id,
  };

  // ─── Isca na conta da plataforma (Principal) ─────────────────────────
  const marcaP = `CANARIO_P_${sorte()}`;
  assert.equal((await api('/api/contacts', { method: 'POST', body: { name: `${marcaP} cliente`, phone: '5511988887777' } })).status, 200);
  const marcas = [marcaY, marcaP];

  // Na própria conta, a isca aparece (prova de que a varredura enxergaria um vazamento).
  assert.ok((await Y.cli('/api/bootstrap')).text.includes(marcaY), 'Y enxerga os próprios dados');
  assert.ok((await Y.cli('/api/rede/pessoas')).text.includes(`${marcaY} pessoa`), 'o dono de Y vê a pessoa dele');
  assert.ok((await Y.cli('/api/equipe/mural')).text.includes(`${marcaY} mural`), 'Y vê o próprio mural');
  assert.ok((await Y.cli('/api/rede/chat/salas/rede/mensagens')).text.includes(`${marcaY} recado`), 'Y vê os próprios recados');
  // A plataforma (conta Principal) também tem os recados dela: ninguém de cliente lê.
  assert.equal((await api('/api/rede/chat/salas/rede/mensagens', { method: 'POST', body: { texto: `${marcaP} recado` } })).status, 200);
  assert.equal((await api('/api/equipe/mural', { method: 'POST', body: { escopo: 'rede', titulo: `${marcaP} mural` } })).status, 200);

  // ─── O dono de X não entra em nada de Y ──────────────────────────────
  const na = (u) => ({ 'x-zapflow-unidade': u });
  for (const u of [Y.unidade, empY2.json.unidade.id]) {
    assert.equal((await X.cli('/api/bootstrap', { headers: na(u) })).status, 403, 'abrir unidade de outra conta pelo cabeçalho: 403');
    assert.equal((await X.cli(`/api/contacts?u=${u}`)).status, 403, 'abrir unidade de outra conta por ?u=: 403');
    assert.equal((await X.cli('/api/rede/unidade-atual', { method: 'POST', body: { unidadeId: u } })).status, 403, 'trocar para unidade de outra conta: 403');
  }
  const dono404 = [
    ['PATCH', `/api/rede/empresas/${idsY.empresa}`, { nome: 'Tomada' }],
    ['POST', '/api/rede/unidades', { empresaId: idsY.empresa, nome: 'Intrusa' }],
    ['PATCH', `/api/rede/unidades/${idsY.unidade}`, { nome: 'Tomada' }],
    ['POST', `/api/rede/unidades/${idsY.unidade}/arquivar`, {}],
    ['GET', `/api/rede/unidades/${idsY.unidade}/exportar`, undefined],
    ['PUT', `/api/rede/pessoas/${idsY.pessoa}/acessos`, { acessos: [] }],
    ['POST', `/api/rede/pessoas/${idsY.pessoa}/desativar`, {}],
    ['PATCH', `/api/rede/cargos/${idsY.cargo}`, { nome: 'Tomado' }],
    ['DELETE', `/api/rede/cargos/${idsY.cargo}`, undefined],
  ];
  for (const [metodo, caminho, body] of dono404) {
    const r = await X.cli(caminho, { method: metodo, body });
    assert.equal(r.status, 404, `${metodo} ${caminho} na conta de outro: 404 (veio ${r.status} ${r.text.slice(0, 120)})`);
  }
  // Dar à própria gente acesso à unidade ou ao cargo de outra conta: recusado.
  const minha = await X.cli('/api/rede/pessoas', { method: 'POST', body: { nome: 'Pessoa X', email: `pessoa.${sorte()}@x.local`, senha, acessos: [{ tipo: 'unidade', alvoId: idsY.unidade, cargoId: idsY.cargo }] } });
  assert.equal(minha.status, 400, 'acesso a unidade de outra conta: recusado');
  // Cargo-modelo da rede (vale para todas as contas): o dono de um cliente não muda nem apaga.
  const modelos = (await X.cli('/api/rede/cargos')).json.cargos.filter((k) => !k.empresaId);
  assert.ok(modelos.length > 0, 'os cargos-modelo aparecem para usar');
  assert.equal((await X.cli(`/api/rede/cargos/${modelos[0].id}`, { method: 'PATCH', body: { nome: 'Sequestrado' } })).status, 403, 'cargo-modelo não muda');
  assert.equal((await X.cli(`/api/rede/cargos/${modelos[0].id}`, { method: 'DELETE' })).status, 403, 'cargo-modelo não apaga');
  assert.equal((await X.cli('/api/rede/auditoria/verificar')).status, 403, 'a corrente do servidor inteiro é só da plataforma');
  // Horas: a jornada do dono de outra conta não se lê nem muda daqui.
  assert.equal((await X.cli(`/api/horas/jornada/${donoY}`)).status, 403, 'jornada de pessoa de outra conta: 403');
  assert.equal((await X.cli(`/api/horas/jornada/${donoY}`, { method: 'PUT', body: { custo_hora_cents: 1 } })).status, 403, 'mudar jornada de outra conta: 403');
  assert.equal((await X.cli(`/api/horas?pessoa=${donoY}`)).status, 403, 'horas de pessoa de outra conta: 403');
  // "Ver como" alguém de outra conta: recusado (seria entrar na conta do outro).
  const verComo = await X.cli('/api/rede/ver-como', { method: 'POST', body: { userId: idsY.pessoa } });
  assert.notEqual(verComo.status, 200, `ver como pessoa de outra conta: recusado (veio ${verComo.status})`);
  assert.equal((await X.cli('/api/rede/ver-como')).json?.verComo ?? null, null, 'e o modo não ficou ligado');
  // Transferir cliente para unidade de outra conta: a unidade nem aparece, e mandar direto dá 404.
  const clienteX = await X.cli('/api/contacts', { method: 'POST', body: { name: 'Cliente de X', phone: '5531977776666' } });
  assert.equal(clienteX.status, 200, clienteX.text);
  const opcoes = await X.cli(`/api/contacts/${clienteX.json.id}/transferir`);
  assert.equal(opcoes.status, 200, opcoes.text);
  assert.ok(!opcoes.json.unidades.some((u) => u.id === idsY.unidade), 'unidade de outra conta não aparece como destino');
  const transf = await X.cli(`/api/contacts/${clienteX.json.id}/transferir`, { method: 'POST', body: { unidade_id: idsY.unidade, motivo: 'tentativa' } });
  assert.equal(transf.status, 404, `transferir para outra conta: 404 (veio ${transf.status} ${transf.text.slice(0, 120)})`);
  assert.ok(!(await Y.cli('/api/contacts')).text.includes('Cliente de X'), 'nada chegou na conta Y');

  // ─── Varredura como dono de X ────────────────────────────────────────
  const rotas = rotasDoServidor();
  const fora = (r) => /^\w+ \/api\/auth\/(login|logout|setup)/.test(r) || r === 'GET /api/health' || r.includes('{*') || r === 'POST /api/contas/cadastro';
  const comIdsDeY = (p) => {
    if (!/:[a-zA-Z]+/.test(p)) return [p];
    return Object.values(idsY).map((id) => p.replace(/\/products\/:id/, `/products/${idsY.produto}`).replace(/:[a-zA-Z]+/g, id));
  };
  const vazamentos = [];
  let chamadas = 0;
  async function chamar(metodo, caminho) {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 10_000);
    try {
      const r = await X.cli(caminho, { method: metodo, body: metodo === 'GET' ? undefined : {}, signal: ctrl.signal });
      chamadas += 1;
      const achou = marcas.filter((m) => r.text.includes(m));
      if (achou.length) vazamentos.push(`${metodo} ${caminho} → ${achou.join(', ')}`);
    } catch (err) {
      if (err.name !== 'AbortError') throw err;
      chamadas += 1;
    } finally {
      clearTimeout(t);
    }
  }
  const gets = rotas.filter((r) => r.startsWith('GET ') && !fora(r));
  const escritas = rotas.filter((r) => !r.startsWith('GET ') && !fora(r));
  for (const r of gets) for (const caminho of comIdsDeY(r.slice(4))) await chamar('GET', caminho);
  await chamar('GET', '/api/rede/auditoria?limite=500');
  for (const r of escritas) {
    const [metodo, p0] = r.split(' ');
    for (const caminho of comIdsDeY(p0)) await chamar(metodo, caminho);
  }
  assert.deepEqual(vazamentos, [], `dado de outra conta apareceu para o dono de X:\n${vazamentos.join('\n')}`);
  console.log(`   varridas ${gets.length} rotas GET e ${escritas.length} de escrita como dono de X, com ids da conta Y: ${chamadas} chamadas, 0 vazamentos.`);

  // ─── Nada da conta Y mudou ───────────────────────────────────────────
  const depoisY = await Y.cli('/api/bootstrap');
  assert.ok(depoisY.text.includes(`${marcaY} cliente`) && depoisY.text.includes(`${marcaY} produto`), 'Y continua com cliente e produto');
  const pessoasY = await Y.cli('/api/rede/pessoas');
  const py = pessoasY.json.pessoas.find((x) => x.id === idsY.pessoa);
  assert.ok(py && py.ativo, 'a pessoa de Y continua ativa');
  assert.equal(py.acessos.length, 1, 'e com o mesmo acesso');
  const redeY = await Y.cli('/api/rede');
  assert.ok(redeY.json.empresas.some((e) => e.id === idsY.empresa && e.nome.includes(marcaY)), 'a empresa de Y continua com o nome dela');
  assert.ok((await Y.cli('/api/rede/cargos')).json.cargos.some((k) => k.id === idsY.cargo && k.nome.includes(marcaY)), 'o cargo de Y continua lá');
  assert.ok((await Y.cli('/api/equipe/mural')).text.includes(`${marcaY} mural`), 'o mural de Y continua lá (ninguém de fora arquivou)');
  const agendaY = await Y.cli(`/api/equipe/agenda?de=${new Date().toISOString().slice(0, 10)}&ate=${new Date(Date.now() + 5 * 86400000).toISOString().slice(0, 10)}`);
  assert.ok(agendaY.json.eventos.some((e) => e.id === idsY.evento && !e.cancelado), 'o evento de Y continua de pé (ninguém de fora cancelou)');

  // ─── Nenhum acesso ao banco escapou sem unidade ──────────────────────
  const avisos = terminal().split('\n').filter((l) => l.includes('[unidade]'));
  assert.deepEqual(avisos, [], 'todo acesso ao banco aconteceu dentro de uma unidade');

  console.log('✅ Cada conta só enxerga e altera o que é dela.');
} finally {
  stop();
}
