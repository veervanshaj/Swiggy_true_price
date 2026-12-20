import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import {
  StreamableHTTPClientTransport,
  StreamableHTTPError
} from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import {
  calculateDeliveryBill,
  optimizeCoupons,
  round2,
  type AddressListResponse,
  type AddressSummary,
  type AppliedCouponInfo,
  type BillBreakdown,
  type CartValidAddonGroup,
  type CouponDefinition,
  type CreateAddressInput,
  type CreateAddressResponse,
  type DataSourceMode,
  type DineoutSlot,
  type DineoutVenueDetail,
  type DineoutVenueSummary,
  type FoodOrderSummary,
  type MenuAddonGroup,
  type MenuItemSummary,
  type MenuItemVariation,
  type PaymentMethodOption,
  type PaymentOptionsResponse,
  type RestaurantSummary,
  type VariantV2Group
} from "@swiggy-trueprice/shared";
import { config } from "../config.js";
import { CartSessionLock, sharedCartSessionLock } from "./cartSessionLock.js";
import { emptyOAuthSession, type IOAuthTokenSession } from "./oauthManager.js";
import {
  AuthRequiredError,
  ExpectedBusinessError,
  RateLimitError,
  type ISwiggyMcpProvider,
  type ProbeLiveCartResult,
  type RestaurantMenuResult,
  type SearchMenuPageResult
} from "./provider.interface.js";
import type { McpTraceCollector } from "./traceCollector.js";

type ServerKind = "swiggy-food" | "swiggy-dineout";

const RETRY_DELAYS_MS = [500, 1200, 2500];
const LIVE_REQUEST_GAP_MS = 180;

function asRecord(val: unknown): Record<string, unknown> {
  return val && typeof val === "object" ? (val as Record<string, unknown>) : {};
}

function asArray(val: unknown): unknown[] {
  return Array.isArray(val) ? val : [];
}

function extractStructuredPayload(result: unknown): Record<string, unknown> {
  const res = asRecord(result);
  if (res.structuredContent && typeof res.structuredContent === "object") {
    return asRecord(res.structuredContent);
  }
  const content = asArray(res.content);
  const firstText = asRecord(content[0]).text;
  if (typeof firstText === "string") {
    try {
      const parsed = JSON.parse(firstText);
      if (parsed && typeof parsed === "object") {
        return asRecord(parsed);
      }
    } catch {
      return { rawText: firstText };
    }
  }
  return res;
}

function parseNumericPrice(raw: unknown): number {
  const num = Number(raw ?? 0);
  if (!Number.isFinite(num) || num <= 0) return 0;
  // Swiggy MCP returns prices in rupees (e.g. 139 or 189.0); only convert if clearly in paise (>10000)
  return num > 10000 ? round2(num / 100) : round2(num);
}

function parseDistanceKm(rawDist: unknown, rawStr?: unknown): number {
  if (typeof rawDist === "number" && Number.isFinite(rawDist)) return rawDist;
  if (typeof rawStr === "string") {
    const m = rawStr.match(/([\d.]+)/);
    if (m) return Number(m[1]);
  }
  return 1.5;
}

function extractDiscountPercent(text?: string): number | undefined {
  if (!text) return undefined;
  const m = text.match(/(\d{1,2})\s*%\s*off/i);
  if (!m) return undefined;
  const num = Number(m[1]);
  return Number.isFinite(num) && num > 0 && num <= 80 ? num : undefined;
}

function getTodayIstDateString(): string {
  const istMs = Date.now() + 5.5 * 60 * 60 * 1000;
  return new Date(istMs).toISOString().slice(0, 10);
}

function parseMenuCustomizations(m: Record<string, unknown>): Pick<
  MenuItemSummary,
  "hasVariants" | "hasAddons" | "priceModel" | "variations" | "variantsV2" | "addons"
> {
  const rawPriceModel = m.priceModel === "additive" || m.priceModel === "combination" ? m.priceModel : undefined;

  const rawVariantsV2 = asArray(m.variantsV2);
  const variantsV2: VariantV2Group[] | undefined =
    rawVariantsV2.length > 0
      ? rawVariantsV2
          .map((g) => {
            const group = asRecord(g);
            const variations = asArray(group.variations).map((v) => {
              const vo = asRecord(v);
              const dep = vo.dependsOn && typeof vo.dependsOn === "object" ? asRecord(vo.dependsOn) : null;
              return {
                id: String(vo.id ?? vo.variationId ?? ""),
                name: String(vo.name ?? ""),
                price: vo.price !== undefined ? parseNumericPrice(vo.price) : undefined,
                inStock: vo.inStock === undefined ? undefined : Number(vo.inStock),
                isDefault: vo.default === 1 || vo.isDefault === true,
                dependsOn:
                  dep && dep.groupId && dep.variationId
                    ? { groupId: String(dep.groupId), variationId: String(dep.variationId) }
                    : undefined
              };
            }).filter((v) => v.id);
            return {
              groupId: String(group.groupId ?? ""),
              name: String(group.name ?? ""),
              variations
            };
          })
          .filter((g) => g.groupId && g.variations.length > 0)
      : undefined;

  // Never mix legacy variations with variantsV2
  const rawVariations = !variantsV2 ? asArray(m.variations) : [];
  const variations: MenuItemVariation[] | undefined =
    rawVariations.length > 0
      ? rawVariations
          .map((v) => {
            const vo = asRecord(v);
            return {
              variationId: String(vo.id ?? vo.variationId ?? vo.variation_id ?? ""),
              groupId: vo.groupId ? String(vo.groupId) : vo.group_id ? String(vo.group_id) : undefined,
              label: String(vo.name ?? vo.label ?? ""),
              price: parseNumericPrice(vo.price),
              isDefault: vo.default === 1 || vo.isDefault === true,
              inStock: vo.inStock === undefined ? undefined : Number(vo.inStock)
            };
          })
          .filter((v) => v.variationId)
      : undefined;

  const rawAddons = asArray(m.addons);
  const addons: MenuAddonGroup[] | undefined =
    rawAddons.length > 0
      ? rawAddons
          .map((a) => {
            const ag = asRecord(a);
            const choices = asArray(ag.choices).map((ch) => {
              const c = asRecord(ch);
              return {
                choiceId: String(c.id ?? c.choiceId ?? ""),
                name: String(c.name ?? ""),
                price: parseNumericPrice(c.price)
              };
            }).filter((c) => c.choiceId);
            return {
              groupId: String(ag.groupId ?? ag.group_id ?? ""),
              groupName: String(ag.groupName ?? ag.name ?? ""),
              minAddons: typeof ag.minAddons === "number" ? ag.minAddons : undefined,
              maxAddons: typeof ag.maxAddons === "number" ? ag.maxAddons : undefined,
              maxFreeAddons: typeof ag.maxFreeAddons === "number" ? ag.maxFreeAddons : undefined,
              choices
            };
          })
          .filter((a) => a.groupId && a.choices.length > 0)
      : undefined;

  return {
    hasVariants: Boolean(m.hasVariants || variations?.length || variantsV2?.length),
    hasAddons: Boolean(m.hasAddons || addons?.length),
    priceModel: rawPriceModel,
    variations,
    variantsV2,
    addons
  };
}

