import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, renderHook } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import type { BookingCharge, BookingWithDetails, Room, RoomType } from '@/types/hotel';

// 13/12, tres reservas en un mediodía. En la 604 y la 302 recepción agregó media
// estadía: la plata entró al total pero la marca nunca llegó a la base, así que
// la ficha seguía diciendo "N noches" con $40.000 de más y nada explicaba de
// dónde salían. En la 602 —dos noches a $55.000, extendida una— "Acortar
// estadía" repartió los $110.000 entre las tres noches y dejó la reserva en
// $73.334, con el cargo de la noche agregada todavía arriba.

const db = vi.hoisted(() => ({
    cargos: [] as BookingCharge[],
    updateBooking: vi.fn(),
    borrarCargo: vi.fn(),
    corregirCargo: vi.fn(),
    // Lo que el hook de reservas le manda a la base.
    enviado: [] as Record<string, unknown>[],
}));

vi.mock('@/hooks/domain/useBookingOperations', () => ({
    useBookingOperations: () => ({ updateBooking: db.updateBooking }),
}));
vi.mock('@/hooks/useBookingCharges', () => ({ useBookingCharges: () => ({ data: db.cargos }) }));
vi.mock('@/hooks/useDeleteBookingCharge', () => ({
    useDeleteBookingCharge: () => ({ mutateAsync: db.borrarCargo }),
}));
vi.mock('@/hooks/useUpdateBookingCharge', () => ({
    useUpdateBookingCharge: () => ({ mutateAsync: db.corregirCargo }),
}));
vi.mock('@/lib/supabase', () => {
    const fila = { id: 'b-1' };
    const consulta = {
        update: (row: Record<string, unknown>) => { db.enviado.push(row); return consulta; },
        eq: () => consulta,
        select: () => consulta,
        single: async () => ({ data: fila, error: null }),
    };
    return { supabase: { from: () => consulta } };
});
vi.mock('@/hooks/useCreateAuditLog', () => ({ logAuditEvent: vi.fn() }));
vi.mock('@/hooks/useCreateNotification', () => ({ createNotificationIfEnabled: vi.fn() }));

import { ShortenStayDialog } from '@/components/bookings/ShortenStayDialog';
import { useUpdateBooking } from '@/hooks/useUpdateBooking';

const doble: RoomType = { id: 'rt-doble', name: 'Doble', basePrice: 55_000, maxGuests: 2 };
const hab602 = { id: 'r-602', roomNumber: '602', roomTypeId: 'rt-doble', floor: 6, status: 'OCCUPIED' } as Room;

const reserva = (over: Partial<BookingWithDetails> = {}): BookingWithDetails => ({
    id: 'ad211b27-a60e-4fef-bf15-4de78713fd1c',
    guestId: 'g-1',
    roomId: 'r-602',
    status: 'CHECKED_IN',
    adults: 1,
    children: 0,
    checkInDate: new Date(2026, 11, 11),
    checkOutDate: new Date(2026, 11, 14),
    totalAmount: 110_000,
    guest: { id: 'g-1', fullName: 'PEREZ JUAN' },
    room: hab602,
    roomType: doble,
    payments: [],
    ...over,
} as BookingWithDetails);

const nocheAgregada = (id: string, amount: number, desde: number, creado: Date): BookingCharge => ({
    id,
    bookingId: 'ad211b27-a60e-4fef-bf15-4de78713fd1c',
    category: 'ALOJAMIENTO',
    description: `1 noche adicional (${desde} dic → ${desde + 1} dic)`,
    amount,
    quantity: 1,
    createdAt: creado,
});

const acortar = () => fireEvent.click(screen.getByRole('button', { name: /^acortar estadía$/i }));

beforeEach(() => {
    // Solo la fecha: "hoy" es el 13, que es el día que propone como salida.
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 11, 13, 14, 0));
    db.cargos = [];
    db.enviado = [];
    db.updateBooking.mockReset().mockResolvedValue(undefined);
    db.borrarCargo.mockReset().mockResolvedValue(undefined);
    db.corregirCargo.mockReset().mockResolvedValue(undefined);
});

afterEach(() => { vi.useRealTimers(); });

