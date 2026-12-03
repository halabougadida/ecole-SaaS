# Build du frontend
FROM node:22-alpine AS web
WORKDIR /app/frontend
COPY frontend/package*.json ./
RUN npm ci
COPY frontend/ ./
RUN npm run build

# API + frontend servi par le même conteneur
FROM node:22-alpine
WORKDIR /app/backend
COPY backend/package*.json ./
RUN npm ci --omit=dev
COPY backend/ ./
COPY --from=web /app/frontend/dist /app/frontend/dist
ENV NODE_ENV=production PORT=3000 UPLOAD_DIR=/data/uploads
VOLUME /data/uploads
EXPOSE 3000
CMD ["sh", "-c", "node src/seed.js && node src/index.js"]