function parseValidAddonGroups(rawItems: unknown[]): CartValidAddonGroup[] {
  const groups: CartValidAddonGroup[] = [];
  for (const item of rawItems) {
    const rec = asRecord(item);
    for (const g of asArray(rec.valid_addons)) {
      const grp = asRecord(g);
      const groupId = String(grp.group_id ?? grp.groupId ?? "");
      if (!groupId) continue;
      const choicesRaw = asArray(grp.choices ?? grp.addons);
      groups.push({
        groupId,
        name: String(grp.name ?? groupId),
        minAddons: typeof grp.minAddons === "number" ? grp.minAddons : undefined,
        maxAddons: typeof grp.maxAddons === "number" ? grp.maxAddons : undefined,
        choices: choicesRaw.map((ch) => {
          const c = asRecord(ch);
          return {
            id: String(c.id ?? c.choiceId ?? ""),
            name: String(c.name ?? ""),
            price: parseNumericPrice(c.price)
          };
        }).filter((c) => c.id)
      });
    }
  }
  return groups;
}

interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

const MAX_CACHE_ENTRIES = 1000;
const MAX_CLIENT_SLOTS = 100;
const CLIENT_IDLE_TTL_MS = 15 * 60 * 1000;

class TtlCache {
  private readonly store = new Map<string, CacheEntry<unknown>>();

  get<T>(key: string): T | undefined {
    const entry = this.store.get(key);
    if (!entry) return undefined;
    if (Date.now() > entry.expiresAt) {
      this.store.delete(key);
      return undefined;
    }
    // Touch insertion order for simple LRU behavior
    this.store.delete(key);
    this.store.set(key, entry);
    return entry.value as T;
  }

  set<T>(key: string, value: T, ttlMs: number): void {
    const now = Date.now();
    if (this.store.size >= MAX_CACHE_ENTRIES) {
      for (const [k, v] of this.store.entries()) {
        if (now > v.expiresAt) this.store.delete(k);
      }
      while (this.store.size >= MAX_CACHE_ENTRIES) {
        const oldestKey = this.store.keys().next().value;
        if (oldestKey === undefined) break;
        this.store.delete(oldestKey);
      }
    }
    this.store.delete(key);
    this.store.set(key, { value, expiresAt: now + ttlMs });
  }

  deletePrefix(prefix: string): void {
    for (const k of this.store.keys()) {
      if (k.startsWith(prefix)) this.store.delete(k);
    }
  }

  clear(): void {
    this.store.clear();
  }
}

interface PersistentClientSlot {
  client: Client;
  transport: StreamableHTTPClientTransport;
  tokenSnapshot: string | null;
  lastUsedAt: number;
  lastHttpStatus?: number;
  lastRetryAfterSec?: number;
}

// Per-user isolated client pool, bounded TTL cache, and polite spacing map
const persistentClients = new Map<string, PersistentClientSlot>();
const sharedMcpCache = new TtlCache();
const serverConnectLock = new CartSessionLock();
const lastLiveCallAtByScope = new Map<string, number>();

function evictIdleClients(): void {
  const now = Date.now();
  for (const [slotKey, slot] of persistentClients.entries()) {
    if (now - slot.lastUsedAt > CLIENT_IDLE_TTL_MS) {
      persistentClients.delete(slotKey);
      void slot.transport.close().catch(() => undefined);
      void slot.client.close().catch(() => undefined);
    }
  }
  while (persistentClients.size >= MAX_CLIENT_SLOTS) {
    let oldestKey: string | undefined;
    let oldestAt = Infinity;
    for (const [k, v] of persistentClients.entries()) {
      if (v.lastUsedAt < oldestAt) {
        oldestAt = v.lastUsedAt;
        oldestKey = k;
      }
    }
    if (!oldestKey) break;
    const slot = persistentClients.get(oldestKey);
    persistentClients.delete(oldestKey);
    if (slot) {
      void slot.transport.close().catch(() => undefined);
      void slot.client.close().catch(() => undefined);
    }
  }
}

export function clearLiveMcpCaches(scopeKey?: string): void {
  if (scopeKey) {
    sharedMcpCache.deletePrefix(`${scopeKey}:`);
    lastLiveCallAtByScope.delete(scopeKey);
    for (const [slotKey, slot] of persistentClients.entries()) {
      if (slotKey.startsWith(`${scopeKey}:`)) {
        persistentClients.delete(slotKey);
        void slot.transport.close().catch(() => undefined);
        void slot.client.close().catch(() => undefined);
      }
    }
    return;
  }

  sharedMcpCache.clear();
  lastLiveCallAtByScope.clear();
  for (const slot of persistentClients.values()) {
    void slot.transport.close().catch(() => undefined);
    void slot.client.close().catch(() => undefined);
  }
  persistentClients.clear();
}

export interface StreamableProviderOptions {
  mode: DataSourceMode;
  foodUrl: string;
  dineoutUrl: string;
  useOAuth: boolean;
  politeDelayMs?: number;
  scopeKey?: string;
}

export class LiveSwiggyMcpProvider implements ISwiggyMcpProvider {
  public readonly mode: DataSourceMode;
  private readonly foodUrl: string;
  private readonly dineoutUrl: string;
  private readonly useOAuth: boolean;
  private readonly politeDelayMs: number;
  private readonly scopeKey: string;
  private readonly oauth: IOAuthTokenSession;
  private readonly trace?: McpTraceCollector;
  private readonly cartLock: CartSessionLock;

  constructor(
    trace?: McpTraceCollector,
    oauth: IOAuthTokenSession = emptyOAuthSession,
    cartLock: CartSessionLock = sharedCartSessionLock,
    options?: Partial<StreamableProviderOptions>
  ) {
    this.mode = options?.mode ?? "LIVE_MCP";
    this.foodUrl = options?.foodUrl ?? config.swiggyFoodMcpUrl;
    this.dineoutUrl = options?.dineoutUrl ?? config.swiggyDineoutMcpUrl;
    this.useOAuth = options?.useOAuth ?? true;
    this.politeDelayMs = options?.politeDelayMs ?? (this.useOAuth ? LIVE_REQUEST_GAP_MS : 0);
    this.oauth = oauth;
    this.scopeKey = options?.scopeKey ?? (this.useOAuth ? this.oauth.getScopeKey() : "local");
    this.trace = trace;
    this.cartLock = cartLock;
  }

  private slotKeyFor(endpoint: string): string {
    return `${this.scopeKey}:${endpoint}`;
  }

  private endpointFor(server: ServerKind): string {
    return server === "swiggy-food" ? this.foodUrl : this.dineoutUrl;
  }

  private async getOrConnectClient(endpoint: string, token: string | null): Promise<PersistentClientSlot> {
    const slotKey = this.slotKeyFor(endpoint);
    return serverConnectLock.runExclusive(`connect:${slotKey}`, async () => {
      evictIdleClients();
      const existing = persistentClients.get(slotKey);
      if (existing && existing.tokenSnapshot === token) {
        existing.lastUsedAt = Date.now();
        existing.lastHttpStatus = undefined;
        existing.lastRetryAfterSec = undefined;
        return existing;
      }

      if (existing) {
        await existing.transport.close().catch(() => undefined);
        await existing.client.close().catch(() => undefined);
        persistentClients.delete(slotKey);
      }

      const slot: PersistentClientSlot = {
        client: new Client({ name: "swiggy-trueprice-api", version: "1.0.0" }, { capabilities: {} }),
        transport: undefined as unknown as StreamableHTTPClientTransport,
        tokenSnapshot: token,
        lastUsedAt: Date.now()
      };

      const customFetch: typeof fetch = async (input, init) => {
        const res = await fetch(input, init);
        if (!res.ok) {
          slot.lastHttpStatus = res.status;
          const retryAfter = res.headers.get("retry-after");
          if (retryAfter) {
            const parsed = Number(retryAfter);
            if (Number.isFinite(parsed)) slot.lastRetryAfterSec = parsed;
          }
        }
        return res;
      };

      const headers: Record<string, string> = {};
      if (token) {
        headers.Authorization = `Bearer ${token}`;
      }

      slot.transport = new StreamableHTTPClientTransport(new URL(endpoint), {
        requestInit: { headers },
        fetch: customFetch
      });

      try {
        await slot.client.connect(slot.transport);
        persistentClients.set(slotKey, slot);
        return slot;
      } catch (err) {
        await slot.transport.close().catch(() => undefined);
        if (slot.lastHttpStatus === 429) {
          throw new RateLimitError(
            `Swiggy MCP gateway returned HTTP 429 (Too Many Requests) on ${endpoint}.`,
            slot.lastRetryAfterSec
          );
        }
        if (slot.lastHttpStatus === 401 || slot.lastHttpStatus === 419) {
          throw new AuthRequiredError(`Swiggy MCP session unauthorized (HTTP ${slot.lastHttpStatus}).`);
        }
        throw err;
      }
    });
  }

