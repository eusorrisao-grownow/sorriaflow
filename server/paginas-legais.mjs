// SaaS: Termos de Uso e Política de Privacidade do serviço hospedado (/termos e /privacidade).
// Os dados da empresa vêm do ambiente (EMPRESA_*). Texto-base: revise com um advogado antes de vender.
// O software usado por baixo é o ZapFlow OS (licença MIT): o aviso de copyright continua no LICENSE.

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

function dados() {
  const e = process.env;
  return {
    produto: esc(e.PRODUTO_NOME || 'Grownow'),
    empresa: esc(e.EMPRESA_NOME || ''),
    cnpj: esc(e.EMPRESA_CNPJ || ''),
    email: esc(e.EMPRESA_EMAIL || ''),
    cidade: esc(e.EMPRESA_CIDADE || ''),
    diasTeste: Number(e.SAAS_DIAS_TESTE || 7) || 0,
    tolerancia: Number(e.SAAS_DIAS_TOLERANCIA || 5) || 0,
    retencao: Number(e.SAAS_DIAS_RETENCAO || 90) || 90,
    atualizado: esc(e.TERMOS_ATUALIZADOS_EM || '9 de dezembro de 2026'),
  };
}

const ESTILO = `:root{--bg:#f7f7f5;--card:#fff;--ink:#14161a;--ink2:#4b5160;--line:#e4e4e0;--acc:#16a34a}
@media (prefers-color-scheme:dark){:root{--bg:#0e1013;--card:#16191e;--ink:#eceef2;--ink2:#a3a9b6;--line:#272b33;--acc:#25d366}}
body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.65 Inter,system-ui,-apple-system,sans-serif}
main{max-width:760px;margin:0 auto;padding:48px 20px 80px}
article{background:var(--card);border:1px solid var(--line);border-radius:20px;padding:clamp(22px,5vw,48px)}
h1{font-size:clamp(28px,5vw,40px);letter-spacing:-.02em;line-height:1.1;margin:0 0 8px}
h2{font-size:19px;margin:34px 0 8px} p,li{color:var(--ink2)} strong{color:var(--ink)}
a{color:var(--acc)} .back{display:inline-block;margin-bottom:18px;font-weight:600;text-decoration:none}
.aviso{border:1px solid #f59e0b;background:rgba(245,158,11,.1);border-radius:12px;padding:10px 14px;color:var(--ink)}`;

