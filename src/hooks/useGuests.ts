
import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/lib/supabase';
import { mapGuest } from '@/lib/mappers';
import { fetchAll } from '@/lib/fetchAll';

export const useGuests = () => {
    return useQuery({
        queryKey: ['guests'],
        queryFn: async () => {
            // De a páginas: ver lib/fetchAll. Pasada la fila 1000, Supabase corta en silencio.
            const data = await fetchAll((desde, hasta) =>
                supabase.from('guests').select('*').order('id').range(desde, hasta)
            );

            return data.map(mapGuest);
        },
        staleTime: 2 * 60 * 1000,
    });
};
