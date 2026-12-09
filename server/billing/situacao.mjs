// A conta pode usar o sistema agora? Regra pura (sem banco), usada pelo bloqueio da API,
// pelas tarefas automáticas e pela tela "Meu plano".

const DIA = 86400000;

/** Dias de tolerância depois do vencimento antes de bloquear (SAAS_DIAS_TOLERANCIA, padrão 5). */
export const DIAS_DE_TOLERANCIA = Math.max(0, Number(process.env.SAAS_DIAS_TOLERANCIA || 5) || 0);

const ms = (iso) => (iso ? Date.parse(iso) : NaN);
const diasAte = (alvo, agora) => Math.ceil((alvo - agora) / DIA);

/**
 * @returns {{ liberada: boolean, motivo: string|null, aviso: string|null, diasRestantes: number|null }}
 * motivo (quando bloqueada): teste_acabou | pagamento_atrasado | cancelada | suspensa
 * aviso (liberada, mas vale avisar): teste | atrasado | cancelando
 */
export function situacaoDaConta(conta, agora = Date.now(), tolerancia = DIAS_DE_TOLERANCIA) {
  const livre = { liberada: true, motivo: null, aviso: null, diasRestantes: null };
  if (!conta || conta.principal) return livre;
  const bloqueada = (motivo) => ({ liberada: false, motivo, aviso: null, diasRestantes: 0 });
  const folga = tolerancia * DIA;

  switch (conta.status) {
    case 'suspensa':
      return bloqueada('suspensa');
    case 'teste': {
      const fim = ms(conta.teste_ate);
      if (Number.isNaN(fim)) return livre;
      return fim > agora ? { ...livre, aviso: 'teste', diasRestantes: diasAte(fim, agora) } : bloqueada('teste_acabou');
    }
    case 'ativa': {
      // Sem data paga: conta liberada à mão (cortesia, plataforma) — fica liberada.
      const pago = ms(conta.pago_ate);
      if (Number.isNaN(pago) || pago > agora) return livre;
      return pago + folga > agora ? { ...livre, aviso: 'atrasado', diasRestantes: diasAte(pago + folga, agora) } : bloqueada('pagamento_atrasado');
    }
    case 'inadimplente': {
      const desde = ms(conta.inadimplente_desde);
      const base = Number.isNaN(desde) ? agora : desde;
      return base + folga > agora ? { ...livre, aviso: 'atrasado', diasRestantes: diasAte(base + folga, agora) } : bloqueada('pagamento_atrasado');
    }
    case 'cancelada': {
      // Cancelou: usa até o fim do que já pagou.
      const pago = ms(conta.pago_ate);
      return !Number.isNaN(pago) && pago > agora ? { ...livre, aviso: 'cancelando', diasRestantes: diasAte(pago, agora) } : bloqueada('cancelada');
    }
    default:
      return livre;
  }
}
