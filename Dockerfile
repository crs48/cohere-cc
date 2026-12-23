# Everything in one small image: the server, and the website it serves.

FROM node:26-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY . .
RUN npm run build

FROM node:26-alpine AS dependencies
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund

FROM node:26-alpine
ENV NODE_ENV=production
WORKDIR /app
COPY --from=dependencies /app/node_modules node_modules
COPY package.json ./
COPY migrations migrations
COPY seed seed
COPY shared shared
COPY server server
COPY --from=build /app/dist dist
USER node
EXPOSE 3000
# Node runs TypeScript as it is. The server brings the database up to date before it starts to listen.
CMD ["node", "server/main.ts"]
