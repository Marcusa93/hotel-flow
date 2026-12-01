import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { RefundPaymentDialog } from '@/components/payments/RefundPaymentDialog';
import { TransactionTable } from '@/components/payments/TransactionTable';
import type { Payment } from '@/types/hotel';
import { refundNote, lastRefundNote } from '@/lib/refund';

// El caso que lo motivó: un cobro de $80.000 se reembolsó de un clic, sin
// confirmación, y el huésped quedó debiendo una estadía que ya había pagado.
// Para que la caja cerrara alguien cargó los mismos $80.000 como ingreso
// externo, y deshacerlo hizo falta SQL porque un cobro reembolsado no ofrecía
// ninguna acción. Acá se prueba que reembolsar pida motivo, que el motivo quede
// escrito, y que el admin pueda volver atrás.

const mutateAsync = vi.fn();

vi.mock('@/hooks/useUpdatePayment', () => ({
    useUpdatePayment: () => ({ mutateAsync, isPending: false }),
}));
vi.mock('@/context/AppRoleContext', () => ({ useAppRole: () => ({ profileName: 'Jose Aybar' }) }));
vi.mock('@/context/AuthContext', () => ({ useAuth: () => ({ user: { email: 'jose@hotel.com' } }) }));
// El badge de comprobantes consulta la base; acá se prueba el menú, no eso.
vi.mock('@/components/payments/PaymentReceiptBadge', () => ({ PaymentReceiptBadge: () => null }));

const cobro = (over: Partial<Payment> = {}): Payment => ({
    id: 'p-1',
    bookingId: 'b-1',
    date: new Date('2026-11-27T09:41:00'),
    method: 'TRANSFER',
    status: 'PAID',
    amount: 80_000,
    ...over,
} as Payment);

const motivo = () => screen.getByLabelText(/motivo/i);

beforeEach(() => { mutateAsync.mockReset(); mutateAsync.mockResolvedValue({ auditOk: true }); });

describe('reembolsar un cobro', () => {
    it('no deja reembolsar sin decir por qué', () => {
        render(<RefundPaymentDialog open payment={cobro()} mode="refund" onOpenChange={() => {}} />);

        expect(screen.getByRole('button', { name: /reembolsar \$80\.000/i })).toBeDisabled();

        fireEvent.change(motivo(), { target: { value: 'ok' } });
        expect(screen.getByRole('button', { name: /reembolsar \$80\.000/i })).toBeDisabled();
    });

    it('avisa qué pasa con la reserva y con la caja antes de hacerlo', () => {
        render(<RefundPaymentDialog open payment={cobro()} mode="refund" onOpenChange={() => {}} />);

        expect(screen.getByText(/deja de contar como pagado/i)).toBeInTheDocument();
        // La salida al error que lo motivó: si el cobro está bien, no se reembolsa.
        expect(screen.getByText(/corregir medio de pago/i)).toBeInTheDocument();
        expect(screen.getByText(/ingreso externo/i)).toBeInTheDocument();
    });

    it('deja el motivo en el cobro y en auditoría, con quién lo hizo', async () => {
        render(<RefundPaymentDialog open payment={cobro({ comment: 'Seña' })} mode="refund" onOpenChange={() => {}} />);

        fireEvent.change(motivo(), { target: { value: 'canceló y se le devolvió' } });
        fireEvent.click(screen.getByRole('button', { name: /reembolsar \$80\.000/i }));

        await waitFor(() => expect(mutateAsync).toHaveBeenCalledOnce());
        const { id, data, audit } = mutateAsync.mock.calls[0][0];

        expect(id).toBe('p-1');
        expect(data.status).toBe('REFUNDED');
        // Lo que había no se pierde: el motivo se agrega abajo.
        expect(data.comment).toMatch(/^Seña\n\[Reembolsado .+ por Jose Aybar: canceló y se le devolvió\]$/);
        expect(audit.description).toMatch(/canceló y se le devolvió/);
        expect(audit.oldValues).toEqual({ status: 'PAID' });
    });
});

