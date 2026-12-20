import { Router, type Response } from "express";
import {
  CartLoadRequestSchema,
  CreateAddressInputSchema,
  DataSourceModeSchema,
  DeleteAddressRequestSchema,
  DineoutBookRequestSchema,
  OrderConfirmRequestSchema,
  SearchRequestSchema
} from "@swiggy-trueprice/shared";
import { swiggyOAuthManager } from "../mcp/oauthManager.js";
import { AuthRequiredError, ExpectedBusinessError, RateLimitError } from "../mcp/provider.interface.js";
import { loadSandboxFixtures } from "../mcp/sandboxMcpProvider.js";
import { McpTraceCollector } from "../mcp/traceCollector.js";
import { createMcpProvider, runTruePriceSearch } from "../orchestrator/truePriceOrchestrator.js";

export const truePriceRouter = Router();

function handleRouteError(res: Response, error: unknown) {
  if (error instanceof ExpectedBusinessError) {
    res.status(error.statusCode).json({
      error: error.message,
      reportId: error.reportId,
      reportHint: error.reportHint
    });
    return;
  }
  if (error instanceof AuthRequiredError) {
    res.status(401).json({ error: error.message, code: "AUTH_REQUIRED" });
    return;
  }
  if (error instanceof RateLimitError) {
    res.status(429).json({
      error: error.message,
      code: "RATE_LIMITED",
      retryAfterSeconds: error.retryAfterSeconds
    });
    return;
  }
  res.status(500).json({
    error: error instanceof Error ? error.message : "Unexpected internal server error"
  });
}

truePriceRouter.get("/sandbox/presets", (_req, res) => {
  const fixtures = loadSandboxFixtures();
  res.json({
    campusPresets: fixtures.campusPresets,
    quickPrompts: fixtures.quickPrompts
  });
});

truePriceRouter.get("/trueprice/addresses", async (req, res) => {
  const modeParse = DataSourceModeSchema.safeParse(req.query.mode ?? "SANDBOX");
  const mode = modeParse.success ? modeParse.data : "SANDBOX";
  const page = Math.max(1, Number(req.query.page ?? 1) || 1);

  try {
    const oauthSession = swiggyOAuthManager.createRequestSession(req, res);
    const provider = await createMcpProvider(mode, undefined, oauthSession);
    const data = await provider.getAddresses(page);
    res.json(data);
  } catch (error) {
    handleRouteError(res, error);
  }
});

truePriceRouter.post("/trueprice/addresses", async (req, res) => {
  const modeParse = DataSourceModeSchema.safeParse(req.body?.mode ?? "SANDBOX");
  const mode = modeParse.success ? modeParse.data : "SANDBOX";
  const parsed = CreateAddressInputSchema.safeParse(req.body?.address);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid address input", details: parsed.error.flatten() });
    return;
  }

  try {
    const oauthSession = swiggyOAuthManager.createRequestSession(req, res);
    const provider = await createMcpProvider(mode, undefined, oauthSession);
    const created = await provider.createAddress(parsed.data);
    res.status(201).json(created);
  } catch (error) {
    handleRouteError(res, error);
  }
});

truePriceRouter.delete("/trueprice/addresses/:addressId", async (req, res) => {
  const parsed = DeleteAddressRequestSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      error: "Explicit userConfirmed: true is required to delete an address.",
      details: parsed.error.flatten()
    });
    return;
  }

  try {
    const oauthSession = swiggyOAuthManager.createRequestSession(req, res);
    const provider = await createMcpProvider(parsed.data.mode, undefined, oauthSession);
    const result = await provider.deleteAddress(req.params.addressId);
    res.json(result);
  } catch (error) {
    handleRouteError(res, error);
  }
});

truePriceRouter.post("/trueprice/search", async (req, res) => {
  const parsed = SearchRequestSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid search request", details: parsed.error.flatten() });
    return;
  }

  try {
    const oauthSession = swiggyOAuthManager.createRequestSession(req, res);
    const sessionId = typeof req.headers["x-session-id"] === "string" ? req.headers["x-session-id"] : "default";
    const result = await runTruePriceSearch({
      query: parsed.data.query,
      context: parsed.data.context,
      intentOverride: parsed.data.intentOverride,
      sessionId,
      oauthSession
    });
    res.json(result);
  } catch (error) {
    handleRouteError(res, error);
  }
});