describe('acortar una estadía que se había extendido', () => {
    it('saca la noche agregada y deja el total de las originales', async () => {
        db.cargos = [nocheAgregada('c-602', 55_000, 13, new Date(2026, 11, 13, 11, 51))];
        render(<ShortenStayDialog open onOpenChange={() => {}} booking={reserva()} />);

        // Antes: "$36.667/noche", los $110.000 repartidos entre tres.
        expect(screen.getByLabelText(/precio por noche/i)).toHaveValue('55.000');
        expect(screen.getByText('Nuevo total del alojamiento').nextSibling).toHaveTextContent('$110.000');

        acortar();

        await waitFor(() => expect(db.borrarCargo).toHaveBeenCalledWith({ chargeId: 'c-602', bookingId: 'ad211b27-a60e-4fef-bf15-4de78713fd1c' }));
        expect(db.updateBooking).toHaveBeenCalledWith('ad211b27-a60e-4fef-bf15-4de78713fd1c', {
            checkOutDate: new Date(2026, 11, 13),
            totalAmount: 110_000,
            halfDayAdd: false,
        });
    });

    it('con varias noches agregadas, saca la última y deja las otras', async () => {
        // Como la 604: dos noches de reserva y tres agregadas de a una.
        db.cargos = [
            nocheAgregada('c-10', 80_000, 10, new Date(2026, 11, 10, 15)),
            nocheAgregada('c-11', 80_000, 11, new Date(2026, 11, 11, 11)),
            nocheAgregada('c-12', 80_000, 12, new Date(2026, 11, 12, 11)),
        ];
        render(
            <ShortenStayDialog
                open
                onOpenChange={() => {}}
                booking={reserva({ adults: 2, checkInDate: new Date(2026, 11, 8), checkOutDate: new Date(2026, 11, 13), totalAmount: 160_000 })}
            />,
        );

        // Hoy es el 13 y es la salida: propone el 12, una noche menos.
        acortar();

        await waitFor(() => expect(db.borrarCargo).toHaveBeenCalledTimes(1));
        expect(db.borrarCargo).toHaveBeenCalledWith({ chargeId: 'c-12', bookingId: 'ad211b27-a60e-4fef-bf15-4de78713fd1c' });
        expect(db.updateBooking).toHaveBeenCalledWith('ad211b27-a60e-4fef-bf15-4de78713fd1c', expect.objectContaining({ totalAmount: 160_000 }));
    });

    it('si se va al mediodía, suma la media estadía y la marca', async () => {
        db.cargos = [nocheAgregada('c-602', 55_000, 13, new Date(2026, 11, 13, 11, 51))];
        render(<ShortenStayDialog open onOpenChange={() => {}} booking={reserva()} />);

        fireEvent.click(screen.getByRole('checkbox', { name: /cobrar media estadía/i }));
        acortar();

        await waitFor(() => expect(db.updateBooking).toHaveBeenCalledWith('ad211b27-a60e-4fef-bf15-4de78713fd1c', {
            checkOutDate: new Date(2026, 11, 13),
            totalAmount: 137_500,
            halfDayAdd: true,
        }));
    });
});

describe('acortar una estadía sin extender', () => {
    it('sigue cobrando las noches que quedan al precio pactado', async () => {
        render(<ShortenStayDialog open onOpenChange={() => {}} booking={reserva({ totalAmount: 165_000 })} />);

        expect(screen.getByLabelText(/precio por noche/i)).toHaveValue('55.000');
        acortar();

        await waitFor(() => expect(db.updateBooking).toHaveBeenCalledWith('ad211b27-a60e-4fef-bf15-4de78713fd1c', {
            checkOutDate: new Date(2026, 11, 13),
            totalAmount: 110_000,
            halfDayAdd: false,
        }));
        expect(db.borrarCargo).not.toHaveBeenCalled();
    });
});

describe('la marca de estadía y media', () => {
    it('llega a la base', async () => {
        const client = new QueryClient();
        const wrapper = ({ children }: { children: ReactNode }) => (
            <QueryClientProvider client={client}>{children}</QueryClientProvider>
        );
        const { result } = renderHook(() => useUpdateBooking(), { wrapper });

        await result.current.mutateAsync({ id: 'b-1', halfDayAdd: true, totalAmount: 200_000 });

        expect(db.enviado).toEqual([{ half_day_add: true, total_amount: 200_000 }]);
    });
});
