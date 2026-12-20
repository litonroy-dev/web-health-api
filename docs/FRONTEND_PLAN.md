# Frontend & Admin Web — Plan

Stack: Next.js (App Router, TypeScript), Tailwind, shadcn/ui, React Query.
Backend base URL: `http://localhost:5000/api/v1`.

## 1. Apps

| App | Port | Who uses it | Backend ready |
|---|---|---|---|
| `apps/web` | 3000 | Workspace users (owner/admin/member/viewer) | Phase 1–4 ready |
| `apps/admin` | 3001 | `systemRole: super_admin` only | Phase 7 (not built) |

Backend `.env`: `FRONTEND_URL=http://localhost:3000`, `ADMIN_URL=http://localhost:3001`.
If you choose a single Next.js app with `/admin` routes, drop `ADMIN_URL` from the backend (env.ts, app.ts, auth.middleware.ts).

Suggested layout:

```
webhealth-web/
  apps/web
  apps/admin
  packages/ui    (shared shadcn components)
  packages/api   (API client, shared types, Zod schemas)
```

## 2. Setup checklist

1. Scaffold: `npx create-next-app@latest web --typescript --tailwind --eslint --app --src-dir --import-alias "@/*"` (repeat for admin).
2. Runtime deps: `npm i @tanstack/react-query zod react-hook-form @hookform/resolvers recharts sonner lucide-react date-fns clsx tailwind-merge class-variance-authority`
3. shadcn/ui: `npx shadcn@latest init`, then `add button input label card dialog dropdown-menu table badge tabs select sheet skeleton form sonner`.
4. Dev deps: `npm i -D @tanstack/react-query-devtools prettier prettier-plugin-tailwindcss vitest @testing-library/react @testing-library/jest-dom jsdom`
5. `.env.local`: `NEXT_PUBLIC_API_URL=http://localhost:5000/api/v1`
6. Build the API client (section 3) before any page.
7. Add typecheck, lint and test scripts; keep them clean.

## 3. API client rules (from the backend contract)

- Every request: `credentials: "include"`. Auth is HTTP-only cookies (access 15 min, refresh 30 d). Never store tokens in JS/localStorage.
- Response shape: `{ success, message, data }` or `{ success:false, message, errors }`. Unwrap `data`; throw a typed error with `message` and `errors`.
- On `401`: call `POST /auth/refresh` once, retry the request once, otherwise redirect to login. Queue concurrent refreshes into one.
- Unsafe methods (POST/PATCH/PUT/DELETE) are protected by `originCheck`: the browser must send the real `Origin` (it does automatically). Never call the API from a server component with cookies forwarded manually unless Origin is set.
- Workspace-scoped flat routes (`/websites`, `/monitors`, `/incidents`, `/seo/audits`, ...) need header `X-Workspace-Id`. Routes with `:workspaceId` in the path do not. Non-members get **404**.
- Lists return `{ items, pagination }`. Build one reusable `usePaginatedQuery` and table component.
- Mongo documents use `_id`, not `id`.
- Heavy actions (SEO audit, manual check, rerun) are queued: UI must show "queued/running" and poll (React Query `refetchInterval`) until done/failed.
- Rate limits exist (e.g. SEO create): show a friendly message on 429.

## 4. Auth & session

- Pages: login, register, verify-email (`/verify-email?token=`), forgot-password, reset-password (`/reset-password?token=`), change password (in settings), invitation accept (`/invitations/accept?token=`).
- Session: `GET /auth/me` in a root provider. Guard private routes with a layout check (and `middleware.ts` using a cheap cookie-presence check only).
- Emails are not sent yet; in non-production the tokens are in the API's pino logs (Phase 6 wires Resend).
- Active workspace: URL segment `/w/[workspaceId]/...` is preferred; attach it as `X-Workspace-Id` automatically.

## 5. User app (`apps/web`) — pages in build order

| # | Area | Pages / features | API |
|---|---|---|---|
| 1 | Auth | login, register, verify, forgot/reset | `/auth/*` |
| 2 | App shell | sidebar, workspace switcher, create workspace, user menu, theme | `/workspaces`, `/users` |
| 3 | Websites | list (filters, pagination), add, edit, delete, summary cards, ownership verification wizard (DNS TXT / meta tag / file) | `/websites` |
| 4 | Monitors | list, create (http/keyword/api), pause/resume, manual check, history chart (response time, status) | `/monitors` |
| 5 | Incidents | list + filters, detail, timeline, acknowledge, resolve | `/incidents` |
| 6 | Checks | SSL expiry, DNS records, domain expiry cards and history | `/checks` endpoints |
| 7 | SEO | run audit, audit list, score, issues table (severity/type filter), rerun/recheck | `/seo/audits` |
| 8 | Team & settings | members, invite, role change, remove, leave, workspace settings, audit logs | `/workspaces/:id/members`, `/audit-logs` |
| 9 | Performance (after Phase 5) | scores, Core Web Vitals trend | `/performance/*` |
| 10 | Security (after Phase 5) | header/SSL checks, severity list (never say "malware-free") | `/security/*` |
| 11 | Notifications (after Phase 6) | preferences, channels (email/Telegram), delivery history | TBD |
| 12 | AI assistant (after Phase 6) | incident RCA, SEO suggestions; show confirmed facts separately from possible causes | TBD |
| 13 | Reports (after Phase 7) | generate, schedule, PDF download | TBD |

RBAC in the UI: `viewer` reads; `member` creates/updates; `admin` deletes; `owner` manages workspace. Hide/disable controls by role, but the server is the real enforcement. Show plan limits (websites 5, members 5, monitors 10) and handle limit errors.

## 6. Admin app (`apps/admin`)

Backend `/api/v1/admin/*` does not exist yet (Phase 7). Do the backend first; until then only scaffold the shell and login.

Access: `super_admin` only. A normal user who logs in must see a 403 page, not the panel. Prefer a separate origin/cookie scope in production (e.g. `admin.example.com`).

Pages:

1. Dashboard — totals (users, workspaces, websites, monitors), open incidents, queue/worker health.
2. Users — list, search, suspend/activate, system role.
3. Workspaces — list, plan, limits, members, suspend.
4. Websites and monitors — platform-wide lists with workspace filter.
5. Incidents — platform-wide view.
6. Plans, subscriptions, transactions.
7. System health — API, MongoDB, Redis, BullMQ queues (waiting/active/failed), workers.
8. Logs — notification delivery logs, audit logs.
9. Integrations and platform settings (PageSpeed, Safe Browsing, Resend, Telegram, Gemini keys: show status only, never reveal secrets).

## 7. Quality rules

- Server state only via React Query; no global store unless truly needed.
- Zod for every form; reuse backend field limits.
- Never render raw server errors or stack traces; show `message`.
- Accessibility: labels, focus states, keyboard navigation for dialogs and tables.
- Loading skeletons and empty/error states on every list.
- No mock data in the shipped app.
- Tests: Vitest + Testing Library for the API client (401 refresh), forms and role-gated components.

## 8. Milestones

1. Setup + API client + auth pages.
2. App shell + workspace switcher.
3. Websites + verification.
4. Monitors + incidents + checks.
5. SEO audits + team/settings.
6. Performance/Security UI (after backend Phase 5).
7. Notifications/AI UI (after backend Phase 6).
8. Admin app + reports (after backend Phase 7).
9. Polish: error pages, a11y pass, e2e smoke test, production env, Dockerfile.
