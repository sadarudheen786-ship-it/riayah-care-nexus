/** Supabase answers with at most 1,000 rows: this asks again until all of them are here. */

type Row = Record<string, unknown>;
const PAGE = 1000;

export async function allRows(
  page: (from: number, to: number) => PromiseLike<{ data: unknown; error: unknown }>,
): Promise<Row[]> {
  const found: Row[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await page(from, from + PAGE - 1);
    if (error) throw error;
    const rows = (data ?? []) as Row[];
    found.push(...rows);
    if (rows.length < PAGE) return found;
  }
}
