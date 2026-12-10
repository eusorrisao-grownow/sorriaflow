// Painel da plataforma (SaaS): todas as contas de clientes, ações de suporte e os planos à venda.
import React, { useCallback, useEffect, useState } from 'react';
import { X, Search, RefreshCw, Ban, PlayCircle, CalendarPlus, Gift, Save, Plus, Mail } from 'lucide-react';

type Uso = { empresas: number; unidades: number; numeros: number; usuarios: number };
interface Situacao { liberada: boolean; motivo: string | null; aviso: string | null; diasRestantes: number | null }
interface Conta {
  id: string;
  nome: string;
  status: string;
  situacao: Situacao;
  plano: { id: string; nome: string; precoCentavos: number } | null;
  limites: (Partial<Uso> & { plano: string }) | null;
  testeAte: string | null;
  pagoAte: string | null;
  temAssinatura: boolean;
  criadoEm: string;
  ultimoAcesso: string | null;
  dono: { nome: string; email: string; emailConfirmado: boolean } | null;
  uso: Uso | null;
  exclusao: { apagarEm?: string; avisadaEm?: string | null; automatica?: boolean; apagadaEm?: string } | null;
}
interface Totais { contas: number; emTeste: number; pagantes: number; cortesia: number; atrasadas: number; bloqueadas: number; apagadas: number; receitaMensalCentavos: number; novas7dias: number }
interface Detalhe {
  conta: Conta;
  pessoas: { id: string; nome: string; email: string; dono: boolean; ativo: boolean; emailConfirmado: boolean }[];
  empresas: { id: string; nome: string; status: string; unidades: { id: string; nome: string; status: string }[] }[];
  cobrancas: { provedor: string; id: string; tipo: string; em: string }[];
}
interface Saude {
  backup: { ligado: boolean; externo: boolean; hora: number; ultimo: { dia: string; enviado: boolean } | null; erro: { mensagem: string } | null; rodando: boolean };
  email: { configurado: boolean; remetente: string | null; problemas: string[]; ultimoOk: string | null; ultimoErro: { mensagem: string } | null };
  bancosAbertos: number;
  memoriaMb: number;
}
interface Plano { id: string; nome: string; precoCentavos: number; limites: Partial<Uso>; ativo: boolean; contas: number }

const reais = (c: number) => (c / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const dataCurta = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString('pt-BR', { day: '2-digit', month: 'short', year: '2-digit' }) : '—');
const quando = (iso: string | null) => {
  if (!iso) return 'nunca';
  const d = Math.floor((Date.now() - Date.parse(iso)) / 86400000);
  return d <= 0 ? 'hoje' : d === 1 ? 'ontem' : `há ${d} dias`;
};
const LIMITES: [keyof Uso, string][] = [
  ['usuarios', 'Pessoas'],
  ['numeros', 'Números'],
  ['unidades', 'Unidades'],
  ['empresas', 'Empresas'],
];

async function chamar(url: string, metodo = 'GET', corpo?: unknown) {
  const res = await fetch(url, metodo === 'GET' ? undefined : { method: metodo, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corpo ?? {}) });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.error || `Erro HTTP ${res.status}`);
  return json;
}

function selo(c: Conta): { texto: string; tom: string } {
  if (c.exclusao?.apagadaEm) return { texto: 'Dados apagados', tom: 'neutro' };
  if (!c.situacao.liberada) {
    const m: Record<string, string> = { teste_acabou: 'Teste acabou', pagamento_atrasado: 'Bloqueada (pagamento)', cancelada: 'Cancelada', suspensa: 'Suspensa' };
    return { texto: m[c.situacao.motivo || ''] || 'Bloqueada', tom: 'erro' };
  }
  if (c.situacao.aviso === 'atrasado') return { texto: 'Pagamento atrasado', tom: 'alerta' };
  if (c.situacao.aviso === 'cancelando') return { texto: `Cancelando (${c.situacao.diasRestantes}d)`, tom: 'alerta' };
  if (c.status === 'teste') return { texto: `Teste · ${c.situacao.diasRestantes}d`, tom: 'info' };
  if (c.status === 'ativa' && !c.temAssinatura) return { texto: 'Cortesia', tom: 'neutro' };
  return { texto: 'Pagante', tom: 'ok' };
}

