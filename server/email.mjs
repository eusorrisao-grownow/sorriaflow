// E-mail transacional (confirmar cadastro, redefinir senha).
//
// Com RESEND_API_KEY, envia pelo Resend (https://resend.com), por HTTP, sem biblioteca.
// Sem a chave, não envia: escreve o e-mail no terminal do servidor. Serve para
// desenvolver e para a instalação própria, onde quem administra lê o terminal.
// Nos testes (NODE_ENV=test), guarda os e-mails em memória para conferir.

const RESEND_URL = 'https://api.resend.com/emails';
const NOME_DO_PRODUTO = process.env.PRODUTO_NOME || 'Grownow';

const caixaDeTeste = [];

export function emailConfigurado() {
  return Boolean(process.env.RESEND_API_KEY && process.env.EMAIL_FROM);
}

/** Só nos testes: os e-mails "enviados", do mais antigo ao mais novo. */
export function emailsDeTeste() {
  return caixaDeTeste;
}

const escapar = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

/** Um e-mail simples: título, um parágrafo, um botão e o link escrito por extenso. */
export function montarEmail({ titulo, texto, botao, link, rodape = '' }) {
  const html = `<!doctype html><html><body style="margin:0;background:#f4f5f7;font-family:Arial,Helvetica,sans-serif;color:#111318">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:32px 16px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#fff;border-radius:12px;padding:32px">
<tr><td style="font-size:14px;font-weight:bold;color:#ED411A;padding-bottom:16px">${escapar(NOME_DO_PRODUTO)}</td></tr>
<tr><td style="font-size:22px;font-weight:bold;padding-bottom:12px">${escapar(titulo)}</td></tr>
<tr><td style="font-size:15px;line-height:1.5;padding-bottom:24px">${escapar(texto)}</td></tr>
<tr><td style="padding-bottom:24px"><a href="${escapar(link)}" style="display:inline-block;background:#ED411A;color:#fff;text-decoration:none;font-weight:bold;padding:12px 22px;border-radius:8px">${escapar(botao)}</a></td></tr>
<tr><td style="font-size:12px;color:#5b616e;line-height:1.5">Se o botão não abrir, copie este endereço no navegador:<br><span style="word-break:break-all">${escapar(link)}</span></td></tr>
${rodape ? `<tr><td style="font-size:12px;color:#5b616e;padding-top:16px">${escapar(rodape)}</td></tr>` : ''}
</table></td></tr></table></body></html>`;
  const textoPuro = `${titulo}\n\n${texto}\n\n${botao}: ${link}\n${rodape ? `\n${rodape}\n` : ''}`;
  return { html, texto: textoPuro };
}

/**
 * Envia um e-mail. Nunca lança: devolve { enviado, motivo }. Quem chama decide o que
 * dizer à pessoa, mas a resposta da API não muda (não pode revelar se o e-mail existe).
 */
export async function enviarEmail({ para, assunto, html, texto }) {
  if (process.env.NODE_ENV === 'test') {
    caixaDeTeste.push({ para, assunto, html, texto, em: new Date().toISOString() });
    return { enviado: true, teste: true };
  }
  if (!emailConfigurado()) {
    console.log(`\n[e-mail] (sem RESEND_API_KEY: não foi enviado, só mostrado aqui)\nPara: ${para}\nAssunto: ${assunto}\n${texto}\n`);
    return { enviado: false, motivo: 'sem_provedor' };
  }
  try {
    const r = await fetch(RESEND_URL, {
      method: 'POST',
      headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: process.env.EMAIL_FROM, to: [para], subject: assunto, html, text: texto }),
      signal: AbortSignal.timeout(15_000),
    });
    if (!r.ok) {
      console.error('[e-mail] o Resend recusou:', r.status, (await r.text().catch(() => '')).slice(0, 300));
      return { enviado: false, motivo: `http_${r.status}` };
    }
    return { enviado: true };
  } catch (err) {
    console.error('[e-mail] falhou ao enviar:', err?.message || err);
    return { enviado: false, motivo: 'erro' };
  }
}
