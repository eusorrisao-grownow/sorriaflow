// SaaS: "Meu plano" (janela) e a tela de conta bloqueada (teste acabou, pagamento atrasado…).
import React, { useEffect, useState } from 'react';
import { Check, CreditCard, LogOut, X, Clock, AlertTriangle } from 'lucide-react';

export interface ResumoAssinatura {
  status: 'teste' | 'ativa' | 'inadimplente' | 'suspensa' | 'cancelada';
  plano: { id: string; nome: string; precoCentavos: number } | null;
  testeAte: string | null;
  pagoAte: string | null;
  temAssinatura: boolean;
  liberada: boolean;
  motivo: string | null;
  mensagem: string | null;
  aviso: 'teste' | 'atrasado' | 'cancelando' | null;
  diasRestantes: number | null;
  podeAssinar: boolean;
  cobrancaConfigurada: boolean;
  uso?: Uso;
  limites?: (Partial<Uso> & { plano: string }) | null;
}

type Uso = { empresas: number; unidades: number; numeros: number; usuarios: number };
const RECURSOS: [keyof Uso, string, string][] = [
  ['usuarios', 'pessoa na equipe', 'pessoas na equipe'],
  ['numeros', 'número de WhatsApp', 'números de WhatsApp'],
  ['unidades', 'unidade', 'unidades'],
  ['empresas', 'empresa', 'empresas'],
];

interface Plano {
  id: string;
  nome: string;
  precoCentavos: number;
  limites: { empresas?: number; unidades?: number; numeros?: number; usuarios?: number };
}

const reais = (c: number) => (c / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', minimumFractionDigits: c % 100 ? 2 : 0 });
const data = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString('pt-BR', { day: '2-digit', month: 'long' }) : '');
const plural = (n: number, um: string, varios: string) => `${n} ${n === 1 ? um : varios}`;

/** Uma linha que resume a assinatura. */
export function textoDaAssinatura(a: ResumoAssinatura): string {
  if (!a.liberada) return a.mensagem || 'Conta bloqueada.';
  if (a.aviso === 'teste') return `Teste grátis: ${a.diasRestantes === 1 ? 'último dia' : `faltam ${a.diasRestantes} dias`}.`;
  if (a.aviso === 'atrasado') return `Não conseguimos cobrar a assinatura. Regularize em até ${plural(a.diasRestantes || 0, 'dia', 'dias')} para não bloquear.`;
  if (a.aviso === 'cancelando') return `Assinatura cancelada. Você usa até ${data(a.pagoAte)}.`;
  if (a.plano) return `Plano ${a.plano.nome}${a.pagoAte ? `, próxima cobrança em ${data(a.pagoAte)}` : ''}.`;
  return 'Conta ativa.';
}

async function chamar(url: string, corpo?: unknown) {
  const res = await fetch(url, corpo === undefined ? undefined : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corpo) });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.error || `Erro HTTP ${res.status}`);
  return json;
}

interface Props {
  assinatura: ResumoAssinatura;
  email: string;
  /** bloqueada: tela inteira, sem fechar. janela: aberta pelo menu ou pelo aviso. */
  bloqueada?: boolean;
  voltouDoPagamento?: boolean;
  onFechar?: () => void;
  onSair?: () => void;
  /** Pede o /api/auth/status de novo (depois de pagar, trocar ou cancelar). */
  onAtualizar: () => Promise<ResumoAssinatura | null>;
}

