// Чистые функции без доступа к базе: используются и сайтом, и сервером
// Товары в закрытой задаче: отмеченные в таблице товаров, иначе «кол-во моделей»,
// иначе число из описания категории старой таблицы («7 товаров (фасады)»)
export function productsOf(t, productMap, productTypeIds) {
  if (t.status !== 'done') return 0
  const marked = productMap.get(t.id)
  if (marked) return marked
  if (!productTypeIds.has(t.type_id)) return 0
  if (t.models_count) return t.models_count
  const m = String(t.category || '').match(/(\d{1,4})\s*(товар|модел|шт|позиц|sku|ед)/i)
  if (m) return Number(m[1])
  return 0
}

export const DAY = 864e5
