FROM node:24-alpine AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY tsconfig.json index.html vite.config.ts ./
COPY src ./src
COPY services/media-policy.json ./services/media-policy.json
COPY shared ./shared
COPY public ./public
COPY scripts/build-offline.mjs ./scripts/build-offline.mjs
ARG SOLACE_RELEASE=core
RUN case "$SOLACE_RELEASE" in core) npm run build:core && mv dist-core dist ;; preview) npm run build ;; *) exit 1 ;; esac
RUN chmod -R a+rX /app/dist
FROM nginxinc/nginx-unprivileged:stable-alpine
COPY --chmod=0644 ops/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/dist /usr/share/nginx/html
EXPOSE 8080
