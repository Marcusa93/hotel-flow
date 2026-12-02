
import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/lib/supabase';
import { mapBooking } from '@/lib/mappers';
import { fetchAll } from '@/lib/fetchAll';

export const useBookings = () => {
    return useQuery({
        queryKey: ['bookings'],
        queryFn: async () => {
            // De a páginas: ver lib/fetchAll. Pasada la fila 1000, Supabase corta en silencio.
            const data = await fetchAll((desde, hasta) =>
                supabase.from('bookings').select('*').order('id').range(desde, hasta)
            );

            return data.map(mapBooking);
        },
        staleTime: 2 * 60 * 1000,
    });
};
