import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { Payment, UserRole } from '@/types/hotel';

// Reembolsar saca plata de la caja del día en que se cobró, que puede ser un
// turno ya rendido. Revertirlo ya era sólo de administración; reembolsar lo
// tenía también recepción. Ahora las dos cosas son de administración.

const sesion = vi.hoisted(() => ({ rol: 'reception' as UserRole }));

const cobro = (over: Partial<Payment>): Payment => ({
    bookingId: 'b-1',
    date: new Date('2026-11-20T10:00:00'),
    method: 'CASH',
    amount: 60_000,
    ...over,
} as Payment);

const cobros = [
    cobro({ id: 'p-pagado', status: 'PAID' }),
    cobro({ id: 'p-reembolsado', status: 'REFUNDED', amount: 55_000 }),
];

vi.mock('@/context/AppRoleContext', () => ({ useAppRole: () => ({ currentRole: sesion.rol }) }));
vi.mock('@/hooks/domain/usePaymentOperations', () => ({
    usePaymentOperations: () => ({ payments: cobros, updatePayment: vi.fn(), isLoading: false }),
}));
vi.mock('@/hooks/domain/useBookingOperations', () => ({ useBookingOperations: () => ({ bookings: [] }) }));
vi.mock('@/hooks/domain/useGuestOperations', () => ({ useGuestOperations: () => ({ guests: [] }) }));
vi.mock('@/hooks/domain/useRoomOperations', () => ({ useRoomOperations: () => ({ rooms: [] }) }));
vi.mock('@/hooks/useAllBookingCharges', () => ({ useAllBookingCharges: () => ({ data: [] }) }));
vi.mock('@/hooks/useOtherIncome', () => ({ useOtherIncome: () => ({ data: [] }) }));
vi.mock('@/hooks/useCurrentAccount', () => ({ useCurrentAccountPayments: () => ({ data: [] }) }));
// Lo que consulta la base o abre diálogos queda afuera: acá se prueba el menú.
vi.mock('@/components/payments/PaymentReceiptBadge', () => ({ PaymentReceiptBadge: () => null }));
vi.mock('@/components/payments', async (original) => ({
    ...(await original<typeof import('@/components/payments')>()),
    PaymentStats: () => null,
    NewPaymentDialog: () => null,
    PaymentReceipt: () => null,
    EditPaymentDateDialog: () => null,
    EditPaymentMethodDialog: () => null,
    RefundPaymentDialog: () => null,
}));

import Payments from '@/pages/Payments';

/** Abre el menú de acciones de un cobro y devuelve lo que ofrece. */
const accionesDe = (fila: number) => {
    render(<MemoryRouter><Payments /></MemoryRouter>);
    const menus = screen.getAllByRole('button', { name: /acciones del cobro/i });
    fireEvent.keyDown(menus[fila], { key: 'ArrowDown' });
    return within(screen.getByRole('menu'));
};

beforeEach(() => { sesion.rol = 'reception'; });

describe('reembolsar es de administración', () => {
    it('recepción no ve Reembolsar en un cobro pagado', () => {
        const menu = accionesDe(0);

        expect(menu.getByText(/corregir medio de pago/i)).toBeInTheDocument();
        expect(menu.queryByText(/reembolsar/i)).not.toBeInTheDocument();
    });

    it('recepción tampoco ve Revertir reembolso', () => {
        const menu = accionesDe(1);

        expect(menu.queryByText(/revertir reembolso/i)).not.toBeInTheDocument();
    });

    it('administración ve las dos', () => {
        sesion.rol = 'admin';

        expect(accionesDe(0).getByText(/reembolsar/i)).toBeInTheDocument();
    });

    it('administración puede revertir un reembolso', () => {
        sesion.rol = 'admin';

        expect(accionesDe(1).getByText(/revertir reembolso/i)).toBeInTheDocument();
    });
});