  private dropClient(endpoint: string): void {
    const slotKey = this.slotKeyFor(endpoint);
    const slot = persistentClients.get(slotKey);
    if (slot) {
      persistentClients.delete(slotKey);
      void slot.transport.close().catch(() => undefined);
      void slot.client.close().catch(() => undefined);
    }
  }

  private async paceLiveRequest(): Promise<void> {
    if (this.politeDelayMs <= 0) return;
    const prevAt = lastLiveCallAtByScope.get(this.scopeKey) ?? 0;
    const elapsed = Date.now() - prevAt;
    if (elapsed < this.politeDelayMs) {
      await new Promise((r) => setTimeout(r, this.politeDelayMs - elapsed));
    }
    lastLiveCallAtByScope.set(this.scopeKey, Date.now());
  }

  private async invokeTool(params: {
    server: ServerKind;
    toolName: string;
    args: Record<string, unknown>;
    requireAuth: boolean;
    allowRetry: boolean;
    cacheKey?: string;
    cacheTtlMs?: number;
  }): Promise<Record<string, unknown>> {
    if (params.cacheKey && params.cacheTtlMs) {
      const cached = sharedMcpCache.get<Record<string, unknown>>(params.cacheKey);
      if (cached) {
        this.trace?.record({
          server: params.server,
          toolName: params.toolName,
          mode: this.mode,
          durationMs: 1,
          status: "CACHED",
          summary: `Cache hit for ${params.toolName}`,
          argsPreview: params.args,
          resultPreview: { cached: true }
        });
        return cached;
      }
    }

    const endpoint = this.endpointFor(params.server);

    const execute = async (): Promise<Record<string, unknown>> => {
      let token = this.useOAuth ? await this.oauth.getValidAccessToken(false) : null;
      if (this.useOAuth && params.requireAuth && !token) {
        throw new AuthRequiredError("Connect your Swiggy account via OAuth 2.1 to use Live MCP.");
      }

      let didAuthRefresh = false;
      const maxAttempts = params.allowRetry ? RETRY_DELAYS_MS.length + 1 : 1;

      for (let attempt = 0; attempt < maxAttempts; attempt++) {
        let slot: PersistentClientSlot | undefined;
        try {
          if (this.useOAuth) {
            await this.paceLiveRequest();
          }
          slot = await this.getOrConnectClient(endpoint, token);
          slot.lastHttpStatus = undefined;
          slot.lastRetryAfterSec = undefined;

          const rawResult = await slot.client.callTool({
            name: params.toolName,
            arguments: params.args
          });

          const payload = extractStructuredPayload(rawResult);
          const rawRec = asRecord(rawResult);
          if (rawRec.isError || payload.success === false) {
            const errObj = asRecord(payload.error);
            const message =
              (typeof errObj.message === "string" && errObj.message) ||
              (typeof payload.message === "string" && payload.message) ||
              (typeof payload.rawText === "string" && payload.rawText) ||
              `Swiggy tool ${params.toolName} returned a business error.`;
            throw new ExpectedBusinessError(
              message,
              422,
              typeof errObj.reportId === "string" ? errObj.reportId : undefined,
              typeof errObj.reportHint === "string" ? errObj.reportHint : undefined
            );
          }

          if (params.cacheKey && params.cacheTtlMs) {
            sharedMcpCache.set(params.cacheKey, payload, params.cacheTtlMs);
          }

          return payload;
        } catch (err) {
          if (err instanceof ExpectedBusinessError) {
            throw err;
          }

          const httpCode =
            slot?.lastHttpStatus ??
            (err instanceof StreamableHTTPError ? err.code : undefined) ??
            (err instanceof RateLimitError ? 429 : err instanceof AuthRequiredError ? 401 : undefined);
          const retryAfterSec =
            slot?.lastRetryAfterSec ?? (err instanceof RateLimitError ? err.retryAfterSeconds : undefined);
          const msg = err instanceof Error ? err.message : String(err);

          const is419 = httpCode === 419 || /\b419\b/.test(msg);
          const is401 = httpCode === 401 || /\b401\b|-32001/.test(msg);
          const is429 = httpCode === 429 || /\b429\b|-32000/.test(msg);
          const is5xxOrNet =
            (httpCode !== undefined && httpCode >= 500) ||
            /\b(502|503|504)\b|timeout|ECONNRESET|ETIMEDOUT|fetch failed/i.test(msg);

          if (is419) {
            this.dropClient(endpoint);
            if (this.useOAuth) {
              clearLiveMcpCaches(this.scopeKey);
              this.oauth.clearSession();
            }
            throw new AuthRequiredError("Swiggy session revoked (419). Please reconnect.");
          }

          if (is401 && this.useOAuth && !didAuthRefresh) {
            didAuthRefresh = true;
            this.dropClient(endpoint);
            const refreshed = await this.oauth.getValidAccessToken(true);
            if (refreshed) {
              token = refreshed;
              continue;
            }
            throw new AuthRequiredError("Swiggy OAuth token expired (401). Please reconnect.");
          }

          if (is429) {
            this.dropClient(endpoint);
            if (
              params.allowRetry &&
              retryAfterSec !== undefined &&
              retryAfterSec <= 4 &&
              attempt === 0
            ) {
              await new Promise((r) => setTimeout(r, retryAfterSec * 1000));
              continue;
            }
            throw new RateLimitError(
              `Swiggy Live MCP gateway rate-limited this request (HTTP 429)${
                retryAfterSec ? ` — retry after ${retryAfterSec}s` : ""
              }.`,
              retryAfterSec
            );
          }

          if (params.allowRetry && is5xxOrNet && attempt < RETRY_DELAYS_MS.length) {
            this.dropClient(endpoint);
            const baseDelay = RETRY_DELAYS_MS[attempt];
            const jitter = Math.floor(Math.random() * 200);
            await new Promise((r) => setTimeout(r, baseDelay + jitter));
            continue;
          }

          this.dropClient(endpoint);
          throw err;
        }
      }

      throw new Error(`MCP call ${params.toolName} failed after retries.`);
    };

    if (!this.trace) {
      return execute();
    }

    return this.trace.traceAsync(
      {
        server: params.server,
        toolName: params.toolName,
        mode: this.mode,
        argsPreview: params.args
      },
      async () => {
        const result = await execute();
        return {
          result,
          summary: `${this.mode === "LIVE_MCP" ? "Live Swiggy" : "Local"} MCP ${params.toolName} succeeded`,
          resultPreview: { keys: Object.keys(result).slice(0, 6) }
        };
      }
    );
  }

