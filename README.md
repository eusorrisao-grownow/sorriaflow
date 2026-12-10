<div align="center">

<img src="docs/assets/grownow-logo.png" width="360" alt="Grownow" />

# Grownow

**CRM para WhatsApp e operação comercial.**

Atendimento, funil, Pix, agenda e agentes de IA no mesmo lugar.

[![Licença MIT](https://img.shields.io/badge/licen%C3%A7a-MIT-22c55e?style=flat-square)](./LICENSE)
[![Node 22.13+](https://img.shields.io/badge/node-22.13%2B-3b82f6?style=flat-square&logo=node.js&logoColor=white)](https://nodejs.org)
[![React 19](https://img.shields.io/badge/react-19-4f46e5?style=flat-square&logo=react&logoColor=white)](https://react.dev)
[![WhatsApp](https://img.shields.io/badge/WhatsApp-QR%20%2B%20API%20oficial-25D366?style=flat-square&logo=whatsapp&logoColor=white)](#whatsapp)

<br />

<a href="#instalação-e-execução"><img src="https://img.shields.io/badge/%E2%AC%87%20Como%20instalar-14532d?style=for-the-badge" alt="Como instalar" height="44" /></a>


</div>

## Instalação rápida

**Mac ou Linux:**

```bash
git clone https://github.com/eusorrisao-grownow/sorriaflow.git
cd sorriaflow
./instalar.sh
npm start
```

**Windows (PowerShell):**

```powershell
git clone https://github.com/eusorrisao-grownow/sorriaflow.git
cd sorriaflow
powershell -ExecutionPolicy Bypass -File instalar.ps1
npm start
```

Abra <http://127.0.0.1:4180> e siga o onboarding.

O instalador confere o Node.js antes de tudo: se não tiver, instala; se for antigo, atualiza. Se algo der errado, ele diz o que foi e como resolver. Prefere Docker? Veja [Docker, Dokploy e Coolify](#docker-dokploy-e-coolify).

## Sobre

CRM universal para WhatsApp e operação comercial. Reúne atendimento, vendas, catálogo, financeiro, agenda, rastreamento e inteligência operacional em uma aplicação local, extensível por APIs, provedores de IA e ferramentas MCP.

> O Grownow foi pensado para negócios de diferentes segmentos. Produtos, serviços, categorias, etapas e fluxos podem ser ajustados à operação de cada empresa.

## O que o sistema reúne

- **CRM e atendimento:** contatos, conversas, ficha 360°, agentes, propostas, documentos e fluxos visuais.
- **Consulta:** interface conversacional conectada ao CRM, à memória de conhecimento, ao mapa de relações e ao catálogo de APIs públicas. A resposta deve se apoiar nos dados encontrados; quando não há evidência, a Consulta informa isso em vez de inventar.
- **Funil e pedidos:** quadros Kanban configuráveis, movimentação transacional, histórico e sincronização com pedidos, estoque e financeiro.
- **Catálogo universal:** produtos físicos, serviços, itens digitais, insumos, produtos compostos e kits; categorias livres, variações, fornecedores, composição, estoque, compras e reposição.
- **Financeiro:** contas, categorias, centros de custo, contas a pagar e receber, pagamentos, contratos, projetos, conciliação e consumo de IA. Indicadores distinguem caixa recebido, faturamento e resultado gerencial.
- **Agenda:** compromissos locais e integração OAuth com Google Calendar e Google Meet, incluindo disponibilidade, conflitos, sincronização e reagendamento.
- **Rastreamento e atribuição:** links e eventos com origem, UTM e identificadores de anúncios, touchpoints de contatos, importação de relatórios e reconciliação de conversões.
- **Indicadores unificados:** dashboard e contadores dos módulos calculados a partir das mesmas fontes do backend, com atualização entre módulos sem recarregar a página.
- **Respostas automáticas:** boas-vindas, fora do horário, palavras-chave e IA como reserva.
- **Conexões e extensibilidade:** WhatsApp via Baileys (QR) ou API oficial da Meta, provedores de IA com chave própria (BYOK), APIs públicas, voz, MCP e integrações configuradas no sistema.

## WhatsApp

Duas formas de conectar, em **Configurações → Conexões**:

| Modo | Como funciona | Quando usar |
| --- | --- | --- |
| **QR Code (Baileys) — não oficial** | Pareia um número comum lendo o QR, igual ao WhatsApp Web. A sessão fica em `data/baileys-auth/`. Reconecta sozinho se a conexão cair (inclusive o reinício que o WhatsApp pede logo depois da leitura do QR). | Começar rápido, sem conta Meta. |
| **API oficial (Meta Cloud API)** | Envio via `graph.facebook.com/v21.0/{phone-number-id}/messages`. Webhook em `/api/whatsapp/webhook` (verificação `hub.verify_token` + assinatura `X-Hub-Signature-256` conferida sobre o corpo cru). | Operação com número verificado. |

> ⚠️ **Baileys não é oficial.** Ele imita o WhatsApp Web e não tem aval da Meta: disparo em massa ou automação agressiva pode bloquear o número. Para CRM em produção use a API oficial; o QR serve para testar ou para volume baixo num número secundário.

O mesmo webhook aceita payloads de Evolution, Z-API, UAZAPI e WAHA.

> 🔐 **O webhook tem token.** Sem a assinatura da Meta, a mensagem só entra se vier com o token secreto (`?token=zwh_...` na URL ou no header `X-ZapFlow-Token`). Copie a URL completa em **Conexões → WhatsApp** e cadastre no seu gateway. **Se você já usava Evolution, Z-API, UAZAPI ou WAHA, troque a URL cadastrada pela nova**, senão as mensagens param de chegar.

### Respostas automáticas

No **Inbox**, o botão do robô 🤖 abre o painel de respostas automáticas. Toda mensagem que chega passa por esta ordem:

1. **Palavra-chave** — se o texto tiver uma das palavras da regra (sem diferenciar acento ou maiúscula), responde o texto da regra.
2. **Fora do horário** — avisa quando chega fora do expediente configurado (horário de Brasília), no máximo uma vez a cada N minutos por contato.
3. **Boas-vindas** — primeira mensagem de um contato novo.
4. **IA** — se nenhuma regra bloqueou, o agente de IA responde (precisa da chave BYOK).

A IA espera o cliente ficar alguns segundos sem mandar nada (padrão: 8) e responde tudo de uma vez. Quando um atendente responde, regras e IA pausam naquele contato (padrão: 12 horas). As duas coisas se ajustam no mesmo painel. Mensagens que você manda pelo celular entram na conversa só para quem já é contato do CRM: conversa pessoal não vira lead.

Use `{nome}` no texto para o primeiro nome do cliente. As respostas aparecem na conversa com a etiqueta **Resposta automática**; as da IA, com a etiqueta **IA**. API: `GET/POST /api/settings/auto-reply` e `POST /api/settings/auto-reply/test`.

A conversa segue o visual do WhatsApp: balões verde/branco, separador de dia, `*negrito*`, `_itálico_`, `~riscado~` e links clicáveis, em tema claro e escuro.

## Destaques de operação

### Consulta e inteligência

A Consulta combina contexto da sessão, CRM 360°, busca textual, conhecimento salvo, aprendizados, grafo de relações, ferramentas operacionais e APIs públicas. O Reasoning Engine planeja a investigação e sintetiza as evidências retornadas. Ações que alteram dados são apresentadas para revisão humana quando aplicável.

O catálogo público reúne 116 integrações. A disponibilidade de serviços externos varia; a interface pode indicar falhas, limites de uso ou instabilidade do provedor.

### Catálogo e estoque

Categorias são criadas pela operação, sem uma lista fixa por nicho. Composições aceitam conversões de unidades compatíveis e alimentam custo e capacidade de produção. Pedidos podem reservar, consumir ou devolver estoque conforme o ciclo; o fechamento comercial não confirma pagamento por si só. O histórico da venda guarda o custo e os componentes daquele momento.

### Kanban e indicadores

Movimentações de cartões são persistidas com histórico e permitem reordenação. Regras de negócio conectam as etapas do funil e dos pedidos aos módulos relacionados. Os indicadores unificados evitam somar negociações abertas como receita recebida.

### Financeiro e rastreamento

O financeiro separa valores recebidos, faturados, em aberto e despesas pagas. O rastreamento liga eventos de campanha e origem ao percurso do contato e à conversão, com importação e fila de reconciliação.

## Tecnologias

- **Interface:** React 19, TypeScript, Vite e `@xyflow/react`.
- **Servidor:** Node.js, Express 5 e módulos ES.
- **Persistência:** SQLite local, com inicialização e evolução das tabelas pelo servidor.
- **Integrações:** Baileys, Meta WhatsApp Cloud API, Google Calendar API, provedores BYOK, APIs públicas e endpoint MCP JSON-RPC.

## Requisitos

- Node.js 22.13 ou superior (recomendado: a versão LTS). O `instalar.sh` / `instalar.ps1` cuida disso para você.
- npm (vem junto com o Node).
- Para usar integrações externas, as credenciais e contas correspondentes configuradas em **Configurações → Conexões**.

## Instalação e execução

Com o instalador (confere e atualiza o Node, instala as dependências e gera a interface):

```bash
git clone https://github.com/eusorrisao-grownow/sorriaflow.git
cd sorriaflow
./instalar.sh        # no Windows: powershell -ExecutionPolicy Bypass -File instalar.ps1
npm start
```

Ou na mão, se você já tem o Node 22.13+:

```bash
npm ci
npm run build
npm start
```

Abra <http://127.0.0.1:4180>. Se o Node for antigo, o `npm ci` para e explica como atualizar.

### Como atualizar

Dentro da pasta do Grownow, com ele parado:

```bash
cp -r data data-backup   # backup antes de tudo (no Windows: Copy-Item data data-backup -Recurse)
git pull
npm ci
npm run build
npm start
```

Se o `git pull` der erro por causa da arrumação de 04/12, veja o aviso no topo desta página.

### Docker, Dokploy e Coolify

O repositório tem um `Dockerfile` (ideia do [@Isaaccelso](https://github.com/Isaaccelso)) e um `docker-compose.yml`. A imagem é montada e testada automaticamente no GitHub a cada atualização.

**No seu PC, para testar:**

```bash
docker build -t grownow .
docker run -d --name grownow --restart unless-stopped -p 4180:4180 -v grownow-data:/app/data grownow
```

Abra <http://127.0.0.1:4180>. Para parar e iniciar de novo: `docker stop grownow` e `docker start grownow`. Os dados continuam no volume `grownow-data`.

**Na VPS, com Dokploy:**

1. **Create Service → Compose**, fonte **GitHub** (ou **Git**) com o seu repositório, branch `main`, arquivo `docker-compose.yml`.
2. Aba **Environment**: cole o conteúdo do [`.env.example`](./.env.example) e troque o `APP_URL` pelo seu domínio.
3. Aba **Domains**: adicione o domínio, serviço `grownow`, porta `4180`, HTTPS ligado com Let's Encrypt.
4. **Deploy.** Aponte o DNS do domínio (registro A) para o IP da VPS, se ainda não apontou.

Prefere o tipo **Application**? Também funciona: fonte GitHub, build pelo `Dockerfile`, porta `4180`, domínio com HTTPS e um volume persistente com destino **`/app/data`**.

**Na VPS, com Coolify:**

1. **New Resource → Public/Private Repository**, informe o repositório e escolha **Docker Compose** como build pack (arquivo `/docker-compose.yml`).
2. No serviço `grownow`, coloque o domínio com a porta do container no final: `https://crm.seudominio.com.br:4180`. O Coolify usa o `:4180` para saber para onde mandar o tráfego e gera o HTTPS sozinho.
3. Em **Environment Variables**, preencha o `APP_URL` (sem o `:4180`).
4. **Deploy.**

**Atualizar:** faça o redeploy no painel. O volume `grownow-data` continua o mesmo, então banco e sessão do WhatsApp ficam.

- **`/app/data` é obrigatório:** é ali que ficam o banco (`crm.sqlite`), a chave de criptografia, a sessão do WhatsApp, configurações, uploads e áudios. Sem o volume, tudo some a cada deploy.
- **Crie sua conta logo depois do deploy.** Até existir a conta admin, quem abrir a URL primeiro consegue criá-la.
- O container roda sem root (usuário `node`, UID 1000). Em bind mount, dê permissão de escrita para esse UID. Não monte volume em `/app` nem em `/app/server`.
- Faça backup de `/app/data` antes de atualizar. Para atualizar, faça o redeploy mantendo o mesmo volume.

O servidor usa `HOST=0.0.0.0` por padrão e a porta `4180`. Para alterar:

```bash
HOST=0.0.0.0 PORT=4180 npm start
```

### Num servidor (VPS), use um domínio com HTTPS

Abrir o Grownow por `http://IP-do-servidor:4180` funciona para dar uma olhada, mas o navegador bloqueia algumas coisas fora do HTTPS:

| Recurso | Por `http://IP:4180` | Por `https://seu-dominio` |
| --- | --- | --- |
| Gravar áudio pelo microfone | ❌ o navegador não libera o microfone | ✅ |
| Google Agenda e Meet | ❌ o Google só aceita redirect em HTTPS (ou `127.0.0.1`) | ✅ cadastre `https://seu-dominio/api/integrations/google-calendar/callback` |
| Webhook da API oficial da Meta | ❌ a Meta exige HTTPS | ✅ `https://seu-dominio/api/whatsapp/webhook` |
| Rastreamento em sites externos | ❌ | ✅ |
| WhatsApp por QR, CRM, IA, Pix | ✅ | ✅ |

Coloque um proxy com HTTPS na frente: o do Dokploy ou Coolify, Caddy (`seu-dominio { reverse_proxy 127.0.0.1:4180 }`) ou Nginx com Let's Encrypt. O Grownow lê o `X-Forwarded-Proto` e o `X-Forwarded-For` do proxy quando ele está na mesma máquina ou na rede privada (Docker, Dokploy). Se o seu proxy estiver em outro endereço, informe-o em `TRUST_PROXY` (IP, faixa ou número de saltos).

### Desenvolvimento

Em um terminal, inicie o backend:

```bash
npm start
```

Em outro, inicie o Vite:

```bash
npm run dev
```

O endereço de desenvolvimento padrão do Vite é <http://127.0.0.1:5175>; as chamadas `/api` e `/mcp` são encaminhadas ao backend na porta `4180`.

### Modo SaaS (vender como serviço)

Com `SAAS=1`, uma instalação atende vários clientes, cada um na própria conta. Sem essa variável, nada muda: é a instalação própria de sempre.

- **Cadastro:** o cliente cria a conta em `/cadastro`, confirma o e-mail e ganha `SAAS_DIAS_TESTE` dias de teste. Há "esqueci minha senha" e proteção anti-robô (Cloudflare Turnstile).
- **E-mail:** sai pelo [Resend](https://resend.com). Verifique o seu domínio lá, crie uma chave e preencha `RESEND_API_KEY` e `EMAIL_FROM`. O painel da plataforma mostra se está funcionando e tem um botão para mandar um e-mail de teste. Rodando sem Docker, o servidor lê essas variáveis do arquivo `.env`.
- **Cobrança:** assinatura mensal no cartão pelo Mercado Pago. O webhook é `https://SEU-DOMINIO/api/billing/mercadopago`. Conta sem pagamento é bloqueada depois de `SAAS_DIAS_TOLERANCIA` dias, mas ainda consegue entrar, pagar e exportar os dados.
- **Limites por plano:** empresas, unidades, números de WhatsApp e pessoas. Durante o teste valem os limites de `SAAS_PLANO_TESTE`.
- **Isolamento:** cada conta só vê o que é dela. O teste `scripts/test-contas-isolamento.mjs` varre todas as rotas da API.
- **Painel da plataforma:** é o ícone de prédio no topo, só para quem instalou. Lá ficam as contas, a receita, as ações de suporte, os planos e a saúde do servidor.
- **Operação:**
  - backup diário de todos os bancos, que pode ir criptografado para R2, B2 ou S3 (`BACKUP_S3_*`);
  - os bancos de unidades paradas são fechados para economizar memória;
  - o WhatsApp por QR de uma conta bloqueada sai do ar e volta sozinho quando ela paga;
  - depois de `SAAS_DIAS_RETENCAO` dias sem acesso (cancelou ou não pagou), os dados da conta são apagados. O dono é avisado por e-mail uma semana antes, e conta suspensa por você nunca é apagada sozinha.
- **Termos e privacidade:** os textos ficam em `/termos` e `/privacidade`, com os dados de `EMPRESA_*`. Revise com um advogado antes de vender.

Todas as variáveis estão comentadas no [.env.example](.env.example).

## Primeiro acesso

Na primeira vez que abre, o Grownow mostra o onboarding, e a criação da conta já faz parte dele:

1. **Conta admin**: nome, e-mail e senha forte. Depois disso, o cadastro público fica bloqueado.
2. **Perfil da empresa**: o que vocês fazem, para quem, o tom de voz e as palavras proibidas. Os agentes do WhatsApp seguem essa ficha.
3. **Conexões**: o assistente abre sozinho com WhatsApp (QR), IA (BYOK) e Pix. Dá para pular e voltar depois em **Conexões → Onboarding**.

Modelos padrão por provedor: Claude `claude-sonnet-5-5`, OpenAI `gpt-5-mini`, Gemini `gemini-flash-latest`, Grok `grok-4.3`, DeepSeek `deepseek-chat`. Se uma configuração antiga tiver um modelo que o provedor já aposentou (Claude 3.x, Gemini 1.x/2.0, Grok 2/3), o Grownow troca sozinho pelo padrão.

### Esqueceu a senha?

No computador ou servidor onde o Grownow roda, na pasta do projeto:

```bash
npm run redefinir-senha
```

Ele mostra as contas, pede a senha nova (sem mostrar na tela) e encerra as sessões abertas. No Docker: `docker exec -it <container> npm run redefinir-senha`.

## Configuração das integrações

As conexões são configuradas no próprio Grownow, em **Configurações → Conexões**. Chaves de IA, WhatsApp, voz e outros serviços são opcionais e dependem do recurso que se deseja usar.

Para Google Calendar e Meet:

1. Ative a Google Calendar API e crie um OAuth Client do tipo Web application no Google Cloud.
2. Cadastre o Redirect URI informado pelo painel de conexão. No acesso local padrão: `http://127.0.0.1:4180/api/integrations/google-calendar/callback`.
3. Informe o Client ID e o Client Secret no Grownow e autorize a conta Google.
4. Se o app OAuth estiver em modo **Testing** no Google Cloud, adicione seu e-mail em *Test users*. Nesse modo o Google expira o login a cada 7 dias; publique o app (**In production**) para a conexão não cair.

O WhatsApp precisa ser pareado com a sessão local. As credenciais OAuth e de provedores externos não são fornecidas pelo projeto.

## Comandos disponíveis

| Comando | Uso |
| --- | --- |
| `npm run dev` | Inicia a interface Vite para desenvolvimento. |
| `npm run build` | Gera a interface de produção em `dist/`. |
| `npm run typecheck` | Verifica os tipos TypeScript sem emitir arquivos. |
| `npm start` | Inicia o servidor Express e serve a aplicação. |
| `npm test` | Roda todos os `scripts/test-*.mjs`, cada um isolado e com o banco em memória. |

Os testes de regressão são scripts independentes em `scripts/`. Para rodar um só:

```bash
NODE_ENV=test ZAPFLOW_TEST_MEMORY=1 node scripts/test-finance-3.0.mjs
```

## Estrutura do projeto

```text
server/                 API, SQLite, regras de negócio e integrações
server/baileys.mjs      Conexão WhatsApp por QR Code
server/inbound.mjs      Entrada de mensagens + respostas automáticas
server/whatsapp-dispatcher.mjs  API oficial da Meta e webhook
server/intel/            Consulta, busca, memória, grafo e ferramentas
src/                     Aplicação React e módulos visuais
scripts/                 Auditorias, geração de corpus e testes isolados
data/                    Banco local, configuração e arquivos gerados
dist/                    Build de produção da interface
```

## Dados e segurança

Ao instalar ou usar o Grownow você concorda com os [Termos de Uso](./TERMOS-DE-USO.md). Dentro do app eles ficam em `/termos-de-uso.html`.

- O banco principal é `data/crm.sqlite`; a pasta `data/` também pode conter arquivos de mídia, auditorias e a chave local de criptografia.
- Faça backup da pasta `data/` antes de atualizar ou migrar uma instalação que já tenha informações importantes.
- **Não publique nem inclua `data/`, bancos SQLite, arquivos de chave, tokens, credenciais ou sessões do WhatsApp em commits, pacotes ou capturas de tela.** A chave local deve permanecer junto da instalação protegida; perdê-la pode impedir a leitura de segredos previamente cifrados.
- Configure integrações apenas com credenciais das contas autorizadas pelo responsável pela instalação.
- O endpoint MCP usa um token gerenciado pelo Grownow. Trate-o como senha e não o compartilhe publicamente.
- Este projeto não inclui credenciais de Google, provedores de IA, plataformas de anúncios ou contas de WhatsApp.

### Segurança testada

Antes de cada atualização o Grownow passa por ferramentas abertas de segurança e de invasão, rodando contra uma instalação local. Última rodada: **04/12/2026**.

| Ferramenta | O que testa | Resultado |
|---|---|---|
| [gitleaks](https://github.com/gitleaks/gitleaks) | Senhas, chaves e tokens no código e em todo o histórico do git | ✅ Nenhum segredo real |
| [npm audit](https://docs.npmjs.com/cli/commands/npm-audit) | Dependências com falha conhecida | ✅ 0 vulnerabilidades |
| [Trivy](https://github.com/aquasecurity/trivy) | Dependências, Dockerfile e segredos | ✅ 0 vulnerabilidades, Dockerfile limpo |
| [Semgrep](https://github.com/semgrep/semgrep) | Trechos de código perigosos (injeção, XSS, criptografia, redirecionamento) | ✅ Nada grave; avisos revisados um a um |
| [sqlmap](https://github.com/sqlmapproject/sqlmap) | Injeção de SQL nas buscas e no login | ✅ Nenhuma injeção |
| [Nuclei](https://github.com/projectdiscovery/nuclei) | Falhas conhecidas e configuração errada do servidor | ✅ Achou o *node2shell* (CVE-2026-111497, falha do Brotli dentro do Node): o Grownow agora recusa corpo em Brotli. Sobraram só itens informativos |
| [OWASP ZAP](https://github.com/zaproxy/zaproxy) | Ataque web automático: navega pelo sistema e tenta invadir | ✅ Nenhuma falha. CSP sem script inline; ficaram 2 avisos aceitos de propósito: estilo inline (usado na impressão A4) e foto de catálogo vinda de qualquer site https |
| Teste próprio ([`test-seguranca-midia-recebida`](scripts/test-seguranca-midia-recebida.mjs)) | Ataque **pelas mensagens do WhatsApp**: foto, documento e áudio com script, SVG, arquivo gigante mentindo o tamanho, nome de arquivo malicioso, comando escondido para a IA | ✅ Tudo barrado: o tipo do arquivo é conferido pelos bytes, o que não bate só baixa, mídia abre em caixa de areia, foto do cliente chega borrada até clicar e a IA não repassa as próprias regras |

Achou uma falha? Abra uma [issue](../../issues) descrevendo o problema (sem publicar dados de ninguém) que a gente corrige.

#### Vai subir o Grownow numa VPS? Proteja o seu CRM! 🛡️

Os testes acima garantem o **código**. O **seu servidor** é com você: cada VPS tem um firewall, um domínio, um proxy e uma senha diferentes. Então, antes de colocar clientes de verdade lá dentro, faça a sua parte:

1. **Mantenha o Node.js atualizado** (o Docker oficial já usa a imagem `node:24`; atualize a imagem de tempos em tempos).
1. **Use HTTPS com domínio** (veja [Num servidor (VPS), use um domínio com HTTPS](#num-servidor-vps-use-um-domínio-com-https)) e senha forte no admin.
2. **Feche as portas** que não precisam ficar abertas. Deixe só a 443 (e a do SSH, de preferência com chave). Se não quiser abrir porta nenhuma, o [cloudflared](https://github.com/cloudflare/cloudflared) publica o Grownow por um túnel.
3. **Rode os seus próprios testes de vulnerabilidade** contra a **sua** instalação, com as mesmas ferramentas da tabela:

```bash
# segredos no seu código/pasta
gitleaks dir .
# dependências e Dockerfile
trivy fs --scanners vuln,misconfig,secret .
# falhas conhecidas e configuração do servidor
nuclei -u https://seu-dominio.com.br -as
# ataque web automático
zap.sh -cmd -quickurl https://seu-dominio.com.br -quickout relatorio.json
```

> ⚠️ Rode essas ferramentas **só no seu próprio servidor**. Testar sistema de outra pessoa sem autorização é crime (Lei 12.737/2012).

**Resultado de scanner do seu servidor não é bug do Grownow.** Cabeçalho faltando no seu proxy, porta aberta na sua VPS ou certificado vencido se resolvem na sua configuração: ajuste do seu jeito. Issue de vulnerabilidade é para falha **no código**, com o passo a passo para reproduzir numa instalação nova.


## Documentação relacionada

- [Termos de Uso](./TERMOS-DE-USO.md)

## Créditos

O Grownow é construído sobre o [ZapFlow OS](https://github.com/matheusmongarde/zapflow), projeto de código aberto de [Matheus Mongarde](https://github.com/matheusmongarde), distribuído sob a licença MIT (veja [LICENSE](./LICENSE)). O histórico de versões anteriores está no repositório original.

Contribuições ao projeto original:

- [@Isaaccelso](https://github.com/Isaaccelso): a ideia do Docker e do Dokploy.
- [@WalissonVinicius](https://github.com/WalissonVinicius): auditoria de bugs e segurança e as ideias de atendimento humano (IA que espera o cliente, pausa com o atendente, mídia na conversa) (achados reportados).
- [@euchicosousa](https://github.com/euchicosousa): achou o erro de `max_tokens` nos modelos novos da OpenAI, como o GPT-6 ([issue #46](https://github.com/matheusmongarde/zapflow/issues/46), 03/12/2026).
- [@Verifiedlabs](https://github.com/Verifiedlabs): pesquisa de segurança e aviso responsável sobre o filtro de endereços internos ([issue #47](https://github.com/matheusmongarde/zapflow/issues/47), 03/12/2026).
- [@nortjota](https://github.com/nortjota): achou as conexões duplicadas quando se clica várias vezes em "Gerar QR Code" e o QR que só aparecia com F5 no primeiro acesso ([issue #56](https://github.com/matheusmongarde/zapflow/issues/56), 08/12/2026).
