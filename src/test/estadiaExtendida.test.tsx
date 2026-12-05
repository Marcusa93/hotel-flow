import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import type { BookingCharge, BookingWithDetails, Room, RoomType } from '@/types/hotel';

// Haberkorn, 403, tarifa especial de $40.000 la noche. Pagó una noche. Recepción
// la extendió una noche más y "Extender estadía" la cobró a $55.000, el precio
// de la Doble, sin mirar la tarifa especial. A la mañana siguiente el admin abrió
// Editar, vio "2 noches · total $40.000" y puso $80.000 a mano; cinco minutos
// después recepción corrigió el cargo de la noche extra a $40.000. Cada uno
// arregló la misma noche: quedó cobrada en el total y en el cargo, $120.000 por
// dos noches, y la reserva apareció debiendo $80.000.

const doble: RoomType = { id: 'rt-doble', name: 'Doble', basePrice: 55_000, maxGuests: 2 };
const hab403: Room = { id: 'r-403', roomNumber: '403', roomTypeId: 'rt-doble', floor: 4, status: 'OCCUPIED' } as Room;

const db = vi.hoisted(() => ({ cargos: [] as BookingCharge[], crearCargo: vi.fn() }));

vi.mock('@/hooks/domain/useBookingOperations', () => ({
    useBookingOperations: () => ({
        bookings: [],
        updateBooking: vi.fn(),
        checkRoomAvailability: () => ({ available: true, conflicts: [] }),
    }),
}));
vi.mock('@/hooks/domain/useRoomOperations', () => ({
    useRoomOperations: () => ({ rooms: [hab403], roomTypes: [doble], updateRoomStatus: vi.fn() }),
}));
vi.mock('@/hooks/useRates', () => ({ useRates: () => ({ data: [] }) }));
vi.mock('@/context/AppRoleContext', () => ({ useAppRole: () => ({ currentRole: 'admin' }) }));
vi.mock('@/hooks/useBookingCharges', () => ({ useBookingCharges: () => ({ data: db.cargos }) }));
vi.mock('@/hooks/useCreateBookingCharge', () => ({
    useCreateBookingCharge: () => ({ mutateAsync: db.crearCargo, isPending: false }),
}));

import { EditBookingDialog } from '@/components/bookings/EditBookingDialog';
import { ExtendStayDialog } from '@/components/bookings/ExtendStayDialog';

const reserva = (over: Partial<BookingWithDetails> = {}): BookingWithDetails => ({
    id: '053f298e-1151-4efe-b2e8-d35da5cc0d67',
    guestId: 'g-1',
    roomId: 'r-403',
    status: 'CHECKED_IN',
    adults: 1,
    children: 0,
    infants: 0,
    checkInDate: new Date(2026, 11, 3),
    checkOutDate: new Date(2026, 11, 4),
    totalAmount: 40_000,
    specialRateAmount: 40_000,
    specialRateReason: 'Precio puesto a mano por administración',
    guest: { id: 'g-1', fullName: 'HABERKORN EMILIO' },
    room: hab403,
    roomType: doble,
    payments: [],
    ...over,
} as BookingWithDetails);

const nocheExtra = (amount: number): BookingCharge => ({
    id: 'c-1',
    bookingId: '053f298e-1151-4efe-b2e8-d35da5cc0d67',
    category: 'ALOJAMIENTO',
    description: '1 noche adicional (4 dic → 5 dic)',
    amount,
    quantity: 1,
} as BookingCharge);

beforeEach(() => {
    db.cargos = [];
    db.crearCargo.mockReset();
});

describe('extender una estadía con tarifa especial', () => {
    it('propone la tarifa especial, no la de la habitación', () => {
        render(<ExtendStayDialog open onOpenChange={() => {}} booking={reserva()} />);

        expect(screen.getByLabelText(/precio por noche/i)).toHaveValue('40.000');
        expect(screen.getByText(/tarifa especial de la reserva: \$40\.000\/noche/i)).toBeInTheDocument();
    });

    it('sin tarifa especial, sigue proponiendo la del tramo', () => {
        render(<ExtendStayDialog open onOpenChange={() => {}} booking={reserva({ specialRateAmount: undefined })} />);

        expect(screen.getByLabelText(/precio por noche/i)).toHaveValue('55.000');
    });
});

describe('editar una reserva que se extendió', () => {
    const extendida = () => reserva({ status: 'CHECKED_OUT', checkOutDate: new Date(2026, 11, 5) });

    it('el total es de las noches originales, y la extendida se ve aparte', () => {
        db.cargos = [nocheExtra(40_000)];
        render(<EditBookingDialog open onOpenChange={() => {}} booking={extendida()} />);

        // Antes: "$20.000 x 2" —los $40.000 de una noche repartidos entre dos—.
        expect(screen.getByText('$40.000 x 1')).toBeInTheDocument();
        expect(screen.getByText(/1 noche agregada con\s+Extender estadía/i)).toBeInTheDocument();
        expect(screen.getByText(/solo el\s+de la noche original/i)).toBeInTheDocument();
    });

    it('el precio a mano es por las noches originales: no vuelve a cobrar la extendida', () => {
        db.cargos = [nocheExtra(40_000)];
        render(<EditBookingDialog open onOpenChange={() => {}} booking={extendida()} />);

        fireEvent.click(screen.getByRole('switch'));

        expect(screen.getByLabelText(/total de la noche original/i)).toHaveValue('40.000');
        expect(screen.getByText(/1 noche · queda en \$40\.000\/noche/)).toBeInTheDocument();
    });

    it('sin noches extendidas, todo sigue igual', () => {
        render(<EditBookingDialog open onOpenChange={() => {}} booking={reserva({ status: 'CHECKED_OUT', checkOutDate: new Date(2026, 11, 5), totalAmount: 80_000 })} />);

        expect(screen.getByText('$40.000 x 2')).toBeInTheDocument();
        expect(screen.queryByText(/Extender estadía/)).not.toBeInTheDocument();
    });
});
