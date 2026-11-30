// Kategori dan satuan mengikuti katalog referensi Toko Santri Nonongan
// (tokosantrinonongan.com/katalog, data 29 Sep 2026). Katalog hanya referensi
// nama, kategori, satuan, dan harga jual eceran — bukan stok Gading/Palur.

export const productUnits = [
  'PCS',
  'PACK',
  'PAK',
  'ROLL',
  'ROL',
  'BAL',
  'KOLI',
  'LBR',
  '1/2 LBR',
  'MTR',
  'KG',
  'KRG',
  'DUS',
  'GROSS',
  'GALLON',
] as const

export type ProductUnit = (typeof productUnits)[number]

/** Kunci nama untuk mencegah duplikasi akibat beda kapitalisasi/spasi. */
export const normalizeName = (value: string) => value.toLowerCase().replace(/\s+/g, ' ').trim()

/** Sinonim sehari-hari: "spon ati" = "busa ati". */
export const applySynonyms = (value: string) =>
  value
    .toLowerCase()
    .replace(/\bspons?\s*ati\b/g, 'busa ati')
    .replace(/(\d)\s*(kilo|kilogram)\b/g, '$1 kg')
    .replace(/(\d)\s*(mili|milimeter)\b/g, '$1 mm')
    .replace(/(\d)\s*(senti|centi|sentimeter|centimeter)\b/g, '$1 cm')
    .replace(/(\d)\s*(meter|mtr)\b/g, '$1 m')

/**
 * Pecah teks menjadi token pencarian (huruf kecil, tanpa tanda baca).
 * Satuan yang menempel pada angka dipisah: "9mm" → "9 mm", "2.5kg" → "2.5 kg",
 * "70x200" → "70 x 200". Kode barang tetap utuh: "L20", "KW1", "D300" tidak
 * dipecah, supaya "Ban L20" tidak ikut cocok dengan "Ban L25 F 20".
 */
export const searchTokens = (value: string) =>
  applySynonyms(value)
    .replace(/(\d)x(?=\d)/g, '$1 x ')
    // "kw-3" = "kw 3" (nama ACOSYS sering pakai tanda hubung).
    .replace(/([a-z])-(?=\d)|(\d)-(?=[a-z])/g, '$1$2 ')
    .replace(/(\d)(mm|cm|m|kg|gr|g|ml|y|lbr|pcs)\b/g, '$1 $2')
    .replace(/[^a-z0-9/.,\s-]/g, ' ')
    .replace(/[,]/g, ' ')
    .split(/[\s]+/)
    .map((token) => token.replace(/^[-.]+|[-.]+$/g, ''))
    .filter(Boolean)

/**
 * Ukuran tebal di kueri ("9mm", "1 cm") dipisah dari token biasa dan dihitung
 * dalam mm, supaya "spon ati 9mm" cocok dengan "Busa Ati 0,9 hitam" (ACOSYS).
 */
function splitSizes(tokens: string[]) {
  const rest: string[] = []
  const sizes: number[] = []
  for (let i = 0; i < tokens.length; i++) {
    const unit = tokens[i + 1]
    if (/^\d+(\.\d+)?$/.test(tokens[i]) && (unit === 'mm' || unit === 'cm')) {
      sizes.push(Number(tokens[i]) * (unit === 'cm' ? 10 : 1))
      i++
    } else rest.push(tokens[i])
  }
  return { tokens: rest, sizes }
}

/**
 * Ukuran (mm) yang tertulis di nama barang: "10 mm", "2 cm", atau desimal tanpa
 * satuan seperti "0,9" (cm, kebiasaan ACOSYS untuk busa/spon) = 9 mm.
 */
export function sizesInName(name: string) {
  const sizes: number[] = []
  for (const match of name.toLowerCase().matchAll(/(?<![\d/])(\d+(?:[.,]\d+)?)\s*(mm|cm)?(?![\d/a-z])/g)) {
    const value = Number(match[1].replace(',', '.'))
    if (match[2] === 'mm') sizes.push(value)
    else if (match[2] === 'cm' || /[.,]/.test(match[1])) sizes.push(value * 10)
  }
  return sizes
}

/**
 * Setiap token kueri harus menjadi awalan salah satu kata pada nama barang.
 * "Ban L20" cocok dengan "Ban L20 R 36 Y Merah"; "9" tidak cocok dengan "190".
 */
export function matchesQuery(name: string, query: string | string[]) {
  const { tokens: queryTokens, sizes } = splitSizes(Array.isArray(query) ? query : searchTokens(query))
  if (sizes.length) {
    const own = sizesInName(name)
    if (!sizes.every((size) => own.some((item) => Math.abs(item - size) < 0.01))) return false
  }
  if (!queryTokens.length) return true
  // Pisahkan "A/B", tapi pecahan angka seperti "1/2" tetap utuh.
  const nameTokens = searchTokens(name.replace(/(?<!\d)\/|\/(?!\d)/g, ' / '))
  const joined = normalizeName(name)
  // Angka harus utuh: "1" tidak cocok dengan "1/2" atau "15".
  const fits = (word: string, token: string) =>
    /^\d+$/.test(token)
      ? word === token || (word.startsWith(token) && /^[a-z]/.test(word.slice(token.length)))
      : word.startsWith(token)
  return queryTokens.every(
    (token) =>
      nameTokens.some((word) => fits(word, token)) ||
      (token.includes('/') && joined.includes(token)),
  )
}
