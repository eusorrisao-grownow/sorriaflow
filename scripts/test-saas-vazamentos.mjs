/**
 * SaaS: recursos que eram globais. Áudios por unidade, endereços públicos sem ?u= (não caem na
 * unidade da plataforma), o script de rastreamento do site com a unidade e o limite por conta.
 *   node scripts/test-saas-vazamentos.mjs
 */
import assert from 'node:assert/strict';
import { startTestServer } from './lib/servidor-de-teste.mjs';

const senha = 'SenhaForte123';
// Um "áudio" que passa na conferência (começa com OggS).
const audio = `data:audio/ogg;base64,${Buffer.concat([Buffer.from('OggS'), Buffer.alloc(64, 1)]).toString('base64')}`;

// ─── 1. Com SAAS ──────────────────────────────────────────────────────────
{
  const { api, stop, novoCliente } = await startTestServer({ env: { SAAS: '1', ZAPFLOW_LIMITE_API: '5000', ZAPFLOW_LIMITE_CADASTRO: '1000', SAAS_LIMITE_API_CONTA: '40' } });
  try {
    const cadastrar = async (nome, empresa, email) => {
      const c = novoCliente();
      const r = await c('/api/contas/cadastro', { method: 'POST', body: { nome, empresa, email, senha, aceitouTermos: true } });
      assert.equal(r.status, 200, r.text);
      return { c, unidade: r.json.unidade.id };
    };
    const A = await cadastrar('Ana Lima', 'Loja da Ana', 'ana@loja.local');
    const B = await cadastrar('Bruno Reis', 'Pet do Bruno', 'bruno@pet.local');

    // Áudio gravado em A: A ouve; B (outra conta) não acha o arquivo nem sabendo o endereço.
    const contato = await A.c('/api/contacts', { method: 'POST', body: { name: 'Cliente A', phone: '5521988887777' } });
    assert.equal(contato.status, 200, contato.text);
    const up = await A.c(`/api/contacts/${contato.json.id || contato.json.contact?.id}/audio-upload`, { method: 'POST', body: { dataUrl: audio } });
    assert.equal(up.status, 200, up.text);
    assert.match(up.json.audioUrl, /^\/api\/audio\/mic_/);
    assert.equal((await A.c(up.json.audioUrl)).status, 200, 'a própria conta ouve');
    const deB = await B.c(up.json.audioUrl);
    assert.notEqual(deB.status, 200, 'outra conta não ouve');
    assert.ok(!deB.text.includes('OggS'));

    // Endereços públicos sem ?u=: recusados (não caem na unidade da plataforma).
    const anonimo = novoCliente();
    for (const [metodo, caminho] of [
      ['POST', '/t/collect'],
      ['GET', '/t/sdk.js?key=x'],
      ['GET', '/r/site'],
      ['POST', '/api/whatsapp/webhook'],
      ['GET', '/api/whatsapp/webhook?hub.mode=subscribe'],
      ['POST', '/mcp'],
    ]) {
      const r = await anonimo(caminho, { method: metodo, body: metodo === 'POST' ? {} : undefined });
      assert.equal(r.status, 404, `${metodo} ${caminho} sem unidade: ${r.status} ${r.text.slice(0, 120)}`);
      assert.equal(r.json?.code, 'SEM_UNIDADE', `${metodo} ${caminho}`);
    }
    // API pública com token, sem unidade: também recusada.
    assert.equal((await anonimo('/api/v1/contacts', { headers: { Authorization: 'Bearer qualquer' } })).json?.code, 'SEM_UNIDADE');
    // Com ?u= da unidade, segue o caminho normal dela (não é mais "sem unidade").
    const comU = await anonimo(`/r/site?u=${A.unidade}`);
    assert.notEqual(comU.json?.code, 'SEM_UNIDADE');
    const sdk = await anonimo(`/t/sdk.js?key=x&u=${A.unidade}`);
    assert.equal(sdk.status, 200);
    assert.ok(sdk.text.includes(`u=${A.unidade}`), 'o SDK manda os eventos para a unidade certa');

    // A unidade principal (a da plataforma) também leva ?u= no SaaS: sem isso o servidor recusaria.
    const rede = await api('/api/rede');
    assert.equal(rede.json.saas, true);
    const principal = rede.json.unidadeAtual.id;
    const info = await api('/api/whatsapp/webhook-info');
    assert.ok(info.json.path.includes(`u=${principal}`), `webhook da principal com a unidade: ${info.json.path}`);
    const sdkPrincipal = await anonimo(`/t/sdk.js?key=x&u=${principal}`);
    assert.equal(sdkPrincipal.status, 200, 'SDK da principal abre com ?u=');

    // O script de rastreamento do site leva a unidade nos links /r/site.
    const snippet = await A.c('/api/tracking/snippet.js');
    assert.equal(snippet.status, 200);
    assert.ok(snippet.text.includes(JSON.stringify(A.unidade)), 'o script do site sabe de qual unidade é');
    assert.ok(snippet.text.includes('p.set("u",U)'));

    // Limite por conta (40/min aqui): duas sessões da mesma conta somam; a outra conta segue normal.
    const A2 = novoCliente();
    assert.equal((await A2('/api/auth/login', { method: 'POST', body: { email: 'ana@loja.local', password: senha } })).status, 200);
    let ultimo = 200;
    for (let i = 0; i < 45 && ultimo !== 429; i++) ultimo = (await (i % 2 ? A2 : A.c)('/api/contacts')).status;
    assert.equal(ultimo, 429, 'a conta passou do limite por minuto');
    const barrado = await A.c('/api/contacts');
    assert.equal(barrado.status, 429);
    assert.match(barrado.json.error, /Sua conta fez muitas requisições/);
    assert.equal((await A.c('/api/auth/status')).status, 200, 'login e status continuam');
    assert.equal((await B.c('/api/contacts')).status, 200, 'a outra conta não sente');
  } finally {
    await stop();
  }
}

// ─── 2. Instalação própria: endereços sem ?u= continuam indo para a unidade principal ──
{
  const { api, stop, novoCliente } = await startTestServer();
  try {
    const anonimo = novoCliente();
    assert.notEqual((await anonimo('/r/site')).json?.code, 'SEM_UNIDADE');
    assert.notEqual((await anonimo('/t/collect', { method: 'POST', body: {} })).json?.code, 'SEM_UNIDADE');
    // Áudio da unidade principal continua em /api/audio/ e abre.
    const contato = await api('/api/contacts', { method: 'POST', body: { name: 'Cliente', phone: '5521977776666' } });
    const up = await api(`/api/contacts/${contato.json.id || contato.json.contact?.id}/audio-upload`, { method: 'POST', body: { dataUrl: audio } });
    assert.equal(up.status, 200, up.text);
    assert.equal((await api(up.json.audioUrl)).status, 200);
    // Script do site na principal: sem unidade (os links de sempre).
    assert.ok((await api('/api/tracking/snippet.js')).text.includes('var U=""'));
  } finally {
    await stop();
  }
}

console.log('✅ Áudios por unidade, endereços públicos e limite por conta funcionando.');