  async getAddresses(page = 1): Promise<AddressListResponse> {
    const cacheKey = `${this.scopeKey}:${this.foodUrl}:addresses:${page}`;
    const payload = await this.invokeTool({
      server: "swiggy-food",
      toolName: "get_addresses",
      args: { page },
      requireAuth: true,
      allowRetry: true,
      cacheKey,
      cacheTtlMs: 10 * 60 * 1000
    });

    const data = asRecord(payload.data ?? payload);
    const rawList = asArray(data.addresses ?? payload.addresses);
    const resolution = asRecord(data.resolution ?? payload.resolution);
    const pagination = asRecord(data.pagination ?? payload.pagination);

    const addresses: AddressSummary[] = rawList.map((entry) => {
      const rec = asRecord(entry);
      const rawCat = typeof rec.addressCategory === "string" ? rec.addressCategory.toUpperCase() : undefined;
      return {
        id: String(rec.id ?? rec.addressId ?? ""),
        addressLine: String(rec.addressLine ?? rec.address ?? ""),
        phoneNumber: typeof rec.phoneNumber === "string" ? rec.phoneNumber : undefined,
        addressCategory: rawCat as AddressSummary["addressCategory"],
        addressTag: typeof rec.addressTag === "string" ? rec.addressTag : undefined
      };
    });

    const total = Number(pagination.total ?? addresses.length);
    const pageSize = Number(pagination.pageSize ?? 10);
    const totalPages = Math.max(1, Number(pagination.totalPages ?? Math.ceil(total / pageSize)));

    return {
      addresses,
      defaultAddressId:
        typeof resolution.defaultAddressId === "string"
          ? resolution.defaultAddressId
          : addresses[0]?.id ?? null,
      pagination: {
        page: Number(pagination.page ?? page),
        pageSize,
        total,
        totalPages,
        hasMore: Boolean(pagination.hasMore ?? page < totalPages)
      },
      source: this.mode
    };
  }

  async createAddress(input: CreateAddressInput): Promise<CreateAddressResponse> {
    const args: Record<string, unknown> = {
      fullAddress: input.fullAddress,
      addressLine: input.addressLine,
      ...(input.addressLine2 ? { addressLine2: input.addressLine2 } : {}),
      locality: input.locality,
      city: input.city,
      postalCode: input.postalCode,
      addressCategory: input.addressCategory,
      ...(input.addressTag ? { addressTag: input.addressTag } : {}),
      userName: input.userName,
      userPhone: input.userPhone,
      ...(input.receiverName ? { receiverName: input.receiverName } : {}),
      ...(input.receiverPhone ? { receiverPhone: input.receiverPhone } : {})
    };

    const payload = await this.invokeTool({
      server: "swiggy-food",
      toolName: "create_address",
      args,
      requireAuth: true,
      allowRetry: false
    });

    sharedMcpCache.deletePrefix(`${this.scopeKey}:${this.foodUrl}:addresses:`);

    const data = asRecord(payload.data ?? payload);
    const addressId = String(data.addressId ?? data.id ?? payload.addressId ?? "");
    if (!addressId) {
      throw new ExpectedBusinessError("Swiggy create_address did not return an addressId.", 422);
    }

    return {
      addressId,
      address: {
        id: addressId,
        addressLine: input.fullAddress,
        phoneNumber: input.userPhone,
        addressCategory: input.addressCategory,
        addressTag: input.addressTag
      },
      source: this.mode
    };
  }

  async deleteAddress(addressId: string): Promise<{ ok: boolean; deletedAddressId: string }> {
    await this.invokeTool({
      server: "swiggy-food",
      toolName: "delete_address",
      args: { addressId },
      requireAuth: true,
      allowRetry: false
    });
    sharedMcpCache.deletePrefix(`${this.scopeKey}:${this.foodUrl}:addresses:`);
    return { ok: true, deletedAddressId: addressId };
  }

  async searchRestaurants(params: {
    query: string;
    addressId?: string;
    lat: number;
    lng: number;
    offset?: number;
  }): Promise<RestaurantSummary[]> {
    const args: Record<string, unknown> = {
      query: params.query,
      ...(params.offset ? { offset: params.offset } : {})
    };
    if (params.addressId) {
      args.addressId = params.addressId;
    } else {
      args.latitude = params.lat;
      args.longitude = params.lng;
    }

    const cacheKey = `${this.scopeKey}:${this.foodUrl}:restaurants:${params.addressId ?? `${params.lat},${params.lng}`}:${params.query}:${params.offset ?? 0}`;
    const payload = await this.invokeTool({
      server: "swiggy-food",
      toolName: "search_restaurants",
      args,
      requireAuth: Boolean(params.addressId),
      allowRetry: true,
      cacheKey,
      cacheTtlMs: 3 * 60 * 1000
    });

    const data = asRecord(payload.data ?? payload);
    const list = asArray(data.restaurants ?? payload.restaurants);
    return list
      .map((entry): RestaurantSummary => {
        const r = asRecord(entry);
        const sla = asRecord(r.sla);
        const status = String(
          r.availabilityStatus ?? (r.isOpen === false ? "CLOSED" : "OPEN")
        ).toUpperCase();
        return {
          id: String(r.id ?? r.restaurantId ?? ""),
          name: String(r.name ?? ""),
          availabilityStatus: status === "OPEN" ? "OPEN" : "CLOSED",
          cuisines: asArray(r.cuisines).map(String),
          locality: String(r.areaName ?? r.locality ?? ""),
          distanceKm: Number(r.distanceKm ?? sla.lastMileTravel ?? 2.0),
          etaMins: Number(r.deliveryTimeMinutes ?? sla.deliveryTime ?? r.etaMins ?? 30),
          rating: Number(r.avgRating ?? r.rating ?? 4.0),
          ratingCount: Number(String(r.totalRatings ?? r.ratingCount ?? "100").replace(/\D/g, "")) || 100,
          packagingFee: typeof r.packagingFee === "number" ? r.packagingFee : undefined,
          deliveryFeeBase: typeof r.deliveryFeeBase === "number" ? r.deliveryFeeBase : undefined,
          is99StoreMatch: Boolean(r.is99StoreMatch)
        };
      })
      .filter((r) => r.id && r.availabilityStatus === "OPEN");
  }

  async searchMenu(params: {
    query: string;
    addressId?: string;
    lat: number;
    lng: number;
    vegOnly?: boolean;
    restaurantId?: string;
    offset?: number;
  }): Promise<MenuItemSummary[]> {
    const page = await this.searchMenuPaginated(params);
    return page.items;
  }

