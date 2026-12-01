/**
 * La nota que deja un reembolso en el comentario del cobro, y cómo se lee.
 *
 * Vive acá y no en el diálogo porque la escribe una pantalla y la lee otra: el
 * diálogo de Finanzas la agrega, el detalle de la reserva la muestra. Con el
 * formato en un solo lugar no pueden desincronizarse.
 */

export type RefundNoteKind = 'refund' | 'revert';

const ETIQUETA: Record<RefundNoteKind, string> = {
  refund: 'Reembolsado',
  revert: 'Reembolso revertido',
};

/** "[Reembolsado 30/11 21:50 por Jose Aybar: canceló y se le devolvió]" */
export function refundNote(kind: RefundNoteKind, cuando: string, autor: string, motivo: string): string {
  return `[${ETIQUETA[kind]} ${cuando} por ${autor}: ${motivo.trim()}]`;
}

const NOTA = /^\[(Reembolsado|Reembolso revertido) .+\]$/;

/**
 * La última nota de reembolso del comentario, sin los corchetes.
 *
 * La última y no la primera: un cobro puede reembolsarse, revertirse y volver a
 * reembolsarse, y lo que importa es por qué está como está ahora.
 */
export function lastRefundNote(comment?: string | null): string | null {
  if (!comment) return null;
  const notas = comment.split('\n').map((l) => l.trim()).filter((l) => NOTA.test(l));
  const ultima = notas[notas.length - 1];
  return ultima ? ultima.slice(1, -1) : null;
}
