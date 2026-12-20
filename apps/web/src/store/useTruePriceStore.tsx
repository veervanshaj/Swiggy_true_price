import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import type {
  AddressSummary,
  CreateAddressInput,
  DataSourceMode,
  DineoutComparisonCard,
  McpTraceEvent,
  ParsedBudgetIntent,
  RankedCartResult,
  SearchStreamStepEvent,
  SortMode,
  StoreCountFilter,
  TruePriceSearchResponse,
  UserContext
} from "@swiggy-trueprice/shared";
import {
  createSwiggyAddress,
  deleteSwiggyAddress,
  fetchAddresses,
  fetchHealth,
  fetchSandboxPresets,
  logoutSwiggyOAuth,
  startSwiggyOAuth,
  streamTruePriceSearch,
  type SandboxPresetsResponse
} from "../api/client";

interface TruePriceStoreValue {
  query: string;
  setQuery: (q: string) => void;
  context: UserContext;
  updateContext: (patch: Partial<UserContext>, autoResearch?: boolean) => void;
  presets: SandboxPresetsResponse;
  oauthConnected: boolean;
  localMcpConnected: boolean;
  addresses: AddressSummary[];
  addressesLoading: boolean;
  addressesHasMore: boolean;
  loadMoreAddresses: () => Promise<void>;
  refreshAddresses: (modeOverride?: DataSourceMode) => Promise<void>;
  addAddress: (input: CreateAddressInput) => Promise<void>;
  removeAddress: (addressId: string) => Promise<void>;
  dineoutCoordSource: "GPS" | "CAMPUS_PRESET" | "UNAVAILABLE";
  requestBrowserGps: () => void;
  resetDineoutCoords: () => void;

  isSearching: boolean;
  steps: SearchStreamStepEvent[];
  searchError: string | null;
  searchErrorCode: string | null;
  searchResult: TruePriceSearchResponse | null;
  sortMode: SortMode;
  setSortMode: (m: SortMode) => void;
  storeFilter: StoreCountFilter;
  setStoreFilter: (f: StoreCountFilter) => void;
  runSearch: (queryOverride?: string, intentOverride?: Partial<ParsedBudgetIntent>, contextOverride?: UserContext) => Promise<void>;

  inspectorOpen: boolean;
  setInspectorOpen: React.Dispatch<React.SetStateAction<boolean>>;
  selectedScoreCard: RankedCartResult | null;
  setSelectedScoreCard: (c: RankedCartResult | null) => void;
  extraTraceEvents: McpTraceEvent[];
  appendTraceEvents: (events: McpTraceEvent[]) => void;

  cartSheetCard: RankedCartResult | null;
  openCartSheet: (card: RankedCartResult) => void;
  closeCartSheet: () => void;

  dineoutModalCard: DineoutComparisonCard | null;
  openDineoutModal: (card: DineoutComparisonCard) => void;
  closeDineoutModal: () => void;

  addressModalOpen: boolean;
  setAddressModalOpen: (v: boolean) => void;
  oauthModalOpen: boolean;
  setOauthModalOpen: (v: boolean) => void;
  connectLiveSwiggy: () => Promise<void>;
  disconnectLiveSwiggy: () => Promise<void>;
}

const TruePriceContext = createContext<TruePriceStoreValue | null>(null);

const DEFAULT_CONTEXT: UserContext = {
  campusId: "chitkara-pb",
  label: "Chitkara University Gate 1, Rajpura",
  addressId: "addr_campus_gate_1",
  latitude: 30.5161,
  longitude: 76.6598,
  studentRewardsVerified: true,
  swiggyOneActive: false,
  ecoSaverEnabled: true,
  paymentMode: "UPI",
  weatherCondition: "CLEAR",
  mode: "SANDBOX",
  autoVerifyTopN: 0,
  fulfillmentPreference: "BOTH"
};