  async searchMenuPaginated(params: {
    query: string;
    addressId?: string;
    lat: number;
    lng: number;
    vegOnly?: boolean;
    restaurantId?: string;
    offset?: number;
  }): Promise<SearchMenuPageResult> {
    const vegFlag = params.vegOnly ? 1 : 0;
    const offset = Math.max(0, params.offset ?? 0);
    const args: Record<string, unknown> = {
      query: params.query,
      vegFilter: vegFlag,
      offset
    };
    if (params.addressId) {
      args.addressId = params.addressId;
    } else {
      args.latitude = params.lat;
      args.longitude = params.lng;
    }
    if (params.restaurantId) {
      args.restaurantIdOfAddedItem = params.restaurantId;
    }

    const cacheKey = `${this.scopeKey}:${this.foodUrl}:menuSearch:${params.addressId ?? `${params.lat},${params.lng}`}:${params.query}:${vegFlag}:${params.restaurantId ?? ""}:${offset}`;
    const payload = await this.invokeTool({
      server: "swiggy-food",
      toolName: "search_menu",
      args,
      requireAuth: Boolean(params.addressId),
      allowRetry: true,
      cacheKey,
      cacheTtlMs: 3 * 60 * 1000
    });

    const data = asRecord(payload.data ?? payload);
    const itemsRaw = asArray(data.items ?? data.menuItems ?? payload.items ?? payload.menuItems);

    const items = itemsRaw.map((entry): MenuItemSummary => {
      const m = asRecord(entry);
      const name = String(m.name ?? "");
      const parsedRating = Number(m.rating ?? m.itemRating);
      const cust = parseMenuCustomizations(m);
      return {
        menuItemId: String(m.menu_item_id ?? m.menuItemId ?? m.id ?? ""),
        restaurantId: String(m.restaurant_id ?? m.restaurantId ?? ""),
        restaurantName:
          typeof m.restaurant_name === "string"
            ? m.restaurant_name
            : typeof m.restaurantName === "string"
            ? m.restaurantName
            : undefined,
        name,
        price: parseNumericPrice(m.price ?? m.defaultPrice),
        isVeg: m.isVeg !== undefined ? Boolean(m.isVeg) : m.veg !== undefined ? Boolean(m.veg) : true,
        inStock: m.inStock === undefined ? 1 : Number(m.inStock),
        itemRating: Number.isFinite(parsedRating) ? parsedRating : undefined,
        isComboSku: Boolean(m.isComboSku) || /combo/i.test(name),
        tags: Array.isArray(m.tags) ? m.tags.map(String) : undefined,
        ...cust
      };
    });

    const hasMore = Boolean(data.hasMore ?? payload.hasMore);
    const nextOffset =
      typeof data.nextOffset === "number"
        ? data.nextOffset
        : typeof payload.nextOffset === "number"
        ? payload.nextOffset
        : undefined;

    return { items, hasMore, nextOffset };
  }

  async getRestaurantMenu(params: {
    restaurantId: string;
    addressId?: string;
    lat?: number;
    lng?: number;
    page?: number;
    pageSize?: number;
  }): Promise<RestaurantMenuResult> {
    const page = Math.max(1, params.page ?? 1);
    const pageSize = Math.min(8, Math.max(1, params.pageSize ?? 8));
    const args: Record<string, unknown> = {
      restaurantId: params.restaurantId,
      page,
      pageSize
    };
    if (params.addressId) {
      args.addressId = params.addressId;
    } else if (params.lat !== undefined && params.lng !== undefined) {
      args.latitude = params.lat;
      args.longitude = params.lng;
    } else {
      return { items: [], coupons: [], page, hasMore: false };
    }

    const cacheKey = `${this.scopeKey}:${this.foodUrl}:restMenu:${params.addressId ?? `${params.lat},${params.lng}`}:${params.restaurantId}:p${page}s${pageSize}`;
    const payload = await this.invokeTool({
      server: "swiggy-food",
      toolName: "get_restaurant_menu",
      args,
      requireAuth: Boolean(params.addressId),
      allowRetry: true,
      cacheKey,
      cacheTtlMs: 10 * 60 * 1000
    });

    const data = asRecord(payload.data ?? payload);
    const categories = asArray(data.categories ?? payload.categories);
    const items: MenuItemSummary[] = [];

    const mapItem = (raw: unknown): MenuItemSummary => {
      const m = asRecord(raw);
      const name = String(m.name ?? "");
      const parsedRating = Number(m.rating ?? m.itemRating);
      return {
        menuItemId: String(m.menu_item_id ?? m.menuItemId ?? m.id ?? ""),
        restaurantId: params.restaurantId,
        name,
        price: parseNumericPrice(m.price ?? m.defaultPrice),
        isVeg: m.isVeg !== undefined ? Boolean(m.isVeg) : m.veg !== undefined ? Boolean(m.veg) : true,
        inStock: m.inStock === undefined ? 1 : Number(m.inStock),
        itemRating: Number.isFinite(parsedRating) ? parsedRating : undefined,
        isComboSku: Boolean(m.isComboSku) || /combo/i.test(name),
        tags: Array.isArray(m.tags) ? m.tags.map(String) : undefined,
        hasVariants: Boolean(m.hasVariants),
        hasAddons: Boolean(m.hasAddons)
      };
    };

    for (const cat of categories) {
      const c = asRecord(cat);
      for (const item of asArray(c.items)) {
        items.push(mapItem(item));
      }
      for (const sub of asArray(c.subcategories)) {
        const sc = asRecord(sub);
        for (const item of asArray(sc.items)) {
          items.push(mapItem(item));
        }
      }
    }

    let restaurant: RestaurantSummary | undefined;
    const rawRest = asRecord(data.restaurant ?? payload.restaurant);
    if (rawRest.id || rawRest.name) {
      restaurant = {
        id: String(rawRest.id ?? params.restaurantId),
        name: String(rawRest.name ?? ""),
        availabilityStatus: rawRest.isOpen === false ? "CLOSED" : "OPEN",
        cuisines: asArray(rawRest.cuisines).map(String),
        locality: String(rawRest.areaName ?? rawRest.locality ?? ""),
        distanceKm: Number(rawRest.distanceKm ?? 2.0),
        etaMins: Number(rawRest.deliveryTime ?? rawRest.etaMins ?? 30),
        rating: Number(rawRest.avgRating ?? rawRest.rating ?? 4.1),
        ratingCount:
          Number(String(rawRest.totalRatingsString ?? rawRest.ratingCount ?? "150").replace(/\D/g, "")) ||
          150,
        packagingFee: typeof rawRest.packagingFee === "number" ? rawRest.packagingFee : undefined,
        deliveryFeeBase: typeof rawRest.deliveryFeeBase === "number" ? rawRest.deliveryFeeBase : undefined,
        is99StoreMatch: Boolean(rawRest.is99StoreMatch)
      };
    }

    const rawCoupons = asArray(data.coupons ?? payload.coupons);
    const coupons: CouponDefinition[] = rawCoupons.map((entry) => {
      const c = asRecord(entry);
      return {
        code: String(c.code ?? c.id ?? ""),
        title: String(c.title ?? ""),
        type: c.type === "PERCENT" ? "PERCENT" : "FLAT",
        flatAmount: typeof c.flatAmount === "number" ? c.flatAmount : undefined,
        percent: typeof c.percent === "number" ? c.percent : undefined,
        maxDiscountCap: typeof c.maxDiscountCap === "number" ? c.maxDiscountCap : undefined,
        minOrderValue: Number(c.minOrderValue ?? 0),
        applicable: c.applicable !== false,
        source: (c.source as CouponDefinition["source"]) ?? "RESTAURANT",
        paymentConstraint: (c.paymentConstraint as CouponDefinition["paymentConstraint"]) ?? "ANY"
      };
    });

    return {
      items,
      coupons,
      restaurant,
      page: Number(data.page ?? payload.page ?? page),
      hasMore: Boolean(data.hasMore ?? payload.hasMore)
    };
  }

