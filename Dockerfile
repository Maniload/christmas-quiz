# ---- build ----
FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build

# ---- runtime ----
FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production \
    PORT=3000 \
    CONTENT_DIR=/app/content \
    DATA_DIR=/app/data \
    CLIENT_DIR=/app/dist/client
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY --from=build /app/dist ./dist
RUN mkdir -p /app/data /app/content && chown -R node:node /app/data
USER node
EXPOSE 3000
CMD ["node", "dist/server/index.js"]