export function TruePriceProvider({ children }: { children: React.ReactNode }) {
  const [query, setQuery] = useState("veg pizza and fries under ₹200");
  const [context, setContext] = useState<UserContext>(DEFAULT_CONTEXT);
  const [presets, setPresets] = useState<SandboxPresetsResponse>({
    campusPresets: [
      {
        campusId: "chitkara-pb",
        label: "Chitkara University Gate 1, Rajpura",
        latitude: 30.5161,
        longitude: 76.6598,
        defaultAddressId: "addr_campus_gate_1"
      }
    ],
    quickPrompts: []
  });

  const [oauthConnected, setOauthConnected] = useState(false);
  const [localMcpConnected, setLocalMcpConnected] = useState(false);
  const [addresses, setAddresses] = useState<AddressSummary[]>([]);
  const [addressesLoading, setAddressesLoading] = useState(false);
  const [addressPage, setAddressPage] = useState(1);
  const [addressesHasMore, setAddressesHasMore] = useState(false);
  const [dineoutCoordSource, setDineoutCoordSource] = useState<"GPS" | "CAMPUS_PRESET" | "UNAVAILABLE">("CAMPUS_PRESET");

  const [isSearching, setIsSearching] = useState(false);
  const [steps, setSteps] = useState<SearchStreamStepEvent[]>([]);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [searchErrorCode, setSearchErrorCode] = useState<string | null>(null);
  const [searchResult, setSearchResult] = useState<TruePriceSearchResponse | null>(null);
  const [sortMode, setSortMode] = useState<SortMode>("CHEAP_TO_MAX");
  const [storeFilter, setStoreFilter] = useState<StoreCountFilter>("ALL");

  const [inspectorOpen, setInspectorOpen] = useState(false);
  const [selectedScoreCard, setSelectedScoreCard] = useState<RankedCartResult | null>(null);
  const [extraTraceEvents, setExtraTraceEvents] = useState<McpTraceEvent[]>([]);

  const [cartSheetCard, setCartSheetCard] = useState<RankedCartResult | null>(null);
  const [dineoutModalCard, setDineoutModalCard] = useState<DineoutComparisonCard | null>(null);
  const [addressModalOpen, setAddressModalOpen] = useState(false);
  const [oauthModalOpen, setOauthModalOpen] = useState(false);

  const lastQueryRef = useRef(query);
  const lastIntentOverrideRef = useRef<Partial<ParsedBudgetIntent> | undefined>(undefined);

  const refreshAddresses = useCallback(
    async (modeOverride?: DataSourceMode) => {
      const targetMode = modeOverride ?? context.mode;
      if (targetMode === "LIVE_MCP" && !oauthConnected) {
        return;
      }
      setAddressesLoading(true);
      try {
        const res = await fetchAddresses(targetMode, 1);
        setAddresses(res.addresses);
        setAddressPage(1);
        setAddressesHasMore(res.pagination.hasMore);
        if (res.defaultAddressId) {
          setContext((prev) => ({
            ...prev,
            addressId:
              prev.addressId && res.addresses.some((a) => a.id === prev.addressId)
                ? prev.addressId
                : res.defaultAddressId ?? undefined
          }));
        } else if (res.addresses[0]) {
          setContext((prev) => ({ ...prev, addressId: res.addresses[0].id }));
        }
      } catch {
        // Handled cleanly in UI
      } finally {
        setAddressesLoading(false);
      }
    },
    [context.mode, oauthConnected]
  );

  const loadMoreAddresses = useCallback(async () => {
    if (!addressesHasMore || addressesLoading) return;
    setAddressesLoading(true);
    try {
      const nextPage = addressPage + 1;
      const res = await fetchAddresses(context.mode, nextPage);
      setAddresses((prev) => [...prev, ...res.addresses]);
      setAddressPage(nextPage);
      setAddressesHasMore(res.pagination.hasMore);
    } finally {
      setAddressesLoading(false);
    }
  }, [addressPage, addressesHasMore, addressesLoading, context.mode]);

  const addAddress = useCallback(
    async (input: CreateAddressInput) => {
      const created = await createSwiggyAddress(context.mode, input);
      setAddresses((prev) => [created.address, ...prev]);
      setContext((prev) => ({ ...prev, addressId: created.addressId }));
    },
    [context.mode]
  );

  const removeAddress = useCallback(
    async (addressId: string) => {
      await deleteSwiggyAddress(context.mode, addressId);
      setAddresses((prev) => {
        const remaining = prev.filter((a) => a.id !== addressId);
        setContext((ctx) => ({
          ...ctx,
          addressId: ctx.addressId === addressId ? remaining[0]?.id : ctx.addressId
        }));
        return remaining;
      });
    },
    [context.mode]
  );

  const requestBrowserGps = useCallback(() => {
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      setDineoutCoordSource("UNAVAILABLE");
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setDineoutCoordSource("GPS");
        setContext((prev) => ({
          ...prev,
          latitude: Number(pos.coords.latitude.toFixed(5)),
          longitude: Number(pos.coords.longitude.toFixed(5))
        }));
      },
      () => {
        setDineoutCoordSource("CAMPUS_PRESET");
      },
      { timeout: 3500 }
    );
  }, []);

  const resetDineoutCoords = useCallback(() => {
    setDineoutCoordSource("CAMPUS_PRESET");
    setContext((prev) => ({
      ...prev,
      latitude: 30.5161,
      longitude: 76.6598
    }));
  }, []);

  const runSearch = useCallback(
    async (
      queryOverride?: string,
      intentOverride?: Partial<ParsedBudgetIntent>,
      contextOverride?: UserContext
    ) => {
      const activeQuery = (queryOverride ?? query).trim();
      if (!activeQuery) return;
      const activeContext = contextOverride ?? context;

      lastQueryRef.current = activeQuery;
      lastIntentOverrideRef.current = intentOverride;
      if (queryOverride !== undefined) setQuery(queryOverride);

      setIsSearching(true);
      setSteps([]);
      setSearchError(null);
      setSearchErrorCode(null);
      setExtraTraceEvents([]);

      try {
        const result = await streamTruePriceSearch({
          query: activeQuery,
          context: activeContext,
          intentOverride,
          onStep: (step) => {
            setSteps((prev) => [...prev, step]);
          }
        });
        setSearchResult(result);
        const bestPick =
          result.results.find((r) => r.cartCandidateId === result.meta.bestSmartPickCartId) ??
          result.results[0] ??
          result.nearMisses[0] ??
          null;
        setSelectedScoreCard(bestPick);
      } catch (err) {
        const errorObj = err as Error & { code?: string };
        if (errorObj.code === "AUTH_REQUIRED") {
          setOauthConnected(false);
          setOauthModalOpen(true);
        }
        setSearchErrorCode(errorObj.code ?? "ERROR");
        setSearchError(errorObj.message || "Unable to complete search.");
        setSearchResult(null);
      } finally {
        setIsSearching(false);
      }
    },
    [context, query]
  );

  const updateContext = useCallback(
    (patch: Partial<UserContext>, autoResearch = false) => {
      setContext((prev) => {
        const switchingToLive = patch.mode === "LIVE_MCP" && prev.mode !== "LIVE_MCP";
        const switchingToSandbox = patch.mode === "SANDBOX" && prev.mode !== "SANDBOX";
        const modeDefaults: Partial<UserContext> = switchingToLive
          ? {
              studentRewardsVerified: patch.studentRewardsVerified ?? false,
              addressId:
                patch.addressId ??
                (prev.addressId && prev.addressId !== "addr_campus_gate_1" ? prev.addressId : undefined)
            }
          : switchingToSandbox
          ? { studentRewardsVerified: patch.studentRewardsVerified ?? true }
          : {};

        const next = { ...prev, ...modeDefaults, ...patch };
        if (switchingToLive && dineoutCoordSource !== "GPS") {
          queueMicrotask(() => requestBrowserGps());
        }
        if (autoResearch && searchResult) {
          queueMicrotask(() => {
            void runSearch(lastQueryRef.current, lastIntentOverrideRef.current, next);
          });
        }
        return next;
      });
    },
    [dineoutCoordSource, requestBrowserGps, runSearch, searchResult]
  );

  const connectLiveSwiggy = useCallback(async () => {
    const url = await startSwiggyOAuth();
    window.location.href = url;
  }, []);

  const disconnectLiveSwiggy = useCallback(async () => {
    await logoutSwiggyOAuth();
    setOauthConnected(false);
    updateContext({ mode: "SANDBOX", addressId: "addr_campus_gate_1" }, Boolean(searchResult));
    void refreshAddresses("SANDBOX");
  }, [refreshAddresses, searchResult, updateContext]);

  const appendTraceEvents = useCallback((events: McpTraceEvent[]) => {
    setExtraTraceEvents((prev) => [...prev, ...events]);
  }, []);

  useEffect(() => {
    let mounted = true;
    (async () => {
      try {
        const [health, presetData] = await Promise.all([fetchHealth(), fetchSandboxPresets()]);
        if (!mounted) return;
        setOauthConnected(health.oauthConnected);
        setLocalMcpConnected(Boolean(health.localMcpConnected));
        setPresets(presetData);

        const params = new URLSearchParams(window.location.search);
        const initialMode: DataSourceMode =
          params.get("auth") === "connected" && health.oauthConnected ? "LIVE_MCP" : "SANDBOX";
        if (initialMode === "LIVE_MCP") {
          setContext((prev) => ({
            ...prev,
            mode: "LIVE_MCP",
            studentRewardsVerified: false,
            addressId: undefined
          }));
          requestBrowserGps();
          window.history.replaceState({}, "", window.location.pathname);
        }

        const addrRes = await fetchAddresses(initialMode, 1);
        if (!mounted) return;
        setAddresses(addrRes.addresses);
        setAddressesHasMore(addrRes.pagination.hasMore);
        if (addrRes.defaultAddressId) {
          setContext((prev) => ({ ...prev, addressId: addrRes.defaultAddressId ?? prev.addressId }));
        }
      } catch {
        // Non-fatal startup fallback
      }
    })();
    return () => {
      mounted = false;
    };
  }, []);

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase();
      if (tag === "input" || tag === "textarea" || tag === "select" || target?.isContentEditable) {
        return;
      }
      if (e.key === "i" || e.key === "I") {
        e.preventDefault();
        setInspectorOpen((prev) => !prev);
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, []);

  return (
    <TruePriceContext.Provider
      value={{
        query,
        setQuery,
        context,
        updateContext,
        presets,
        oauthConnected,
        localMcpConnected,
        addresses,
        addressesLoading,
        addressesHasMore,
        loadMoreAddresses,
        refreshAddresses,
        addAddress,
        removeAddress,
        dineoutCoordSource,
        requestBrowserGps,
        resetDineoutCoords,
        isSearching,
        steps,
        searchError,
        searchErrorCode,
        searchResult,
        sortMode,
        setSortMode,
        storeFilter,
        setStoreFilter,
        runSearch,
        inspectorOpen,
        setInspectorOpen,
        selectedScoreCard,
        setSelectedScoreCard,
        extraTraceEvents,
        appendTraceEvents,
        cartSheetCard,
        openCartSheet: (c) => setCartSheetCard(c),
        closeCartSheet: () => setCartSheetCard(null),
        dineoutModalCard,
        openDineoutModal: (c) => setDineoutModalCard(c),
        closeDineoutModal: () => setDineoutModalCard(null),
        addressModalOpen,
        setAddressModalOpen,
        oauthModalOpen,
        setOauthModalOpen,
        connectLiveSwiggy,
        disconnectLiveSwiggy
      }}
    >
      {children}
    </TruePriceContext.Provider>
  );
}

export function useTruePrice() {
  const ctx = useContext(TruePriceContext);
  if (!ctx) throw new Error("useTruePrice must be used inside TruePriceProvider");
  return ctx;
}