  async probeLiveCart(
    params: Parameters<ISwiggyMcpProvider["probeLiveCart"]>[0]
  ): Promise<ProbeLiveCartResult> {
    const lockKey = `${this.scopeKey}:${params.sessionId}`;
    return this.cartLock.runExclusive(lockKey, async () => {
      // 1. update_food_cart — strictly pass EITHER `variantsV2` OR `variants` per item, never both
      const updatePayload = await this.invokeTool({
        server: "swiggy-food",
        toolName: "update_food_cart",
        args: {
          addressId: params.addressId,
          restaurantId: params.restaurantId,
          restaurantName: params.restaurantName,
          cartItems: params.cartItems.map((item) => {
            const mapped: Record<string, unknown> = {
              menu_item_id: item.menuItemId,
              quantity: item.quantity
            };
            if (item.variantsV2 && item.variantsV2.length > 0) {
              mapped.variantsV2 = item.variantsV2.map((v) => ({
                groupId: v.groupId,
                variationId: v.variationId
              }));
            } else if (item.variationId) {
              mapped.variants = [
                {
                  variation_id: item.variationId,
                  ...(item.variationGroupId ? { group_id: item.variationGroupId } : {})
                }
              ];
            }
            if (item.addonIds?.length) {
              mapped.addons = item.addonIds.map((a) => ({
                groupId: a.groupId,
                choiceId: a.choiceId
              }));
            }
            return mapped;
          })
        },
        requireAuth: true,
        allowRetry: true
      });

      const updateData = asRecord(asRecord(updatePayload.data).data ?? updatePayload.data ?? updatePayload);
      let modifierIssue =
        typeof updateData.modifier_issue === "string" && updateData.modifier_issue.trim()
          ? updateData.modifier_issue
          : undefined;
      let validAddons = parseValidAddonGroups(asArray(updateData.items));

      // 2. fetch_food_coupons (requires BOTH restaurantId and addressId)
      const couponPayload = await this.invokeTool({
        server: "swiggy-food",
        toolName: "fetch_food_coupons",
        args: { restaurantId: params.restaurantId, addressId: params.addressId },
        requireAuth: true,
        allowRetry: true
      });

      const couponData = asRecord(couponPayload.data ?? couponPayload);
      // Official Swiggy schema uses coupon_sections[].coupons[]; also support flat coupons[] from Local MCP
      const sectionCoupons = asArray(couponData.coupon_sections).flatMap((sec) =>
        asArray(asRecord(sec).coupons)
      );
      const rawCoupons =
        sectionCoupons.length > 0
          ? sectionCoupons
          : asArray(couponData.coupons ?? couponPayload.coupons);

      const parsedCoupons: CouponDefinition[] = rawCoupons.map((entry): CouponDefinition => {
        const c = asRecord(entry);
        const title = String(c.title ?? c.description ?? "");
        const subtitle = String(c.subtitle ?? "");
        const combinedText = `${title} ${subtitle}`;
        const flatMatch = combinedText.match(/(?:flat|save|get)\s*₹?\s*(\d+)/i);
        const pctMatch = combinedText.match(/(\d{1,2})\s*%/);
        const movMatch = combinedText.match(/(?:above|min(?:imum)?(?:\s+order)?(?:\s+value)?)\s*₹?\s*(\d+)/i);
        const upToMatch = combinedText.match(/up\s*to\s*₹?\s*(\d+)/i);

        const explicitDiscount = Number(c.discountAmount ?? c.flatAmount ?? 0);
        const explicitPercent = typeof c.percent === "number" ? c.percent : undefined;
        const isPercent = c.type === "PERCENT" || (!explicitDiscount && Boolean(explicitPercent || pctMatch));

        return {
          code: String(c.id ?? c.couponCode ?? c.code ?? ""),
          title,
          type: isPercent ? "PERCENT" : "FLAT",
          flatAmount: explicitDiscount || (!isPercent && flatMatch ? Number(flatMatch[1]) : undefined),
          percent: explicitPercent ?? (isPercent && pctMatch ? Number(pctMatch[1]) : undefined),
          maxDiscountCap:
            typeof c.maxDiscountCap === "number"
              ? c.maxDiscountCap
              : upToMatch
              ? Number(upToMatch[1])
              : undefined,
          minOrderValue: Number(c.minOrderValue ?? (movMatch ? Number(movMatch[1]) : 0)),
          applicable: c.applicable !== false,
          source:
            (c.source as CouponDefinition["source"]) ??
            (/student/i.test(title) ? "STUDENT_REWARDS" : "RESTAURANT"),
          paymentConstraint:
            (c.paymentConstraint as CouponDefinition["paymentConstraint"]) ??
            (/upi/i.test(combinedText) ? "UPI_ONLY" : "ANY")
        };
      }).filter((c) => c.code);

      const itemSubtotal = params.cartItems.reduce((sum, i) => sum + i.unitPrice * i.quantity, 0);
      const bestOpt = optimizeCoupons({
        itemSubtotal,
        coupons: parsedCoupons,
        studentRewardsVerified: params.studentRewardsVerified ?? false,
        paymentMode: params.paymentMode
      });

      const targetCode = params.preferredCouponCode ?? bestOpt.bestCoupon?.code;
      let appliedCoupon: AppliedCouponInfo | null = bestOpt.bestCoupon;

      // 3. apply_food_coupon
      if (targetCode) {
        try {
          await this.invokeTool({
            server: "swiggy-food",
            toolName: "apply_food_coupon",
            args: { couponCode: targetCode, addressId: params.addressId },
            requireAuth: true,
            allowRetry: true
          });
        } catch {
          appliedCoupon = null;
        }
      }

      // 4. get_food_cart
      const cartPayload = await this.invokeTool({
        server: "swiggy-food",
        toolName: "get_food_cart",
        args: { addressId: params.addressId, restaurantName: params.restaurantName },
        requireAuth: true,
        allowRetry: true
      });

      const cartData = asRecord(asRecord(cartPayload.data).data ?? cartPayload.data ?? cartPayload);
      if (!modifierIssue && typeof cartData.modifier_issue === "string" && cartData.modifier_issue.trim()) {
        modifierIssue = cartData.modifier_issue;
      }
      const cartValidAddons = parseValidAddonGroups(asArray(cartData.items));
      if (cartValidAddons.length > 0) {
        validAddons = cartValidAddons;
      }

      const pricing = asRecord(cartData.pricing ?? cartPayload.pricing);
      const offers = asRecord(cartData.offers ?? cartPayload.offers);
      const authoritativeToPay = Number(pricing.to_pay ?? pricing.toPay ?? 0);
      const liveCouponDiscount = Number(offers.coupon_discount ?? pricing.coupon_discount ?? 0);

      // Per Swiggy docs: coupon_applied with coupon_discount=0 means suggested-only, NOT applied!
      if (offers.coupon_applied && liveCouponDiscount > 0) {
        appliedCoupon = {
          code: String(offers.coupon_applied),
          title: appliedCoupon?.title ?? `Applied ${String(offers.coupon_applied)}`,
          discountAmount: liveCouponDiscount,
          minOrderValue: appliedCoupon?.minOrderValue ?? 0,
          source: appliedCoupon?.source ?? "RESTAURANT",
          paymentConstraint: appliedCoupon?.paymentConstraint ?? "ANY"
        };
      } else if (offers.coupon_applied && liveCouponDiscount === 0) {
        appliedCoupon = null;
      }

      const fallbackBill = calculateDeliveryBill({
        itemSubtotal,
        packagingFee: Number(pricing.packaging_fee ?? params.packagingFee ?? 15),
        deliveryFeeBase: Number(pricing.delivery_charge ?? params.deliveryFeeBase ?? 29),
        distanceKm: params.distanceKm,
        ecoSaverEnabled: params.ecoSaverEnabled ?? true,
        swiggyOneActive: params.swiggyOneActive ?? false,
        platformFee: Number(pricing.platform_fee ?? config.defaultPlatformFee),
        couponDiscount: liveCouponDiscount
      });

      const authoritativeBill: BillBreakdown =
        authoritativeToPay > 0
          ? {
              ...fallbackBill,
              netPayable: round2(authoritativeToPay),
              effectiveSavings: round2(
                Math.max(0, fallbackBill.grossWithoutDiscounts - authoritativeToPay)
              )
            }
          : fallbackBill;

      return {
        appliedCoupon,
        authoritativeBill,
        rawCartId:
          typeof cartData.cart_id === "string"
            ? cartData.cart_id
            : typeof cartData.cartId === "string"
            ? cartData.cartId
            : undefined,
        evaluatedCouponsCount: parsedCoupons.length,
        modifierIssue,
        validAddons: validAddons.length > 0 ? validAddons : undefined
      };
    });
  }

