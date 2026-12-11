import { useState, useMemo, lazy, Suspense, useEffect } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Search, Filter, Download } from 'lucide-react';
import { usePaymentOperations } from '@/hooks/domain/usePaymentOperations';
import { useBookingOperations } from '@/hooks/domain/useBookingOperations';
import { useGuestOperations } from '@/hooks/domain/useGuestOperations';
import { useRoomOperations } from '@/hooks/domain/useRoomOperations';
import { useAllBookingCharges } from '@/hooks/useAllBookingCharges';
import { useOtherIncome } from '@/hooks/useOtherIncome';
import { useCurrentAccountPayments } from '@/hooks/useCurrentAccount';
import { buildOutstandingTotals } from '@/lib/bookingAccount';
import { totalIncome } from '@/lib/income';
import { useAppRole } from '@/context/AppRoleContext';
import { PageHeader, EmptyState, TableSkeleton } from '@/components/shared';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Payment, PaymentStatus, PaymentMethod } from '@/types/hotel';
import { PaymentStats, TransactionTable, NewPaymentDialog, PaymentReceipt, EditPaymentDateDialog, EditPaymentMethodDialog, RefundPaymentDialog } from '@/components/payments';
import { PAYMENT_METHOD_LABELS, PAYMENT_STATUS_LABELS, PAYMENT_METHODS } from '@/lib/constants';
import { format } from 'date-fns';
import { toast } from '@/hooks/use-toast';

const BillingContent = lazy(() => import('./Billing'));

