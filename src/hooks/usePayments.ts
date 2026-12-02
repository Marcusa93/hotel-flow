import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/lib/supabase';
import { mapPayment } from '@/lib/mappers';
import { fetchAll } from '@/lib/fetchAll';

export const usePayments = () => {
    return useQuery({
        queryKey: ['payments'],
        queryFn: async () => {
            // De a páginas: ver lib/fetchAll. Ordenado por fecha, el corte de las 1000
            // se llevaba los cobros más viejos: no se notaba en pantalla, pero las
            // deudas de reservas viejas y los cierres anteriores calculaban con
            // plata faltante.
            const data = await fetchAll((desde, hasta) =>
                supabase
                    .from('payments')
                    .select('*')
                    .order('date', { ascending: false })
                    .order('id')
                    .range(desde, hasta)
            );

            return data.map(mapPayment);
        },
        staleTime: 2 * 60 * 1000,
    });
};
