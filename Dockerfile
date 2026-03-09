# build frontend
FROM node:20-alpine AS web-builder
WORKDIR /web
COPY web/package*.json ./
RUN npm ci
COPY web .
RUN npm run build


# build backend
FROM node:20-alpine
WORKDIR /app

COPY server/package*.json ./
RUN npm ci

COPY server .

# build backend
RUN npm run build

# copia frontend buildato DOPO il build backend
COPY --from=web-builder /web/dist ./dist/public

EXPOSE 3001
CMD ["npm","start"]