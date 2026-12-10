// Telas de entrada do SaaS (SAAS=1): criar conta, esqueci minha senha e criar senha nova.
// Usam o mesmo cartão e as mesmas classes do login (AuthGate).
import React, { useEffect, useRef, useState } from 'react';
import { ArrowLeft, Eye, EyeOff, Mail, Rocket, KeyRound } from 'lucide-react';
import type { AuthUser } from './AuthGate';

export type ModoEntrada = 'login' | 'cadastro' | 'esqueci' | 'redefinir';

declare global {
  interface Window {
    turnstile?: { render: (el: HTMLElement, opts: Record<string, unknown>) => string; reset: (id?: string) => void; remove: (id?: string) => void };
  }
}

const SENHA_OK = (s: string) => s.length >= 8 && /[A-Za-zÀ-ÿ]/.test(s) && /\d/.test(s);

async function postar(url: string, corpo: unknown) {
  const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corpo) });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.error || `Erro HTTP ${res.status}`);
  return json;
}

/** O desafio anti-robô da Cloudflare (só aparece quando o servidor tem a chave). */
function Turnstile({ siteKey, onToken }: { siteKey: string; onToken: (t: string) => void }) {
  const caixa = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let id: string | undefined;
    let vivo = true;
    const desenhar = () => {
      if (!vivo || !caixa.current || !window.turnstile) return;
      id = window.turnstile.render(caixa.current, {
        sitekey: siteKey,
        language: 'pt-br',
        callback: (t: string) => onToken(t),
        'expired-callback': () => onToken(''),
        'error-callback': () => onToken(''),
      });
    };
    if (window.turnstile) desenhar();
    else {
      const ja = document.querySelector<HTMLScriptElement>('script[data-turnstile]');
      const s = ja || document.createElement('script');
      if (!ja) {
        s.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
        s.async = true;
        s.dataset.turnstile = '1';
        document.head.appendChild(s);
      }
      s.addEventListener('load', desenhar);
    }
    return () => {
      vivo = false;
      if (id && window.turnstile) window.turnstile.remove(id);
    };
  }, [siteKey, onToken]);
  return <div ref={caixa} className="auth-turnstile" />;
}

function CampoSenha({ valor, mudar, rotulo, autoComplete }: { valor: string; mudar: (v: string) => void; rotulo: string; autoComplete: string }) {
  const [ver, setVer] = useState(false);
  return (
    <label className="auth-field">
      <span>{rotulo}</span>
      <div className="auth-pwd-wrap">
        <input className="input" type={ver ? 'text' : 'password'} autoComplete={autoComplete} placeholder="Letras e números, 8 ou mais" value={valor} onChange={(e) => mudar(e.target.value)} required />
        <button type="button" className="auth-pwd-eye" onClick={() => setVer((v) => !v)} aria-label={ver ? 'Ocultar senha' : 'Mostrar senha'}>
          {ver ? <EyeOff size={15} /> : <Eye size={15} />}
        </button>
      </div>
    </label>
  );
}

interface Props {
  modo: Exclude<ModoEntrada, 'login'>;
  irPara: (m: ModoEntrada, aviso?: string) => void;
  turnstileSiteKey?: string | null;
  diasDeTeste?: number;
  tokenRedefinir?: string;
  onAuthenticated: (user: AuthUser, opts?: { firstSetup?: boolean }) => void;
}