  async getPaymentOptions(params: { addressId?: string }): Promise<PaymentOptionsResponse> {
    const args: Record<string, unknown> = params.addressId ? { addressId: params.addressId } : {};
    const payload = await this.invokeTool({
      server: "swiggy-food",
      toolName: "get_payment_options",
      args,
      requireAuth: true,
      allowRetry: true
    });

    const data = asRecord(payload.data ?? payload);
    const methods: PaymentMethodOption[] = [];
    const seenIds = new Set<string>();

    const pushMethod = (m: PaymentMethodOption) => {
      const key = `${m.paymentMethodParam}:${m.id}:${m.generateUPIQR ? "qr" : ""}`;
      if (seenIds.has(key)) return;
      seenIds.add(key);
      methods.push(m);
    };

    const codObj = asRecord(data.cod);
    const codAvailable = Boolean(codObj.available);
    const swiggyMoneyObj = asRecord(data.swiggyMoney);
    const swiggyMoneyAvailable = Boolean(swiggyMoneyObj.available);

    for (const entry of asArray(data.allMethods)) {
      const m = asRecord(entry);
      const id = String(m.id ?? "");
      const groupName = String(m.groupName ?? "").toUpperCase();
      const displayName = String(m.displayName ?? id);
      if (!id) continue;
      if (m.enabled === false) continue;

      if (groupName.includes("SWIGGYPAY") || id === "SwiggyPay") {
        pushMethod({
          id,
          groupName: "SWIGGYPAY",
          displayName: displayName || "Swiggy Money",
          kind: "wallet",
          paymentMethodParam: "SwiggyPay",
          iconUrl: typeof m.iconUrl === "string" ? m.iconUrl : undefined,
          enabled: true
        });
      } else if (groupName.includes("COD") || groupName.includes("CASH") || id.toLowerCase() === "cash") {
        pushMethod({
          id,
          groupName: "COD",
          displayName: displayName || "Cash on Delivery",
          kind: "cod",
          paymentMethodParam: "Cash",
          iconUrl: typeof m.iconUrl === "string" ? m.iconUrl : undefined,
          enabled: true
        });
      } else if (m.kind === "qr") {
        pushMethod({
          id,
          groupName: groupName || "UPI",
          displayName: displayName || "UPI Scan QR",
          kind: "qr",
          paymentMethodParam: "UPI",
          generateUPIQR: true,
          iconUrl: typeof m.iconUrl === "string" ? m.iconUrl : undefined,
          enabled: true
        });
      } else {
        pushMethod({
          id,
          groupName: groupName || "UPI",
          displayName,
          kind: m.kind === "intent" ? "intent" : undefined,
          paymentMethodParam: "UPI",
          intentApp: id,
          iconUrl: typeof m.iconUrl === "string" ? m.iconUrl : undefined,
          enabled: true
        });
      }
    }

    if (codAvailable && !methods.some((m) => m.paymentMethodParam === "Cash")) {
      pushMethod({
        id: String(codObj.id ?? "cash"),
        groupName: "COD",
        displayName: String(codObj.displayName ?? "Cash on Delivery"),
        kind: "cod",
        paymentMethodParam: "Cash",
        enabled: true
      });
    }

    if (swiggyMoneyAvailable && !methods.some((m) => m.paymentMethodParam === "SwiggyPay")) {
      pushMethod({
        id: String(swiggyMoneyObj.id ?? "SwiggyPay"),
        groupName: "SWIGGYPAY",
        displayName: String(swiggyMoneyObj.displayName ?? "Swiggy Money"),
        kind: "wallet",
        paymentMethodParam: "SwiggyPay",
        enabled: true
      });
    }

    return {
      allMethods: methods,
      codAvailable,
      swiggyMoneyAvailable,
      paymentAmount: typeof data.paymentAmount === "string" ? data.paymentAmount : null,
      addressId: typeof data.addressId === "string" ? data.addressId : params.addressId,
      source: this.mode
    };
  }

  async placeFoodOrder(params: {
    addressId: string;
    paymentMethod: "Cash" | "UPI" | "SwiggyPay";
    intentApp?: string;
    generateUPIQR?: boolean;
    expectedTotal: number;
  }): Promise<{ orderId: string; status: string }> {
    if (params.expectedTotal > 1000) {
      throw new ExpectedBusinessError(
        `Builders Club ₹1,000 Safety Cap triggered: ₹${params.expectedTotal.toFixed(2)} > ₹1,000.`,
        400
      );
    }

    const args: Record<string, unknown> = {
      addressId: params.addressId,
      paymentMethod: params.paymentMethod,
      ...(params.paymentMethod === "UPI" && params.intentApp ? { intentApp: params.intentApp } : {}),
      ...(params.paymentMethod === "UPI" && params.generateUPIQR ? { generateUPIQR: true } : {}),
      ...(this.useOAuth ? {} : { expectedTotal: params.expectedTotal })
    };

    // NEVER auto-retry place_food_order (non-idempotent)
    const payload = await this.invokeTool({
      server: "swiggy-food",
      toolName: "place_food_order",
      args,
      requireAuth: true,
      allowRetry: false
    });

    const data = asRecord(payload.data ?? payload);
    return {
      orderId: String(data.orderId ?? data.order_id ?? "LIVE_ORD"),
      status: String(data.status ?? "ORDER_PLACED")
    };
  }

  async getFoodOrders(params: {
    addressId: string;
    activeOnly?: boolean;
    orderCount?: number;
  }): Promise<{ orders: FoodOrderSummary[]; statusMessage?: string }> {
    const args: Record<string, unknown> = {
      addressId: params.addressId,
      ...(params.activeOnly !== undefined ? { activeOnly: params.activeOnly } : {}),
      orderCount: Math.min(15, Math.max(1, params.orderCount ?? 5))
    };

    const payload = await this.invokeTool({
      server: "swiggy-food",
      toolName: "get_food_orders",
      args,
      requireAuth: true,
      allowRetry: true
    });

    const data = asRecord(payload.data ?? payload);
    const rawOrders = asArray(data.orders ?? payload.orders);
    const orders: FoodOrderSummary[] = rawOrders.map((entry) => {
      const o = asRecord(entry);
      return {
        orderId: String(o.orderId ?? o.order_id ?? ""),
        restaurantId: String(o.restaurantId ?? ""),
        restaurantName: String(o.restaurantName ?? ""),
        restaurantAreaName: typeof o.restaurantAreaName === "string" ? o.restaurantAreaName : undefined,
        orderTotal: String(o.orderTotal ?? ""),
        orderStatus: String(o.orderStatus ?? ""),
        orderDeliveryStatus: typeof o.orderDeliveryStatus === "string" ? o.orderDeliveryStatus : undefined,
        orderType: String(o.orderType ?? "FOOD"),
        orderedItems: String(o.orderedItems ?? ""),
        orderedTime: String(o.orderedTime ?? ""),
        isActiveOrder: Boolean(o.isActiveOrder)
      };
    }).filter((o) => o.orderId);

    return {
      orders,
      statusMessage: typeof data.statusMessage === "string" ? data.statusMessage : undefined
    };
  }