function pagina(titulo, corpo, d) {
  const faltando = !d.empresa || !d.cnpj || !d.email;
  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${titulo} · ${d.produto}</title><style>${ESTILO}</style></head>
<body><main><a class="back" href="/">← Voltar ao ${d.produto}</a><article>
${faltando ? '<p class="aviso">Dados da empresa responsável ainda não configurados (EMPRESA_NOME, EMPRESA_CNPJ, EMPRESA_EMAIL).</p>' : ''}
${corpo}
</article></main></body></html>`;
}

function quem(d) {
  return d.empresa ? `<strong>${d.empresa}</strong>${d.cnpj ? `, CNPJ ${d.cnpj}` : ''}` : 'a empresa responsável pelo serviço';
}

export function termosDeUso() {
  const d = dados();
  return pagina(
    'Termos de Uso',
    `<h1>Termos de Uso do ${d.produto}</h1>
<p>Última atualização: ${d.atualizado}</p>
<p>Estes termos valem entre ${quem(d)} ("nós") e a pessoa ou empresa que cria uma conta no ${d.produto} ("você", "cliente"). Ao criar a conta, você declara que leu e concorda com eles e com a <a href="/privacidade">Política de Privacidade</a>.</p>

<h2>1. O serviço</h2>
<p>O ${d.produto} é um sistema na internet para atendimento e vendas pelo WhatsApp: conversas, funil, agenda, financeiro, equipe e automações com inteligência artificial. Nós hospedamos, mantemos e atualizamos o sistema; você usa pelo navegador.</p>

<h2>2. Conta e acesso</h2>
<ul>
<li>Quem cria a conta é o <strong>dono</strong>: responde por ela, pelas pessoas que convidar e pelo que elas fizerem.</li>
<li>Guarde sua senha. Avise-nos se suspeitar de acesso indevido.</li>
<li>Os dados do cadastro precisam ser verdadeiros. Um e-mail serve a uma só conta.</li>
</ul>

<h2>3. Teste grátis, planos e pagamento</h2>
<ul>
${d.diasTeste ? `<li>Toda conta nova tem <strong>${d.diasTeste} dias de teste grátis</strong>, sem cartão. No fim do teste, a conta fica bloqueada até você escolher um plano.</li>` : ''}
<li>Os planos são mensais e cobrados no cartão pelo <strong>Mercado Pago</strong>, com renovação automática. Preço e limites (pessoas, números de WhatsApp, unidades, empresas) aparecem em "Meu plano".</li>
<li>Se a cobrança falhar, você tem <strong>${d.tolerancia} dias</strong> para regularizar; depois disso a conta é bloqueada até o pagamento.</li>
<li><strong>Cancelamento:</strong> a qualquer momento, em "Meu plano", sem multa. Você continua usando até o fim do período já pago; não há devolução proporcional do mês em curso.</li>
<li>Podemos mudar preços avisando com pelo menos 30 dias de antecedência; o preço novo vale a partir da cobrança seguinte ao aviso.</li>
</ul>

<h2>4. Seus dados</h2>
<ul>
<li>Os dados que você coloca no sistema (clientes, conversas, arquivos) são <strong>seus</strong>. Você pode exportá-los a qualquer momento, inclusive com a conta bloqueada.</li>
<li>Pela LGPD, sobre os dados dos seus clientes <strong>você é o controlador</strong> e nós somos o <strong>operador</strong>: tratamos esses dados só para prestar o serviço, conforme a <a href="/privacidade">Política de Privacidade</a>.</li>
<li>Depois do cancelamento ou de bloqueio sem pagamento, guardamos os dados por até <strong>${d.retencao} dias</strong> (para você voltar ou pedir a exportação) e depois os apagamos, exceto o que a lei mande guardar.</li>
</ul>

<h2>5. O que você não pode fazer</h2>
<ul>
<li>Mandar spam, mensagens em massa para quem não pediu, golpes ou conteúdo ilegal, ou descumprir as regras do WhatsApp e da Meta.</li>
<li>Usar o sistema para tratar dados pessoais sem base legal, ou dados de crianças sem o consentimento exigido.</li>
<li>Tentar acessar contas de outros clientes, testar a segurança sem autorização, sobrecarregar o serviço ou copiar o sistema para revender.</li>
</ul>
<p>Nesses casos podemos suspender a conta, avisando quando possível.</p>

<h2>6. WhatsApp e inteligência artificial</h2>
<ul>
<li>O número de WhatsApp é seu. A conexão por QR usa um método não oficial; a Meta pode restringir números que descumpram as regras dela. Para uso oficial, conecte pela API da Meta.</li>
<li>Respostas automáticas e textos gerados por IA podem errar. Revise o que for importante; a responsabilidade pelo que é enviado aos seus clientes é sua.</li>
<li>Quando você usa uma chave de IA própria (OpenAI, Anthropic, Google…), o uso e a cobrança são entre você e esse provedor.</li>
</ul>

<h2>7. Disponibilidade e responsabilidade</h2>
<ul>
<li>Trabalhamos para manter o sistema no ar e fazemos backup diário, mas não garantimos funcionamento sem interrupções. Manutenções programadas serão avisadas quando possível.</li>
<li>Não respondemos por lucros cessantes, perda de vendas ou danos indiretos. Nossa responsabilidade total fica limitada ao valor pago por você nos últimos 3 meses, salvo o que a lei não permita limitar.</li>
<li>Não respondemos por falhas de serviços de terceiros (WhatsApp, Meta, provedores de IA, Mercado Pago, provedor de internet).</li>
</ul>

<h2>8. Software</h2>
<p>O ${d.produto} é construído sobre o ZapFlow OS, software de código aberto sob licença MIT (Copyright © 2026 Matheus Mongarde). A assinatura dá direito de usar o serviço hospedado, não de copiar a nossa instalação.</p>

<h2>9. Mudanças nestes termos</h2>
<p>Podemos atualizar estes termos. Mudanças importantes serão avisadas por e-mail ou dentro do sistema com antecedência; continuar usando depois disso significa aceitar a versão nova.</p>

<h2>10. Contato e foro</h2>
<p>${d.email ? `Fale com a gente em <a href="mailto:${d.email}">${d.email}</a>. ` : ''}Fica eleito o foro ${d.cidade ? `da comarca de ${d.cidade}` : 'do domicílio do cliente consumidor'}, salvo regra legal diferente.</p>`,
    d
  );
}

export function politicaDePrivacidade() {
  const d = dados();
  return pagina(
    'Política de Privacidade',
    `<h1>Política de Privacidade do ${d.produto}</h1>
<p>Última atualização: ${d.atualizado}</p>
<p>Esta política explica como ${quem(d)} trata dados pessoais no ${d.produto}, conforme a Lei Geral de Proteção de Dados (Lei 13.709/2018, LGPD).</p>

<h2>1. Dois tipos de dados, dois papéis</h2>
<ul>
<li><strong>Dados da sua conta</strong> (nome, e-mail, senha, empresa, dados de pagamento e de acesso): nós somos o <strong>controlador</strong>.</li>
<li><strong>Dados que você guarda no sistema</strong> sobre os seus clientes (nome, telefone, conversas, áudios, fotos, histórico): <strong>você é o controlador</strong> e nós somos o <strong>operador</strong>. Tratamos esses dados só para prestar o serviço e conforme as suas instruções; pedidos dos seus clientes sobre esses dados devem ser feitos a você, e nós ajudamos no que for preciso.</li>
</ul>

<h2>2. O que coletamos da sua conta e por quê</h2>
<ul>
<li><strong>Cadastro</strong> (nome, e-mail, empresa, senha guardada só como hash): para criar e proteger a conta — execução do contrato.</li>
<li><strong>Pagamento</strong>: feito pelo Mercado Pago; nós não vemos nem guardamos o número do cartão, só o estado da assinatura — execução do contrato.</li>
<li><strong>Acesso</strong> (data, IP, navegador, ações importantes): para segurança, prevenção de fraude e auditoria — legítimo interesse e cumprimento do Marco Civil da Internet (guarda de registros de acesso por 6 meses).</li>
<li><strong>E-mails do sistema</strong> (confirmação, troca de senha, cobrança): execução do contrato.</li>
</ul>
<p>Não vendemos dados. Não usamos os dados dos seus clientes para publicidade nem para treinar modelos de IA.</p>

<h2>3. Com quem compartilhamos (suboperadores)</h2>
<ul>
<li>Hospedagem do servidor e armazenamento de backup (criptografado).</li>
<li>Mercado Pago (pagamento), Resend (envio de e-mails) e Cloudflare (proteção contra robôs no cadastro).</li>
<li>WhatsApp/Meta e o provedor de conexão que você escolher, para enviar e receber as mensagens.</li>
<li>O provedor de inteligência artificial que você configurar (OpenAI, Anthropic, Google ou outro), só com o conteúdo necessário para gerar a resposta.</li>
<li>Autoridades, quando a lei ou uma ordem judicial exigir.</li>
</ul>
<p>Alguns desses serviços ficam fora do Brasil (por exemplo, nos Estados Unidos). Essas transferências seguem o art. 33 da LGPD.</p>

<h2>4. Segurança</h2>
<ul>
<li>Conexão com HTTPS, senhas com hash forte (scrypt), chaves e tokens guardados criptografados, proteção contra força bruta e registro de auditoria.</li>
<li>Cada cliente só enxerga a própria conta; o isolamento é testado automaticamente.</li>
<li>Backup diário, criptografado quando sai do servidor.</li>
</ul>
<p>Em caso de incidente de segurança que possa causar risco relevante, avisamos você e a ANPD nos prazos da lei.</p>

<h2>5. Por quanto tempo guardamos</h2>
<ul>
<li>Enquanto a conta existir. Depois do cancelamento, até <strong>${d.retencao} dias</strong> para você voltar ou exportar; depois apagamos.</li>
<li>Backups antigos expiram sozinhos. Registros de acesso: 6 meses. Dados fiscais e de cobrança: o prazo que a lei exigir.</li>
</ul>

<h2>6. Cookies</h2>
<p>Usamos só cookies necessários para o login e para lembrar a unidade aberta. Não usamos cookies de publicidade.</p>

<h2>7. Seus direitos</h2>
<p>Você pode pedir confirmação de tratamento, acesso, correção, portabilidade, anonimização ou exclusão dos seus dados, informações sobre compartilhamento e revisão de decisões automatizadas (art. 18 da LGPD). Boa parte você faz direto no sistema (perfil, exportação). Para o resto, ${d.email ? `escreva para <a href="mailto:${d.email}">${d.email}</a>` : 'fale com o nosso encarregado'}.</p>

<h2>8. Encarregado (DPO)</h2>
<p>${d.empresa || 'A empresa responsável'}${d.email ? ` · <a href="mailto:${d.email}">${d.email}</a>` : ''}</p>

<h2>9. Mudanças</h2>
<p>Se esta política mudar de forma importante, avisamos por e-mail ou dentro do sistema antes de a mudança valer.</p>`,
    d
  );
}

export function registerPaginasLegais(app) {
  const enviar = (fn) => (_req, res) => res.set('Cache-Control', 'public, max-age=600').type('html').send(fn());
  app.get('/termos', enviar(termosDeUso));
  app.get('/privacidade', enviar(politicaDePrivacidade));
}