export const EntradaSaas: React.FC<Props> = ({ modo, irPara, turnstileSiteKey, diasDeTeste = 7, tokenRedefinir = '', onAuthenticated }) => {
  const [nome, setNome] = useState('');
  const [empresa, setEmpresa] = useState('');
  const [email, setEmail] = useState('');
  const [senha, setSenha] = useState('');
  const [senha2, setSenha2] = useState('');
  const [termos, setTermos] = useState(false);
  const [robo, setRobo] = useState('');
  const [busy, setBusy] = useState(false);
  const [erro, setErro] = useState('');
  const [enviado, setEnviado] = useState('');

  const enviar = (fn: () => Promise<void>) => async (e: React.FormEvent) => {
    e.preventDefault();
    setErro('');
    setBusy(true);
    try {
      await fn();
    } catch (err) {
      setErro(err instanceof Error ? err.message : 'Algo deu errado. Tente de novo.');
    } finally {
      setBusy(false);
    }
  };

  const voltar = (
    <button type="button" className="auth-link auth-voltar" onClick={() => irPara('login')}>
      <ArrowLeft size={14} /> Voltar para entrar
    </button>
  );

  if (modo === 'cadastro') {
    const criar = enviar(async () => {
      if (nome.trim().length < 2) throw new Error('Informe seu nome.');
      if (empresa.trim().length < 2) throw new Error('Informe o nome da empresa.');
      if (!SENHA_OK(senha)) throw new Error('A senha precisa ter pelo menos 8 caracteres, com letras e números.');
      if (senha !== senha2) throw new Error('As senhas não coincidem.');
      if (!termos) throw new Error('Para criar a conta, aceite os termos de uso.');
      if (turnstileSiteKey && !robo) throw new Error('Confirme que você não é um robô.');
      const r = await postar('/api/contas/cadastro', { nome: nome.trim(), empresa: empresa.trim(), email: email.trim(), senha, aceitouTermos: true, turnstileToken: robo || undefined });
      onAuthenticated(r.user, { firstSetup: true });
    });
    return (
      <form className="auth-form" onSubmit={criar}>
        <div className="auth-head">
          <h1>Crie sua conta grátis</h1>
          <p>{diasDeTeste > 0 ? `Teste tudo por ${diasDeTeste} dias, sem cartão. ` : ''}Leva menos de um minuto.</p>
        </div>
        {erro && <div className="auth-error" role="alert">{erro}</div>}
        <div className="auth-grid-2">
          <label className="auth-field">
            <span>Seu nome</span>
            <input className="input" placeholder="Ex.: Ana Ribeiro" value={nome} onChange={(e) => setNome(e.target.value)} required autoFocus autoComplete="name" />
          </label>
          <label className="auth-field">
            <span>Nome da empresa</span>
            <input className="input" placeholder="Ex.: Clínica Sorriso" value={empresa} onChange={(e) => setEmpresa(e.target.value)} required autoComplete="organization" />
          </label>
        </div>
        <label className="auth-field">
          <span>E-mail</span>
          <input className="input" type="email" placeholder="voce@suaempresa.com" value={email} onChange={(e) => setEmail(e.target.value)} required autoComplete="email" />
        </label>
        <div className="auth-grid-2">
          <CampoSenha rotulo="Senha" valor={senha} mudar={setSenha} autoComplete="new-password" />
          <CampoSenha rotulo="Repita a senha" valor={senha2} mudar={setSenha2} autoComplete="new-password" />
        </div>
        <label className="auth-terms">
          <input type="checkbox" checked={termos} onChange={(e) => setTermos(e.target.checked)} />
          <span>
            Li e aceito os{' '}
            <a href="/termos" target="_blank" rel="noreferrer">
              termos de uso
            </a>{' '}
            e a{' '}
            <a href="/privacidade" target="_blank" rel="noreferrer">
              política de privacidade
            </a>
            .
          </span>
        </label>
        {turnstileSiteKey && <Turnstile siteKey={turnstileSiteKey} onToken={setRobo} />}
        <button type="submit" className="btn btn-acao auth-submit" disabled={busy}>
          <Rocket size={14} /> {busy ? 'Criando sua conta…' : 'Criar minha conta'}
        </button>
        <div className="auth-links">
          <span>Já tem conta?</span>
          <button type="button" className="auth-link" onClick={() => irPara('login')}>
            Entrar
          </button>
        </div>
      </form>
    );
  }

  if (modo === 'esqueci') {
    const pedir = enviar(async () => {
      const r = await postar('/api/auth/esqueci', { email: email.trim() });
      setEnviado(r.mensagem || 'Se este e-mail tiver cadastro, enviamos um link.');
    });
    return (
      <form className="auth-form" onSubmit={pedir}>
        <div className="auth-head">
          <h1>Esqueci minha senha</h1>
          <p>Digite o e-mail da sua conta. Mandamos um link para você criar uma senha nova.</p>
        </div>
        {erro && <div className="auth-error" role="alert">{erro}</div>}
        {enviado ? (
          <div className="auth-ok" role="status">
            <Mail size={16} /> {enviado}
          </div>
        ) : (
          <>
            <label className="auth-field">
              <span>E-mail</span>
              <input className="input" type="email" placeholder="voce@suaempresa.com" value={email} onChange={(e) => setEmail(e.target.value)} required autoFocus autoComplete="email" />
            </label>
            <button type="submit" className="btn btn-acao auth-submit" disabled={busy}>
              <Mail size={14} /> {busy ? 'Enviando…' : 'Mandar o link'}
            </button>
          </>
        )}
        {voltar}
      </form>
    );
  }

  // modo === 'redefinir': veio pelo link do e-mail.
  const trocar = enviar(async () => {
    if (!SENHA_OK(senha)) throw new Error('A senha precisa ter pelo menos 8 caracteres, com letras e números.');
    if (senha !== senha2) throw new Error('As senhas não coincidem.');
    const r = await postar('/api/auth/redefinir', { token: tokenRedefinir, senha });
    irPara('login', r.mensagem || 'Senha trocada. Entre com a senha nova.');
  });
  return (
    <form className="auth-form" onSubmit={trocar}>
      <div className="auth-head">
        <h1>Crie uma senha nova</h1>
        <p>Depois de trocar, você entra com a senha nova em todos os aparelhos.</p>
      </div>
      {erro && <div className="auth-error" role="alert">{erro}</div>}
      <CampoSenha rotulo="Senha nova" valor={senha} mudar={setSenha} autoComplete="new-password" />
      <CampoSenha rotulo="Repita a senha nova" valor={senha2} mudar={setSenha2} autoComplete="new-password" />
      <button type="submit" className="btn btn-acao auth-submit" disabled={busy}>
        <KeyRound size={14} /> {busy ? 'Trocando…' : 'Trocar a senha'}
      </button>
      {voltar}
    </form>
  );
};

/** Faixa para quem entrou mas ainda não confirmou o e-mail (só no SaaS). */
export const AvisoConfirmarEmail: React.FC<{ email: string; onFechar: () => void }> = ({ email, onFechar }) => {
  const [estado, setEstado] = useState<'' | 'enviando' | string>('');
  const reenviar = async () => {
    setEstado('enviando');
    try {
      const r = await fetch('/api/auth/reenviar-confirmacao', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
      const j = await r.json().catch(() => ({}));
      setEstado(r.ok ? j.mensagem || 'Enviamos de novo.' : j.error || 'Não deu para enviar agora.');
    } catch {
      setEstado('Não deu para enviar agora.');
    }
  };
  return (
    <div className="aviso-email" role="status">
      <Mail size={15} />
      <span>
        {estado && estado !== 'enviando' ? estado : <>Confirme seu e-mail: mandamos um link para <strong>{email}</strong>.</>}
      </span>
      {!estado && (
        <button type="button" className="aviso-email-btn" onClick={reenviar}>
          Mandar de novo
        </button>
      )}
      <button type="button" className="aviso-email-x" aria-label="Fechar aviso" onClick={onFechar}>
        ×
      </button>
    </div>
  );
};
