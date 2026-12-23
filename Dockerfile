# One image for every Elemental 12 service. Pick the service with the command:
#   web:    node web/server.js
#   server: node dist_server/server/index.js
#   admin:  node dist_server/admin/server.js
FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build && npm prune --omit=dev

FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY --from=build /app/package.json ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist_client ./dist_client
COPY --from=build /app/dist_server ./dist_server
COPY --from=build /app/web ./web
COPY --from=build /app/admin/public ./admin/public
COPY --from=build /app/scripts ./scripts
USER node
EXPOSE 8080 8001 8090
CMD ["node", "dist_server/server/index.js"]
