import { describe, it, expect, vi } from 'vitest';
import { fetchAll } from '@/lib/fetchAll';

// El 2 de diciembre de 2026 la tabla de reservas pasó las 1000 filas y las
// reservas nuevas dejaron de aparecer: Supabase corta cada respuesta en 1000 sin
// avisar. Acá se prueba que fetchAll traiga todo, que no se saltee ni repita
// filas, y que no dependa de cuál sea el tope del servidor.

/** Una "tabla" de n filas que responde rangos como PostgREST, con un tope. */
function tabla(n: number, tope = 1000) {
    const filas = Array.from({ length: n }, (_, i) => ({ id: i }));
    const pedidos: Array<[number, number]> = [];
    const consulta = vi.fn(async (desde: number, hasta: number) => {
        pedidos.push([desde, hasta]);
        const fin = Math.min(hasta + 1, desde + tope);
        return { data: filas.slice(desde, fin), error: null };
    });
    return { consulta, pedidos };
}

describe('fetchAll', () => {
    it('trae todo aunque la tabla pase las 1000 filas', async () => {
        const { consulta } = tabla(1037);
        const filas = await fetchAll(consulta);

        expect(filas).toHaveLength(1037);
        expect(filas[1036]).toEqual({ id: 1036 });
    });

    it('no repite ni saltea filas entre páginas', async () => {
        const { consulta } = tabla(2500);
        const ids = (await fetchAll(consulta)).map((f) => f.id);

        expect(new Set(ids).size).toBe(2500);
        expect(ids).toEqual(Array.from({ length: 2500 }, (_, i) => i));
    });

    it('si el servidor corta en menos de lo pedido, igual trae todo', async () => {
        // El tope de PostgREST es configurable. Con uno de 500, avanzar de a 1000
        // salteaba la mitad, y parar en la primera página "incompleta" cortaba ahí.
        const { consulta, pedidos } = tabla(1300, 500);
        const filas = await fetchAll(consulta);

        expect(filas).toHaveLength(1300);
        expect(pedidos.map(([desde]) => desde)).toEqual([0, 500, 1000, 1300]);
    });

    it('una tabla chica cuesta dos consultas: la de los datos y la vacía', async () => {
        const { consulta } = tabla(12);
        await fetchAll(consulta);

        expect(consulta).toHaveBeenCalledTimes(2);
    });

    it('una tabla vacía no se cuelga', async () => {
        const { consulta } = tabla(0);
        expect(await fetchAll(consulta)).toEqual([]);
    });

    it('si una página falla, falla todo: mejor que mostrar datos a medias', async () => {
        const consulta = vi.fn()
            .mockResolvedValueOnce({ data: Array.from({ length: 1000 }, (_, i) => ({ id: i })), error: null })
            .mockResolvedValueOnce({ data: null, error: new Error('se cortó la conexión') });

        await expect(fetchAll(consulta)).rejects.toThrow('se cortó la conexión');
    });
});
