/**
 * Google Agenda com o app OAuth da plataforma (GOOGLE_CALENDAR_CLIENT_ID/SECRET no servidor):
 * as credenciais do servidor não são copiadas para a unidade (trocar o Secret vale na hora para
 * todas) e a unidade ainda pode usar credenciais próprias.
 *   node scripts/test-google-agenda-plataforma.mjs
 */
process.env.NODE_ENV = 'test';
process.env.ZAPFLOW_TEST_MEMORY = '1';
process.env.GOOGLE_CALENDAR_CLIENT_ID = 'plataforma.apps.googleusercontent.com';
process.env.GOOGLE_CALENDAR_CLIENT_SECRET = 'GOCSPX-secret-antigo';

import assert from 'node:assert/strict';

const { getSetting, setSetting } = await import('../server/db.mjs');
const g = await import('../server/google-calendar.mjs');

const pedidos = [];
g.setGoogleCalendarTransportForTests(async (url, options = {}) => {
  const corpo = Object.fromEntries(new URLSearchParams(typeof options.body === 'string' ? options.body : ''));
  pedidos.push({ url, corpo });
  if (url.startsWith('https://oauth2.googleapis.com/token')) return { ok: true, status: 200, data: { access_token: `tok_${pedidos.length}`, refresh_token: 'refresh_1', expires_in: 3600 } };
  if (url.startsWith('https://www.googleapis.com/oauth2/v2/userinfo')) return { ok: true, status: 200, data: { email: 'agenda@cliente.com' } };
  if (url.includes('/calendarList')) return { ok: true, status: 200, data: { items: [{ id: 'primary', summary: 'Agenda', primary: true, accessRole: 'owner' }] } };
  return { ok: true, status: 200, data: { id: 'primary', summary: 'Agenda', items: [] } };
});

const origem = 'https://crm.grownow.local';

// Sem nada cadastrado na unidade: vale o app da plataforma.
let st = g.getGoogleCalendarStatus(origem);
assert.equal(st.configured, true, 'credenciais do servidor bastam');
const auth = g.buildGoogleOAuthUrl(origem);
assert.ok(auth.url.includes('client_id=plataforma.apps.googleusercontent.com'));
assert.equal(auth.redirectUri, `${origem}/api/integrations/google-calendar/callback`);

st = await g.completeGoogleOAuthCallback({ code: 'c1', state: auth.state, origin: origem });
assert.equal(st.connected, true);
assert.equal(st.email, 'agenda@cliente.com');
const troca = pedidos.find((p) => p.corpo.grant_type === 'authorization_code');
assert.equal(troca.corpo.client_secret, 'GOCSPX-secret-antigo');
assert.equal(troca.corpo.redirect_uri, `${origem}/api/integrations/google-calendar/callback`);

// O banco da unidade não guarda as credenciais do servidor.
let salvo = getSetting('google_calendar_config', {});
assert.equal(salvo.clientId, '', 'Client ID do servidor não vai para a unidade');
assert.equal(salvo.clientSecretEnc, '', 'Secret do servidor não vai para a unidade');
assert.ok(salvo.refreshTokenEnc, 'o token da conta Google fica guardado (criptografado)');

// Trocou o Secret no servidor: a renovação do token já usa o novo.
process.env.GOOGLE_CALENDAR_CLIENT_SECRET = 'GOCSPX-secret-novo';
setSetting('google_calendar_config', { ...salvo, tokenExpiresAt: 0 });
const teste = await g.testGoogleCalendarConnection();
assert.equal(teste.ok, true, JSON.stringify(teste));
const renovacao = pedidos.filter((p) => p.corpo.grant_type === 'refresh_token').at(-1);
assert.ok(renovacao, 'renovou o token');
assert.equal(renovacao.corpo.client_secret, 'GOCSPX-secret-novo');
assert.equal(renovacao.corpo.client_id, 'plataforma.apps.googleusercontent.com');

// A unidade ainda pode usar um app próprio: esse fica guardado e vale mais que o do servidor.
g.updateGoogleCalendarConfig({ clientId: 'proprio.apps.googleusercontent.com', clientSecret: 'GOCSPX-proprio' });
salvo = getSetting('google_calendar_config', {});
assert.equal(salvo.clientId, 'proprio.apps.googleusercontent.com');
assert.ok(salvo.clientSecretEnc && !String(salvo.clientSecretEnc).includes('GOCSPX-proprio'), 'secret próprio guardado criptografado');
assert.ok(g.buildGoogleOAuthUrl(origem).url.includes('client_id=proprio.apps.googleusercontent.com'));

console.log('✅ Google Agenda: app OAuth da plataforma sem copiar credenciais para a unidade, Secret trocado vale na hora.');
