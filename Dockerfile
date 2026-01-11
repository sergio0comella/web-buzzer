# =========================
# 1) Build frontend
# =========================
FROM node:20-alpine AS web-builder
WORKDIR /web
COPY web/package.json web/package-lock.json* ./
RUN npm install
COPY web .
RUN npm run build

# =========================
# 2) Build backend
# =========================
FROM node:20-alpine
WORKDIR /app

COPY server/package.json server/package-lock.json* ./
RUN npm install

COPY server .

# Copia frontend buildato nel backend (sarà servito da Express)
COPY --from=web-builder /web/dist ./dist/public

# Build backend (copia src -> dist, ecc.)
RUN npm run build

EXPOSE 3001
CMD ["npm", "start"]
