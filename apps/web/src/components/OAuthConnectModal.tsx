import { useState } from "react";
import { ShieldCheck, Wifi, X } from "lucide-react";
import { useTruePrice } from "../store/useTruePriceStore";

export function OAuthConnectModal() {
  const { oauthModalOpen, setOauthModalOpen, connectLiveSwiggy, oauthConnected, disconnectLiveSwiggy } =
    useTruePrice();
  const [error, setError] = useState<string | null>(null);
  const [connecting, setConnecting] = useState(false);

  if (!oauthModalOpen) return null;

  const handleConnect = async () => {
    setConnecting(true);
    setError(null);
    try {
      await connectLiveSwiggy();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to start OAuth 2.1 flow");
      setConnecting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4">
      <div className="w-full max-w-md rounded-2xl border border-[#E8EAED] bg-white p-6 shadow-2xl">
        <div className="flex items-start justify-between">
          <div className="flex items-center gap-2">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#ECFDF5] text-[#1BA672]">
              <Wifi className="h-5 w-5" />
            </div>
            <div>
              <h2 className="font-display text-base font-extrabold text-[#1C1C1C]">
                Connect Live Swiggy MCP
              </h2>
              <p className="text-xs text-[#7E808C]">OAuth 2.1 + PKCE • Dynamic Client Registration</p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setOauthModalOpen(false)}
            className="rounded-lg p-1 text-[#7E808C] hover:bg-[#F8F9FA]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="mt-4 space-y-2 rounded-xl border border-[#E8EAED] bg-[#F8F9FA] p-3 text-xs text-[#535665]">
          <div className="flex items-center gap-1.5 font-semibold text-[#1C1C1C]">
            <ShieldCheck className="h-4 w-4 text-[#1BA672]" />
            Official Swiggy Endpoints
          </div>
          <p className="font-mono text-[11px]">
            • https://mcp.swiggy.com/food
            <br />• https://mcp.swiggy.com/dineout
          </p>
          <p>
            Tokens are encrypted at rest via AES-256-GCM, with explicit confirmation required
            before any order or table booking.
          </p>
        </div>

        {error && (
          <div className="mt-3 rounded-xl bg-red-50 p-3 text-xs text-[#E23744]">{error}</div>
        )}

        <div className="mt-5 flex justify-end gap-2">
          <button
            type="button"
            onClick={() => setOauthModalOpen(false)}
            className="rounded-xl border border-[#E8EAED] px-4 py-2 text-xs font-semibold text-[#535665]"
          >
            Stay in Sandbox
          </button>
          {oauthConnected ? (
            <button
              type="button"
              onClick={() => {
                void disconnectLiveSwiggy();
                setOauthModalOpen(false);
              }}
              className="rounded-xl bg-[#E23744] px-4 py-2 text-xs font-bold text-white"
            >
              Disconnect Session
            </button>
          ) : (
            <button
              type="button"
              disabled={connecting}
              onClick={() => void handleConnect()}
              className="rounded-xl bg-[#FC8019] px-5 py-2 text-xs font-bold text-white hover:bg-[#E56D0B] disabled:opacity-60"
            >
              {connecting ? "Redirecting to Swiggy..." : "Connect via Swiggy OAuth →"}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
