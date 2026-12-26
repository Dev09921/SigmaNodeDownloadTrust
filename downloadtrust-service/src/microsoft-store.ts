import { fetchPublic, validatePublicUrl } from './download.js';

interface MicrosoftStoreDownload {
  productId: string;
  productName: string;
  publisher: string;
  catalogUrl: string;
}

interface DisplayCatalogResponse {
  Product?: {
    ProductId?: unknown;
    LocalizedProperties?: Array<{ ProductTitle?: unknown; PublisherName?: unknown } | null>;
  } | null;
}

const INSTALLER_ORIGIN = 'https://get.microsoft.com';
const CATALOG_ORIGIN = 'https://displaycatalog.mp.microsoft.com';

function storeProductId(value: string): string | undefined {
  const url = validatePublicUrl(value);
  if (url.origin !== INSTALLER_ORIGIN) return undefined;
  return /^\/installer\/download\/([A-Za-z0-9]{12})$/.exec(url.pathname)?.[1].toUpperCase();
}

function catalogName(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const name = value.trim();
  if (name.length === 0 || name.length > 200 || /[\x00-\x1f\x7f]/.test(name)) return undefined;
  return name;
}

export async function findMicrosoftStoreDownload(
  originalUrl: string,
  finalUrl: string,
  signal: AbortSignal,
): Promise<MicrosoftStoreDownload | undefined> {
  if (signal.aborted) return undefined;
  try {
    const productId = storeProductId(originalUrl);
    if (!productId || productId !== storeProductId(finalUrl)) return undefined;

    const catalogUrl = new URL('/v7.0/products/' + productId, CATALOG_ORIGIN);
    catalogUrl.search = new URLSearchParams({ market: 'US', languages: 'en-US' }).toString();
    const response = await fetchPublic(catalogUrl.href, { signal, timeoutMs: 7500, maxBytes: 1024 * 1024 });
    const effectiveUrl = new URL(response.finalUrl);
    if (effectiveUrl.origin !== catalogUrl.origin || effectiveUrl.pathname !== catalogUrl.pathname ||
      response.redirects.some((hop) => new URL(hop).origin !== catalogUrl.origin)) return undefined;

    const catalog: DisplayCatalogResponse | null = JSON.parse(response.body.toString('utf8'));
    const product = catalog?.Product;
    if (product?.ProductId !== productId || !Array.isArray(product.LocalizedProperties)) return undefined;
    for (const localized of product.LocalizedProperties) {
      const productName = catalogName(localized?.ProductTitle);
      const publisher = catalogName(localized?.PublisherName);
      if (productName && publisher) return { productId, productName, publisher, catalogUrl: effectiveUrl.href };
    }
  } catch {
    // Catalog identification is an optional source of evidence.
    return undefined;
  }
  return undefined;
}