export default function Payments() {
  const { currentRole } = useAppRole();
  const canWrite = currentRole === 'admin' || currentRole === 'reception';
  // Reembolsar saca plata de la caja del día en que se cobró, quizás de un turno
  // ya rendido, y revertirlo la devuelve: las dos cosas las decide
  // administración, no el mostrador. Si un huésped cancela y hay que devolverle,
  // recepción se lo pide al admin. El cobro reembolsado lo sigue viendo todo el
  // que ve Pagos, y queda en auditoría con nombre y motivo.
  const canRefund = currentRole === 'admin';
  const { payments, updatePayment, isLoading: isLoadingPayments } = usePaymentOperations();
  const { bookings } = useBookingOperations();
  const { guests } = useGuestOperations();
  const { rooms } = useRoomOperations();
  const { data: charges = [] } = useAllBookingCharges();
  // Las otras dos fuentes de plata. Sin ellas esta pantalla mostraba solo los
  // cobros de reservas y no coincidía con el cierre de caja.
  const { data: otherIncome = [] } = useOtherIncome();
  const { data: accountPayments = [] } = useCurrentAccountPayments();
  const [searchParams, setSearchParams] = useSearchParams();
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<PaymentStatus | 'ALL'>('ALL');
  const [methodFilter, setMethodFilter] = useState<PaymentMethod | 'ALL'>('ALL');

  // Accept ?status=PENDING|PAID|FAILED|REFUNDED from deep links (Dashboard alerts).
  useEffect(() => {
    const statusParam = searchParams.get('status');
    const validStatuses: PaymentStatus[] = ['PENDING', 'PAID', 'FAILED', 'REFUNDED'];
    if (statusParam && (validStatuses as string[]).includes(statusParam)) {
      setStatusFilter(statusParam as PaymentStatus);
      const next = new URLSearchParams(searchParams);
      next.delete('status');
      setSearchParams(next, { replace: true });
    }
  }, [searchParams, setSearchParams]);
  const [isNewPaymentOpen, setIsNewPaymentOpen] = useState(false);
  const [selectedPayment, setSelectedPayment] = useState<Payment | null>(null);
  const [isReceiptOpen, setIsReceiptOpen] = useState(false);
  const [editingDatePayment, setEditingDatePayment] = useState<Payment | null>(null);
  const [editingMethodPayment, setEditingMethodPayment] = useState<Payment | null>(null);
  const [refunding, setRefunding] = useState<{ payment: Payment; mode: 'refund' | 'revert' } | null>(null);

  const filteredPayments = useMemo(() => {
    return payments
      .filter(payment => {
        const booking = bookings.find(b => b.id === payment.bookingId);
        const guest = booking ? guests.find(g => g.id === booking.guestId) : null;
        const searchLower = search.toLowerCase();

        const matchesSearch =
          guest?.fullName.toLowerCase().includes(searchLower) ||
          payment.reference?.toLowerCase().includes(searchLower) ||
          payment.id.toLowerCase().includes(searchLower);

        const matchesStatus = statusFilter === 'ALL' || payment.status === statusFilter;
        const matchesMethod = methodFilter === 'ALL' || payment.method === methodFilter;

        return matchesSearch && matchesStatus && matchesMethod;
      })
      .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
  }, [payments, bookings, guests, search, statusFilter, methodFilter]);

  const getBookingInfo = (bookingId: string) => {
    const booking = bookings.find(b => b.id === bookingId);
    if (!booking) return { guest: undefined, room: undefined };
    const guest = guests.find(g => g.id === booking.guestId);
    const room = rooms.find(r => r.id === booking.roomId);
    return {
      guest,
      room,
      checkIn: booking.checkInDate ? String(booking.checkInDate) : undefined,
      checkOut: booking.checkOutDate ? String(booking.checkOutDate) : undefined,
    };
  };

  const handlePaymentStatusChange = (paymentId: string, newStatus: PaymentStatus) => {
    if (!canWrite) {
      toast({ title: 'Acción no permitida', description: 'Tu rol no puede modificar pagos', variant: 'destructive' });
      return;
    }
    updatePayment(paymentId, { status: newStatus });
  };

  const handleEditPaymentDate = (payment: Payment) => {
    if (!canWrite) {
      toast({ title: 'Acción no permitida', description: 'Tu rol no puede modificar pagos', variant: 'destructive' });
      return;
    }
    setEditingDatePayment(payment);
  };

  const handleEditPaymentMethod = (payment: Payment) => {
    if (!canWrite) {
      toast({ title: 'Acción no permitida', description: 'Tu rol no puede modificar pagos', variant: 'destructive' });
      return;
    }
    setEditingMethodPayment(payment);
  };

  const handleViewReceipt = (payment: Payment) => {
    setSelectedPayment(payment);
    setIsReceiptOpen(true);
  };

  const handleExportCSV = () => {
    if (filteredPayments.length === 0) return;
    const headers = ['Fecha', 'Huésped', 'Método', 'Monto', 'Estado', 'Referencia'];
    const rows = filteredPayments.map(p => {
      const info = getBookingInfo(p.bookingId);
      return [
        format(new Date(p.date), 'dd/MM/yyyy'),
        info.guest?.fullName || 'N/A',
        PAYMENT_METHOD_LABELS[p.method] || p.method,
        p.amount.toString(),
        PAYMENT_STATUS_LABELS[p.status] || p.status,
        p.reference || '',
      ];
    });
    // RFC 4180: double embedded quotes; prefix ' to neutralize spreadsheet formula injection
    const csvCell = (c: string) => {
      const safe = /^[=+\-@]/.test(c) ? `'${c}` : c;
      return `"${safe.replace(/"/g, '""')}"`;
    };
    const csvContent = [headers, ...rows].map(r => r.map(csvCell).join(',')).join('\n');
    const blob = new Blob(['\uFEFF' + csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `pagos_${format(new Date(), 'yyyy-MM-dd')}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    toast({ title: 'Exportado', description: `${filteredPayments.length} pagos exportados a CSV` });
  };

  const now = new Date();
  const delMesActual = (d: Date) =>
    d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth();

  // Ingresos = la plata que entró, de las tres fuentes. Ver income.ts.
  //
  // Esta pantalla se equivocaba dos veces y en direcciones opuestas: sumaba los
  // cobros a cuenta corriente —que son deuda, no plata— y no miraba ni los
  // ingresos varios ni lo que los huéspedes traen para bajar la cuenta. Por eso
  // daba un número y el cierre de caja daba otro para el mismo día.
  const totalPaid = totalIncome({ payments, otherIncome, accountPayments });
  const totalPaidMonth = totalIncome({
    payments: payments.filter(p => delMesActual(new Date(p.date))),
    otherIncome: otherIncome.filter(o => delMesActual(o.date)),
    accountPayments: accountPayments.filter(p => delMesActual(p.date)),
  });
  // Lo que falta cobrar sale de las reservas, no de los pagos en estado
  // PENDING: ver buildOutstandingTotals.
  const { outstanding, outstandingCount, departedDebt, upcoming } = useMemo(
    () => buildOutstandingTotals({ bookings, payments, charges }),
    [bookings, payments, charges]
  );

  const totalFailed = payments.filter(p => p.status === 'FAILED').length;
  const settledCount = payments.filter(p => p.status === 'PAID' || p.status === 'FAILED').length;
  const successRate = settledCount > 0
    ? (payments.filter(p => p.status === 'PAID').length / settledCount) * 100
    : null;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Finanzas"
        description="Pagos, cobros y facturación"
        actions={
          <div className="flex items-center gap-2">
            {filteredPayments.length > 0 && (
              <Button variant="outline" size="sm" onClick={handleExportCSV}>
                <Download className="w-4 h-4 mr-2" />
                Exportar
              </Button>
            )}
            {canWrite && (
              <Button
                size="sm"
                className="bg-emerald-600 hover:bg-emerald-700 text-white"
                onClick={() => setIsNewPaymentOpen(true)}
              >
                Nuevo Cobro
              </Button>
            )}
          </div>
        }
      />

      <NewPaymentDialog open={isNewPaymentOpen} onOpenChange={setIsNewPaymentOpen} />

      <Tabs defaultValue="payments" className="space-y-6">
        <TabsList className="grid w-full grid-cols-2 lg:w-auto lg:inline-grid">
          <TabsTrigger value="payments">Pagos</TabsTrigger>
          <TabsTrigger value="invoices">Facturas</TabsTrigger>
        </TabsList>

        <TabsContent value="payments" className="space-y-6">
          <PaymentStats
            totalPaid={totalPaid}
            totalPaidMonth={totalPaidMonth}
            outstanding={outstanding}
            outstandingCount={outstandingCount}
            departedDebt={departedDebt}
            upcoming={upcoming}
            totalFailed={totalFailed}
            successRate={successRate}
          />

          <div className="flex flex-col gap-4 md:flex-row md:items-center bg-white/40 dark:bg-slate-900/40 backdrop-blur-xl p-3 rounded-2xl border border-white/20 shadow-sm">
            <div className="relative flex-1 max-w-sm">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
              <Input
                placeholder="Buscar por huésped, referencia..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="pl-10 border-transparent bg-white/50 focus:bg-white transition-all shadow-sm"
              />
            </div>
            <Select value={statusFilter} onValueChange={(v) => setStatusFilter(v as PaymentStatus | 'ALL')}>
              <SelectTrigger className="w-full md:w-[150px] border-transparent bg-transparent hover:bg-white/50 rounded-xl">
                <SelectValue placeholder="Estado" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="ALL">Todos</SelectItem>
                <SelectItem value="PAID">Pagado</SelectItem>
                <SelectItem value="PENDING">Pendiente</SelectItem>
                <SelectItem value="FAILED">Fallido</SelectItem>
                <SelectItem value="REFUNDED">Reembolsado</SelectItem>
              </SelectContent>
            </Select>
            <Select value={methodFilter} onValueChange={(v) => setMethodFilter(v as PaymentMethod | 'ALL')}>
              <SelectTrigger className="w-full md:w-[150px] border-transparent bg-transparent hover:bg-white/50 rounded-xl">
                <SelectValue placeholder="Método" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="ALL">Todos</SelectItem>
                {PAYMENT_METHODS.map(m => (
                  <SelectItem key={m.value} value={m.value}>{m.label}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {isLoadingPayments && payments.length === 0 ? (
            <TableSkeleton rows={6} columns={7} />
          ) : filteredPayments.length === 0 ? (
            <EmptyState
              icon={Search}
              title="No se encontraron pagos"
              description={search || statusFilter !== 'ALL' || methodFilter !== 'ALL'
                ? "Probá limpiar los filtros o ajustar la búsqueda"
                : "Cuando registres un pago va a aparecer acá"}
              action={
                search || statusFilter !== 'ALL' || methodFilter !== 'ALL'
                  ? { label: 'Limpiar filtros', onClick: () => { setSearch(''); setStatusFilter('ALL'); setMethodFilter('ALL'); } }
                  : canWrite
                    ? { label: 'Nuevo cobro', onClick: () => setIsNewPaymentOpen(true) }
                    : undefined
              }
            />
          ) : (
            <TransactionTable
              payments={filteredPayments}
              getBookingInfo={getBookingInfo}
              onStatusChange={canWrite ? handlePaymentStatusChange : undefined}
              onViewReceipt={handleViewReceipt}
              onEditDate={canWrite ? handleEditPaymentDate : undefined}
              onEditMethod={canWrite ? handleEditPaymentMethod : undefined}
              onRefund={canRefund ? (payment) => setRefunding({ payment, mode: 'refund' }) : undefined}
              onRevertRefund={canRefund ? (payment) => setRefunding({ payment, mode: 'revert' }) : undefined}
            />
          )}
        </TabsContent>

        <TabsContent value="invoices">
          <Suspense fallback={<div className="text-center py-12 text-muted-foreground">Cargando facturas...</div>}>
            <BillingContent />
          </Suspense>
        </TabsContent>
      </Tabs>

      <PaymentReceipt open={isReceiptOpen} onOpenChange={setIsReceiptOpen} payment={selectedPayment} />

      {/* Montado solo cuando hace falta: así la consulta de cierres no sale
          mientras nadie está corrigiendo nada. */}
      {editingDatePayment && (
        <EditPaymentDateDialog
          open
          onOpenChange={(o) => !o && setEditingDatePayment(null)}
          payment={editingDatePayment}
        />
      )}

      {refunding && (
        <RefundPaymentDialog
          open
          payment={refunding.payment}
          mode={refunding.mode}
          onOpenChange={(o) => !o && setRefunding(null)}
        />
      )}

      {editingMethodPayment && (
        <EditPaymentMethodDialog
          open
          onOpenChange={(o) => !o && setEditingMethodPayment(null)}
          payment={editingMethodPayment}
        />
      )}
    </div>
  );
}
