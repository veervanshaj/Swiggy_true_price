import type {
  AddressListResponse,
  AppliedCouponInfo,
  BillBreakdown,
  CartLineItem,
  CartValidAddonGroup,
  CreateAddressInput,
  CreateAddressResponse,
  DataSourceMode,
  DineoutSlot,
  FoodOrderSummary,
  McpTraceEvent,
  ParsedBudgetIntent,
  PaymentOptionsResponse,
  PricingVerificationStatus,
  SearchStreamStepEvent,
  TruePriceSearchResponse,
  UserContext
} from "@swiggy-trueprice/shared";

const SESSION_ID = (() => {
  const key = "trueprice_session_id";
  const existing = typeof window !== "undefined" ? window.sessionStorage.getItem(key) : null;
  if (existing) return existing;
  const fresh = `tp_${Math.random().toString(36).slice(2, 10)}`;
  if (typeof window !== "undefined") window.sessionStorage.setItem(key, fresh);
  return fresh;
})();

export interface HealthResponse {
  ok: boolean;
  oauthConnected: boolean;
  tokenExpiresInSeconds?: number;
  tenantId?: string;
  localMcpConnected?: boolean;
  geminiConfigured: boolean;
  servers: { food: string; dineout: string; localFood?: string; localDineout?: string };
}

export interface SandboxPresetsResponse {
  campusPresets: Array<{
    campusId: string;
    label: string;
    latitude: number;
    longitude: number;
    defaultAddressId: string;
  }>;
  quickPrompts: Array<{ label: string; query: string }>;
}

export interface CartLoadResponse {
  cartCandidateId: string;
  restaurantId: string;
  restaurantName: string;
  items: CartLineItem[];
  appliedCoupon: AppliedCouponInfo | null;
  bill: BillBreakdown;
  pricingStatus: PricingVerificationStatus;
  priceLockExpiresAt: string;
  priceDeltaInr: number;
  rawCartId?: string;
  modifierIssue?: string;
  validAddons?: CartValidAddonGroup[];
  mcpTrace: McpTraceEvent[];
}

export async function fetchHealth(): Promise<HealthResponse> {
  const res = await fetch("/api/health", { credentials: "include" });
  if (!res.ok) throw new Error("API health check failed");
  return res.json();
}

export async function fetchSandboxPresets(): Promise<SandboxPresetsResponse> {
  const res = await fetch("/api/sandbox/presets", { credentials: "include" });
  if (!res.ok) throw new Error("Failed to load sandbox presets");
  return res.json();
}

export async function fetchAddresses(mode: DataSourceMode, page = 1): Promise<AddressListResponse> {
  const res = await fetch(`/api/trueprice/addresses?mode=${mode}&page=${page}`, {
    credentials: "include"
  });
  const json = await res.json();
  if (!res.ok) {
    throw Object.assign(new Error(json.error ?? "Failed to load addresses"), {
      status: res.status,
      code: json.code
    });
  }
  return json;
}

export async function createSwiggyAddress(
  mode: DataSourceMode,
  address: CreateAddressInput
): Promise<CreateAddressResponse> {
  const res = await fetch("/api/trueprice/addresses", {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ mode, address })
  });
  const json = await res.json();
  if (!res.ok) {
    throw new Error(json.error ?? "Failed to create address");
  }
  return json;
}

export async function deleteSwiggyAddress(
  mode: DataSourceMode,
  addressId: string
): Promise<{ ok: boolean; deletedAddressId: string }> {
  const res = await fetch(`/api/trueprice/addresses/${encodeURIComponent(addressId)}`, {
    method: "DELETE",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ mode, userConfirmed: true })
  });
  const json = await res.json();
  if (!res.ok) {
    throw new Error(json.error ?? "Failed to delete address");
  }
  return json;
}

export async function streamTruePriceSearch(params: {
  query: string;
  context: UserContext;
  intentOverride?: Partial<ParsedBudgetIntent>;
  onStep: (step: SearchStreamStepEvent) => void;
}): Promise<TruePriceSearchResponse> {
  const res = await fetch("/api/trueprice/search/stream", {
    method: "POST",
    credentials: "include",
    headers: {
      "Content-Type": "application/json",
      "x-session-id": SESSION_ID
    },
    body: JSON.stringify({
      query: params.query,
      context: params.context,
      intentOverride: params.intentOverride
    })
  });

  if (!res.ok || !res.body) {
    const errText = await res.text().catch(() => "Search stream failed");
    throw new Error(errText);
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let finalResult: TruePriceSearchResponse | null = null;

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    const chunks = buffer.split("\n\n");
    buffer = chunks.pop() ?? "";

    for (const chunk of chunks) {
      const lines = chunk.split("\n");
      let eventName = "message";
      let dataStr = "";
      for (const line of lines) {
        if (line.startsWith("event:")) {
          eventName = line.slice(6).trim();
        } else if (line.startsWith("data:")) {
          dataStr += line.slice(5).trim();
        }
      }
      if (!dataStr) continue;
      const parsed = JSON.parse(dataStr);
      if (eventName === "step") {
        params.onStep(parsed as SearchStreamStepEvent);
      } else if (eventName === "result") {
        finalResult = parsed as TruePriceSearchResponse;
      } else if (eventName === "error") {
        throw Object.assign(new Error(parsed.error ?? "Stream error"), {
          code: parsed.code,
          retryAfterSeconds: parsed.retryAfterSeconds
        });
      }
    }
  }

  if (!finalResult) {
    throw new Error("Search stream ended without a result payload.");
  }
  return finalResult;
}

