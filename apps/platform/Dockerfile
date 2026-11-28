FROM node:22-bookworm-slim AS build
WORKDIR /app
RUN corepack enable
COPY package.json pnpm-workspace.yaml tsconfig.base.json ./
COPY packages ./packages
COPY apps/platform ./apps/platform
RUN pnpm install --filter @skillpass/platform...
RUN pnpm --filter @skillpass/shared build \
 && pnpm --filter @skillpass/event-contracts build \
 && pnpm --filter @skillpass/auth build \
 && pnpm --filter @skillpass/messaging build \
 && pnpm --filter @skillpass/platform build

FROM node:22-bookworm-slim
WORKDIR /app
ARG SERVICE=gateway
ENV SERVICE_BIN=${SERVICE}
COPY --from=build /app /app
WORKDIR /app/apps/platform
EXPOSE 3001 3002 3003 3004 3005 3006 3007 8080
CMD node dist/bin/${SERVICE_BIN}.js
