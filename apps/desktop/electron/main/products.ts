import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { Prisma, type PrismaClient } from '../../generated/prisma'

const moneySchema = z
  .string()
  .trim()
  .regex(/^\d{1,10}(\.\d{1,2})?$/, 'Saisissez un montant valide avec deux décimales au maximum.')

const productVariantSchema = z.object({
  size: z.string().trim().min(1, 'La taille est obligatoire.').max(40),
  color: z.string().trim().min(1, 'La couleur est obligatoire.').max(40),
  barcode: z.string().trim().max(80).optional().transform((value) => value || null),
  costPrice: moneySchema,
  salePrice: moneySchema.refine((value) => Number(value) > 0, 'Le prix de vente doit être supérieur à zéro.'),
  stockQty: z.number().int().min(0).max(10_000_000),
  minStock: z.number().int().min(0).max(10_000_000),
})

const createProductSchema = z
  .object({
    name: z.string().trim().min(1, 'Le nom du produit est obligatoire.').max(120),
    category: z.string().trim().min(1, 'La catégorie est obligatoire.').max(80),
    brand: z.string().trim().max(80).optional(),
    description: z.string().trim().max(1000).optional(),
    variants: z.array(productVariantSchema).min(1, 'Ajoutez au moins une variante.').max(100),
  })
  .superRefine((product, context) => {
    const combinations = new Set<string>()
    const barcodes = new Set<string>()

    product.variants.forEach((variant, index) => {
      const combination = `${normalizeSearchText(variant.size)}\u0000${normalizeSearchText(variant.color)}`
      if (combinations.has(combination)) {
        context.addIssue({
          code: 'custom',
          message: 'Chaque combinaison de taille et de couleur doit être unique.',
          path: ['variants', index],
        })
      }
      combinations.add(combination)

      if (variant.barcode && barcodes.has(variant.barcode)) {
        context.addIssue({
          code: 'custom',
          message: 'Un même code-barres ne peut pas être utilisé deux fois.',
          path: ['variants', index, 'barcode'],
        })
      }
      if (variant.barcode) barcodes.add(variant.barcode)
    })
  })

export type CreateProductInput = z.input<typeof createProductSchema>

const updateProductSchema = z.object({
  id: z.number().int().positive(),
  name: z.string().trim().min(1).max(120),
  category: z.string().trim().min(1).max(80),
  brand: z.string().trim().max(80).optional(),
  description: z.string().trim().max(1000).optional(),
  active: z.boolean(),
  variants: z.array(productVariantSchema.extend({
    id: z.number().int().positive().optional(),
  })).min(1).max(100),
})

export type UpdateProductInput = z.input<typeof updateProductSchema>

export type ProductVariantView = {
  id: number
  size: string
  color: string
  barcode: string | null
  sku: string
  costPrice: string | null
  salePrice: string
  stockQty: number
  minStock: number
}

export type ProductView = {
  id: number
  name: string
  description: string | null
  category: string
  brand: string | null
  active: boolean
  variants: ProductVariantView[]
}

export class ProductValidationError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ProductValidationError'
  }
}

export function normalizeSearchText(value: string): string {
  return value
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .trim()
}

function toProductView(
  product: {
    id: number
    name: string
    description: string | null
    active: boolean
    category: { name: string }
    brand: { name: string } | null
    variants: {
      id: number
      size: string
      color: string
      barcode: string | null
      sku: string
      costPrice: Prisma.Decimal
      salePrice: Prisma.Decimal
      stockQty: number
      minStock: number
    }[]
  },
  includeCostPrice: boolean,
): ProductView {
  return {
    id: product.id,
    name: product.name,
    description: product.description,
    category: product.category.name,
    brand: product.brand?.name ?? null,
    active: product.active,
    variants: product.variants.map((variant) => ({
      id: variant.id,
      size: variant.size,
      color: variant.color,
      barcode: variant.barcode,
      sku: variant.sku,
      costPrice: includeCostPrice ? variant.costPrice.toFixed(2) : null,
      salePrice: variant.salePrice.toFixed(2),
      stockQty: variant.stockQty,
      minStock: variant.minStock,
    })),
  }
}

function generateInternalEAN13(): string {
  const body = `2${String(Date.now()).slice(-11).padStart(11, '0')}`
  let sum = 0
  for (let index = 0; index < 12; index++) {
    sum += Number(body[index]) * (index % 2 === 0 ? 1 : 3)
  }
  return body + String((10 - (sum % 10)) % 10)
}

export class ProductService {
  private readonly database: PrismaClient

  constructor(database: PrismaClient) {
    this.database = database
  }