  async searchDineout(params: { query: string; lat: number; lng: number }): Promise<DineoutVenueSummary[]> {
    const cacheKey = `${this.scopeKey}:${this.dineoutUrl}:search:${params.lat.toFixed(3)},${params.lng.toFixed(3)}:${params.query}`;
    const payload = await this.invokeTool({
      server: "swiggy-dineout",
      toolName: "search_restaurants_dineout",
      args: { query: params.query, latitude: params.lat, longitude: params.lng },
      requireAuth: true,
      allowRetry: true,
      cacheKey,
      cacheTtlMs: 3 * 60 * 1000
    });

    const data = asRecord(payload.data ?? payload);
    const list = asArray(data.restaurants ?? payload.restaurants);
    return list.map((entry): DineoutVenueSummary => {
      const v = asRecord(entry);
      const distanceKm = parseDistanceKm(v.distanceKm, v.distance);
      const ratingObj = asRecord(v.rating);
      const ratingVal = Number(ratingObj.value ?? v.rating ?? 4.2);
      const ratingCnt = Number(ratingObj.count ?? v.ratingCount ?? 0);
      const offersArr = asArray(v.offers).map(asRecord);
      const availableDeals = asArray(v.availableDeals)
        .map((d) => String(asRecord(d).dealTitle ?? ""))
        .filter(Boolean);

      const offerTitle =
        typeof v.offerTitle === "string" && v.offerTitle.trim()
          ? v.offerTitle
          : typeof offersArr[0]?.offerTitle === "string" && offersArr[0].offerTitle.trim()
          ? offersArr[0].offerTitle
          : availableDeals[0] ?? "";

      const explicitDiscount =
        typeof v.discountPercent === "number" && Number.isFinite(v.discountPercent)
          ? v.discountPercent
          : extractDiscountPercent(offerTitle);

      return {
        id: String(v.id ?? v.restaurantId ?? ""),
        name: String(v.name ?? ""),
        locality: String(v.locality ?? v.area ?? ""),
        area: typeof v.area === "string" ? v.area : undefined,
        distanceKm,
        walkTimeMins: Number(v.walkTimeMins ?? Math.max(2, Math.round(distanceKm * 12))),
        rating: Number.isFinite(ratingVal) ? ratingVal : 4.2,
        ratingCount: Number.isFinite(ratingCnt) ? ratingCnt : 0,
        cuisines: asArray(v.cuisine ?? v.cuisines).map(String),
        costForTwo: String(v.costForTwo ?? ""),
        offerTitle,
        discountPercent: explicitDiscount,
        availableDeals: availableDeals.length > 0 ? availableDeals : undefined,
        menuItems: asArray(v.menuItems) as DineoutVenueSummary["menuItems"],
        slots: asArray(v.slots) as DineoutVenueSummary["slots"]
      };
    });
  }

  async getDineoutDetails(params: {
    restaurantId: string;
    lat: number;
    lng: number;
  }): Promise<DineoutVenueDetail> {
    const payload = await this.invokeTool({
      server: "swiggy-dineout",
      toolName: "get_restaurant_details",
      args: { restaurantId: params.restaurantId, latitude: params.lat, longitude: params.lng },
      requireAuth: true,
      allowRetry: true
    });
    // Handle nested official schema data.data.restaurant AND flat Local MCP schema
    const outer = asRecord(payload.data ?? payload);
    const inner = asRecord(outer.data ?? outer);
    const rest = asRecord(inner.restaurant ?? outer.restaurant ?? outer);
    const deals = asArray(rest.deals).map(asRecord);
    const bestDeal = deals.reduce<Record<string, unknown> | null>((acc, cur) => {
      if (!acc) return cur;
      return Number(cur.discountPercentage ?? 0) > Number(acc.discountPercentage ?? 0) ? cur : acc;
    }, null);
    const distanceKm = parseDistanceKm(rest.distanceKm, rest.distance);
    const explicitDiscount =
      typeof bestDeal?.discountPercentage === "number"
        ? bestDeal.discountPercentage
        : typeof rest.discountPercent === "number"
        ? rest.discountPercent
        : undefined;

    return {
      id: String(rest.id ?? rest.restaurantId ?? params.restaurantId),
      name: String(rest.name ?? ""),
      locality: String(rest.locality ?? rest.area ?? ""),
      area: typeof rest.area === "string" ? rest.area : undefined,
      distanceKm,
      walkTimeMins: Number(rest.walkTimeMins ?? Math.max(2, Math.round(distanceKm * 12))),
      rating: Number(rest.avgRating ?? rest.rating ?? 4.2),
      ratingCount: Number(String(rest.totalRatings ?? rest.ratingCount ?? "0").replace(/\D/g, "")) || 0,
      cuisines: asArray(rest.cuisines ?? rest.cuisine).map(String),
      costForTwo: String(rest.costForTwo ?? ""),
      offerTitle: String(bestDeal?.title ?? rest.offerTitle ?? ""),
      discountPercent: explicitDiscount,
      availableDeals: deals.map((d) => String(d.title ?? "")).filter(Boolean),
      menuItems: [],
      slots: [],
      address: typeof rest.address === "string" ? rest.address : undefined,
      timings: typeof rest.timings === "string" ? rest.timings : undefined,
      amenities: asArray(inner.amenities ?? outer.amenities).map(String)
    };
  }

  async getDineoutSlots(params: {
    restaurantId: string;
    lat: number;
    lng: number;
  }): Promise<DineoutSlot[]> {
    const payload = await this.invokeTool({
      server: "swiggy-dineout",
      toolName: "get_available_slots",
      args: {
        restaurantId: params.restaurantId,
        date: getTodayIstDateString(),
        latitude: params.lat,
        longitude: params.lng
      },
      requireAuth: true,
      allowRetry: true
    });
    const data = asRecord(payload.data ?? payload);
    const rawSlots = asArray(data.slots ?? payload.slots);

    return rawSlots
      .map((entry): DineoutSlot => {
        const s = asRecord(entry);
        const deals = asArray(s.deals).map(asRecord);
        const freeDeal = deals.find((d) => Boolean(d.isFree) && !d.soldOut);
        return {
          slotId: String(freeDeal?.slotId ?? s.slotId ?? s.id ?? ""),
          itemId: String(freeDeal?.itemId ?? s.itemId ?? ""),
          displayTime: String(s.displayTime ?? s.reservationTime ?? ""),
          reservationTime: String(s.reservationTime ?? ""),
          isFree: Boolean(freeDeal ?? s.isFree),
          availableInventory: Number(freeDeal?.availableInventory ?? s.availableInventory ?? 0),
          dealTitle: typeof freeDeal?.title === "string" ? freeDeal.title : undefined,
          discountPercentage:
            typeof freeDeal?.discountPercentage === "number" ? freeDeal.discountPercentage : undefined
        };
      })
      .filter((s) => s.availableInventory > 0 && s.isFree && s.slotId);
  }

  async bookDineoutTable(params: {
    restaurantId: string;
    slotId: string;
    itemId: string;
    reservationTime: string;
    guestCount: number;
    lat: number;
    lng: number;
  }): Promise<{ orderId: string; status: string }> {
    // NEVER auto-retry book_table (non-idempotent)
    const payload = await this.invokeTool({
      server: "swiggy-dineout",
      toolName: "book_table",
      args: {
        restaurantId: params.restaurantId,
        slotId: params.slotId,
        itemId: params.itemId,
        reservationTime: params.reservationTime,
        guestCount: params.guestCount,
        latitude: params.lat,
        longitude: params.lng
      },
      requireAuth: true,
      allowRetry: false
    });
    const data = asRecord(payload.data ?? payload);
    return {
      orderId: String(data.orderId ?? data.bookingId ?? "LIVE_DINE"),
      status: String(data.status ?? "BOOKED")
    };
  }
}
