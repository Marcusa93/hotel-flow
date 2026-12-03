import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { ReservationDetailsDrawer } from '@/components/reservations/ReservationDetailsDrawer';
import { buildBookingAccount } from '@/lib/bookingAccount';
import type { Booking, Guest } from '@/types/hotel';

// El 3/12 el dueño mandó dos capturas de este panel. Quinteros, media estadía
// en la 404, ya pagada por QR a las 9: "2 Noches" y "Pendiente". Senones, una
// noche en la 304, $55.000 cobrados $49.500 en efectivo con el 10%: "2 Noches".
// El "2 Noches" estaba escrito a mano y el estado salía de si la reserva ya
// había hecho el check-out, no de los pagos.

vi.mock('@/hooks/useHotelSettings', () => ({
    useHotelSettings: () => ({
        data: { checkInTime: '14:00', checkOutTime: '11:00', halfDayCheckInTime: '10:00', halfDayCheckOutTime: '18:00' },
    }),
}));

const reserva = (over: Partial<Booking>): Booking => ({
    id: '3a9e2632-66e9-4d27-a5ec-6dd05d591dd9',
    guestId: 'g-1',
    roomId: 'r-1',
    status: 'CHECKED_IN',
    adults: 2,
    children: 0,
    ...over,
} as Booking);

const huesped = { id: 'g-1', fullName: 'QUINTEROS CAMILA' } as Guest;

const abrir = (booking: Booking, pagos: Array<{ amount: number; status: string; discountAmount?: number }> = []) =>
    render(
        <MemoryRouter>
            <ReservationDetailsDrawer
                isOpen
                onClose={() => {}}
                booking={booking}
                guest={huesped}
                account={buildBookingAccount({ booking, payments: pagos })}
            />
        </MemoryRouter>,
    );

describe('el panel de la reserva', () => {
    it('una media estadía pagada dice media estadía y pagado', () => {
        abrir(
            reserva({
                isHalfDay: true,
                checkInDate: new Date(2026, 11, 3),
                checkOutDate: new Date(2026, 11, 3),
                totalAmount: 40_000,
            }),
            [{ amount: 40_000, status: 'PAID' }],
        );

        expect(screen.getByText('Media estadía')).toBeInTheDocument();
        expect(screen.queryByText(/noches/i)).not.toBeInTheDocument();
        expect(screen.getByText('Pagado')).toBeInTheDocument();
        expect(screen.queryByText('Pendiente')).not.toBeInTheDocument();
        // El horario de la media estadía, no el de una noche: entraba 14:00 y salía 11:00 del mismo día.
        expect(screen.getByText('10:00')).toBeInTheDocument();
        expect(screen.getByText('18:00')).toBeInTheDocument();
    });

    it('una noche es una noche, y el descuento del efectivo se ve', () => {
        abrir(
            reserva({
                status: 'CHECKED_OUT',
                adults: 1,
                checkInDate: new Date(2026, 11, 2),
                checkOutDate: new Date(2026, 11, 3),
                totalAmount: 55_000,
            }),
            [{ amount: 49_500, discountAmount: 5_500, status: 'PAID' }],
        );

        expect(screen.getByText('1 noche')).toBeInTheDocument();
        expect(screen.getByText('Pagado')).toBeInTheDocument();
        expect(screen.getByText('Descuento al cobrar')).toBeInTheDocument();
        expect(screen.getByText('$5.500')).toBeInTheDocument();
        expect(screen.getByText(/1 adulto,/)).toBeInTheDocument();
    });

    it('si no pagó, dice cuánto falta', () => {
        abrir(reserva({
            checkInDate: new Date(2026, 11, 3),
            checkOutDate: new Date(2026, 11, 5),
            totalAmount: 110_000,
        }));

        expect(screen.getByText('2 noches')).toBeInTheDocument();
        expect(screen.getByText('Falta cobrar')).toBeInTheDocument();
        expect(screen.getByText('Pendiente')).toBeInTheDocument();
    });

    it('con una seña, es pago parcial y el número es lo que falta', () => {
        abrir(
            reserva({
                checkInDate: new Date(2026, 11, 3),
                checkOutDate: new Date(2026, 11, 5),
                totalAmount: 110_000,
            }),
            [{ amount: 30_000, status: 'PAID' }],
        );

        expect(screen.getByText('Pago parcial')).toBeInTheDocument();
        expect(screen.getByText('$80.000')).toBeInTheDocument();
    });

    it('un cobro reembolsado no cuenta como pagado', () => {
        abrir(
            reserva({
                checkInDate: new Date(2026, 11, 3),
                checkOutDate: new Date(2026, 11, 4),
                totalAmount: 55_000,
            }),
            [{ amount: 55_000, status: 'REFUNDED' }],
        );

        expect(screen.getByText('Pendiente')).toBeInTheDocument();
    });

    it('una cancelada no aparece debiendo', () => {
        abrir(reserva({
            status: 'CANCELLED',
            checkInDate: new Date(2026, 11, 2),
            checkOutDate: new Date(2026, 11, 2),
            isHalfDay: true,
            totalAmount: 40_000,
        }));

        expect(screen.queryByText('Falta cobrar')).not.toBeInTheDocument();
        expect(screen.getByText('Sin cobrar')).toBeInTheDocument();
    });
});
