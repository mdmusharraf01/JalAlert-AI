import "server-only";

/**
 * Server-side HTTP transport for the JalAlert AI FastAPI backend.
 *
 * Scope: typed GET requests and exhaustive pagination only. Mapping backend
 * payloads to frontend types belongs in the data loaders, not here.
 */

const DEFAULT_LOCAL_API_BASE_URL = "http://127.0.0.1:8000";
const PAGE_SIZE = 100;
// Guard against a runaway loop if the backend reports absurd pagination metadata.
const MAX_PAGES = 1_000;
const ERROR_BODY_SNIPPET_LENGTH = 300;

export type ApiQueryValue = string | number | boolean | null | undefined;
export type ApiQueryParams = Readonly<Record<string, ApiQueryValue>>;

export type PaginationMeta = {
  page: number;
  page_size: number;
  total_records: number;
  total_pages: number;
};

export class ApiError extends Error {
  readonly endpoint: string;
  readonly status: number | null;

  constructor(
    message: string,
    details: { endpoint: string; status?: number | null; cause?: unknown },
  ) {
    super(
      message,
      details.cause === undefined ? undefined : { cause: details.cause },
    );
    this.name = "ApiError";
    this.endpoint = details.endpoint;
    this.status = details.status ?? null;
  }
}

function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function resolveBaseUrl(): string {
  const configured = process.env.JALERT_API_BASE_URL?.trim();

  let candidate: string;
  if (configured) {
    candidate = configured;
  } else if (process.env.NODE_ENV === "development") {
    candidate = DEFAULT_LOCAL_API_BASE_URL;
  } else {
    throw new Error(
      "JALERT_API_BASE_URL is not set. It may only be omitted in local development.",
    );
  }

  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    throw new Error(`JALERT_API_BASE_URL is not a valid URL: "${candidate}".`);
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error(
      `JALERT_API_BASE_URL must use http or https, received "${parsed.protocol}".`,
    );
  }

  return candidate.replace(/\/+$/, "");
}

function buildRequest(
  path: string,
  query?: ApiQueryParams,
): { url: string; endpoint: string } {
  const normalizedPath = path.startsWith("/") ? path : `/${path}`;
  const url = new URL(`${resolveBaseUrl()}${normalizedPath}`);

  if (query) {
    for (const [key, value] of Object.entries(query)) {
      if (value === undefined || value === null) {
        continue;
      }
      url.searchParams.set(key, String(value));
    }
  }

  return { url: url.toString(), endpoint: `${url.pathname}${url.search}` };
}

async function readBodySnippet(response: Response): Promise<string> {
  try {
    const text = (await response.text()).trim();
    return text.length > ERROR_BODY_SNIPPET_LENGTH
      ? `${text.slice(0, ERROR_BODY_SNIPPET_LENGTH)}…`
      : text;
  } catch {
    return "";
  }
}

/**
 * Performs a GET request against the backend and returns the parsed JSON body.
 *
 * The body is only checked to be valid JSON; `T` is the caller's assertion of
 * its shape. Failures always throw an `ApiError` and never yield an empty value.
 */
export async function apiGet<T>(
  path: string,
  query?: ApiQueryParams,
): Promise<T> {
  const { url, endpoint } = buildRequest(path, query);

  let response: Response;
  try {
    response = await fetch(url, {
      method: "GET",
      headers: { Accept: "application/json" },
      cache: "no-store",
    });
  } catch (error) {
    throw new ApiError(
      `API request GET ${endpoint} could not reach the backend: ${describeError(error)}`,
      { endpoint, cause: error },
    );
  }

  if (!response.ok) {
    const snippet = await readBodySnippet(response);
    const statusText = response.statusText ? ` ${response.statusText}` : "";
    throw new ApiError(
      `API request GET ${endpoint} failed with HTTP ${response.status}${statusText}${
        snippet ? `: ${snippet}` : ""
      }`,
      { endpoint, status: response.status },
    );
  }

  let payload: unknown;
  try {
    payload = await response.json();
  } catch (error) {
    throw new ApiError(
      `API request GET ${endpoint} returned HTTP ${response.status} with an invalid JSON body: ${describeError(error)}`,
      { endpoint, status: response.status, cause: error },
    );
  }

  return payload as T;
}

function inconsistent(endpoint: string, detail: string): ApiError {
  return new ApiError(
    `API request GET ${endpoint} returned an inconsistent paginated response: ${detail}`,
    { endpoint },
  );
}

function readInteger(
  source: Record<string, unknown>,
  field: keyof PaginationMeta,
  minimum: number,
  endpoint: string,
): number {
  const value = source[field];
  if (typeof value !== "number" || !Number.isInteger(value)) {
    throw inconsistent(
      endpoint,
      `pagination.${field} must be an integer, received ${JSON.stringify(value)}`,
    );
  }
  if (value < minimum) {
    throw inconsistent(
      endpoint,
      `pagination.${field} must be at least ${minimum}, received ${value}`,
    );
  }
  return value;
}

