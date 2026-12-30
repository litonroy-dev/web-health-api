import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("../src/modules/notifications/notification.sender.js", () => ({
  sendEmail: vi.fn(async () => ({ ok: true })),
  sendTelegram: vi.fn(async () => ({ ok: true })),
}));

import request from "supertest";
import mongoose from "mongoose";
import { app } from "../src/app.js";
import { User } from "../src/modules/users/user.model.js";
import { RefreshToken } from "../src/modules/auth/refreshToken.model.js";
import { sendEmail } from "../src/modules/notifications/notification.sender.js";

const API = "/api/v1/auth";
const creds = { name: "Test User", email: "test@example.com", password: "Passw0rdOK" };

beforeAll(async () => { await mongoose.connect(process.env.MONGODB_URI!); await User.init(); });
beforeEach(async () => { await User.deleteMany({}); await RefreshToken.deleteMany({}); });
afterAll(async () => { await mongoose.connection.dropDatabase(); await mongoose.disconnect(); });

const registerAndLogin = async () => {
  await request(app).post(`${API}/register`).send(creds);
  const agent = request.agent(app);
  const res = await agent.post(`${API}/login`).send({ email: creds.email, password: creds.password });
  return { agent, res };
};

describe("register", () => {
  it("creates a user without leaking secrets", async () => {
    const res = await request(app).post(`${API}/register`).send(creds);
    expect(res.status).toBe(201);
    expect(res.body.data.email).toBe(creds.email);
    expect(JSON.stringify(res.body)).not.toMatch(/passwordHash|Passw0rd/);
  });
  it("rejects duplicate email", async () => {
    await request(app).post(`${API}/register`).send(creds);
    expect((await request(app).post(`${API}/register`).send(creds)).status).toBe(409);
  });
  it("rejects weak password with validation errors", async () => {
    const res = await request(app).post(`${API}/register`).send({ ...creds, password: "short" });
    expect(res.status).toBe(400);
    expect(res.body.success).toBe(false);
    expect(res.body.errors.length).toBeGreaterThan(0);
  });
});

describe("login / me / logout", () => {
  it("logs in with HTTP-only cookies and returns the user on /me", async () => {
    const { agent, res } = await registerAndLogin();
    expect(res.status).toBe(200);
    const cookies = (res.headers["set-cookie"] as unknown as string[]).join(";");
    expect(cookies).toMatch(/access_token=.*HttpOnly/i);
    expect(cookies).toMatch(/refresh_token=.*HttpOnly/i);
    const me = await agent.get(`${API}/me`);
    expect(me.status).toBe(200);
    expect(me.body.data.user.email).toBe(creds.email);
  });
  it("rejects wrong password and unknown email identically", async () => {
    await request(app).post(`${API}/register`).send(creds);
    const a = await request(app).post(`${API}/login`).send({ email: creds.email, password: "WrongPass1" });
    const b = await request(app).post(`${API}/login`).send({ email: "nobody@example.com", password: "WrongPass1" });
    expect(a.status).toBe(401);
    expect(b.status).toBe(401);
    expect(a.body.message).toBe(b.body.message);
  });
  it("blocks /me without auth", async () => {
    expect((await request(app).get(`${API}/me`)).status).toBe(401);
  });
  it("blocks suspended users", async () => {
    const { agent } = await registerAndLogin();
    await User.updateOne({ email: creds.email }, { status: "suspended" });
    expect((await agent.get(`${API}/me`)).status).toBe(401);
    expect((await request(app).post(`${API}/login`).send({ email: creds.email, password: creds.password })).status).toBe(403);
  });
  it("logout revokes the refresh token", async () => {
    const { agent } = await registerAndLogin();
    expect((await agent.post(`${API}/logout`)).status).toBe(200);
    expect((await agent.post(`${API}/refresh`)).status).toBe(401);
  });
});

