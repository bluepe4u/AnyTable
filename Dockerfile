# the pages: built with the dev packages, which stay out of the final image
FROM node:22-alpine AS pages
WORKDIR /app
COPY package.json package-lock.json astro.config.mjs ./
RUN npm ci --no-audit --no-fund
COPY site ./site
RUN npm run build

FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production PORT=3000 HOST=0.0.0.0 DATA_DIR=/data
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund && npm cache clean --force
COPY server.js ./
COPY src ./src
COPY public ./public
COPY --from=pages /app/dist ./dist
COPY content ./content
RUN mkdir /data && chown node:node /data
VOLUME /data
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=3s CMD wget -qO- http://127.0.0.1:3000/health || exit 1
CMD ["node", "server.js"]
