FROM node:22-bookworm-slim AS build
WORKDIR /app
RUN corepack enable
COPY apps/web/package.json ./package.json
RUN pnpm install
COPY apps/web ./
RUN pnpm build

FROM nginx:alpine
COPY --from=build /app/dist /usr/share/nginx/html
COPY apps/web/nginx.conf /etc/nginx/conf.d/default.conf
EXPOSE 80
