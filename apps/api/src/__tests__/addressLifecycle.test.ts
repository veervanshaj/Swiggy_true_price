import request from "supertest";
import { beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../index.js";
import { resetSandboxAddressesForTesting } from "../mcp/sandboxMcpProvider.js";

describe("Address Lifecycle API", () => {
  const app = createApp();

  beforeEach(() => {
    resetSandboxAddressesForTesting();
  });

  it("GET /api/trueprice/addresses returns paginated saved addresses with defaultAddressId preselected", async () => {
    const res = await request(app).get("/api/trueprice/addresses?mode=SANDBOX");
    expect(res.status).toBe(200);
    expect(res.body.addresses.length).toBeGreaterThanOrEqual(3);
    expect(res.body.defaultAddressId).toBe("addr_campus_gate_1");
    expect(res.body.pagination).toEqual({
      page: 1,
      pageSize: 10,
      total: 3,
      totalPages: 1,
      hasMore: false
    });
  });

  it("POST /api/trueprice/addresses creates a new address without requiring latitude/longitude and returns addressId directly", async () => {
    const res = await request(app)
      .post("/api/trueprice/addresses")
      .send({
        mode: "SANDBOX",
        address: {
          fullAddress: "Babbage Block Hostel Room 204, Chitkara University, Rajpura, Punjab 140401",
          addressLine: "Babbage Block Hostel Room 204",
          locality: "Chitkara University",
          city: "Rajpura",
          postalCode: "140401",
          addressCategory: "HOME",
          addressTag: "New Dorm",
          userName: "Aarav Sharma",
          userPhone: "+919876543210"
        }
      });

    expect(res.status).toBe(201);
    expect(res.body.addressId).toMatch(/^addr_sbx_/);
    expect(res.body.address.addressCategory).toBe("HOME");
  });

  it("POST /api/trueprice/addresses surfaces HTTP 422 cleanly when provider returns ExpectedBusinessError (unresolved geocode)", async () => {
    const res = await request(app)
      .post("/api/trueprice/addresses")
      .send({
        mode: "SANDBOX",
        address: {
          fullAddress: "Invalid nowhere road without landmark",
          addressLine: "Invalid nowhere road",
          locality: "Unknown",
          city: "Rajpura",
          postalCode: "000000",
          addressCategory: "OTHER",
          userName: "Test User",
          userPhone: "+919876543210"
        }
      });

    expect(res.status).toBe(422);
    expect(res.body.error).toContain("geocode");
    expect(res.body.reportId).toBe("SBX_GEO_422");
  });

  it("DELETE /api/trueprice/addresses/:addressId rejects calls missing userConfirmed === true with HTTP 400", async () => {
    const failRes = await request(app)
      .delete("/api/trueprice/addresses/addr_campus_lib_02")
      .send({ mode: "SANDBOX", userConfirmed: false });
    expect(failRes.status).toBe(400);

    const okRes = await request(app)
      .delete("/api/trueprice/addresses/addr_campus_lib_02")
      .send({ mode: "SANDBOX", userConfirmed: true });
    expect(okRes.status).toBe(200);
    expect(okRes.body.deletedAddressId).toBe("addr_campus_lib_02");
  });
});
