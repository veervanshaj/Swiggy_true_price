import { useState } from "react";
import {
  ChevronDown,
  Crown,
  GraduationCap,
  Leaf,
  LogOut,
  MapPin,
  Navigation,
  Plus,
  Terminal,
  Trash2,
  Wifi
} from "lucide-react";
import { useTruePrice } from "../store/useTruePriceStore";

export function TopUtilityBar() {
  const {
    context,
    updateContext,
    presets,
    oauthConnected,
    localMcpConnected,
    addresses,
    addressesHasMore,
    loadMoreAddresses,
    refreshAddresses,
    removeAddress,
    dineoutCoordSource,
    requestBrowserGps,
    resetDineoutCoords,
    inspectorOpen,
    setInspectorOpen,
    setAddressModalOpen,
    setOauthModalOpen,
    disconnectLiveSwiggy
  } = useTruePrice();

  const [locationMenuOpen, setLocationMenuOpen] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<{ id: string; line: string } | null>(null);
  const [deleting, setDeleting] = useState(false);

  const selectedAddress = addresses.find((a) => a.id === context.addressId) ?? addresses[0];
  const shortLocation = selectedAddress
    ? selectedAddress.addressTag || selectedAddress.addressLine.split(",")[0]
    : context.label.split(",")[0];

  const handleModeToggle = async (targetMode: "SANDBOX" | "LIVE_MCP") => {
    if (targetMode === "LIVE_MCP" && !oauthConnected) {
      setOauthModalOpen(true);
      return;
    }
    updateContext({ mode: targetMode }, true);
    await refreshAddresses(targetMode);
  };

  const confirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await removeAddress(deleteTarget.id);
      setDeleteTarget(null);
    } finally {
      setDeleting(false);
    }
  };

  return (
    <>
      <header className="sticky top-0 z-30 border-b border-[#E8EAED] bg-white/95 backdrop-blur-sm">
        <div className="mx-auto flex h-14 max-w-6xl items-center justify-between gap-2 px-3 sm:px-5">
          {/* Left: Brand + Student Badge + Address Picker */}
          <div className="flex min-w-0 items-center gap-2 sm:gap-3">
            <div className="flex items-center gap-2">
              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[#FC8019] font-display text-base font-extrabold text-white shadow-sm">
                ₹
              </div>
              <div className="leading-tight">
                <div className="flex items-center gap-1.5">
                  <span className="font-display text-sm font-extrabold tracking-tight text-[#1C1C1C] sm:text-base">
                    Swiggy <span className="text-[#FC8019]">TruePrice</span>
                  </span>
                </div>
              </div>
            </div>

            {context.studentRewardsVerified && (
              <span className="hidden items-center gap-1 rounded-full border border-[#1BA672]/25 bg-[#ECFDF5] px-2 py-0.5 text-[11px] font-semibold text-[#1BA672] md:inline-flex">
                <GraduationCap className="h-3 w-3" />
                Student Verified
              </span>
            )}

            {/* Address Picker Dropdown */}
            <div className="relative">
              <button
                type="button"
                onClick={() => setLocationMenuOpen((v) => !v)}
                className="flex max-w-[180px] items-center gap-1.5 rounded-full border border-[#E8EAED] bg-[#F8F9FA] px-2.5 py-1 text-xs font-medium text-[#1C1C1C] transition hover:border-[#FC8019]/50 sm:max-w-[230px]"
              >
                <MapPin className="h-3.5 w-3.5 shrink-0 text-[#FC8019]" />
                <span className="truncate">{shortLocation}</span>
                <ChevronDown className="h-3.5 w-3.5 shrink-0 text-[#7E808C]" />
              </button>

              {locationMenuOpen && (
                <div className="absolute left-0 top-10 z-40 w-80 rounded-2xl border border-[#E8EAED] bg-white p-3 shadow-xl">
                  <div className="mb-2 flex items-center justify-between">
                    <span className="text-xs font-bold uppercase tracking-wider text-[#7E808C]">
                      {context.mode === "LIVE_MCP" ? "Saved Swiggy Addresses" : "Campus & Saved Addresses"}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setLocationMenuOpen(false);
                        setAddressModalOpen(true);
                      }}
                      className="inline-flex items-center gap-1 rounded-full bg-[#FFF4EC] px-2.5 py-1 text-xs font-semibold text-[#FC8019] hover:bg-[#FC8019] hover:text-white"
                    >
                      <Plus className="h-3 w-3" />
                      Add New
                    </button>
                  </div>

                  <div className="max-h-56 space-y-1.5 overflow-y-auto pr-1">
                    {addresses.map((addr) => {
                      const active = addr.id === context.addressId;
                      return (
                        <div
                          key={addr.id}
                          className={`group flex items-start justify-between gap-2 rounded-xl border p-2 text-left transition ${
                            active
                              ? "border-[#FC8019] bg-[#FFF4EC]/60"
                              : "border-[#E8EAED] hover:border-[#FC8019]/40"
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() => {
                              updateContext({ addressId: addr.id, label: addr.addressLine }, true);
                              setLocationMenuOpen(false);
                            }}
                            className="min-w-0 flex-1 text-left"
                          >
                            <div className="flex items-center gap-1.5">
                              {addr.addressCategory && (
                                <span className="rounded bg-[#F8F9FA] px-1.5 py-0.5 text-[10px] font-bold text-[#535665]">
                                  {addr.addressCategory}
                                </span>
                              )}
                              {addr.addressTag && (
                                <span className="truncate text-xs font-semibold text-[#1C1C1C]">
                                  {addr.addressTag}
                                </span>
                              )}
                            </div>
                            <p className="mt-0.5 line-clamp-2 text-[11px] text-[#535665]">
                              {addr.addressLine}
                            </p>
                          </button>

                          <button
                            type="button"
                            title="Delete address"
                            onClick={() => setDeleteTarget({ id: addr.id, line: addr.addressLine })}
                            className="rounded p-1 text-[#7E808C] opacity-70 hover:bg-red-50 hover:text-[#E23744] hover:opacity-100"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      );
                    })}
                  </div>

                  {addressesHasMore && (
                    <button
                      type="button"
                      onClick={() => void loadMoreAddresses()}
                      className="mt-2 w-full rounded-lg border border-[#E8EAED] py-1 text-xs font-semibold text-[#535665] hover:bg-[#F8F9FA]"
                    >
                      Load more addresses
                    </button>
                  )}

                  {/* Campus presets & Dineout GPS row */}
                  <div className="mt-2.5 border-t border-[#E8EAED] pt-2">
                    <div className="flex items-center justify-between text-[11px] text-[#535665]">
                      <span>
                        Dineout coords:{" "}
                        <strong className={context.mode === "LIVE_MCP" && dineoutCoordSource !== "GPS" ? "text-amber-700" : "text-[#5D1049]"}>
                          {dineoutCoordSource === "GPS"
                            ? "Browser GPS"
                            : dineoutCoordSource === "UNAVAILABLE"
                            ? "GPS Unavailable"
                            : "Campus Preset"}
                        </strong>
                      </span>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={requestBrowserGps}
                          className="inline-flex items-center gap-1 font-semibold text-[#5D1049] hover:underline"
                        >
                          <Navigation className="h-3 w-3" />
                          Use GPS
                        </button>
                        {dineoutCoordSource === "GPS" && (
                          <button
                            type="button"
                            onClick={resetDineoutCoords}
                            className="text-[10px] font-semibold text-[#7E808C] hover:underline"
                          >
                            Reset
                          </button>
                        )}
                      </div>
                    </div>
                    {context.mode === "LIVE_MCP" && dineoutCoordSource !== "GPS" && (
                      <p className="mt-1 rounded-md bg-amber-50 px-2 py-1 text-[10px] text-amber-800">
                        Dineout is using the default campus lat/lng while Live Food uses your saved
                        address. Tap &quot;Use GPS&quot; for accurate nearby walk-in venues.
                      </p>
                    )}
                    <div className="mt-1.5 flex flex-wrap gap-1">
                      {presets.campusPresets.map((cp) => (
                        <button
                          key={cp.campusId}
                          type="button"
                          onClick={() => {
                            updateContext(
                              {
                                campusId: cp.campusId,
                                label: cp.label,
                                latitude: cp.latitude,
                                longitude: cp.longitude,
                                addressId: cp.defaultAddressId
                              },
                              true
                            );
                            setLocationMenuOpen(false);
                          }}
                          className={`rounded-full border px-2 py-0.5 text-[10px] font-medium ${
                            context.campusId === cp.campusId
                              ? "border-[#FC8019] bg-[#FFF4EC] text-[#FC8019]"
                              : "border-[#E8EAED] text-[#535665]"
                          }`}
                        >
                          {cp.label.split(",")[0]}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Right: Toggles & Inspector */}
          <div className="flex items-center gap-1.5 sm:gap-2">
            {/* Eco Saver */}
            <button
              type="button"
              onClick={() => updateContext({ ecoSaverEnabled: !context.ecoSaverEnabled }, true)}
              title="Toggle Eco Saver (-₹10 delivery)"
              className={`hidden items-center gap-1 rounded-full border px-2.5 py-1 text-xs font-semibold transition sm:inline-flex ${
                context.ecoSaverEnabled
                  ? "border-[#1BA672]/35 bg-[#ECFDF5] text-[#1BA672]"
                  : "border-[#E8EAED] bg-white text-[#7E808C]"
              }`}
            >
              <Leaf className="h-3.5 w-3.5" />
              Eco Saver
            </button>

            {/* Swiggy One */}
            <button
              type="button"
              onClick={() => updateContext({ swiggyOneActive: !context.swiggyOneActive }, true)}
              title="Toggle Swiggy One Free Delivery (₹149+ MOV)"
              className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs font-semibold transition ${
                context.swiggyOneActive
                  ? "border-[#FC8019] bg-[#FFF4EC] text-[#FC8019]"
                  : "border-[#E8EAED] bg-white text-[#535665] hover:border-[#FC8019]/50"
              }`}
            >
              <Crown className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Swiggy</span> One
            </button>

            {/* Local MCP | Swiggy Live MCP switcher */}
            <div className="hidden items-center rounded-full border border-[#E8EAED] bg-[#F8F9FA] p-0.5 md:flex">
              <button
                type="button"
                onClick={() => void handleModeToggle("SANDBOX")}
                title={localMcpConnected ? "Connected to Local Streamable HTTP MCP (:3002)" : "Sandbox Mode"}
                className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold transition ${
                  context.mode === "SANDBOX"
                    ? "bg-white text-[#1C1C1C] shadow-sm"
                    : "text-[#7E808C] hover:text-[#1C1C1C]"
                }`}
              >
                {localMcpConnected ? "Local MCP" : "Sandbox"}
              </button>
              <button
                type="button"
                onClick={() => void handleModeToggle("LIVE_MCP")}
                className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-semibold transition ${
                  context.mode === "LIVE_MCP"
                    ? "bg-[#1BA672] text-white shadow-sm"
                    : "text-[#7E808C] hover:text-[#1C1C1C]"
                }`}
              >
                <Wifi className="h-3 w-3" />
                Live Swiggy
              </button>
            </div>

            {/* Visible Swiggy OAuth Status / Logout Pill */}
            {oauthConnected && (
              <button
                type="button"
                onClick={() => void disconnectLiveSwiggy()}
                title="Swiggy OAuth session is active — click to logout / switch account"
                className="hidden items-center gap-1 rounded-full border border-[#1BA672]/35 bg-[#ECFDF5] px-2.5 py-1 text-[11px] font-semibold text-[#1BA672] hover:border-red-300 hover:bg-red-50 hover:text-[#E23744] lg:inline-flex"
              >
                <span>Swiggy Auth</span>
                <LogOut className="h-3 w-3" />
              </button>
            )}

            {/* MCP Inspector Toggle */}
            <button
              type="button"
              onClick={() => setInspectorOpen((v) => !v)}
              title="Toggle Live MCP & Score Inspector (Shortcut: I)"
              className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-semibold transition ${
                inspectorOpen
                  ? "border-[#1C1C1C] bg-[#1C1C1C] text-white"
                  : "border-[#E8EAED] bg-white text-[#535665] hover:border-[#1C1C1C]/40"
              }`}
            >
              <Terminal className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">MCP Inspector</span>
              <kbd className="hidden rounded bg-black/10 px-1 font-mono text-[10px] lg:inline">
                I
              </kbd>
            </button>
          </div>
        </div>

        {/* Compact Mobile Controls Row (Mode, Eco Saver, Swiggy Auth Logout) */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#E8EAED]/80 bg-[#F8F9FA]/90 px-3 py-1.5 lg:hidden">
          <div className="flex items-center gap-1.5">
            <div className="inline-flex items-center rounded-full border border-[#E8EAED] bg-white p-0.5 md:hidden">
              <button
                type="button"
                onClick={() => void handleModeToggle("SANDBOX")}
                className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                  context.mode === "SANDBOX" ? "bg-[#1C1C1C] text-white" : "text-[#7E808C]"
                }`}
              >
                {localMcpConnected ? "Local MCP" : "Sandbox"}
              </button>
              <button
                type="button"
                onClick={() => void handleModeToggle("LIVE_MCP")}
                className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                  context.mode === "LIVE_MCP" ? "bg-[#1BA672] text-white" : "text-[#7E808C]"
                }`}
              >
                <Wifi className="h-2.5 w-2.5" />
                Live
              </button>
            </div>

            <button
              type="button"
              onClick={() => updateContext({ ecoSaverEnabled: !context.ecoSaverEnabled }, true)}
              className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-semibold sm:hidden ${
                context.ecoSaverEnabled
                  ? "border-[#1BA672]/35 bg-[#ECFDF5] text-[#1BA672]"
                  : "border-[#E8EAED] bg-white text-[#7E808C]"
              }`}
            >
              <Leaf className="h-3 w-3" />
              Eco
            </button>
          </div>

          {oauthConnected && (
            <button
              type="button"
              onClick={() => void disconnectLiveSwiggy()}
              className="inline-flex items-center gap-1 rounded-full border border-[#1BA672]/35 bg-[#ECFDF5] px-2.5 py-0.5 text-[10px] font-semibold text-[#1BA672]"
            >
              <span>Swiggy Auth</span>
              <LogOut className="h-2.5 w-2.5" />
            </button>
          )}
        </div>
      </header>

      {/* Mandatory Address Deletion Confirmation Modal */}
      {deleteTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div className="w-full max-w-md rounded-2xl bg-white p-5 shadow-2xl">
            <h3 className="font-display text-base font-bold text-[#1C1C1C]">
              Confirm Permanent Deletion
            </h3>
            <p className="mt-2 text-sm text-[#535665]">
              Delete <strong className="text-[#1C1C1C]">{deleteTarget.line}</strong> permanently?
              This action invokes Swiggy&apos;s destructive <code className="font-mono text-xs">delete_address</code>{" "}
              tool and cannot be undone.
            </p>
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                className="rounded-xl border border-[#E8EAED] px-4 py-2 text-xs font-semibold text-[#535665] hover:bg-[#F8F9FA]"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={deleting}
                onClick={() => void confirmDelete()}
                className="rounded-xl bg-[#E23744] px-4 py-2 text-xs font-semibold text-white hover:bg-red-700 disabled:opacity-50"
              >
                {deleting ? "Deleting..." : "Yes, Delete Permanently"}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