  async search(
    query: unknown,
    includeInactive: boolean,
    includeCostPrice: boolean,
  ): Promise<ProductView[]> {
    const parsedQuery = z.string().trim().max(100).safeParse(query)
    if (!parsedQuery.success) {
      throw new ProductValidationError('La recherche ne peut pas dépasser 100 caractères.')
    }

    const normalizedQuery = normalizeSearchText(parsedQuery.data)
    const searchTerms = normalizedQuery.split(/\s+/).filter(Boolean)
    const where: Prisma.ProductWhereInput = {
      deletedAt: null,
      ...(includeInactive ? {} : { active: true }),
      variants: { some: includeInactive ? {} : { active: true } },
      ...(searchTerms.length > 0
        ? {
            AND: searchTerms.map((term) => ({
              OR: [
                { searchKey: { contains: term } },
                { variants: { some: { searchKey: { contains: term } } } },
              ],
            })),
          }
        : {}),
    }

    const products = await this.database.product.findMany({
      where,
      orderBy: { updatedAt: 'desc' },
      take: 500,
      include: {
        category: { select: { name: true } },
        brand: { select: { name: true } },
        variants: {
          where: includeInactive ? {} : { active: true },
          orderBy: [{ size: 'asc' }, { color: 'asc' }],
        },
      },
    })

    return products.map((product) => toProductView(product, includeCostPrice))
  }

  async create(input: unknown, actorId: number): Promise<ProductView> {
    const parsed = createProductSchema.safeParse(input)
    if (!parsed.success) {
      throw new ProductValidationError(
        parsed.error.issues[0]?.message ?? 'Les informations du produit sont invalides.',
      )
    }

    const data = parsed.data
    const categoryName = data.category
    const categoryKey = normalizeSearchText(categoryName)
    const brandName = data.brand?.trim() || null
    const brandKey = brandName ? normalizeSearchText(brandName) : null
    const productSearchKey = normalizeSearchText(
      [data.name, data.description, categoryName, brandName].filter(Boolean).join(' '),
    )

    return this.database.$transaction(async (transaction) => {
      const category = await transaction.category.upsert({
        where: { normalizedName: categoryKey },
        create: { name: categoryName, normalizedName: categoryKey },
        update: {},
        select: { id: true },
      })

      const brand = brandName && brandKey
        ? await transaction.brand.upsert({
            where: { normalizedName: brandKey },
            create: { name: brandName, normalizedName: brandKey },
            update: {},
            select: { id: true },
          })
        : null

      const product = await transaction.product.create({
        data: {
          name: data.name,
          description: data.description || null,
          searchKey: productSearchKey,
          categoryId: category.id,
          brandId: brand?.id ?? null,
        },
        select: { id: true, name: true },
      })

      for (const variant of data.variants) {
        const temporarySku = `TMP-${randomUUID()}`
        const createdVariant = await transaction.productVariant.create({
          data: {
            productId: product.id,
            size: variant.size,
            color: variant.color,
            barcode: variant.barcode,
            sku: temporarySku,
            searchKey: normalizeSearchText(
              [temporarySku, variant.barcode, variant.size, variant.color].filter(Boolean).join(' '),
            ),
            costPrice: variant.costPrice,
            salePrice: variant.salePrice,
            stockQty: variant.stockQty,
            minStock: variant.minStock,
          },
          select: { id: true },
        })
        const sku = `LCL-${String(createdVariant.id).padStart(6, '0')}`
        await transaction.productVariant.update({
          where: { id: createdVariant.id },
          data: {
            sku,
            searchKey: normalizeSearchText(
              [sku, variant.barcode, variant.size, variant.color].filter(Boolean).join(' '),
            ),
          },
        })
        if (variant.stockQty > 0) {
          await transaction.stockMovement.create({
            data: {
              variantId: createdVariant.id,
              userId: actorId,
              type: 'INITIAL_STOCK',
              quantity: variant.stockQty,
              beforeQty: 0,
              afterQty: variant.stockQty,
              referenceType: 'PRODUCT',
              referenceId: product.id,
              note: 'Stock initial à la création du produit',
            },
          })
        }
      }

      await transaction.auditLog.create({
        data: {
          userId: actorId,
          action: 'PRODUCT_CREATED',
          entity: 'product',
          entityId: product.id,
          details: JSON.stringify({ name: product.name, variantCount: data.variants.length }),
        },
      })

      const created = await transaction.product.findUniqueOrThrow({
        where: { id: product.id },
        include: {
          category: { select: { name: true } },
          brand: { select: { name: true } },
          variants: { orderBy: [{ size: 'asc' }, { color: 'asc' }] },
        },
      })
      return toProductView(created, true)
    })
  }

