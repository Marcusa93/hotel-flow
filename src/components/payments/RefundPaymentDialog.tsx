import { useState } from 'react';
import { format } from 'date-fns';
import { es } from 'date-fns/locale';
import { Loader2, RotateCcw, Undo2 } from 'lucide-react';
import type { Payment } from '@/types/hotel';
import { useUpdatePayment } from '@/hooks/useUpdatePayment';
import { useAppRole } from '@/context/AppRoleContext';
import { useAuth } from '@/context/AuthContext';
import { PAYMENT_METHOD_LABELS } from '@/lib/constants';
import { refundNote } from '@/lib/refund';
import { toast } from '@/hooks/use-toast';
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';

/** Lo mínimo para que el motivo diga algo. "x" o "ok" no explican nada. */
const MOTIVO_MINIMO = 5;

interface RefundPaymentDialogProps {
  payment: Payment;
  /**
   * 'refund' devuelve la plata; 'revert' deshace un reembolso que no tenía que
   * haberse hecho.
   */
  mode: 'refund' | 'revert';
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

/**
 * Reembolsar un cobro, o deshacer un reembolso. Las dos cosas mueven plata y las
 * dos piden un motivo.
 *
 * Reembolsar era un clic, sin confirmación y sin vuelta atrás, justo debajo de
 * "Corregir medio de pago". Un cobro de $80.000 terminó reembolsado por error:
 * el huésped quedó debiendo la estadía que ya había pagado, y para que la caja
 * cerrara alguien cargó los mismos $80.000 como ingreso externo, que no queda
 * atado a ninguna reserva. Arreglarlo hizo falta SQL, porque un cobro
 * reembolsado no ofrecía ninguna acción.
 *
 * El reembolso no es un movimiento aparte: cambia el estado del cobro original.
 * Por eso sale de la caja del día en que se cobró, y no del día en que se
 * devuelve. Lo dice el diálogo, porque si ese turno ya se rindió, el cierre va
 * a mostrar la diferencia y alguien va a tener que explicarla.
 */
export function RefundPaymentDialog({ payment, mode, open, onOpenChange }: RefundPaymentDialogProps) {
  const [motivo, setMotivo] = useState('');
  const updatePayment = useUpdatePayment();
  const { profileName } = useAppRole();
  const { user } = useAuth();

  const autor = profileName || user?.email || 'alguien';
  const monto = `$${payment.amount.toLocaleString('es-AR')}`;
  const medio = PAYMENT_METHOD_LABELS[payment.method] || payment.method;
  const diaCobro = format(new Date(payment.date), "d 'de' MMMM", { locale: es });
  const motivoValido = motivo.trim().length >= MOTIVO_MINIMO;
  const reembolsa = mode === 'refund';

  const confirmar = async () => {
    if (!motivoValido) return;

    const rastro = refundNote(reembolsa ? 'refund' : 'revert', format(new Date(), 'dd/MM HH:mm'), autor, motivo);

    try {
      await updatePayment.mutateAsync({
        id: payment.id,
        data: {
          status: reembolsa ? 'REFUNDED' : 'PAID',
          // El motivo queda en el cobro para que lo vea quien lo abra después, y
          // no sólo en auditoría, que recepción no mira.
          comment: [payment.comment?.trim(), rastro].filter(Boolean).join('\n'),
        },
        audit: {
          description: reembolsa
            ? `Cobro reembolsado (${monto}, ${medio}): ${motivo.trim()}`
            : `Reembolso revertido (${monto}, ${medio}): ${motivo.trim()}`,
          oldValues: { status: payment.status },
          newValues: { status: reembolsa ? 'REFUNDED' : 'PAID' },
        },
      });

      toast({
        title: reembolsa ? 'Cobro reembolsado' : 'Reembolso revertido',
        description: reembolsa
          ? `${monto} dejó de contar como pagado.`
          : `${monto} vuelve a contar como pagado.`,
      });
      setMotivo('');
      onOpenChange(false);
    } catch (error) {
      toast({
        title: reembolsa ? 'No se pudo reembolsar' : 'No se pudo revertir',
        description: error instanceof Error ? error.message : 'Probá de nuevo.',
        variant: 'destructive',
      });
    }
  };

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) setMotivo(''); onOpenChange(o); }}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            {reembolsa ? <Undo2 className="w-5 h-5 text-rose-500" /> : <RotateCcw className="w-5 h-5 text-emerald-500" />}
            {reembolsa ? 'Reembolsar cobro' : 'Revertir reembolso'}
          </DialogTitle>
          <DialogDescription>
            {monto} por {medio}, cobrado el {diaCobro}.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-3 text-sm">
          {reembolsa ? (
            <>
              <p>
                Al reembolsarlo <strong>deja de contar como pagado</strong>: la reserva vuelve a deber{' '}
                {monto} y el monto sale de la caja del {diaCobro}, que es cuando se cobró.
              </p>
              <p className="rounded-lg bg-amber-500/10 border border-amber-500/30 px-3 py-2 text-amber-700 dark:text-amber-400">
                Si el cobro está bien pero se cargó con el medio equivocado, no lo reembolses: usá
                <strong> Corregir medio de pago</strong>. Y si el huésped pagó, no lo vuelvas a cargar
                como ingreso externo.
              </p>
            </>
          ) : (
            <>
              <p>
                El cobro <strong>vuelve a contar como pagado</strong>: la reserva deja de deber {monto} y
                el monto vuelve a la caja del {diaCobro}.
              </p>
              {/* Cierre de Caja esconde el botón de borrar ingresos externos en
                  un turno cerrado: decir "borralo desde ahí" mandaba a buscar
                  un botón que no está. */}
              <p className="rounded-lg bg-amber-500/10 border border-amber-500/30 px-3 py-2 text-amber-700 dark:text-amber-400">
                Si estos {monto} se volvieron a cargar como <strong>ingreso externo</strong>, hay que
                borrarlo, o la caja los va a contar dos veces. Se borra desde Cierre de Caja; si ese
                turno ya está cerrado, primero hay que reabrirlo.
              </p>
            </>
          )}

          <div className="space-y-1.5 pt-1">
            <Label htmlFor="refund-motivo">Motivo</Label>
            <Textarea
              id="refund-motivo"
              value={motivo}
              onChange={(e) => setMotivo(e.target.value)}
              placeholder={reembolsa ? 'Ej: el huésped canceló y se le devolvió por transferencia' : 'Ej: se reembolsó por error, el huésped sí pagó'}
              rows={3}
            />
            <p className="text-xs text-muted-foreground">
              Queda en el cobro y en auditoría, con tu nombre.
            </p>
          </div>
        </div>

        <DialogFooter className="gap-2 sm:gap-0">
          <Button variant="outline" onClick={() => onOpenChange(false)}>Cancelar</Button>
          <Button
            variant={reembolsa ? 'destructive' : 'default'}
            disabled={!motivoValido || updatePayment.isPending}
            onClick={confirmar}
          >
            {updatePayment.isPending && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}
            {reembolsa ? `Reembolsar ${monto}` : 'Revertir reembolso'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
