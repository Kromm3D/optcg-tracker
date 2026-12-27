/** Máximo de filas por respuesta (`max_rows` en supabase/config.toml). */
const PAGE = 1000;

export type Row = Record<string, any>;

/** Lee todas las páginas (la consulta necesita un orden estable). Una respuesta
 *  cortada haría pasar por borrado (o por vacío) algo que sigue en el
 *  servidor. */
export async function fetchAll(
  page: (from: number, to: number) => PromiseLike<{ data: Row[] | null; error: unknown }>,
): Promise<Row[]> {
  const out: Row[] = [];
  for (;;) {
    const { data, error } = await page(out.length, out.length + PAGE - 1);
    if (error) throw error;
    if (!data?.length) return out;
    out.push(...data);
    if (data.length < PAGE) return out;
  }
}