truePriceRouter.post("/trueprice/search/stream", async (req, res) => {
  const parsed = SearchRequestSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid search request", details: parsed.error.flatten() });
    return;
  }

  const oauthSession = swiggyOAuthManager.createRequestSession(req, res);
  // Pre-flight refresh BEFORE flushing SSE headers so updated chunked Set-Cookie headers can be sent!
  if (parsed.data.context.mode === "LIVE_MCP") {
    const token = await oauthSession.getValidAccessToken(false);
    if (!token) {
      res.status(401).json({
        error: "Connect your Swiggy account via OAuth 2.1 to use Live MCP.",
        code: "AUTH_REQUIRED"
      });
      return;
    }
  }

  res.setHeader("Content-Type", "text/event-stream");
  res.setHeader("Cache-Control", "no-cache");
  res.setHeader("Connection", "keep-alive");
  res.flushHeaders?.();

  const sendEvent = (event: string, data: unknown) => {
    res.write(`event: ${event}\n`);
    res.write(`data: ${JSON.stringify(data)}\n\n`);
  };

  try {
    const sessionId = typeof req.headers["x-session-id"] === "string" ? req.headers["x-session-id"] : "default";
    const result = await runTruePriceSearch({
      query: parsed.data.query,
      context: parsed.data.context,
      intentOverride: parsed.data.intentOverride,
      sessionId,
      oauthSession,
      onStep: (step) => sendEvent("step", step)
    });
    sendEvent("result", result);
    res.end();
  } catch (error) {
    const code =
      error instanceof AuthRequiredError
        ? "AUTH_REQUIRED"
        : error instanceof RateLimitError
        ? "RATE_LIMITED"
        : "STREAM_ERROR";
    sendEvent("error", {
      error: error instanceof Error ? error.message : "Search stream failed",
      code,
      retryAfterSeconds: error instanceof RateLimitError ? error.retryAfterSeconds : undefined
    });
    res.end();
  }
});

truePriceRouter.post("/trueprice/cart/load", async (req, res) => {
  const parsed = CartLoadRequestSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid cart load request", details: parsed.error.flatten() });
    return;
  }

  const trace = new McpTraceCollector();
  try {
    const {
      cartCandidateId,
      restaurantId,
      restaurantName,
      items,
      couponCode,
      estimatedNetPayable,
      distanceKm,
      packagingFee,
      deliveryFeeBase,
      context
    } = parsed.data;

    const oauthSession = swiggyOAuthManager.createRequestSession(req, res);
    const provider = await createMcpProvider(context.mode, trace, oauthSession);
    const sessionId = typeof req.headers["x-session-id"] === "string" ? req.headers["x-session-id"] : "default";

    if (context.mode === "LIVE_MCP" && !context.addressId) {
      res.status(400).json({
        error: "Select or create a saved Swiggy delivery address before loading a live cart.",
        code: "ADDRESS_REQUIRED"
      });
      return;
    }

    const resolvedAddressId = context.addressId ?? "addr_campus_gate_1";

    const probe = await provider.probeLiveCart({
      sessionId,
      addressId: resolvedAddressId,
      restaurantId,
      restaurantName,
      cartItems: items,
      paymentMode: context.paymentMode,
      preferredCouponCode: couponCode ?? undefined,
      studentRewardsVerified: context.studentRewardsVerified,
      ecoSaverEnabled: context.ecoSaverEnabled,
      swiggyOneActive: context.swiggyOneActive,
      distanceKm,
      packagingFee,
      deliveryFeeBase
    });

    const priceDeltaInr =
      typeof estimatedNetPayable === "number"
        ? Math.round((probe.authoritativeBill.netPayable - estimatedNetPayable) * 100) / 100
        : 0;

    res.json({
      cartCandidateId,
      restaurantId,
      restaurantName,
      items,
      appliedCoupon: probe.appliedCoupon,
      bill: probe.authoritativeBill,
      pricingStatus: "LIVE_CART_VERIFIED",
      priceLockExpiresAt: new Date(Date.now() + 5 * 60 * 1000).toISOString(),
      priceDeltaInr,
      rawCartId: probe.rawCartId,
      modifierIssue: probe.modifierIssue,
      validAddons: probe.validAddons,
      mcpTrace: trace.getEvents()
    });
  } catch (error) {
    handleRouteError(res, error);
  }
});

truePriceRouter.get("/trueprice/cart/payment-options", async (req, res) => {
  const modeParse = DataSourceModeSchema.safeParse(req.query.mode ?? "SANDBOX");
  const mode = modeParse.success ? modeParse.data : "SANDBOX";
  const addressId = typeof req.query.addressId === "string" && req.query.addressId.trim()
    ? req.query.addressId.trim()
    : undefined;

  if (mode === "LIVE_MCP" && !addressId) {
    res.status(400).json({
      error: "Select a saved Swiggy address before fetching live payment options.",
      code: "ADDRESS_REQUIRED"
    });
    return;
  }

  const trace = new McpTraceCollector();
  try {
    const oauthSession = swiggyOAuthManager.createRequestSession(req, res);
    const provider = await createMcpProvider(mode, trace, oauthSession);
    const options = await provider.getPaymentOptions({ addressId });
    res.json({ ...options, mcpTrace: trace.getEvents() });
  } catch (error) {
    handleRouteError(res, error);
  }
});

