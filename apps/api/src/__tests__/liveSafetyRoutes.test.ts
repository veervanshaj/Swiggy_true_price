import request from "supertest";
import { describe, expect, it } from "vitest";
import { createApp } from "../index.js";

describe("Live MCP Safety Guards & Recovery Endpoints", () => {
  const app = createApp();

  it("blocks /cart/load in LIVE_MCP without addressId (never falls back to sandbox campus address)", async () => {
    const res = await request(app)
      .post("/api/trueprice/cart/load")
      .send({
        cartCandidateId: "cand_1",
        restaurantId: "live_r1",
        restaurantName: "Live Store",
        items: [
          {
            menuItemId: "m1",
            name: "Margherita",
            quantity: 1,
            unitPrice: 150,
            isVeg: true,
            matchedIntentIds: ["i1"],
            isComboSku: false
          }
        ],
        context: {
          mode: "LIVE_MCP",
          studentRewardsVerified: false
        }
      });

    expect(res.status).toBe(400);
    expect(res.body.code).toBe("ADDRESS_REQUIRED");
  });

  it("blocks /order/confirm in LIVE_MCP with sandbox addr_campus_gate_1", async () => {
    const res = await request(app)
      .post("/api/trueprice/order/confirm")
      .send({
        addressId: "addr_campus_gate_1",
        paymentMethod: "UPI",
        expectedTotal: 199,
        userConfirmed: true,
        context: { mode: "LIVE_MCP" }
      });

    expect(res.status).toBe(400);
    expect(res.body.code).toBe("ADDRESS_REQUIRED");
  });

  it("blocks /cart/payment-options and /orders in LIVE_MCP without addressId", async () => {
    const payRes = await request(app).get("/api/trueprice/cart/payment-options?mode=LIVE_MCP");
    expect(payRes.status).toBe(400);
    expect(payRes.body.code).toBe("ADDRESS_REQUIRED");

    const ordRes = await request(app).get("/api/trueprice/orders?mode=LIVE_MCP");
    expect(ordRes.status).toBe(400);
    expect(ordRes.body.code).toBe("ADDRESS_REQUIRED");
  });

  it("returns payment options and recent order history in SANDBOX mode", async () => {
    const payRes = await request(app).get("/api/trueprice/cart/payment-options?mode=SANDBOX");
    expect(payRes.status).toBe(200);
    expect(Array.isArray(payRes.body.allMethods)).toBe(true);
    expect(payRes.body.allMethods.length).toBeGreaterThanOrEqual(2);

    const ordRes = await request(app).get("/api/trueprice/orders?mode=SANDBOX&addressId=addr_campus_gate_1");
    expect(ordRes.status).toBe(200);
    expect(Array.isArray(ordRes.body.orders)).toBe(true);
  });
});