const FILTROS: [string, keyof Totais, string][] = [
  ['', 'contas', 'Contas'],
  ['teste', 'emTeste', 'Em teste'],
  ['pagantes', 'pagantes', 'Pagantes'],
  ['cortesia', 'cortesia', 'Cortesia'],
  ['atrasadas', 'atrasadas', 'Atrasadas'],
  ['bloqueadas', 'bloqueadas', 'Bloqueadas'],
  ['apagadas', 'apagadas', 'Dados apagados'],
];

function DetalheConta({ id, planos, onMudou, onFechar }: { id: string; planos: Plano[]; onMudou: () => void; onFechar: () => void }) {
  const [d, setD] = useState<Detalhe | null>(null);
  const [erro, setErro] = useState('');
  const [ok, setOk] = useState('');
  const [busy, setBusy] = useState(false);
  const [dias, setDias] = useState('7');
  const [planoId, setPlanoId] = useState('');

  const carregar = useCallback(() => {
    chamar(`/api/plataforma/contas/${id}`)
      .then((r: Detalhe) => {
        setD(r);
        setPlanoId(r.conta.plano?.id || '');
      })
      .catch((e) => setErro(e.message));
  }, [id]);
  useEffect(carregar, [carregar]);

  const agir = async (url: string, corpo: unknown, msg: string, confirmar?: string) => {
    if (confirmar && !window.confirm(confirmar)) return;
    setErro('');
    setOk('');
    setBusy(true);
    try {
      const r = await chamar(url, 'POST', corpo);
      setOk(r.aviso || msg);
      carregar();
      onMudou();
    } catch (e) {
      setErro(e instanceof Error ? e.message : 'Não deu certo.');
    } finally {
      setBusy(false);
    }
  };

  if (!d) return <aside className="pp-detalhe">{erro ? <div className="auth-error">{erro}</div> : 'Carregando…'}</aside>;
  const c = d.conta;
  const s = selo(c);
  const base = `/api/plataforma/contas/${c.id}`;
  return (
    <aside className="pp-detalhe" aria-label={`Conta ${c.nome}`}>
      <header className="pp-detalhe-topo">
        <div>
          <h3>{c.nome}</h3>
          <span className={`pp-selo is-${s.tom}`}>{s.texto}</span>
        </div>
        <button type="button" className="plano-x" onClick={onFechar} aria-label="Fechar">
          <X size={16} />
        </button>
      </header>
      {erro && <div className="auth-error" role="alert">{erro}</div>}
      {ok && <div className="auth-ok" role="status">{ok}</div>}

      <dl className="pp-dados">
        <dt>Dono</dt>
        <dd>
          {c.dono?.nome} · {c.dono?.email} {c.dono && !c.dono.emailConfirmado && <em>(e-mail não confirmado)</em>}
        </dd>
        <dt>Plano</dt>
        <dd>{c.plano ? `${c.plano.nome} (${reais(c.plano.precoCentavos)}/mês)` : c.limites ? `Teste, limites do ${c.limites.plano}` : 'Sem plano (sem limites)'}</dd>
        <dt>Teste até</dt>
        <dd>{dataCurta(c.testeAte)}</dd>
        <dt>Pago até</dt>
        <dd>{dataCurta(c.pagoAte)}</dd>
        <dt>Criada</dt>
        <dd>{dataCurta(c.criadoEm)}</dd>
        <dt>Último acesso</dt>
        <dd>{quando(c.ultimoAcesso)}</dd>
        {c.exclusao?.apagadaEm && (
          <>
            <dt>Dados apagados</dt>
            <dd>{dataCurta(c.exclusao.apagadaEm)} (prazo de retenção)</dd>
          </>
        )}
        {c.exclusao?.apagarEm && (
          <>
            <dt>Apagar dados em</dt>
            <dd>
              {dataCurta(c.exclusao.apagarEm)}
              {c.exclusao.avisadaEm ? ` · dono avisado ${quando(c.exclusao.avisadaEm)}` : ''}
              {c.exclusao.automatica ? '' : ' · exclusão automática desligada'}
            </dd>
          </>
        )}
      </dl>

      {!c.exclusao?.apagadaEm && (
      <div className="pp-acoes">
        {c.status === 'suspensa' ? (
          <button type="button" className="btn btn-acao" disabled={busy} onClick={() => agir(`${base}/reativar`, {}, 'Conta reativada.')}>
            <PlayCircle size={14} /> Reativar
          </button>
        ) : (
          <button type="button" className="btn btn-perigo" disabled={busy} onClick={() => agir(`${base}/suspender`, {}, 'Conta suspensa.', `Suspender "${c.nome}"? A equipe dela perde o acesso na hora (os dados ficam guardados).`)}>
            <Ban size={14} /> Suspender
          </button>
        )}
        <div className="pp-acao-linha">
          <input className="input" type="number" min={1} max={365} value={dias} onChange={(e) => setDias(e.target.value)} aria-label="Dias" />
          <button type="button" className="btn" disabled={busy} onClick={() => agir(`${base}/estender-teste`, { dias: Number(dias) }, `Teste estendido em ${dias} dias.`)}>
            <CalendarPlus size={14} /> Estender teste
          </button>
        </div>
        <div className="pp-acao-linha">
          <select className="input" value={planoId} onChange={(e) => setPlanoId(e.target.value)} aria-label="Plano">
            <option value="">Sem plano</option>
            {planos.map((p) => (
              <option key={p.id} value={p.id}>
                {p.nome}
                {p.ativo ? '' : ' (fora de venda)'}
              </option>
            ))}
          </select>
          <button type="button" className="btn" disabled={busy || planoId === (c.plano?.id || '')} onClick={() => agir(`${base}/plano`, { planoId: planoId || null }, 'Plano trocado. O valor cobrado no Mercado Pago não muda.')}>
            <Save size={14} /> Trocar plano
          </button>
        </div>
        <button type="button" className="btn" disabled={busy} onClick={() => agir(`${base}/cortesia`, {}, 'Conta liberada como cortesia.', `Liberar "${c.nome}" sem cobrança, até você mudar?`)}>
          <Gift size={14} /> Dar cortesia
        </button>
      </div>
      )}

      {c.uso && (
        <>
          <h4>Uso</h4>
          <div className="pp-uso">
            {LIMITES.map(([k, rotulo]) => (
              <span key={k}>
                {rotulo}: <strong>{c.uso![k]}</strong>
                {c.limites?.[k] != null ? ` / ${c.limites[k]}` : ''}
              </span>
            ))}
          </div>
        </>
      )}

      <h4>Equipe ({d.pessoas.length})</h4>
      <ul className="pp-lista">
        {d.pessoas.map((p) => (
          <li key={p.id} className={p.ativo ? '' : 'is-inativo'}>
            {p.nome} <small>{p.email}</small> {p.dono && <em>dono</em>} {!p.ativo && <em>desativada</em>}
          </li>
        ))}
      </ul>

      <h4>Empresas e unidades</h4>
      <ul className="pp-lista">
        {d.empresas.map((e) => (
          <li key={e.id}>
            {e.nome}
            <small> · {e.unidades.map((u) => u.nome + (u.status === 'ativa' ? '' : ' (arquivada)')).join(', ')}</small>
          </li>
        ))}
      </ul>

      <h4>Cobrança</h4>
      {d.cobrancas.length ? (
        <ul className="pp-lista">
          {d.cobrancas.map((ev) => (
            <li key={ev.provedor + ev.id}>
              {ev.tipo === 'paga' ? 'Pagamento confirmado' : ev.tipo === 'atrasada' ? 'Pagamento recusado' : 'Assinatura cancelada'} <small>· {new Date(ev.em).toLocaleString('pt-BR')}</small>
            </li>
          ))}
        </ul>
      ) : (
        <p className="plano-nota">Nenhum evento de cobrança ainda.</p>
      )}
    </aside>
  );
}