describe("refresh rotation", () => {
  it("rotates the token and detects reuse", async () => {
    const { res } = await registerAndLogin();
    const oldCookie = (res.headers["set-cookie"] as unknown as string[]).find((c) => c.startsWith("refresh_token="))!.split(";")[0];
    const first = await request(app).post(`${API}/refresh`).set("Cookie", oldCookie);
    expect(first.status).toBe(200);
    const reuse = await request(app).post(`${API}/refresh`).set("Cookie", oldCookie);
    expect(reuse.status).toBe(401);
    // reuse revoked everything, including the newly issued token
    const newCookie = (first.headers["set-cookie"] as unknown as string[]).find((c) => c.startsWith("refresh_token="))!.split(";")[0];
    expect((await request(app).post(`${API}/refresh`).set("Cookie", newCookie)).status).toBe(401);
  });
});

describe("password flows", () => {
  it("changes password and invalidates the old one", async () => {
    const { agent } = await registerAndLogin();
    const bad = await agent.post(`${API}/change-password`).send({ currentPassword: "nope", newPassword: "NewPassw0rd" });
    expect(bad.status).toBe(400);
    const ok = await agent.post(`${API}/change-password`).send({ currentPassword: creds.password, newPassword: "NewPassw0rd" });
    expect(ok.status).toBe(200);
    expect((await request(app).post(`${API}/login`).send({ email: creds.email, password: creds.password })).status).toBe(401);
    expect((await request(app).post(`${API}/login`).send({ email: creds.email, password: "NewPassw0rd" })).status).toBe(200);
  });
  it("forgot-password answers the same when the email cannot be sent", async () => {
    await request(app).post(`${API}/register`).send(creds);
    vi.mocked(sendEmail).mockRejectedValueOnce(new Error("mail down"));
    const known = await request(app).post(`${API}/forgot-password`).send({ email: creds.email });
    const unknown = await request(app).post(`${API}/forgot-password`).send({ email: "ghost@example.com" });
    expect(known.status).toBe(200);
    expect(known.body).toEqual(unknown.body);
  });
  it("forgot-password never reveals whether the email exists", async () => {
    const res = await request(app).post(`${API}/forgot-password`).send({ email: "ghost@example.com" });
    expect(res.status).toBe(200);
  });
  it("resets password with a valid token only", async () => {
    await request(app).post(`${API}/register`).send(creds);
    await request(app).post(`${API}/forgot-password`).send({ email: creds.email });
    expect((await request(app).post(`${API}/reset-password`).send({ token: "x".repeat(64), newPassword: "NewPassw0rd" })).status).toBe(400);
    // issue a known token directly (mail sending arrives in Phase 6)
    const { sha256 } = await import("../src/utils/crypto.js");
    await User.updateOne({ email: creds.email }, { passwordResetTokenHash: sha256("known-token-123456"), passwordResetExpiresAt: new Date(Date.now() + 60000) });
    expect((await request(app).post(`${API}/reset-password`).send({ token: "known-token-123456", newPassword: "NewPassw0rd" })).status).toBe(200);
    expect((await request(app).post(`${API}/login`).send({ email: creds.email, password: "NewPassw0rd" })).status).toBe(200);
  });
  it("verifies email with a valid token", async () => {
    await request(app).post(`${API}/register`).send(creds);
    const { sha256 } = await import("../src/utils/crypto.js");
    await User.updateOne({ email: creds.email }, { emailVerificationTokenHash: sha256("verify-token-123456"), emailVerificationExpiresAt: new Date(Date.now() + 60000) });
    expect((await request(app).post(`${API}/verify-email`).send({ token: "verify-token-123456" })).status).toBe(200);
    expect((await User.findOne({ email: creds.email }))!.emailVerified).toBe(true);
  });
});

describe("CSRF origin check", () => {
  it("rejects unsafe requests from a foreign origin", async () => {
    const res = await request(app).post(`${API}/login`).set("Origin", "https://evil.example").send({ email: creds.email, password: creds.password });
    expect(res.status).toBe(403);
  });
});
