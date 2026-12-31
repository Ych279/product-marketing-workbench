// Cross-workflow transfers carry identifiers only. Resolve them against one
// immutable row, including its current column restrictions, on the server.
import { imageSize } from 'image-size';
import { catalogRow, catalogImage } from './catalog.mjs';

function requireSubset(ids, items, limit) {
  if (!Array.isArray(ids) || ids.length > limit || new Set(ids).size !== ids.length ||
      ids.some(id => typeof id !== 'string' || !items.some(item => item.id === id))) {
    throw new Error('所选字段或配图已变化，请返回产品资料中心重新选择。');
  }
  return items.filter(item => ids.includes(item.id));
}

export function selectedProduct(rootDir, ref) {
  const { outputId, catalogId, rowId } = ref;
  const origin = { outputId, catalogId, rowId };
  const { row, fields, pictures } = catalogRow(rootDir, origin);
  const values = requireSubset(ref.fields, fields, 256);
  const selected = requireSubset(ref.pictures, pictures, 18);
  if (!values.length && !selected.length) throw new Error('请勾选需要的产品字段或图片。');
  if (selected.reduce((sum, item) => sum + item.size, 0) > 48 * 1024 * 1024) {
    throw new Error('单次取用图片合计不能超过 48 MiB，请减少勾选。');
  }
  return { origin, sheet: row.sheet, row: row.rowNumber, fields: values, pictures: selected };
}

export function productPhoto(rootDir, product, item) {
  const { image: bytes } = catalogImage(rootDir, { ...product.origin, columnId: item.id });
  const { width, height, type } = imageSize(bytes);
  if (!['jpg','png','webp','gif'].includes(type) || !width || !height || width * height > 32000000) {
    throw new Error('当前配图格式或尺寸不支持，请取消该图后重试。');
  }
  return { width, height, ext: type, bytes };
}

export function productSheet(rootDir, product) {
  if (!product.fields.length) throw new Error('请至少选择一个产品字段，便于核对图片归属。');
  const { fields, sheet, row } = product;
  return {
    sheet, sheets: [sheet], warnings: [],
    rows: [{ row: row - 1, cells: fields.map(f => f.name) }, { row, cells: fields.map(f => f.value) }],
    images: product.pictures.map((item, i) => ({
      ...productPhoto(rootDir, product, item), row, column: Number(/c(\d+)$/.exec(item.id)?.[1]) || i + 1,
    })),
  };
}