function AbaPlanos({ planos, onMudou }: { planos: Plano[]; onMudou: () => void }) {
  const [edicao, setEdicao] = useState<Record<string, { nome: string; preco: string; limites: Record<string, string>; ativo: boolean }>>({});
  const [erro, setErro] = useState('');
  const [ok, setOk] = useState('');
  const vazio = { nome: '', preco: '', limites: {} as Record<string, string>, ativo: true };
  const [novo, setNovo] = useState(vazio);

  useEffect(() => {
    setEdicao(Object.fromEntries(planos.map((p) => [p.id, { nome: p.nome, preco: (p.precoCentavos / 100).toFixed(2).replace('.', ','), limites: Object.fromEntries(LIMITES.map(([k]) => [k, p.limites[k] != null ? String(p.limites[k]) : ''])), ativo: p.ativo }])));
  }, [planos]);

  const centavos = (s: string) => Math.round(Number(String(s).replace(/\./g, '').replace(',', '.')) * 100);
  const salvar = async (id: string | null) => {
    setErro('');
    setOk('');
    const e = id ? edicao[id] : novo;
    try {
      const corpo = { nome: e.nome, precoCentavos: centavos(e.preco), limites: e.limites, ativo: e.ativo };
      await chamar(id ? `/api/plataforma/planos/${id}` : '/api/plataforma/planos', id ? 'PATCH' : 'POST', corpo);
      setOk(id ? 'Plano salvo. Preço novo vale para quem assinar daqui em diante.' : 'Plano criado.');
      if (!id) setNovo(vazio);
      onMudou();
    } catch (err) {
      setErro(err instanceof Error ? err.message : 'Não deu certo.');
    }
  };

  const linha = (id: string | null, e: typeof vazio, mudar: (v: typeof vazio) => void, contas?: number) => (
    <tr key={id || 'novo'} className={e.ativo ? '' : 'is-inativo'}>
      <td>
        <input className="input" value={e.nome} placeholder="Nome do plano" onChange={(ev) => mudar({ ...e, nome: ev.target.value })} />
      </td>
      <td>
        <input className="input pp-preco" value={e.preco} placeholder="97,00" inputMode="decimal" onChange={(ev) => mudar({ ...e, preco: ev.target.value })} />
      </td>
      {LIMITES.map(([k]) => (
        <td key={k}>
          <input className="input pp-num" value={e.limites[k] || ''} placeholder="∞" inputMode="numeric" onChange={(ev) => mudar({ ...e, limites: { ...e.limites, [k]: ev.target.value } })} />
        </td>
      ))}
      <td>{id ? <input type="checkbox" checked={e.ativo} onChange={(ev) => mudar({ ...e, ativo: ev.target.checked })} aria-label="À venda" /> : null}</td>
      <td className="pp-contas">{contas ?? ''}</td>
      <td>
        <button type="button" className="btn btn-acao" onClick={() => salvar(id)}>
          {id ? <Save size={14} /> : <Plus size={14} />} {id ? 'Salvar' : 'Criar'}
        </button>
      </td>
    </tr>
  );

  return (
    <div className="pp-planos">
      <p className="plano-nota">Vazio nos limites = sem limite. Mudar o preço vale para assinaturas novas; quem já assina continua pagando o valor de antes. Plano fora de venda continua valendo para quem já tem.</p>
      {erro && <div className="auth-error" role="alert">{erro}</div>}
      {ok && <div className="auth-ok" role="status">{ok}</div>}
      <div className="pp-tabela-rolagem">
        <table className="pp-tabela">
          <thead>
            <tr>
              <th>Plano</th>
              <th>R$/mês</th>
              {LIMITES.map(([k, r]) => (
                <th key={k}>{r}</th>
              ))}
              <th>À venda</th>
              <th>Contas</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {planos.map((p) => edicao[p.id] && linha(p.id, edicao[p.id], (v) => setEdicao({ ...edicao, [p.id]: v }), p.contas))}
            {linha(null, novo, setNovo)}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export const PainelPlataforma: React.FC<{ onFechar: () => void }> = ({ onFechar }) => {
  const [aba, setAba] = useState<'contas' | 'planos'>('contas');
  const [contas, setContas] = useState<Conta[]>([]);
  const [totais, setTotais] = useState<Totais | null>(null);
  const [planos, setPlanos] = useState<Plano[]>([]);
  const [busca, setBusca] = useState('');
  const [filtro, setFiltro] = useState('');
  const [aberta, setAberta] = useState<string | null>(null);
  const [erro, setErro] = useState('');
  const [saude, setSaude] = useState<Saude | null>(null);
  const [testeEmail, setTesteEmail] = useState<{ ok: boolean; texto: string } | null>(null);
  const [enviandoTeste, setEnviandoTeste] = useState(false);
  const mandarTesteDeEmail = async () => {
    setEnviandoTeste(true);
    setTesteEmail(null);
    try {
      const r = await chamar('/api/plataforma/email-teste', 'POST');
      setTesteEmail({ ok: true, texto: `Enviado para ${r.para}. Confira a caixa de entrada (e o spam).` });
    } catch (e) {
      setTesteEmail({ ok: false, texto: e instanceof Error ? e.message : 'Não foi enviado.' });
    } finally {
      setEnviandoTeste(false);
      carregar();
    }
  };

  const carregar = useCallback(() => {
    const q = new URLSearchParams({ busca, filtro });
    chamar('/api/plataforma/saude')
      .then(setSaude)
      .catch(() => undefined);
    chamar(`/api/plataforma/contas?${q}`)
      .then((r) => {
        setContas(r.contas);
        setTotais(r.totais);
      })
      .catch((e) => setErro(e.message));
    chamar('/api/plataforma/planos')
      .then((r) => setPlanos(r.planos))
      .catch(() => undefined);
  }, [busca, filtro]);

  useEffect(() => {
    const t = window.setTimeout(carregar, busca ? 250 : 0);
    return () => window.clearTimeout(t);
  }, [carregar, busca]);

  return (
    <div className="pp" role="dialog" aria-modal="true" aria-label="Painel da plataforma">
      <header className="pp-topo">
        <div>
          <span className="plano-rotulo">Plataforma</span>
          <h2>Contas dos clientes</h2>
        </div>
        <nav className="pp-abas">
          <button type="button" className={aba === 'contas' ? 'is-ativa' : ''} onClick={() => setAba('contas')}>
            Contas
          </button>
          <button type="button" className={aba === 'planos' ? 'is-ativa' : ''} onClick={() => setAba('planos')}>
            Planos
          </button>
        </nav>
        <button type="button" className="plano-x" onClick={carregar} aria-label="Atualizar" title="Atualizar">
          <RefreshCw size={16} />
        </button>
        <button type="button" className="plano-x" onClick={onFechar} aria-label="Fechar">
          <X size={18} />
        </button>
      </header>
      {erro && <div className="auth-error" role="alert">{erro}</div>}
      {saude && (
        <div className={`pp-saude ${saude.backup.erro || !saude.backup.ligado || !saude.backup.externo || !saude.email.configurado || saude.email.ultimoErro ? 'is-alerta' : ''}`}>
          <span>
            Backup diário:{' '}
            {!saude.backup.ligado
              ? 'desligado'
              : saude.backup.erro
                ? `falhou (${saude.backup.erro.mensagem})`
                : saude.backup.ultimo
                  ? `último em ${saude.backup.ultimo.dia}${saude.backup.ultimo.enviado ? ', enviado para fora da VPS' : ''}`
                  : `às ${saude.backup.hora}h (Brasília)`}
            {saude.backup.ligado && !saude.backup.externo && ' · só na VPS: configure BACKUP_S3_* para guardar fora'}
          </span>
          <span className={saude.email.problemas.length || saude.email.ultimoErro ? 'is-alerta' : ''}>
            E-mail:{' '}
            {!saude.email.configurado
              ? `desligado (${saude.email.problemas.join('; ')})`
              : saude.email.ultimoErro
                ? `falhou (${saude.email.ultimoErro.mensagem})`
                : `pelo Resend, como ${saude.email.remetente}${saude.email.problemas.length ? ` · ${saude.email.problemas.join('; ')}` : ''}`}
            {saude.email.configurado && (
              <button type="button" className="btn btn-mini" disabled={enviandoTeste} onClick={mandarTesteDeEmail}>
                <Mail size={13} /> {enviandoTeste ? 'Enviando…' : 'Mandar teste'}
              </button>
            )}
          </span>
          {testeEmail && (
            <span className={testeEmail.ok ? 'pp-ok' : 'is-alerta'} role="status">
              {testeEmail.texto}
            </span>
          )}
          <span>
            Memória {saude.memoriaMb} MB · {saude.bancosAbertos} banco(s) de unidade abertos
          </span>
        </div>
      )}

      {aba === 'planos' ? (
        <AbaPlanos planos={planos} onMudou={carregar} />
      ) : (
        <div className={`pp-corpo ${aberta ? 'com-detalhe' : ''}`}>
          <div className="pp-principal">
            {totais && (
              <div className="pp-totais">
                {FILTROS.map(([f, k, rotulo]) => (
                  <button key={f} type="button" className={`pp-total ${filtro === f ? 'is-ativo' : ''}`} onClick={() => setFiltro(f)}>
                    <strong>{totais[k]}</strong>
                    <span>{rotulo}</span>
                  </button>
                ))}
                <div className="pp-total is-receita">
                  <strong>{reais(totais.receitaMensalCentavos)}</strong>
                  <span>Receita por mês</span>
                </div>
              </div>
            )}
            <label className="pp-busca">
              <Search size={15} />
              <input className="input" placeholder="Buscar por empresa, nome ou e-mail" value={busca} onChange={(e) => setBusca(e.target.value)} />
            </label>
            <div className="pp-tabela-rolagem">
              <table className="pp-tabela">
                <thead>
                  <tr>
                    <th>Conta</th>
                    <th>Situação</th>
                    <th>Plano</th>
                    <th>Equipe</th>
                    <th>Números</th>
                    <th>Criada</th>
                    <th>Último acesso</th>
                  </tr>
                </thead>
                <tbody>
                  {contas.map((c) => {
                    const s = selo(c);
                    return (
                      <tr key={c.id} className={aberta === c.id ? 'is-aberta' : ''} onClick={() => setAberta(c.id)} tabIndex={0} onKeyDown={(e) => e.key === 'Enter' && setAberta(c.id)}>
                        <td>
                          <strong>{c.nome}</strong>
                          <small>{c.dono?.email}</small>
                        </td>
                        <td>
                          <span className={`pp-selo is-${s.tom}`}>{s.texto}</span>
                        </td>
                        <td>{c.plano?.nome || (c.limites ? `(${c.limites.plano})` : '—')}</td>
                        <td>
                          {c.uso?.usuarios}
                          {c.limites?.usuarios != null ? `/${c.limites.usuarios}` : ''}
                        </td>
                        <td>
                          {c.uso?.numeros}
                          {c.limites?.numeros != null ? `/${c.limites.numeros}` : ''}
                        </td>
                        <td>{dataCurta(c.criadoEm)}</td>
                        <td>{quando(c.ultimoAcesso)}</td>
                      </tr>
                    );
                  })}
                  {!contas.length && (
                    <tr>
                      <td colSpan={7} className="pp-vazio">
                        Nenhuma conta {busca || filtro ? 'com esse filtro' : 'ainda'}.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
          {aberta && <DetalheConta key={aberta} id={aberta} planos={planos} onMudou={carregar} onFechar={() => setAberta(null)} />}
        </div>
      )}
    </div>
  );
};
