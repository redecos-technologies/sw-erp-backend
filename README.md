# Single Window ERP — Backend

Single Window ERP is a multi-tenant SaaS ERP platform architected specifically for CNC machine shops and mould manufacturing enterprises. It streamlines work order management, production planning, machine and tool allocations, quality control, invoicing, and real-time operational reporting.

## Technology Stack

- **Runtime**: [Node.js](https://nodejs.org/) (ESM, NodeNext)
- **Framework**: [Express.js](https://expressjs.com/) 5
- **Language**: [TypeScript](https://www.typescriptlang.org/) (Strict mode, ES2022)
- **Database**: [PostgreSQL](https://www.postgresql.org/)
- **ORM**: [Prisma ORM 7](https://www.prisma.io/) with `@prisma/adapter-pg` driver adapter
- **Validation**: [Zod](https://zod.dev/)
- **Logging**: [Pino](https://getpino.io/) & `pino-http`
- **Security**: [Helmet](https://helmetjs.github.io/), [CORS](https://github.com/expressjs/cors), [Argon2](https://github.com/ranisalt/node-argon2), [JSON Web Tokens](https://jwt.io/)
- **Testing**: [Vitest](https://vitest.dev/) & [Supertest](https://github.com/ladjs/supertest)
- **Code Quality**: [ESLint](https://eslint.org/) 10 & [Prettier](https://prettier.io/)

---

## Architecture

The project is structured as a **Modular Monolith**:

- **Separation of Concerns**: Controllers are thin HTTP adapters; business logic resides in services; database queries are organized cleanly.
- **Feature-Based Modules**: Each ERP domain resides in `src/modules/<feature>` with dedicated routes, controllers, services, repositories, and schemas.
- **Multi-Tenant Isolation**: Verified company membership guarantees strict tenant scoping on every operation.

```text
single-window-erp-backend/
├── prisma/
│   ├── schema/              # Multi-file Prisma schemas
│   └── migrations/          # Version-controlled migrations
├── src/
│   ├── app.ts               # Express application configuration
│   ├── server.ts            # HTTP server startup & graceful shutdown
│   ├── config/              # Validated environment, database, CORS, logger
│   ├── infrastructure/      # Prisma client, tenant transactions, storage, email
│   ├── middlewares/         # Auth, validation, tenant resolver, rate limiting, error handler
│   ├── modules/             # Modular Monolith ERP business domains
│   ├── shared/              # Reusable constants, errors, schemas, types, utilities
│   ├── routes/              # Central route aggregation (/api/v1)
│   └── tests/               # Unit, integration, and security test suites
├── docs/                    # Architecture, API, database, and decision documentation
├── prisma.config.ts         # Prisma 7 global configuration
├── AGENTS.md                # Permanent engineering and multi-tenant rules
└── tsconfig.json            # Strict TypeScript configuration
```

---

## Getting Started

### Prerequisites

- Node.js (v20+ recommended)
- PostgreSQL (v15+)
- npm (v10+)

### 1. Environment Setup

Copy `.env.example` to `.env`:

```bash
cp .env.example .env
```

Configure your environment variables:

```env
NODE_ENV=development
PORT=5000
DATABASE_URL=postgresql://postgres:postgres@localhost:5432/single_window_erp?schema=public
FRONTEND_URL=http://localhost:5173
```

### 2. Install Dependencies

```bash
npm install
```

### 3. Generate Prisma Client

```bash
npx prisma generate
```

---

## Development Scripts

| Command              | Description                                                    |
| :------------------- | :------------------------------------------------------------- |
| `npm run dev`        | Starts development server with hot-reload via `tsx watch`      |
| `npm run build`      | Compiles TypeScript source code to `dist/`                     |
| `npm start`          | Runs the compiled production server from `dist/server.js`      |
| `npm run typecheck`  | Validates TypeScript types across the project (`tsc --noEmit`) |
| `npm run test`       | Runs the test suite via Vitest                                 |
| `npm run test:watch` | Runs tests in interactive watch mode                           |
| `npm run lint`       | Lints the codebase using ESLint 10                             |
| `npm run format`     | Formats all code using Prettier                                |

---

## Health Check API

To verify that the API server is operational:

**Request**:

```http
GET /api/v1/health HTTP/1.1
Host: localhost:5000
```

**Response** (`200 OK`):

```json
{
  "success": true,
  "message": "Single Window ERP API is running"
}
```

---

## Engineering Standards

Refer to [AGENTS.md](file:///c:/single-window-erp/sw-erp-backend/AGENTS.md) for full architectural guidelines, multi-tenant security requirements, and engineering policies.
