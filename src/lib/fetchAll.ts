/**
 * Trae una tabla entera, de a páginas.
 *
 * Supabase devuelve como mucho 1000 filas por consulta (el `max_rows` de
 * PostgREST) y lo hace sin avisar: no hay error, la respuesta simplemente viene
 * cortada. Las pantallas que traían tablas enteras con un `select('*')` a secas
 * funcionaron hasta que la tabla pasó las 1000 filas. El 2 de diciembre de 2026
 * pasó con las reservas: recepción cargaba una reserva, el sistema confirmaba,
 * llegaba la notificación, y la reserva no aparecía en ningún lado, porque sin
 * ORDER BY la base devolvía las mil más viejas y las nuevas quedaban afuera.
 *
 * Dos cosas que importan:
 *
 * - La consulta tiene que tener un orden con desempate único (el `id`). Sin eso,
 *   el orden entre páginas no está garantizado y una fila puede aparecer en dos
 *   páginas o en ninguna.
 * - Avanza por lo que efectivamente vino y para recién en una página vacía. Si
 *   el tope del servidor fuera menor que el tamaño de página pedido, avanzar de
 *   a PAGINA salteaba filas; parar cuando la página "viene incompleta" cortaba
 *   antes de tiempo. Cuesta una consulta extra al final, y es la que garantiza
 *   que no falte nada.
 *
 * Recibe una función que arma la consulta y no la consulta armada: el builder
 * de Supabase se ejecuta una sola vez, así que cada página necesita uno nuevo.
 */
const PAGINA = 1000;

type Pagina<T> = PromiseLike<{ data: T[] | null; error: unknown }>;

export async function fetchAll<T>(consulta: (desde: number, hasta: number) => Pagina<T>): Promise<T[]> {
  const filas: T[] = [];
  let desde = 0;

  for (;;) {
    const { data, error } = await consulta(desde, desde + PAGINA - 1);
    if (error) throw error;

    const pagina = data ?? [];
    if (pagina.length === 0) return filas;

    filas.push(...pagina);
    desde += pagina.length;
  }
}
