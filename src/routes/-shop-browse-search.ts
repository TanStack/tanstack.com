import * as v from 'valibot'

export const shopSortSearchSchema = v.picklist([
  'BEST_SELLING',
  'CREATED_AT:rev',
  'PRICE',
  'PRICE:rev',
  'TITLE',
])

export const shopBrowseSearchSchema = v.object({
  sort: v.optional(shopSortSearchSchema),
  type: v.optional(v.string()),
  product: v.optional(v.string()),
})
