import { describe, it, expect, vi, beforeEach } from 'vitest';

// Entre el 2/11 y el 2/12 se crearon 7.659 alertas de limpieza para 111 avisos
// distintos: "Hab 202 sucia — check-in hoy" se creó 93 veces el 21/11, una cada
// 10 minutos, cada una con un push al teléfono de limpieza. Recepción corre los
// chequeos, pero la base no le muestra las notificaciones de limpieza, así que
// al buscar si la alerta ya existía nunca la encontraba.
//
// La tabla falsa de acá aplica la misma regla que la base (cada rol ve sólo lo
// dirigido a su rol), que es justamente lo que el error necesitaba para pasar.

type Fila = Record<string, unknown> & { metadata?: Record<string, unknown>; target_roles: string[] };

const db = vi.hoisted(() => ({
    rol: 'reception' as string,
    filas: [] as Fila[],
    falla: null as null | 'select' | 'insert',
    consultas: [] as Array<Array<[string, string, unknown]>>,
    invoke: null as unknown as ReturnType<typeof vi.fn>,
}));

vi.mock('@/lib/supabase', () => {
    const valor = (fila: Fila, col: string) =>
        col.startsWith('metadata->>') ? fila.metadata?.[col.slice('metadata->>'.length)] : fila[col];

    const from = () => {
        const filtros: Array<[string, string, unknown]> = [];
        const q = {
            select: () => q,
            eq: (col: string, v: unknown) => { filtros.push(['eq', col, v]); return q; },
            gte: (col: string, v: unknown) => { filtros.push(['gte', col, v]); return q; },
            limit: (n: number) => {
                db.consultas.push(filtros);
                if (db.falla === 'select') return Promise.resolve({ data: null, error: new Error('sin red') });
                const visibles = db.filas.filter((f) => f.target_roles.includes(db.rol));
                const data = visibles
                    .filter((f) => filtros.every(([op, col, v]) =>
                        op === 'eq' ? valor(f, col) === v : String(valor(f, col)) >= String(v)))
                    .slice(0, n)
                    .map((f) => ({ id: f.id }));
                return Promise.resolve({ data, error: null });
            },
            insert: (fila: Fila) => {
                if (db.falla === 'insert') return Promise.resolve({ error: new Error('rechazado') });
                db.filas.push({ ...fila, id: `n-${db.filas.length + 1}`, created_at: new Date().toISOString() });
                return Promise.resolve({ error: null });
            },
        };
        return q;
    };

    db.invoke = vi.fn().mockResolvedValue({ data: { sent: 1, total: 1 }, error: null });
    return { supabase: { from, functions: { invoke: (...a: unknown[]) => db.invoke(...a) } } };
});
vi.mock('@/context/AuthContext', () => ({ useAuth: () => ({}) }));
vi.mock('@/context/AppRoleContext', () => ({ useAppRole: () => ({}) }));

import { createAlertIfNew, autoAlertTargets } from '@/hooks/useProactiveAlerts';

const habSucia = () => createAlertIfNew(
    'housekeeping',
    '[AUTO] Hab 202 sucia — check-in hoy',
    'La habitación 202 está sucia y Ana tiene check-in programado para hoy.',
    'warning',
    { roomNumber: '202' },
    'dirty-checkin-room-202-2026-12-02',
);

beforeEach(() => {
    db.rol = 'reception';
    db.filas = [];
    db.falla = null;
    db.consultas = [];
    db.invoke.mockClear();
});

describe('alertas automáticas: una por día', () => {
    it('recepción no repite la alerta de limpieza en cada vuelta', async () => {
        for (let vuelta = 0; vuelta < 6; vuelta++) await habSucia(); // una hora con la app abierta

        expect(db.filas).toHaveLength(1);
        expect(db.invoke).toHaveBeenCalledOnce();
    });

    it('el admin tampoco la repite si ya la creó recepción', async () => {
        await habSucia();
        db.rol = 'admin';
        await habSucia();

        expect(db.filas).toHaveLength(1);
    });

    it('un título que cambia en el día no cuenta como alerta nueva', async () => {
        const cuello = (sucias: number) => createAlertIfNew(
            'housekeeping',
            `[AUTO] ${sucias} habitaciones sucias con 3 check-ins hoy`,
            '…',
            'warning',
            {},
            'dirty-bottleneck-2026-12-02',
        );
        await cuello(5);
        await cuello(4);
        await cuello(6);

        expect(db.filas).toHaveLength(1);
    });

    it('busca desde la medianoche local, con zona horaria', async () => {
        await habSucia();
        const [, , desde] = db.consultas[0].find(([op]) => op === 'gte')!;

        // Sin zona, la base leía "…T00:00:00" en UTC: las 21 del día anterior.
        expect(desde).toMatch(/Z$/);
        const medianoche = new Date();
        medianoche.setHours(0, 0, 0, 0);
        expect(new Date(desde as string).getTime()).toBe(medianoche.getTime());
    });
});

describe('a quién le llega', () => {
    it('la de limpieza: a limpieza, al admin y a recepción', () => {
        expect(autoAlertTargets('housekeeping')).toEqual(expect.arrayContaining(['admin', 'housekeeping', 'reception']));
    });

    it('las de recepción no se le copian a limpieza', () => {
        expect(autoAlertTargets('payment')).not.toContain('housekeeping');
        expect(autoAlertTargets('checkin')).not.toContain('housekeeping');
    });

    it('el push sigue yendo sólo a los de la categoría', async () => {
        await habSucia();
        const { body } = db.invoke.mock.calls[0][1];

        expect(body.targetRoles).toEqual(['admin', 'housekeeping']);
    });
});

describe('si la base no responde', () => {
    it('sin poder verificar, no crea a ciegas', async () => {
        db.falla = 'select';
        await habSucia();

        expect(db.filas).toHaveLength(0);
        expect(db.invoke).not.toHaveBeenCalled();
    });

    it('si no se guardó, no manda push', async () => {
        db.falla = 'insert';
        await habSucia();

        expect(db.invoke).not.toHaveBeenCalled();
    });
});