  async update(input: unknown, actorId: number): Promise<ProductView> {
    const parsed = updateProductSchema.safeParse(input)
    if (!parsed.success) {
      throw new ProductValidationError(
        parsed.error.issues[0]?.message ?? 'Les informations de modification sont invalides.',
      )
    }
    const data = parsed.data
    return this.database.$transaction(async (transaction) => {
      const categoryKey = normalizeSearchText(data.category)
      const brandKey = data.brand ? normalizeSearchText(data.brand) : null
      const category = await transaction.category.upsert({
        where: { normalizedName: categoryKey },
        create: { name: data.category, normalizedName: categoryKey },
        update: {},
        select: { id: true },
      })
      const brand = data.brand && brandKey
        ? await transaction.brand.upsert({
            where: { normalizedName: brandKey },
            create: { name: data.brand, normalizedName: brandKey },
            update: {},
            select: { id: true },
          })
        : null

      const before = await transaction.product.findUniqueOrThrow({
        where: { id: data.id },
        include: { variants: true },
      })
      await transaction.product.update({
        where: { id: data.id },
        data: {
          name: data.name,
          description: data.description || null,
          categoryId: category.id,
          brandId: brand?.id ?? null,
          active: data.active,
          searchKey: normalizeSearchText([data.name, data.description, data.category, data.brand].filter(Boolean).join(' ')),
        },
      })

      for (const variant of data.variants) {
        if (variant.id) {
          const existing = before.variants.find((item) => item.id === variant.id)
          if (!existing) throw new ProductValidationError('Une variante du produit est introuvable.')
          const oldCost = existing.costPrice
          const oldSale = existing.salePrice
          await transaction.productVariant.update({
            where: { id: variant.id },
            data: {
              size: variant.size,
              color: variant.color,
              barcode: variant.barcode,
              costPrice: variant.costPrice,
              salePrice: variant.salePrice,
              stockQty: variant.stockQty,
              minStock: variant.minStock,
              searchKey: normalizeSearchText([existing.sku, variant.barcode, variant.size, variant.color].filter(Boolean).join(' ')),
            },
          })
          if (!oldCost.equals(new Prisma.Decimal(variant.costPrice)) ||
              !oldSale.equals(new Prisma.Decimal(variant.salePrice))) {
            await transaction.priceHistory.create({
              data: {
                variantId: variant.id,
                userId: actorId,
                oldCost,
                newCost: new Prisma.Decimal(variant.costPrice),
                oldSale,
                newSale: new Prisma.Decimal(variant.salePrice),
              },
            })
          }
          if (existing.stockQty !== variant.stockQty) {
            await transaction.stockMovement.create({
              data: {
                variantId: variant.id,
                userId: actorId,
                type: 'ADJUSTMENT',
                quantity: variant.stockQty - existing.stockQty,
                beforeQty: existing.stockQty,
                afterQty: variant.stockQty,
                referenceType: 'PRODUCT',
                referenceId: data.id,
                note: 'Ajustement depuis la fiche produit',
              },
            })
          }
        }
      }

      await transaction.auditLog.create({
        data: {
          userId: actorId,
          action: 'PRODUCT_UPDATED',
          entity: 'product',
          entityId: data.id,
          details: JSON.stringify({ name: data.name, variantCount: data.variants.length }),
        },
      })
      const updated = await transaction.product.findUniqueOrThrow({
        where: { id: data.id },
        include: {
          category: { select: { name: true } },
          brand: { select: { name: true } },
          variants: { orderBy: [{ size: 'asc' }, { color: 'asc' }] },
        },
      })
      return toProductView(updated, true)
    })
  }

  async generateMissingBarcodes(productId: number, actorId: number): Promise<ProductView> {
    return this.database.$transaction(async (transaction) => {
      const product = await transaction.product.findUnique({
        where: { id: productId },
        include: { variants: true, category: true, brand: true },
      })
      if (!product) throw new ProductValidationError('Produit introuvable.')
      for (const variant of product.variants) {
        if (variant.barcode) continue
        let barcode = generateInternalEAN13()
        while (await transaction.productVariant.findUnique({ where: { barcode } })) {
          await new Promise((resolve) => setTimeout(resolve, 1))
          barcode = generateInternalEAN13()
        }
        await transaction.productVariant.update({
          where: { id: variant.id },
          data: {
            barcode,
            searchKey: normalizeSearchText([variant.sku, barcode, variant.size, variant.color].join(' ')),
          },
        })
      }
      await transaction.auditLog.create({
        data: {
          userId: actorId,
          action: 'BARCODES_GENERATED',
          entity: 'product',
          entityId: productId,
          details: 'Génération en lot des codes-barres manquants',
        },
      })
      const updated = await transaction.product.findUniqueOrThrow({
        where: { id: productId },
        include: {
          category: { select: { name: true } },
          brand: { select: { name: true } },
          variants: { orderBy: [{ size: 'asc' }, { color: 'asc' }] },
        },
      })
      return toProductView(updated, true)
    })
  }

  async setActive(id: number, active: boolean, actorId: number): Promise<void> {
    await this.database.$transaction(async (transaction) => {
      const product = await transaction.product.update({
        where: { id },
        data: { active },
        select: { id: true, name: true },
      })
      await transaction.auditLog.create({
        data: {
          userId: actorId,
          action: active ? 'PRODUCT_ACTIVATED' : 'PRODUCT_DEACTIVATED',
          entity: 'product',
          entityId: product.id,
          details: JSON.stringify({ name: product.name }),
        },
      })
    })
  }
}
