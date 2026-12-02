export function catalogProductScope(connection, scopeIds) {
  const values = [connection.id, connection.generation];
  const clauses = ['product.connection_id = $1', 'product.generation = $2', 'product.active = TRUE'];
  const add = (value) => { values.push(value); return `$${values.length}`; };
  if (scopeIds !== null) {
    const uniqueIds = [...new Set(scopeIds)];
    clauses.push(uniqueIds.length
      ? `product.id IN (${uniqueIds.map(add).join(', ')})`
      : 'FALSE');
  }
  return { values, clauses, add };
}

export function addCatalogSearch(clauses, add, search) {
  if (!search) return;
  const match = add(`%${search.toLocaleLowerCase('uk-UA')}%`);
  clauses.push(`(LOWER(COALESCE(product.sku, '')) LIKE ${match}
    OR LOWER(product.titles::text) LIKE ${match}
    OR product.id IN (SELECT modification.product_id FROM search_horoshop_modifications AS modification
      WHERE modification.connection_id = $1
        AND modification.generation = $2 AND modification.active = TRUE
        AND (LOWER(COALESCE(modification.sku, '')) LIKE ${match}
          OR LOWER(modification.titles::text) LIKE ${match})))`);
}
