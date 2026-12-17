# syntax=docker/dockerfile:1
ARG NODE_IMAGE=node:24-bookworm-slim
FROM ${NODE_IMAGE} AS dependencies
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates && rm -rf /var/lib/apt/lists/*
COPY --chown=node:node package.json package-lock.json ./
RUN npm ci --ignore-scripts
FROM dependencies AS build
COPY --chown=node:node prisma ./prisma
COPY --chown=node:node src ./src
COPY --chown=node:node tsconfig.json ./
RUN npm run build
FROM build AS migrate
USER node
ENTRYPOINT ["node","--require","./dist/load-env.js","node_modules/prisma/build/index.js"]
CMD ["migrate","deploy","--schema","prisma"]
FROM build AS test
COPY tests ./tests
COPY scripts ./scripts
CMD ["node","scripts/test-all.mjs"]
FROM dependencies AS production-dependencies
RUN npm prune --omit=dev --ignore-scripts
FROM ${NODE_IMAGE} AS runtime
ENV NODE_ENV=production
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates && rm -rf /var/lib/apt/lists/*
COPY --from=production-dependencies --chown=node:node /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/node_modules/.prisma ./node_modules/.prisma
COPY --from=build --chown=node:node --chmod=0555 /app/dist ./dist
COPY --chown=node:node --chmod=0444 package.json ./
USER node
EXPOSE 4202
CMD ["node","--require","./dist/load-env.js","dist/main.js"]