function parsePaginationMeta(value: unknown, endpoint: string): PaginationMeta {
  if (!isRecord(value)) {
    throw inconsistent(endpoint, "pagination is missing or not an object");
  }

  const meta: PaginationMeta = {
    page: readInteger(value, "page", 1, endpoint),
    page_size: readInteger(value, "page_size", 1, endpoint),
    total_records: readInteger(value, "total_records", 0, endpoint),
    total_pages: readInteger(value, "total_pages", 0, endpoint),
  };

  const expectedTotalPages = Math.ceil(meta.total_records / meta.page_size);
  if (meta.total_pages !== expectedTotalPages) {
    throw inconsistent(
      endpoint,
      `total_pages is ${meta.total_pages} but ${meta.total_records} records at page_size ${meta.page_size} require ${expectedTotalPages}`,
    );
  }

  return meta;
}

type ParsedPage<T> = { items: T[]; pagination: PaginationMeta };

async function fetchPage<T>(
  path: string,
  itemsKey: string,
  query: ApiQueryParams | undefined,
  page: number,
  firstPagination: PaginationMeta | null,
): Promise<ParsedPage<T>> {
  const pageQuery: ApiQueryParams = { ...query, page, page_size: PAGE_SIZE };
  const { endpoint } = buildRequest(path, pageQuery);

  const payload = await apiGet<unknown>(path, pageQuery);
  if (!isRecord(payload)) {
    throw inconsistent(endpoint, "response body is not a JSON object");
  }

  const items = payload[itemsKey];
  if (!Array.isArray(items)) {
    throw inconsistent(endpoint, `"${itemsKey}" is missing or not an array`);
  }

  const pagination = parsePaginationMeta(payload["pagination"], endpoint);

  if (pagination.page !== page) {
    throw inconsistent(
      endpoint,
      `requested page ${page} but received page ${pagination.page}`,
    );
  }
  if (pagination.page_size !== PAGE_SIZE) {
    throw inconsistent(
      endpoint,
      `requested page_size ${PAGE_SIZE} but received ${pagination.page_size}`,
    );
  }
  if (
    firstPagination !== null &&
    (pagination.total_records !== firstPagination.total_records ||
      pagination.total_pages !== firstPagination.total_pages)
  ) {
    throw inconsistent(
      endpoint,
      `totals changed between pages (first page: ${firstPagination.total_records} records / ${firstPagination.total_pages} pages; page ${page}: ${pagination.total_records} records / ${pagination.total_pages} pages)`,
    );
  }

  const expectedCount =
    pagination.total_records === 0
      ? 0
      : page < pagination.total_pages
        ? PAGE_SIZE
        : pagination.total_records - (pagination.total_pages - 1) * PAGE_SIZE;
  if (items.length !== expectedCount) {
    throw inconsistent(
      endpoint,
      `page ${page} contains ${items.length} "${itemsKey}" but ${expectedCount} were expected`,
    );
  }

  return { items: items as T[], pagination };
}

/**
 * Fetches every page of a paginated backend collection (page_size=100) and
 * returns all records in backend order.
 *
 * Expects `{ [itemsKey]: T[], pagination: { page, page_size, total_records,
 * total_pages } }` per page and throws if any page fails or the pagination
 * metadata and collected record count do not agree.
 */
export async function apiGetAllPages<T>(
  path: string,
  itemsKey: string,
  query?: ApiQueryParams,
): Promise<T[]> {
  if (query && ("page" in query || "page_size" in query)) {
    throw new Error(
      "apiGetAllPages controls pagination itself; do not pass page or page_size.",
    );
  }

  const first = await fetchPage<T>(path, itemsKey, query, 1, null);
  const { total_pages: totalPages, total_records: totalRecords } =
    first.pagination;

  if (totalPages > MAX_PAGES) {
    const { endpoint } = buildRequest(path, query);
    throw inconsistent(
      endpoint,
      `backend reports ${totalPages} pages, above the safety limit of ${MAX_PAGES}`,
    );
  }

  const collected: T[] = [...first.items];
  for (let page = 2; page <= totalPages; page += 1) {
    const next = await fetchPage<T>(
      path,
      itemsKey,
      query,
      page,
      first.pagination,
    );
    collected.push(...next.items);
  }

  if (collected.length !== totalRecords) {
    const { endpoint } = buildRequest(path, query);
    throw inconsistent(
      endpoint,
      `collected ${collected.length} "${itemsKey}" but total_records is ${totalRecords}`,
    );
  }

  return collected;
}