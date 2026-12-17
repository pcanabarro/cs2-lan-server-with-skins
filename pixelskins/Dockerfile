# Upstream release + our theme and patches. Nothing is forked: theme.css is appended to the upstream stylesheet before the build,
# so file names get new hashes and browsers never keep an old look.
FROM node:24-alpine AS source
ARG UPSTREAM_VERSION
ADD https://github.com/ianlucas/cs2-inventory-simulator.git#${UPSTREAM_VERSION} /app
WORKDIR /app
COPY theme/*.ttf theme/DMMono-OFL.txt public/fonts/
COPY theme/theme.css patches/*.patch /tmp/pixelskins/
# A patch that no longer fits a new upstream release stops the build here.
RUN apk add --no-cache patch && for p in /tmp/pixelskins/*.patch; do patch -p1 < "$p" || exit 1; done
RUN cat /tmp/pixelskins/theme.css >> app/tailwind.css

FROM source AS build
RUN npm ci
RUN npx prisma generate && npm run build

FROM source AS deps
RUN npm ci --omit=dev

FROM node:24-alpine
WORKDIR /app
COPY --from=source /app/package.json /app/prisma.config.ts /app/License.txt ./
COPY --from=source /app/prisma ./prisma
COPY --from=deps /app/node_modules ./node_modules
COPY --from=build /app/build ./build
ENV NODE_ENV=production PORT=3000
EXPOSE 3000
HEALTHCHECK --start-period=40s --interval=10s --timeout=5s --retries=3 \
  CMD wget -q -O /dev/null http://127.0.0.1:3000/healthz || exit 1
CMD ["node", "./build/server/index.js"]