describe('revertir un reembolso', () => {
    it('vuelve el cobro a pagado y deja el rastro', async () => {
        render(<RefundPaymentDialog open payment={cobro({ status: 'REFUNDED' })} mode="revert" onOpenChange={() => {}} />);

        fireEvent.change(motivo(), { target: { value: 'se reembolsó por error, sí pagó' } });
        fireEvent.click(screen.getByRole('button', { name: /revertir reembolso/i }));

        await waitFor(() => expect(mutateAsync).toHaveBeenCalledOnce());
        const { data } = mutateAsync.mock.calls[0][0];

        expect(data.status).toBe('PAID');
        expect(data.comment).toMatch(/Reembolso revertido .+ por Jose Aybar: se reembolsó por error, sí pagó/);
    });

    it('recuerda borrar el ingreso externo, que si no se cuenta dos veces', () => {
        render(<RefundPaymentDialog open payment={cobro({ status: 'REFUNDED' })} mode="revert" onOpenChange={() => {}} />);

        expect(screen.getByText(/contar dos veces/i)).toBeInTheDocument();
        // En un turno cerrado no hay botón de borrar: el aviso tiene que decirlo.
        expect(screen.getByText(/primero hay que reabrirlo/i)).toBeInTheDocument();
    });
});

describe('el menú del cobro en Finanzas', () => {
    const info = () => ({ guest: undefined, room: undefined });
    // Con el teclado y no con el mouse: jsdom no arma bien el evento de puntero
    // que espera Radix, y la flecha abajo es además lo que usa quien navega sin
    // mouse —que este botón, hasta ahora sin nombre, ni siquiera anunciaba—.
    const abrirMenu = () =>
        fireEvent.keyDown(screen.getByRole('button', { name: /acciones del cobro/i }), { key: 'ArrowDown' });

    it('un cobro reembolsado se puede revertir, si hay quién pueda', async () => {
        render(
            <TransactionTable
                payments={[cobro({ status: 'REFUNDED' })]}
                getBookingInfo={info}
                onRevertRefund={() => {}}
            />,
        );
        abrirMenu();

        expect(await screen.findByText(/revertir reembolso/i)).toBeInTheDocument();
        expect(screen.queryByText(/^reembolsar/i)).not.toBeInTheDocument();
    });

    it('sin permiso, el reembolsado no ofrece revertir', async () => {
        render(<TransactionTable payments={[cobro({ status: 'REFUNDED' })]} getBookingInfo={info} />);
        abrirMenu();

        await screen.findByText(/ver recibo/i);
        expect(screen.queryByText(/revertir reembolso/i)).not.toBeInTheDocument();
    });

    it('reembolsar abre la confirmación en vez de hacerlo directo', async () => {
        const onRefund = vi.fn();
        const onStatusChange = vi.fn();
        render(
            <TransactionTable
                payments={[cobro()]}
                getBookingInfo={info}
                onRefund={onRefund}
                onStatusChange={onStatusChange}
            />,
        );
        abrirMenu();
        fireEvent.click(await screen.findByText(/reembolsar/i));

        expect(onRefund).toHaveBeenCalledWith(expect.objectContaining({ id: 'p-1' }));
        expect(onStatusChange).not.toHaveBeenCalled();
    });
});

// La nota la escribe Finanzas y la lee el detalle de la reserva: si el formato
// cambiara de un lado y no del otro, el motivo dejaría de verse sin que nada
// fallara.
describe('la nota del reembolso', () => {
    it('lo que escribe una pantalla lo lee la otra', () => {
        const nota = refundNote('refund', '27/11 09:45', 'Jose Aybar', '  canceló  ');
        expect(nota).toBe('[Reembolsado 27/11 09:45 por Jose Aybar: canceló]');
        expect(lastRefundNote(nota)).toBe('Reembolsado 27/11 09:45 por Jose Aybar: canceló');
    });

    it('muestra la última: por qué está como está ahora', () => {
        const comment = [
            'Seña',
            refundNote('refund', '27/11 09:45', 'Ana', 'error'),
            refundNote('revert', '30/11 22:00', 'Matias', 'sí pagó'),
        ].join('\n');

        expect(lastRefundNote(comment)).toBe('Reembolso revertido 30/11 22:00 por Matias: sí pagó');
    });

    it('un comentario común no se confunde con una nota', () => {
        expect(lastRefundNote('Pagó por transferencia [ver comprobante]')).toBeNull();
        expect(lastRefundNote(undefined)).toBeNull();
    });
});

