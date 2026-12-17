# syntax=docker/dockerfile:1
ARG NODE_IMAGE=node:24-bookworm-slim
FROM ${NODE_IMAGE} AS build
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts
COPY app ./app
COPY tsconfig.json next.config.ts next-env.d.ts ./
ARG NEXT_PUBLIC_LIVENESS_IDENTITY_POOL_ID
ENV NEXT_PUBLIC_LIVENESS_IDENTITY_POOL_ID=${NEXT_PUBLIC_LIVENESS_IDENTITY_POOL_ID}
RUN npm run build
FROM ${NODE_IMAGE} AS runtime
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 HOSTNAME=0.0.0.0 PORT=4203
COPY --from=build --chown=node:node /app/.next/standalone ./
COPY --from=build --chown=node:node /app/.next/static ./.next/static
USER node
EXPOSE 4203
CMD ["node","--env-file=/run/secrets/portal_env","server.js"]