export const MeuPlano: React.FC<Props> = ({ assinatura: a, email, bloqueada = false, voltouDoPagamento = false, onFechar, onSair, onAtualizar }) => {
  const [planos, setPlanos] = useState<Plano[]>([]);
  const [busy, setBusy] = useState('');
  const [erro, setErro] = useState('');
  const [ok, setOk] = useState(voltouDoPagamento ? 'Recebemos você de volta do Mercado Pago. Assim que o pagamento for confirmado (em geral, segundos), a conta é liberada.' : '');
  const [outroEmail, setOutroEmail] = useState(false);
  const [emailPagador, setEmailPagador] = useState(email);
  const [confirmarCancelar, setConfirmarCancelar] = useState(false);

  useEffect(() => {
    chamar('/api/billing/assinatura')
      .then((r) => setPlanos(r.planos || []))
      .catch((e) => setErro(e.message));
  }, []);

  // Voltou do pagamento: confere a cada 4 s por até 2 minutos.
  useEffect(() => {
    if (!voltouDoPagamento) return;
    let vezes = 0;
    const t = window.setInterval(async () => {
      vezes += 1;
      const r = await onAtualizar().catch(() => null);
      if ((r && r.status === 'ativa' && r.liberada) || vezes >= 30) {
        window.clearInterval(t);
        if (r?.status === 'ativa') setOk('Pagamento confirmado. Obrigado!');
      }
    }, 4000);
    return () => window.clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [voltouDoPagamento]);

  const assinar = async (planoId: string) => {
    setErro('');
    setOk('');
    setBusy(planoId);
    try {
      const r = await chamar('/api/billing/assinar', { planoId, emailPagador: emailPagador.trim() || undefined });
      if (r.link) {
        window.location.assign(r.link);
        return;
      }
      setOk(r.mensagem || 'Plano atualizado.');
      await onAtualizar();
    } catch (e) {
      setErro(e instanceof Error ? e.message : 'Não deu certo. Tente de novo.');
    } finally {
      setBusy('');
    }
  };

  const cancelar = async () => {
    setErro('');
    setBusy('cancelar');
    try {
      const r = await chamar('/api/billing/cancelar', {});
      setOk(r.mensagem || 'Assinatura cancelada.');
      setConfirmarCancelar(false);
      await onAtualizar();
    } catch (e) {
      setErro(e instanceof Error ? e.message : 'Não deu certo. Tente de novo.');
    } finally {
      setBusy('');
    }
  };

  const pagando = a.status === 'ativa' && a.temAssinatura && a.liberada;
  const conteudo = (
    <div className={`plano-caixa ${bloqueada ? 'is-bloqueada' : ''}`} role="dialog" aria-modal="true" aria-label="Meu plano" onClick={(e) => e.stopPropagation()}>
      <header className="plano-topo">
        <div>
          <span className="plano-rotulo">
            <CreditCard size={14} /> Meu plano
          </span>
          <h2>{bloqueada ? 'Escolha um plano para continuar' : a.plano && pagando ? `Plano ${a.plano.nome}` : 'Planos'}</h2>
        </div>
        {bloqueada ? (
          onSair && (
            <button type="button" className="plano-sair" onClick={onSair}>
              <LogOut size={14} /> Sair
            </button>
          )
        ) : (
          <button type="button" className="plano-x" aria-label="Fechar" onClick={onFechar}>
            <X size={18} />
          </button>
        )}
      </header>

      <div className={`plano-situacao ${!a.liberada ? 'is-erro' : a.aviso && a.aviso !== 'teste' ? 'is-alerta' : ''}`}>
        {!a.liberada || a.aviso === 'atrasado' ? <AlertTriangle size={16} /> : <Clock size={16} />}
        <span>{textoDaAssinatura(a)}</span>
      </div>
      {!a.liberada && <p className="plano-nota">Seus dados continuam guardados. Assim que o pagamento for confirmado, tudo volta como estava.</p>}

      {erro && <div className="auth-error" role="alert">{erro}</div>}
      {ok && <div className="auth-ok" role="status">{ok}</div>}

      {a.uso && a.limites && (
        <div className="plano-uso" aria-label="Seu uso">
          {RECURSOS.filter(([r]) => a.limites?.[r] != null).map(([r, , varios]) => {
            const max = a.limites![r] as number;
            const usado = a.uso![r];
            return (
              <div key={r} className={`plano-uso-item ${usado >= max ? 'is-cheio' : ''}`}>
                <span>{varios.charAt(0).toUpperCase() + varios.slice(1)}</span>
                <strong>
                  {usado} de {max}
                </strong>
                <i style={{ width: `${Math.min(100, (usado / Math.max(1, max)) * 100)}%` }} />
              </div>
            );
          })}
        </div>
      )}

      {!a.podeAssinar ? (
        <p className="plano-nota">Só o dono da conta escolhe e paga o plano. Avise o responsável pela sua empresa.</p>
      ) : !a.cobrancaConfigurada ? (
        <p className="plano-nota">O pagamento online ainda não está ativo neste servidor. Fale com o suporte para liberar sua conta.</p>
      ) : (
        <>
          <div className="plano-lista">
            {planos.map((p) => {
              const atual = a.plano?.id === p.id && pagando;
              const naoCabe = !atual && Boolean(a.uso) && RECURSOS.some(([r]) => p.limites[r] != null && a.uso![r] > (p.limites[r] as number));
              return (
                <div key={p.id} className={`plano-card ${atual ? 'is-atual' : ''}`}>
                  <strong className="plano-nome">{p.nome}</strong>
                  <div className="plano-preco">
                    {reais(p.precoCentavos)}
                    <small>/mês</small>
                  </div>
                  <ul>
                    {RECURSOS.filter(([r]) => p.limites[r] != null).map(([r, um, varios]) => (
                      <li key={r}>
                        <Check size={13} /> {plural(p.limites[r] as number, um, varios)}
                      </li>
                    ))}
                  </ul>
                  <button
                    type="button"
                    className={`btn ${atual || naoCabe ? '' : 'btn-acao'} plano-btn`}
                    disabled={atual || naoCabe || Boolean(busy)}
                    title={naoCabe ? 'Sua conta usa mais do que este plano permite. Desative o que sobra para escolher este.' : undefined}
                    onClick={() => assinar(p.id)}
                  >
                    {atual ? 'Seu plano' : naoCabe ? 'Você usa mais que isso' : busy === p.id ? 'Abrindo…' : pagando ? 'Trocar para este' : 'Assinar'}
                  </button>
                </div>
              );
            })}
          </div>

          {!pagando && (
            <div className="plano-pagador">
              <span>Pagamento mensal no cartão pelo Mercado Pago. Cancele quando quiser.</span>
              {outroEmail ? (
                <label className="auth-field">
                  <span>E-mail da sua conta no Mercado Pago</span>
                  <input className="input" type="email" value={emailPagador} onChange={(e) => setEmailPagador(e.target.value)} />
                </label>
              ) : (
                <button type="button" className="auth-link" onClick={() => setOutroEmail(true)}>
                  Sua conta no Mercado Pago usa outro e-mail?
                </button>
              )}
            </div>
          )}

          {pagando && (
            <div className="plano-cancelar">
              {confirmarCancelar ? (
                <>
                  <span>Cancelar a assinatura? Você continua usando até {data(a.pagoAte)}.</span>
                  <button type="button" className="btn" onClick={() => setConfirmarCancelar(false)} disabled={busy === 'cancelar'}>
                    Manter
                  </button>
                  <button type="button" className="btn btn-perigo" onClick={cancelar} disabled={busy === 'cancelar'}>
                    {busy === 'cancelar' ? 'Cancelando…' : 'Cancelar assinatura'}
                  </button>
                </>
              ) : (
                <button type="button" className="auth-link" onClick={() => setConfirmarCancelar(true)}>
                  Cancelar assinatura
                </button>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );

  return bloqueada ? (
    <div className="plano-tela">{conteudo}</div>
  ) : (
    <div className="plano-fundo" onClick={onFechar}>
      {conteudo}
    </div>
  );
};

/** Faixa curta no rodapé: teste acabando, pagamento atrasado ou cancelamento. */
export const AvisoDoPlano: React.FC<{ assinatura: ResumoAssinatura; onAbrir: () => void; onFechar: () => void }> = ({ assinatura, onAbrir, onFechar }) => (
  <div className={`aviso-email ${assinatura.aviso === 'atrasado' ? 'is-alerta' : ''}`} role="status">
    {assinatura.aviso === 'atrasado' ? <AlertTriangle size={15} /> : <Clock size={15} />}
    <span>{textoDaAssinatura(assinatura)}</span>
    {assinatura.podeAssinar && (
      <button type="button" className="aviso-email-btn" onClick={onAbrir}>
        {assinatura.aviso === 'teste' ? 'Ver planos' : 'Resolver'}
      </button>
    )}
    <button type="button" className="aviso-email-x" aria-label="Fechar aviso" onClick={onFechar}>
      ×
    </button>
  </div>
);