truePriceRouter.get("/trueprice/orders", async (req, res) => {
  const modeParse = DataSourceModeSchema.safeParse(req.query.mode ?? "SANDBOX");
  const mode = modeParse.success ? modeParse.data : "SANDBOX";
  const addressId = typeof req.query.addressId === "string" && req.query.addressId.trim()
    ? req.query.addressId.trim()
    : "";
  const activeOnly = req.query.activeOnly === "true";
  const orderCount = Math.min(15, Math.max(1, Number(req.query.orderCount ?? 5) || 5));

  if (mode === "LIVE_MCP" && !addressId) {
    res.status(400).json({
      error: "Select a saved Swiggy address before checking recent orders.",
      code: "ADDRESS_REQUIRED"
    });
    return;
  }

  const trace = new McpTraceCollector();
  try {
    const oauthSession = swiggyOAuthManager.createRequestSession(req, res);
    const provider = await createMcpProvider(mode, trace, oauthSession);
    const data = await provider.getFoodOrders({
      addressId: addressId || "addr_campus_gate_1",
      activeOnly,
      orderCount
    });
    res.json({ ...data, mcpTrace: trace.getEvents() });
  } catch (error) {
    handleRouteError(res, error);
  }
});

truePriceRouter.post("/trueprice/order/confirm", async (req, res) => {
  const parsed = OrderConfirmRequestSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Order confirmation invalid", details: parsed.error.flatten() });
    return;
  }

  if (parsed.data.context.mode === "LIVE_MCP" && parsed.data.addressId === "addr_campus_gate_1") {
    res.status(400).json({
      error: "Cannot place a live Swiggy order with the sandbox campus addressId. Select a real saved Swiggy address.",
      code: "ADDRESS_REQUIRED"
    });
    return;
  }

  if (parsed.data.expectedTotal > 1000) {
    res.status(400).json({
      error: `Builders Club ₹1,000 Safety Cap exceeded (₹${parsed.data.expectedTotal.toFixed(2)}).`
    });
    return;
  }

  const trace = new McpTraceCollector();
  try {
    const oauthSession = swiggyOAuthManager.createRequestSession(req, res);
    const provider = await createMcpProvider(parsed.data.context.mode, trace, oauthSession);
    const result = await provider.placeFoodOrder({
      addressId: parsed.data.addressId,
      paymentMethod: parsed.data.paymentMethod,
      intentApp: parsed.data.intentApp,
      generateUPIQR: parsed.data.generateUPIQR,
      expectedTotal: parsed.data.expectedTotal
    });
    res.json({ ...result, mcpTrace: trace.getEvents() });
  } catch (error) {
    handleRouteError(res, error);
  }
});

truePriceRouter.get("/trueprice/dineout/slots", async (req, res) => {
  const restaurantId = typeof req.query.restaurantId === "string" ? req.query.restaurantId : "";
  const lat = Number(req.query.lat ?? 30.5161);
  const lng = Number(req.query.lng ?? 76.6598);
  const modeParse = DataSourceModeSchema.safeParse(req.query.mode ?? "SANDBOX");
  const mode = modeParse.success ? modeParse.data : "SANDBOX";

  if (!restaurantId) {
    res.status(400).json({ error: "restaurantId query param is required." });
    return;
  }

  const trace = new McpTraceCollector();
  try {
    const oauthSession = swiggyOAuthManager.createRequestSession(req, res);
    const provider = await createMcpProvider(mode, trace, oauthSession);
    const slots = await provider.getDineoutSlots({ restaurantId, lat, lng });
    res.json({ restaurantId, slots, mcpTrace: trace.getEvents() });
  } catch (error) {
    handleRouteError(res, error);
  }
});

truePriceRouter.post("/trueprice/dineout/book", async (req, res) => {
  const parsed = DineoutBookRequestSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Dineout booking confirmation invalid", details: parsed.error.flatten() });
    return;
  }

  const trace = new McpTraceCollector();
  try {
    const oauthSession = swiggyOAuthManager.createRequestSession(req, res);
    const provider = await createMcpProvider(parsed.data.mode, trace, oauthSession);
    const booking = await provider.bookDineoutTable({
      restaurantId: parsed.data.restaurantId,
      slotId: parsed.data.slotId,
      itemId: parsed.data.itemId,
      reservationTime: parsed.data.reservationTime,
      guestCount: parsed.data.guestCount,
      lat: parsed.data.latitude,
      lng: parsed.data.longitude
    });
    res.json({ ...booking, mcpTrace: trace.getEvents() });
  } catch (error) {
    handleRouteError(res, error);
  }
});