export async function loadPreBuiltCart(params: {
  cartCandidateId: string;
  restaurantId: string;
  restaurantName: string;
  items: CartLineItem[];
  couponCode: string | null;
  estimatedNetPayable: number;
  distanceKm: number;
  packagingFee: number;
  deliveryFeeBase: number;
  context: UserContext;
}): Promise<CartLoadResponse> {
  const res = await fetch("/api/trueprice/cart/load", {
    method: "POST",
    credentials: "include",
    headers: {
      "Content-Type": "application/json",
      "x-session-id": SESSION_ID
    },
    body: JSON.stringify(params)
  });
  const json = await res.json();
  if (!res.ok) {
    throw Object.assign(new Error(json.error ?? "Failed to load cart"), { code: json.code });
  }
  return json;
}

export async function fetchPaymentOptions(params: {
  mode: DataSourceMode;
  addressId?: string;
}): Promise<PaymentOptionsResponse & { mcpTrace: McpTraceEvent[] }> {
  const qs = new URLSearchParams({ mode: params.mode });
  if (params.addressId) qs.set("addressId", params.addressId);
  const res = await fetch(`/api/trueprice/cart/payment-options?${qs.toString()}`, {
    credentials: "include"
  });
  const json = await res.json();
  if (!res.ok) {
    throw Object.assign(new Error(json.error ?? "Failed to fetch payment options"), {
      code: json.code
    });
  }
  return json;
}

export async function fetchRecentFoodOrders(params: {
  mode: DataSourceMode;
  addressId?: string;
  activeOnly?: boolean;
  orderCount?: number;
}): Promise<{ orders: FoodOrderSummary[]; statusMessage?: string; mcpTrace: McpTraceEvent[] }> {
  const qs = new URLSearchParams({
    mode: params.mode,
    orderCount: String(params.orderCount ?? 5)
  });
  if (params.addressId) qs.set("addressId", params.addressId);
  if (params.activeOnly) qs.set("activeOnly", "true");
  const res = await fetch(`/api/trueprice/orders?${qs.toString()}`, {
    credentials: "include"
  });
  const json = await res.json();
  if (!res.ok) {
    throw Object.assign(new Error(json.error ?? "Failed to fetch recent orders"), {
      code: json.code
    });
  }
  return json;
}

export async function confirmFoodOrder(params: {
  addressId: string;
  paymentMethod: "Cash" | "UPI" | "SwiggyPay";
  intentApp?: string;
  generateUPIQR?: boolean;
  expectedTotal: number;
  context: UserContext;
}): Promise<{ orderId: string; status: string; mcpTrace: McpTraceEvent[] }> {
  const res = await fetch("/api/trueprice/order/confirm", {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...params, userConfirmed: true })
  });
  const json = await res.json();
  if (!res.ok) {
    throw Object.assign(new Error(json.error ?? "Failed to place order"), {
      status: res.status,
      code: json.code
    });
  }
  return json;
}

export async function fetchDineoutSlots(params: {
  restaurantId: string;
  lat: number;
  lng: number;
  mode: DataSourceMode;
}): Promise<{ slots: DineoutSlot[]; mcpTrace: McpTraceEvent[] }> {
  const qs = new URLSearchParams({
    restaurantId: params.restaurantId,
    lat: String(params.lat),
    lng: String(params.lng),
    mode: params.mode
  });
  const res = await fetch(`/api/trueprice/dineout/slots?${qs.toString()}`, {
    credentials: "include"
  });
  const json = await res.json();
  if (!res.ok) throw new Error(json.error ?? "Failed to fetch slots");
  return json;
}

export async function bookDineoutSlot(params: {
  restaurantId: string;
  restaurantName: string;
  slotId: string;
  itemId: string;
  reservationTime: string;
  guestCount: number;
  latitude: number;
  longitude: number;
  mode: DataSourceMode;
}): Promise<{ orderId: string; status: string; mcpTrace: McpTraceEvent[] }> {
  const res = await fetch("/api/trueprice/dineout/book", {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...params, userConfirmed: true })
  });
  const json = await res.json();
  if (!res.ok) throw new Error(json.error ?? "Booking failed");
  return json;
}

export async function startSwiggyOAuth(): Promise<string> {
  const res = await fetch("/api/auth/swiggy/start?format=json", { credentials: "include" });
  const json = await res.json();
  if (!res.ok || !json.authorizeUrl) {
    throw new Error(json.error ?? "Unable to start Swiggy OAuth 2.1 flow");
  }
  return json.authorizeUrl as string;
}

export async function logoutSwiggyOAuth(): Promise<void> {
  await fetch("/api/auth/swiggy/logout", { method: "POST", credentials: "include" });
}
